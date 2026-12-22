// The one food list: what a bite heals (from the server's own content) and the food every stock check counts and every
// eater eats. A stock is counted in HP, not in one kind. Which to take: where pack slots limit the trip (fights, Slayer,
// goutweed) the strongest first, elsewhere (pickpocketing) the weakest, which leaves the strong ones for the fights.
// Bought kebabs close the list: their heal is rolled, so they count in HP at its average and never where a trip asks
// for a bite that is sure (`minHeal`).
import { readConfigs } from '../../wiki/world/sources/configs';
import { readDbrows } from '../../wiki/world/sources/dbrows';
import { readFoods } from '../../wiki/world/model/items';
import type { PlanView } from './plan';

let heals: Map<string, number> | undefined;

/** Bought at Al Kharid for a coin (plans/kebab-stock.ts). */
export const KEBAB = 'Kebab';
/**
 * The average bite of a kebab at 99 Hitpoints: 10.8 measured over 188, 11.1 by kebab.rs2's rolls (less at lower levels,
 * about 8.6 at 70). One in ten heals nothing or costs up to 4; ten in a row healed 76 at the worst, 109 on average.
 */
export const KEBAB_HEAL = 10.8;

/**
 * The hitpoints one of the food of that display name heals (consume_normal.dbrow; a kebab's average), 0 for an item
 * with no such row.
 */
export function foodHeal(name: string): number {
    if (name.toLowerCase() === KEBAB.toLowerCase()) return KEBAB_HEAL;
    if (!heals) {
        const byObj = readFoods(readDbrows());
        heals = new Map();
        for (const [obj, c] of readConfigs('obj')) {
            const heal = byObj.get(obj);
            const shown = c.name?.[0]?.toLowerCase();
            if (heal !== undefined && shown && !heals.has(shown)) heals.set(shown, heal);
        }
    }
    return heals.get(name.toLowerCase()) ?? 0;
}

/** The fish the account catches and keeps, strongest bite first (food.test.ts checks the order against `foodHeal`). */
export const FISH = ['Shark', 'Swordfish', 'Lobster', 'Tuna', 'Salmon', 'Trout'] as const;
export type Fish = (typeof FISH)[number];

/**
 * Every food counted and eaten: the fish, then the kebab, so a strongest-first take gets the banked fish before it (a
 * weakest-first one, knight-coins, takes kebabs first, which is fine). `sureFirst` picks what is eaten.
 */
export const FOODS = [...FISH, KEBAB] as const;
export type Food = (typeof FOODS)[number];

/** The hitpoints a bite cannot fall short of: a kebab's is rolled, so none. */
export const sureHeal = (name: string): number => (name.toLowerCase() === KEBAB.toLowerCase() ? 0 : foodHeal(name));
/** The food to eat of that held: the first that is not a kebab, whose bite may heal nothing, else the first. */
export const sureFirst = <T extends { name: string }>(held: readonly T[]): T | undefined =>
    held.find(i => i.name.toLowerCase() !== KEBAB.toLowerCase()) ?? held[0];
/** The food sure to heal at least `minHeal` a bite, in `FOODS` order (all of it at 0). */
export const fishHealing = (minHeal: number): Food[] => FOODS.filter(f => sureHeal(f) >= minHeal);
/** Matches the food of `kinds` by whole name. */
export const fishPattern = (kinds: readonly Food[] = FOODS): RegExp => new RegExp(`^(${kinds.join('|')})$`, 'i');

/** The cooked Trout Death Plateau's Tenzing takes: not for eating until the quest is done (nothing later catches Trout). */
export const DEATH_TROUT = 10;
export const reservedFood = (v: PlanView, f: string) => (f === 'Trout' && !v.questDone('death') ? DEATH_TROUT : 0);

/** Banked fish of the kind that may be eaten; 0 while the bank has not been seen. */
export const bankedFish = (v: PlanView, f: Food) => Math.max(0, (v.bank(f) ?? 0) - reservedFood(v, f));
const hp = (kinds: readonly Food[], n: (f: Food) => number) => kinds.reduce((sum, f) => sum + n(f) * foodHeal(f), 0);
/** Fish of `kinds` in the pack. */
export const packFish = (v: PlanView, kinds: readonly Food[] = FOODS) => kinds.reduce((n, f) => n + v.inv(f), 0);
export const packHp = (v: PlanView, kinds: readonly Food[] = FOODS) => hp(kinds, f => v.inv(f));
export const bankHp = (v: PlanView, kinds: readonly Food[] = FOODS) => hp(kinds, f => bankedFish(v, f));
export const ownedHp = (v: PlanView, kinds: readonly Food[] = FOODS) => packHp(v, kinds) + bankHp(v, kinds);

export interface TakeOptions {
    /** Which end of the list to take first. */
    first?: 'strong' | 'weak';
    /** Only fish healing at least this. */
    minHeal?: number;
}

/**
 * Withdraw entries for a bank phase that bring the pack up to `count` fish (those held of any kind included), whatever
 * mix the bank holds, never taking the reserved Trout. Trout are left alone while reserved and the bank is unseen.
 */
export function takeFish(v: PlanView, count: number, { first = 'strong', minHeal = 0 }: TakeOptions = {}) {
    const strong = fishHealing(minHeal);
    const kinds = first === 'strong' ? strong : strong.toReversed();
    return kinds.flatMap(f => {
        const most = reservedFood(v, f) > 0 ? Math.min(count, bankedFish(v, f)) : count;
        return most > 0 ? [{ item: f, count: most, upTo: true, fillTo: { items: [...FOODS], count } }] : [];
    });
}

/**
 * The fish a pack needs in all to hold `want` HP of those healing at least `minHeal`, the strongest banked ones first
 * (the weakest of them when the bank is unseen or short). Pack fish count as staying: a caller that deposits them
 * first can over-take when the banked ones are weaker (never under-takes).
 */
export function fishForHp(v: PlanView, want: number, minHeal = 0): number {
    const kinds = fishHealing(minHeal);
    let got = packHp(v, kinds);
    let count = packFish(v);
    for (const f of kinds)
        for (let n = bankedFish(v, f); n > 0 && got < want; n--) {
            got += foodHeal(f);
            count++;
        }
    return got >= want ? count : count + Math.ceil((want - got) / Math.min(...kinds.map(foodHeal)));
}
