// Herblore to 99 on goutweed herbs, for an Iron Man: steal goutweed, swap it at Sanfew for herbs, clean them on the way to
// the Falador West bank, and brew each into the best potion the level allows. The secondaries are gathered or bought: Snape
// grass (Prayer 38, Fishing 50) at the two spawns west of the Crafting Guild or the one inside, Blue dragon scales (Weapon poison 60, Antifire
// 69) in Taverley Dungeon, ground on the walks, and from default shop stock Vials of water (Aemad, East Ardougne),
// Chocolate (Energy potion, harralander: the Tree Gnome Stronghold grocers) and Eye of newt (Jatix). Wine of zamorak
// (Ranging potion, dwarf weed) is taken with Telekinetic Grab at the Chaos Temple north of Falador. Without Plague City
// the Vials are empty ones from Jatix filled at the Taverley fountain and Chocolate dust is only used when banked. White
// berries (Super defence, cadantine) are picked at the two spawns in Wilderness level 37, in one trip near the end.
// Limpwurt roots (tarromin) and Unicorn horn dust (marrentill) are only used when banked: Slayer drops them. The Tarromin
// left makes Serum 207 with banked Ashes (fires of plans/fm-wc-99.ts, Slayer's demons) once the diary is read
// (plans/serum-diary.ts); after the first serum the Diary goes to the Varrock Apothecary for 8,375 XP.
// When others have emptied a shelf the next source is asked, each once a run (`vialsFrom`, `newtsFrom`; the shops in
// lib/shelves.ts); the plan ends `shelf-short` only with every one bare. The Vials of brewed potions go round again.
// The next leg is chosen from what the bank, the pack and the position
// show, so a restart carries on. Water runes are topped up at Betty's in Port Sarim; Law and Fire runes are not bought, so
// short of them the plan ends at the bank and says so. Marrentill and tarromin past those stay banked.
//
// Needs: Eadgar's Ruse done, Magic 61, Hitpoints 85, Defence 85, Prayer 37 (Protect from Magic stands in
// for the anti-dragon shield, flicked so it costs none), and banked: a worn or banked Staff of air, a Dusty key, Law,
// Water, Fire and Coins (about 5,000 for the Vials of the whole way), and fish healing 10 or more (lib/food.ts), strongest taken first.
//
// Trip sizes (ticks of the 200 ms local stack; conductor/docs/route-joint.md, Live results).
// Measured 2026-12-23: a Vial of water from Aemad 2.2 ticks, a chocolate walk about 260 for up to 23, a wine about 53
// after a 75-tick walk out, Falador Teleport back from Sanfew about 20 ticks to the bank against 73 walking.
// Measured: goutweed 40.7 ticks a herb; a Snape grass trip 644-653 ticks for 28 grass (125 out, 113 back, 31 a respawn
// wave of 2); a scale trip 480-482 ticks for 22 scales with the shield (289 in, 152 gathering) and, without it, 20 scales
// in 152 with HP 99 -> 73; brewing 4 ticks a potion; a filled empty Vial about 14.
// Modelled: the trip triggers. A grass trip costs about 238 ticks of walking plus 15.5 a grass, a scale trip about 330
// plus 7 a scale, and a herb brewed instead of a new one stolen is worth 80-150 ticks, so both pay from a handful;
// waiting for GRASS_TRIP (27) and SCALE_TRIP (22) leaves herbs banked but spends the walk once. Near level 99, when the
// banked herbs could reach it, any shortfall sends the trip. Law runes: 4 a storeroom trip (Trollheim 2, two Falador
// Teleports), 1 a scale trip, 3 an Ardougne trip, 1 a wine and 1 home from the temple.
// Measured 2026-12-23 (conductor4w1's save): the berry trip walks, no runes carried. Falador West to the spawns about 320
// ticks (the walk rounds a wall, up to z 3865, Wilderness level 44), 20 berries in 127, out to Edgeville 225, then about 100
// back to the bank; no damage taken (the Red dragon never came). It carries food alone and wears the Staff of air alone (a
// death leaves the three most valuable things, so the staff too): whatever else is worn is banked first, and the armour is
// put back on for the next trolls. In recordings at Defence 99 (2026-12-22) a crossing past them cost 1.1 HP in armour (84
// crossings, largest hit 12) and 4 without (7 crossings, largest 10); a Troll General, who hits up to 38, hit in none.
// A cadantine brewed instead of herbs stolen is worth about 170 ticks, so a trip pays from about 5. The run ends on the Wilderness's south edge, where `berries-out` takes it on to Edgeville.
//
// Snape grass among players (2026-12-23, instance 8): every blade has one taker, and beside two pickers the bot got 4 in
// 2,134 ticks. So a trip leaves once a blade takes longer than it saves (`bladeTicks`), a trip after a poor one goes on to
// the blade inside the Crafting Guild (28 in 1,077 ticks alone, the walk included), and after POOR_TRIPS poor ones the
// leaves that lack grass stay banked and count for nothing: the goutweed goes on until the others reach 99.
//
// Stop it with a plan stop (--until, operator stop): a scales run stopped in the dragon room teleports out first. A
// killed process (SIGINT, SIGTERM, SIGHUP) runs no cleanup: after a kill, restart the plan at once.
import { exact, usable } from '@conductor/lib/intents';
import { prayerActive, prayerIndex } from '@conductor/actions/prayer';
import { definePlan, phase, type Phase, type PlanView } from '@conductor/lib/plan';
import { FISH, fishForHp, packFish, packHp, takeFish } from '@conductor/lib/food';
import { ARMOUR, GOUTWEED_EATEN as EATEN, GOUTWEED_FOOD_NEED, GOUTWEED_MIN_HEAL } from '@conductor/plans/lib/ironman';
import { place } from '@conductor/lib/places';
import { POTIONS_PER_BLOCK, STRENGTH_KWUARM } from '@conductor/lib/slayer/potions';
import { lacksIn } from '@conductor/lib/restock';
import { xpForLevel } from '@conductor/lib/xp';
import { exactName, findSkill } from '@conductor/lib/util';
import { nearNpc, px, pz } from '@conductor/plans/lib/view';
import * as shelves from '@conductor/plans/lib/shelves';
import { bareLines, filledUp, isBare, missedLines, nextShelf } from '@conductor/plans/lib/shelves';
import goutweedPlan, { north } from '@conductor/plans/goutweed';
import bank from '@conductor/tasks/bank';
import boneRoute from '@conductor/tasks/bone-route';
import { isInWilderness } from '@conductor/lib/wilderness';
import { DIARY, diaryRead } from '@conductor/plans/serum-diary';
import eat from '@conductor/tasks/eat';
import fill from '@conductor/tasks/fill';
import { inRoom } from '@conductor/tasks/goutweed';
import herblore, { cleaning, emptying, grinding, HERBS, potionName } from '@conductor/tasks/herblore';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import pickup from '@conductor/tasks/pickup';
import { canTeleport } from '@conductor/plans/lib/out-of-dungeon';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import type { EndedRun } from '@conductor/lib/task';
import prayer from '@conductor/tasks/prayer';
import shop from '@conductor/tasks/shop';
import talk from '@conductor/tasks/talk';
import { TELEPORTS } from '@conductor/actions/teleport';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';
import wait from '@conductor/tasks/wait';

const PRAYER = 'Protect from Magic' as const;
const BANK = { x: 2945, z: 3368, radius: 6 };
const SNAPE_SPAWNS = { x: 2907, z: 3296, radius: 3 };
/** The third spawn, inside the Crafting Guild: its door asks for Crafting 40 and a Brown apron worn, going in only. */
const GUILD_SPAWN = { x: 2917, z: 3274, radius: 3 };
const GUILD = { x1: 2909, z1: 3270, x2: 2932, z2: 3293 };
const GUILD_CRAFTING = 40;
const APRON = 'Brown apron';
const THESSALIA = { x: 3204, z: 3417 };
/** Thessalia has one apron, at 2 coins. */
const APRON_PRICE = 5;
const DRAGONS = { x: 2906, z: 9803, radius: 9 };
const FOUNTAIN = { x: 2891, z: 3438, radius: 3 };
/** The one 13 tiles from the bank. */
const FALADOR_FOUNTAIN = { x: 2949, z: 3381, radius: 3 };
/** Sanfew's floor of the Taverley herblore house and the ground under it. */
const SANFEW = { x: 2898, z: 3427, radius: 6 };
/** Runes owned under which the teleport from Sanfew is not cast: the walk is slow, but the trips need the rest. */
const SPARE_LAW = 40;
const SPARE_WATER = 3;
/** Water runes owned under which Betty (Port Sarim, stock 1,000) is visited, and how many a visit buys (4-6 coins each). */
const WATER_LOW = 10;
const WATER_BUY = 70;
const WATER_PRICE = shelves.BETTY.sells['Water rune']!;
const RUNE_COINS = 1000;

const SCALE_TRIP = 22;
const GRASS_TRIP = 27;
/** XP a tick of goutweed pays with the potions that take no Snape grass (docs/route-joint.md's herb mix at 32.6 ticks a herb). */
const GOUTWEED_RATE = 19.6;
/** Ticks a potion takes besides its herb and secondary: 4 to brew, 7 for the Vial. */
const POTION_TICKS = 11;
/** Blades of a trip that pay for its walks (238 ticks) and the wait it ends on: with fewer it was a poor one. */
const POOR_BLADES = 5;
/** Poor trips after which the run does without grass; the leg after Slayer then looks once more. */
const POOR_TRIPS = 2;
/** Blades lacking that pay for the apron (up to 280 ticks on foot). */
const APRON_PAYS = 6;
/** Potions a bank trip brews, one slot each for the herb, the Vial of water and the secondary. */
const BATCH = 9;
/** HP of fish a scale trip takes: it cost about 27 HP with Protect from Magic, and each fish more is a scale less. */
const SCALE_HP = 56;
/** No trip starts under this fraction of HP, and HP is topped up to EAT_TO at the bank first. */
const TRIP_HP = 0.8;
const EAT_TO = 0.85;
/** Under this the dragon room is left (the shared low-HP guard eats from half HP while food lasts). */
const LEAVE_HP = 0.5;
// Vials of water are sold filled by Aemad in East Ardougne (stock 500, one back every 30 ticks, 2 coins rising as the
// stock runs down), far quicker than an empty one from Jatix filled at the fountain. Chocolate (Energy potion,
// harralander) is up to 23 a visit from the two Tree Gnome Stronghold grocers (times: the header).
const ARDOUGNE_BANK = { x: 2655, z: 3283, radius: 3 };
const HUDO = { x: 2446, z: 3509, level: 1 };
const FUNCH = { x: 2491, z: 3488, level: 1 };
/**
 * Herblore XP a Vial of water is brewed into, on average over the herb table: how many the rest of the way takes. c6fresh1
 * took 337 for 642,646 XP. A visit for chocolate buys what is short.
 */
const XP_PER_VIAL = 1900;
const VIAL_STOCK = 500;
const ARDOUGNE_COINS = 5000;
/** Coins under which no Vials are bought (Aemad's price stops at 15, a Jatix visit costs more). */
const MIN_COINS = 15;
/** Harralander lacking chocolate that pays for the gnome walk, and the fewer that do once finishing. */
const CHOCOLATE_TRIP = 20;
const CHOCOLATE_LAST = 4;
// Wine of zamorak (Ranging potion, dwarf weed) lies on one tile of the Chaos Temple north of Falador, back 50 ticks after
// it is taken; Telekinetic Grab takes it without the burn, the drained stats and the monks a hand gets.
const WINE_SPAWN = { x: 2930, z: 3515 };
const WINE = 'Wine of zamorak';
/** Dwarf weed lacking wine that pays for the camp north of Falador (about 75 ticks out, 50 a wine). */
const WINE_TRIP = 15;
/** Vials and newts bought a visit, with Coins and (when bought) a Pestle and mortar beside them. */
const BUY_SLOTS = 26;
/** Eyes of newt kept banked: a visit tops up to this beside its Vials. */
const NEWT_STOCK = 13;
const NEWT_PRICE = shelves.JATIX.sells['Eye of newt']!;
/** Banked Vials of water from which a visit is for Eyes of newt alone, which needs no fountain. */
const VIALS_ENOUGH = 2 * BATCH;
const COINS = 500;
// White berries lie beside a Red dragon's ground in Wilderness level 37 (bone-route's spots).
const BERRY_ROUTE = [
    { x: 3214, z: 3809, item: 'White berries' as const },
    { x: 3218, z: 3814, item: 'White berries' as const },
];
/** Where the berry run walks out to, and on to: Edgeville bank, from which the walk home does not cross the Wilderness. */
const BERRY_EXIT = { x: 3094, z: 3494, radius: 3 };
/** Cadantine lacking berries that pays for the trip before the end, and the fewer that do once finishing. */
const BERRY_TRIP = 22;
const BERRY_LAST = 6;
/** HP of fish the berry trip takes: for the dragon and a player met on the way. */
const BERRY_HP = 100;
/** Berry trips that brought nothing (a player, no prayer points) after which the run does without. */
const NO_BERRIES = 2;
/** Prayer points a berry trip starts with, or all the level gives: the prayer is not flicked there, and 20 berries drained 73. */
const BERRY_POINTS = 75;
const STAFF = 'Staff of air';
/** `items` selector: everything worn but the staff. */
const NOT_STAFF = `^(?!${STAFF}$)`;

/** A potion: the herb (as `herblore` pairs name it), its banked leaf, secondary, level and XP (brew_potion.struct x25). */
interface Potion {
    herb: string;
    leaf: string;
    secondary: 'newt' | 'snape' | 'scale' | 'chocolate' | 'berries' | 'roots' | 'ashes' | 'horn' | 'wine';
    level: number;
    xp: number;
}
const SUPER_DEFENCE_XP = 3750;
/** Each secondary's potions, best first. */
const POTIONS: readonly Potion[] = [
    { herb: 'avantoe', leaf: 'Avantoe', secondary: 'snape', level: 50, xp: 2812 },
    { herb: 'ranarr', leaf: 'Ranarr weed', secondary: 'snape', level: 38, xp: 2187 },
    { herb: 'lantadyme', leaf: 'Lantadyme', secondary: 'scale', level: 69, xp: 3937 },
    { herb: 'kwuarm', leaf: 'Kwuarm', secondary: 'scale', level: 60, xp: 3437 },
    { herb: 'irit', leaf: 'Irit leaf', secondary: 'newt', level: 45, xp: 2500 },
    { herb: 'guam', leaf: 'Guam leaf', secondary: 'newt', level: 3, xp: 625 },
    { herb: 'harralander', leaf: 'Harralander', secondary: 'chocolate', level: 26, xp: 1687 },
    { herb: 'cadantine', leaf: 'Cadantine', secondary: 'berries', level: 66, xp: SUPER_DEFENCE_XP },
    { herb: 'tarromin', leaf: 'Tarromin', secondary: 'roots', level: 12, xp: 1250 },
    { herb: 'tarromin', leaf: 'Tarromin', secondary: 'ashes', level: 15, xp: 1250 },
    { herb: 'marrentill', leaf: 'Marrentill', secondary: 'horn', level: 5, xp: 937 },
    { herb: 'dwarf weed', leaf: 'Dwarf weed', secondary: 'wine', level: 72, xp: 4062 },
];
/** The cleaned herbs it banks until they are brewed. */
export const LEAVES = [...new Set(POTIONS.map(p => p.leaf))];
type Secondary = Potion['secondary'];
/** Other plans' leavings only: a leaf counts no further than the ones banked. */
const NOT_FETCHED: readonly Secondary[] = ['roots', 'ashes', 'horn'];
const SECONDARY: Record<Secondary, string> = {
    snape: 'Snape grass',
    scale: 'Dragon scale dust',
    newt: 'Eye of newt',
    chocolate: 'Chocolate dust',
    berries: 'White berries',
    roots: 'Limpwurt root',
    ashes: 'Ashes',
    horn: 'Unicorn horn dust',
    wine: WINE,
};
const GROUPS: readonly Secondary[] = [
    'snape',
    'scale',
    'newt',
    'chocolate',
    'berries',
    'roots',
    'ashes',
    'horn',
    'wine',
];
const RAW_SCALE = 'Blue dragon scale';
const CHOCOLATE_BAR = exact('Chocolate bar', 'a secondary, ground to dust');
/** What a secondary is banked or held as before it is ground. */
const UNGROUND: Partial<Record<Secondary, string>> = { scale: RAW_SCALE, chocolate: CHOCOLATE_BAR };
const UNF = 'Unfinished potion';
const unfId = (p: Potion) => HERBS.find(h => h.key === p.herb)!.unf;

const herbLevel = (v: PlanView) => v.level('Herblore');
/**
 * The game lets the bot make it: the level, and for a serum the diary. A serum cannot be poured out: with the shops bare
 * none is made of the last Vials.
 */
const able = (v: PlanView, p: Potion) =>
    herbLevel(v) >= p.level && (p.secondary !== 'ashes' || (diaryRead(v) && !(vialsLast(v) && shopsBare(v))));
const unlocked = (v: PlanView, s: Secondary) => POTIONS.filter(p => p.secondary === s && able(v, p));
const banked = (v: PlanView, item: string) => v.bank(item) ?? 0;
const have = (v: PlanView, item: string) => banked(v, item) + v.inv(item);
/**
 * Banked Kwuarm left for the Super strength of a Slayer block to come (lib/slayer/potions.ts); near 99 every herb is brewed.
 * It still counts towards 99 (`xpInHand`): there or after the block it is brewed for about the same XP.
 */
const forSlayer = (v: PlanView, s: Secondary): number =>
    s === 'scale' && herbLevel(v) >= 60 && v.level('Slayer') < 99 && !finishing(v)
        ? Math.min(STRENGTH_KWUARM, banked(v, 'Kwuarm'))
        : 0;
/** Banked leaves of the group that the level makes a potion of. */
const leaves = (v: PlanView, s: Secondary) =>
    unlocked(v, s).reduce((n, p) => n + banked(v, p.leaf), 0) - forSlayer(v, s);
/** Banked unfinished potions, which only another run leaves: a batch takes its group's by obj id until one finds none. */
const bankedUnf = (v: PlanView, s: Secondary) =>
    unlocked(v, s).length > 0 && v.count(`unf-none-${s}`) === 0 ? banked(v, UNF) : 0;
/** Potions a batch of the group can make, given Vials for the leaves. */
const mixable = (v: PlanView, s: Secondary) =>
    Math.min(leaves(v, s) + bankedUnf(v, s), Math.max(0, banked(v, SECONDARY[s]) - grassKept(v, s)));
/** Those it can make now: an unfinished potion has its Vial. */
const potions = (v: PlanView, s: Secondary, noVial = dry(v)) =>
    noVial ? Math.min(bankedUnf(v, s), mixable(v, s)) : mixable(v, s);
/** The Snape grass Plague City's kit takes (plans/plague-kit.ts), kept while that costs no trip: once finishing, a grass trip picks it on top. */
const grassKept = (v: PlanView, s: Secondary) => (s === 'snape' && !v.questDone('elena') && !finishing(v) ? 1 : 0);
/** Leaves (banked and held) the group lacks a secondary for. */
const deficit = (v: PlanView, s: Secondary) =>
    unlocked(v, s).reduce((n, p) => n + have(v, p.leaf), 0) -
    forSlayer(v, s) -
    have(v, SECONDARY[s]) -
    (UNGROUND[s] ? have(v, UNGROUND[s]) : 0);
/**
 * Ardougne Teleport, the way to Aemad and the gnome grocers. It also needs the Plague City scroll read, which nothing
 * here can see: after NO_ARDOUGNE casts with none that worked, or visits to Aemad that bought nothing, the run does
 * without (Jatix's empty Vials).
 */
const NO_ARDOUGNE = 3;
const ardougne = (v: PlanView) =>
    v.questDone('elena') &&
    v.level('Magic') >= TELEPORTS.ardougne.level &&
    (v.count('ardougne-cast') > 0 || v.count('no-ardougne') < NO_ARDOUGNE) &&
    v.count('no-aemad') < NO_ARDOUGNE;
/** Runes for the cast out (2 Law, 2 Water) and the one home (1 of each), and Coins to spend there. */
const canGoWest = (v: PlanView) =>
    ardougne(v) && have(v, 'Law rune') >= 3 && have(v, 'Water rune') >= 3 && have(v, 'Coins') >= MIN_COINS;
/** Vials the account has, those of the potions that can be poured out included: they go round. */
const vialPool = (v: PlanView) =>
    vialsHad(v) + banked(v, 'Vial') + BREWED.reduce((n, potion) => n + banked(v, potion), 0);
/**
 * His Vials gone or too dear: the run buys no more there (his casts and the grocers still count). With under two batches of
 * its own it asks again once the shelf may have filled up, for three Law runes: a round of two Vials takes some 200 ticks.
 */
const aemadBare = (v: PlanView) =>
    isBare(v, shelves.AEMAD, 'Vial of water') &&
    !(
        vialPool(v) < VIALS_ENOUGH &&
        have(v, 'Law rune') >= (west(v) ? 1 : TRADE_LAW) &&
        filledUp(v, shelves.AEMAD, 'Vial of water')
    );
const canBuyVials = (v: PlanView) => canGoWest(v) && !aemadBare(v);
/** A visit that bought nothing for another reason than a bare shelf gets NO_ARDOUGNE tries. */
const aemadMiss = (r: EndedRun): string[] => {
    if (r.status === 'done' || (r.inventoryDelta['Vial of water'] ?? 0) > 0) return bareLines(r);
    return lacksIn(r.diagnostics).length > 0 ? bareLines(r) : ['no-aemad'];
};
/** Poor trips are counted apart before and after the Slayer block, and kept over a restart (`keptCounts`). */
const POOR = 'poor-grass';
const POOR_LATE = 'poor-grass-late';
const lateLeg = (v: PlanView) => v.level('Slayer') >= 2;
const poorTrips = (v: PlanView) => v.count(lateLeg(v) ? POOR_LATE : POOR);
/** Others have the Snape grass: no more trips, and a leaf counts no further than the grass banked. */
export const noGrass = (v: PlanView) =>
    v.count(POOR) + v.count(POOR_LATE) > 0 &&
    poorTrips(v) >= (lateLeg(v) && v.count(POOR) >= POOR_TRIPS ? 1 : POOR_TRIPS);
/** Of the banked leaves, those the banked secondary finishes: the group's best potion first, as a batch takes them. */
const finishedLeaves = (v: PlanView, p: Potion): number => {
    const had = Math.max(
        0,
        banked(v, SECONDARY[p.secondary]) - (p.secondary === 'snape' && !v.questDone('elena') ? 1 : 0),
    );
    const before = POTIONS.slice(0, POTIONS.indexOf(p)).filter(q => q.secondary === p.secondary && able(v, q));
    const taken = before.reduce((n, q) => n + banked(v, q.leaf), 0);
    return Math.max(0, Math.min(banked(v, p.leaf), had - taken));
};
const noBerries = (v: PlanView) => v.count('no-berries') >= NO_BERRIES;
/**
 * The drops are never fetched, nor berries short of a trip's worth, nor Chocolate without Ardougne Teleport, nor newts
 * with both shops bare: no more
 * leaves than the banked secondary finishes.
 */
const brewableLeaves = (v: PlanView, p: Potion): number =>
    // The Tarromin the roots take is not there for the Ashes.
    p.secondary === 'ashes'
        ? Math.max(0, Math.min(banked(v, p.leaf) - banked(v, SECONDARY.roots), banked(v, SECONDARY.ashes)))
        : (p.secondary === 'snape' && noGrass(v)) || (p.secondary === 'newt' && noNewts(v))
          ? finishedLeaves(v, p)
          : NOT_FETCHED.includes(p.secondary) ||
              (p.secondary === 'berries' && (noBerries(v) || deficit(v, 'berries') < BERRY_LAST)) ||
              (p.secondary === 'chocolate' && !ardougne(v))
            ? Math.min(banked(v, p.leaf), banked(v, SECONDARY[p.secondary]))
            : banked(v, p.leaf);
/** The Apothecary takes the Diary once a serum is made (a banked one shows it), for two teleports. */
const SERUM = 'Serum 207 (3)';
const DIARY_XP = 8375;
const NO_TRADE = 2;
/** Law runes owned that the two casts of the trade, or of Razmire's trip, are spent from: the rest cover a storeroom trip and the way home. */
const TRADE_LAW = 8;
const diaryWorth = (v: PlanView) =>
    banked(v, DIARY) > 0 && banked(v, SERUM) > 0 && v.count('no-trade') < NO_TRADE && herbLevel(v) < 99;
const tradeDue = (v: PlanView) =>
    diaryWorth(v) && have(v, 'Law rune') >= TRADE_LAW && have(v, 'Fire rune') > 2 && have(v, 'Water rune') > 1;
/** East of the Salve: only the trip to Razmire goes there. */
const inMorytania = (v: PlanView) => v.floor === 0 && !below(v) && px(v) >= 3400 && pz(v) >= 3180 && pz(v) < 3520;
const inVarrock = (v: PlanView) => !below(v) && v.within({ x: 3205, z: 3412, radius: 30 });
/** The Herblore XP held, with what the banked leaves' potions will pay. */
export const xpInHand = (v: PlanView) => {
    const potionXp = POTIONS.filter(p => able(v, p)).reduce((n, p) => n + brewableLeaves(v, p) * p.xp, 0);
    return (findSkill(v.state, 'Herblore')?.experience ?? 0) + potionXp + (tradeDue(v) ? DIARY_XP : 0);
};
/** The banked leaves' potions reach level 99: from here every shortfall is worth a trip and any batch is brewed. */
const finishing = (v: PlanView) => xpInHand(v) >= xpForLevel(99);
const atLeast = (v: PlanView, n: number) => (finishing(v) ? 1 : n);
/** Picking is worth a trip: `deficit` is 0 or less until the level unlocks Super defence. */
const berriesDue = (v: PlanView) => !noBerries(v) && deficit(v, 'berries') >= (finishing(v) ? BERRY_LAST : BERRY_TRIP);
/** White berries to hold before walking out: what the cadantine lacks, a full pack when a restart has not seen the bank. */
const berriesToHold = (v: PlanView) => {
    const held = v.inv(SECONDARY.berries);
    if (v.bank('Coins') === undefined) return Math.max(1, held + v.free);
    // Every other banked potion is brewed before the last trip: these are the potions 99 still takes.
    const xp = findSkill(v.state, 'Herblore')?.experience ?? 0;
    const last = finishing(v) ? Math.ceil((xpForLevel(99) - xp) / SUPER_DEFENCE_XP) - have(v, SECONDARY.berries) : 28;
    return Math.max(1, held + Math.min(v.free, deficit(v, 'berries'), last));
};
/**
 * The group a batch is withdrawn for: the first with a batch's worth (any, when finishing). Without a Vial the first with
 * an unfinished potion, and the last newts are brewed though they make no batch.
 */
const batchGroup = (v: PlanView, noVial = dry(v)) => {
    const least = atLeast(v, BATCH);
    const first = (n: number) => GROUPS.find(s => potions(v, s, noVial) >= n);
    return first(least) ?? (noVial ? first(1) : newtsGone(v) && potions(v, 'newt') > 0 ? 'newt' : undefined);
};

const wild = (v: PlanView) => isInWilderness(v.floor, px(v), pz(v));
/** Just south of the Wilderness above Edgeville: the berry run's way out, where a walk home would cross back into it. */
const atWildEdge = (v: PlanView) => home(v) && px(v) >= 3040 && px(v) <= 3150 && pz(v) >= 3500 && pz(v) < 3520;
/** Worn that a player's kill would take. */
const overdressed = (v: PlanView) => v.state.equipment.some(i => i.name !== STAFF);
const hpFrac = (v: PlanView) => (v.hp.max > 0 ? v.hp.current / v.hp.max : 0);
const food = (v: PlanView) => packFish(v, EATEN);
const below = (v: PlanView) => pz(v) > 6400;
/** Taverley Dungeon east of the gate and the dragon room. */
const inDungeon = (v: PlanView) => px(v) >= 2880 && px(v) <= 2945 && pz(v) >= 9750 && pz(v) <= 9900;
/** East Ardougne and the walk west from it to the Tree Gnome Stronghold. */
const west = (v: PlanView) => !below(v) && px(v) >= 2370 && px(v) < 2700 && pz(v) >= 3200 && pz(v) <= 3560;
const home = (v: PlanView) => !below(v) && !north(v) && !inRoom(v.floor, px(v), pz(v)) && !west(v);
const prayerOn = (v: PlanView) => prayerActive(v.state, prayerIndex(PRAYER)!);

const cleanableIds = (v: PlanView) => HERBS.filter(h => herbLevel(v) >= h.cleanLevel).map(h => h.grimy);
const vials = (v: PlanView) => v.inv('Vial of water');
/** The pack holds a potion's herb or unfinished potion with what finishes it. */
const brewable = (v: PlanView) =>
    POTIONS.some(
        p =>
            able(v, p) &&
            v.inv(SECONDARY[p.secondary]) > 0 &&
            ((v.inv(p.leaf) > 0 && vials(v) > 0) || v.state.inventory.some(i => i.id === unfId(p))),
    );
/** Items a leg holds on purpose; anything else at the bank goes in. */
const KEPT = new Set(
    [...FISH, 'Law rune', 'Water rune', 'Fire rune', 'Air rune', 'Coins', 'Dusty key', 'Pestle and mortar'].map(n =>
        n.toLowerCase(),
    ),
);
const cargo = (v: PlanView) => v.state.inventory.filter(i => !KEPT.has(i.name.toLowerCase())).length;
/** At home with nothing to brew, swap or fill, and nothing but supplies held: where the next leg is chosen. */
const atRest = (v: PlanView) => home(v) && v.inv('Goutweed') === 0 && v.inv('Vial') === 0 && !brewable(v);
export const choosing = (v: PlanView) => atRest(v) && v.bank('Coins') !== undefined && cargo(v) === 0;

/** The next batch's group and its size, for what it lacks of vials and newts: every leaf of one is worth newts to buy. */
const nextBatch = (v: PlanView) => {
    const noVial = dry(v);
    const least = atLeast(v, BATCH);
    const now = batchGroup(v, noVial);
    const s = now ?? GROUPS.find(g => mixable(v, g) >= least) ?? (newtLeaves(v) && !noNewts(v) ? 'newt' : undefined);
    if (!s) return undefined;
    const most = now && (noVial || newtsGone(v)) ? potions(v, s, noVial) : s === 'newt' ? leaves(v, s) : mixable(v, s);
    return { s, n: Math.min(BATCH, most) };
};
/** Vials the next batch takes: the unfinished potions go first and have theirs. */
const vialsNeeded = (v: PlanView) => {
    const b = nextBatch(v);
    return b ? Math.max(0, b.n - bankedUnf(v, b.s)) : 0;
};
/** Vials the next batch has: the pack's empty ones are filled on the way to the bank. */
const vialsHad = (v: PlanView) => have(v, 'Vial of water') + v.inv('Vial');
/**
 * The brewed potions whose Vials are used again: nobody drinks or trades them later in the route. A Serum 207 (the diary's
 * trade, Mort'ton) and the antipoisons are never poured out.
 */
const POURED = [
    'Prayer potion',
    'Fishing potion',
    'Energy potion',
    'Antifire potion',
    'Ranging potion',
    'Super defence',
    'Weapon poison',
    'Attack potion',
    'Super attack',
    'Strength potion',
    'Super strength',
];
/** As the bank and the pack name them. */
export const BREWED = POURED.map(potionName);
/** The Slayer block's boosts, with the better potion that takes the place of one. */
const SLAYER_BOOSTS: Record<string, string | undefined> = {
    'Super attack': undefined,
    'Attack potion': 'Super attack',
    'Super strength': undefined,
    'Strength potion': 'Super strength',
};
/** Of a brewed potion, those a later leg wants: a block's worth of each boost until Slayer is 99, a poison for the dagger. */
const potionsWanted = (v: PlanView, potion: string): number => {
    if (v.level('Slayer') >= 99) return 0;
    if (potion === 'Weapon poison') return 1;
    if (!(potion in SLAYER_BOOSTS)) return 0;
    const better = SLAYER_BOOSTS[potion];
    return Math.max(0, POTIONS_PER_BLOCK - (better ? banked(v, potionName(better)) : 0));
};
/** What there is to pour, by potion. The rest stays banked: with every shop bare a batch of Vials goes round first. */
const pourable = (v: PlanView): { potion: string; n: number }[] => {
    let spare = shopsBare(v) ? Math.max(0, vialPool(v) - BATCH) : Infinity;
    const kept = new Map<string, number>();
    for (const potion of ['Weapon poison', ...Object.keys(SLAYER_BOOSTS)]) {
        const n = Math.min(spare, potionsWanted(v, potion), banked(v, potionName(potion)));
        kept.set(potion, n);
        spare -= n;
    }
    return POURED.map(potion => ({ potion, n: banked(v, potionName(potion)) - (kept.get(potion) ?? 0) })).filter(
        p => p.n > 0,
    );
};
/** Pouring that failed this often is left for the shelves. */
const NO_POUR = 'no-pour';
const NO_POURS = 2;
const potionsToPour = (v: PlanView) => (v.count(NO_POUR) < NO_POURS ? pourable(v).reduce((sum, p) => sum + p.n, 0) : 0);
/** Vials the bank gives for a walk to the fountain: empty ones, and those of its potions. */
const ownVials = (v: PlanView) => banked(v, 'Vial') + potionsToPour(v);

/** Trips to Razmire that brought no Vials, for whatever reason: one is enough. */
const NO_RAZMIRE = 'no-razmire';
/** Doses given him, one a trip; and what went wrong beside him (a talk cut off, another player's click that turned him), so many a trip. */
const DOSED = 'razmire-dosed';
const RAZMIRE_MISS = 'razmire-miss';
const RAZMIRE_TRIES = 3;
/** Ticks for the serum, the way there and back to the bank (played 2026-12-24), and the Vials that fit beside runes, Coins and the serum. */
const RAZMIRE_TICKS = 414;
const RAZMIRE_LOAD = 24;
/**
 * Ticks a potion takes at the bank and the fountain while `pool` Vials go round: 38 for 5 (public run 2026-12-24), 2.8 a Vial
 * for a full load. The part that no pool changes is left out.
 */
const roundTicks = (pool: number) => 18 / pool + 9 / Math.min(pool, BATCH);
/** The potions 99 still takes save more ticks with his Vials going round than the trip costs: over some 110 with 5 Vials, 300 with 9. */
const razmirePays = (v: PlanView) => {
    const xp = findSkill(v.state, 'Herblore')?.experience ?? 0;
    const left = Math.min(VIAL_STOCK, Math.ceil(Math.max(0, xpForLevel(99) - xp) / XP_PER_VIAL));
    const pool = vialPool(v);
    if (pool === 0) return left > 0;
    return left * (roundTicks(pool) - roundTicks(Math.min(28, pool + RAZMIRE_LOAD))) > RAZMIRE_TICKS;
};
const razmireCured = (v: PlanView) => v.count(shelves.RAZMIRE_CURED) > 0;
/** For the one serum, whose doses are for as many trips: its Vial is the only one that does not come back. */
const canMakeSerum = (v: PlanView) =>
    v.questDone('mortton') &&
    herbLevel(v) >= 15 &&
    ['Tarromin', 'Ashes', 'Vial of water'].every(item => have(v, item) > 0);
const razmireOpen = (v: PlanView) =>
    (nextShelf(v, 'Vial of water', [shelves.RAZMIRE]) !== undefined ||
        (canMakeSerum(v) && !isBare(v, shelves.RAZMIRE, 'Vial of water'))) &&
    v.count(NO_RAZMIRE) === 0 &&
    v.level('Magic') >= TELEPORTS.falador.level &&
    have(v, 'Law rune') >= TRADE_LAW &&
    have(v, 'Water rune') >= 1 &&
    have(v, 'Fire rune') > 2 &&
    have(v, 'Coins') >= MIN_COINS &&
    razmirePays(v);
/** Beside Razmire with nothing bought yet and tries left. Any other end goes home. */
const atRazmire = (v: PlanView) =>
    inMorytania(v) &&
    (v.lastDone('to-razmire', 'razmire-dose', 'razmire-wake') ||
        v.lastFailed('razmire-dose', 'razmire-wake', 'razmire')) &&
    v.count(RAZMIRE_MISS) < RAZMIRE_TRIES * v.timesDone('to-razmire') &&
    !isBare(v, shelves.RAZMIRE, 'Vial of water') &&
    vials(v) === 0 &&
    !v.full;
/** He answers this account, on this trip: whoever turned him Afflicted since, a talk makes him well. */
const razmireServes = (v: PlanView) => razmireCured(v) || v.count(DOSED) >= v.timesDone('to-razmire');
const razmireUp = (v: PlanView) => nearNpc(v, /^Razmire Keelgan$/);
const EITHER_RAZMIRE = '^(Afflicted\\(Razmire\\)|Razmire Keelgan)$';
const jatixVials = (v: PlanView) =>
    nextShelf(v, 'Vial', [shelves.JATIX]) !== undefined && have(v, 'Coins') >= MIN_COINS;
/** So few that a batch lost for good is felt. */
const vialsLast = (v: PlanView) => vialPool(v) < VIALS_ENOUGH + BATCH;
/** No shop sells a Vial: those the account has go round. */
const shopsBare = (v: PlanView): boolean => !canBuyVials(v) && !jatixVials(v) && !razmireOpen(v);
/** No Vial left either: only an unfinished potion can still be brewed. */
const dry = (v: PlanView): boolean => vialsHad(v) === 0 && ownVials(v) === 0 && shopsBare(v);
/**
 * Where the next batch's Vials come from, by ticks a Vial banked: Aemad 2; the bot's own empty ones and potions, poured out
 * and filled at the Falador fountain, 2.8 at 28 a load and some 4 at a batch; Jatix's empties about 6; Razmire in Mort'ton 16 (390 for
 * 24, measured 2026-12-24), where that pays (`razmirePays`), as those Vials are then poured out in their turn. The few potions that make no batch
 * come last. Undefined: every one is bare.
 */
const vialsFrom = (v: PlanView): 'aemad' | 'pour' | 'jatix' | 'razmire' | undefined => {
    if (canBuyVials(v)) return 'aemad';
    const own = ownVials(v);
    if (own > 0 && own >= vialsNeeded(v) - vialsHad(v)) return 'pour';
    if (jatixVials(v)) return 'jatix';
    if (razmireOpen(v)) return 'razmire';
    return own > 0 ? 'pour' : undefined;
};
/** Vials the next batch lacks and the way to 99 still takes. */
const vialsShort = (v: PlanView) => vialsHad(v) < vialsNeeded(v) && vialsWanted(v) > 0;
/** They are fetched first. With every source bare it brews with those there are, then pours those potions out. */
const vialsLack = (v: PlanView) => vialsShort(v) && (vialsFrom(v) !== undefined || vialsHad(v) === 0);
/** Jatix's Eyes of newt (about 108 ticks a visit), else Betty's in Port Sarim (some 200). */
const newtsFrom = (v: PlanView) => nextShelf(v, 'Eye of newt', [shelves.JATIX, shelves.BETTY]);
/** Leaves for a batch wait for newts. */
const newtLeaves = (v: PlanView) => leaves(v, 'newt') >= atLeast(v, BATCH);
/** None to be had, at the shops or for want of coins: a leaf counts no further than those banked, and goutweed goes on. */
const noNewts = (v: PlanView): boolean => newtsFrom(v) === undefined || have(v, 'Coins') < MIN_COINS;
const newtsGone = (v: PlanView): boolean => newtLeaves(v) && noNewts(v);
const newtsLack = (v: PlanView) => {
    const b = nextBatch(v);
    return b?.s === 'newt' && have(v, 'Eye of newt') < b.n;
};
/** Vials (or newts) the next batch lacks. */
const vialsDue = (v: PlanView) => vialsLack(v) || newtsLack(v);
/**
 * Coins a route asks before the leg, for the Vials and newts it buys next: what the nearest Man gives (plans/leg-coins.ts).
 * Newts count though there are no coins for them, which the plan then does without.
 */
export const shoppingCoins = (v: PlanView) =>
    vialsDue(v) || (newtLeaves(v) && have(v, 'Eye of newt') < Math.min(BATCH, leaves(v, 'newt'))) ? 100 : 0;
/** Vials still to buy at Aemad's for the rest of the way to 99, the pack's counted. */
const vialsWanted = (v: PlanView) => {
    const xp = findSkill(v.state, 'Herblore')?.experience ?? 0;
    const rest = Math.min(VIAL_STOCK, Math.ceil(Math.max(0, xpForLevel(99) - xp) / XP_PER_VIAL));
    return rest - banked(v, 'Vial of water') - vials(v);
};
const waterLow = (v: PlanView) => have(v, 'Water rune') < WATER_LOW;
const noPestle = (v: PlanView) => have(v, 'Pestle and mortar') === 0;
const chocolateDue = (v: PlanView) =>
    ardougne(v) &&
    !noPestle(v) &&
    herbLevel(v) >= 26 &&
    deficit(v, 'chocolate') >= (finishing(v) ? CHOCOLATE_LAST : CHOCOLATE_TRIP);
const chocolateHeld = (v: PlanView) => v.inv(CHOCOLATE_BAR) + v.inv(SECONDARY.chocolate);
/** The Jatix visit: Eyes of newt, and empty Vials only where no nearer source has them. */
const jatixDue = (v: PlanView) =>
    (newtsLack(v) && newtsFrom(v) === shelves.JATIX) || (vialsLack(v) && vialsFrom(v) === 'jatix');
const bettyNewts = (v: PlanView) => newtsLack(v) && newtsFrom(v) === shelves.BETTY;
/**
 * No source is left for the Vials the next batch lacks: the run ends, for the route to wait logged out (lib/restock.ts). A trip
 * to Razmire that the runes do not pay for is none.
 */
const shelfShort = (v: PlanView) =>
    choosing(v) && have(v, 'Coins') >= MIN_COINS && vialsLack(v) && vialsFrom(v) === undefined;
const atJatix = (v: PlanView) => home(v) && v.within({ ...shelves.JATIX.at, radius: 6 });
/**
 * A visit that brings fewer than this of an item is no use: the next batch would send the bot straight back. With coins
 * for fewer it takes those.
 */
const batchLacks = (v: PlanView, needed: number, had: number) =>
    Math.max(1, Math.min(needed - had, Math.floor(v.inv('Coins') / NEWT_PRICE)));
/** Eyes of newt to buy at Jatix; empty Vials take the other slots where no nearer source has them. */
const newtsToBuy = (v: PlanView, slots: number) => {
    if (isBare(v, shelves.JATIX, 'Eye of newt')) return 0;
    const vialsNearer = canBuyVials(v) || banked(v, 'Vial of water') >= VIALS_ENOUGH || ownVials(v) >= VIALS_ENOUGH;
    return vialsNearer || isBare(v, shelves.JATIX, 'Vial') ? slots : Math.max(0, NEWT_STOCK - have(v, 'Eye of newt'));
};

const scaleDue = (v: PlanView) => deficit(v, 'scale') >= atLeast(v, SCALE_TRIP);
const grassDue = (v: PlanView) => !noGrass(v) && deficit(v, 'snape') >= atLeast(v, GRASS_TRIP);
/**
 * The pack holds a scale trip's kit, nothing else and no scales: the walk in (and the room) is one pickup run. A pack
 * with other things in it (a Slayer restock's) goes to the bank first.
 */
const kitted = (v: PlanView) =>
    cargo(v) === 0 &&
    v.inv('Dusty key') > 0 &&
    v.inv('Law rune') > 0 &&
    v.inv('Water rune') > 0 &&
    v.state.prayers.prayerPoints > 0 &&
    packHp(v, EATEN) >= SCALE_HP &&
    hpFrac(v) >= TRIP_HP &&
    v.inv(RAW_SCALE) === 0;
const unsafe = (v: PlanView) => hpFrac(v) < LEAVE_HP || (food(v) === 0 && hpFrac(v) < TRIP_HP);
const scaleDone = (v: PlanView) => v.inv(RAW_SCALE) >= SCALE_TRIP || v.full || unsafe(v);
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
    const lacking = snape.filter(p => have(v, p.leaf) > 0);
    const xp = Math.min(...(lacking.length ? lacking : snape).map(p => p.xp));
    return Number.isFinite(xp) ? Math.floor(xp / GOUTWEED_RATE - POTION_TICKS) : 100;
};
/** What a trip still takes: a full pack, or once finishing (and in the Guild) what is lacking. */
const grassRoom = (v: PlanView, all: boolean) =>
    Math.max(1, all ? v.free : Math.min(v.free, deficit(v, 'snape') + (v.questDone('elena') ? 0 : 1)));
const pickGrass = (v: PlanView, area: typeof SNAPE_SPAWNS, room: number) => ({
    area,
    items: [{ item: SECONDARY.snape, tiles: ITEM_SPAWNS['Snape grass'], count: v.inv(SECONDARY.snape) + room }],
    ignoreAttackers: true,
    maxGapTicks: bladeTicks(v),
});
/** The trip ended for want of blades, or failed, with too few held to have paid. */
const poorTrip = (r: EndedRun, v: PlanView) =>
    (r.status !== 'done' || r.code === 'slow') &&
    v.inv(SECONDARY.snape) + (r.inventoryDelta[SECONDARY.snape] ?? 0) < POOR_BLADES;
const countPoor = (r: EndedRun, v: PlanView): string[] => (poorTrip(r, v) ? [lateLeg(v) ? POOR_LATE : POOR] : []);

/** The Guild's door lets the bot in once the apron is worn. The bot has failed to get in, or to get the apron, no time yet. */
const NO_GUILD = 'no-guild';
const guildOpen = (v: PlanView) => v.level('Crafting') >= GUILD_CRAFTING && v.count(NO_GUILD) === 0;
const apronOn = (v: PlanView) => v.worn(APRON) > 0;
const inGuild = (v: PlanView) =>
    v.floor === 0 && px(v) >= GUILD.x1 && px(v) <= GUILD.x2 && pz(v) >= GUILD.z1 && pz(v) <= GUILD.z2;
/** The apron goes along on a grass trip: only once one came back poor, as it takes the slot of a blade. */
const apronTrip = (v: PlanView) => guildOpen(v) && poorTrips(v) > 0;
/** Poor outside, none owned: Thessalia's, with coins the legs to come do not need. */
const apronDue = (v: PlanView) =>
    choosing(v) &&
    grassDue(v) &&
    apronTrip(v) &&
    !apronOn(v) &&
    have(v, APRON) === 0 &&
    deficit(v, 'snape') >= APRON_PAYS &&
    have(v, 'Coins') - APRON_PRICE >= v.purse.keep;
/** Runes for the cast out and the one home, past what the storeroom trips take. */
const canCastVarrock = (v: PlanView) =>
    v.level('Magic') >= TELEPORTS.varrock.level &&
    have(v, 'Law rune') >= SPARE_LAW &&
    have(v, 'Fire rune') > 2 &&
    have(v, 'Water rune') > SPARE_WATER;
/** The spawns outside came back short with the apron along: on to the one inside. */
const guildNext = (v: PlanView) =>
    home(v) &&
    v.lastDone('grass') &&
    v.last?.code === 'slow' &&
    guildOpen(v) &&
    !v.full &&
    deficit(v, 'snape') > 0 &&
    (apronOn(v) || v.inv(APRON) > 0);
/** In the Guild with a trip on, a restart that holds grass there included. */
const onGuild = (v: PlanView) =>
    home(v) &&
    !v.full &&
    apronOn(v) &&
    (v.lastDone('guild-wear') ||
        guildNext(v) ||
        (v.last === null && inGuild(v) && v.inv(SECONDARY.snape) > 0 && !noGrass(v)));

/** At the spawns with a trip on: sent there by its kit, a failed pickup to retry, or a restart that already holds grass. */
const onGrass = (v: PlanView) =>
    home(v) &&
    !v.full &&
    !noGrass(v) &&
    (v.lastDone('grass-kit') ||
        (!v.lastDone('grass', 'guild-wear') &&
            !v.lastFailed('guild-wear') &&
            v.within({ ...SNAPE_SPAWNS, radius: 8 }) &&
            v.inv('Snape grass') > 0));

/** At the bank, no safer trip due: the berries are next. */
const berryTripNext = (v: PlanView) => choosing(v) && !scaleDue(v) && !grassDue(v) && !wineDue(v) && berriesDue(v);
/** The next trip is one with Protect from Magic, and the points are short of it: the altar first. */
const prayerDue = (v: PlanView) => {
    const { prayerPoints, prayerLevel } = v.state.prayers;
    if (choosing(v) && scaleDue(v)) return prayerPoints === 0;
    return berryTripNext(v) && prayerPoints < Math.min(BERRY_POINTS, prayerLevel);
};
/** The best piece for each slot of the armour with none on, `count` of which says where it is. */
const missing = (v: PlanView, count: (item: string) => number) =>
    ARMOUR.filter(piece => v.worn(piece) === 0).flatMap(piece => usable(piece, v).find(n => count(n) > 0) ?? []);
/** Stripped for the berries, or by a death: only then, so that better gear is left on. */
const armourOff = (v: PlanView) => (!overdressed(v) || apronOn(v)) && missing(v, piece => banked(v, piece)).length > 0;
/** Trips on which other players got the wine: after OUTRACED_TRIPS the Law runes are kept, and the wine is left for a later run. */
const OUTRACED = 'outraced';
const OUTRACED_TRIPS = 2;
const wineDue = (v: PlanView) =>
    v.count(OUTRACED) < OUTRACED_TRIPS &&
    v.level('Magic') >= 33 &&
    have(v, 'Law rune') >= 2 &&
    have(v, 'Water rune') >= 1 &&
    deficit(v, 'wine') >= atLeast(v, WINE_TRIP);
/** At the bank with nothing it could brew as it is: running short of runes or Coins stops the run here. */
const stuckWithout = (v: PlanView) => choosing(v) && (!batchGroup(v) || vialsDue(v));
/** The Law runes are cast and the trips need more: a route goes on to what does not, and comes back with a Guild visit. */
const noLaws = (v: PlanView) => stuckWithout(v) && have(v, 'Law rune') < 3;
/** At the temple with a trip on: sent there by its kit, a failed pickup to retry, or a restart that already holds wine. */
const onWine = (v: PlanView) =>
    home(v) &&
    v.count(OUTRACED) < OUTRACED_TRIPS &&
    !v.full &&
    v.inv('Law rune') >= 2 &&
    v.inv('Water rune') >= 1 &&
    (v.lastDone('wine-kit') ||
        v.lastFailed('wine') ||
        (!v.lastDone('wine') && v.within({ ...WINE_SPAWN, radius: 8 }) && v.inv(WINE) > 0));

const carried = [...cleaning(), ...grinding()];

const batch = (s: Secondary) =>
    phase(
        bank,
        (v: PlanView) => {
            const names = unlocked(v, s);
            const noVial = dry(v);
            // No more than the secondary finishes: the rest would be mixed and banked unfinished.
            // Nor than the Vials there are, once every source is bare: without one only what is mixed already.
            const vialled = banked(v, 'Vial of water') + bankedUnf(v, s);
            const count = Math.max(1, Math.min(BATCH, potions(v, s), vialled > 0 ? vialled : BATCH));
            const fillTo = { items: [UNF, ...names.map(p => p.leaf)], count };
            return {
                area: BANK,
                depositAllExcept: [],
                withdraw: [
                    ...(bankedUnf(v, s) > 0 ? [{ item: UNF, ids: names.map(unfId), count, upTo: true, fillTo }] : []),
                    ...(noVial ? [] : names.map(p => ({ item: p.leaf, count, upTo: true, fillTo }))),
                    { item: 'Vial of water', count, upTo: true },
                    { item: SECONDARY[s], count, upTo: true },
                ],
            };
        },
        {
            name: `batch-${s}`,
            when: v => choosing(v) && !vialsDue(v) && batchGroup(v) === s,
            counts: (r, v) =>
                r.status === 'done' && bankedUnf(v, s) > 0 && (r.inventoryDelta[UNF] ?? 0) <= 0
                    ? [`unf-none-${s}`]
                    : [],
        },
    );

/** A goutweed plan phase, with `when` narrowed. */
const trip = (name: string, when?: (v: PlanView, base: boolean) => boolean): Phase => {
    const p = goutweedPlan.phases.find(x => x.name === name)!;
    const base = p.when;
    return when ? { ...p, when: v => when(v, base?.(v) ?? true) } : p;
};

export default definePlan({
    name: 'goutweed-potions',
    description:
        "Herblore to 99, Iron Man: goutweed herbs from the Troll Stronghold, cleaned and brewed into the best potion the level allows, with Snape grass, Blue dragon scales, Wine of zamorak and Wilderness White berries gathered and Vials, Chocolate and Eye of newt bought. Until Slayer is 99 (and short of Herblore 99) 16 Kwuarm stay banked for the Slayer block's Super strength.",
    until: v => v.level('Herblore') >= 99,
    deadEnds: { 'shelf-short': shelfShort, 'no-laws': noLaws },
    keptCounts: [POOR, POOR_LATE, shelves.RAZMIRE_CURED],
    // Trips for grass pay no XP, and two that bring as many blades end alike: what they add shows in the bank and the counts.
    // Nor does a source of Vials found bare, or one that gave some.
    progress: v =>
        [
            xpInHand(v),
            v.bank(SECONDARY.snape) ?? '',
            v.count(POOR),
            v.count(POOR_LATE),
            v.bank('Vial of water') ?? '',
            vialsShort(v) ? vialsFrom(v) : '',
            newtsFrom(v)?.npc,
        ].join('|'),
    // A poor trip with the way to the Guild, where a phase failed: up to six phases that change none of it.
    maxIdlePhases: 6,
    requires: {
        ...goutweedPlan.requires,
        'Prayer 37': v => v.level('Prayer') >= 37,
        'Law runes for the trips (3 held or banked; none sold on the way, buy with plan magic-guild-law-air)': v =>
            !noLaws(v),
        'Fire runes for Trollheim Teleport (2 held or banked)': v => !stuckWithout(v) || have(v, 'Fire rune') >= 2,
        'Water runes, or Coins to buy them': v =>
            !stuckWithout(v) || have(v, 'Water rune') > 0 || have(v, 'Coins') >= WATER_PRICE,
        // the herbs up to 99 and what they are brewed with come first, and bring nearer what the leg is for
        'Coins for Vials and Eye of newt': v =>
            have(v, 'Coins') >= MIN_COINS ||
            !(choosing(v) && vialsLack(v) && !vialsFrom(v)) ||
            !finishing(v) ||
            scaleDue(v) ||
            grassDue(v),
    },
    phases: [
        // First, so that a restart in the Wilderness walks out whatever else is due (every other task is refused there).
        phase(
            boneRoute,
            (v: PlanView) => ({
                route: BERRY_ROUTE,
                leaveTo: { x: BERRY_EXIT.x, z: BERRY_EXIT.z },
                count: berriesToHold(v),
                protect: PRAYER,
                // out there already, what is worn is no reason to refuse the run that walks out
                atRisk: wild(v) ? v.state.equipment.map(i => i.name) : [STAFF],
            }),
            {
                name: 'berries',
                when: v => wild(v) || (home(v) && v.lastDone('berry-kit')),
                obtains: [SECONDARY.berries],
                // attacked by a player or driven out: it has walked out, so the kit is taken again
                counts: r =>
                    r.status === 'done' || (r.inventoryDelta[SECONDARY.berries] ?? 0) > 0 ? [] : ['no-berries'],
                onFail: 'continue',
                // over NO_BERRIES, so the run does without before the plan's own limit ends it
                maxFails: NO_BERRIES + 1,
                settle: false,
            },
        ),
        phase(travel, { to: BERRY_EXIT, tolerance: 3 }, { name: 'berries-out', when: atWildEdge, onFail: 'retry' }),
        // Out of the dragon room on a restart there, or when the scales run's own teleport (\`leaveBy\`) failed: with
        // Protect from Magic still on, the prayer goes off once outside.
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'leave-dragons',
                when: v => inDungeon(v) && (scaleDone(v) || v.lastDone('scales') || v.lastFailed('scales')),
                onFail: 'retry',
                maxFails: 5,
                settle: false,
            },
        ),
        phase(prayer, { off: [PRAYER] }, { name: 'prayer-off', when: v => prayerOn(v) && !inDungeon(v) }),
        // West: Aemad's Vials round the South bank, then the gnome grocers, then Falador Teleport home.
        phase(
            bank,
            { area: ARDOUGNE_BANK, depositAllExcept: ['Law rune', 'Water rune', 'Coins', 'Pestle and mortar'] },
            {
                name: 'ardougne-bank',
                when: v => west(v) && vials(v) > 0 && (v.full || vialsWanted(v) <= 0 || v.lastFailed('aemad')),
            },
        ),
        phase(
            shop,
            (v: PlanView) => ({
                npc: 'Aemad',
                at: shelves.AEMAD.at,
                buy: [
                    {
                        item: 'Vial of water',
                        count: Math.max(1, Math.min(v.free, vialsWanted(v))),
                        minCount: 1,
                        maxUnitPrice: shelves.AEMAD.sells['Vial of water'],
                    },
                ],
                // the next source is quicker than what comes back
                patience: 0,
            }),
            {
                name: 'aemad',
                // px: the gnome side of `west` has no business walking back for Vials
                // a seen bank: an unseen one reads as holding no Vials
                when: v =>
                    west(v) &&
                    px(v) >= 2550 &&
                    v.bank('Coins') !== undefined &&
                    v.inv('Coins') >= MIN_COINS &&
                    vialsWanted(v) > 0 &&
                    !v.full &&
                    !aemadBare(v) &&
                    !v.lastFailed('aemad'),
                counts: aemadMiss,
                obtains: ['Vial of water'],
                onFail: 'continue',
                // over NO_ARDOUGNE, so the run does without before the plan's own limit ends it
                maxFails: NO_ARDOUGNE + 1,
            },
        ),
        phase(
            travel,
            { to: HUDO, tolerance: 3 },
            {
                name: 'to-gnomes',
                when: v =>
                    west(v) &&
                    chocolateDue(v) &&
                    chocolateHeld(v) === 0 &&
                    (v.lastDone('to-ardougne', 'ardougne-bank') || v.lastFailed('to-gnomes', 'aemad')),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        phase(
            shop,
            {
                npc: 'Hudo',
                buy: [
                    { item: CHOCOLATE_BAR, count: 8, minCount: 1, maxUnitPrice: 20 },
                    { item: SECONDARY.chocolate, count: 5, minCount: 1, maxUnitPrice: 8 },
                ],
            },
            {
                name: 'hudo',
                when: v => west(v) && v.lastDone('to-gnomes'),
                obtains: [CHOCOLATE_BAR, SECONDARY.chocolate],
                onFail: 'continue',
            },
        ),
        phase(
            travel,
            { to: FUNCH, tolerance: 3 },
            {
                name: 'to-funch',
                when: v => west(v) && (v.lastDone('hudo') || v.lastFailed('hudo')),
                onFail: 'continue',
            },
        ),
        phase(
            shop,
            {
                npc: 'Heckel Funch',
                buy: [
                    { item: CHOCOLATE_BAR, count: 5, minCount: 1, maxUnitPrice: 20 },
                    { item: SECONDARY.chocolate, count: 5, minCount: 1, maxUnitPrice: 8 },
                ],
            },
            { name: 'funch', when: v => west(v) && v.lastDone('to-funch'), onFail: 'continue' },
        ),
        phase(
            teleport,
            { spell: 'falador' },
            { name: 'from-west', when: v => west(v) && canTeleport(v), onFail: 'retry', maxFails: 3 },
        ),
        // Another leg ended here, with the runes banked.
        phase(travel, { to: BANK, tolerance: 3 }, { name: 'walk-from-west', when: west, onFail: 'retry', maxFails: 3 }),
        phase(
            pickup,
            (v: PlanView) => ({
                area: DRAGONS,
                items: [
                    {
                        item: RAW_SCALE,
                        tiles: ITEM_SPAWNS['Blue dragon scale'],
                        count: Math.min(SCALE_TRIP, v.inv(RAW_SCALE) + v.free),
                    },
                ],
                ignoreAttackers: true,
                leaveAtOnce: true,
                leaveBy: 'falador' as const,
                protect: PRAYER,
            }),
            {
                name: 'scales',
                when: v => (inDungeon(v) && !scaleDone(v)) || (!below(v) && kitted(v)),
                until: unsafe,
                obtains: [RAW_SCALE],
                // Not 'continue': that skips this phase at the next choice, when outside the dungeon no other may apply.
                onFail: 'retry',
                maxFails: 3,
                settle: false,
            },
        ),
        // The goutweed trip (plans/goutweed.ts).
        trip('leave'),
        trip('steal'),
        trip('exchange'),
        // Falador Teleport back from Sanfew: about 20 ticks to the bank against 73 walking round by the Taverley gate.
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'exchange-home',
                when: v =>
                    v.lastDone('exchange') &&
                    v.within(SANFEW) &&
                    have(v, 'Law rune') >= SPARE_LAW &&
                    have(v, 'Water rune') >= SPARE_WATER &&
                    v.inv('Water rune') > 0 &&
                    v.inv('Law rune') > 0 &&
                    v.inv('Goutweed') === 0,
                onFail: 'continue',
            },
        ),
        trip('walk-in'),
        trip('staff'),
        // Before `stash`, which would bank it again.
        phase(items, v => ({ equip: [exactName(missing(v, piece => v.inv(piece))[0]!).source] }), {
            name: 'rearm',
            when: v => home(v) && v.lastDone('rearm-kit', 'rearm') && missing(v, piece => v.inv(piece)).length > 0,
            counts: r => (r.status === 'done' ? [] : ['no-armour']),
            onFail: 'continue',
        }),
        phase(
            eat,
            // the weakest held first: the strong ones stay for the walks
            v => ({ food: FISH.findLast(f => v.inv(f) > 0)!, to: EAT_TO }),
            { name: 'eat', when: v => home(v) && hpFrac(v) < TRIP_HP && packFish(v, FISH) > 0 },
        ),
        phase(
            herblore,
            (v: PlanView) => ({
                mode: 'all' as const,
                pairs: POTIONS.filter(p => able(v, p)).map(p => ({
                    unf: p.herb,
                    secondary: SECONDARY[p.secondary],
                })),
            }),
            { name: 'brew', when: v => !below(v) && brewable(v), onFail: 'continue' },
        ),
        phase(
            shop,
            (v: PlanView) => {
                const pestle = noPestle(v) && herbLevel(v) >= 26 ? 1 : 0;
                // a restart at the counter holds what the last visit brought
                const room = Math.min(BUY_SLOTS, v.free) - pestle;
                const newts = Math.min(room, newtsToBuy(v, room));
                const empties = isBare(v, shelves.JATIX, 'Vial') ? 0 : room - newts;
                return {
                    npc: shelves.JATIX.npc,
                    at: shelves.JATIX.at,
                    buy: [
                        ...(pestle ? [{ item: 'Pestle and mortar', count: 1, maxUnitPrice: 8 }] : []),
                        ...(newts > 0
                            ? [
                                  {
                                      item: 'Eye of newt',
                                      count: newts,
                                      minCount: Math.min(
                                          newts,
                                          newtsLack(v) ? batchLacks(v, nextBatch(v)!.n, have(v, 'Eye of newt')) : 0,
                                      ),
                                  },
                              ]
                            : []),
                        ...(empties > 0
                            ? [
                                  {
                                      item: 'Vial',
                                      count: empties,
                                      minCount: Math.min(
                                          empties,
                                          vialsLack(v) && vialsFrom(v) === 'jatix'
                                              ? batchLacks(v, vialsNeeded(v), vialsHad(v))
                                              : 0,
                                      ),
                                      maxUnitPrice: shelves.JATIX.sells.Vial,
                                  },
                              ]
                            : []),
                    ],
                };
            },
            {
                name: 'buy',
                // a restart at the counter asks again before anything else
                when: v =>
                    home(v) &&
                    (v.lastDone('vial-kit') ||
                        (atJatix(v) &&
                            v.last === null &&
                            v.bank('Coins') !== undefined &&
                            jatixDue(v) &&
                            v.inv('Coins') >= MIN_COINS &&
                            v.free > 1)),
                obtains: ['Pestle and mortar', 'Eye of newt', 'Vial'],
                counts: (r, v) => [
                    ...bareLines(r),
                    ...missedLines(r, shelves.JATIX, [
                        ...(newtsLack(v) ? ['Eye of newt'] : []),
                        ...(vialsLack(v) && vialsFrom(v) === 'jatix' ? ['Vial'] : []),
                    ]),
                ],
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        // The bot's own potions, with what empty Vials it has, poured out on the way to the fountain and on it, and filled there.
        phase(
            fill,
            { container: 'Vial', area: FALADOR_FOUNTAIN },
            {
                name: 'pour',
                carry: emptying(POURED),
                when: v => home(v) && v.lastDone('pour-kit') && BREWED.some(p => v.inv(p) > 0),
                obtains: ['Vial of water'],
                counts: r => (r.status === 'done' && BREWED.some(p => (r.inventoryDelta[p] ?? 0) < 0) ? [] : [NO_POUR]),
                onFail: 'continue',
            },
        ),
        phase(
            fill,
            // a restart with a load half filled stands by the other one
            v => ({ container: 'Vial' as const, area: px(v) > 2920 ? FALADOR_FOUNTAIN : FOUNTAIN }),
            { name: 'fill', when: v => home(v) && v.inv('Vial') > 0 },
        ),
        phase(pickup, (v: PlanView) => pickGrass(v, SNAPE_SPAWNS, grassRoom(v, !finishing(v))), {
            name: 'grass',
            when: onGrass,
            obtains: [SECONDARY.snape],
            // with the apron along the trip is not over yet, unless it failed
            counts: (r, v) =>
                r.status === 'done' && (apronOn(v) || v.inv(APRON) > 0) && guildOpen(v) ? [] : countPoor(r, v),
            onFail: 'continue',
            // over POOR_TRIPS, so the run does without before the plan's own limit ends it
            maxFails: POOR_TRIPS + 1,
        }),
        // On to the Guild: the body armour comes off for the apron and lies in its slot of the pack until the way back.
        phase(
            items,
            { equip: [`^${APRON}$`] },
            {
                name: 'guild-wear',
                when: v => guildNext(v) && !apronOn(v),
                counts: r => (r.status === 'done' ? [] : [NO_GUILD]),
                onFail: 'continue',
            },
        ),
        phase(pickup, (v: PlanView) => pickGrass(v, GUILD_SPAWN, grassRoom(v, v.bank('Coins') === undefined)), {
            name: 'guild-grass',
            when: onGuild,
            obtains: [SECONDARY.snape],
            counts: (r, v) => [...countPoor(r, v), ...(r.status === 'done' ? [] : [NO_GUILD])],
            onFail: 'continue',
        }),
        phase(items, v => ({ equip: [exactName(missing(v, piece => v.inv(piece))[0]!).source] }), {
            name: 'apron-off',
            when: v =>
                home(v) && apronOn(v) && missing(v, piece => v.inv(piece)).length > 0 && !v.lastFailed('apron-off'),
            onFail: 'continue',
        }),
        // The apron: to Varrock by teleport where the runes are spare, else on foot; `diary-home` or `stash` comes back.
        phase(
            teleport,
            { spell: 'varrock' },
            {
                name: 'to-thessalia',
                when: v =>
                    home(v) &&
                    v.lastDone('apron-kit') &&
                    v.inv(APRON) === 0 &&
                    v.inv('Law rune') >= 2 &&
                    v.inv('Water rune') >= 1 &&
                    v.inv('Fire rune') >= 1,
                onFail: 'continue',
            },
        ),
        phase(
            shop,
            {
                npc: 'Thessalia',
                at: THESSALIA,
                buy: [{ item: APRON, count: 1, maxUnitPrice: APRON_PRICE }],
                patience: 100,
            },
            {
                name: 'apron',
                when: v =>
                    home(v) &&
                    v.inv(APRON) === 0 &&
                    v.inv('Coins') >= APRON_PRICE &&
                    (v.lastDone('apron-kit', 'to-thessalia') || v.lastFailed('to-thessalia')),
                counts: r => ((r.inventoryDelta[APRON] ?? 0) > 0 ? [] : [NO_GUILD]),
                obtains: [APRON],
                onFail: 'continue',
            },
        ),
        phase(
            pickup,
            (v: PlanView) => {
                // A Law rune a grab, and one kept for the way home.
                const casts = Math.max(1, Math.min(v.free, deficit(v, 'wine'), v.inv('Law rune') - 1));
                return {
                    area: { ...WINE_SPAWN, radius: 4 },
                    items: [{ item: WINE, tiles: [WINE_SPAWN], count: v.inv(WINE) + casts }],
                    telegrab: true,
                    ignoreAttackers: true,
                    leaveBy: 'falador' as const,
                };
            },
            {
                name: 'wine',
                when: onWine,
                obtains: [WINE],
                counts: r => (r.code === 'outraced' ? [OUTRACED] : []),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        // Razmire's Vials: Varrock Teleport, the walk by Canifis (349 ticks), Falador Teleport home. A restart on the way goes home
        // for a new kit: from Morytania the route casts or walks out before the leg.
        phase(
            shop,
            (v: PlanView) => ({
                npc: shelves.RAZMIRE.npc,
                at: shelves.RAZMIRE.at,
                trade: shelves.RAZMIRE.trade!,
                buy: [
                    {
                        item: 'Vial of water',
                        // a bank not seen since a restart: as many as go in
                        count: Math.max(1, v.bank('Coins') === undefined ? v.free : Math.min(v.free, vialsWanted(v))),
                        minCount: 1,
                        maxUnitPrice: shelves.RAZMIRE.sells['Vial of water'],
                    },
                ],
                patience: 0,
            }),
            {
                name: 'razmire',
                when: v => atRazmire(v) && razmireServes(v) && razmireUp(v),
                obtains: ['Vial of water'],
                counts: (r, v) => [
                    ...bareLines(r),
                    ...(r.status === 'done' ? [] : [RAZMIRE_MISS]),
                    // his answer to the dose before this
                    ...(v.said(/already used the permanent serum on me/i, 30) ? [shelves.RAZMIRE_CURED] : []),
                ],
                onFail: 'retry',
                maxFails: RAZMIRE_TRIES + 1,
            },
        ),
        // However he looks: it is this account's own dose that he trades for.
        phase(
            interact,
            {
                target: 'npc',
                name: EITHER_RAZMIRE,
                at: { ...shelves.RAZMIRE.at, tolerance: 3 },
                use: { item: '^Serum 207 \\(' },
                choices: ['^Ok,? thanks'],
            },
            {
                name: 'razmire-dose',
                when: v => atRazmire(v) && !razmireServes(v) && shelves.SERUM_207.some(s => v.inv(s) > 0),
                // cut off after the dose went in, he is cured all the same
                counts: r => [
                    ...(r.status === 'done' || shelves.SERUM_207.some(s => (r.inventoryDelta[s] ?? 0) < 0)
                        ? [DOSED]
                        : []),
                    ...(r.status === 'done' ? [] : [RAZMIRE_MISS]),
                ],
                onFail: 'retry',
                maxFails: RAZMIRE_TRIES + 1,
            },
        ),
        // Cured, he still walks about as Afflicted, and is himself for 200 ticks once talked to.
        phase(
            talk,
            {
                npc: EITHER_RAZMIRE,
                at: { ...shelves.RAZMIRE.at, tolerance: 3 },
                choices: ['^Ok,? thanks'],
            },
            {
                name: 'razmire-wake',
                when: v => atRazmire(v) && razmireServes(v) && !razmireUp(v),
                // counted done or not, so that players who go on turning him end the visit
                counts: () => [RAZMIRE_MISS],
                onFail: 'retry',
                maxFails: RAZMIRE_TRIES + 1,
            },
        ),
        phase(
            travel,
            {
                to: shelves.RAZMIRE.at,
                tolerance: 3,
                flee: true,
                met: ['quest:druidspirit>=1', 'quest:priestperil>=61'],
            },
            {
                name: 'to-razmire',
                when: v =>
                    v.count(NO_RAZMIRE) === 0 &&
                    vials(v) === 0 &&
                    v.inv('Coins') >= MIN_COINS &&
                    inVarrock(v) &&
                    v.lastDone('razmire-cast'),
                counts: r => (r.status === 'done' ? [] : [NO_RAZMIRE]),
                onFail: 'continue',
            },
        ),
        phase(
            teleport,
            { spell: 'varrock' },
            {
                name: 'razmire-cast',
                when: v => home(v) && !wild(v) && v.lastDone('razmire-kit'),
                counts: r => (r.status === 'done' ? [] : [NO_RAZMIRE]),
                onFail: 'continue',
            },
        ),
        // Short of the runes, `stash` walks home.
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'razmire-home',
                when: v => inMorytania(v) && canTeleport(v),
                counts: (_, v) => (v.timesDone('to-razmire') > 0 && vials(v) === 0 ? [NO_RAZMIRE] : []),
                onFail: 'continue',
            },
        ),
        // The Diary for the Apothecary's training. Above `stash`, which would bank it again.
        phase(
            interact,
            {
                target: 'npc',
                name: '^Apothecary$',
                at: { x: 3195, z: 3404, tolerance: 3 },
                use: { item: `^${DIARY}$` },
                choices: ["Yes, I'll trade it"],
            },
            {
                name: 'diary-trade',
                when: v => inVarrock(v) && v.inv(DIARY) > 0 && v.count('no-trade') < NO_TRADE,
                counts: r => ((r.inventoryDelta[DIARY] ?? 0) < 0 ? [] : ['no-trade']),
                onFail: 'continue',
                maxFails: NO_TRADE + 1,
            },
        ),
        phase(
            teleport,
            { spell: 'falador' },
            {
                name: 'diary-home',
                when: v => inVarrock(v) && v.inv('Law rune') > 0 && v.inv('Water rune') > 0,
                onFail: 'continue',
            },
        ),
        phase(
            teleport,
            { spell: 'varrock' },
            {
                name: 'to-varrock',
                when: v => home(v) && !wild(v) && v.lastDone('diary-kit') && v.inv(DIARY) > 0,
                onFail: 'continue',
                counts: r => (r.status === 'done' ? [] : ['no-trade']),
            },
        ),
        // The dead end is asked once the plan stands still.
        phase(wait, { ticks: 1 }, { name: 'shelf-short', when: shelfShort }),
        // Everything gathered, bought, exchanged or brewed goes in, cleaning and grinding on the walk.
        phase(
            bank,
            { area: BANK, depositAllExcept: ['Law rune', 'Water rune', 'Fire rune', 'Coins'] },
            {
                name: 'stash',
                carry: carried,
                when: v => atRest(v) && (v.bank('Coins') === undefined || cargo(v) > 0),
            },
        ),
        // Water runes run low, or Jatix has no Eyes of newt: Coins from the bank, then Betty.
        phase(
            bank,
            {
                area: BANK,
                depositAllExcept: ['Law rune', 'Water rune', 'Coins'],
                withdraw: [
                    { item: 'Coins', count: RUNE_COINS, upTo: true, fillTo: { items: ['Coins'], count: RUNE_COINS } },
                ],
            },
            {
                name: 'rune-kit',
                when: v =>
                    choosing(v) &&
                    ((waterLow(v) && have(v, 'Coins') >= WATER_PRICE) ||
                        (bettyNewts(v) && have(v, 'Coins') >= MIN_COINS)) &&
                    !v.lastDone('rune-kit'),
            },
        ),
        phase(
            shop,
            (v: PlanView) => ({
                npc: shelves.BETTY.npc,
                at: shelves.BETTY.at,
                buy: [
                    ...((waterLow(v) && v.inv('Coins') >= WATER_PRICE) || !bettyNewts(v)
                        ? [{ item: 'Water rune', count: WATER_BUY, minCount: WATER_LOW, maxUnitPrice: WATER_PRICE }]
                        : []),
                    ...(bettyNewts(v)
                        ? [
                              {
                                  item: 'Eye of newt',
                                  // a slot for the runes
                                  count: Math.max(1, Math.min(BUY_SLOTS, v.free - 1)),
                                  minCount: batchLacks(v, nextBatch(v)?.n ?? 1, have(v, 'Eye of newt')),
                                  maxUnitPrice: NEWT_PRICE,
                              },
                          ]
                        : []),
                ],
            }),
            {
                name: 'runes',
                when: v => home(v) && v.lastDone('rune-kit'),
                obtains: ['Eye of newt'],
                counts: (r, v) => [
                    ...bareLines(r),
                    ...missedLines(r, shelves.BETTY, bettyNewts(v) ? ['Eye of newt'] : []),
                ],
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(
            bank,
            {
                area: BANK,
                depositAllExcept: ['Law rune', 'Water rune', 'Fire rune'],
                withdraw: [
                    { item: 'Law rune', count: 2, upTo: true, fillTo: { items: ['Law rune'], count: 2 } },
                    { item: 'Water rune', count: 1, upTo: true, fillTo: { items: ['Water rune'], count: 1 } },
                    { item: 'Fire rune', count: 1, upTo: true, fillTo: { items: ['Fire rune'], count: 1 } },
                    { item: DIARY, count: 1, upTo: true },
                ],
            },
            { name: 'diary-kit', when: v => choosing(v) && tradeDue(v) && !v.lastDone('diary-kit') },
        ),
        // Law and Water for Ardougne Teleport and the way home, Coins, and the pestle for the bars.
        phase(
            bank,
            {
                area: BANK,
                depositAllExcept: ['Law rune', 'Water rune', 'Coins'],
                withdraw: [
                    { item: 'Law rune', count: 4, upTo: true, fillTo: { items: ['Law rune'], count: 4 } },
                    { item: 'Water rune', count: 4, upTo: true, fillTo: { items: ['Water rune'], count: 4 } },
                    {
                        item: 'Coins',
                        count: ARDOUGNE_COINS,
                        upTo: true,
                        fillTo: { items: ['Coins'], count: ARDOUGNE_COINS },
                    },
                    { item: 'Pestle and mortar', count: 1, upTo: true },
                ],
            },
            {
                name: 'ardougne-kit',
                when: v =>
                    choosing(v) &&
                    canGoWest(v) &&
                    ((vialsLack(v) && !aemadBare(v)) || (!batchGroup(v) && chocolateDue(v))) &&
                    !v.lastDone('ardougne-kit'),
            },
        ),
        phase(
            teleport,
            { spell: 'ardougne' },
            {
                name: 'to-ardougne',
                when: v =>
                    atRest(v) && v.lastDone('ardougne-kit') && v.inv('Law rune') >= 3 && v.inv('Water rune') >= 3,
                counts: r => [r.status === 'done' ? 'ardougne-cast' : 'no-ardougne'],
                onFail: 'continue',
                maxFails: NO_ARDOUGNE + 1,
            },
        ),
        // Grimy herbs banked above an earlier level, tried once at each level.
        phase(
            bank,
            (v: PlanView) => ({
                area: BANK,
                depositAllExcept: [],
                withdraw: [{ item: 'Herb', ids: cleanableIds(v), count: 28, upTo: true }],
            }),
            {
                name: 'grimy',
                when: v => choosing(v) && banked(v, 'Herb') > 0 && v.count(`no-grimy-${herbLevel(v)}`) === 0,
                counts: (r, v) =>
                    r.status === 'done' && (r.inventoryDelta.Herb ?? 0) <= 0 ? [`no-grimy-${herbLevel(v)}`] : [],
            },
        ),
        batch('snape'),
        batch('scale'),
        batch('newt'),
        batch('chocolate'),
        batch('berries'),
        batch('roots'),
        batch('ashes'),
        batch('horn'),
        batch('wine'),
        phase(
            bank,
            {
                area: BANK,
                depositAllExcept: [],
                withdraw: [{ item: 'Coins', count: COINS, upTo: true }],
            },
            { name: 'vial-kit', when: v => choosing(v) && jatixDue(v) && !v.lastDone('vial-kit') },
        ),
        phase(
            bank,
            (v: PlanView) => {
                const load = Math.min(28, ownVials(v), vialsWanted(v));
                const pours = v.count(NO_POUR) < NO_POURS;
                return {
                    area: BANK,
                    depositAllExcept: [],
                    withdraw: [
                        ...(banked(v, 'Vial') > 0 ? [{ item: 'Vial', count: load, upTo: true }] : []),
                        ...(pours ? pourable(v) : []).map(({ potion, n }) => ({
                            item: potionName(potion),
                            count: Math.min(load, n),
                            upTo: true,
                            fillTo: { items: ['Vial', ...BREWED], count: load },
                        })),
                    ],
                };
            },
            {
                name: 'pour-kit',
                when: v => choosing(v) && vialsLack(v) && vialsFrom(v) === 'pour' && !v.lastDone('pour-kit'),
            },
        ),
        phase(
            bank,
            () => ({
                area: BANK,
                depositAllExcept: [],
                withdraw: ['Tarromin', 'Vial of water', 'Ashes'].map(item => ({ item, count: 1 })),
            }),
            {
                name: 'serum-kit',
                when: v =>
                    choosing(v) &&
                    vialsLack(v) &&
                    vialsFrom(v) === 'razmire' &&
                    !shelves.RAZMIRE.serves!(v) &&
                    !v.lastDone('serum-kit'),
            },
        ),
        phase(
            bank,
            (v: PlanView) => {
                const serum = razmireCured(v) ? undefined : shelves.SERUM_207.find(s => banked(v, s) > 0);
                return {
                    area: BANK,
                    // a death out there costs what the trip takes, not the stacks
                    depositAllExcept: [],
                    withdraw: [
                        { item: 'Law rune', count: 2 },
                        { item: 'Water rune', count: 1 },
                        { item: 'Fire rune', count: 1 },
                        { item: 'Coins', count: COINS, upTo: true },
                        ...(serum ? [{ item: serum, count: 1 }] : []),
                    ],
                };
            },
            {
                name: 'razmire-kit',
                when: v =>
                    choosing(v) &&
                    vialsLack(v) &&
                    vialsFrom(v) === 'razmire' &&
                    shelves.RAZMIRE.serves!(v) &&
                    hpFrac(v) >= TRIP_HP &&
                    !v.lastDone('razmire-kit'),
            },
        ),
        // Scales and Chocolate bars banked unground: withdrawn, then `stash` grinds them.
        phase(
            bank,
            {
                area: BANK,
                depositAllExcept: [],
                withdraw: [
                    { item: 'Pestle and mortar', count: 1, upTo: true },
                    { item: RAW_SCALE, count: 26, upTo: true },
                    { item: CHOCOLATE_BAR, count: 26, upTo: true },
                ],
            },
            {
                name: 'grind',
                when: v => choosing(v) && banked(v, RAW_SCALE) + banked(v, CHOCOLATE_BAR) > 0 && !noPestle(v),
            },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Altar of Guthix$',
                option: '^Pray-at$',
                at: place('altar:druids-circle').at({ tolerance: 2 }),
            },
            { name: 'recharge', when: prayerDue, onFail: 'retry', maxFails: 3 },
        ),
        phase(
            bank,
            v => ({
                area: BANK,
                depositAllExcept: ['Law rune', 'Water rune', 'Dusty key'],
                withdraw: [
                    { item: 'Law rune', count: 1, upTo: true, fillTo: { items: ['Law rune'], count: 1 } },
                    { item: 'Water rune', count: 1, upTo: true, fillTo: { items: ['Water rune'], count: 1 } },
                    { item: 'Dusty key', count: 1, upTo: true, fillTo: { items: ['Dusty key'], count: 1 } },
                    {
                        item: 'Pestle and mortar',
                        count: 1,
                        upTo: true,
                        fillTo: { items: ['Pestle and mortar'], count: 1 },
                    },
                    ...takeFish(v, fishForHp(v, SCALE_HP, GOUTWEED_MIN_HEAL), { minHeal: GOUTWEED_MIN_HEAL }),
                ],
            }),
            {
                name: 'scale-kit',
                keeps: ['Law rune', 'Water rune', 'Dusty key'],
                when: v => choosing(v) && scaleDue(v) && !kitted(v) && !v.lastDone('scale-kit'),
            },
        ),
        phase(
            bank,
            (v: PlanView) => ({
                area: BANK,
                depositAllExcept: ['Law rune', 'Water rune', 'Fire rune', 'Coins'],
                withdraw: [
                    { item: 'Coins', count: APRON_PRICE, upTo: true, fillTo: { items: ['Coins'], count: APRON_PRICE } },
                    ...(canCastVarrock(v)
                        ? [
                              { item: 'Law rune', count: 2, upTo: true, fillTo: { items: ['Law rune'], count: 2 } },
                              { item: 'Water rune', count: 2, upTo: true, fillTo: { items: ['Water rune'], count: 2 } },
                              { item: 'Fire rune', count: 1, upTo: true, fillTo: { items: ['Fire rune'], count: 1 } },
                          ]
                        : []),
                ],
            }),
            { name: 'apron-kit', when: v => apronDue(v) && !scaleDue(v) && !v.lastDone('apron-kit') },
        ),
        phase(
            bank,
            (v: PlanView) => ({
                area: BANK,
                depositAllExcept: [],
                withdraw: apronTrip(v) && !apronOn(v) ? [{ item: APRON, count: 1, upTo: true }] : [],
            }),
            {
                name: 'grass-kit',
                when: v => choosing(v) && !scaleDue(v) && grassDue(v) && !v.lastDone('grass-kit'),
            },
        ),
        phase(
            bank,
            (v: PlanView) => {
                const law = Math.min(27, deficit(v, 'wine') + 1);
                return {
                    area: BANK,
                    depositAllExcept: ['Law rune', 'Water rune'],
                    withdraw: [
                        { item: 'Law rune', count: law, upTo: true, fillTo: { items: ['Law rune'], count: law } },
                        { item: 'Water rune', count: 1, upTo: true, fillTo: { items: ['Water rune'], count: 1 } },
                    ],
                };
            },
            {
                name: 'wine-kit',
                when: v => choosing(v) && !scaleDue(v) && !grassDue(v) && wineDue(v) && !v.lastDone('wine-kit'),
            },
        ),
        phase(items, { unequip: [NOT_STAFF] }, { name: 'berry-strip', when: v => berryTripNext(v) && overdressed(v) }),
        phase(
            bank,
            v => ({
                area: BANK,
                depositAllExcept: [],
                withdraw: takeFish(v, fishForHp(v, BERRY_HP, GOUTWEED_MIN_HEAL), { minHeal: GOUTWEED_MIN_HEAL }),
            }),
            {
                name: 'berry-kit',
                when: v => berryTripNext(v) && !v.lastDone('berry-kit'),
            },
        ),
        phase(
            bank,
            (v: PlanView) => ({
                area: BANK,
                depositAllExcept: [],
                withdraw: missing(v, piece => banked(v, piece)).map(item => ({ item, count: 1, upTo: true })),
            }),
            {
                name: 'rearm-kit',
                when: v => choosing(v) && !berriesDue(v) && armourOff(v) && v.count('no-armour') === 0,
            },
        ),
        // The goutweed restock and the way back north, once no other leg is due.
        trip(
            'restock',
            (v, base) => choosing(v) && !scaleDue(v) && !grassDue(v) && !wineDue(v) && !berriesDue(v) && base,
        ),
        trip('to-trollheim', (v, base) => atRest(v) && cargo(v) === 0 && hpFrac(v) >= TRIP_HP && base),
    ],
    // Air runes are not carried: the worn staff stands in for them.
    kit: [{ item: STAFF }],
    bankNeeds: [
        { item: 'Law rune', count: 3 },
        { item: 'Water rune', count: 1, optional: true },
        { item: 'Fire rune', count: 2 },
        GOUTWEED_FOOD_NEED,
        // the Vials of the whole way; without coins it pours its own potions out
        { item: 'Coins', count: 3000, optional: true },
        { item: 'Dusty key' },
    ],
});
