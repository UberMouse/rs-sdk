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

const same = (a: Tile, b: Tile) => a.x === b.x && a.z === b.z;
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

/** Ticks after which a sent step not walked is taken for lost. */
const LOST_TICKS = 5;

/**
 * Where the bot is, and the steps sent to it that it has not walked yet. A click counts on the tick after it is sent, or
 * over a slow line a tick or more later; the steps after it queue up behind it, so the bot stays that far behind until it
 * stands still. Steps are planned from `end`, where those underway take it, at the tick it gets there.
 */
export class SentSteps {
    /** The steps not walked yet, the next first. */
    private underway: { to: Tile; sent: number }[] = [];

    constructor(
        private at: Tile,
        private tick: number,
    ) {}

    /**
     * The bot is seen on `at`. `ran` is false when no run brought it there from where it was last seen: it was teleported.
     * `took` is the ticks from the send of the step it is on now, when that is one it had not walked before.
     */
    see(tick: number, at: Tile): { ran: boolean; took?: number } {
        const passed = Math.max(1, tick - this.tick);
        const moved = !same(at, this.at);
        const ran = Math.max(Math.abs(at.x - this.at.x), Math.abs(at.z - this.at.z)) <= 2 * passed;
        // Not moved, it has walked none of them, even with one underway back to its tile.
        const i = moved ? this.underway.findIndex(s => same(s.to, at)) : -1;
        const took = i < 0 ? undefined : tick - this.underway[i]!.sent;
        if (i >= 0) this.underway = this.underway.slice(i + 1);
        // Between two steps: it cut to the last one sent.
        else if (moved) this.underway = this.underway.slice(-1);
        else if (this.underway.length && tick - this.underway.at(-1)!.sent >= LOST_TICKS) this.underway = [];
        this.at = at;
        this.tick = tick;
        return { ran, ...(took !== undefined && { took }) };
    }

    send(tick: number, to: Tile): void {
        this.underway.push({ to, sent: tick });
    }

    /** Where the steps underway take it. */
    get end(): Tile {
        return this.underway.at(-1)?.to ?? this.at;
    }

    /** The tiles it is on from now until `end`, a tick each. */
    get way(): Tile[] {
        return [this.at, ...this.underway.map(s => s.to)];
    }

    /** Ticks until it is on `end`, a step a tick. */
    get behind(): number {
        return this.underway.length;
    }
}

/** The longest way asked of ClientRoutes: a click with two steps underway, all run. */
const ROUTE_TILES = 6;

/** The steps and ways over a floor, each worked out once. `open` gives a tile's steps in the client's order. */
export class ClientRoutes {
    private readonly known = new Map<number, readonly Tile[]>();
    private readonly trees = new Map<number, ReadonlyMap<number, Tile>>();
    private readonly near = new Map<number, readonly Tile[]>();

    constructor(private readonly open: (t: Tile) => readonly Tile[]) {}

    readonly steps = (t: Tile): readonly Tile[] => {
        const k = tileKey(t.x, t.z);
        let out = this.known.get(k);
        if (!out) this.known.set(k, (out = this.open(t)));
        return out;
    };

    /** `within`, over these steps. */
    within(t: Tile, speed: number): readonly Tile[] {
        const k = tileKey(t.x, t.z) * 4 + speed;
        let out = this.near.get(k);
        if (!out) this.near.set(k, (out = within(t, speed, this.steps)));
        return out;
    }

    /**
     * What the client sends for a click on `to` with the bot seen on `from`: the tiles its way turns on, then `to`.
     * Null further off than ROUTE_TILES.
     */
    way(from: Tile, to: Tile): Tile[] | null {
        const start = tileKey(from.x, from.z);
        let came = this.trees.get(start);
        if (!came) this.trees.set(start, (came = this.search(from)));
        if (!came.has(tileKey(to.x, to.z))) return null;
        const bends: Tile[] = [];
        let after: Tile | null = null;
        for (let t = to; t.x !== from.x || t.z !== from.z;) {
            const before = came.get(tileKey(t.x, t.z))!;
            if (!after || after.x - t.x !== t.x - before.x || after.z - t.z !== t.z - before.z) bends.unshift(t);
            after = t;
            t = before;
        }
        return bends;
    }

    /** The client's breadth-first search: the tile each one was reached from. */
    private search(from: Tile): Map<number, Tile> {
        const came = new Map<number, Tile>([[tileKey(from.x, from.z), from]]);
        let edge = [from];
        for (let i = 0; i < ROUTE_TILES; i++) {
            const next: Tile[] = [];
            for (const at of edge)
                for (const n of this.steps(at)) {
                    const k = tileKey(n.x, n.z);
                    if (came.has(k)) continue;
                    came.set(k, at);
                    next.push(n);
                }
            edge = next;
        }
        return came;
    }
}

/** One tick of the server walking `bends` from `at`, straight at the next one; it takes those it reaches off. */
function walkTick(at: Tile, bends: Tile[], speed: number, steps: ClientRoutes['steps']): Tile {
    for (let i = 0; i < speed; i++) {
        if (bends[0] && same(bends[0], at)) bends.shift();
        const to = bends[0];
        if (!to) break;
        const dx = Math.sign(to.x - at.x);
        const dz = Math.sign(to.z - at.z);
        const open = steps(at);
        const next = [
            { x: at.x + dx, z: at.z + dz },
            { x: at.x + dx, z: at.z },
            { x: at.x, z: at.z + dz },
        ].find(t => open.some(o => same(o, t)));
        if (!next) break;
        at = next;
        if (same(to, at)) bends.shift();
    }
    return at;
}

/**
 * Whether a click on `to`, sent with the bot seen on `way[0]` and on its way over the rest of `way`, takes it there unseen
 * whichever tick it counts on. The client finds the way from where it sees the bot, the server walks it from where it has the
 * bot by then: a turn already passed is walked back to. `danger` counts its ticks from the end of `way`.
 */
export function comesOut(
    way: readonly Tile[],
    to: Tile,
    q: Pick<RunSearch, 'routes' | 'speed'>,
    danger: (ahead: number) => ReadonlySet<number>,
): boolean {
    const bends = q.routes.way(way[0]!, to);
    if (!bends) return false;
    for (let counts = 0; counts < way.length; counts++) {
        const left = [...bends];
        let at = way[counts]!;
        for (let t = counts + 1; t <= way.length; t++) {
            at = walkTick(at, left, q.speed, q.routes.steps);
            // The last tick, on `to`, is the search's own to judge.
            if (t < way.length && danger(t - way.length + 1).has(tileKey(at.x, at.z))) return false;
        }
        if (!same(at, to)) return false;
    }
    return true;
}

/**
 * The ticks to plan on for a step to count, from how many took each number of ticks (`took[n]` steps took n): the most that
 * more than one step in RARE took. A margin held for rarer ones costs more ticks than the catches it saves.
 */
export function usualDelay(took: readonly number[]): number {
    const all = took.reduce((a, b) => a + b, 0);
    let slower = 0;
    for (let n = took.length - 1; n > 1; n--) {
        slower += took[n] ?? 0;
        if (slower * RARE > all) return n;
    }
    return 1;
}
const RARE = 30;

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
    /** What `danger` gave since the last sighting. */
    private readonly dangers = new Map<number, ReadonlySet<number>>();

    constructor(private readonly loops: ReadonlyMap<number, readonly Phase[]>) {}

    /** The sightings of the state at `tick`; a second call for one tick only narrows it. */
    observe(tick: number, sightings: readonly Sighting[]): void {
        const passed = this.tick === null ? 0 : tick - this.tick;
        this.tick = tick;
        this.dangers.clear();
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

    /**
     * The keys of every tile not to be on `ahead` ticks after the last observed state: those watched, and those a guard
     * steps to next. A player there holds the guard up (a player's tile is closed to an NPC's step), and its loop
     * is a tick off from then on.
     */
    danger(ahead: number): ReadonlySet<number> {
        const known = this.dangers.get(ahead);
        if (known) return known;
        const tiles = new Set<number>();
        this.dangers.set(ahead, tiles);
        for (const [id, phases] of this.candidates) {
            const loop = this.loops.get(id)!;
            for (const i of phases) {
                const next = loop[(i + ahead + 1) % loop.length]!;
                for (const t of [...watched(loop[(i + ahead) % loop.length]!), next]) tiles.add(tileKey(t.x, t.z));
            }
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
    /** The walking steps from each tile (walls and doors accounted) and the client's ways over them. */
    routes: ClientRoutes;
    /** Steps a tick: 2 running, 1 walking. */
    speed: number;
    /** The watched tiles `ahead` ticks from now (PatrolTracker.danger). */
    danger(ahead: number): ReadonlySet<number>;
    horizon: number;
    /** Steps to look at before the search is given up, with null; all without it. */
    looks?: number;
    /** Ticks a step may count late: `now` for the next one, `most` for one sent from a stand. None without it. */
    late?: { now: number; most: number };
    /** The tiles the bot is on from now until `from`, a tick each, when steps are underway to it (SentSteps.way). */
    way?: readonly Tile[];
}

export interface RunPlan {
    /** Where to be at the end of the next tick; `from` itself to wait. */
    next: Tile;
    /** Ticks to the goal; null when none is reached within the horizon and `next` is only the longest way to stay unseen. */
    ticks: number | null;
}

/** The tiles reachable from `t` in at most `speed` steps, `t` first. */
export function within(t: Tile, speed: number, steps: ClientRoutes['steps']): Tile[] {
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
 * Null when every move from here is watched, or `looks` steps were not enough.
 *
 * With `late`, each tile is also safe for the ticks the next step may be late: `late.now` of them at first, one more after
 * each tick stood still, up to `late.most`. On the goal the bot stands still, so that one is safe for all of them.
 */
export function planRun(q: RunSearch): RunPlan | null {
    const most = q.late?.most ?? 0;
    interface Node {
        at: Tile;
        first: Tile;
        spare: number;
        /** The tiles a late step's click may be sent from and pass: where it was before, and `at`. */
        way: readonly Tile[];
    }
    const { from } = q;
    let front = new Map<number, Node>([[0, { at: from, first: from, spare: q.late?.now ?? 0, way: q.way ?? [from] }]]);
    const { danger } = q;
    const safe = (k: number, t: number, spare: number) => {
        for (let late = 0; late <= spare; late++) if (danger(t + late).has(k)) return false;
        return true;
    };
    let looks = q.looks ?? Infinity;
    let fallback: Tile | null = null;
    for (let t = 1; t <= q.horizon; t++) {
        const next = new Map<number, Node>();
        for (const { at, first, spare, way } of front.values()) {
            // The first step from a stand may leave it there a tick.
            const stuck = t === 1 && !!q.late?.now && danger(1).has(tileKey(at.x, at.z));
            for (const to of q.routes.within(at, q.speed)) {
                if (--looks < 0) return null;
                const stays = same(to, at);
                if (stuck && !stays) continue;
                const left = stays ? Math.min(most, spare + 1) : spare;
                const k = tileKey(to.x, to.z);
                const queued = !stays && most > 0 && !left;
                // Apart by where it came from too when queued: that decides which steps follow.
                const node = (k * 81 + (queued ? (to.x - at.x + 4) * 9 + to.z - at.z + 4 : 40)) * (most + 1) + left;
                if (next.has(node) || !safe(k, t, left)) continue;
                // A step not sure to queue is judged when its turn comes: its tiles have ticks to spare.
                const routed = !stays && way.length > 1 && (t === 1 || !spare);
                if (routed && !comesOut(way, to, q, ahead => danger(t - 1 + ahead))) continue;
                const start = t === 1 ? to : first;
                if (q.goal(to) && safe(k, t, most)) return { next: start, ticks: t };
                next.set(node, { at: to, first: start, spare: left, way: queued ? [at, to] : [to] });
            }
        }
        if (!next.size) break;
        front = next;
        fallback = next.values().next().value!.first;
    }
    return fallback && { next: fallback, ticks: null };
}
