// What the fresh Iron Man route's later parts (conductor/routes/ironman-6..9) still need, read from a plan view. The
// plans that gather or buy something and the route legs that wait on them share these, so their untils agree.
import { bankedFish, fishHealing, fishPattern, foodHeal, ownedHp, packFish } from '@conductor/lib/food';
import type { PlanView } from '@conductor/lib/plan';
import { findSkill } from '@conductor/lib/util';
import { MAX_XP, xpForLevel } from '@conductor/lib/xp';

export const xpOf = (v: PlanView, skill: string) => findSkill(v.state, skill)?.experience ?? 0;
/** Pack plus bank (the bank as last seen; nothing while it has not been). */
export const owned = (v: PlanView, item: string) => v.inv(item) + (v.bank(item) ?? 0);

/**
 * Banked fish HP part 5's food-stock leg stops at: what follows it in that part ate 950 HP on the Ranged dragons
 * (conductor5) and 800 for under half of prayer-99's XP (about 1,600 for the lot), and the Dusty key's Jailer ~100.
 */
export const IRONMAN_HP = 2800;

// --- Magic and Smithing: superheating iron ore ---
const MAGIC_PER_CAST = 1325;
/** Smithing XP one ore is worth (smelted by the cast, forged into platebodies), a little under the measured. */
const SMITHING_PER_ORE = 850;
/** Spare ore: the superheat plan withdraws 25 a visit, and the estimate has no other margin. */
const ORE_MARGIN = 60;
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
/** Natures for the casts, and for high-alching the platebodies they make. */
export const NATURES_FOR_ALCH = 170;
export const naturesWanted = (v: PlanView) => (magicSmithingDone(v) ? 0 : oreNeed(v) + NATURES_FOR_ALCH);

// --- Herblore: plans/goutweed-potions.ts ---
export const herbloreDone = (v: PlanView) => v.level('Herblore') >= 99;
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
/**
 * Fish HP the goutweed trips still to make eat: 3,400 from Herblore 46, less nearer 99. Measured (conductor4w1's
 * goutweed-potions run, 2026-12-22): 1,876 HP eaten for 691k Herblore XP, 2.7 a thousand; 3.3 leaves a margin.
 * Never under the HP that makes any mix of the fish meet the `bankNeeds` count.
 */
export const goutweedHp = (v: PlanView) => {
    if (herbloreDone(v)) return 0;
    const floor = GOUTWEED_FOOD_NEED.count * foodHeal(GOUTWEED_EATEN[0]!);
    return Math.max(floor, Math.min(3400, Math.ceil((MAX_XP - xpOf(v, 'Herblore')) / 300) + 100));
};

// --- Slayer ---
/** Ropes and Shantay passes banked for the Kalphite tasks (one of each a trip). */
export const ROPES = 20;
/** Law runes banked for the block's teleports (conductor/docs/route-joint.md); without them the legs take twice as long. */
export const SLAYER_LAWS = 200;
/** The other runes of the block's teleports. */
export const SLAYER_RUNES = { 'Air rune': 1000, 'Earth rune': 150, 'Water rune': 80 } as const;
export const meleeDone = (v: PlanView) => ['Attack', 'Strength', 'Defence', 'Hitpoints'].every(s => v.level(s) >= 99);
export const slayerDone = (v: PlanView) => v.level('Slayer') >= 99 && meleeDone(v);
/**
 * Fish HP for the Slayer block still ahead. Measured HP eaten per thousand Slayer XP: 5.1 (conductor4) and 7.4
 * (conductor5); about 6 is taken, and a run that eats more resumes through part 8's slayer-food leg.
 */
export const slayerHp = (v: PlanView) =>
    slayerDone(v) ? 0 : Math.min(6500, Math.ceil((MAX_XP - xpOf(v, 'Slayer')) / 170) + 400);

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
