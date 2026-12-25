// What the fresh Iron Man route's later parts (conductor/routes/ironman-6..9) still need, read from a plan view. The
// plans that gather or buy something and the route legs that wait on them share these, so their untils agree.
import { bankedFish, fishHealing, fishPattern, foodHeal, ownedHp, packFish } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { AMULET } from '@conductor/lib/slayer/rules';
import { armourFor } from '@conductor/plans/lib/weapon';
import { findSkill } from '@conductor/lib/util';
import { MAX_XP, xpForLevel } from '@conductor/lib/xp';
import { exact } from '@conductor/lib/intents';

export const xpOf = (v: PlanView, skill: string) => findSkill(v.state, skill)?.experience ?? 0;
/** Banked, as last seen; nothing while the bank has not been. */
export const banked = (v: PlanView, item: string) => v.bank(item) ?? 0;
/** Pack plus bank. */
export const owned = (v: PlanView, item: string) => v.inv(item) + banked(v, item);

/** Herbi Flax's diary: its last page starts Shades of Mort'ton, which is what a Serum 207 asks for. */
export const DIARY = 'Diary';
export const diaryRead = (v: PlanView) => v.quest('mortton') !== 'none';

/**
 * Banked fish HP part 5's food-stock leg stops at: what follows it in that part ate 950 HP on the Ranged dragons
 * (conductor5) and 800 for under half of prayer-99's XP (about 1,600 for the lot), and the Dusty key's Jailer ~100.
 */
export const IRONMAN_HP = 2800;

// --- The Magic Guild's rune store, Yanille ---
export const GUILD_STORE = { x: 2595, z: 3088, level: 1 };
/** One buy entry: a buy call has a 150-tick deadline. */
const BUY_ENTRY = 200;
/**
 * `count` of `item` as buy entries, each short enough for one buy call. A shelf that runs short (others buy there too)
 * gives what it has: `minCount` 0.
 */
export const buyEntries = (item: string, count: number) =>
    Array.from({ length: Math.ceil(count / BUY_ENTRY) }, (_, i) => ({
        item,
        count: Math.min(BUY_ENTRY, count - i * BUY_ENTRY),
        minCount: 0,
    }));

// --- Entrana glass and the yews ---
/** Buckets entrana-glass takes. */
export const BUCKET_STOCK = 8;
/** Empty ones and ones full of sand: entrana-glass counts both. */
export const bucketsOwned = (v: PlanView) => owned(v, 'Bucket') + owned(v, 'Bucket of sand');
/** A Yew longbow cut and strung. */
const XP_PER_BOW = 3750;
/**
 * Yew longbows the route makes from Fletching 70: the ones that reach 99 and no more. A bow past that takes about 47
 * ticks for some 700 coins, under the knights' 17.3 coins a tick (conductor/docs/route-342k.md).
 */
export const YEW_BOWS = Math.ceil((xpForLevel(99) - xpForLevel(70)) / XP_PER_BOW);
/** The Fletching XP `bows` made since 70 end at: they are counted by XP, which spending the coins does not undo. */
export const yewXp = (bows: number) => xpForLevel(70) + bows * XP_PER_BOW;
const YEW_XP = yewXp(YEW_BOWS);
/** Nature runes for the bows still to make, one a bow. */
export const yewNatures = (v: PlanView) =>
    Math.min(YEW_BOWS, Math.max(0, Math.ceil((YEW_XP - xpOf(v, 'Fletching')) / XP_PER_BOW)));
/** The nth unit (from 0) a full rune store sells: each adds 1% of base, to six times base. */
export const runePrice = (base: number, n: number) => Math.floor((base * (1000 + Math.min(5000, 10 * n))) / 1000);
/** What an emptied shelf asks of an item's base cost (runePrice at its top). */
export const EMPTY_SHELF = 6;
/** A Nature rune's base cost (server/content skill_magic/configs/runes.obj). */
const NATURE_COST = 20;
/**
 * Natures of part 6's bought at the yews' visit as well: part 6 takes about 1,120 and the store holds 1,000, which others
 * buy from too.
 */
export const EARLY_NATURES = 200;
/**
 * The Nature runes to hold after the yews' visit: one a bow still to make and EARLY_NATURES, or as many as the coins
 * reach when they are short of it (the store's price after what is held, which this visit bought). Bows without a rune
 * are banked.
 */
export function yewNaturesAffordable(v: PlanView): number {
    const want = yewNatures(v) + (magicSmithingDone(v) ? 0 : EARLY_NATURES);
    let held = owned(v, 'Nature rune');
    let coins = owned(v, 'Coins');
    while (held < want && coins >= runePrice(NATURE_COST, held)) coins -= runePrice(NATURE_COST, held++);
    return Math.min(want, held);
}
/**
 * The bows' Natures the route cannot do without: from about this many the yews' coins reach knight-coins' target with
 * nothing left for the knights. Each one short is a bow not alched, 768 coins they earn in its place (some 46 ticks).
 */
export const BOW_NATURES = 187;
/** Of those, how many are neither held nor banked, for the bows still to make. */
export const bowNaturesShort = (v: PlanView) =>
    Math.max(0, Math.min(BOW_NATURES, yewNatures(v)) - owned(v, 'Nature rune'));
/** What a High Alchemy takes without a Staff of fire. */
const ALCH_FIRES = 5;
/** Fire runes still short for the bows to make, for an account with no Staff of fire: 0 with one. */
export const yewFiresShort = (v: PlanView) =>
    owned(v, 'Staff of fire') + v.worn('Staff of fire') > 0
        ? 0
        : Math.max(0, ALCH_FIRES * yewNatures(v) - owned(v, 'Fire rune'));
export const PESTLE = 'Pestle and mortar';
/** None held, and none in a bank that has been seen. */
export const noPestle = (v: PlanView) => v.inv(PESTLE) === 0 && v.bank(PESTLE) === 0;
/** The coal an Adamantite bar takes. */
export const AXE_COAL = 6;

// --- Magic and Smithing: superheating iron ore ---
export const MAGIC_PER_CAST = 1325;
/** Smithing XP one ore is worth, smelted by the cast and forged into platebodies. */
const SMITHING_PER_ORE = 937.5;
/** Spare ore: the superheat plan withdraws 25 a visit. */
const ORE_MARGIN = 30;
export const magicSmithingDone = (v: PlanView) => v.level('Magic') >= 99 && v.level('Smithing') >= 99;
/**
 * Iron ore still to superheat (held or banked ore counts towards it). Bars not forged yet count as forged: else a restart
 * between the casts and the anvil finds ore and natures short, and the route goes back to mine and steal for them.
 */
export function oreNeed(v: PlanView): number {
    if (magicSmithingDone(v)) return 0;
    const casts = Math.ceil((MAX_XP - Math.max(xpOf(v, 'Magic'), xpForLevel(66))) / MAGIC_PER_CAST);
    const forged = Math.ceil((MAX_XP - xpOf(v, 'Smithing')) / SMITHING_PER_ORE) - owned(v, 'Iron bar');
    return Math.max(0, casts, forged) + ORE_MARGIN;
}
/** Iron bars a platebody takes, and spare Nature runes over one a cast and one a platebody alched. */
const BARS_PER_PLATE = 5;
export const SPARE_NATURES = 10;
/** Natures for the casts, and for high-alching the platebodies they make (336 coins each: more than the rune's top price). */
export const naturesWanted = (v: PlanView) =>
    magicSmithingDone(v) ? 0 : oreNeed(v) + Math.ceil(oreNeed(v) / BARS_PER_PLATE) + SPARE_NATURES;

/** Smithing XP of an ore made a bar, by the cast or the furnace, and of the platebody five bars make. */
const BAR_XP = 312.5;
const PLATE_XP = 3125;
/** Platebodies to Smithing 99, counting what making their missing bars gives. */
export function platesLeft(v: PlanView): number {
    if (v.level('Smithing') >= 99) return 0;
    const short = MAX_XP - xpOf(v, 'Smithing');
    const bars = owned(v, 'Iron bar');
    let plates = 0;
    while (plates * PLATE_XP + Math.max(0, plates * BARS_PER_PLATE - bars) * BAR_XP < short) plates++;
    return plates;
}
/** Iron bars still to make for Smithing 99. */
export const barsShort = (v: PlanView) => Math.max(0, platesLeft(v) * BARS_PER_PLATE - owned(v, 'Iron bar'));
/**
 * Natures part 9's last visit buys: one a bar, none for the platebodies, whose coins buy nothing there any more, or one a
 * cast Magic is short of after Runecraft's teleports. What the shelf has not, plans/magic-casts.ts and the furnace make up for.
 */
export const naturesRest = (v: PlanView) =>
    Math.max(barsShort(v), Math.ceil(Math.max(0, MAX_XP - xpOf(v, 'Magic')) / MAGIC_PER_CAST));

// --- Herblore: plans/goutweed-potions.ts ---
export const herbloreDone = (v: PlanView) => v.level('Herblore') >= 99;
/**
 * Under the levels the goutweed walk asks for (plans/goutweed.ts). The ghasts give the Hitpoints: an account that lost its
 * Druid pouch, or came out of them a level short, leaves all of Herblore to part 9, after Slayer.
 */
export const belowGoutweed = (v: PlanView) => v.level('Hitpoints') < 85 || v.level('Defence') < 85;
/** A Troll General's hits (up to about 38) and the 3 ticks an eat costs: nothing under Tuna for the goutweed walk. */
export const GOUTWEED_MIN_HEAL = 10;
/** The fish a goutweed trip eats, strongest first. */
export const GOUTWEED_EATEN = fishHealing(GOUTWEED_MIN_HEAL);
/**
 * Fish HP a goutweed trip (plans/goutweed.ts) takes. A trip of 24 costs about 90 hp (the knockouts and the trolls on the
 * walk in): under this the hp drifts down trip by trip until a fill ends early.
 */
export const GOUTWEED_TRIP_HP = 84;
/** The trip's `bankNeeds` entry: as many fish as cover the trip even when all are the weakest eaten. */
export const GOUTWEED_FOOD_NEED = {
    item: fishPattern(GOUTWEED_EATEN),
    count: Math.ceil(GOUTWEED_TRIP_HP / foodHeal(GOUTWEED_EATEN.at(-1)!)),
    label: 'fish healing 10 or more',
};
/** Fish a goutweed trip eats, pack plus bank. */
export const goutweedFish = (v: PlanView) =>
    GOUTWEED_EATEN.reduce((n, f) => n + bankedFish(v, f), packFish(v, GOUTWEED_EATEN));
/** A trip's fish are held or banked, by HP and by the `bankNeeds` count. */
export const goutweedTripOwned = (v: PlanView) =>
    ownedHp(v, GOUTWEED_EATEN) >= GOUTWEED_TRIP_HP && goutweedFish(v) >= GOUTWEED_FOOD_NEED.count;
/** The HP that makes any mix of the fish meet a trip's `bankNeeds` count. */
export const TRIP_ANY_MIX = GOUTWEED_FOOD_NEED.count * foodHeal(GOUTWEED_EATEN[0]!);
/**
 * Fish HP the goutweed trips still to make eat: 2,400 from Herblore 46, less nearer 99 (the faster goutweed plan's run;
 * 3.3 a thousand XP leaves a margin).
 * Never under the HP that makes any mix of the fish meet the `bankNeeds` count.
 */
export const goutweedHp = (v: PlanView) => {
    if (herbloreDone(v)) return 0;
    return Math.max(TRIP_ANY_MIX, Math.min(2400, Math.ceil((MAX_XP - xpOf(v, 'Herblore')) / 300) + 100));
};

// --- Slayer ---
/** Ropes and Shantay passes banked for the Kalphite tasks (one of each a trip). */
export const ROPES = 20;
/**
 * Law runes held after each Magic Guild visit. The store's price rises 1% of base for each rune it is short, and one rune
 * comes back in 300 ticks, so the route's purchases are spread about evenly over its visits
 * (test/routes-ironman-ledger.test.ts). Herblore casts HERBLORE_LAWS of them, the Slayer block SLAYER_LAWS and Runecraft
 * RC_LAWS_WITH_ALTAR. A visit earlier than the runes are needed buys for the later ones.
 */
export const YEW_KIT_LAWS = 100;
/**
 * About the trips to the Law altar on Entrana that the Runecraft loop makes for its own Law runes (plan body-runecraft,
 * from Runecraft 54; 23 runes and 310 ticks a trip). 0 buys them all: the purchase below and the knights' target follow.
 */
export const LAW_TRIPS: number = 24;
/** Law runes bought for Runecraft with the altar: enough to reach its trips. */
const RC_LAWS_WITH_ALTAR = 40;
/** Law runes Herblore casts up to Slayer, with room: 68 to 83 were cast without the Ardougne trips, 76 and 81 with them. */
const HERBLORE_LAWS = 110;
/** Herblore's, and the walks of the troll quests before it. */
export const GUILD_LAWS = HERBLORE_LAWS + (LAW_TRIPS ? 40 : 240);
/**
 * The melee weapon the route buys, and what it costs (`coins`: with one of the shelf's two sold): the part 5 knight target (plans/knight-coins.ts), the
 * ledger test and the plan that buys it read this. The fights take any weapon of Attack 60; docs/slayer-rate.md says why it is the dagger.
 */
export const MELEE_WEAPON = { name: exact('Dragon dagger', 'docs/slayer-rate.md'), price: 30_000, coins: 30_300 };
/** For the trolls: part 4's set (waterfall-armour) or better, which the glass, magic and prayer legs leave banked. */
export const ARMOUR = armourFor('troll_champion');
/**
 * Law runes the block's teleports cast, with room: UberBot3 cast 79 from 1 to 99 (2026-12-25), three runs before it 49 to 80.
 * Without any, a walk is taken instead, some 170 ticks more.
 */
export const SLAYER_LAWS = 90;
/** Of them, what the block is worth waiting for at a sold-out shelf, and then making (plans/own-laws.ts). */
export const SLAYER_LAWS_WAITED = 60;
/**
 * Of the runes slayer-supplies bought, the share that still counts as bought: teleports are cast while Slayer is still 1,
 * and a restart there must not walk back to the Guild for the few spent.
 */
export const KEPT_AT_SLAYER_1 = 0.75;
/**
 * For part 9's Herblore, which casts home from Sanfew only while it has 40 (goutweed-potions SPARE_LAW), and else runs: some
 * 53 ticks a trip, usually three. The block has left as few as 36. They cost about 800 coins; more would cost the ledger's.
 */
export const HERBLORE_HOME_LAWS = 15;
/** The block's, Herblore's after it, and 320 of Runecraft's: what the block leaves banked counts towards rc-runes. */
export const SLAYER_VISIT_LAWS = SLAYER_LAWS + HERBLORE_HOME_LAWS + (LAW_TRIPS ? RC_LAWS_WITH_ALTAR : 320);
/**
 * The other runes of the block's teleports, and 10 Earth for the amulet's enchant (plans/power-amulet.ts). Air: c6fresh1 used
 * 205 for 735,670 of the block's 998,458 XP, so about 280 for all of it. That is one run scaled up, hence 60 more: they cost
 * about 300 coins, running short a trip to Aubury in the middle of the block (lib/slayer/runes.ts). The Guild's own stock is 3,000.
 */
export const SLAYER_RUNES = { 'Air rune': 340, 'Earth rune': 50, 'Water rune': 14, 'Fire rune': 40 } as const;
/** Balls of wool the block's start wants: one, to string the Amulet of power (plans/power-amulet.ts), until it is made. */
export const amuletWool = (v: PlanView) =>
    v.level('Slayer') >= 2 ||
    v.worn(AMULET) + owned(v, AMULET) > 0 ||
    owned(v, exact('Diamond amulet', 'the Amulet of power is enchanted from it')) > 0
        ? 0
        : 1;
const meleeDone = (v: PlanView) => ['Attack', 'Strength', 'Defence', 'Hitpoints'].every(s => v.level(s) >= 99);
export const slayerDone = (v: PlanView) => v.level('Slayer') >= 99 && meleeDone(v);
/**
 * Food HP for the whole Slayer block. c6fresh1's ate 1,887 by its saves: 933 to make room for loot, 615 in two crawler tasks without
 * a cure, some 340 else (its recordings). With the cures and `roomFood` about 540 are left, a Kurask task's 100 with them (modelled:
 * no whole block was played so). The rest is margin for a hard draw of tasks: 100 HP of kebabs cost about 18 ticks, a food trip in
 * the middle of the block 615.
 */
export const SLAYER_FOOD_HP = 1_400;
export const slayerHp = (v: PlanView) => (slayerDone(v) ? 0 : SLAYER_FOOD_HP);

// --- Runecraft: the teleport loop (plans/body-runecraft.ts) ---
/** XP of a trip of 24 essence at the body altar, and the law, water and air runes each. */
const XP_PER_TRIP = 4500;
const RUNES_PER_TRIP = 3;
export const runecraftDone = (v: PlanView) => v.level('Runecraft') >= 99;
const SPARE_TRIPS = 3;
/** Of `runecraftRunes`, what may be gone before the first trip has paid any XP. */
export const SPARE_CASTS = SPARE_TRIPS * RUNES_PER_TRIP;
/** Runes of each kind for the trips left: the two air trips, and a few casts to get to the loop. */
export const runecraftRunes = (v: PlanView) =>
    runecraftDone(v) ? 0 : (Math.ceil((MAX_XP - xpOf(v, 'Runecraft')) / XP_PER_TRIP) + SPARE_TRIPS) * RUNES_PER_TRIP;

/** The Law runes of the Runecraft loop still to buy: all of them, or with the altar's trips only the way to them. */
export const runecraftLaws = (v: PlanView) =>
    LAW_TRIPS ? Math.min(RC_LAWS_WITH_ALTAR, runecraftRunes(v)) : runecraftRunes(v);

// --- What a leg's walks leave of the teleport runes for the later legs' casts (lib/route.ts LegSpec.spells) ---
/** Herblore's: a storeroom trip is a Trollheim (2 Law, 2 Fire) and two Falador casts (1 Law, 1 Water each). */
export const forHerblore = (v: PlanView): Record<string, number> =>
    herbloreDone(v)
        ? {}
        : { 'Law rune': HERBLORE_LAWS, 'Water rune': HERBLORE_LAWS / 2, 'Fire rune': HERBLORE_LAWS / 2 };
/** The Slayer block's, less a few casts. */
export const forSlayer = (v: PlanView): Record<string, number> =>
    slayerDone(v)
        ? {}
        : {
              'Law rune': SLAYER_LAWS_WAITED,
              ...Object.fromEntries(
                  Object.entries(SLAYER_RUNES).map(([rune, n]) => [rune, Math.ceil(n * KEPT_AT_SLAYER_1)]),
              ),
          };
/** The Law runes of the Runecraft loop, bought with Slayer's. */
export const forRunecraft = (v: PlanView): Record<string, number> => ({ 'Law rune': runecraftLaws(v) });
