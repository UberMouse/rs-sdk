import { z } from 'zod/v4';
import type { BotWorldState, GroundItem, InventoryItem, NearbyPlayer } from '../../sdk/types';
import { EAT_ATTEMPT_TICKS, eat } from '../actions/eat';
import { pickup } from '../actions/pickup';
import {
    noPrayerMisses,
    type PrayerMisses,
    prayerActive,
    prayerIndex,
    PROTECT_REFUSALS,
    PROTECT_TRIES,
    protectOrLeave,
    setPrayer,
} from '../actions/prayer';
import { timedOutAdvancing, walkTo } from '../actions/walk';
import { log, type Op, type Outcome, send, ticks, wait } from '../core/op';
import { mayTake } from '../lib/ground-owner';
import { findFood, foodCount, isFood, recentlyHit, type TaskGuard } from '../lib/interrupts';
import { FLICK_PRAYERS } from '../lib/prayer-flick';
import { defineTask, type TaskContext } from '../lib/task';
import { chebyshev, countItems, exactName, TICK_MS } from '../lib/util';
import { playerCanAttack, standsInWilderness as inWilderness } from '../lib/wilderness';
import { BURY_OPTION } from './combat/loot';
import { BURY_FAILS, BURY_WAIT_TICKS } from './combat/params';

/** Tiles from a spawn at which its bone is surely in the state's ground items (the client lists 15). */
const SEEN_REACH = 14;
/** Farther than this the walk op routes there (doors, gates); nearer, a plain walk click. */
const LONG_WALK = 40;
/** Game ticks a taken spawn is left alone: its longest respawn, so the next bone there is the map's own. */
export const RESPAWN_TICKS = { Bones: 99, 'Big bones': 49, 'White berries': 10 } as const;
/** Tiles from a spawn at which `protect` is switched on: past a red dragon's wander (10), hunt (4) and size (4). */
export const PROTECT_REACH = 20;
/**
 * Ticks a tile another player stood on is left alone: a dropped item shows to others 100 ticks after it is made and
 * is gone at 300 (drop.rs2), with slack.
 */
export const DIRTY_TICKS = 350;
/** A player who stays by a spawn renews its hold this often, inside the slack above, rather than every tick. */
const DIRTY_RENEW_TICKS = 25;
/**
 * Longest a dropped bone lies, hidden ticks included: 300 from the pack (drop.rs2), 200 from a kill or a dead player (lootdrop_duration).
 * One already on a spawn tile when the tile comes into view looks just like the map's own (lib/ground-owner.ts), so a bone is not
 * taken there until the tile has been known this long, or its respawn was seen.
 */
export const UNPROVEN_TICKS = 300;
/** Out of view for less than a drop stays hidden (Obj.REVEAL), a tile keeps what was known of it. */
export const OUT_OF_VIEW_TICKS = 100;
/** Another player seen this lately may have dropped a bone on a tile out of view: a lap of the Bone Yard (325), with slack. */
export const COMPANY_TICKS = 350;
/** How near a skulled player must be to be the one hitting: past a bow's or a spell's reach. */
const ATTACKER_REACH = 14;
/** Ticks with nothing to take anywhere on the route before the run fails. */
const NOTHING_GIVE_UP_TICKS = 500;
const NO_PRAYER = `With \`protect\`: no prayer points left, the Prayer level is too low, or it did not come on in ${PROTECT_TRIES} tries (${PROTECT_REFUSALS} where the client refuses the click).`;
const STEP_TIMEOUT_MS = 300_000;
/** The walk out goes in legs this long, with a look at HP between them, and gives up after this many. */
const LEAVE_LEG_TICKS = 8;
const LEAVE_LEGS = 60;
/** On the way out food is eaten below this share of max HP: a player may be hitting. */
const LEAVE_EAT_FRACTION = 0.7;
/** `^headicon_skull`: the bit of a player's `headicons` for the skull. */
const SKULL = 1;
/** With no food held, the run ends below this share of max HP, before the low-HP guard would rest it where it stands. */
export const LEAVE_HP_FRACTION = 0.6;
/**
 * The least maximum HP the task works with. The Bone Yard's skeletons hunt every combat level and Defence does not
 * shrink their hits: recordings show up to 5 HP in a tick and 10 in 10 ticks, so the low-HP eat line (half of max)
 * has to leave several such bursts.
 */
export const MIN_HITPOINTS = 50;

const BONES = ['Bones', 'Big bones'] as const;
/** What a route's spawns may hold: the bones are buried, the rest is kept. */
const ITEMS = [...BONES, 'White berries'] as const;

const Spawn = z.object({
    x: z.number().int().describe('World x of the spawn tile.'),
    z: z.number().int().describe('World z of the spawn tile.'),
    item: z
        .enum(ITEMS)
        .describe(
            'What the map spawns on this tile; only it is taken there. Bones are buried, White berries are kept.',
        ),
});

const Params = z.object({
    route: z
        .array(Spawn)
        .min(2)
        .describe('The spawn tiles in the order to visit them, run round and round. A tile may appear more than once.'),
    leaveTo: z
        .object({
            x: z.number().int().describe('World x of the way out.'),
            z: z.number().int().describe('World z of the way out.'),
        })
        .describe(
            'A tile outside the Wilderness, walked to when the run ends inside it, whatever ended it (not after a death).',
        ),
    count: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
            'For a route with something kept: end done `stocked` once the pack holds this many of it, or is full. Without it the run has no success of its own.',
        ),
    protect: z
        .enum(FLICK_PRAYERS)
        .optional()
        .describe(
            `A protection prayer switched on once within ${PROTECT_REACH} tiles of a route spawn and off after the walk out. It is not flicked, so it drains points.`,
        ),
    atRisk: z
        .array(z.string().min(1))
        .default([])
        .describe(
            'Items, by whole name, that may be worn or held besides food and what the route takes. A death drops all but the three most valuable things carried.',
        ),
});

type P = z.infer<typeof Params>;
interface Memory {
    /** Position in the route. */
    at: number;
    /** Tile -> the tick before which it is not taken from. */
    notBefore: Map<string, number>;
    /** The tick of the latest news: one before it is another login's clock. */
    clock: number;
    /** Tiles in view, each with whether its item lay there. */
    inView: Map<string, boolean>;
    /** Tiles seen before and out of view now -> the tick they left it. */
    left: Map<string, number>;
    /** Tile -> the tick before which a bone there may be a drop that was made unseen. */
    unproven: Map<string, number>;
    /** The tick another player was last in view, to DIRTY_RENEW_TICKS. */
    company: number | null;
    /** The tick of the last take, or of the run's first look. */
    lastTake: number | null;
    /** Why the last take or walk failed, for the `no-bones` reason. */
    lastFailure: string | null;
    /** Why the run is walking out; the `leave` step ends it with this once out. */
    leaving: Outcome | null;
    /** Why the walk out did not get out, for the result's warnings. */
    leftBehind: string | null;
    /** Clicks in a row that did not switch `protect` on. */
    misses: PrayerMisses;
}
type Ctx = TaskContext<P, Memory>;

const tileKey = (tx: number, tz: number) => `${tx},${tz}`;
const isBone = (i: { name: string }) => (BONES as readonly string[]).includes(i.name);
const bone = (s: BotWorldState): InventoryItem | undefined => s.inventory.find(isBone);
/** How many of the route's kept (unburied) items the pack holds. */
const kept = (s: BotWorldState, route: P['route']) =>
    [...new Set(route.map(r => r.item))]
        .filter(name => !isBone({ name }))
        .reduce((n, name) => n + countItems(s, exactName(name)), 0);
const pos = (s: BotWorldState) => ({ x: s.player!.worldX, z: s.player!.worldZ });
/** The map's bone on `spawn`, if it may be taken: exactly one of that bone there, and the tile not held back. */
function takeable(ctx: Ctx, spawn: P['route'][number]): GroundItem | undefined {
    const s = ctx.state();
    const key = tileKey(spawn.x, spawn.z);
    // not looked at yet, as far as the watch knows
    if (!ctx.memory.inView.has(key)) return;
    if (Math.max(ctx.memory.notBefore.get(key) ?? 0, ctx.memory.unproven.get(key) ?? 0) > s.tick) return;
    const there = s.groundItems.filter(g => g.x === spawn.x && g.z === spawn.z && g.name === spawn.item);
    // Two on a tile (or a stack): one is somebody's drop, so neither is touched.
    return there.length === 1 && there[0]!.count === 1 && mayTake(s, there[0]!) ? there[0] : undefined;
}

/** Leaves a tile alone until `until`, keeping a longer hold. */
function hold(memory: Memory, key: string, until: number): void {
    memory.notBefore.set(key, Math.max(until, memory.notBefore.get(key) ?? 0));
}

/**
 * The holds this state calls for and the run does not have yet: a spawn another player is on or beside (they may
 * drop a bone there), and a spawn in view with no bone of its kind that the run did not know to be empty (somebody
 * else took it, so a bone there before the respawn may be their drop).
 */
function newHolds(ctx: Ctx, s: BotWorldState): [string, number][] {
    if (!s.player) return [];
    const holds: [string, number][] = [];
    for (const spawn of ctx.params.route) {
        const key = tileKey(spawn.x, spawn.z);
        const held = ctx.memory.notBefore.get(key) ?? 0;
        if (s.nearbyPlayers.some(o => chebyshev(spawn, o) <= 1)) {
            if (s.tick + DIRTY_TICKS - DIRTY_RENEW_TICKS >= held) holds.push([key, s.tick + DIRTY_TICKS]);
        } else if (
            held <= s.tick &&
            chebyshev(pos(s), spawn) <= SEEN_REACH &&
            !s.groundItems.some(g => g.x === spawn.x && g.z === spawn.z && g.name === spawn.item)
        )
            holds.push([key, s.tick + RESPAWN_TICKS[spawn.item]]);
    }
    return holds;
}

const freshWatch = () => ({
    notBefore: new Map<string, number>(),
    clock: 0,
    inView: new Map<string, boolean>(),
    left: new Map<string, number>(),
    unproven: new Map<string, number>(),
    company: null,
    lastTake: null,
});

/** What this state tells of the spawns that the run has not noted yet, each as the change it makes to the memory. */
function news(ctx: Ctx, s: BotWorldState): (() => void)[] {
    const m = ctx.memory;
    if (!s.player) return [];
    // A new client counts its ticks from 0, and what happened between the two was not seen.
    if (s.tick < m.clock) return [() => Object.assign(m, freshWatch())];
    const found: (() => void)[] = newHolds(ctx, s).map(
        ([key, until]) =>
            () =>
                hold(m, key, until),
    );
    const company = s.nearbyPlayers.length > 0;
    if (company && (m.company === null || s.tick - m.company >= DIRTY_RENEW_TICKS))
        found.push(() => (m.company = s.tick));
    const together = company || (m.company !== null && s.tick - m.company <= COMPANY_TICKS);
    for (const spawn of new Map(ctx.params.route.map(r => [tileKey(r.x, r.z), r])).values()) {
        const key = tileKey(spawn.x, spawn.z);
        const was = m.inView.get(key);
        if (chebyshev(pos(s), spawn) > SEEN_REACH) {
            if (was !== undefined)
                found.push(() => {
                    m.inView.delete(key);
                    m.left.set(key, s.tick);
                });
            continue;
        }
        const there = s.groundItems.filter(g => g.x === spawn.x && g.z === spawn.z && g.name === spawn.item);
        const has = there.length > 0;
        if (was === has) continue;
        found.push(() => {
            const first = m.inView.size + m.left.size === 0;
            m.inView.set(key, has);
            if (was === false) {
                // put down for everyone before the bot's eyes: the respawn
                if (there.length === 1 && there[0]!.origin === 'public') m.unproven.delete(key);
                return;
            }
            if (was !== undefined || !isBone({ name: spawn.item })) return;
            const left = m.left.get(key);
            m.left.delete(key);
            if (left === undefined || (s.tick - left >= OUT_OF_VIEW_TICKS && together))
                m.unproven.set(key, s.tick + UNPROVEN_TICKS);
            // The first look at the route: finding nothing counts from when something may be taken.
            if (first) m.lastTake = s.tick + UNPROVEN_TICKS;
        });
    }
    if (found.length) found.push(() => (m.clock = s.tick));
    return found;
}

// Both guards read params and memory: the engine hands a guard the run's own context.
/** Looks at every state, inside walks and waits too: a player passes a tile in a couple of ticks. */
const watchGuard: TaskGuard = {
    name: 'watch-spawns',
    policy: 'suspend',
    episode: () => ({}),
    when: (s, run) => news(run as unknown as Ctx, s).length > 0,
    run(s, run) {
        for (const note of news(run as unknown as Ctx, s)) note();
    },
};

/**
 * A skulled player near enough to reach the bot and within the Wilderness's level range of it. A player's combat
 * target is only published once they are hit, which the bot never does; the skull shows they started a fight.
 */
function couldBeAttacker(s: BotWorldState, o: NearbyPlayer): boolean {
    return ((o.headicons ?? 0) & SKULL) !== 0 && o.distance <= ATTACKER_REACH && playerCanAttack(s, o);
}

/**
 * A hit while a skulled player could be the one hitting: leave, rather than find out. Critical, so it also cuts
 * short the low-hp guard's eating where the bot stands; the walk out eats as it goes.
 */
const attackedGuard: TaskGuard = {
    name: 'player-attack',
    policy: 'abort',
    critical: true,
    episode: () => ({}),
    when: (s, run) =>
        !(run as unknown as Ctx).memory.leaving &&
        inWilderness(s) &&
        recentlyHit(s) &&
        s.nearbyPlayers.some(o => couldBeAttacker(s, o)),
    run(s, run) {
        const p = s.player;
        (run as unknown as Ctx).memory.leaving = {
            fail: `a player attacks at (${p?.worldX},${p?.worldZ}), HP ${p?.hp}`,
            code: 'attacked',
        };
    },
};

const nearSpawn = (s: BotWorldState, route: P['route']) =>
    !!s.player && route.some(spawn => chebyshev(pos(s), spawn) <= PROTECT_REACH);

function* protectOff(ctx: Ctx): Op<void> {
    const { protect } = ctx.params;
    if (!protect || !prayerActive(ctx.state(), prayerIndex(protect)!)) return;
    const off = yield* setPrayer(ctx, protect, false);
    if (!off.ok) yield* log(`could not switch ${protect} off: ${off.message}`);
}

/** Switches `protect` on near the spawns (a guard, so it also applies during the walk in). */
function protectGuard(p: P, protect: string): TaskGuard {
    const index = prayerIndex(protect)!;
    return {
        name: 'protect',
        policy: 'suspend',
        outcomes: { 'no-prayer': NO_PRAYER },
        episode: () => ({}),
        when: s => !prayerActive(s, index) && nearSpawn(s, p.route) && !s.dialog.isOpen && !s.interface.isOpen,
        *run(_fired, run) {
            return yield* protectOrLeave(run, protect, (run as unknown as Ctx).memory.misses);
        },
    };
}

/** Walks out of the Wilderness in short legs, eating between them (in `onEnd` no guard does). */
function* leave(ctx: Ctx): Op<void> {
    const to = ctx.params.leaveTo;
    const lives = ctx.state().player?.respawnCount;
    let why = `still walking after ${LEAVE_LEGS} legs`;
    for (let leg = 0; leg < LEAVE_LEGS && inWilderness(ctx.state()); leg++) {
        const s = ctx.state();
        if ((s.player?.hp ?? 0) <= 0) break;
        const food = s.player!.hp < s.player!.maxHp * LEAVE_EAT_FRACTION ? findFood(s) : undefined;
        if (food) yield* eat(ctx, food, EAT_ATTEMPT_TICKS);
        const before = chebyshev(pos(ctx.state()), to);
        // Past the dragon the prayer only drains.
        if (ctx.params.protect && !nearSpawn(ctx.state(), ctx.params.route)) yield* protectOff(ctx);
        const walked = yield* walkTo(ctx, to.x, to.z, 3, { maxTicks: LEAVE_LEG_TICKS });
        if (walked.ok || timedOutAdvancing(walked, before, chebyshev(pos(ctx.state()), to))) continue;
        why = walked.message;
        yield* ticks(1);
    }
    const p = ctx.state().player;
    if (p && (p.hp <= 0 || p.respawnCount !== lives)) ctx.memory.leftBehind = 'died on the way out of the Wilderness';
    else if (inWilderness(ctx.state())) ctx.memory.leftBehind = `left in the Wilderness: ${why}`;
}

/** Goes round what is between the bot and `spawn` (the berries' wall), until its item is in view and can be reached. */
function* goRound(ctx: Ctx, spawn: P['route'][number]): Op<void> {
    // on the way round it may go out of view
    const reachable = () => {
        const item = takeable(ctx, spawn);
        return !!item && item.reachable !== false;
    };
    const before = chebyshev(pos(ctx.state()), spawn);
    const walked = yield* walkTo(ctx, spawn.x, spawn.z, 0, { done: reachable });
    if (walked.ok && takeable(ctx, spawn)?.reachable !== false) return;
    if (!walked.ok && timedOutAdvancing(walked, before, chebyshev(pos(ctx.state()), spawn))) return;
    ctx.memory.lastFailure = `way to ${spawn.item} at (${spawn.x},${spawn.z}): ${walked.ok ? 'still out of reach' : walked.message}`;
    yield* log(ctx.memory.lastFailure);
    ctx.memory.at = (ctx.memory.at + 1) % ctx.params.route.length;
    // a walk refused takes no time by itself
    yield* ticks(1);
}

/** Runs toward a spawn until within SEEN_REACH of it; round what stops it on the way. */
function* approach(ctx: Ctx, to: P['route'][number]): Op<void> {
    const { x: tx, z: tz } = to;
    if (chebyshev(pos(ctx.state()), to) > LONG_WALK) {
        const walked = yield* walkTo(ctx, tx, tz, SEEN_REACH);
        if (!walked.ok) {
            ctx.memory.lastFailure = `walk to (${tx},${tz}): ${walked.message}`;
            yield* log(ctx.memory.lastFailure);
        }
        return;
    }
    yield* send({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'to the next spawn' });
    let last = pos(ctx.state());
    // Three looks without moving: the click may land a tick or two late.
    for (let still = 0; still < 3;) {
        const s = yield* ticks(1);
        const now = pos(s);
        if (chebyshev(now, to) <= SEEN_REACH) return;
        still = chebyshev(now, last) === 0 ? still + 1 : 0;
        last = now;
    }
    // Stopped short: something is in the way that a click does not go round.
    yield* log(`walk to (${tx},${tz}): stopped at (${last.x},${last.z}), going round`);
    yield* goRound(ctx, to);
}

export default defineTask({
    name: 'bone-route',
    description:
        'Picks up bones (buried, for Prayer) or White berries (kept) from map spawns along a route, over and over. ' +
        'Take one, bury a bone, run to the next tile; a tile with nothing to take is passed over. ' +
        "Only a map spawn is taken (another player's drop ends Iron Man status): the tile must hold exactly one of its own bone, " +
        'must not have been emptied (by the run, or seen empty) within its respawn time, ' +
        `and must not have had a player beside it for ${DIRTY_TICKS} ticks (what a run has seen, not the next one). ` +
        `A bone on a tile new to the run is left for ${UNPROVEN_TICKS} ticks unless its respawn is seen, as is one on a tile out of view for ` +
        `${OUT_OF_VIEW_TICKS} ticks while another player was seen in the last ${COMPANY_TICKS}: it may be a drop made unseen. ` +
        'It works in the Wilderness with auto-retaliate off and ignores monsters; food held is eaten at low HP, on the way out too. ' +
        'Without `count` it has no success of its own: end it with `--until` or a plan. A hit with a skulled player in range makes it leave. ' +
        'However it ends it walks to `leaveTo`.',
    rules: [
        'Nothing worn, and nothing in the pack but food and what the route takes, except `atRisk`: a death would drop it.',
        'The inventory needs a free slot.',
        `Refused below ${MIN_HITPOINTS} maximum HP.`,
        `With no food held it ends done \`low-hp\` below ${LEAVE_HP_FRACTION * 100}% HP.`,
    ],
    spots: [
        'Wilderness Bone Yard (level 26-29, x 3209-3280 z 3724-3749): 6 Big bones and 34 Bones spawns; plan `bone-yard-prayer` holds the route.',
        'White berries (Wilderness level 37, by a Red dragon): spawns (3214,3809) and (3218,3814), respawn 10 ticks; `protect` Protect from Magic. Plan `goutweed-potions` uses it.',
    ],
    params: Params,
    outcomes: {
        'no-bones': `No spawn on the route had a bone to take for ${NOTHING_GIVE_UP_TICKS} ticks.`,
        'low-hp': 'HP was low with no food held.',
        attacked: 'A hit landed while a skulled player in range of the bot was near.',
        stocked: '`count` of the kept items are held, or the pack is full.',
        'no-prayer': NO_PRAYER,
    },
    memory: (): Memory => ({
        at: 0,
        ...freshWatch(),
        lastFailure: null,
        leaving: null,
        leftBehind: null,
        misses: noPrayerMisses(),
    }),
    guardsFor: p => (p.protect ? [protectGuard(p, p.protect)] : []),
    guards: [attackedGuard, watchGuard],
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: [UNPROVEN_TICKS + NOTHING_GIVE_UP_TICKS, BURY_FAILS],
    allowWilderness: () => true,
    startInCombat: () => true,
    handsOver: () => true,
    // With no food the `low-hp` step ends the run; the shared guard would rest where the bot stands.
    keepGoingWithoutFood: () => true,

    preflight(ctx) {
        const s = ctx.state();
        if ((s.player?.maxHp ?? 0) < MIN_HITPOINTS)
            return `needs ${MIN_HITPOINTS} Hitpoints (the skeletons hit up to 5 a tick), bot has ${s.player?.maxHp}`;
        const route = ctx.params.route.map(r => r.item as string);
        const risked = ctx.params.atRisk.map(n => n.toLowerCase());
        const valuable = [
            ...s.equipment,
            ...s.inventory.filter(i => !isFood(i) && !isBone(i) && !route.includes(i.name)),
        ].filter(i => !risked.includes(i.name.toLowerCase()));
        if (valuable.length) return `would take ${valuable.map(i => i.name).join(', ')} into the Wilderness`;
        // A full pack of the kept item is the run done (a restart in the Wilderness walks out).
        if (ctx.inventoryFull() && !(ctx.params.count !== undefined && kept(s, ctx.params.route) > 0))
            return 'the inventory is full: a bone needs a free slot';
        return null;
    },

    // The walk out takes far longer than cleanup should: it is here so that a stop or a failure gets it too.
    *onEnd(ctx) {
        yield* leave(ctx);
        yield* protectOff(ctx);
    },

    diagnostics: ctx => (ctx.memory.leftBehind ? { warnings: [ctx.memory.leftBehind] } : {}),

    steps: [
        {
            // Out here rather than in `onEnd`, so the death and low-HP guards are on.
            name: 'leave',
            when: ctx => !!ctx.memory.leaving,
            *run(ctx) {
                yield* leave(ctx);
                return ctx.memory.leaving!;
            },
        },
        {
            name: 'low-hp',
            when: ctx => {
                const s = ctx.state();
                const p = s.player;
                return !!p && foodCount(s) === 0 && p.hp < p.maxHp * LEAVE_HP_FRACTION && inWilderness(s);
            },
            run(ctx) {
                const p = ctx.state().player;
                ctx.memory.leaving = { done: `HP ${p?.hp}/${p?.maxHp} with no food`, code: 'low-hp' };
                return undefined;
            },
        },
        {
            name: 'stocked',
            when: ctx => {
                const { count, route } = ctx.params;
                if (count === undefined) return false;
                const held = kept(ctx.state(), route);
                return held >= count || (held > 0 && ctx.inventoryFull() && !bone(ctx.state()));
            },
            run(ctx) {
                ctx.memory.leaving = { done: `holding ${kept(ctx.state(), ctx.params.route)} kept`, code: 'stocked' };
                return undefined;
            },
        },
        {
            name: 'bury',
            when: ctx => !!bone(ctx.state()),
            *run(ctx) {
                const held = bone(ctx.state())!;
                const count = (s: BotWorldState) => s.inventory.filter(i => i.name === held.name).length;
                const before = count(ctx.state());
                const option = held.optionsWithIndex.find(o => BURY_OPTION.test(o.text));
                if (!option) return { fail: `${held.name} has no Bury option` };
                yield* send({
                    type: 'useInventoryItem',
                    slot: held.slot,
                    optionIndex: option.opIndex,
                    reason: `bury ${held.name}`,
                });
                const gone = yield* wait(`bury ${held.name}`, s => count(s) < before, BURY_WAIT_TICKS);
                if (gone.kind !== 'met') return BURY_FAILS.missWith(ctx, `${held.name} did not bury`);
                BURY_FAILS.clear(ctx);
            },
        },
        {
            name: 'take',
            when: () => true,
            *run(ctx) {
                const { route } = ctx.params;
                const s = ctx.state();
                ctx.memory.lastTake ??= s.tick;
                if (s.tick - ctx.memory.lastTake >= NOTHING_GIVE_UP_TICKS)
                    return {
                        fail:
                            `no bone to take anywhere on the route for ${(NOTHING_GIVE_UP_TICKS * TICK_MS) / 1000}s` +
                            (ctx.memory.lastFailure ? ` (last failure: ${ctx.memory.lastFailure})` : ''),
                        code: 'no-bones',
                    };
                // Pass over tiles in view that hold nothing to take; at most one lap before looking again.
                let spawn = route[ctx.memory.at % route.length]!;
                for (let i = 0; i < route.length; i++) {
                    if (chebyshev(pos(s), spawn) > SEEN_REACH || takeable(ctx, spawn)) break;
                    ctx.memory.at = (ctx.memory.at + 1) % route.length;
                    spawn = route[ctx.memory.at]!;
                }
                if (chebyshev(pos(s), spawn) > SEEN_REACH) {
                    yield* approach(ctx, spawn);
                    return;
                }
                const item = takeable(ctx, spawn);
                if (!item) {
                    yield* ticks(1);
                    return;
                }
                // In view over a wall: a click would only be refused.
                if (item.reachable === false) {
                    yield* goRound(ctx, spawn);
                    return;
                }
                // Held from before the click, so the emptying of the tile is no news to the watch; taken or lost,
                // nothing there is the map's own until its bone respawns.
                const key = tileKey(spawn.x, spawn.z);
                hold(ctx.memory, key, s.tick + RESPAWN_TICKS[spawn.item]);
                const taken = yield* pickup(ctx, item);
                const now = ctx.state().tick;
                hold(ctx.memory, key, now + RESPAWN_TICKS[spawn.item]);
                if (taken.ok) ctx.memory.lastTake = now;
                else {
                    ctx.memory.lastFailure = `take ${spawn.item} at (${spawn.x},${spawn.z}): ${taken.message}`;
                    yield* log(ctx.memory.lastFailure);
                }
                ctx.memory.at = (ctx.memory.at + 1) % route.length;
            },
        },
    ],
});
