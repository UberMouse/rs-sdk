import { z } from 'zod/v4';
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { interactLoc } from '../actions/interact';
import { collisionPaths } from '../actions/paths';
import { log, type Op, send, ticks, wait } from '../core/op';
import { sameSideOfDoor } from '../lib/area';
import { eatStep } from '../lib/eat-step';
import { findFood } from '../lib/interrupts';
import {
    ClientRoutes,
    patrolCycle,
    PatrolTracker,
    type Phase,
    planRun,
    SentSteps,
    type Tile,
    usualDelay,
} from '../lib/patrol';
import { stateLag } from '../lib/state-lag';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { LOW_HP_FRACTION } from '../lib/threat';
import { chebyshev, countItems } from '../lib/util';

// The storeroom guards, by npc id (server/content/pack/npc.pack troll_sguard1..8), and the patrol points of each
// (scripts/quests/quest_eadgar/configs/quest_eadgar.npc, mapsquare 44_157).
const PATROL_POINTS: Record<number, [number, number][]> = {
    1142: [
        [2850, 10092],
        [2859, 10092],
        [2859, 10089],
        [2850, 10089],
    ],
    1143: [
        [2850, 10089],
        [2850, 10086],
        [2855, 10086],
        [2855, 10089],
    ],
    1144: [
        [2855, 10089],
        [2855, 10086],
        [2859, 10086],
        [2859, 10089],
    ],
    1145: [
        [2850, 10086],
        [2854, 10086],
        [2854, 10082],
        [2852, 10082],
        [2852, 10078],
        [2850, 10078],
    ],
    1146: [
        [2861, 10080],
        [2863, 10080],
        [2860, 10077],
        [2861, 10077],
        [2864, 10080],
        [2864, 10085],
        [2861, 10085],
    ],
    1147: [
        [2855, 10082],
        [2852, 10082],
        [2852, 10078],
        [2850, 10078],
        [2850, 10075],
        [2853, 10075],
        [2853, 10077],
        [2855, 10077],
    ],
    1148: [
        [2858, 10076],
        [2858, 10082],
        [2855, 10082],
        [2855, 10076],
    ],
    1149: [
        [2864, 10085],
        [2864, 10080],
        [2861, 10077],
        [2860, 10077],
        [2863, 10080],
        [2861, 10080],
        [2861, 10085],
    ],
};
let loops: ReadonlyMap<number, Phase[]> | undefined;
/** Each guard's loop by npc id, over the collision data (read on first use). */
export function guardLoops(): ReadonlyMap<number, Phase[]> {
    return (loops ??= new Map(
        Object.entries(PATROL_POINTS).map(([id, points]) => [
            Number(id),
            patrolCycle(
                points.map(([px, pz]) => ({ x: px, z: pz })),
                (x, at, dx, dz) => collisionPaths.canStep(0, x, at, dx, dz),
            ),
        ]),
    ));
}

/** Where both knockouts (a patrol's, the sleeping guard's) put the player: quest_eadgar.rs2 troll_guard_teleport. */
export const LANDING = { x: 2865, z: 10088 };
/** The storeroom and the corridor by its door, level 0. */
const ROOM = { minX: 2849, maxX: 2869, minZ: 10071, maxZ: 10094 };
export const inRoom = (level: number, x: number, worldZ: number): boolean =>
    level === 0 && x >= ROOM.minX && x <= ROOM.maxX && worldZ >= ROOM.minZ && worldZ <= ROOM.maxZ;
/** The door between the corridor and the guards, and the tile it is opened from on the corridor side. */
export const INNER_DOOR = { x: 2861, z: 10092 };
const DOOR_STAND = { x: 2862, z: 10092 };
/** Tiles beside a Goutweed Crate (crates at 2856,10074 and 2857,10074), each with the crate it faces. */
export const CRATE_STANDS: readonly { x: number; z: number; crate: Tile }[] = [
    { x: 2856, z: 10073, crate: { x: 2856, z: 10074 } },
    { x: 2855, z: 10074, crate: { x: 2856, z: 10074 } },
    { x: 2857, z: 10073, crate: { x: 2857, z: 10074 } },
    { x: 2858, z: 10074, crate: { x: 2857, z: 10074 } },
];
const GOUTWEED = /^Goutweed$/i;

/** Ticks the search looks ahead: every guard's loop is shorter. */
const HORIZON = 60;
/** Ticks one attempt may take before it is counted as failed. */
export const ATTEMPT_TICKS = 150;
/** Ticks after a Search for the goutweed to appear. */
export const SEARCH_TICKS = 6;
/** Ticks after a patrol's club lands for the teleport it brings to show in the state. */
export const CAUGHT_SETTLE_TICKS = 3;
/** Ticks after the goutweed for the sleeping guard's knockout to move the player back. */
export const KNOCKOUT_TICKS = 12;
export const DOOR_TICKS = 8;
/** The longest delay of a step planned for. */
const LONGEST_DELAY = 3;
/** Ticks a way safe from late steps may cost over the quickest: about a catch's cost (25) by the odds of one there. */
const SAFE_WAY_TICKS = 4;
/**
 * Steps the search for one may look at, past which the quickest is taken: about 28 ms on a busy machine, where the whole
 * floor to the horizon took 220 of the tick's 400. The public server's 2,199 ticks (2026-12-24) took 90,877 at most.
 */
const SAFE_WAY_LOOKS = 100_000;

const EATS = failStreak({ name: 'eats', limit: 3, worstTicks: 10, what: 'eats' });
const TIMEOUTS = failStreak({ name: 'timeouts', limit: 5, worstTicks: ATTEMPT_TICKS, what: 'attempts' });
// A catch takes HP and moves the bot, so the watchdog sees each one.
const CATCHES = failStreak({ name: 'catches', limit: 15, worstTicks: 40, what: 'catches' });
const SILENT = [TIMEOUTS, CATCHES, EATS];

/** The lowest `eatBelow`: above LOW_HP_FRACTION, where the shared low-HP guard takes over. */
const MIN_EAT_BELOW = 0.55;
/** The most HP a knockout takes: random(7) (quest_eadgar.rs2). */
const KNOCKOUT_MAX_DAMAGE = 6;
/** The eat line, said once for the catalog. */
const EAT_LINE = `\`eatBelow\` of max HP (never under ${LOW_HP_FRACTION} of max plus ${KNOCKOUT_MAX_DAMAGE})`;

const Params = z.object({
    count: z
        .number()
        .int()
        .positive()
        .optional()
        .describe('Stop holding this many goutweed; without it, when the pack is full.'),
    // Out of food below the low-HP guard's line a later run rests where it stands until HP regenerates, so the line the
    // run ends at is never under the guard's plus a knockout (`lowHp`), however small max HP is.
    eatBelow: z
        .number()
        .min(MIN_EAT_BELOW)
        .max(1)
        .default(0.6)
        .describe(
            `The fraction of max HP to eat below, raised to ${LOW_HP_FRACTION} of max plus ${KNOCKOUT_MAX_DAMAGE} HP where that is higher; with nothing to eat left, the run ends done (\`low-hp\`).`,
        ),
});
type GoutweedParams = z.infer<typeof Params>;

interface Memory {
    tracker: PatrolTracker;
    /** Where the bot is and the steps on their way to it; null between attempts. */
    steps: SentSteps | null;
    hp: number;
    /** The ways over the floor, on the corridor's side of the shut door and with it open. */
    routes: { corridor: ClientRoutes; room: ClientRoutes } | null;
    /** How many of this run's steps took each number of ticks to count (`usualDelay`); LONGEST_DELAY and over as one. */
    took: number[];
    /** Goutweed held when the run started. */
    startHeld: number | null;
    caught: number;
    damage: number;
}
type Ctx = TaskContext<GoutweedParams, Memory>;

const held = (s: BotWorldState) => countItems(s, GOUTWEED);
const lowHp = (s: BotWorldState, p: GoutweedParams) =>
    !!s.player &&
    s.player.hp < Math.max(s.player.maxHp * p.eatBelow, s.player.maxHp * LOW_HP_FRACTION + KNOCKOUT_MAX_DAMAGE);
const inStoreroom = (s: BotWorldState) => !!s.player && inRoom(s.player.level, s.player.worldX, s.player.worldZ);
const closedDoor = (s: BotWorldState): NearbyLoc | undefined =>
    s.nearbyLocs.find(l => l.x === INNER_DOOR.x && l.z === INNER_DOOR.z && l.options.some(o => /^open$/i.test(o)));

const same = (a: Tile, b: Tile) => a.x === b.x && a.z === b.z;

/** Looks at the state: the guards for the tracker, and whether the bot was knocked out since the last look. */
function look(ctx: Ctx, s: BotWorldState): { knockedOut: boolean } {
    const p = s.player!;
    const m = ctx.memory;
    m.tracker.observe(
        s.tick,
        s.nearbyNpcs.map(n => ({ id: n.id, x: n.tileX ?? n.x, z: n.tileZ ?? n.z })),
    );
    const seen = { x: p.worldX, z: p.worldZ };
    let knockedOut = false;
    if (m.steps) {
        const hurt = Math.max(0, m.hp - p.hp);
        m.damage += hurt;
        const landed = knockedTo(ctx, m.steps.way, seen);
        const { ran, took } = m.steps.see(s.tick, seen);
        knockedOut = hurt > 0 || !ran || landed;
        if (took !== undefined) m.took[Math.min(LONGEST_DELAY, took - stateLag(s))]!++;
        // What was sent before a knockout no longer counts.
        if (knockedOut) m.steps = new SentSteps(seen, s.tick);
    } else m.steps = new SentSteps(seen, s.tick);
    m.hp = p.hp;
    return { knockedOut };
}

/**
 * Whether the tile is on the corridor side of the inner door with the door shut. Its x does not tell: tiles of the
 * guards' room lie east of the door too, walled off from the corridor.
 */
const inCorridor = (ctx: Ctx, t: Tile) => sameSideOfDoor(INNER_DOOR, DOOR_STAND, t, ctx.pathfinder);

/**
 * Whether `seen` is the landing of a bot that was among the guards and not sent there: a knockout, also when ticks without
 * a state hid the hit and leave time to have run that far.
 */
const knockedTo = (ctx: Ctx, way: readonly Tile[], seen: Tile) =>
    same(seen, LANDING) && !way.some(t => same(t, LANDING)) && !inCorridor(ctx, way[0]!);

/** The order the client's route finder tries steps in (webclient Client.tryMove). */
const CLIENT_STEPS = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
] as const;

/**
 * The walkable steps from a tile inside the room to the `allowed` tiles. A diagonal needs both ways round it open, as the
 * client's route finder has it: it walks a cut corner in two steps, which would leave the bot a tile short.
 */
function stepsFrom(ctx: Ctx, allowed: (t: Tile) => boolean) {
    const paths = ctx.pathfinder ?? collisionPaths;
    return (t: Tile): Tile[] => {
        const out: Tile[] = [];
        for (const [dx, dz] of CLIENT_STEPS) {
            const x = t.x + dx;
            const tz = t.z + dz;
            if (!inRoom(0, x, tz) || !allowed({ x, z: tz })) continue;
            const open =
                paths.canStep(0, t.x, t.z, dx, dz) &&
                (!dx ||
                    !dz ||
                    (paths.canStep(0, t.x, t.z, dx, 0) &&
                        paths.canStep(0, x, t.z, 0, dz) &&
                        paths.canStep(0, t.x, t.z, 0, dz) &&
                        paths.canStep(0, t.x, tz, dx, 0)));
            if (open) out.push({ x, z: tz });
        }
        return out;
    };
}

/**
 * Waits at most `n` ticks for `done`, watching the guards every tick. With `catches`, a knockout seen before `done`
 * ends the wait as `caught`.
 */
function* watch(
    ctx: Ctx,
    what: string,
    n: number,
    done: (s: BotWorldState) => boolean,
    catches: boolean,
): Op<'done' | 'caught' | 'timeout'> {
    for (let i = 0; ; i++) {
        const s = ctx.state();
        const { knockedOut } = look(ctx, s);
        if (done(s)) return 'done';
        if (knockedOut && catches) return 'caught';
        if (i >= n) return 'timeout';
        yield* wait(what, next => next.tick > s.tick, 1);
    }
}

/** Where the bot is and what it was doing, as a failure's evidence. */
const evidence = (s: BotWorldState, doing: string) =>
    `${doing} at (${s.player!.worldX}, ${s.player!.worldZ}), hp ${s.player!.hp}`;

/** A patrol's club landed: waits out the teleport it brings and counts the catch. */
function* caughtByGuard(ctx: Ctx, doing: string): Op<Outcome> {
    const last = evidence(ctx.state(), doing);
    ctx.memory.caught++;
    yield* log(`caught by a guard ${last}`);
    yield* ticks(CAUGHT_SETTLE_TICKS);
    return CATCHES.miss(ctx, last);
}

/** One goutweed: run to a crate unseen, search it, and be knocked back. Ends early when a patrol catches the bot. */
function* steal(ctx: Ctx): Op<Outcome> {
    const m = ctx.memory;
    const before = held(ctx.state());
    const started = ctx.state().tick;
    m.startHeld ??= before;
    m.steps = null;
    let doing = 'starting';
    m.routes ??= {
        corridor: new ClientRoutes(stepsFrom(ctx, t => inCorridor(ctx, t))),
        room: new ClientRoutes(stepsFrom(ctx, () => true)),
    };
    while (ctx.state().tick - started < ATTEMPT_TICKS) {
        const s = ctx.state();
        const p = s.player!;
        if (look(ctx, s).knockedOut) return yield* caughtByGuard(ctx, doing);
        const steps = m.steps!;
        // Where the steps underway take it, and in how many ticks (a late state still shows the last one as underway).
        const here = steps.end;
        const behind = Math.max(steps.behind, stateLag(s));
        const there = steps.behind <= stateLag(s);
        const door = inCorridor(ctx, here) ? closedDoor(s) : undefined;
        const stand = door || !there ? undefined : CRATE_STANDS.find(c => c.x === here.x && c.z === here.z);
        const atDoor = !!door && there && here.x === DOOR_STAND.x && here.z === DOOR_STAND.z;
        doing = door ? 'walking to the door' : 'walking to a crate';
        if (atDoor) {
            doing = 'opening the door';
            const opened = yield* interactLoc(door, /^open$/i);
            const through = (n: BotWorldState) =>
                !closedDoor(n) || !inCorridor(ctx, { x: n.player!.worldX, z: n.player!.worldZ });
            if (!opened.ok) return { fail: opened.message };
            const end = yield* watch(ctx, 'door to open', DOOR_TICKS, through, true);
            if (end === 'caught') return yield* caughtByGuard(ctx, doing);
            if (end === 'timeout') yield* log(`door did not open: ${evidence(ctx.state(), doing)}`);
            continue;
        }
        if (stand) {
            const crate = s.nearbyLocs.find(
                l => l.x === stand.crate.x && l.z === stand.crate.z && /^goutweed crate$/i.test(l.name),
            );
            if (!crate) return { fail: `no Goutweed Crate at (${stand.crate.x}, ${stand.crate.z})` };
            const searched = yield* interactLoc(crate, /^search$/i);
            if (!searched.ok) return { fail: searched.message };
            doing = 'searching a crate';
            const got = yield* watch(ctx, 'goutweed', SEARCH_TICKS, n => held(n) > before, true);
            if (got === 'caught') return yield* caughtByGuard(ctx, doing);
            if (got === 'timeout') {
                yield* log(`Search gave no goutweed: ${evidence(ctx.state(), doing)}`);
                continue;
            }
            // The sleeping guard's knockout is the expected one here.
            yield* watch(
                ctx,
                'sleeping guard knockout',
                KNOCKOUT_TICKS,
                n => chebyshev({ x: n.player!.worldX, z: n.player!.worldZ }, LANDING) <= 1,
                false,
            );
            TIMEOUTS.clear(ctx);
            CATCHES.clear(ctx);
            return;
        }
        const search = {
            from: here,
            goal: (t: Tile) =>
                door
                    ? t.x === DOOR_STAND.x && t.z === DOOR_STAND.z
                    : CRATE_STANDS.some(c => c.x === t.x && c.z === t.z),
            routes: door ? m.routes.corridor : m.routes.room,
            speed: p.runEnergy > 0 ? 2 : 1,
            danger: (ahead: number) => m.tracker.danger(behind + ahead),
            horizon: HORIZON,
            way: steps.way.slice(Math.min(steps.behind, stateLag(s))),
        };
        // With steps underway the next one queues behind them, so it can be that much late and change nothing.
        const most = usualDelay(m.took) - 1;
        const late = { now: Math.max(0, most + stateLag(s) - behind), most };
        const quickest = planRun(search);
        // With no quick way there is no safe one either.
        const horizon = quickest?.ticks == null ? 0 : Math.min(HORIZON, quickest.ticks + SAFE_WAY_TICKS);
        const safest = most && horizon ? planRun({ ...search, late, horizon, looks: SAFE_WAY_LOOKS }) : null;
        const plan = safest?.ticks != null ? safest : quickest;
        // Waiting for a patrol to pass helps only where there is a way there with no guard about.
        if (plan?.ticks == null && planRun({ ...search, danger: () => new Set<number>() })?.ticks == null) {
            const stuck = evidence(s, `no path ${door ? 'to the door' : 'to a crate'}`);
            yield* log(stuck);
            yield* ticks(1);
            return TIMEOUTS.miss(ctx, stuck);
        }
        if (plan && !same(plan.next, here)) {
            steps.send(s.tick, plan.next);
            // Not the walkTo op: each tick's step is chosen against the guards, and the op routes and waits for arrival.
            yield* send({ type: 'walkTo', x: plan.next.x, z: plan.next.z, running: true, reason: 'sneak' });
        }
        yield* wait('sneak', n => n.tick > s.tick, 1);
    }
    const last = evidence(ctx.state(), doing);
    yield* log(`attempt timed out ${last}`);
    return TIMEOUTS.miss(ctx, last);
}

export default defineTask({
    name: 'goutweed',
    description:
        'Steals goutweed from the Troll Stronghold storeroom, stepping round the patrolling guards. ' +
        'Each Search of a Goutweed Crate gives one and the sleeping guard knocks the bot back to the storeroom door, so it repeats until the pack is full (or `count` is held), done `full`; or HP is under ' +
        `${EAT_LINE} with no food, done \`low-hp\`. ` +
        'Fails after 15 catches or 5 timed-out attempts in a row. It may start in combat, and must start inside the storeroom; getting there and out is a plan’s job.',
    rules: ["Needs Eadgar's Ruse done (the storeroom unlocked) and a free inventory slot."],
    outcomes: {
        full: 'The pack is full, or `count` goutweed are held.',
        'low-hp': `HP is under ${EAT_LINE} with no food left.`,
    },
    spots: ['Storeroom door (2869,10085); the knockout lands at (2865,10088), where a run starts.'],
    params: Params,
    memory: (): Memory => ({
        tracker: new PatrolTracker(guardLoops()),
        steps: null,
        hp: 0,
        routes: null,
        took: Array(LONGEST_DELAY + 1).fill(0),
        startHeld: null,
        caught: 0,
        damage: 0,
    }),
    diagnostics: ctx => {
        const { startHeld, caught, damage } = ctx.memory;
        if (startHeld === null) return {};
        const goutweed = held(ctx.state()) - startHeld;
        const ticksPerGoutweed = goutweed > 0 ? Math.round((ctx.state().tick - ctx.startTick) / goutweed) : null;
        return { diagnostics: { goutweed, ticksPerGoutweed, caught, damage } };
    },
    // The guards cannot be fought, so a knockout's combat flag must not refuse the next run.
    startInCombat: () => true,
    // Out of food the run goes on until `eatBelow`, then ends done.
    keepGoingWithoutFood: () => true,
    stepTimeoutMs: 120_000,
    silent: SILENT,

    preflight(ctx) {
        const s = ctx.state();
        if (!inStoreroom(s)) return 'not in the Troll Stronghold storeroom';
        if (ctx.inventoryFull() && !held(s)) return 'no free inventory slot for goutweed';
        return null;
    },

    steps: [
        {
            name: 'full',
            when: ctx =>
                ctx.inventoryFull() || (ctx.params.count !== undefined && held(ctx.state()) >= ctx.params.count),
            run: ctx => ({ done: `holding ${held(ctx.state())} goutweed`, code: 'full' }),
        },
        {
            name: 'low-hp',
            when: ctx => lowHp(ctx.state(), ctx.params) && !findFood(ctx.state()),
            run: ctx => ({
                done: `hp ${ctx.state().player!.hp} and no food, holding ${held(ctx.state())} goutweed`,
                code: 'low-hp',
            }),
        },
        eatStep<GoutweedParams, Memory>({
            wants: (s, p) => lowHp(s, p) && !!findFood(s),
            food: findFood,
            streak: EATS,
            failText: (f, r) => `could not eat ${f.name}: ${r.message}`,
        }),
        {
            name: 'outside',
            when: ctx => !inStoreroom(ctx.state()),
            run: () => ({ fail: 'left the storeroom' }),
        },
        { name: 'steal', when: () => true, run: steal },
    ],
});
