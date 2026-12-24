// Mort Myre ghasts (quests/quest_druidspirit/scripts/ghast.rs2). Every kill queues 750 Prayer XP (server rate) once
// Nature Spirit is past the pouch stage. A ghast is invisible until a filled Druid pouch is used on it (one charge);
// charges come from plants grown by the blessed sickle's Cast Bloom (pear 3, stem 2, fungus 1 per item, filled three
// items at a time, and the pouch stacks them without limit).
import { z } from 'zod/v4';
import {
    PRAYER_LEVELS,
    type BotWorldState,
    type GroundItem,
    type InventoryItem,
    type NearbyNpc,
} from '../../sdk/types';
import { attack, COMBAT_LOCK_TICKS, OTHERS_FIGHT } from '../actions/attack';
import { drop } from '../actions/drop';
import { equip } from '../actions/equip';
import { interactItem, interactLoc, interactNpc, sendUseOnNpc } from '../actions/interact';
import { messageCursor, messageSince } from '../actions/messages';
import { pickup } from '../actions/pickup';
import { prayerActive, prayerConflict, prayerIndex, PRAYERS } from '../actions/prayer';
import { walkTo } from '../actions/walk';
import { log, send, ticks, wait, type Op } from '../core/op';
import { AreaSchema, inArea, refuseArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS } from '../lib/area';
import { FLICK_SETTLE_TICKS, prayerFlickGuard } from '../lib/prayer-flick';
import { attackers, findFood } from '../lib/interrupts';
import type { WatchedItem } from '../lib/ground-owner';
import { canEquip, EQUIP_OPTION, heldCount, wornCount } from '../lib/items';
import { failStreak } from '../lib/streak';
import { defineTask, type Outcome, type TaskContext } from '../lib/task';
import { distance, exactName, findSkill } from '../lib/util';
import { styleFor } from './combat/fight';
import { observeGround, ownGroundItems } from './combat/loot';
import { type GroundWatch, newGroundWatch } from './combat/params';

const SICKLE_ID = 2963; // silver_sickle_blessed
const POUCH_EMPTY_ID = 2957;
export const POUCH_ID = 2958;
const GHAST_INVISIBLE_ID = 1052;
const GHAST_VISIBLE_ID = 1053;
/** Items one Fill takes. */
const FILL_ITEMS = 3;
const PLANT_IDS: readonly number[] = [2970, 2972, 2974]; // fungus, budding stem, pear
const BLOOMED = /^(Fungi on log|Budding branch|A golden pear bush)$/;
const PICK_OPTIONS = /^(pick|take-cutting)$/i;
/** Ticks for the bloom to be listed after the cast, and for a pick to land. */
export const BLOOM_WAIT_TICKS = 5;
export const PICK_GAIN_TICKS = 10;
/** Ticks from the use of the pouch to the ghast turning visible: the walk to it and its 1 tick delay. */
export const REVEAL_WAIT_TICKS = 25;
/** Ticks without a hit on the target before the fight is given up as lost and the attack sent again. */
export const SWING_WAIT_TICKS = 12;
/** Longest the target may be unfaced before the fight counts as lost. */
export const REFACE_WAIT_TICKS = 3;
/** A visible ghast this close is fought even outside the area. */
const VISIBLE_REACH = 8;
/** How far a herb is walked to during a fight, and between fights. */
const LOOT_REACH = 6;
const LOOT_BETWEEN_REACH = 2;
/** Fewer worn arrows than this are topped up from the pack between ghasts, so that no fight runs out of them. */
export const QUIVER_LOW = 40;
/** Slots kept free of herbs for the plants of a refill. */
export const PLANT_SLOTS = 4;
/** What an attacking ghast leaves of the food when the pouch is empty. */
const ROTTEN = /^rotten food$/i;
/** A ghast that could not be revealed or attacked is left alone this long. */
const SKIP_TICKS = 20;
/** Consecutive refused uses of the pouch, or refused attacks, before the task fails (each step counts its own). */
export const ENGAGE_FAILS = failStreak({
    name: 'engageFails',
    limit: 12,
    worstTicks: REVEAL_WAIT_TICKS,
    what: 'engagements',
});
export const REFILL_FAILS = failStreak({
    name: 'refillFails',
    limit: 12,
    worstTicks: PICK_GAIN_TICKS,
    what: 'refill actions',
});
export const ALTAR_FAILS = failStreak({ name: 'altarFails', limit: 12, worstTicks: 20, what: 'altar actions' });
/** The wield, drop, style and walk-in steps and the fight's own wield; each step counts its own and writes its own failure text. */
export const SETUP_FAILS = failStreak({ name: 'setupFails', limit: 12, worstTicks: 20 });
/** Ticks for a jump, a grotto door or a prayer at the altar to land (a failed jump swims back first). */
export const ALTAR_WAIT_TICKS = 20;
/** A refill starting with fewer prayer points than this goes to the altar first: a cast costs 1-7. */
const RECHARGE_BELOW = 8;
/** The swamp, south of the gate: x and z bounds. */
const SWAMP = { x1: 3390, x2: 3525, z1: 3255, z2: 3457 };
/** Just outside the gate, where ghasts do not follow. */
export const OUTSIDE = { x: 3444, z: 3461 };
/** The stepping stones' landing on the south bank, and on Filliman's island. */
const SOUTH_BANK = { x: 3441, z: 3328 };
const ISLAND_STONE = { x: 3440, z: 3332 };
const ISLAND = { x1: 3434, x2: 3446, z1: 3330, z2: 3344 };
/** The mithril gate opens once the quest is started. */
const MET = ['quest:druidspirit>=1'];
/** Passes of the way out: exit the grotto, jump off the island, walk; with room for failed jumps. */
const LEAVE_PASSES = 16;
/** At this share of HP with no food the run ends. */
const LEAVE_HP = 0.6;
/** Ticks with no ghast to work on before failing. */
export const NO_GHAST_GIVE_UP_TICKS = 500;

const Params = z.object({
    area: AreaSchema.describe('Where the ghasts are fought: only those inside are revealed, and the bot walks back.'),
    bloom: z
        .object({ x: z.number().int().describe('Tile x.'), z: z.number().int().describe('Tile z.') })
        .describe('The tile Cast Bloom is cast from: the more logs, branches and pear bushes adjacent, the better.'),
    charges: z
        .number()
        .int()
        .min(1)
        .default(30)
        .describe(
            'A refill goes on until the pouch holds this many charges; one that runs out of pack room or prayer points can end below it.',
        ),
    refillAt: z.number().int().min(1).default(3).describe('A refill starts when the pouch holds fewer charges.'),
    loot: z
        .boolean()
        .default(true)
        .describe(
            'Pick up the bot\'s own Herb drops while the pack has room, a Cosmic rune drop while it holds none, and with "Ranged" the arrows it shot; never another player\'s.',
        ),
    weapon: z.string().optional().describe('Exact item name of the weapon, wielded from the pack when it is not worn.'),
    ammo: z
        .string()
        .optional()
        .describe(
            `Exact item name of the arrows for "Ranged": picked up again, and wielded from the pack between ghasts when under ${QUIVER_LOW} are worn and in a fight when none are.`,
        ),
    skill: z
        .enum(['Strength', 'Attack', 'Defence', 'Ranged'])
        .default('Strength')
        .describe('Picks the attack style of the worn weapon; "Ranged" needs a bow as `weapon` and its `ammo`.'),
    altar: z
        .boolean()
        .default(true)
        .describe(
            'Recharge Prayer at the Nature grotto altar (across the stepping stones) when a refill is short of points.',
        ),
    banking: z
        .boolean()
        .default(false)
        .describe(
            'For a plan that banks: end done and stay in the swamp on `herbs-full`, `pack-full`, `out-of-ammo` or `out-of-food`.',
        ),
    leave: z
        .boolean()
        .default(true)
        .describe('When the run ends, but for a `banking` hand-over, walk out of the swamp through the gate.'),
    prayers: z
        .array(z.enum(PRAYERS as [string, ...string[]]))
        .default([])
        .describe(
            'Prayers flicked through each fight and switched off between ghasts, so they cost no points: the melee boosts.',
        ),
});

type GhastParams = z.infer<typeof Params>;
export interface GhastMemory {
    /** The ghast being fought: its index and the tile its drop will land on. */
    fight: { index: number; x: number; z: number; hit: boolean; boosted: boolean } | null;
    refilling: boolean;
    /** The tick prayers were last clicked, but for the flick's. */
    prayedAt: number;
    skip: Record<number, number>;
    /** Ghasts that are not the bot's to fight, another player's: skipped even while they target a player. */
    taken: Record<number, number>;
    /** The latest refused use of the pouch or attack since one worked, for the no-ghast failure. */
    lastRefusal: string | null;
    noGhastSince: number | null;
    kills: number;
    reveals: number;
    casts: number;
    picks: number;
    herbs: number;
    skipLoot: number;
    /** When it began to wait for its own arrows, held back on the ground. */
    pileSince: number | null;
    /** Which ground items are the bot's own. */
    ground: GroundWatch;
    /** Ticks spent in each part of the loop, for the RESULT's diagnostics. */
    time: { refill: number; reveal: number; fight: number; loot: number; idle: number; altar: number };
    recharging: boolean;
    recharges: number;
    /** The run ends for a plan to carry on from the swamp. */
    handover: boolean;
}
type Ctx = TaskContext<GhastParams, GhastMemory>;

const held = (s: BotWorldState, id: number): InventoryItem | undefined => s.inventory.find(i => i.id === id);
export const charges = (s: BotWorldState) => held(s, POUCH_ID)?.count ?? 0;
const plants = (s: BotWorldState) => s.inventory.filter(i => PLANT_IDS.includes(i.id)).length;
const pouch = (s: BotWorldState) => held(s, POUCH_ID) ?? held(s, POUCH_EMPTY_ID);
const prayerPoints = (s: BotWorldState) => findSkill(s, 'Prayer')?.level ?? 0;
const freeSlots = (s: BotWorldState) => 28 - s.inventory.length;
/** The Herbs take every slot a refill does not need. */
export const herbsFillPack = (s: BotWorldState) =>
    freeSlots(s) <= PLANT_SLOTS && s.inventory.some(i => i.name === 'Herb');
/** The pack cannot hold the plants of even one Fill. */
export const noRoomForRefill = (s: BotWorldState) => freeSlots(s) + plants(s) < FILL_ITEMS;

/** A bow fight with none of its arrows worn: the bot swings on and the server only says there is no ammo left. */
const quiverEmpty = (ctx: Ctx, s: BotWorldState) =>
    ctx.params.skill === 'Ranged' && !!ctx.params.ammo && wornCount(s, exactName(ctx.params.ammo)) === 0;

const setupMiss = (ctx: Ctx, what: string, last: string) =>
    SETUP_FAILS.missWith(ctx, `${SETUP_FAILS.limit} ${what} in a row failed (last: ${last})`);

/** Switches the run's prayers on or off, all in one tick; a prayer already there is left alone. */
function* setPrayers(ctx: Ctx, on: boolean): Op<void> {
    const s = ctx.state();
    for (const name of ctx.params.prayers) {
        const index = prayerIndex(name)!;
        if (prayerActive(s, index) === on) continue;
        ctx.memory.prayedAt = s.tick;
        const sent = yield* send({ type: 'togglePrayer', prayerIndex: index, reason: `${name} ${on ? 'on' : 'off'}` });
        if (!sent.success) yield* log(`prayer ${name} not switched: ${sent.message}`);
    }
}

/**
 * Beside the ghast's 2x2 footprint, a side on it: where a melee swing lands. A prayer click drops a pending walk, so
 * the prayers go on only here.
 */
function adjacent(s: BotWorldState, n: NearbyNpc): boolean {
    const p = s.player;
    if (!p) return false;
    const [nx, nz, size] = [n.tileX ?? n.x, n.tileZ ?? n.z, n.size ?? 1];
    const dx = Math.max(nx - p.worldX, p.worldX - (nx + size - 1), 0);
    const dz = Math.max(nz - p.worldZ, p.worldZ - (nz + size - 1), 0);
    return dx + dz === 1;
}

const prayersWanted = (ctx: Ctx) => ctx.params.prayers.some(name => !prayerActive(ctx.state(), prayerIndex(name)!));

/** The boosts on and the attack sent again after their clicks, in one tick. */
function* boost(ctx: Ctx, npc: NearbyNpc): Op<void> {
    yield* setPrayers(ctx, true);
    const again = yield* interactNpc(npc, /attack/i);
    if (!again.ok) yield* log(`attack not sent again: ${again.message}`);
}

const facing = (s: BotWorldState, index: number) =>
    s.player?.combat?.targetType === 'npc' && s.player.combat.targetIndex === index;
const byIndex = (s: BotWorldState, index: number) => s.nearbyNpcs.find(n => n.index === index);
const dead = (npc: NearbyNpc | undefined) => !npc || (npc.hp === 0 && (npc.maxHp ?? 0) > 0);

/** An NPC's target index is a player's from 32768 up. */
const attacksPlayer = (n: NearbyNpc) => n.targetIndex >= 32768;

function ghasts(ctx: Ctx, id: number, s = ctx.state()): NearbyNpc[] {
    return s.nearbyNpcs
        .filter(
            n =>
                n.id === id &&
                n.reachable !== false &&
                // A visible one close by is taken wherever it stands: it is probably the one attacking.
                (inArea(ctx.params.area, n) || (id === GHAST_VISIBLE_ID && n.distance <= VISIBLE_REACH)) &&
                // A dead one stays listed, still visible, until the server removes it.
                !dead(n) &&
                // Another player's targets a player too.
                (ctx.memory.taken[n.index] ?? 0) <= s.tick &&
                // One attacking the bot is never skipped: nothing else can be revealed until it is dealt with.
                ((ctx.memory.skip[n.index] ?? 0) <= s.tick || (id === GHAST_VISIBLE_ID && attacksPlayer(n))),
        )
        .sort((a, b) => a.distance - b.distance);
}

const inBox = (b: typeof SWAMP, p: { worldX: number; worldZ: number }) =>
    p.worldX >= b.x1 && p.worldX <= b.x2 && p.worldZ >= b.z1 && p.worldZ <= b.z2;
/** The Nature grotto is the underground copy of the island. */
const inGrotto = (s: BotWorldState) => !!s.player && s.player.worldZ > 9700 && s.player.worldZ < 9780;
const onIsland = (s: BotWorldState) => !!s.player && inBox(ISLAND, s.player);
const inSwamp = (s: BotWorldState) => !!s.player && inBox(SWAMP, s.player);
const basePrayer = (s: BotWorldState) => findSkill(s, 'Prayer')?.baseLevel ?? 0;

const chebyshev = (a: { x: number; z: number }, p: { worldX: number; worldZ: number }) =>
    Math.max(Math.abs(a.x - p.worldX), Math.abs(a.z - p.worldZ));

/** Sends `option` on the loc offering it nearest `at` and waits for `done`. */
function* useLoc(
    ctx: Ctx,
    name: string,
    option: RegExp,
    done: (s: BotWorldState) => boolean,
    at?: { x: number; z: number },
): Op<boolean> {
    const s = ctx.state();
    const from = at ?? { x: s.player!.worldX, z: s.player!.worldZ };
    const loc = s.nearbyLocs
        .filter(l => l.name === name && l.options.some(o => option.test(o)))
        .sort((a, b) => distance(from, a) - distance(from, b))[0];
    if (!loc) {
        yield* ticks(2);
        return false;
    }
    const sent = yield* interactLoc(loc, option);
    if (!sent.ok) return false;
    return (yield* wait(`${name} ${option.source}`, done, ALTAR_WAIT_TICKS)).kind === 'met';
}

/** A jump of the stepping stones: done once on the other side; a failed one lands back where it started. */
function* jump(ctx: Ctx, to: 'island' | 'bank'): Op<boolean> {
    const done = (s: BotWorldState) => (to === 'island' ? onIsland(s) : !onIsland(s));
    const ok = yield* useLoc(ctx, 'Bridge', /^jump$/i, done, to === 'island' ? SOUTH_BANK : ISLAND_STONE);
    // The position lands a tick or two before the jump ends.
    yield* ticks(2);
    return ok;
}

/** One step of the way to the altar and back to the south bank; undefined to go on. */
function* altarStep(ctx: Ctx): Op<Outcome> {
    const s = ctx.state();
    const full = prayerPoints(s) >= basePrayer(s);
    ctx.memory.recharging = true;
    let ok = true;
    if (inGrotto(s)) {
        if (!full) {
            ok = yield* useLoc(ctx, 'Altar of nature', /^pray/i, st => prayerPoints(st) >= basePrayer(st));
            if (ok) ctx.memory.recharges++;
        } else ok = yield* useLoc(ctx, 'Grotto', /^exit$/i, st => !inGrotto(st));
    } else if (onIsland(s)) {
        if (!full) ok = yield* useLoc(ctx, 'Grotto', /^enter$/i, inGrotto);
        else ok = yield* jump(ctx, 'bank');
    } else if (full) {
        ctx.memory.recharging = false;
    } else if (chebyshev(SOUTH_BANK, s.player!) > 1) {
        const walked = yield* walkTo(ctx, SOUTH_BANK.x, SOUTH_BANK.z, 1, { met: MET });
        if (!walked.ok) return ALTAR_FAILS.miss(ctx, walked.message);
        return;
    } else ok = yield* jump(ctx, 'island');
    if (!ok) return ALTAR_FAILS.miss(ctx, 'the grotto trip made no headway');
    ALTAR_FAILS.clear(ctx);
}

/** Out of the grotto, off the island and through the gate: nothing is left standing among the ghasts. */
function* leaveSwamp(ctx: Ctx): Op<void> {
    for (let pass = 0; pass < LEAVE_PASSES; pass++) {
        const s = ctx.state();
        if (inGrotto(s)) yield* useLoc(ctx, 'Grotto', /^exit$/i, st => !inGrotto(st));
        else if (onIsland(s)) yield* jump(ctx, 'bank');
        else if (inSwamp(s)) {
            const walked = yield* walkTo(ctx, OUTSIDE.x, OUTSIDE.z, 2, { met: MET });
            if (!walked.ok) yield* log(`not out of the swamp yet: ${walked.message}`);
        } else return;
    }
    yield* log('could not leave the swamp');
}

/** Times `op` into one part of the loop. */
function* timed<T>(ctx: Ctx, part: keyof GhastMemory['time'], op: Op<T>): Op<T> {
    const start = ctx.state().tick;
    try {
        return yield* op;
    } finally {
        ctx.memory.time[part] += ctx.state().tick - start;
    }
}

/** A look at the ground for the ownership record: at every tick of a wait that a drop can land in. */
function looked(ctx: Ctx, s: BotWorldState) {
    observeGround(ctx, s);
    return s;
}

const herbReach = (ctx: Ctx) =>
    ghasts(ctx, GHAST_VISIBLE_ID).length || ghasts(ctx, GHAST_INVISIBLE_ID).length ? LOOT_BETWEEN_REACH : LOOT_REACH;

/** No shop a bot can reach stocks one, and the Amulet of power's enchant takes one (plans/power-amulet.ts). */
const COSMIC = 'Cosmic rune';

/** The bot's nearest drop to pick up: a Herb or its first Cosmic rune within `reach` that the pack has room for, and (`arrows`) its arrows. */
function lootToTake(ctx: Ctx, s: BotWorldState, reach: number, arrows: boolean): GroundItem | undefined {
    if (!ctx.params.loot || s.tick < ctx.memory.skipLoot) return undefined;
    const ammo = arrows && ctx.params.skill === 'Ranged' ? ctx.params.ammo : undefined;
    const herbRoom = freeSlots(s) > PLANT_SLOTS;
    const cosmicRoom = herbRoom && !s.inventory.some(i => i.name === COSMIC);
    const stacked = !!ammo && s.inventory.some(i => exactName(ammo).test(i.name));
    return ownGroundItems(ctx, s)
        .filter(g => g.reachable !== false)
        .filter(g =>
            g.name === 'Herb' || g.name === COSMIC
                ? (g.name === COSMIC ? cosmicRoom : herbRoom) && g.distance <= reach
                : !!ammo && exactName(ammo).test(g.name) && g.distance <= LOOT_REACH && (stacked || freeSlots(s) > 0),
        )
        .sort((a, b) => a.distance - b.distance)[0];
}

/** The hold on its arrows is over by then: 105 ticks from when another player was last about. What still holds them does not end in time. */
const PILE_WAIT_TICKS = 110;
/** Fewer of its arrows than this on the ground are not waited for: plans/lib/arrow-trip.ts counts so few as none. */
const PILE = 20;
const outOfAmmo = (ctx: Ctx, s = ctx.state()) => {
    const { skill, ammo } = ctx.params;
    return skill === 'Ranged' && !!ammo && heldCount(s, exactName(ammo)) === 0;
};
/**
 * The bot's own arrows within reach are only held back (`hidden`, lib/hidden-drops.ts), and enough to wait for. With a
 * player in view the hold would outlast the pile's 200 ticks.
 */
function pileHeldBack(ctx: Ctx, s: BotWorldState): boolean {
    if (!ctx.params.loot || s.nearbyPlayers.length > 0 || freeSlots(s) === 0) return false;
    const near = s.groundItems.filter(
        g => exactName(ctx.params.ammo!).test(g.name) && g.reachable !== false && g.distance <= LOOT_REACH,
    );
    if (!near.some((g: WatchedItem) => g.hidden)) return false;
    const pile = ownGroundItems(ctx, { ...s, groundItems: near.map(g => ({ ...g, hidden: undefined })) });
    return pile.reduce((n, g) => n + g.count, 0) >= PILE;
}

/**
 * The pack's arrows wielded mid-fight and the attack sent again in the same tick, in that order: the wield drops the
 * target. With none in the pack the fight is over, for the loot step to take the fallen ones or the run to end.
 */
function* rearm(ctx: Ctx, index: number): Op<Outcome> {
    const s = ctx.state();
    const arrows = s.inventory.find(i => exactName(ctx.params.ammo!).test(i.name) && canEquip(i));
    if (!arrows) {
        ctx.memory.fight = null;
        yield* setPrayers(ctx, false);
        return;
    }
    const wielded = yield* interactItem(arrows, EQUIP_OPTION);
    const npc = byIndex(s, index);
    const again = npc && (yield* interactNpc(npc, /attack/i));
    if (again && !again.ok) yield* log(`attack not sent again: ${again.message}`);
    const w = yield* wait('arrows in the quiver', st => !quiverEmpty(ctx, st), 5);
    if (w.kind === 'met') return;
    return setupMiss(ctx, `attempts to wield ${arrows.name}`, wielded.ok ? 'the quiver stayed empty' : wielded.message);
}

function* fightStep(ctx: Ctx): Op<Outcome> {
    const f = ctx.memory.fight!;
    looked(ctx, ctx.state());
    const hpOf = (s: BotWorldState) => byIndex(s, f.index)?.healthPercent ?? null;
    const before = ctx.state();
    // Ahead of the waits: a ghast that hits back turns the bot to face it again and again, so they never time out.
    if (quiverEmpty(ctx, before) && !dead(byIndex(before, f.index))) return yield* rearm(ctx, f.index);
    const startHp = hpOf(before);
    const reach = (s: BotWorldState) => {
        const n = byIndex(s, f.index);
        return !!n && !dead(n) && adjacent(s, n);
    };
    const toBoost = prayersWanted(ctx) && !f.boosted;
    if (toBoost && reach(before)) {
        f.boosted = true;
        yield* boost(ctx, byIndex(before, f.index)!);
    }
    const w = yield* wait(
        'ghast to die',
        s =>
            dead(byIndex(looked(ctx, s), f.index)) ||
            !facing(s, f.index) ||
            hpOf(s) !== startHp ||
            quiverEmpty(ctx, s) ||
            (toBoost && !f.boosted && reach(s)),
        SWING_WAIT_TICKS,
    );
    const npc = byIndex(w.state, f.index);
    if (npc) {
        f.x = npc.tileX ?? npc.x;
        f.z = npc.tileZ ?? npc.z;
        if (npc.hp !== null) f.hit = true;
    }
    if (dead(npc)) {
        ctx.memory.fight = null;
        // A ghast that walked out of view unhit is no kill.
        if (!f.hit) return;
        ctx.memory.kills++;
        // Before the loot and the next use of the pouch: a prayer click drops a pending action.
        yield* setPrayers(ctx, false);
        return;
    }
    // A swing just landed: the next is a few ticks off, long enough to step to a herb and attack again. Arrows wait
    // for the kill: the pile grows with every shot.
    const herb =
        npc && hpOf(w.state) !== startHp && facing(w.state, f.index) && lootToTake(ctx, w.state, LOOT_REACH, false);
    if (herb) {
        yield* timed(ctx, 'loot', takeLoot(ctx, herb));
        const now = byIndex(ctx.state(), f.index);
        if (now && !dead(now)) {
            const again = yield* interactNpc(now, /attack/i);
            if (!again.ok) yield* log(`attack not sent again: ${again.message}`);
        }
        return;
    }
    let lost = w.kind === 'timeout';
    if (!facing(w.state, f.index)) {
        // A flick's click drops the target for a tick or two before its re-attack lands.
        const again = yield* wait(
            'the target again',
            s => facing(s, f.index) || dead(byIndex(s, f.index)),
            REFACE_WAIT_TICKS,
        );
        if (again.kind === 'met') return;
        lost = true;
    }
    if (lost) {
        // Not swinging: let go of it.
        ctx.memory.fight = null;
    }
}

function* takeLoot(ctx: Ctx, item: GroundItem): Op<void> {
    const got = yield* pickup(ctx, item);
    if (got.ok) {
        if (item.name === 'Herb') ctx.memory.herbs++;
        else if (item.name !== COSMIC) ctx.memory.pileSince = null;
    } else {
        ctx.memory.skipLoot = ctx.state().tick + SKIP_TICKS;
        yield* log(`${item.name} not taken: ${got.message}`);
    }
}

/** The named item in the pack to put on: the weapon when it is not worn, or the arrows when few of them are. */
function toWield(ctx: Ctx, s: BotWorldState): InventoryItem | undefined {
    const { weapon, ammo } = ctx.params;
    for (const [name, enough] of [
        [weapon, 1],
        [ammo, QUIVER_LOW],
    ] as const) {
        if (!name || wornCount(s, exactName(name)) >= enough) continue;
        const item = s.inventory.find(i => exactName(name).test(i.name) && canEquip(i));
        if (item) return item;
    }
    return undefined;
}

function* refillStep(ctx: Ctx): Op<Outcome> {
    const s = ctx.state();
    if (charges(s) >= ctx.params.charges) {
        ctx.memory.refilling = false;
        return;
    }
    if (noRoomForRefill(s)) {
        // Charges enough to hunt on: the refill ends here rather than the run.
        if (charges(s) >= ctx.params.refillAt) {
            ctx.memory.refilling = false;
            return;
        }
        const reason = `no room in the pack for the ${FILL_ITEMS} plants of a refill`;
        if (!ctx.params.banking) return { fail: reason, code: 'pack-full' };
        ctx.memory.handover = true;
        return { done: reason, code: 'pack-full' };
    }
    ctx.memory.refilling = true;
    const bloomed = s.nearbyLocs
        .filter(l => BLOOMED.test(l.name) && distance(ctx.params.bloom, l) <= 2 && l.reachable !== false)
        // Pears first: most charges a pick.
        .sort((a, b) => Number(/pear/i.test(b.name)) - Number(/pear/i.test(a.name)) || a.distance - b.distance);
    const loc = bloomed[0];
    if (loc) {
        const count = plants(s);
        const sent = yield* interactLoc(loc, PICK_OPTIONS);
        if (!sent.ok) return REFILL_FAILS.miss(ctx, sent.message);
        const w = yield* wait(`pick ${loc.name}`, st => plants(looked(ctx, st)) > count, PICK_GAIN_TICKS);
        if (w.kind !== 'met') return REFILL_FAILS.miss(ctx, `nothing picked from ${loc.name}`);
        ctx.memory.picks++;
        REFILL_FAILS.clear(ctx);
        return;
    }
    const { bloom } = ctx.params;
    if (s.player?.worldX !== bloom.x || s.player.worldZ !== bloom.z) {
        const walked = yield* walkTo(ctx, bloom.x, bloom.z, 0);
        if (!walked.ok) return REFILL_FAILS.miss(ctx, walked.message);
        return;
    }
    if (prayerPoints(s) === 0) {
        // The refill is over: there are charges enough to fight on, or the altar step is to restore the points (at once
        // when the charges are short).
        if (charges(s) >= ctx.params.refillAt || ctx.params.altar) ctx.memory.refilling = false;
        else return { fail: 'no prayer points left to cast Bloom', code: 'no-prayer' };
        if (charges(s) < ctx.params.refillAt) ctx.memory.recharging = true;
        return;
    }
    const sickle = held(s, SICKLE_ID)!;
    const cast = yield* interactItem(sickle, /cast bloom/i);
    if (!cast.ok) return REFILL_FAILS.miss(ctx, cast.message);
    ctx.memory.casts++;
    const w = yield* wait(
        'the bloom',
        st => st.nearbyLocs.some(l => BLOOMED.test(l.name) && distance(ctx.params.bloom, l) <= 2),
        BLOOM_WAIT_TICKS,
    );
    if (w.kind !== 'met') return REFILL_FAILS.miss(ctx, 'nothing bloomed');
}

function* revealStep(ctx: Ctx, npc: NearbyNpc): Op<Outcome> {
    yield* setPrayers(ctx, false);
    const s = ctx.state();
    const cursor = messageCursor(s);
    const had = charges(s);
    const sent = yield* sendUseOnNpc(held(s, POUCH_ID)!, npc);
    if (!sent.ok) {
        ctx.memory.skip[npc.index] = s.tick + SKIP_TICKS;
        ctx.memory.lastRefusal = sent.message;
        return ENGAGE_FAILS.miss(ctx, sent.message);
    }
    const refused = (st: BotWorldState) => messageSince(st, cursor, /under attack|fighting that|can't reach/i);
    const w = yield* wait(
        'the ghast to show',
        st => charges(looked(ctx, st)) < had || !!refused(st) || !byIndex(st, npc.index),
        REVEAL_WAIT_TICKS,
    );
    if (charges(w.state) >= had) {
        const why = refused(w.state) ?? 'the pouch did nothing';
        ctx.memory.lastRefusal = why;
        // Another player's fight: as in engageStep, no failure of the bot's.
        if (OTHERS_FIGHT.test(why)) {
            ctx.memory.taken[npc.index] = w.state.tick + SKIP_TICKS;
            return;
        }
        // "Under attack" clears by itself a few ticks after the last fight.
        if (/under attack/i.test(why)) yield* ticks(3);
        else ctx.memory.skip[npc.index] = w.state.tick + SKIP_TICKS;
        return ENGAGE_FAILS.miss(ctx, why);
    }
    ctx.memory.reveals++;
    ctx.memory.noGhastSince = ctx.memory.lastRefusal = null;
    ENGAGE_FAILS.clear(ctx);
    // The charge is spent a tick before the ghast changes type (the script's npc_delay). A ghast that attacked
    // first took the charge itself and may not be the one aimed at: the engage step finds whichever shows.
    yield* wait(
        'the visible ghast',
        st =>
            st.nearbyNpcs.some(
                n => n.id === GHAST_VISIBLE_ID && !dead(n) && (n.index === npc.index || attacksPlayer(n)),
            ),
        3,
    );
}

function* engageStep(ctx: Ctx, npc: NearbyNpc): Op<Outcome> {
    // Ahead of the attack, in its tick: the clicks would drop it. Only beside the ghast, as they drop a walk too.
    const beside = adjacent(ctx.state(), npc);
    if (beside) yield* setPrayers(ctx, true);
    const cursor = messageCursor(ctx.state());
    const r = yield* attack(ctx, npc);
    if (!r.ok) {
        const others = messageSince(ctx.state(), cursor, OTHERS_FIGHT);
        ctx.memory.lastRefusal = others ?? r.message;
        // No failure of the bot's own, however many there are: with no other ghast the run ends no-ghast, or `refused`
        // by the engine's rail (lib/refused.ts) if one refusal arrives often enough first.
        if (others) {
            ctx.memory.taken[npc.index] = ctx.state().tick + SKIP_TICKS;
            return;
        }
        // Not the one fighting the bot, so if it targets a player it is another's: left alone while the lock may last, for
        // the bot's own, which this refusal says nothing against.
        const underAttack = r.reason === 'under-attack';
        const now = byIndex(ctx.state(), npc.index) ?? npc;
        if (underAttack && attacksPlayer(now)) ctx.memory.taken[npc.index] = ctx.state().tick + COMBAT_LOCK_TICKS;
        else ctx.memory.skip[npc.index] = ctx.state().tick + (underAttack ? 2 : SKIP_TICKS);
        yield* log(`attack failed: ${r.message}`);
        return ENGAGE_FAILS.miss(ctx, r.message);
    }
    ENGAGE_FAILS.clear(ctx);
    ctx.memory.noGhastSince = ctx.memory.lastRefusal = null;
    ctx.memory.fight = { index: npc.index, x: npc.tileX ?? npc.x, z: npc.tileZ ?? npc.z, hit: false, boosted: beside };
}

export default defineTask({
    name: 'ghasts',
    description:
        'Kills Mort Myre ghasts for Prayer XP, repeating until stopped. ' +
        'It grows plants with the blessed sickle and picks them until the Druid pouch holds `charges`, uses the pouch ' +
        'on the nearest invisible ghast in `area` to show it, kills it (by sword or bow), takes its own drops, and ' +
        `prays at the grotto altar when a refill is short of points. Fails after ${NO_GHAST_GIVE_UP_TICKS} ticks with ` +
        'no ghast shown or attacked. At the end of a run it walks out of the swamp (`leave`).',
    rules: [
        'Needs Nature Spirit done, a Silver sickle(b) and a Druid pouch in the inventory, and a weapon worn or named as `weapon`.',
        'Ghasts rot food in the pack when the pouch is empty; a filled pouch is used up instead.',
        'It starts in a fight only in the swamp, and only when nothing but ghasts attacks the bot.',
        "A drop is taken only if it first showed beside the bot's own fight; with another player in view no arrows are taken.",
    ],
    outcomes: {
        'no-prayer': 'A refill was due with no prayer points left and `altar` off (failed).',
        'no-ghast': 'No ghast in the area could be shown or attacked for the give-up time (failed).',
        'herbs-full': 'With `banking`, the Herbs fill the pack (done).',
        'pack-full': `A refill is due and the pack has no room for its ${FILL_ITEMS} plants (done with \`banking\`, else failed).`,
        'out-of-food': `HP is at ${LEAVE_HP * 100}% or less with no food left (done).`,
        'out-of-ammo': 'With "Ranged", none of `ammo` is worn or carried (done with `banking`, else failed).',
    },
    spots: [
        'Verified: `area` {x:3462,z:3382,radius:18}, `bloom` {x:3406,z:3390} (two pear bushes among eight plants).',
    ],
    params: Params,
    guardsFor: p => (p.prayers.length ? [prayerFlickGuard(p.prayers, p)] : []),
    holdsPrayers: p => p.prayers,
    *onEnd(ctx, { prayers }) {
        const s = ctx.state();
        if (s.tick - ctx.memory.prayedAt < FLICK_SETTLE_TICKS) prayers.watch(s, ctx.params.prayers);
        else yield* prayers.off(ctx.params, s, ctx.params.prayers);
        if (ctx.params.leave && !ctx.memory.handover) yield* leaveSwamp(ctx);
    },
    // Out of food a ghast's weak hits are no emergency: the out-of-food step leaves in good time.
    keepGoingWithoutFood: () => true,
    // The hunt before it may end with a ghast still on the bot (its last arrow shot): the engage step takes that one on.
    startInCombat: (_params, s) =>
        inSwamp(s) && attackers(s).every(n => n.id === GHAST_VISIBLE_ID || n.id === GHAST_INVISIBLE_ID),
    memory: (): GhastMemory => ({
        prayedAt: -Infinity,
        fight: null,
        refilling: false,
        skip: {},
        taken: {},
        lastRefusal: null,
        noGhastSince: null,
        kills: 0,
        reveals: 0,
        casts: 0,
        picks: 0,
        herbs: 0,
        skipLoot: 0,
        pileSince: null,
        ground: newGroundWatch(),
        time: { refill: 0, reveal: 0, fight: 0, loot: 0, idle: 0, altar: 0 },
        recharging: false,
        recharges: 0,
        handover: false,
    }),
    diagnostics: ctx => {
        const { kills, reveals, casts, picks, herbs, recharges, time } = ctx.memory;
        const left = charges(ctx.state());
        return { diagnostics: { kills, reveals, casts, picks, herbs, recharges, ticks: time, chargesLeft: left } };
    },
    silent: [ENGAGE_FAILS, REFILL_FAILS, ALTAR_FAILS, SETUP_FAILS, NO_GHAST_GIVE_UP_TICKS, WALK_TO_AREA_SILENT_TICKS],
    stepTimeoutMs: 300_000,

    preflight(ctx) {
        const s = ctx.state();
        if (!held(s, SICKLE_ID)) return 'no Silver sickle(b) in the inventory';
        if (!pouch(s)) return 'no Druid pouch in the inventory';
        const level = findSkill(s, 'Prayer')?.baseLevel ?? 0;
        const { skill, weapon, ammo } = ctx.params;
        if (skill === 'Ranged' && (!weapon || !ammo)) return 'Ranged needs `weapon` (a bow) and `ammo`';
        if (weapon && heldCount(s, exactName(weapon)) === 0) return `no ${weapon} worn or in the inventory`;
        const high = ctx.params.prayers.find(n => (PRAYER_LEVELS[prayerIndex(n)!] ?? 1) > level);
        if (high) return `${high} needs Prayer ${PRAYER_LEVELS[prayerIndex(high)!]}, the bot has ${level}`;
        return prayerConflict(ctx.params.prayers) ?? refuseArea(ctx.params.area);
    },

    steps: [
        {
            name: 'wield',
            when: ctx => ctx.memory.fight === null && !!toWield(ctx, ctx.state()),
            *run(ctx) {
                const item = toWield(ctx, ctx.state())!;
                const cursor = messageCursor(ctx.state());
                const worn = yield* equip(ctx, item);
                if (worn.ok) return;
                // The server's words say why (a level or quest the item needs).
                const now = ctx.state();
                const said =
                    messageSince(now, cursor, /you (need|must)/i) ??
                    messageSince(now, cursor, /not a high enough level|can't (wield|wear|equip)/i);
                return setupMiss(ctx, `attempts to wield ${item.name}`, said ?? worn.message);
            },
        },
        {
            // Rotten food fills the pack until no plant can be picked.
            name: 'drop-rot',
            when: ctx => ctx.memory.fight === null && ctx.state().inventory.some(i => ROTTEN.test(i.name)),
            *run(ctx) {
                const dropped = yield* drop(ctx, ROTTEN);
                if (!dropped.ok) return setupMiss(ctx, 'drops of Rotten food', dropped.message);
            },
        },
        {
            name: 'style',
            when: ctx => {
                const want = styleFor(ctx.state(), ctx.params.skill);
                return !!want && ctx.state().combatStyle!.currentStyle !== want.index;
            },
            *run(ctx) {
                const want = styleFor(ctx.state(), ctx.params.skill)!;
                yield* send({ type: 'setCombatStyle', style: want.index, reason: `combat style ${want.name}` });
                const w = yield* wait('style', s => s.combatStyle?.currentStyle === want.index, 5);
                if (w.kind !== 'met') return setupMiss(ctx, 'combat style changes', `still not ${want.name}`);
            },
        },
        {
            name: 'fight',
            when: ctx => ctx.memory.fight !== null,
            *run(ctx) {
                return yield* timed(ctx, 'fight', fightStep(ctx));
            },
        },
        {
            name: 'fill',
            when: ctx => plants(ctx.state()) >= FILL_ITEMS && !!pouch(ctx.state()),
            *run(ctx) {
                const s = ctx.state();
                const count = plants(s);
                const sent = yield* interactItem(pouch(s)!, /fill/i);
                if (!sent.ok) return REFILL_FAILS.miss(ctx, sent.message);
                const w = yield* wait('fill', st => plants(st) < count, 5);
                if (w.kind !== 'met') return REFILL_FAILS.miss(ctx, 'the pouch did not fill');
            },
        },
        {
            // With a ghast to go on to, only a herb at the bot's feet: a farther one is taken between the next
            // fight's swings.
            name: 'loot',
            when: ctx => !!lootToTake(ctx, ctx.state(), herbReach(ctx), true),
            *run(ctx) {
                const s = looked(ctx, ctx.state());
                const item = lootToTake(ctx, s, herbReach(ctx), true);
                if (item) yield* timed(ctx, 'loot', takeLoot(ctx, item));
            },
        },
        {
            // The low-HP guard does not end the run for want of food (keepGoingWithoutFood): this does, before HP is
            // low enough to matter, so the bot leaves or the plan banks.
            name: 'out-of-food',
            when: ctx => {
                const s = ctx.state();
                const p = s.player;
                return !!p && p.hp <= p.maxHp * LEAVE_HP && !findFood(s);
            },
            run(ctx) {
                ctx.memory.handover = ctx.params.banking;
                return { done: `hp ${ctx.state().player!.hp} with no food`, code: 'out-of-food' };
            },
        },
        {
            name: 'wait-arrows',
            when: ctx =>
                outOfAmmo(ctx) &&
                pileHeldBack(ctx, ctx.state()) &&
                ctx.state().tick - (ctx.memory.pileSince ?? ctx.state().tick) < PILE_WAIT_TICKS,
            *run(ctx) {
                ctx.memory.pileSince ??= ctx.state().tick;
                yield* timed(
                    ctx,
                    'loot',
                    wait(
                        "its arrows on the ground, held back while they may be mixed with another player's",
                        s => !!lootToTake(ctx, looked(ctx, s), herbReach(ctx), true) || !pileHeldBack(ctx, s),
                        5,
                    ),
                );
            },
        },
        {
            name: 'out-of-ammo',
            when: ctx => outOfAmmo(ctx),
            run(ctx) {
                const reason = `no ${ctx.params.ammo} left`;
                if (!ctx.params.banking) return { fail: reason, code: 'out-of-ammo' };
                ctx.memory.handover = true;
                return { done: reason, code: 'out-of-ammo' };
            },
        },
        {
            name: 'herbs-full',
            when: ctx => ctx.params.banking && herbsFillPack(ctx.state()),
            run(ctx) {
                ctx.memory.handover = true;
                return { done: 'the Herbs fill the pack', code: 'herbs-full' };
            },
        },
        {
            name: 'walk-in',
            when: ctx => !!ctx.state().player && !inSwamp(ctx.state()) && !inGrotto(ctx.state()),
            *run(ctx) {
                const walked = yield* walkTo(ctx, ctx.params.area.x, ctx.params.area.z, 5, { met: MET });
                if (!walked.ok && walked.reason !== 'timeout')
                    return setupMiss(ctx, 'walks into the swamp', walked.message);
            },
        },
        {
            name: 'altar',
            when: ctx => {
                const s = ctx.state();
                // A run started in the grotto or on the island has no other way off it.
                if (ctx.memory.recharging || inGrotto(s) || onIsland(s)) return true;
                const due = charges(s) < ctx.params.refillAt && plants(s) < FILL_ITEMS;
                return ctx.params.altar && due && prayerPoints(s) < Math.min(RECHARGE_BELOW, basePrayer(s));
            },
            *run(ctx) {
                return yield* timed(ctx, 'altar', altarStep(ctx));
            },
        },
        {
            name: 'refill',
            when: ctx => ctx.memory.refilling || charges(ctx.state()) < ctx.params.refillAt,
            *run(ctx) {
                return yield* timed(ctx, 'refill', refillStep(ctx));
            },
        },
        returnToAreaStep<GhastParams>(params => params.area),
        {
            name: 'engage',
            when: ctx => ghasts(ctx, GHAST_VISIBLE_ID).length > 0,
            *run(ctx) {
                return yield* timed(ctx, 'reveal', engageStep(ctx, ghasts(ctx, GHAST_VISIBLE_ID)[0]!));
            },
        },
        {
            name: 'reveal',
            when: ctx => ghasts(ctx, GHAST_INVISIBLE_ID).length > 0,
            *run(ctx) {
                return yield* timed(ctx, 'reveal', revealStep(ctx, ghasts(ctx, GHAST_INVISIBLE_ID)[0]!));
            },
        },
        {
            name: 'wait-ghast',
            when: () => true,
            *run(ctx) {
                const since = (ctx.memory.noGhastSince ??= ctx.state().tick);
                if (ctx.state().tick - since > NO_GHAST_GIVE_UP_TICKS) {
                    const why = ctx.memory.lastRefusal;
                    return {
                        fail: `no ghast in the area for ${NO_GHAST_GIVE_UP_TICKS} ticks${why ? ` (last refusal: ${why})` : ''}`,
                        code: 'no-ghast',
                    };
                }
                const centre = ctx.params.area;
                return yield* timed(
                    ctx,
                    'idle',
                    (function* (): Op<Outcome> {
                        if (distance(centre, { x: ctx.state().player!.worldX, z: ctx.state().player!.worldZ }) > 4)
                            yield* walkTo(ctx, centre.x, centre.z, 3);
                        // Only one a step would take: a dead or skipped one would end the wait with no tick passed.
                        yield* wait(
                            'a ghast',
                            s => [GHAST_VISIBLE_ID, GHAST_INVISIBLE_ID].some(id => ghasts(ctx, id, s).length > 0),
                            5,
                        );
                        return undefined;
                    })(),
                );
            },
        },
    ],
});
