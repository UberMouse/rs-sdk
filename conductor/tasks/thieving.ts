import { z } from 'zod/v4';
import type { BotWorldState, NearbyNpc } from '../../sdk/types';
import { approach, decideApproach, npcTarget } from '../actions/approach';
import { EAT_ATTEMPT_TICKS, eatDelayLeft, sendEat } from '../actions/eat';
import {
    PICKPOCKET_APPROACH_TICKS,
    PICKPOCKET_OPTION,
    PICKPOCKET_RESOLVE_TICKS,
    PICKPOCKET_XP_TICKS,
    pickpocket,
    STUN_MARGIN_TICKS,
    STUN_TICKS,
} from '../actions/pickpocket';
import { castOf, readyCast } from '../actions/held-queue';
import { collisionPaths } from '../actions/paths';
import { WALK_MAX_TICKS } from '../actions/walk';
import { log, type Op, send, ticks } from '../core/op';
import { areaWatchReport, orOthers, type AreaWatch, newAreaWatch, outsideSighting, trackIdle } from '../lib/area-watch';
import { AreaSchema, inArea, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS, walkToArea } from '../lib/area';
import { foodInInventory, wantsToEat } from '../lib/eat-step';
import { refuseSkillLevel } from '../lib/preflight';
import { gainedOne, lostOne } from '../lib/lost';
import { failStreak } from '../lib/streak';
import { defineTask, type TaskContext } from '../lib/task';
import { LOW_HP_FRACTION } from '../lib/threat';
import { countItemId, exactName } from '../lib/util';
import { isInWilderness } from '../lib/wilderness';
import { alching } from './spell-items';

interface PickpocketNpc {
    /** Thieving level needed. */
    level: number;
    /** HP one caught attempt costs. */
    damage: number;
    /** Ticks a caught attempt stuns the bot for. */
    stun: number;
}
const npcRow = (level: number, damage: number, stun = STUN_TICKS): PickpocketNpc => ({ level, damage, stun });

/**
 * Each pickpocketable NPC by lower-case name, from
 * server/content/scripts/skill_thieving/configs/pickpocking/pickpocket.dbrow (a unit test checks every
 * row here against that file). The Viking quest NPCs (level 45, individually named, locked behind the
 * quest) are left out.
 */
export const PICKPOCKET_NPCS: Readonly<Record<string, PickpocketNpc>> = {
    man: npcRow(1, 1),
    woman: npcRow(1, 1),
    farmer: npcRow(10, 1),
    'warrior woman': npcRow(25, 2),
    'al-kharid warrior': npcRow(25, 2),
    rogue: npcRow(32, 2),
    guard: npcRow(40, 2),
    'knight of ardougne': npcRow(55, 3),
    watchman: npcRow(65, 3),
    paladin: npcRow(70, 3),
    gnome: npcRow(75, 1),
    hero: npcRow(80, 4, 10),
};
const MAX_STUN_TICKS = Math.max(...Object.values(PICKPOCKET_NPCS).map(n => n.stun));

const DEFAULT_EAT_BELOW = 0.6;
/**
 * Looks with no target to reach before failing (50 x NO_TARGET_WAIT_TICKS = 150 ticks of waiting, plus any
 * recentre walks). Roaming NPCs such as the Ardougne Knights leave the area or fight for a while, and a killed one
 * is back in 100 ticks (the engine's default respawnrate); one behind a shut door is walked to, not waited for.
 */
const NO_TARGET_LIMIT = 50;
const NO_TARGET_WAIT_TICKS = 3;
/** With an area, after this many looks (then every NO_TARGET_RECENTRE_EVERY) the bot walks back toward the area centre (within the walk tolerance), where the NPCs pass. */
const NO_TARGET_RECENTRE_AFTER = 5;
const NO_TARGET_RECENTRE_EVERY = 20;
/** Attempts in a row that never reached the NPC (walk failed, NPC gone, unreachable, no result). */
const PICK_FAIL_LIMIT = 6;
const PICK_RETRY_TICKS = 1;
/** Attempts the server ignored (stunned, mid-action) or refused for combat, in a row. */
const BLOCKED_LIMIT = 4;
const EAT_FAIL_LIMIT = 3;
/**
 * The first tick past `stunnedUntil` an eat no longer delays a pick. Each eat adds 3 to `%action_delay`
 * (consume.rs2), which a catch leaves set to the end of the stun, and a pick op sent while it is ahead is held
 * until it passes: an eat inside the stun, or just after it, costs those 3 ticks. From here the stale delay plus 3
 * is already past, so the eat goes out with the next pick and costs nothing.
 */
export const EAT_AFTER_STUN_TICKS = 3;
/**
 * From the fail message to the first send the server takes: the script holds the player two ticks more, then stuns him
 * (thieving.rs2 fail_pick_pocket). An item spell is taken inside the stun and leaves `%action_delay` alone, so a High
 * Alchemy (5 ticks) sent here is over before the next pick is due and costs nothing.
 */
export const STUN_START_TICKS = 2;
/** Casts in a row that used nothing up before the run stops alching; the thieving goes on. */
export const ALCH_MISS_LIMIT = 3;
/** The op's own send takes a tick; the reserveTicks of the walk before it must count it. */
const SEND_TICKS = 1;
/** What the pickpocket step does after a walk to a shut door: the send (and one resend), then the op's waits. */
export const AFTER_WALK_TICKS =
    SEND_TICKS + PICKPOCKET_APPROACH_TICKS + PICKPOCKET_RESOLVE_TICKS + PICKPOCKET_XP_TICKS + PICK_RETRY_TICKS;
const NO_PLAYER_WAIT_TICKS = 1;
/** Without food, the bot waits for HP to regenerate in slices of this many ticks... */
const REGEN_SLICE_TICKS = 5;
/** ...for at most this many ticks in a row (about 1 HP per 100 ticks) before failing. */
const REGEN_CAP_TICKS = 800;
const REGEN_SLICE_LIMIT = REGEN_CAP_TICKS / REGEN_SLICE_TICKS;
const STEP_TIMEOUT_MS = 300_000;

/** One attempt that never reaches the NPC: a walk toward it that never moves the bot, then the send and the op's waits. */
const PICK_FAILS = failStreak({
    name: 'pickFails',
    limit: PICK_FAIL_LIMIT,
    worstTicks: WALK_MAX_TICKS + AFTER_WALK_TICKS,
    what: 'pickpockets',
});
/** One failed eat: the ticks a sent eat has to use the food up (it is judged at the next pickpocket step after). */
const EAT_FAILS = failStreak({ name: 'eatFails', limit: EAT_FAIL_LIMIT, worstTicks: EAT_ATTEMPT_TICKS });
/** One refused attempt: the send and the op's waits, then the stun wait it sets. */
const BLOCKED = failStreak({
    name: 'blocked',
    limit: BLOCKED_LIMIT,
    worstTicks: AFTER_WALK_TICKS + MAX_STUN_TICKS + STUN_MARGIN_TICKS,
});

/**
 * The watchdog waits for the longest silent failure streak, so each reports its own reason: the looks for a
 * target, the walks back to the area, the regen wait, the failed eats and the fail streaks.
 */
const SILENT = [
    NO_TARGET_LIMIT * NO_TARGET_WAIT_TICKS,
    WALK_TO_AREA_SILENT_TICKS,
    PICK_FAILS,
    BLOCKED,
    REGEN_CAP_TICKS + REGEN_SLICE_TICKS,
    EAT_FAILS,
];

const Params = z.object({
    npc: z
        .string()
        .trim()
        .min(1)
        .describe('The NPC to pickpocket, by exact name (case-insensitive), e.g. "Man", "Farmer".'),
    area: AreaSchema.optional().describe(
        'Where to work: only NPCs inside it are picked, and the bot walks back toward its centre when none is there. Without it, any matching NPC in view.',
    ),
    food: z
        .array(z.string().trim())
        .default([])
        .describe('Food to eat when HP drops below `eatBelow`, by exact item name.'),
    eatBelow: z
        .number()
        .min(0.1)
        .max(0.9)
        .default(DEFAULT_EAT_BELOW)
        .describe(
            'The fraction of max HP to eat `food` below; needs `food` held, and with none the bot waits for HP to regenerate instead.',
        ),
    onFull: z
        .enum(['continue', 'stop'])
        .default('continue')
        .describe(
            'What to do once the inventory is full: `continue` keeps thieving, `stop` ends the run done (coins stack, so `stop` is mostly for seeds and loot).',
        ),
    alch: z
        .array(z.number().int().positive())
        .default([])
        .describe(
            'Obj ids to cast High Level Alchemy on, one inside each stun, where it costs no ticks. A noted item has an id of its own (one more than the item, for most). Needs Magic 55, Nature runes, and fire runes or a worn Staff of fire; without them, or with none of the items held, the stun is waited out as usual.',
        ),
});

type ThievingParams = z.infer<typeof Params>;
interface ThievingMemory {
    /** The tick the stun from the last caught attempt ends; attempts sent before it are dropped silently. */
    stunnedUntil: number;
    /** The eat sent and not yet seen to use the food up. */
    meal?: { id: number; name: string; held: number; tick: number };
    /** The last alch sent in a stun (`stun` is the `stunnedUntil` it was sent for), judged at the next one. */
    alch?: { stun: number; id: number; held: number };
    alchMisses: number;
    /** Idle ticks and the ones with a target in view outside the area (diagnostic, lib/area-watch.ts). */
    areaWatch: AreaWatch;
}
type Ctx = TaskContext<ThievingParams, ThievingMemory>;

const npcInfo = (npc: string) => PICKPOCKET_NPCS[npc.toLowerCase()];

/**
 * No food and too little HP to take one more caught attempt without dropping under the engine's
 * low-HP line, where its guard fails a bot in combat (a bot targeting an NPC counts as in combat).
 */
const needsRegen = (s: BotWorldState, p: ThievingParams) =>
    !!s.player &&
    s.player.maxHp > 0 &&
    !foodInInventory(s, p) &&
    s.player.hp < s.player.maxHp * LOW_HP_FRACTION + (npcInfo(p.npc)?.damage ?? 0);

const stunFrom = (ctx: Ctx) => {
    ctx.memory.stunnedUntil = ctx.state().tick + (npcInfo(ctx.params.npc)?.stun ?? MAX_STUN_TICKS) + STUN_MARGIN_TICKS;
};

/**
 * An NPC of the task's kind with a Pickpocket option, whether or not there is a route to it. One in a fight counts: the
 * server asks only that the thief is in none (pickpocket.rs2), and where many steal most are busy with somebody else.
 */
const wanted = (n: NearbyNpc, p: ThievingParams) =>
    exactName(p.npc).test(n.name) && n.options.some(o => PICKPOCKET_OPTION.test(o));

/** An NPC of the task's kind the bot could pick now, wherever it stands. */
const reachableNpc = (n: NearbyNpc, p: ThievingParams) => n.reachable !== false && wanted(n, p);

/** Tiles off along x and z together: 1 is beside the bot, 2 is diagonal to it. */
const stepsOff = (state: BotWorldState, n: NearbyNpc) =>
    state.player ? Math.abs(n.x - state.player.worldX) + Math.abs(n.z - state.player.worldZ) : 0;

/**
 * The NPCs that pass `fits` and stand where the task may work, nearest first; of two as near, one beside the bot
 * before one diagonal to it, which the bot has to step to (an NPC is not picked across a corner).
 */
const inRange = (state: BotWorldState, p: ThievingParams, fits: typeof reachableNpc) =>
    state.nearbyNpcs
        .filter(
            n =>
                fits(n, p) &&
                inArea(p.area, n) &&
                // Without an area nothing refuses a route to the Wilderness before the bot is in it.
                (p.area !== undefined || !isInWilderness(state.player?.level ?? 0, n.x, n.z)),
        )
        .sort((a, b) => a.distance - b.distance || stepsOff(state, a) - stepsOff(state, b));

/** The nearest reachable, in-area NPC with a Pickpocket option. */
const pickTarget = (state: BotWorldState, p: ThievingParams): NearbyNpc | undefined =>
    inRange(state, p, reachableNpc)[0];

/** The nearest cut-off target with a shut door on the way (actions/approach.ts): a nearer penned one does not hide it. */
function behindShutDoor(ctx: Ctx): NearbyNpc | undefined {
    const paths = ctx.pathfinder ?? collisionPaths;
    const s = ctx.state();
    return inRange(s, ctx.params, wanted).find(
        n => n.reachable === false && decideApproach(paths, s, n.name, npcTarget(ctx, n.index)(), true).kind === 'walk',
    );
}

/**
 * Sends an eat of `food` with no wait of its own, so the pick goes out on the same tick (the server runs both),
 * and judges the one before it: a food still held EAT_ATTEMPT_TICKS later counts toward EAT_FAILS. Nothing is
 * eaten inside a stun or just after one (EAT_AFTER_STUN_TICKS); the low-HP guard still eats there when it must.
 */
function* eatWithPick(ctx: Ctx): Op<{ fail: string } | undefined> {
    const s = ctx.state();
    const meal = ctx.memory.meal;
    if (meal) {
        const used = countItemId(s, meal.id) < meal.held;
        if (!used && s.tick < meal.tick + EAT_ATTEMPT_TICKS) return;
        ctx.memory.meal = undefined;
        if (used) EAT_FAILS.clear(ctx);
        else {
            const failed = EAT_FAILS.missWith(ctx, `could not eat ${meal.name}: nothing was used up`);
            if (failed) return failed;
        }
    }
    if (s.tick < ctx.memory.stunnedUntil + EAT_AFTER_STUN_TICKS || !wantsToEat(s, ctx.params)) return;
    // Sent inside the delay of the last eat (the low-HP guard's too) it would be dropped, and counted as a failure.
    if (eatDelayLeft(s) > 0) return;
    const food = foodInInventory(s, ctx.params)!;
    const held = countItemId(s, food.id);
    const sent = yield* sendEat(food);
    if (!sent.ok) return EAT_FAILS.missWith(ctx, `could not eat ${food.name}: ${sent.message}`);
    ctx.memory.meal = { id: food.id, name: food.name, held, tick: s.tick };
    return;
}

/**
 * One High Alchemy in the stun the bot is in: sent as soon as the server takes it, and only when it is over before the
 * stun is. The caller waits the stun out. A cast that used nothing up is seen at the next stun; ALCH_MISS_LIMIT of
 * them in a row end the alching for the run.
 */
function* alchInStun(ctx: Ctx): Op<void> {
    const { params, memory } = ctx;
    if (params.alch.length === 0 || memory.alchMisses >= ALCH_MISS_LIMIT) return;
    const until = memory.stunnedUntil;
    const last = memory.alch;
    if (last?.stun === until) return;
    if (last) {
        memory.alch = undefined;
        memory.alchMisses = countItemId(ctx.state(), last.id) < last.held ? 0 : memory.alchMisses + 1;
        if (memory.alchMisses >= ALCH_MISS_LIMIT)
            return yield* log(`${ALCH_MISS_LIMIT} alchs in a row used nothing up: no more this run`);
    }
    const stun = npcInfo(params.npc)?.stun ?? MAX_STUN_TICKS;
    const taken = until - STUN_MARGIN_TICKS - stun + STUN_START_TICKS;
    if (taken > ctx.state().tick) yield* ticks(taken - ctx.state().tick);
    const s = ctx.state();
    const cast = readyCast(s, alching(params.alch));
    if (!cast || s.tick + cast.hold > until) return;
    memory.alch = { stun: until, id: cast.item.id, held: countItemId(s, cast.item.id) };
    yield* send(castOf(cast));
}

export default defineTask({
    name: 'thieving',
    description:
        'Pickpockets one kind of NPC, repeating until stopped. ' +
        'It picks the nearest reachable one, busy fighting or not, and with none opens the way to one behind a shut door. A caught attempt stuns the bot (' +
        `${STUN_TICKS} ticks, ${PICKPOCKET_NPCS.hero!.stun} for a Hero) and deals damage (1 to 4 by NPC); the NPC does not fight back. ` +
        'Eats `food` when low, together with the next pick and not inside a stun (it would lengthen it); with no food held it waits ' +
        'for HP to regenerate, and fails if it does not. When no such NPC is in the area it waits, and fails after ' +
        `${NO_TARGET_LIMIT} looks (${NO_TARGET_LIMIT * NO_TARGET_WAIT_TICKS} ticks). Loot (coins) accumulates. ` +
        'With `alch` it casts High Level Alchemy on those items, one in each stun. ' +
        'Refuses an NPC with no pickpocket config, one above the Thieving level, and an area reaching the Wilderness.',
    rules: [
        `The bot's base Thieving level must reach the NPC's: ${Object.entries(PICKPOCKET_NPCS)
            .map(([npc, { level }]) => `${npc} ${level}`)
            .join(', ')}.`,
    ],
    spots: [
        'Men around Lumbridge castle: `area` {x:3222,z:3218,radius:15} at Thieving 1 (holds four spawns, two of them to the east, all wandering).',
    ],
    params: Params,
    diagnostics: ctx => areaWatchReport(ctx.memory.areaWatch, ctx.params.area),
    memory: (): ThievingMemory => ({ stunnedUntil: -Infinity, alchMisses: 0, areaWatch: newAreaWatch() }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,

    preflight(ctx) {
        const p = ctx.params;
        const need = npcInfo(p.npc)?.level;
        if (need === undefined)
            return `${p.npc} has no pickpocket config (known: ${Object.keys(PICKPOCKET_NPCS).join(', ')})`;
        return refuseSkillLevel(ctx.state(), 'Thieving', need, p.npc) ?? refuseArea(p.area);
    },

    steps: [
        {
            name: 'stop-full',
            when: ctx => ctx.params.onFull === 'stop' && ctx.inventoryFull(),
            run() {
                return { done: 'inventory full' };
            },
        },
        returnToAreaStep<ThievingParams>(params => params.area),
        {
            name: 'regen',
            when: ctx => needsRegen(ctx.state(), ctx.params),
            *run(ctx) {
                const p = ctx.state().player;
                if (!p) return;
                const n = ctx.streak('regenSlices').add();
                if (n > REGEN_SLICE_LIMIT)
                    return {
                        fail: `no food, hp ${p.hp}/${p.maxHp}, not regenerating after ${REGEN_CAP_TICKS} ticks`,
                    };
                if (n === 1) yield* log(`no food, hp ${p.hp}/${p.maxHp}: waiting to regenerate`);
                yield* ticks(REGEN_SLICE_TICKS);
            },
        },
        {
            name: 'stunned',
            // Any pickpocket sent inside the stun is dropped silently, so wait it out (memory survives an
            // aborting guard, which resumes here). Nothing is eaten in it: see EAT_AFTER_STUN_TICKS.
            when: ctx => ctx.memory.stunnedUntil > ctx.state().tick,
            *run(ctx) {
                yield* alchInStun(ctx);
                yield* ticks(ctx.memory.stunnedUntil - ctx.state().tick);
            },
        },
        {
            name: 'pickpocket',
            when: () => true,
            *run(ctx) {
                const state = ctx.state();
                if (!state.player) {
                    yield* ticks(NO_PLAYER_WAIT_TICKS);
                    return;
                }
                const starved = yield* eatWithPick(ctx);
                if (starved) return starved;
                const target = pickTarget(state, ctx.params);
                const noTarget = ctx.streak('noTarget');
                if (!target) {
                    const cutOff = behindShutDoor(ctx);
                    if (cutOff) {
                        const near = yield* approach(ctx, cutOff.name, npcTarget(ctx, cutOff.index), {
                            reserveTicks: AFTER_WALK_TICKS,
                            doorOnly: true,
                        });
                        // Reachable now: the next look picks it.
                        if (near.ok) return;
                        yield* log(`walk to the unreachable ${cutOff.name} failed (${near.reason}): ${near.message}`);
                        const failed = PICK_FAILS.miss(ctx, near.message);
                        if (failed) return failed;
                    }
                    const looks = noTarget.add();
                    if (looks >= NO_TARGET_LIMIT)
                        return {
                            fail: orOthers(
                                ctx,
                                ctx.memory.areaWatch,
                                `no free reachable ${ctx.params.npc} ${ctx.params.area ? 'in the area' : 'in view'} after ${looks} looks`,
                            ),
                        };
                    const area = ctx.params.area;
                    if (
                        area &&
                        looks >= NO_TARGET_RECENTRE_AFTER &&
                        (looks - NO_TARGET_RECENTRE_AFTER) % NO_TARGET_RECENTRE_EVERY === 0
                    ) {
                        // Waiting at the area's edge (or out of the NPCs' sight) only sees what wanders past it.
                        yield* log(
                            `no ${ctx.params.npc} to reach for ${looks} looks: walking back toward the area centre`,
                        );
                        const failure = yield* walkToArea(ctx, area);
                        if (failure) return { fail: failure };
                    }
                    const seen = (s: BotWorldState) =>
                        outsideSighting(s, ctx.params.area, s.nearbyNpcs, n => reachableNpc(n, ctx.params));
                    yield* trackIdle(ctx, ctx.memory.areaWatch, seen, ticks(NO_TARGET_WAIT_TICKS));
                    return;
                }
                noTarget.reset();

                // Any NPC in view gets the op at once: the server walks the bot after it.
                const r = yield* pickpocket(ctx, target);
                if (r.ok) {
                    PICK_FAILS.clear(ctx);
                    BLOCKED.clear(ctx);
                    gainedOne(ctx);
                    if (r.outcome === 'caught') {
                        stunFrom(ctx);
                    }
                    return;
                }
                yield* log(`pickpocket ${target.name} failed: ${r.message}`);
                if (r.reason === 'not-started' || r.reason === 'in-combat') {
                    // Most likely stunned or fighting: sending more only restarts the server's clock.
                    stunFrom(ctx);
                    return BLOCKED.missWith(ctx, `${BLOCKED_LIMIT} pickpockets in a row refused (last: ${r.message})`);
                }
                const failed = r.reason === 'target-gone' ? lostOne(ctx, r.message) : PICK_FAILS.miss(ctx, r.message);
                if (failed) return failed;
                yield* ticks(PICK_RETRY_TICKS);
            },
        },
    ],
});
