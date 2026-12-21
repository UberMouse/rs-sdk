// Stepping round NPCs that walk a fixed patrol and catch a player by tile: the Troll Stronghold storeroom guards
// (server/content/scripts/quests/quest_eadgar, `[ai_timer,_troll_sguard]` and its patrol configs). Pure: the model of
// each guard's loop, the phase a sighting puts it in, and a search over tiles and ticks for a way through.
//
// The engine runs a guard's timer before it moves (Npc.turn), and every NPC turn before any player moves (World tick),
// so the check of tick t+1 reads the guard and the player as the state of tick t shows them: a player standing at the
// end of tick t on a tile the guard at its end-of-tick-t position watches is caught.

export interface Tile {
    x: number;
    z: number;
}

/** One tick of a patrol loop: where the guard stands and which way it looks. */
export interface Phase extends Tile {
    dx: number;
    dz: number;
    /** It stands on a patrol point: it does not look two tiles ahead (`npc_coord = npc_destination`). */
    atPoint: boolean;
}

export const tileKey = (x: number, z: number): number => x * 100_000 + z;

/** The four ways a guard looks, as `coord_direction` (general/scripts/misc/coord_procs.rs2) picks one. */
function facing(from: Tile, to: Tile): { dx: number; dz: number } {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    if (Math.abs(dz) > Math.abs(dx)) return { dx: 0, dz: Math.sign(dz) };
    return { dx: Math.sign(dx), dz: 0 };
}

/**
 * The loop a patrol through `points` walks, one tile a tick, as the engine steps an NPC to a patrol point
 * (PathingEntity.takeStep): diagonally when it can, else east or west, else north or south. It looks towards the point it
 * walks to; on the point it keeps the way it was looking.
 */
export function patrolCycle(
    points: readonly Tile[],
    canStep: (x: number, z: number, dx: number, dz: number) => boolean,
): Phase[] {
    const cycle: Phase[] = [];
    let { x, z } = points[points.length - 1]!;
    points.forEach((point, i) => {
        while (x !== point.x || z !== point.z) {
            const dx = Math.sign(point.x - x);
            const dz = Math.sign(point.z - z);
            if (canStep(x, z, dx, dz)) {
                x += dx;
                z += dz;
            } else if (dx && canStep(x, z, dx, 0)) x += dx;
            else if (dz && canStep(x, z, 0, dz)) z += dz;
            else throw new Error(`patrol blocked at (${x}, ${z}) walking to point ${i}`);
            const atPoint = x === point.x && z === point.z;
            const look = atPoint ? facing(cycle.at(-1) ?? points.at(-1)!, point) : facing({ x, z }, point);
            cycle.push({ x, z, ...look, atPoint });
        }
    });
    return cycle;
}

/** The tiles a guard in `p` catches a player on: its own, one ahead and, off a patrol point, two ahead. */
export function watched(p: Phase): Tile[] {
    const tiles = [
        { x: p.x, z: p.z },
        { x: p.x + p.dx, z: p.z + p.dz },
    ];
    if (!p.atPoint) tiles.push({ x: p.x + 2 * p.dx, z: p.z + 2 * p.dz });
    return tiles;
}

export interface Sighting extends Tile {
    id: number;
}

/**
 * Which phase of its loop each guard is in, from where it has been seen. A guard seen once may fit more than one
 * phase (a loop crossing itself); all of them count as dangerous until another sighting settles it. A guard out of
 * view keeps walking its loop; one never seen is not counted.
 */
export class PatrolTracker {
    private readonly candidates = new Map<number, number[]>();
    private tick: number | null = null;

    constructor(private readonly loops: ReadonlyMap<number, readonly Phase[]>) {}

    /** The sightings of the state at `tick`; a second call for one tick only narrows it. */
    observe(tick: number, sightings: readonly Sighting[]): void {
        const passed = this.tick === null ? 0 : tick - this.tick;
        this.tick = tick;
        for (const [id, phases] of this.candidates) {
            const length = this.loops.get(id)!.length;
            this.candidates.set(
                id,
                phases.map(i => (i + passed) % length),
            );
        }
        for (const s of sightings) {
            const loop = this.loops.get(s.id);
            if (!loop) continue;
            const here = (i: number) => loop[i]!.x === s.x && loop[i]!.z === s.z;
            let phases = (this.candidates.get(s.id) ?? []).filter(here);
            if (!phases.length) phases = loop.flatMap((_, i) => (here(i) ? [i] : []));
            // Off its loop (a sighting the model does not fit): nothing is assumed of it until it is back.
            if (phases.length) this.candidates.set(s.id, phases);
            else this.candidates.delete(s.id);
        }
    }

    /** The keys of every tile watched `ahead` ticks after the last observed state. */
    danger(ahead: number): Set<number> {
        const tiles = new Set<number>();
        for (const [id, phases] of this.candidates) {
            const loop = this.loops.get(id)!;
            for (const i of phases)
                for (const t of watched(loop[(i + ahead) % loop.length]!)) tiles.add(tileKey(t.x, t.z));
        }
        return tiles;
    }

    /** Guards the tracker has a phase for. */
    get known(): number {
        return this.candidates.size;
    }
}

export interface RunSearch {
    from: Tile;
    /** Tiles that end the search. */
    goal(t: Tile): boolean;
    /** The tiles one walking step from `t` (walls and doors accounted). */
    steps(t: Tile): readonly Tile[];
    /** Steps a tick: 2 running, 1 walking. */
    speed: number;
    /** The watched tiles `ahead` ticks from now (PatrolTracker.danger). */
    danger(ahead: number): ReadonlySet<number>;
    horizon: number;
}

export interface RunPlan {
    /** Where to be at the end of the next tick; `from` itself to wait. */
    next: Tile;
    /** Ticks to the goal; null when none is reached within the horizon and `next` is only the longest way to stay unseen. */
    ticks: number | null;
}

/** The tiles reachable from `t` in at most `speed` steps, `t` first. */
export function within(t: Tile, speed: number, steps: RunSearch['steps']): Tile[] {
    const seen = new Map([[tileKey(t.x, t.z), t]]);
    let edge = [t];
    for (let i = 0; i < speed; i++) {
        const next: Tile[] = [];
        for (const tile of edge)
            for (const n of steps(tile)) {
                const k = tileKey(n.x, n.z);
                if (seen.has(k)) continue;
                seen.set(k, n);
                next.push(n);
            }
        edge = next;
    }
    return [...seen.values()];
}

/**
 * The quickest way to a goal tile that ends no tick on a watched tile (tiles passed over mid-tick are not checked).
 * Null when every move from here is watched.
 */
export function planRun(q: RunSearch): RunPlan | null {
    let front = new Map<number, { at: Tile; first: Tile }>([
        [tileKey(q.from.x, q.from.z), { at: q.from, first: q.from }],
    ]);
    let fallback: Tile | null = null;
    for (let t = 1; t <= q.horizon; t++) {
        const danger = q.danger(t);
        const next = new Map<number, { at: Tile; first: Tile }>();
        for (const { at, first } of front.values()) {
            for (const to of within(at, q.speed, q.steps)) {
                const k = tileKey(to.x, to.z);
                if (next.has(k) || danger.has(k)) continue;
                const start = t === 1 ? to : first;
                if (q.goal(to)) return { next: start, ticks: t };
                next.set(k, { at: to, first: start });
            }
        }
        if (!next.size) break;
        front = next;
        fallback = next.values().next().value!.first;
    }
    return fallback && { next: fallback, ticks: null };
}
