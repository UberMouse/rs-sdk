import { z } from 'zod/v4';
import type { BotWorldState, InventoryItem, NearbyLoc } from '../../sdk/types';
import { EAT_ATTEMPT_TICKS, eat } from '../actions/eat';
import { equip } from '../actions/equip';
import { interactLoc, sendUseOnLoc } from '../actions/interact';
import { CANT_REACH, messageCursor, messageSince } from '../actions/messages';
import { converse } from '../actions/talk';
import { useItemOnItem } from '../actions/use';
import { walkOnPlane } from '../actions/walk/plane';
import { log, type Op, scan, send, ticks, wait } from '../core/op';
import type { Tile } from '../lib/connectors';
import { findFood } from '../lib/interrupts';
import { gridOf, learnGrid } from '../lib/grid-memory';
import { configId } from '../lib/packs';
import {
    columnFrom,
    GRID_WEST_X,
    type GridBands,
    type GridLeg,
    gridLeg,
    learned,
    UNKNOWN_GRID,
} from '../lib/pass-grid';
import type { Crossing } from '../lib/crossing-ways';
import { cavernWay, inCavern } from '../lib/pass-cavern';
import { inPit, PASS_SECTIONS, type PassSection, passSection } from '../lib/pass-map';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { chebyshev, exactName, INVENTORY_SLOTS } from '../lib/util';

// ---- what stands between one section and the next (quest_upass/scripts/upass_obstacles.rs2, quest_upass.rs2) ----

interface Obstacle {
    /** The loc's config name and its tile: every one of these has twins that lead elsewhere. */
    loc: string;
    on: readonly [x: number, z: number];
    /** The op's text, or the pack item to use on it. */
    does: RegExp | { use: string };
    /** Where to stand first, for a loc the client cannot route to by itself. */
    from?: readonly [x: number, z: number];
}
const rock = (x: number, worldZ: number): Obstacle => ({
    loc: 'rockslide2_obstacle_upass',
    on: [x, worldZ],
    does: /^climb-over$/i,
});
const cage = (loc: string, x: number, worldZ: number): Obstacle => ({ loc, on: [x, worldZ], does: /^pick-lock$/i });

/** The way on from each section: the one with the fewest rolls of Agility. `bridge` and `grid` have steps of their own. */
const WAY_ON: Partial<Record<PassSection, Obstacle>> = {
    entrance: rock(2478, 9721),
    slide: rock(2467, 9723),
    slideWest: rock(2460, 9720),
    rope: { loc: 'loc_2276', on: [2460, 9699], does: { use: 'Rope' } },
    swung: rock(2491, 9691),
    gridEast: rock(2482, 9679),
    traps: { loc: 'cave_well', on: [2416, 9674], does: /^climb-down$/i },
    cells: cage('cave_railings2', 2393, 9655),
    cell: { loc: 'upass_mud', on: [2393, 9650], does: { use: 'Spade' } },
    // A fall from it lands in the rat pit, which is part of `cells`: round again.
    tunnel: { loc: 'upass_ledge', on: [2374, 9644], does: /^cross$/i },
    cages: cage('cave_railings5', 2380, 9619),
    cagesEast: cage('cave_railings5', 2404, 9620),
    pipe: { loc: 'upass_pipe6', on: [2417, 9605], does: /^squeeze-through$/i, from: [2419, 9605] },
    ruins: { loc: 'upass_unicorn_doorl', on: [2375, 9611], does: /^pass-through$/i },
    temple: { loc: 'cavetempledoor2l', on: [2368, 9717], does: /^open$/i },
};
/** The try is over and the bot still on this side: a slip, a lock not picked, a fall. */
const MISSED = /slip back down|fail to pick the lock|fall in to the|being used|pipe is being/i;
/** What no further try changes. */
const SHUT: readonly { says: RegExp; code: string; why: string }[] = [
    { says: /blast you out of the well/i, code: 'orbs', why: 'the four Orbs of light are not burnt yet' },
    { says: /the door is locked/i, code: 'door-locked', why: 'the badges and the horn are not in the flames yet' },
];

// ---- waits ----

/** The longest walk to an obstacle in its section, and the longest script at its end. */
const OBSTACLE_WAIT_TICKS = 60;
/** After a hit the script walks the bot round to the bridge, tile by tile (played: 31 ticks). */
const SHOT_WAIT_TICKS = 50;
/** Koftik strolls near the bridge. */
const TALK_WAIT_TICKS = 30;
const LEG_WAIT_TICKS = 10;
const CLIMB_WAIT_TICKS = 12;
/** A script that carries the bot over shows no section for some ticks. */
const BETWEEN_TICKS = 15;
/** After a miss the script holds the bot a tick longer (p_delay(0) ahead of the message). */
const MISSED_SETTLE_TICKS = 1;
/** How far the client's list of locs is searched. */
const SCAN_RADIUS = 60;
/** Nearer than this, a loc without a route has none: walking nearer changes nothing. */
const ROUTED_WITHIN = 12;
const NEARER_TILES = 6;
const SPOT_TOLERANCE = 1;
/** The trap holds the player on the tick it lands, and drops every click; the damage shows with the next. */
const FALL_HOLD_TICKS = 2;
/** A fall costs 15 every time: with more than this the bot has 16 left after two more, with nothing eaten between. */
const SAFE_FOR_TWO_FALLS = 45;

const TRIES = failStreak({ name: 'tries', limit: 25, worstTicks: OBSTACLE_WAIT_TICKS, what: 'tries' });
/** Clicks the server discards while a landing still holds the bot: some three ticks. */
const HELD = failStreak({ name: 'held', limit: 12, worstTicks: 2, what: 'clicks dropped' });
/** Koftik talks on, but gives no cloth. */
const CLOTHLESS = failStreak({ name: 'clothless', limit: 5, worstTicks: TALK_WAIT_TICKS, what: 'talks' });
const NOTHING_DONE = failStreak({ name: 'nothing', limit: 4, worstTicks: OBSTACLE_WAIT_TICKS, what: 'clicks' });

const Params = z.object({
    to: z
        .enum(PASS_SECTIONS)
        .describe(
            'The section to stop in, in the order the walk comes through them: `traps` is past the grid (the orbs and the well), `boulder` past the pipe (once the unicorn is dead that pipe comes out in the `ruins`, and the walk ends there), `temple` the paladins and the flames, `platforms` past the skull door.',
        ),
    spot: z
        .object({
            x: z.number().int().describe('World x of the tile.'),
            z: z.number().int().describe('World z of the tile.'),
            level: z.number().int().min(0).max(1).describe('1 on the platforms, 0 on the floor under them.'),
        })
        .optional()
        .describe(
            'Go on to this tile of the section `to`. With `to: "platforms"` it may lie anywhere in the cavern: over the bridges and through the tunnels.',
        ),
});
type Params = z.infer<typeof Params>;
interface Memory {
    falls: number;
    misses: Record<string, number>;
}
type Ctx = TaskContext<Params, Memory>;

const tileOf = (s: BotWorldState): Tile => ({ level: s.player!.level, x: s.player!.worldX, z: s.player!.worldZ });
const sectionOf = (s: BotWorldState) => passSection(tileOf(s));
const pack = (s: BotWorldState, name: string): InventoryItem | undefined =>
    s.inventory.find(i => exactName(name).test(i.name));
const hp = (s: BotWorldState) => s.player!.hp;

/** The loc of that config on that tile, from the state or a wider scan. */
function* find(ctx: Ctx, loc: string, on: readonly [number, number]): Op<NearbyLoc | undefined> {
    const id = configId('loc', loc);
    const is = (l: NearbyLoc) => l.id === id && l.x === on[0] && l.z === on[1];
    return ctx.state().nearbyLocs.find(is) ?? (yield* scan(SCAN_RADIUS)).find(is);
}

/** Whether the server has discarded a click since `before`. */
const drops = (before: BotWorldState) => {
    const count = before.opFeedback?.opRejectedCount ?? 0;
    return (s: BotWorldState) => (s.opFeedback?.opRejectedCount ?? 0) > count;
};

const missed = (ctx: Ctx, what: string) => {
    ctx.memory.misses[what] = (ctx.memory.misses[what] ?? 0) + 1;
};

const gridKnown = (ctx: Ctx): GridBands => gridOf(ctx.state().player!.name);
const learn = (ctx: Ctx, bands: GridBands) => learnGrid(ctx.state().player!.name, bands);

/** One try at the obstacle that ends `section`. */
function* passObstacle(ctx: Ctx, section: PassSection, o: Obstacle): Op<Outcome> {
    const through = (s: BotWorldState) => {
        const now = sectionOf(s);
        return now !== undefined && now !== section;
    };
    return yield* take(ctx, section, o, through);
}

/** One try at an obstacle; `through` says the bot is past it, `what` names it in the count of misses. */
function* take(ctx: Ctx, what: string, o: Obstacle, through: (s: BotWorldState) => boolean): Op<Outcome> {
    const here = tileOf(ctx.state());
    if (o.from && chebyshev(here, { x: o.from[0], z: o.from[1] }) > 0) {
        const walked = yield* walkOnPlane(ctx, o.from[0], o.from[1], 0);
        if (!walked.ok) return NOTHING_DONE.miss(ctx, walked.message);
    }
    const loc = yield* find(ctx, o.loc, o.on);
    if (!loc || (loc.distance > ROUTED_WITHIN && !loc.reachable)) {
        // too far for the client's list, or for its route: nearer first
        const walked = yield* walkOnPlane(ctx, o.on[0], o.on[1], NEARER_TILES);
        return walked.ok ? undefined : NOTHING_DONE.miss(ctx, walked.message);
    }
    const before = ctx.state();
    const cursor = messageCursor(before);
    const dropped = drops(before);
    let sent;
    if ('use' in o.does) {
        const item = pack(before, o.does.use);
        if (!item) return { fail: `no ${o.does.use} for the ${loc.name} at (${loc.x}, ${loc.z})`, code: 'no-item' };
        sent = yield* sendUseOnLoc(item, loc);
    } else sent = yield* interactLoc(loc, o.does);
    if (!sent.ok) return NOTHING_DONE.miss(ctx, sent.message);
    const shut = (s: BotWorldState) => SHUT.find(x => messageSince(s, cursor, x.says));
    const refused = (s: BotWorldState) => !!messageSince(s, cursor, CANT_REACH) || dropped(s);
    const w = yield* wait(
        `past the ${loc.name} of ${what}`,
        s => through(s) || !!messageSince(s, cursor, MISSED) || !!shut(s) || refused(s),
        OBSTACLE_WAIT_TICKS,
    );
    if (through(w.state)) {
        TRIES.clear(ctx);
        HELD.clear(ctx);
        NOTHING_DONE.clear(ctx);
        return;
    }
    const no = shut(w.state);
    if (no) return { fail: no.why, code: no.code };
    const slip = messageSince(w.state, cursor, MISSED);
    if (!slip) {
        if (dropped(w.state)) return HELD.miss(ctx, loc.name);
        yield* ticks(1);
        return NOTHING_DONE.miss(ctx, `${loc.name} at (${loc.x}, ${loc.z}): nothing happened`);
    }
    missed(ctx, what);
    yield* ticks(MISSED_SETTLE_TICKS);
    return TRIES.miss(ctx, slip);
}

// ---- the bridge: a burning arrow at the rope that holds it (upass_bridge.rs2) ----

const ARROW = /^(bronze|iron|steel|mithril|adamant|rune) arrow$/i;
const BOW = /\b(short|long)?bow$/i;
const METALS = ['', 'iron_', 'steel_', 'mithril_', 'adamant_', 'rune_'];
/** Wrapped and burning arrows share their names: only the id tells them apart. */
const isArrow = (kind: 'unlitarrow' | 'litarrow') => (i: { id: number }) =>
    METALS.some(m => configId('obj', `${m}${kind}`) === i.id);
const lit = isArrow('litarrow');
const wrapped = isArrow('unlitarrow');
const GUIDE_ROPE = [2443, 9718] as const;
/** Played: the shot goes from here, and the server answers "I can't reach that!" from (2447,9721) and (2446,9720). */
const SHOT_FROM = [2446, 9721] as const;
const CLOTH = 'Damp cloth';
const KOFTIK = /^Koftik$/i;
const across = (s: BotWorldState) => sectionOf(s) === 'rope';

function* bridge(ctx: Ctx): Op<Outcome> {
    const s = ctx.state();
    const held = (is: (i: InventoryItem) => boolean) => s.inventory.find(is);
    const litWorn = s.equipment.some(lit);
    if (litWorn || held(lit)) {
        // the arrow first: its slot takes the shield that a bow has come off in a full pack
        const wears = [
            litWorn ? undefined : held(lit),
            s.equipment.some(e => BOW.test(e.name)) ? undefined : held(i => BOW.test(i.name)),
        ];
        for (const item of wears) {
            if (!item) continue;
            const r = yield* equip(ctx, item);
            if (!r.ok) return NOTHING_DONE.miss(ctx, r.message);
        }
        return yield* shoot(ctx);
    }
    if (s.inventory.length >= INVENTORY_SLOTS) {
        // the cloth is lost in Koftik's words without a slot for it, and the wrapped arrow needs one too
        const food = findFood(s);
        if (!food)
            return { fail: 'no free slot for the cloth and the arrow, and no food to eat for one', code: 'no-room' };
        const r = yield* eat(ctx, food, EAT_ATTEMPT_TICKS);
        return r.ok ? undefined : NOTHING_DONE.miss(ctx, r.message);
    }
    const unlit = held(wrapped);
    if (unlit) return yield* combine(ctx, pack(s, 'Tinderbox'), unlit, 'Tinderbox');
    const cloth = pack(s, CLOTH);
    if (cloth) {
        CLOTHLESS.clear(ctx);
        // the arrow is made and wielded on the run to the firing tile
        yield* send({ type: 'walkTo', x: SHOT_FROM[0], z: SHOT_FROM[1], running: true, reason: 'to the firing tile' });
        const arrow = held(i => ARROW.test(i.name));
        return yield* combine(ctx, cloth, arrow, 'arrow');
    }
    const koftik = s.nearbyNpcs.find(n => KOFTIK.test(n.name));
    if (!koftik) {
        yield* ticks(1);
        return NOTHING_DONE.miss(ctx, 'Koftik is not in sight');
    }
    const talk = koftik.optionsWithIndex.find(o => /^talk-to$/i.test(o.text));
    if (!talk) return NOTHING_DONE.miss(ctx, 'Koftik cannot be talked to');
    const cursor = messageCursor(s);
    const dropped = drops(s);
    yield* send({
        type: 'interactNpc',
        npcIndex: koftik.index,
        optionIndex: talk.opIndex,
        reason: 'Talk-to Koftik',
    });
    const w = yield* wait(
        'Koftik to talk',
        st => st.dialog.isOpen || dropped(st) || !!messageSince(st, cursor, CANT_REACH),
        TALK_WAIT_TICKS,
    );
    if (w.state.dialog.isOpen) {
        HELD.clear(ctx);
        return CLOTHLESS.miss(ctx, 'Koftik gives no cloth');
    }
    if (dropped(w.state)) return HELD.miss(ctx, 'Koftik');
    yield* ticks(1);
    return NOTHING_DONE.miss(ctx, 'Koftik opened no dialog');
}

function* combine(ctx: Ctx, a: InventoryItem | undefined, b: InventoryItem | undefined, what: string): Op<Outcome> {
    if (!a || !b) return { fail: `no ${what} for the fire arrow`, code: 'no-item' };
    const r = yield* useItemOnItem(ctx, a, b);
    return r.ok ? undefined : NOTHING_DONE.miss(ctx, r.message);
}

function* shoot(ctx: Ctx): Op<Outcome> {
    if (chebyshev(tileOf(ctx.state()), { x: SHOT_FROM[0], z: SHOT_FROM[1] }) > 0) {
        const walked = yield* walkOnPlane(ctx, SHOT_FROM[0], SHOT_FROM[1], 0);
        if (!walked.ok) return NOTHING_DONE.miss(ctx, walked.message);
    }
    const rope = yield* find(ctx, 'oldbridge_guiderope', GUIDE_ROPE);
    if (!rope) return NOTHING_DONE.miss(ctx, 'the Guide rope is not in sight');
    const cursor = messageCursor(ctx.state());
    const sent = yield* interactLoc(rope, /^fire-at$/i);
    if (!sent.ok) return NOTHING_DONE.miss(ctx, sent.message);
    const w = yield* wait(
        'the bridge to fall',
        s => across(s) || !!messageSince(s, cursor, /just misses the rope/i),
        SHOT_WAIT_TICKS,
    );
    if (across(w.state)) return;
    if (!messageSince(w.state, cursor, /just misses the rope/i)) return NOTHING_DONE.miss(ctx, 'the shot did nothing');
    missed(ctx, 'bridge');
    return TRIES.miss(ctx, 'the arrow misses the rope');
}

// ---- the grid ----

function* grid(ctx: Ctx): Op<Outcome> {
    const at = tileOf(ctx.state());
    if (columnFrom(at.x) > 2) return yield* lever(ctx);
    const leg = gridLeg(gridKnown(ctx), at);
    if (!leg) {
        // Every band ruled out: a fall was read wrongly, so what is known starts over.
        learn(ctx, UNKNOWN_GRID);
        yield* log('grid: no band left, starting over');
        yield* ticks(1);
        return NOTHING_DONE.miss(ctx, 'no band of the grid is left');
    }
    return yield* walkLeg(ctx, leg);
}

function* walkLeg(ctx: Ctx, { to, tries }: GridLeg): Op<Outcome> {
    const cursor = messageCursor(ctx.state());
    const before = hp(ctx.state());
    yield* send({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'grid' });
    const there = (s: BotWorldState) => s.player!.worldX === to.x && s.player!.worldZ === to.z;
    const fell = (s: BotWorldState) => !!messageSince(s, cursor, /it's a trap!/i) || inPit(tileOf(s));
    const w = yield* wait(`grid (${to.x}, ${to.z})`, s => there(s) || fell(s), LEG_WAIT_TICKS);
    if (fell(w.state)) {
        ctx.memory.falls++;
        if (tries) learn(ctx, learned(gridKnown(ctx), tries, false));
        yield* log(`grid: fell on the way to (${to.x}, ${to.z})`, { bands: gridKnown(ctx) });
        yield* wait('the pit', s => inPit(tileOf(s)), CLIMB_WAIT_TICKS);
        yield* wait('the damage', s => hp(s) < before, FALL_HOLD_TICKS);
        return;
    }
    if (!there(w.state)) return NOTHING_DONE.miss(ctx, `no way to (${to.x}, ${to.z}) on the grid`);
    if (tries) learn(ctx, learned(gridKnown(ctx), tries, true));
    NOTHING_DONE.clear(ctx);
}

function* lever(ctx: Ctx): Op<Outcome> {
    return yield* passObstacle(ctx, 'grid', {
        loc: 'portcullis_lever_up',
        on: [GRID_WEST_X, 9672],
        does: /^pull$/i,
        from: [GRID_WEST_X, 9673],
    });
}

// ---- the cavern: bridges and tunnels ----

/** The crossing that comes next on the way to `spot`, or the last walk to it. */
function* cavern(ctx: Ctx, spot: Tile): Op<Outcome> {
    const at = tileOf(ctx.state());
    const way = cavernWay(at, spot);
    if (!way) return { fail: `no way over the bridges from (${at.x}, ${at.z}, ${at.level})`, code: 'outside' };
    const [next] = way.over;
    if (next) return yield* crossOver(ctx, next);
    const walked = yield* walkOnPlane(ctx, spot.x, spot.z, SPOT_TOLERANCE);
    return walked.ok ? undefined : NOTHING_DONE.miss(ctx, walked.message);
}

function* crossOver(ctx: Ctx, c: Crossing): Op<Outcome> {
    // a slip lands on the floor: through too, and the next loop finds the way from there
    const landed = (s: BotWorldState) => {
        const now = tileOf(s);
        return now.level !== c.from.level || chebyshev(now, c.to) <= 1;
    };
    const r = yield* take(
        ctx,
        c.loc,
        { loc: c.loc, on: c.on, does: new RegExp(`^${c.does}$`, 'i'), from: [c.from.x, c.from.z] },
        landed,
    );
    if (c.does === 'Cross' && ctx.state().player!.level !== c.from.level) missed(ctx, 'platform');
    return r;
}

function* climbOut(ctx: Ctx): Op<Outcome> {
    // Nothing else hits it down here, and the next fall takes as much again: the low-HP guard alone would let it go up with 31.
    const food = findFood(ctx.state());
    if (hp(ctx.state()) <= SAFE_FOR_TWO_FALLS && food) {
        const ate = yield* eat(ctx, food, EAT_ATTEMPT_TICKS);
        if (!ate.ok) yield* log(`pit: could not eat: ${ate.message}`);
        else return;
    }
    const id = configId('loc', 'upass_grilltrap_hand_holds');
    const dropped = drops(ctx.state());
    const holds = ctx
        .state()
        .nearbyLocs.filter(l => l.id === id)
        .sort((a, b) => a.distance - b.distance)[0];
    if (!holds) {
        yield* ticks(1);
        return NOTHING_DONE.miss(ctx, 'no way out of the pit in sight');
    }
    const sent = yield* interactLoc(holds, /^climb$/i);
    if (!sent.ok) return NOTHING_DONE.miss(ctx, sent.message);
    const w = yield* wait('out of the pit', s => !inPit(tileOf(s)) || dropped(s), CLIMB_WAIT_TICKS);
    if (!inPit(tileOf(w.state))) {
        HELD.clear(ctx);
        NOTHING_DONE.clear(ctx);
        return;
    }
    return dropped(w.state) ? HELD.miss(ctx, holds.name) : NOTHING_DONE.miss(ctx, 'still in the pit');
}

/**
 * The walk to section `to` ends in `section`. With the unicorn dead the last pipe comes out past the boulder, in the ruins, and the
 * journal reads the same as before: a plan cannot know which of the two it will be.
 */
export const endsIn = (to: PassSection, section: PassSection | undefined): boolean =>
    section === to || (to === 'boulder' && section === 'ruins');

const arrived = (ctx: Ctx): boolean => {
    const { to, spot } = ctx.params;
    const at = tileOf(ctx.state());
    return spot ? at.level === spot.level && chebyshev(at, spot) <= SPOT_TOLERANCE : endsIn(to, passSection(at));
};

export default defineTask({
    name: 'underground-pass',
    description:
        'Walks through the Underground Pass from wherever in it the bot stands to the section `to`. ' +
        'It climbs the rockslides, shoots the bridge down, swings on a rope, finds the safe way over the grid by falling, digs out of the cell and picks the cages. ' +
        'Done `there` in that section. Fails on something it needs and does not hold (`no-item`), on the well before the orbs are burnt (`orbs`), on the skull door before its offerings (`door-locked`), outside the Pass (`outside`), and when a try keeps failing. ' +
        'It takes damage on the way; it eats in the pit under the grid, and else only through the low-HP guard: the plan sees to the food.',
    rules: [
        'Needs, for the parts still ahead: a bow, arrows and a Tinderbox (bridge), a Rope (it is lost), a Spade, and Thieving 50 for the cages.',
        'It must start inside the Pass, and never goes back: `to` is a section ahead.',
    ],
    outcomes: {
        there: 'The bot stands in the section `to` (for `boulder` also in `ruins`), or within a tile of `spot`.',
        'no-item': 'An item the next obstacle needs is not in the pack.',
        'no-room': 'The pack is full, and the fire arrow needs a slot to be made.',
        orbs: 'The well blasts the bot out: the four Orbs of light are not burnt yet.',
        'door-locked': 'The skull door is locked: the badges and the unicorn horn are not in the flames yet.',
        outside: 'The bot is in no section of the Pass, or in one with no way on.',
    },
    spots: ['The cave mouth west of West Ardougne leads to (2494,9716), where a walk starts.'],
    params: Params,
    memory: (): Memory => ({
        falls: 0,
        misses: {},
    }),
    // Kalrag's spiders follow the bot: the walk is what leaves them behind.
    startInCombat: () => true,
    // The next phase takes over whoever followed: the demons stand a few tiles apart and one hits the bot on its way to the next.
    handsOver: () => true,
    // Koftik's talk is this task's.
    allow: ['dialog'],
    diagnostics: ctx => ({ diagnostics: { gridFalls: ctx.memory.falls, misses: ctx.memory.misses } }),
    silent: [TRIES, HELD, NOTHING_DONE, CLOTHLESS],
    stepTimeoutMs: 180_000,
    steps: [
        {
            name: 'dialog',
            // With the cloth in hand Koftik has no more to give: the next click closes his talk.
            when: ctx => ctx.state().dialog.isOpen && !pack(ctx.state(), CLOTH),
            *run(ctx) {
                const r = yield* converse(ctx, [], { answered: 0 });
                if (!r.ok && !pack(ctx.state(), CLOTH)) return NOTHING_DONE.miss(ctx, r.message);
            },
        },
        {
            name: 'there',
            when: ctx => arrived(ctx),
            run: ctx => ({
                done: `in ${ctx.params.spot ? `reach of (${ctx.params.spot.x}, ${ctx.params.spot.z})` : ctx.params.to}, hp ${hp(ctx.state())}`,
                code: 'there',
            }),
        },
        {
            name: 'cavern',
            when: ctx => ctx.params.spot !== undefined && inCavern(tileOf(ctx.state())),
            run: ctx => cavern(ctx, ctx.params.spot!),
        },
        {
            name: 'spot',
            when: ctx => ctx.params.spot !== undefined && sectionOf(ctx.state()) === ctx.params.to,
            *run(ctx) {
                const { x, z: worldZ } = ctx.params.spot!;
                const walked = yield* walkOnPlane(ctx, x, worldZ, SPOT_TOLERANCE);
                return walked.ok ? undefined : NOTHING_DONE.miss(ctx, walked.message);
            },
        },
        { name: 'pit', when: ctx => inPit(tileOf(ctx.state())), run: climbOut },
        { name: 'bridge', when: ctx => sectionOf(ctx.state()) === 'bridge', run: bridge },
        { name: 'grid', when: ctx => sectionOf(ctx.state()) === 'grid', run: grid },
        {
            name: 'obstacle',
            when: ctx => !!WAY_ON[sectionOf(ctx.state()) ?? 'platforms'],
            *run(ctx) {
                const section = sectionOf(ctx.state())!;
                return yield* passObstacle(ctx, section, WAY_ON[section]!);
            },
        },
        {
            name: 'between',
            when: () => true,
            *run(ctx) {
                const known = (s: BotWorldState) => inPit(tileOf(s)) || !!sectionOf(s);
                const w = yield* wait('a section of the Pass', known, BETWEEN_TICKS);
                const { x, z: worldZ, level } = tileOf(w.state);
                const section = sectionOf(w.state);
                if (!known(w.state) || (section && section !== ctx.params.to && !WAY_ON[section]))
                    return {
                        fail: `no way on from (${x}, ${worldZ}, ${level})${section ? ` in ${section}` : ''}`,
                        code: 'outside',
                    };
            },
        },
    ],
});
