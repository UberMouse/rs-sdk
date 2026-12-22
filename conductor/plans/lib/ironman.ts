// What the fresh Iron Man route's later parts (conductor/routes/ironman-6..9) still need, read from a plan view. The
// plans that gather or buy something and the route legs that wait on them share these, so their untils agree.
import type { PlanView } from '@conductor/lib/plan';
import { findSkill } from '@conductor/lib/util';
import { MAX_XP, xpForLevel } from '@conductor/lib/xp';
import { FOOD } from '@conductor/lib/slayer/rules';

export const xpOf = (v: PlanView, skill: string) => findSkill(v.state, skill)?.experience ?? 0;
/** Pack plus bank (the bank as last seen; nothing while it has not been). */
export const owned = (v: PlanView, item: string) => v.inv(item) + (v.bank(item) ?? 0);

// --- Magic and Smithing: superheating iron ore ---
const MAGIC_PER_CAST = 1325;
/** Smithing XP one ore is worth (smelted by the cast, forged into platebodies), a little under the measured. */
const SMITHING_PER_ORE = 850;
/** Spare ore: the superheat plan withdraws 25 a visit, and the estimate has no other margin. */
const ORE_MARGIN = 60;
export const magicSmithingDone = (v: PlanView) => v.level('Magic') >= 99 && v.level('Smithing') >= 99;
/** Iron ore still to superheat (held or banked ore counts towards it). */
export function oreNeed(v: PlanView): number {
    if (magicSmithingDone(v)) return 0;
    const casts = Math.ceil((MAX_XP - Math.max(xpOf(v, 'Magic'), xpForLevel(66))) / MAGIC_PER_CAST);
    const forged = Math.ceil((MAX_XP - xpOf(v, 'Smithing')) / SMITHING_PER_ORE);
    return Math.max(0, casts, forged) + ORE_MARGIN;
}
/** Natures for the casts, and for high-alching the platebodies they make. */
export const NATURES_FOR_ALCH = 170;
export const naturesWanted = (v: PlanView) => (magicSmithingDone(v) ? 0 : oreNeed(v) + NATURES_FOR_ALCH);

// --- Herblore: plans/goutweed-potions.ts ---
export const herbloreDone = (v: PlanView) => v.level('Herblore') >= 99;
/** Swordfish the goutweed trips still to make eat (the plan eats no other fish): 200 from Herblore 46, less nearer 99. */
export const goutweedFish = (v: PlanView) =>
    herbloreDone(v) ? 0 : Math.min(200, Math.ceil((MAX_XP - xpOf(v, 'Herblore')) / 5000) + 20);

// --- Slayer ---
/** Ropes and Shantay passes banked for the Kalphite tasks (one of each a trip). */
export const ROPES = 20;
/** Law runes banked for the block's teleports (conductor/docs/route-joint.md); without them the legs take twice as long. */
export const SLAYER_LAWS = 100;
export const meleeDone = (v: PlanView) => ['Attack', 'Strength', 'Defence', 'Hitpoints'].every(s => v.level(s) >= 99);
export const slayerDone = (v: PlanView) => v.level('Slayer') >= 99 && meleeDone(v);
/** Fish for the Slayer block still ahead: about one per 2,000 Slayer XP (slayer-rate.md: 0.4-0.5 a kill). */
export const slayerFish = (v: PlanView) =>
    slayerDone(v) ? 0 : Math.min(500, Math.ceil((MAX_XP - xpOf(v, 'Slayer')) / 2000) + 30);
export const fishOwned = (v: PlanView) => FOOD.reduce((n, f) => n + owned(v, f), 0);

// --- Runecraft: the teleport loop (plans/body-runecraft.ts) ---
/** XP of a trip of 24 essence at the body altar, and the law, water and air runes each. */
const XP_PER_TRIP = 4500;
const RUNES_PER_TRIP = 3;
export const runecraftDone = (v: PlanView) => v.level('Runecraft') >= 99;
/** Runes of each kind for the trips left: the two air trips, and a few casts to get to the loop. */
export const runecraftRunes = (v: PlanView) =>
    runecraftDone(v) ? 0 : (Math.ceil((MAX_XP - xpOf(v, 'Runecraft')) / XP_PER_TRIP) + 3) * RUNES_PER_TRIP;
