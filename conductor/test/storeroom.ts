// The Troll Stronghold storeroom as the server runs it, for tests of tasks/goutweed.ts: the guards walk their rounds, see
// and club by quest_eadgar.rs2, wait a tick for a player on their next tile, and a click counts a chosen number of ticks
// after it is sent. Order of a server tick (World.ts): clicks read, NPC turns (each looks, then steps), player turns.
import type { ActionResult, BotAction, BotWorldState } from '../../sdk/types';
import { collisionPaths } from '../actions/paths';
import { TimelineDriver } from '../core/drivers/timeline';
import { type Phase, type Tile, watched } from '../lib/patrol';
import { guardLoops, LANDING } from '../tasks/goutweed';
import { type World, world } from './world';

const same = (a: Tile, b: Tile) => a.x === b.x && a.z === b.z;
/** The tiles a Goutweed Crate is searched from. */
const STANDS = [
    { x: 2856, z: 10073, crate: 2856 },
    { x: 2855, z: 10074, crate: 2856 },
    { x: 2857, z: 10073, crate: 2857 },
    { x: 2858, z: 10074, crate: 2857 },
];
const key = (t: Tile) => `${t.x},${t.z}`;
/** The order the client's route finder tries steps in. */
const STEPS = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
] as const;

const step = (x: number, z: number, dx: number, dz: number) => collisionPaths.canStep(0, x, z, dx, dz);
const canWalk = (a: Tile, dx: number, dz: number) => {
    if (!step(a.x, a.z, dx, dz)) return false;
    if (!dx || !dz) return true;
    return step(a.x, a.z, dx, 0) && step(a.x + dx, a.z, 0, dz) && step(a.x, a.z, 0, dz) && step(a.x, a.z + dz, dx, 0);
};

/** What the client sends of its route: the tiles it turns on, and `to`. */
export function clientRoute(from: Tile, to: Tile): Tile[] {
    const came = new Map<string, Tile | null>([[key(from), null]]);
    const queue = [from];
    for (const at of queue) {
        if (same(at, to)) break;
        for (const [dx, dz] of STEPS) {
            const n = { x: at.x + dx, z: at.z + dz };
            if (came.has(key(n)) || Math.abs(n.x - from.x) > 20 || Math.abs(n.z - from.z) > 20) continue;
            if (!canWalk(at, dx, dz)) continue;
            came.set(key(n), at);
            queue.push(n);
        }
    }
    const way: Tile[] = [];
    for (let t: Tile | null | undefined = came.has(key(to)) ? to : null; t && !same(t, from); t = came.get(key(t)))
        way.unshift(t);
    return way.filter((t, i) => {
        const [a, b] = [way[i - 1] ?? from, way[i + 1]];
        return !b || b.x - t.x !== t.x - a.x || b.z - t.z !== t.z - a.z;
    });
}

interface Click {
    due: number;
    way: Tile[];
    search: boolean;
}

export interface StoreroomOptions {
    /** Ticks after which a click sent on `tick` counts: 1 is the next tick. Clicks never overtake each other. */
    lag: (tick: number) => number;
    /** Each guard's place in its loop at the start, by npc id; default 0. */
    phases?: Readonly<Record<number, number>>;
    /** The server finds the way itself, from where it has the bot (clientRoutefinder off). */
    serverRoutes?: true;
    /** HP a club takes; default 3. */
    damage?: () => number;
    /** What the bot carries and is. */
    dress?: (w: World) => World;
    at?: Tile;
    /** The states are a tick behind the server (no LITE_PUBLISH=tick-end). */
    late?: true;
}

export class Storeroom extends TimelineDriver {
    caught = 0;
    herbs = 0;
    /** Where the bot was at the end of each tick it was seen on. */
    readonly seenAt: { tick: number; at: Tile; guard: number }[] = [];
    private tick = 1;
    private at: Tile;
    private hp = 99;
    private way: Tile[] = [];
    private searching = false;
    private clicks: Click[] = [];
    private lastDue = 0;
    /** Ticks at which the club lands and the teleport comes; null when neither is on its way. */
    private club: { hit: number; land: number } | null = null;
    private readonly guards: { id: number; loop: Phase[]; i: number; at: Tile; held: boolean }[];
    private shown: BotWorldState;
    private newest: BotWorldState;

    constructor(private readonly room: StoreroomOptions) {
        super([world().build()]);
        this.at = room.at ?? LANDING;
        this.guards = [...guardLoops()].map(([id, loop]) => {
            const i = (room.phases?.[id] ?? 0) % loop.length;
            return { id, loop, i, at: loop[i]!, held: false };
        });
        this.newest = this.shown = this.show();
    }

    override state(): BotWorldState {
        return this.shown;
    }

    private next: Promise<BotWorldState> | null = null;
    override nextTick(): Promise<BotWorldState> {
        this.next ??= Promise.resolve().then(() => {
            this.next = null;
            this.turn();
            const now = this.show();
            this.shown = this.room.late ? { ...this.newest, tick: this.tick } : now;
            this.newest = now;
            return this.shown;
        });
        return this.next;
    }

    override now(): number {
        return this.tick * 400;
    }

    override async send(action: BotAction): Promise<ActionResult> {
        // The client has read the whole tick by the time it clicks, whatever it published before.
        const client = this.at;
        let way: Tile[] | null = null;
        let search = false;
        if (action.type === 'walkTo') way = clientRoute(client, action);
        if (action.type === 'interactLoc') {
            const stands = STANDS.filter(c => c.crate === action.x);
            way = stands.map(c => clientRoute(client, c)).sort((a, b) => a.length - b.length)[0]!;
            if (stands.some(c => same(c, client))) way = [];
            search = true;
        }
        if (way) {
            const due = Math.max(this.tick + this.room.lag(this.tick), this.lastDue);
            this.lastDue = due;
            this.clicks.push({ due, way, search });
        }
        return super.send(action);
    }

    private show(): BotWorldState {
        let w = world()
            .player({ at: { ...this.at, level: 0 }, hp: this.hp, maxHp: 99 })
            .loc('Goutweed Crate', 2856, 10074, { options: ['Search'] })
            .loc('Goutweed Crate', 2857, 10074, { options: ['Search'] });
        for (const g of this.guards) w = w.npc('Guard', g.at.x, g.at.z, { id: g.id });
        if (this.herbs) w = w.inv('Goutweed', this.herbs, { id: 3261 });
        if (this.room.dress) w = this.room.dress(w);
        return { ...w.tick(this.tick).build(), ...(!this.room.late && { tickEnd: true as const }) };
    }

    private turn(): void {
        this.tick++;
        for (const c of this.clicks.filter(x => x.due <= this.tick)) {
            // The server walks to the bends of the route it is sent from wherever it has the bot.
            const to = c.way.at(-1);
            this.way = this.room.serverRoutes && to ? clientRoute(this.at, to) : [...c.way];
            this.searching = c.search;
        }
        this.clicks = this.clicks.filter(x => x.due > this.tick);
        let seenBy = 0;
        for (const g of this.guards) {
            const n = (g.i + 1) % g.loop.length;
            // Held up on a corner it already looks along its new way.
            const look = g.held ? { ...g.loop[n]!, ...g.at, atPoint: false } : g.loop[g.i]!;
            if (watched(look).some(t => same(t, this.at))) seenBy ||= g.id;
            g.held = same(g.loop[n]!, this.at);
            if (g.held) continue;
            g.i = n;
            g.at = g.loop[n]!;
        }
        if (seenBy && !this.club) {
            this.caught++;
            this.club = { hit: this.tick + 2, land: this.tick + 4 };
        }
        if (this.club?.land === this.tick) {
            this.at = LANDING;
            this.club = null;
            this.way = [];
            this.searching = false;
            if (this.hp < 70) this.hp = 99;
        } else {
            if (this.club?.hit === this.tick) this.hp -= this.room.damage?.() ?? 3;
            this.walk();
            if (this.searching && !this.way.length) {
                this.searching = false;
                if (!this.club && STANDS.some(c => same(c, this.at))) {
                    this.herbs++;
                    this.club = { hit: this.tick + 4, land: this.tick + 6 };
                }
            }
        }
        this.seenAt.push({ tick: this.tick, at: this.at, guard: seenBy });
    }

    private walk(): void {
        const bends = this.way;
        for (let i = 0; i < 2 && bends.length; i++) {
            if (same(bends[0]!, this.at)) bends.shift();
            const to = bends[0];
            if (!to) break;
            const dx = Math.sign(to.x - this.at.x);
            const dz = Math.sign(to.z - this.at.z);
            const by = [
                [dx, dz],
                [dx, 0],
                [0, dz],
            ].find(([x, z]) => (x || z) && canWalk(this.at, x!, z!));
            if (!by) break;
            this.at = { x: this.at.x + by[0]!, z: this.at.z + by[1]! };
            if (same(this.at, to)) bends.shift();
        }
    }
}
