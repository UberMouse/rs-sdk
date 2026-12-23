import { z } from 'zod/v4';
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { drop, dropOres } from '../actions/drop';
import { castMeetsEdge } from '../actions/held-queue';
import { interactLoc } from '../actions/interact';
import { MINE_OPTION, MINE_WAIT_TICKS, mine } from '../actions/mine';
import { log, type Op, send, ticks, wait } from '../core/op';
import { type Area, AreaSchema, refuseArea, walkToArea } from '../lib/area';
import { lostInARow } from '../lib/lost';
import { counted, gathering, type GatherMemory, nearestTarget, uncontestedTarget } from '../lib/gather';
import { ableOf, PICKAXE, resolve } from '../lib/intents';
import { UNDER_ATTACK_NOTE } from '../lib/interrupts';
import { heldCount } from '../lib/items';
import { refuseSkillLevel, stopWhenFullStep } from '../lib/preflight';
import { ESSENCE_ROCK_SPOTS, inEssenceMine, nearestPoint } from '../lib/runecraft';
import { patternParam } from '../lib/spot';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { countItems, exactName, ticksToSeconds } from '../lib/util';

/**
 * Every rock is named "Rocks" and a mined-out rock is still named "Rocks" with a Mine option
 * (plainrock1/2, ids 450/452), so rock types are told apart by loc id only. Ids from
 * server/content/pack/loc.pack, levels from skill_mining/configs/mine.dbrow.
 * The four ids per type are rock1, rock2 and the macro_ variants of both.
 */
const ROCK_NAMES = [
    'clay',
    'copper',
    'tin',
    'iron',
    'silver',
    'coal',
    'gold',
    'mithril',
    'adamantite',
    'runite',
    'essence',
] as const;
type RockName = (typeof ROCK_NAMES)[number];

/** respawnTicks is rock_respawnrate from mine.dbrow (game ticks). */
export const ROCKS = {
    clay: { level: 1, respawnTicks: 6, ore: 'Clay', ids: [2108, 2109, 2137, 2138] },
    copper: { level: 1, respawnTicks: 10, ore: 'Copper ore', ids: [2090, 2091, 2119, 2120] },
    tin: { level: 1, respawnTicks: 10, ore: 'Tin ore', ids: [2094, 2095, 2123, 2124] },
    iron: { level: 15, respawnTicks: 20, ore: 'Iron ore', ids: [2092, 2093, 2121, 2122] },
    silver: { level: 20, respawnTicks: 200, ore: 'Silver ore', ids: [2100, 2101, 2129, 2130] },
    coal: { level: 30, respawnTicks: 100, ore: 'Coal', ids: [2096, 2097, 2125, 2126] },
    gold: { level: 40, respawnTicks: 200, ore: 'Gold ore', ids: [2098, 2099, 2127, 2128] },
    mithril: { level: 55, respawnTicks: 400, ore: 'Mithril ore', ids: [2102, 2103, 2131, 2132] },
    adamantite: { level: 70, respawnTicks: 800, ore: 'Adamantite ore', ids: [2104, 2105, 2133, 2134] },
    runite: { level: 85, respawnTicks: 2400, ore: 'Runite ore', ids: [2106, 2107, 2135, 2136] },
    // Rune Essence Mine rock (id 2491): never depletes, so respawnTicks is a nominal 1.
    essence: { level: 1, respawnTicks: 1, ore: 'Rune essence', ids: [2491] },
} as const satisfies Record<RockName, { level: number; respawnTicks: number; ore: string; ids: readonly number[] }>;

/** Minimum no-rock wait before failing (2 min); a rock respawns in at most its listed ticks (mining.rs2 only scales them down by player count). */
const MIN_GIVE_UP_TICKS = 300;
/** Added to the slowest listed rock's respawn so a rock that appears just late is still seen (30 s). */
const GIVE_UP_MARGIN_TICKS = 75;
/** Each respawn wait is this long, so a step stays far inside the step budget however long the give-up is. */
const RESPAWN_CHUNK_TICKS = 100;
/** Runite respawns in ~24 min, longer than the progress watchdog can be stretched to, so it is refused. */
const REFUSED_ROCKS: readonly RockName[] = ['runite'];
/** How long the no-rock wait lasts for a rock that respawns in `respawn` ticks. */
const giveUpTicksFor = (respawn: number) => Math.max(MIN_GIVE_UP_TICKS, respawn + GIVE_UP_MARGIN_TICKS);
/** Consecutive failed attempts before the task fails. */
const MINE_FAIL_LIMIT = 8;
const MINE_FAILS = failStreak({
    name: 'mineFails',
    limit: MINE_FAIL_LIMIT,
    worstTicks: MINE_WAIT_TICKS,
    what: 'attempts',
});

const Params = z.object({
    rock: z
        .union([z.enum(ROCK_NAMES), z.array(z.enum(ROCK_NAMES)).min(1)])
        .describe(
            'The rock type to mine, or a list of types: the nearest minable rock of any listed type is mined, one with another player beside it only when none is free. `essence` is the Rune Essence Mine rock (reach it with the essence-mine task) and never depletes.',
        ),
    area: AreaSchema.optional().describe(
        "Where to mine: only rocks inside it are worked, and the bot walks back when further than `radius`. Without it the bot mines wherever it stands; for `essence` inside the Rune Essence Mine it walks to the nearest of the mine's four rock clusters when none is in view (teleport landings can be far from every rock).",
    ),
    onFull: z
        .enum(['drop', 'stop'])
        .default('drop')
        .describe(
            'What to do when the inventory is full. "drop" drops each ore as it is mined, and also all ore of the listed types held before the run (nothing accumulates; a backstop step drops ore if the inventory fills anyway); a full inventory of other items fails the run. Use it for cheap ores. "stop" ends the run done ("inventory full: N ores") holding the ore, e.g. to smelt; ore held before the run counts toward the full load. Use it for valuable ores.',
        ),
    makeRoom: z
        .array(patternParam('An inventory item, by name.'))
        .min(1)
        .optional()
        .describe(
            'Drop these (a stack whole) when the inventory is full, for one more ore each: with `onFull` "stop" the run then ends on ore alone. The drop goes out with the next click and costs no ticks; a stack to keep has to be picked up again.',
        ),
    count: z.number().int().positive().optional().describe('Stop after mining this many ores in this run.'),
});

type MiningParams = z.infer<typeof Params>;
type Ctx = TaskContext<MiningParams, GatherMemory>;

interface Derived {
    rocks: RockName[];
    oreNames: string[];
    /** Exactly the listed rocks' ores, so other items never count. */
    orePattern: RegExp;
    ids: Set<number>;
    giveUpTicks: number;
}

const derivedCache = new WeakMap<MiningParams, Derived>();
/** Everything derived from the params, computed once per run (it is read on every state tick). */
function derive(params: MiningParams): Derived {
    let d = derivedCache.get(params);
    if (!d) {
        const rocks = [...new Set(Array.isArray(params.rock) ? params.rock : [params.rock])];
        const oreNames = rocks.map(r => ROCKS[r].ore);
        const slowest = Math.max(...rocks.map(r => ROCKS[r].respawnTicks));
        d = {
            rocks,
            oreNames,
            orePattern: new RegExp(oreNames.map(n => exactName(n).source).join('|'), 'i'),
            ids: new Set(rocks.flatMap(r => ROCKS[r].ids)),
            giveUpTicks: giveUpTicksFor(slowest),
        };
        derivedCache.set(params, d);
    }
    return d;
}

const oresHeld = (ctx: Ctx) => countItems(ctx.state(), derive(ctx.params).orePattern);

/** Within this many tiles of a rock cluster's rock the bot sees it (walkToArea stops 2 tiles short). */
const ESSENCE_SPOT_RADIUS = 3;

/**
 * Aubury's teleport lands the bot at one of 22 spots of the Rune Essence Mine, some further than the
 * view from every rock, and the rocks form four clusters. With no `area` and no essence rock in view,
 * the nearest known rock cluster to walk to (null: not in the mine, an area is set, or already there).
 */
function essenceSpotToWalkTo(ctx: Ctx): Area | null {
    const { area } = ctx.params;
    const s = ctx.state();
    if (area || !derive(ctx.params).rocks.includes('essence') || !inEssenceMine(s) || !s.player) return null;
    const spot = nearestPoint(ctx, ESSENCE_ROCK_SPOTS);
    return ctx.distanceTo(spot.x, spot.z) > ESSENCE_SPOT_RADIUS ? { ...spot, radius: ESSENCE_SPOT_RADIUS } : null;
}

function* walkToSpot(ctx: Ctx, spot: Area): Op<Outcome> {
    const failure = yield* walkToArea(ctx, spot);
    return failure ? { fail: failure } : undefined;
}

/** Mined-out rocks keep their Mine option, so they are told apart by loc id. */
const isRock = (params: MiningParams) => {
    const { ids } = derive(params);
    return (r: NearbyLoc) => ids.has(r.id) && r.reachable === true && r.options.some(o => MINE_OPTION.test(o));
};

/** The slots `makeRoom` names, when the pack is full of them and ore. */
const roomToMake = (ctx: Ctx) => {
    const patterns = (ctx.params.makeRoom ?? []).map(p => new RegExp(p, 'i'));
    return ctx.inventoryFull() ? ctx.state().inventory.filter(i => patterns.some(p => p.test(i.name))) : [];
};

/** The first to finish gets a rock's ore, but essence is there for everybody. */
const nextRock = (ctx: Ctx) => {
    const { area } = ctx.params;
    return derive(ctx.params).rocks.includes('essence')
        ? nearestTarget(ctx.state(), isRock(ctx.params), area)
        : uncontestedTarget(ctx.state(), isRock(ctx.params), area, lostInARow(ctx));
};

/** Ticks the click on the rock gets to show the bot running. */
const MOVE_TICKS = 2;
/**
 * Ticks beside the rock with no swing before it is clicked again; one begins within 2, and shows a tick later at the real
 * server's delay. The click after a carried cast can reach the server while the cast still holds the bot, and is lost.
 */
const SWING_TICKS = 5;

/**
 * The run to the next rock a carried cast goes on, or undefined for no cast now. The cast costs what its hold is longer
 * than the run, and standing it costs the whole hold: a rock at least the hold and a tile away has a run of half the hold
 * or more. With no rock to mine the cast is free standing.
 */
function castOnTheWay(ctx: Ctx): { rock: NearbyLoc | null; maxHold: number } | undefined {
    const s = ctx.state();
    if (!ctx.carry || !s.player) return undefined;
    const rock = nextRock(ctx) ?? null;
    const maxHold = rock ? rock.distance - 1 : Infinity;
    const cast = ctx.carry.castReady(s, maxHold);
    const at = { x: s.player.worldX, z: s.player.worldZ };
    if (!cast || (rock && castMeetsEdge(at, at, rock, cast.hold))) return undefined;
    return { rock, maxHold };
}

const rocks = gathering<MiningParams>({
    step: 'mine',
    isTarget: isRock,
    target: params => `${derive(params).rocks.join('/')} rock`,
    giveUpTicks: params => derive(params).giveUpTicks,
    choose: nextRock,
    waitLabel: 'rock respawn',
    maxGiveUpTicks: giveUpTicksFor(ROCKS.adamantite.respawnTicks),
    chunkTicks: RESPAWN_CHUNK_TICKS,
    streaks: [MINE_FAILS],
    // Drop as you go: the drop is sent in the same tick as the next click and costs no swing, so the inventory rarely
    // fills. This also drops ore held from before the run.
    *before(ctx, rock) {
        if (ctx.params.onFull === 'drop') yield* dropOres(ctx, derive(ctx.params).orePattern);
        // Dropped for an ore to come now: with every rock mined out it stays in the pack until one is back.
        if (!rock) return;
        for (const i of roomToMake(ctx))
            yield* send({ type: 'dropItem', slot: i.slot, reason: `drop ${i.name} for room` });
    },
    seek(ctx) {
        const spot = essenceSpotToWalkTo(ctx);
        return spot && walkToSpot(ctx, spot);
    },
    *take(ctx, rock) {
        const got = yield* mine(ctx, rock, derive(ctx.params).orePattern, {
            ...(ctx.carry && { startTicks: SWING_TICKS }),
        });
        if (got.ok) ctx.memory.taken++;
        // Not a failed try: the next step makes room again or stops on the full pack.
        if (!got.ok && got.reason === 'pack-full') {
            yield* log(got.message);
            return undefined;
        }
        return yield* counted(ctx, MINE_FAILS, 'mine', got, 'rock-gone');
    },
});

const [backToArea, takeRock] = rocks.steps;
// Ore a carried cast made a bar of was mined too: a pack of bars and a gem ends the run done.
const full = stopWhenFullStep<MiningParams, GatherMemory>(
    'ores',
    ctx => oresHeld(ctx) || ctx.memory.taken,
    ctx => ({
        fail: `inventory full with no ${derive(ctx.params).oreNames.join('/')}`,
    }),
);

export default defineTask({
    name: 'mining',
    description:
        'Mines the nearest minable rock of one or more types, repeating until stopped. ' +
        `When every listed rock in reach is mined out it waits for respawns, up to max(${MIN_GIVE_UP_TICKS} ticks, ` +
        `slowest listed rock respawn ticks + ${GIVE_UP_MARGIN_TICKS} ticks) (${ticksToSeconds(MIN_GIVE_UP_TICKS)} s for rocks up to gold, ` +
        `mithril ${ticksToSeconds(giveUpTicksFor(ROCKS.mithril.respawnTicks))} s, adamantite ${ticksToSeconds(giveUpTicksFor(ROCKS.adamantite.respawnTicks))} s), then fails: ` +
        'with `area` "area depleted: no reachable <rock> rock in radius N for Ns", without it "no reachable <rock> rock nearby for Ns". ' +
        `${UNDER_ATTACK_NOTE} ` +
        'Refuses areas reaching the Wilderness.',
    rules: [
        `Refuses rock ${REFUSED_ROCKS.join(', ')}: its ~24 min respawn outlasts the progress watchdog (the engine's check that a task keeps making progress).`,
        `Needs a pickaxe in the inventory or worn, usable at the base Mining level, and the base Mining level of every listed rock: ${ROCK_NAMES.filter(
            r => !REFUSED_ROCKS.includes(r),
        )
            .map(r => `${r} ${ROCKS[r].level}`)
            .join(', ')}.`,
        'Rock `essence` needs `onFull` "stop": "drop" is refused.',
    ],
    spots: [
        "Bob's Brilliant Axes in Lumbridge sells a bronze pickaxe.",
        'SE Varrock mine at (3285,3365): copper and tin.',
    ],
    params: Params,
    ...rocks.task,

    preflight(ctx) {
        const s = ctx.state();
        const d = derive(ctx.params);
        const refused = d.rocks.find(r => REFUSED_ROCKS.includes(r));
        if (refused) return `${refused} respawns too slowly for this task's progress watchdog`;
        const pickaxe = resolve(PICKAXE, {
            ...ableOf(s),
            held: n => heldCount(s, exactName(n)),
            bank: () => undefined,
        });
        if (pickaxe.from === 'unseen') return pickaxe.reason;
        for (const r of d.rocks) {
            const low = refuseSkillLevel(s, 'Mining', ROCKS[r].level, r);
            if (low) return low;
        }
        if (d.rocks.includes('essence') && ctx.params.onFull === 'drop')
            return 'rune essence must be mined with onFull "stop" ("drop" would drop it)';
        return refuseArea(ctx.params.area);
    },

    steps: [
        {
            name: 'stop-count',
            when: ctx => ctx.params.count !== undefined && ctx.memory.taken >= ctx.params.count,
            run: ctx => ({ done: `mined ${ctx.memory.taken} ores` }),
        },
        { ...full, when: ctx => full.when(ctx) && roomToMake(ctx).length === 0 },
        {
            name: 'drop-ores',
            when: ctx => ctx.params.onFull === 'drop' && ctx.inventoryFull(),
            *run(ctx) {
                const d = derive(ctx.params);
                // One drop per distinct ore item; no-item means it already left the inventory.
                const failures: string[] = [];
                for (const name of d.oreNames) {
                    const dropped = yield* drop(ctx, exactName(name));
                    if (!dropped.ok && dropped.reason !== 'no-item') failures.push(dropped.message);
                }
                if (ctx.inventoryFull()) {
                    const others = ctx.state().inventory.filter(i => !d.orePattern.test(i.name));
                    const names = others.map(i => (i.count > 1 ? `${i.name} x${i.count}` : i.name)).join(', ');
                    const why = failures.length > 0 ? `; drop errors: ${failures.join('; ')}` : '';
                    return { fail: `inventory full of non-ore items: ${names}${why}` };
                }
            },
        },
        backToArea,
        {
            name: 'cast-on-the-way',
            when: ctx => castOnTheWay(ctx) !== undefined,
            *run(ctx) {
                const way = castOnTheWay(ctx);
                const from = ctx.state().player;
                if (!way || !from) return;
                const { rock, maxHold } = way;
                if (rock) {
                    const sent = yield* interactLoc(rock, MINE_OPTION);
                    if (!sent.ok) return MINE_FAILS.miss(ctx, sent.message);
                    // The cast keeps a path already run on, but one read in the click's own tick stops it.
                    const moved = (s: BotWorldState) =>
                        s.player?.worldX !== from.worldX || s.player.worldZ !== from.worldZ;
                    yield* wait('run to the rock', moved, MOVE_TICKS);
                }
                const cast = yield* ctx.carry!.castNow(ctx, maxHold);
                // The click on the rock went with the cast: the next step clicks it again once the hold is over.
                if (cast) yield* ticks(cast.hold);
            },
        },
        takeRock,
    ],
});
