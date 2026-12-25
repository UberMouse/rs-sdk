import { z } from 'zod/v4';
import { type BotWorldState, type GroundItem, PRAYER_LEVELS } from '../../sdk/types';
import { PICKUP_GRACE_TICKS, PICKUP_WAIT_TICKS, pickup } from '../actions/pickup';
import {
    noPrayerMisses,
    type PrayerMisses,
    prayerActive,
    prayerIndex,
    PROTECT_REFUSALS,
    PROTECT_TRIES,
    protectOrLeave,
} from '../actions/prayer';
import { castWhenFree, missingRunes, staffSupplies, TELEPORT_NAMES, TELEPORTS } from '../actions/teleport';
import { walkToSeen } from '../actions/walk';
import { log, type Op, ticks, wait } from '../core/op';
import { FLICK_PRAYERS, flickInFlight, prayerFlickGuard, withRetake } from '../lib/prayer-flick';
import { areaWatchReport, type AreaWatch, newAreaWatch, orOthers, outsideSighting, trackIdle } from '../lib/area-watch';
import { AreaSchema, inArea, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS, walkToArea } from '../lib/area';
import { mayTake, takeRefusal } from '../lib/ground-owner';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { chebyshev, countItems, exactName, INVENTORY_SLOTS, TICK_MS } from '../lib/util';
import { foodCount, inFight, isAttacked, type TaskGuard } from '../lib/interrupts';
import { gainedOne, lostOne } from '../lib/lost';
import { failStreak } from '../lib/streak';
import { failStreakTicks } from '../lib/stuck-window';
import { WILDERNESS_MAX_WORK_LEVEL, wildernessFoodRefusal, wildernessWorkRefusal } from '../lib/wilderness';

const FAIL_LIMIT = 3;
const NO_PRAYER = `With \`protect\`: no prayer points left, the Prayer level is too low, or it did not come on in ${PROTECT_TRIES} tries (${PROTECT_REFUSALS} where the client refuses the click).`;
/** `protect` is switched on once the bot is within this many tiles of the area's radius (inside the dragon room's gate). */
export const PROTECT_REACH = 6;
/** Ticks to wait for a spawn to reappear before looking again. */
const WAIT_TICKS = 5;
/** More Law runes lost than wines (say) got that end a `telegrab` run: the server takes the runes before it looks whether the item is still there (telegrab.rs2). */
export const LOST_CASTS_LIMIT = 3;
/** A player this close to the item takes it by hand before a cast lands (3 ticks after the server reads it)... */
const RIVAL_TILES = 1;
/** ...so it is left to them this long first; one still lying there then is one they are not after. */
export const RIVAL_TICKS = 3;
/** The longest wait the param allows: 300 s. */
const MAX_WAIT_TICKS = 750;
/** The wait when the param is left out: 90 s. */
const DEFAULT_WAIT_TICKS = 225;
/** Waited after a \`leaveBy\` cast for the last hit to stop reading as an attack (lib/interrupts.ts RECENT_HIT_TICKS). */
export const LEAVE_SETTLE_TICKS = 20;
/** Walking to a far area outlasts the default step timeout. */
const STEP_TIMEOUT_MS = 120_000;

/**
 * An item the client cannot route onto (a spawn on a Table, `reachable: false`) is taken from a tile beside it:
 * the server accepts a Take from a cardinally adjacent tile with no wall between. These are the four sides.
 */
const STANDS = [
    [0, 1],
    [1, 0],
    [0, -1],
    [-1, 0],
] as const;

/**
 * The engine's no-progress watchdog must outlast the longest allowed wait, so the task's own give-up fires first. The
 * pickup count stays hand-written (its limit depends on the item); an attempt takes at most the pickup wait and grace.
 */
const PLAYERS_NEAR_LIMIT = 4;
/** Looks in a row with another player in view (a wait of WAIT_TICKS each) before a Wilderness pickup gives up. */
const PLAYERS_NEAR = failStreak({ name: 'playersNear', limit: PLAYERS_NEAR_LIMIT, worstTicks: WAIT_TICKS });
const SILENT = [
    MAX_WAIT_TICKS,
    PLAYERS_NEAR,
    WALK_TO_AREA_SILENT_TICKS,
    failStreakTicks(Math.max(FAIL_LIMIT, STANDS.length + 1), PICKUP_WAIT_TICKS + PICKUP_GRACE_TICKS),
];
const Params = z.object({
    area: AreaSchema.describe('Where to pick up: the bot walks here, and only ground items inside it are taken.'),
    items: z
        .array(
            z.object({
                item: z
                    .string()
                    .min(1)
                    .describe('The ground item to take, by its whole name compared case-insensitively.'),
                id: z
                    .number()
                    .int()
                    .positive()
                    .optional()
                    .describe(
                        'Only the obj of this id, on the ground and in the inventory, for one that shares its name with others (the Sheep Herder "Bones").',
                    ),
                own: z
                    .literal(true)
                    .optional()
                    .describe(
                        "Take only one the server laid for the bot alone. Without it an untradeable one lying open to all is taken too, as no player's.",
                    ),
                count: z
                    .number()
                    .int()
                    .positive()
                    .default(1)
                    .describe('How many of it the inventory must hold, counting any held before the run.'),
                tiles: z
                    .array(
                        z.object({
                            x: z.number().int().describe('World x of the tile.'),
                            z: z.number().int().describe('World z of the tile.'),
                        }),
                    )
                    .optional()
                    .describe(
                        "Take this item only from these exact tiles, and only where one lies there: the map spawn's tile, so another player's drop beside it is left (an Iron Man account is disqualified by taking one). An empty list takes nothing.",
                    ),
            }),
        )
        .min(1)
        .describe('The ground items to hold in the inventory; the run ends done once each count is held.'),
    maxWaitTicks: z
        .number()
        .int()
        .positive()
        .max(MAX_WAIT_TICKS)
        .default(DEFAULT_WAIT_TICKS)
        .describe(
            'Give up when a wanted item has not appeared in the area for this many ticks. Ground spawns respawn in about 100 ticks.',
        ),
    maxGapTicks: z
        .number()
        .int()
        .positive()
        .max(DEFAULT_WAIT_TICKS)
        .optional()
        .describe(
            'What one more item is worth, in ticks: the run ends `done` (code `slow`) with what it holds once this many went by at the area without one taken, others having them. Counted from the arrival and from each item. For a spawn that players share, where waiting on costs more than doing without.',
        ),
    firstGapTicks: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
            'The same for the first item of the run, where the way there is paid and more follow it. Absent: `maxGapTicks`.',
        ),
    ignoreAttackers: z
        .boolean()
        .default(false)
        .describe(
            'Keep taking items while monsters fight the bot (a hit or two from weak ones, the low-HP guard eats), instead of failing `attacked` at once. For a spawn among monsters that hunt the bot.',
        ),
    spawns: z
        .array(
            z.object({
                x: z.number().int().describe('World x of the spawn tile.'),
                z: z.number().int().describe('World z of the spawn tile.'),
            }),
        )
        .optional()
        .describe(
            "With `wilderness`: the tiles the item spawns on. Only an item on one of them is taken, so another player's drop on any other tile is left (an Iron Man account is disqualified by it). Without it the tiles are those where the item stands at the first look with no other player in view. Residual risk: a lone item another player dropped on a spawn tile while out of view is still taken.",
        ),
    telegrab: z
        .boolean()
        .default(false)
        .describe(
            "Cast Telekinetic Grab on each item instead of taking it, for one whose take is punished (the Chaos Temple's Wine of zamorak). A blocked-tile item refused from where the bot stands (no line to it) is tried again from beside its tile. Costs a Law and an Air rune a cast (a worn staff of air supplies the Air) and needs Magic 33, neither checked at the start; a refused cast counts as a failed pickup. A cast that comes too late costs its runes too: the run ends `outraced` once ${LOST_CASTS_LIMIT} more were lost than items got, casts only after ${RIVAL_TICKS} ticks at an item with a player beside it, and never spends the runes `leaveBy` needs.",
        ),
    protect: z
        .enum(FLICK_PRAYERS)
        .optional()
        .describe(
            `A protection prayer to hold while at the area: switched on once within ${PROTECT_REACH} tiles of its radius, then flicked so it drains no points. It stays on after a run with \`leaveAtOnce\` and no \`leaveBy\` (follow with \`prayer\` off once away) and after a failed \`leaveBy\` cast, else it is switched off at the end.`,
        ),
    leaveAtOnce: z
        .boolean()
        .default(false)
        .describe(
            'End as soon as every count is held, even in a fight, so the next phase can teleport out; without it and with no `leaveBy` the run waits for the fight to end.',
        ),
    leaveBy: z
        .enum(TELEPORT_NAMES)
        .optional()
        .describe(
            `Teleport out when the run ends at the area (done, failed or stopped), and switch \`protect\` off after it; after the cast the run waits (up to ${LEAVE_SETTLE_TICKS} ticks) until no longer under attack; a cast that fails is warned of and leaves the prayer on. A killed process (SIGINT, SIGTERM, SIGHUP) casts nothing. For a room the bot must not be left standing in.`,
        ),
    wilderness: z
        .boolean()
        .default(false)
        .describe(
            `Opt in to the underground Wilderness (the Edgeville dungeon, z >= 9920, down to Wilderness level ${WILDERNESS_MAX_WORK_LEVEL}): the Wilderness guard stands down (death still ends the run), food must be held at the start, and being attacked does not end the run (the monsters there hunt the bot while it takes the spawn). Items are taken only while no other player is in view, and only from a spawn tile (\`spawns\`); a player in view for ${PLAYERS_NEAR_LIMIT} looks in a row fails \`players-near\`, and a player nearby while HP falls fails \`attacked\`.`,
        ),
});

type PickupParams = z.infer<typeof Params>;
interface PickupMemory {
    /** The tick the bot first found none of the wanted item in the area, until it finds one again. */
    noItemSinceTick: number | null;
    /** With `maxGapTicks`: the tick of the last item taken, before one the tick work began at the area. */
    lastItemTick: number | null;
    /** Refused takes and unwalkable sides at the item lying there now: reset on a pickup or when it is gone. */
    standTries: number;
    /** By the item's tile, the index into STANDS to stand on: moved on from a side that does not work, and kept for the next item there. */
    sides: Map<string, number>;
    /** Idle ticks and the ones with the item in view outside the area (diagnostic, lib/area-watch.ts). */
    areaWatch: AreaWatch;
    /** Wilderness: the tiles an item may be taken from (the \`spawns\` param, else those the first player-free look found one on); null until the first such look. */
    spawnTiles: Set<string> | null;
    /** Wilderness: HP at the last look, to tell HP falling while a player is near. */
    lastHp: number | null;
    /** The items got, and with `telegrab` the casts whose runes went for one another player got first. */
    casts: { got: number; lost: number };
    /** What `onEnd` left behind when its `leaveBy` cast failed (a result warning); null otherwise. */
    leftBehind: string | null;
    /** Clicks in a row that did not switch `protect` on. */
    misses: PrayerMisses;
}
type Ctx = TaskContext<PickupParams, PickupMemory>;

/**
 * Failures in a row that end the run: FAIL_LIMIT, or for a blocked-tile item one per side (and with `telegrab` one more,
 * for the cast made before walking to any).
 */
const failLimit = (blocked: boolean, telegrab: boolean) => (blocked ? STANDS.length + (telegrab ? 1 : 0) : FAIL_LIMIT);

const tileKey = (tx: number, tz: number) => `${tx},${tz}`;

/** Only one of `g`'s item lies on its tile: a drop on top of a spawn cannot be told from it. */
const lone = (ctx: Ctx, g: GroundItem) =>
    g.count <= 1 && ctx.state().groundItems.filter(o => o.id === g.id && o.x === g.x && o.z === g.z).length === 1;

/**
 * An item the run may take: with `tiles` a lone one on one of them; with `wilderness` a lone one on a spawn tile, or `own`;
 * else any that is not, or may not be, another player's.
 */
function takeable(ctx: Ctx, want: Want, g: GroundItem): boolean {
    if (!mayTake(ctx.state(), g) || (want.own && g.origin !== 'own')) return false;
    if (want.tiles && !(want.tiles.some(t => t.x === g.x && t.z === g.z) && lone(ctx, g))) return false;
    if (!ctx.params.wilderness) return true;
    // `own` was sent to this client alone; the rest wants a spawn tile to vouch for it. One of a kind either way: once the
    // bot's drop is open to all, another player's joins it and only the count shows that.
    return g.count <= 1 && (want.own ? lone(ctx, g) : !!ctx.memory.spawnTiles?.has(tileKey(g.x, g.z)));
}

/** One more cast would leave too few runes for the way out, which there are enough for now. */
function castSpendsWayOut(s: BotWorldState, { leaveBy }: PickupParams): boolean {
    if (!leaveBy) return false;
    const home = TELEPORTS[leaveBy];
    const spent = ['Law rune', ...(staffSupplies(s, 'Air rune') ? [] : ['Air rune'])];
    const after = s.inventory.map(i => (spent.includes(i.name) ? { ...i, count: i.count - 1 } : i));
    return missingRunes(s, home).length === 0 && missingRunes({ ...s, inventory: after }, home).length > 0;
}

/** Another player is in view: a drop of theirs may lie among the items. */
const playersNear = (s: BotWorldState) => s.nearbyPlayers.length > 0;

/**
 * The item to take now lies there, laid for the bot alone, in a run that wants no other kind: with company in view it is
 * still nobody else's. Asked anew at every look.
 */
function ownLies(ctx: Ctx): boolean {
    const { items, area } = ctx.params;
    const want = missing(ctx);
    if (!want || !items.every(i => i.own)) return false;
    return ctx.state().groundItems.some(g => isWanted(want, g) && inArea(area, g) && takeable(ctx, want, g));
}

/** Wilderness: a player is near and fighting, or HP is falling beside one (HP low with no food is the low-hp guard's, which fails the run). */
function threatened(ctx: Ctx): boolean {
    const s = ctx.state();
    const p = s.player;
    if (!p || !ctx.params.wilderness) return false;
    if (!playersNear(s)) return false;
    return s.nearbyPlayers.some(o => o.combatTargetType === 'player') || (ctx.memory.lastHp ?? p.hp) > p.hp;
}

/** Within PROTECT_REACH of the area: where `protect` is wanted. */
const atArea = (s: BotWorldState, { area }: PickupParams) =>
    !!s.player && chebyshev({ x: s.player.worldX, z: s.player.worldZ }, area) <= area.radius + PROTECT_REACH;

/** Switches `protect` on at the area (a guard, so it also applies during the walk in). */
function protectGuard(p: PickupParams, protect: string): TaskGuard {
    const index = prayerIndex(protect)!;
    return {
        name: 'protect',
        clicksPrayer: true,
        policy: 'suspend',
        outcomes: { 'no-prayer': NO_PRAYER },
        episode: () => ({}),
        when: s =>
            !prayerActive(s, index) &&
            atArea(s, p) &&
            !s.dialog.isOpen &&
            !s.interface.isOpen &&
            !flickInFlight(p, s.tick),
        *run(_fired, run) {
            return yield* protectOrLeave(run, protect, (run as unknown as Ctx).memory.misses);
        },
    };
}

type Want = PickupParams['items'][number];
const LAWS = { item: 'Law rune' };
const isWanted = (want: Pick<Want, 'item' | 'id'>, i: { id: number; name: string }) =>
    exactName(want.item).test(i.name) && (want.id === undefined || i.id === want.id);
const held = (state: BotWorldState, want: Pick<Want, 'item' | 'id'>) =>
    want.id === undefined
        ? countItems(state, exactName(want.item))
        : state.inventory.reduce((n, i) => n + (isWanted(want, i) ? i.count : 0), 0);

/** The first wanted item still short of its count. */
const missing = (ctx: Ctx) => ctx.params.items.find(w => held(ctx.state(), w) < w.count);

/** The wanted items none of which is held: each needs a slot of its own. */
const newItems = (ctx: Ctx) => ctx.params.items.filter(w => held(ctx.state(), w) === 0).map(w => w.item);
const slotsShort = (ctx: Ctx) => newItems(ctx).length - (INVENTORY_SLOTS - ctx.state().inventory.length);

/** The side of `item` the bot tried does not work. */
function nextSide(ctx: Ctx, item: GroundItem): void {
    const key = tileKey(item.x, item.z);
    ctx.memory.sides.set(key, ((ctx.memory.sides.get(key) ?? 0) + 1) % STANDS.length);
}

/**
 * Walks to the tile beside a blocked-tile `item` that the take is tried from: the side that worked for the last item on
 * that tile, else the four in a fixed order (north first), the next one after each refusal. Returns a failure message, or
 * null once the bot stands there. A side with a wall or another table on it is unwalkable and is skipped here.
 */
function* standBeside(ctx: Ctx, item: GroundItem): Op<string | null> {
    const me = ctx.state().player;
    if (!me) return 'no player state';
    const [dx, dz] = STANDS[ctx.memory.sides.get(tileKey(item.x, item.z)) ?? 0]!;
    const side = { x: item.x + dx, z: item.z + dz };
    if (me.worldX === side.x && me.worldZ === side.z) return null;
    const walked = yield* walkToSeen(ctx, side, 0, { reserveTicks: PICKUP_WAIT_TICKS + PICKUP_GRACE_TICKS });
    if (walked.ok) return null;
    ctx.memory.standTries += 1;
    nextSide(ctx, item);
    yield* log(`walk beside ${item.name} to (${side.x},${side.z}) failed: ${walked.message}`);
    return walked.message;
}

/**
 * Nothing wanted on the ground in the area: fail when the inventory is full, walk in when the bot is just
 * outside it, otherwise wait for a respawn and fail after maxWaitTicks without one.
 */
function* waitForSpawn(ctx: Ctx, want: Want): Op<Outcome> {
    const { area, maxWaitTicks } = ctx.params;
    if (ctx.inventoryFull()) return { fail: 'inventory is full', code: 'pack-full' };
    // Only the radius..radius+WORK_REACH strip: returnToAreaStep handles anything farther out.
    if (ctx.distanceTo(area.x, area.z) > area.radius) {
        const failure = yield* walkToArea(ctx, area);
        if (failure) return { fail: failure };
        return;
    }
    const now = ctx.state().tick;
    if (ctx.memory.noItemSinceTick === null) {
        ctx.memory.noItemSinceTick = now;
        yield* log(`no ${want.item} in the area, waiting for a respawn`);
    }
    if (now - ctx.memory.noItemSinceTick >= maxWaitTicks) {
        // Reasons stay in seconds, as plans and logs have always read them.
        // One lying in the area now is one `takeable` refused.
        const left = ctx.state().groundItems.find(g => isWanted(want, g) && inArea(area, g));
        const why = left
            ? ` (the one at (${left.x}, ${left.z}) is left: ${takeRefusal(ctx.state(), left) ?? (want.own ? 'not laid for the bot' : 'not a lone item on a spawn tile')})`
            : '';
        const none = `no ${want.item} appeared in the area within ${(maxWaitTicks * TICK_MS) / 1000}s${why}`;
        return { fail: left ? none : orOthers(ctx, ctx.memory.areaWatch, none) };
    }
    const seen = (s: BotWorldState) => outsideSighting(s, area, s.groundItems, g => isWanted(want, g));
    // On the tick it shows, not at the next look: another player may have it by then. One lying there now is refused.
    const lying = (s: BotWorldState) =>
        s.groundItems.filter(g => isWanted(want, g) && inArea(area, g)).map(g => `${g.id}@${tileKey(g.x, g.z)}`);
    const refused = new Set(lying(ctx.state()));
    const shows = wait(`${want.item} to appear`, s => lying(s).some(key => !refused.has(key)), WAIT_TICKS);
    yield* trackIdle(ctx, ctx.memory.areaWatch, seen, shows);
}

export default defineTask({
    name: 'pickup',
    description:
        'Picks up named ground items in an area. ' +
        'It walks there and takes items until the inventory holds each count, waiting up to `maxWaitTicks` for respawns. An item on a blocked tile (a spawn on a Table: Panning tray, kitchen pot) is taken from ' +
        'an adjacent tile once nothing reachable is left; a take the server refuses ("I can\'t reach that") counts as a failed pickup. ' +
        'Fails `attacked` if in combat (unless `ignoreAttackers` or `wilderness`) or, with `wilderness`, if a player attacks it (HP low with no food ends the run through the low-hp guard); fails when the inventory is full while nothing wanted is on the ground. ' +
        'With `wilderness` (the underground Wilderness only) it takes only from a spawn tile with no player in view, else fails `players-near`; ' +
        'if all `items` are `own`, one laid for the bot alone is taken anywhere, in company too. ' +
        'Refuses areas reaching the Wilderness unless `wilderness`.',
    rules: [
        'The inventory needs a free slot for each entry of `items`.',
        `\`protect\` needs the prayer's Prayer level (${FLICK_PRAYERS.map(n => `${n} ${PRAYER_LEVELS[prayerIndex(n)!]}`).join(', ')}) and prayer points left.`,
        '`telegrab` casts from where the bot stands and needs Magic 33, a Law rune and an Air rune (or a worn staff of air) a cast, none checked at the start.',
        "`leaveBy` needs the spell's Magic level and runes (see `teleport`), which are not checked at the start.",
    ],
    outcomes: {
        attacked: 'The bot was in combat while picking up, or (with `wilderness`) a player attacked it.',
        'players-near':
            'With `wilderness`: another player stayed in view, so nothing was taken (but an `own` item lying there is).',
        'no-prayer': NO_PRAYER,
        'pack-full': 'The pack has no slot for a wanted item.',
        slow: 'With `maxGapTicks`: done with fewer than asked for (none, it may be), as the next item took too long.',
        outraced: `With \`telegrab\`: other players got the item first, for ${LOST_CASTS_LIMIT} more Law runes than the run took items.`,
        'runes-kept': 'With `telegrab` and `leaveBy`: another cast would spend the runes of the way out.',
    },
    spots: [
        'Panning tray on a Table: `area` {x:3369,z:3379,radius:4}.',
        'Pot (kitchen): `area` {x:3210,z:3212,radius:3}.',
        'Knife (SE of Lumbridge castle): `area` {x:3224,z:3202,radius:4}.',
    ],
    params: Params,
    diagnostics(ctx) {
        const report = areaWatchReport(ctx.memory.areaWatch, ctx.params.area);
        const { leftBehind } = ctx.memory;
        return leftBehind ? { ...report, warnings: [...report.warnings, leftBehind] } : report;
    },
    memory: (): PickupMemory => ({
        noItemSinceTick: null,
        lastItemTick: null,
        standTries: 0,
        sides: new Map(),
        areaWatch: newAreaWatch(),
        spawnTiles: null,
        lastHp: null,
        casts: { got: 0, lost: 0 },
        leftBehind: null,
        misses: noPrayerMisses(),
    }),
    stepTimeoutMs: STEP_TIMEOUT_MS,
    silent: SILENT,

    preflight(ctx) {
        const s = ctx.state();
        if (ctx.params.wilderness)
            return (
                wildernessWorkRefusal(ctx.params.area) ?? wildernessFoodRefusal(foodCount(s), 1, 'a Wilderness pickup')
            );
        return refuseArea(ctx.params.area);
    },
    allowWilderness: params => params.wilderness,
    handsOver: ctx => ctx.params.leaveAtOnce || !!ctx.params.leaveBy,
    // No re-attack: the bot is here to take items, and the flick's retake of a pending take is all it needs.
    guardsFor: p =>
        p.protect
            ? [
                  // Both get \`p\` itself: the flick records when it fired under that object.
                  protectGuard(p, p.protect),
                  prayerFlickGuard(p.protect, p, p.protect, { reattack: () => false }),
              ]
            : [],
    holdsPrayers: p => (p.protect ? [p.protect] : []),
    *onEnd(ctx, { prayers }) {
        const { protect, leaveAtOnce, leaveBy } = ctx.params;
        const at = ctx.state();
        const stays = () => protect && prayers.keep(ctx.state(), [protect]);
        let teleported = false;
        if (leaveBy && atArea(at, ctx.params) && (at.player?.hp ?? 0) > 0) {
            const left = yield* castWhenFree(ctx, TELEPORTS[leaveBy]);
            // The prayer stays on in the room: unflicked it still holds until the points run out.
            if (!left.ok) {
                const on = protect && prayerActive(ctx.state(), prayerIndex(protect)!);
                ctx.memory.leftBehind = `left in the area: could not leave by ${TELEPORTS[leaveBy].name} (${left.message})${on ? `; ${protect} still on` : ''}`;
                stays();
                return;
            }
            teleported = true;
        } else if (leaveAtOnce && !leaveBy) return void stays();
        if (protect) {
            const s = ctx.state();
            if (prayerActive(s, prayerIndex(protect)!)) yield* prayers.off(ctx.params, s, [protect]);
            // Its click on, or a flick's, may still be on its way.
            else prayers.watch(s, [protect]);
        }
        // A run that left a fight is not settled by the engine, and a plan's next phase would be refused "in combat".
        if (teleported) yield* wait('left the fight', s => !isAttacked(s), LEAVE_SETTLE_TICKS);
    },
    // Monsters that hunt the bot while it takes the spawn must not refuse the start (players still fail `attacked` in the steps).
    startInCombat: params => params.wilderness || params.ignoreAttackers,

    steps: [
        {
            name: 'finish',
            when: ctx => !missing(ctx),
            run: () => ({ done: 'holding every requested item' }),
        },
        {
            name: 'attacked',
            // not the client's flag, which outlasts a fight just won (an elemental's ore is taken straight after its kill)
            when: ctx => !ctx.params.wilderness && !ctx.params.ignoreAttackers && inFight(ctx.state()),
            run(ctx) {
                const p = ctx.state().player;
                return { fail: `attacked while picking up at (${p?.worldX},${p?.worldZ})`, code: 'attacked' };
            },
        },
        {
            name: 'under-attack',
            when: ctx => threatened(ctx),
            run(ctx) {
                const p = ctx.state().player;
                return {
                    fail: `HP fell with a player in view (or a player is fighting) during a Wilderness pickup at (${p?.worldX},${p?.worldZ}), HP ${p?.hp}/${p?.maxHp}`,
                    code: 'attacked',
                };
            },
        },
        {
            // Before the walk: a trip that cannot take what it is for is not worth making.
            name: 'pack-full',
            when: ctx => slotsShort(ctx) > 0,
            run: ctx => ({
                fail: `no inventory slot for ${slotsShort(ctx)} of the wanted items: ${newItems(ctx).join(', ')}`,
                code: 'pack-full',
            }),
        },
        returnToAreaStep<PickupParams>(params => params.area),
        {
            name: 'players-near',
            when: ctx => ctx.params.wilderness && playersNear(ctx.state()) && !ownLies(ctx),
            *run(ctx) {
                const names = ctx
                    .state()
                    .nearbyPlayers.map(o => o.name)
                    .join(', ');
                ctx.memory.lastHp = ctx.state().player?.hp ?? null;
                const failed = PLAYERS_NEAR.missWith(ctx, `other players stayed in view (${names}): nothing taken`);
                if (failed) return { ...failed, code: 'players-near' };
                yield* ticks(WAIT_TICKS);
            },
        },
        {
            name: 'pickup',
            when: () => true,
            *run(ctx) {
                const want = missing(ctx);
                if (!want) return;
                const { maxGapTicks, firstGapTicks = maxGapTicks } = ctx.params;
                if (maxGapTicks !== undefined) {
                    const { tick } = ctx.state();
                    const since = (ctx.memory.lastItemTick ??= tick);
                    if (tick - since >= (ctx.memory.casts.got ? maxGapTicks : firstGapTicks!))
                        return {
                            done: `no ${want.item} got in ${tick - since} ticks: left with ${held(ctx.state(), want)} of ${want.count}`,
                            code: 'slow',
                        };
                }
                ctx.memory.lastHp = ctx.state().player?.hp ?? null;
                if (ctx.params.wilderness && !ctx.memory.spawnTiles) {
                    // A look with no other player in view: the spawn tiles are the ones given, else where the item stands now.
                    const named = ctx.params.spawns?.map(t => tileKey(t.x, t.z));
                    const found = ctx
                        .state()
                        .groundItems.filter(g => isWanted(want, g) && inArea(ctx.params.area, g) && g.count <= 1)
                        .map(g => tileKey(g.x, g.z));
                    ctx.memory.spawnTiles = new Set(named ?? found);
                }
                // Items that route first; one on a blocked tile only when none does (a refused take still fails).
                const item = ctx
                    .state()
                    .groundItems.filter(g => isWanted(want, g) && inArea(ctx.params.area, g) && takeable(ctx, want, g))
                    .sort(
                        (a, b) =>
                            Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance,
                    )[0];
                if (!item) {
                    ctx.memory.standTries = 0;
                    return yield* waitForSpawn(ctx, want);
                }
                ctx.memory.noItemSinceTick = null;
                const blocked = item.reachable === false;
                // A cast needs no side to stand on, until one is refused for want of a line to the item.
                if (blocked && (!ctx.params.telegrab || ctx.memory.standTries > 0)) {
                    const stood = yield* standBeside(ctx, item);
                    if (stood) {
                        const fails = ctx.streak('pickupFails');
                        if (fails.add() >= failLimit(true, ctx.params.telegrab))
                            return { fail: `${STANDS.length} sides beside ${item.name} failed (last: ${stood})` };
                        return;
                    }
                }
                const laws = held(ctx.state(), LAWS);
                if (ctx.params.telegrab) {
                    const { got } = ctx.memory.casts;
                    if (castSpendsWayOut(ctx.state(), ctx.params))
                        return got > 0
                            ? {
                                  done: `${got} ${item.name} taken; the runes left are for the way out`,
                                  code: 'runes-kept',
                              }
                            : { fail: 'a cast would spend the runes of the way out', code: 'runes-kept' };
                    if (ctx.state().nearbyPlayers.some(o => chebyshev(o, item) <= RIVAL_TILES)) {
                        const lies = (s: BotWorldState) =>
                            s.groundItems.some(g => g.id === item.id && g.x === item.x && g.z === item.z);
                        const w = yield* wait(`the player beside ${item.name} to take it`, s => !lies(s), RIVAL_TICKS);
                        if (w.kind === 'met') return lostOne(ctx, `${item.name} was taken by the player beside it`);
                    }
                }
                const picked = yield* withRetake(ctx.params, item, ctx.state(), pickup(ctx, item, ctx.params.telegrab));
                const fails = ctx.streak('pickupFails');
                if (picked.ok) {
                    fails.reset();
                    gainedOne(ctx);
                    ctx.memory.lastItemTick = ctx.state().tick;
                    ctx.memory.casts.got++;
                    ctx.memory.standTries = 0;
                    return;
                }
                yield* log(`pickup of ${item.name} at (${item.x},${item.z}) failed: ${picked.message}`);
                // A take refused from this side (a wall between) is tried from the next side.
                if (blocked && picked.reason === 'cant-reach') {
                    // the first cast was made from where the bot stood, beside it or not
                    if (!ctx.params.telegrab || ctx.memory.standTries > 0) nextSide(ctx, item);
                    ctx.memory.standTries += 1;
                }
                if (picked.reason === 'inventory-full') return { fail: picked.message, code: 'pack-full' };
                if (picked.reason === 'taken-by-other') {
                    const { casts } = ctx.memory;
                    if (ctx.params.telegrab && held(ctx.state(), LAWS) < laws) casts.lost++;
                    if (casts.lost - casts.got >= LOST_CASTS_LIMIT)
                        return {
                            fail: `${casts.lost} casts lost their runes to other players, ${casts.got} got ${item.name}`,
                            code: 'outraced',
                        };
                    return lostOne(ctx, picked.message);
                }
                const limit = failLimit(blocked, ctx.params.telegrab);
                if (fails.add() >= limit) return { fail: `${limit} pickups in a row failed (last: ${picked.message})` };
            },
        },
    ],
});
