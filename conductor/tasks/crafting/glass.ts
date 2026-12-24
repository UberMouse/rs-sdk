// The Entrana glass loop (`method` "glass" of the crafting task): seaweed spawns, range, sand pit, furnace, then the orbs
// blown on the walks.
import type { BotWorldState, NearbyLoc } from '../../../sdk/types';
import { HeldQueue, type HeldRecipe, workQueue } from '../../actions/held-queue';
import { pickup } from '../../actions/pickup';
import { useEachOnLoc } from '../../actions/use';
import { log, type Op, type Outcome } from '../../core/op';
import { type AreaWatch, newAreaWatch } from '../../lib/area-watch';
import { mayTake } from '../../lib/ground-owner';
import { refuseSkillLevel } from '../../lib/preflight';
import { waitForRespawn } from '../../lib/respawn';
import { walkUpTo } from '../../lib/station';
import { failStreak } from '../../lib/streak';
import type { Step, TaskContext } from '../../lib/task';
import { countItemId, findSkill, INVENTORY_SLOTS } from '../../lib/util';
import { ATTEMPT_SILENT_TICKS, FAIL_LIMIT, OP_MAX_TICKS } from './limits';

interface GlassParams {
    method: string;
    laps?: number;
}
export interface GlassMemory {
    /** The glass lap's step; null before the first, when the pack says it (stageOf). */
    stage: Stage | null;
    laps: number;
    noSpawnSince: number | null;
    /** The glass queue of a run whose phase carries none. */
    queue: HeldQueue | null;
    watch: AreaWatch;
}
export const newGlass = (): GlassMemory => ({
    stage: null,
    laps: 0,
    noSpawnSince: null,
    queue: null,
    watch: newAreaWatch(),
});
type Ctx = TaskContext<GlassParams, GlassMemory>;

const SEAWEED_ID = 401;
const SODA_ASH_ID = 1781;
const SAND_ID = 1783;
const BUCKET_ID = 1925;
const MOLTEN_GLASS_ID = 1775;
const ORB_ID = 567;
const PIPE_ID = 1785;
const FURNACE_ID = 2781;
/** Stafforb's level in skill_crafting/configs/glass. */
export const ORB_LEVEL = 46;
/** A dark bear (level 19) wanders among the seaweed and killed a 10 Hitpoints character. */
export const GLASS_MIN_HITPOINTS = 30;

/** Uses on the pipe and the orbs' drop, for a phase's `carry`: glass is blown on the walks and the orbs dropped. */
export const blowing = (): HeldRecipe[] => [
    {
        label: 'blow orbs',
        use: PIPE_ID,
        on: MOLTEN_GLASS_ID,
        skill: 'Crafting',
        level: ORB_LEVEL,
        make: { option: 'orb' },
    },
    { label: 'drop orbs', use: ORB_ID, skill: 'Crafting', level: 1, drop: true },
];

interface Spawn {
    x: number;
    z: number;
    /** Where to stand for an item on a blocked tile. */
    stand?: { x: number; z: number };
}
/**
 * The seaweed spawns (maps m43_52) in the order they are taken, from the side the furnace walk arrives at to the range
 * side. Two more, (2803,3382) and (2804,3385), lie two tiles off any path.
 */
export const SEAWEED_TOUR: readonly Spawn[] = [
    { x: 2807, z: 3384 },
    { x: 2805, z: 3381 },
    { x: 2804, z: 3380 },
    { x: 2805, z: 3384, stand: { x: 2806, z: 3384 } },
    { x: 2807, z: 3386, stand: { x: 2807, z: 3385 } },
    { x: 2809, z: 3388, stand: { x: 2809, z: 3387 } },
    { x: 2810, z: 3387 },
    { x: 2809, z: 3385 },
];
const GLASS_SPOTS = {
    seaweed: { x: 2807, z: 3383 },
    range: { x: 2821, z: 3352 },
    sand: { x: 2817, z: 3343 },
    furnace: { x: 2832, z: 3351 },
};
/** The bot is at the seaweed (and takes spawns without a walk of its own) within this many tiles of the patch. */
const AT_SEAWEED = 10;
/** A lap goes on to the range with this many seaweed once no spawn is up; fewer, and it waits. */
const SHORT_LAP = 4;
/** How long with no seaweed up at all before failing: a ground spawn comes back in about 100 ticks, and others take it too. */
export const SEAWEED_GIVE_UP_TICKS = 1500;
/** One wait for a respawn, within the step's budget. */
const SEAWEED_WAIT_CHUNK_TICKS = 50;

export const GLASS_FAILS = failStreak({
    name: 'glassFails',
    limit: FAIL_LIMIT,
    worstTicks: ATTEMPT_SILENT_TICKS,
    what: 'glass steps',
});

type Stage = 'pick' | 'cook' | 'fill' | 'smelt';

/** The tile is on Entrana (any floor): the island and the ship moored at it. */
export const inEntranaBounds = (worldX: number, worldZ: number) =>
    worldX >= 2795 && worldX <= 2880 && worldZ >= 3325 && worldZ <= 3405;
export const onEntrana = (s: BotWorldState) => {
    const p = s.player;
    return !!p && p.level === 0 && inEntranaBounds(p.worldX, p.worldZ);
};
const glass = (ctx: Ctx) => ctx.params.method === 'glass';
const count = (ctx: Ctx, id: number) => countItemId(ctx.state(), id);
/** Seaweed to hold before cooking: one per bucket not already matched by soda ash. */
const seaweedWanted = (ctx: Ctx) =>
    Math.max(0, Math.min(SEAWEED_TOUR.length, count(ctx, BUCKET_ID) + count(ctx, SAND_ID) - count(ctx, SODA_ASH_ID)));
/** Where the pack says a lap stands, for a run that starts in the middle of one. */
function stageOf(ctx: Ctx): Stage {
    if (ctx.memory.stage) return ctx.memory.stage;
    const seaweed = count(ctx, SEAWEED_ID);
    const ash = count(ctx, SODA_ASH_ID);
    if (seaweed > 0) return seaweed >= seaweedWanted(ctx) ? 'cook' : 'pick';
    if (ash === 0) return 'pick';
    return count(ctx, SAND_ID) < ash && count(ctx, BUCKET_ID) > 0 ? 'fill' : 'smelt';
}
const inStage = (stage: Stage) => (ctx: Ctx) => glass(ctx) && stageOf(ctx) === stage;
const lapsDone = (ctx: Ctx) => ctx.params.laps !== undefined && ctx.memory.laps >= ctx.params.laps;
const glassHeld = (ctx: Ctx) => count(ctx, MOLTEN_GLASS_ID) + count(ctx, ORB_ID);

/** The glass and orbs the walks leave are worked standing: without a carry, when the pack lacks room, and at the end. */
function mustBlow(ctx: Ctx): boolean {
    if (glassHeld(ctx) === 0) return false;
    if (lapsDone(ctx)) return true;
    if (stageOf(ctx) !== 'pick') return false;
    const free = INVENTORY_SLOTS - ctx.state().inventory.length;
    return !ctx.carry || free < seaweedWanted(ctx) - count(ctx, SEAWEED_ID);
}

/** Walks to the station's stand tile and runs `op` on the loc `name` beside it, counting failures. */
function* atStation(
    ctx: Ctx,
    stand: { x: number; z: number },
    what: string,
    is: (loc: NearbyLoc) => boolean,
    op: (loc: NearbyLoc) => Op<{ ok: true } | { ok: false; message: string }>,
): Op<Outcome> {
    const failed = yield* walkUpTo(ctx, stand, OP_MAX_TICKS);
    if (failed) return GLASS_FAILS.miss(ctx, failed);
    const loc = ctx
        .state()
        .nearbyLocs.filter(l => is(l) && Math.max(Math.abs(l.x - stand.x), Math.abs(l.z - stand.z)) <= 3)
        .sort((a, b) => a.distance - b.distance)[0];
    if (!loc) return GLASS_FAILS.miss(ctx, `no ${what} at (${stand.x},${stand.z})`);
    const r = yield* op(loc);
    if (r.ok) {
        GLASS_FAILS.clear(ctx);
        return;
    }
    yield* log(`glass step failed at ${loc.name}: ${r.message}`);
    return GLASS_FAILS.miss(ctx, r.message);
}

function* pickSeaweed(ctx: Ctx): Op<Outcome> {
    const have = count(ctx, SEAWEED_ID);
    if (have >= seaweedWanted(ctx)) {
        ctx.memory.stage = 'cook';
        return;
    }
    if (ctx.inventoryFull()) return { fail: 'inventory full: no room for seaweed' };
    if (ctx.distanceTo(GLASS_SPOTS.seaweed.x, GLASS_SPOTS.seaweed.z) > AT_SEAWEED) {
        const failed = yield* walkUpTo(ctx, GLASS_SPOTS.seaweed, OP_MAX_TICKS, 3);
        if (failed) return GLASS_FAILS.miss(ctx, failed);
        return;
    }
    const lying = (s: BotWorldState, t: Spawn) =>
        s.groundItems.find(g => g.id === SEAWEED_ID && g.x === t.x && g.z === t.z && mayTake(s, g));
    const spawn = SEAWEED_TOUR.find(t => lying(ctx.state(), t));
    if (!spawn) {
        if (have >= SHORT_LAP) {
            ctx.memory.stage = 'cook';
            return;
        }
        return yield* waitForRespawn(ctx, {
            since: { get: () => ctx.memory.noSpawnSince, set: t => (ctx.memory.noSpawnSince = t) },
            giveUpTicks: SEAWEED_GIVE_UP_TICKS,
            chunkTicks: SEAWEED_WAIT_CHUNK_TICKS,
            label: 'seaweed respawn',
            until: s => SEAWEED_TOUR.some(t => lying(s, t)),
            log: 'no seaweed up, waiting for a respawn',
            watch: ctx.memory.watch,
            seen: () => undefined,
            target: 'seaweed',
            area: undefined,
        });
    }
    ctx.memory.noSpawnSince = null;
    if (spawn.stand) {
        const failed = yield* walkUpTo(ctx, spawn.stand, OP_MAX_TICKS, 0);
        if (failed) return GLASS_FAILS.miss(ctx, failed);
    }
    const item = lying(ctx.state(), spawn);
    if (!item) return;
    const r = yield* pickup(ctx, item);
    if (r.ok) {
        GLASS_FAILS.clear(ctx);
        return;
    }
    if (r.reason === 'taken-by-other') return;
    yield* log(`pickup of seaweed at (${spawn.x},${spawn.z}) failed: ${r.message}`);
    return GLASS_FAILS.miss(ctx, r.message);
}

export const glassSteps: Step<GlassParams, GlassMemory>[] = [
    {
        name: 'glass-finish',
        when: ctx => glass(ctx) && lapsDone(ctx) && glassHeld(ctx) === 0,
        run: ctx => ({ done: `made and blew the glass of ${ctx.memory.laps} laps` }),
    },
    {
        name: 'blow',
        when: ctx => glass(ctx) && mustBlow(ctx),
        *run(ctx) {
            const queue = ctx.carry ?? (ctx.memory.queue ??= new HeldQueue(blowing()));
            if (!queue.hasWork(ctx.state()))
                return { fail: `cannot blow or drop the ${glassHeld(ctx)} glass and orbs held` };
            yield* workQueue(ctx, queue);
        },
    },
    {
        name: 'pick',
        when: inStage('pick'),
        run: pickSeaweed,
    },
    {
        name: 'cook',
        when: inStage('cook'),
        *run(ctx) {
            if (count(ctx, SEAWEED_ID) === 0) {
                ctx.memory.stage = 'fill';
                return;
            }
            ctx.memory.stage = 'cook';
            return yield* atStation(
                ctx,
                GLASS_SPOTS.range,
                'range',
                l => /^(range|stove)$/i.test(l.name),
                range => useEachOnLoc(ctx, SEAWEED_ID, range),
            );
        },
    },
    {
        name: 'fill',
        when: inStage('fill'),
        *run(ctx) {
            if (count(ctx, BUCKET_ID) === 0 || count(ctx, SAND_ID) >= count(ctx, SODA_ASH_ID)) {
                ctx.memory.stage = 'smelt';
                return;
            }
            ctx.memory.stage = 'fill';
            return yield* atStation(
                ctx,
                GLASS_SPOTS.sand,
                'sand pit',
                l => /^sand ?pit$/i.test(l.name),
                pit => useEachOnLoc(ctx, BUCKET_ID, pit),
            );
        },
    },
    {
        name: 'smelt',
        when: inStage('smelt'),
        *run(ctx) {
            if (count(ctx, SAND_ID) === 0 || count(ctx, SODA_ASH_ID) === 0) {
                ctx.memory.stage = 'pick';
                ctx.memory.laps++;
                yield* log(`lap ${ctx.memory.laps} done`);
                return;
            }
            ctx.memory.stage = 'smelt';
            return yield* atStation(
                ctx,
                GLASS_SPOTS.furnace,
                'furnace',
                l => l.id === FURNACE_ID,
                furnace => useEachOnLoc(ctx, SAND_ID, furnace),
            );
        },
    },
];

/** Why the glass loop cannot start from `s`, or null. */
export function refuseGlass(s: BotWorldState): string | null {
    const low = refuseSkillLevel(s, 'Crafting', ORB_LEVEL, 'unpowered orb');
    if (low) return low;
    const hp = findSkill(s, 'Hitpoints')?.baseLevel ?? 0;
    if (hp < GLASS_MIN_HITPOINTS)
        return `glass needs ${GLASS_MIN_HITPOINTS} Hitpoints for the bear at the seaweed, bot has ${hp}`;
    if (!onEntrana(s)) return 'glass: not on Entrana (sail from the Port Sarim monk with nothing worn)';
    if (countItemId(s, PIPE_ID) === 0) return 'no glassblowing pipe in inventory';
    if (countItemId(s, BUCKET_ID) + countItemId(s, SAND_ID) === 0) return 'no bucket in inventory';
    return null;
}
