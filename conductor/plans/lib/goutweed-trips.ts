// The trips of the goutweed herb loop: when each is due, what it needs with it, and where a restart goes on with it.
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { TELEPORTS } from '@conductor/actions/teleport';
import { FISH, packFish, packHp } from '@conductor/lib/food';
import { usable } from '@conductor/lib/intents';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import type { PlanView } from '@conductor/lib/plan';
import type { EndedRun } from '@conductor/lib/task';
import { xpForLevel } from '@conductor/lib/xp';
import { ARMOUR, banked, GOUTWEED_EATEN as EATEN, owned, xpOf } from '@conductor/plans/lib/ironman';
import * as shelves from '@conductor/plans/lib/shelves';
import { inRoom } from '@conductor/tasks/goutweed';
import { px, pz } from '@conductor/plans/lib/view';
import { SNAPE_SPAWNS, WINE_SPAWN, home, inDungeon, inGuild } from '@conductor/plans/lib/goutweed-places';
import { MIN_COINS, newtsFrom } from '@conductor/plans/lib/goutweed-shops';
import {
    BERRY_LAST,
    BERRY_TRIP,
    CHOCOLATE_BAR,
    POOR,
    POOR_BLADES,
    POOR_LATE,
    RAW_SCALE,
    SECONDARY,
    SUPER_DEFENCE_XP,
    WINE,
    atLeast,
    batchGroup,
    brewable,
    deficit,
    finishing,
    lateLeg,
    newtsLack,
    noBerries,
    noGrass,
    poorTrips,
    unlocked,
    vialsDue,
    vialsFrom,
    vialsLack,
} from '@conductor/plans/lib/goutweed-brewing';

export const PRAYER = 'Protect from Magic' as const;
const GUILD_CRAFTING = 40;
export const APRON = 'Brown apron';

/** Thessalia has one apron, at 2 coins. */
export const APRON_PRICE = 5;

/** Runes owned under which the teleport from Sanfew is not cast: the walk is slow, but the trips need the rest. */
export const SPARE_LAW = 40;
export const SPARE_WATER = 3;

/** XP a tick of goutweed pays with the potions that take no Snape grass (docs/route-joint.md's herb mix at 32.6 ticks a herb). */
const GOUTWEED_RATE = 19.6;

/** Ticks a potion takes besides its herb and secondary: 4 to brew, 7 for the Vial. */
const POTION_TICKS = 11;

/** Blades lacking that pay for the apron (up to 280 ticks on foot). */
const APRON_PAYS = 6;

/** HP of fish a scale trip takes: it cost about 27 HP with Protect from Magic, and each fish more is a scale less. */
export const SCALE_HP = 56;

/** No trip starts under this fraction of HP, and HP is topped up to EAT_TO at the bank first. */
export const TRIP_HP = 0.8;
export const EAT_TO = 0.85;

/** Under this the dragon room is left (the shared low-HP guard eats from half HP while food lasts). */
const LEAVE_HP = 0.5;
export const SCALE_TRIP = 22;
const GRASS_TRIP = 27;

/** Dwarf weed lacking wine that pays for the camp north of Falador (about 75 ticks out, 50 a wine). */
const WINE_TRIP = 15;

/** Items a leg holds on purpose; anything else at the bank goes in. */
const KEPT = new Set(
    [...FISH, 'Law rune', 'Water rune', 'Fire rune', 'Air rune', 'Coins', 'Dusty key', 'Pestle and mortar'].map(n =>
        n.toLowerCase(),
    ),
);
export const cargo = (v: PlanView) => v.state.inventory.filter(i => !KEPT.has(i.name.toLowerCase())).length;

/** At home with nothing to brew, swap or fill, and nothing but supplies held: where the next leg is chosen. */
export const atRest = (v: PlanView) => home(v) && v.inv('Goutweed') === 0 && v.inv('Vial') === 0 && !brewable(v);
export const choosing = (v: PlanView) => atRest(v) && v.bank('Coins') !== undefined && cargo(v) === 0;
export const chocolateHeld = (v: PlanView) => v.inv(CHOCOLATE_BAR) + v.inv(SECONDARY.chocolate);

/** The Jatix visit: Eyes of newt, and empty Vials only where no nearer source has them. */
export const jatixDue = (v: PlanView) =>
    (newtsLack(v) && newtsFrom(v) === shelves.JATIX) || (vialsLack(v) && vialsFrom(v) === 'jatix');
export const bettyNewts = (v: PlanView) => newtsLack(v) && newtsFrom(v) === shelves.BETTY;

/**
 * No source is left for the Vials the next batch lacks: the run ends, for the route to wait logged out (lib/restock.ts). A trip
 * to Razmire that the runes do not pay for is none.
 */
export const shelfShort = (v: PlanView) =>
    choosing(v) && owned(v, 'Coins') >= MIN_COINS && vialsLack(v) && vialsFrom(v) === undefined;
export const scaleDue = (v: PlanView) => deficit(v, 'scale') >= atLeast(v, SCALE_TRIP);
export const grassDue = (v: PlanView) => !noGrass(v) && deficit(v, 'snape') >= atLeast(v, GRASS_TRIP);

/**
 * The pack holds a scale trip's kit, nothing else and no scales: the walk in (and the room) is one pickup run. A pack
 * with other things in it (a Slayer restock's) goes to the bank first.
 */
export const kitted = (v: PlanView) =>
    cargo(v) === 0 &&
    v.inv('Dusty key') > 0 &&
    v.inv('Law rune') > 0 &&
    v.inv('Water rune') > 0 &&
    v.state.prayers.prayerPoints > 0 &&
    packHp(v, EATEN) >= SCALE_HP &&
    hpFrac(v) >= TRIP_HP &&
    v.inv(RAW_SCALE) === 0;
export const unsafe = (v: PlanView) => hpFrac(v) < LEAVE_HP || (food(v) === 0 && hpFrac(v) < TRIP_HP);
export const scaleDone = (v: PlanView) => v.inv(RAW_SCALE) >= SCALE_TRIP || v.full || unsafe(v);

/**
 * A trip this plan goes on with where it stands, so that a restart runs no prep: stealing in the storeroom, or among the
 * Blue dragons for scales with the runes home. The Generals' room is not one: a restart there casts home.
 */
export const midTrip = (v: PlanView) =>
    v.questDone('eadgar') &&
    (inRoom(v.floor, px(v), pz(v)) ||
        (inDungeon(v) &&
            v.inv('Law rune') > 0 &&
            v.inv('Water rune') > 0 &&
            (kitted(v) || (v.inv('Dusty key') > 0 && v.inv(RAW_SCALE) > 0))));

/**
 * The ticks one more blade is worth: what goutweed takes for its potion's XP, less the brewing. By the cheapest potion the
 * trip is for, as those are brewed last.
 */
const bladeTicks = (v: PlanView): number => {
    const snape = unlocked(v, 'snape');
    const lacking = snape.filter(p => owned(v, p.leaf) > 0);
    const xp = Math.min(...(lacking.length ? lacking : snape).map(p => p.xp));
    return Number.isFinite(xp) ? Math.floor(xp / GOUTWEED_RATE - POTION_TICKS) : 100;
};

/** What a trip still takes: a full pack, or once finishing (and in the Guild) what is lacking. */
export const grassRoom = (v: PlanView, all: boolean) =>
    Math.max(1, all ? v.free : Math.min(v.free, deficit(v, 'snape') + (v.questDone('elena') ? 0 : 1)));
export const pickGrass = (v: PlanView, area: typeof SNAPE_SPAWNS, room: number) => ({
    area,
    items: [{ item: SECONDARY.snape, tiles: ITEM_SPAWNS['Snape grass'], count: v.inv(SECONDARY.snape) + room }],
    ignoreAttackers: true,
    maxGapTicks: bladeTicks(v),
});

/** The trip ended for want of blades, or failed, with too few held to have paid. */
const poorTrip = (r: EndedRun, v: PlanView) =>
    (r.status !== 'done' || r.code === 'slow') &&
    v.inv(SECONDARY.snape) + (r.inventoryDelta[SECONDARY.snape] ?? 0) < POOR_BLADES;
export const countPoor = (r: EndedRun, v: PlanView): string[] =>
    poorTrip(r, v) ? [lateLeg(v) ? POOR_LATE : POOR] : [];

/** The Guild's door lets the bot in once the apron is worn. The bot has failed to get in, or to get the apron, no time yet. */
export const NO_GUILD = 'no-guild';
export const guildOpen = (v: PlanView) => v.level('Crafting') >= GUILD_CRAFTING && v.count(NO_GUILD) === 0;
export const apronOn = (v: PlanView) => v.worn(APRON) > 0;

/** The apron goes along on a grass trip: only once one came back poor, as it takes the slot of a blade. */
export const apronTrip = (v: PlanView) => guildOpen(v) && poorTrips(v) > 0;

/** Poor outside, none owned: Thessalia's, with coins the legs to come do not need. */
export const apronDue = (v: PlanView) =>
    choosing(v) &&
    grassDue(v) &&
    apronTrip(v) &&
    !apronOn(v) &&
    owned(v, APRON) === 0 &&
    deficit(v, 'snape') >= APRON_PAYS &&
    owned(v, 'Coins') - APRON_PRICE >= v.purse.keep;

/** Runes for the cast out and the one home, past what the storeroom trips take. */
export const canCastVarrock = (v: PlanView) =>
    v.level('Magic') >= TELEPORTS.varrock.level &&
    owned(v, 'Law rune') >= SPARE_LAW &&
    owned(v, 'Fire rune') > 2 &&
    owned(v, 'Water rune') > SPARE_WATER;

/** The spawns outside came back short with the apron along: on to the one inside. */
export const guildNext = (v: PlanView) =>
    home(v) &&
    v.lastDone('grass') &&
    v.last?.code === 'slow' &&
    guildOpen(v) &&
    !v.full &&
    deficit(v, 'snape') > 0 &&
    (apronOn(v) || v.inv(APRON) > 0);

/** In the Guild with a trip on, a restart that holds grass there included. */
export const onGuild = (v: PlanView) =>
    home(v) &&
    !v.full &&
    apronOn(v) &&
    (v.lastDone('guild-wear') ||
        guildNext(v) ||
        (v.last === null && inGuild(v) && v.inv(SECONDARY.snape) > 0 && !noGrass(v)));

/** At the spawns with a trip on: sent there by its kit, a failed pickup to retry, or a restart that already holds grass. */
export const onGrass = (v: PlanView) =>
    home(v) &&
    !v.full &&
    !noGrass(v) &&
    (v.lastDone('grass-kit') ||
        (!v.lastDone('grass', 'guild-wear') &&
            !v.lastFailed('guild-wear') &&
            v.within({ ...SNAPE_SPAWNS, radius: 8 }) &&
            v.inv('Snape grass') > 0));

/** Picking is worth a trip: `deficit` is 0 or less until the level unlocks Super defence. */
export const berriesDue = (v: PlanView) =>
    !noBerries(v) && deficit(v, 'berries') >= (finishing(v) ? BERRY_LAST : BERRY_TRIP);

/** White berries to hold before walking out: what the cadantine lacks, a full pack when a restart has not seen the bank. */
export const berriesToHold = (v: PlanView) => {
    const held = v.inv(SECONDARY.berries);
    if (v.bank('Coins') === undefined) return Math.max(1, held + v.free);
    // Every other banked potion is brewed before the last trip: these are the potions 99 still takes.
    const xp = xpOf(v, 'Herblore');
    const last = finishing(v) ? Math.ceil((xpForLevel(99) - xp) / SUPER_DEFENCE_XP) - owned(v, SECONDARY.berries) : 28;
    return Math.max(1, held + Math.min(v.free, deficit(v, 'berries'), last));
};

/** Worn that a player's kill would take. */
export const overdressed = (v: PlanView) => v.state.equipment.some(i => i.name !== STAFF);
export const hpFrac = (v: PlanView) => (v.hp.max > 0 ? v.hp.current / v.hp.max : 0);
export const food = (v: PlanView) => packFish(v, EATEN);
export const prayerOn = (v: PlanView) => prayerActive(v.state, prayerIndex(PRAYER)!);

/** At the bank, no safer trip due: the berries are next. */
export const berryTripNext = (v: PlanView) =>
    choosing(v) && !scaleDue(v) && !grassDue(v) && !wineDue(v) && berriesDue(v);

/** The next trip is one with Protect from Magic, and the points are short of it: the altar first. */
export const prayerDue = (v: PlanView) => {
    const { prayerPoints, prayerLevel } = v.state.prayers;
    if (choosing(v) && scaleDue(v)) return prayerPoints === 0;
    return berryTripNext(v) && prayerPoints < Math.min(BERRY_POINTS, prayerLevel);
};

/** The best piece for each slot of the armour with none on, `count` of which says where it is. */
export const missing = (v: PlanView, count: (item: string) => number) =>
    ARMOUR.filter(piece => v.worn(piece) === 0).flatMap(piece => usable(piece, v).find(n => count(n) > 0) ?? []);

/** Stripped for the berries, or by a death: only then, so that better gear is left on. */
export const armourOff = (v: PlanView) =>
    (!overdressed(v) || apronOn(v)) && missing(v, piece => banked(v, piece)).length > 0;

/** Trips on which other players got the wine: after OUTRACED_TRIPS the Law runes are kept, and the wine is left for a later run. */
export const OUTRACED = 'outraced';
const OUTRACED_TRIPS = 2;
export const wineDue = (v: PlanView) =>
    v.count(OUTRACED) < OUTRACED_TRIPS &&
    v.level('Magic') >= 33 &&
    owned(v, 'Law rune') >= 2 &&
    owned(v, 'Water rune') >= 1 &&
    deficit(v, 'wine') >= atLeast(v, WINE_TRIP);

/** At the bank with nothing it could brew as it is: running short of runes or Coins stops the run here. */
export const stuckWithout = (v: PlanView) => choosing(v) && (!batchGroup(v) || vialsDue(v));

/** The Law runes are cast and the trips need more: a route goes on to what does not, and comes back with a Guild visit. */
export const noLaws = (v: PlanView) => stuckWithout(v) && owned(v, 'Law rune') < 3;

/** At the temple with a trip on: sent there by its kit, a failed pickup to retry, or a restart that already holds wine. */
export const onWine = (v: PlanView) =>
    home(v) &&
    v.count(OUTRACED) < OUTRACED_TRIPS &&
    !v.full &&
    v.inv('Law rune') >= 2 &&
    v.inv('Water rune') >= 1 &&
    (v.lastDone('wine-kit') ||
        v.lastFailed('wine') ||
        (!v.lastDone('wine') && v.within({ ...WINE_SPAWN, radius: 8 }) && v.inv(WINE) > 0));

/** HP of fish the berry trip takes: for the dragon and a player met on the way. */
export const BERRY_HP = 100;

/** Prayer points a berry trip starts with, or all the level gives: the prayer is not flicked there, and 20 berries drained 73. */
const BERRY_POINTS = 75;
export const STAFF = 'Staff of air';

/** `items` selector: everything worn but the staff. */
export const NOT_STAFF = `^(?!${STAFF}$)`;
