// The one food list: what a bite heals (from the server's own content) and the fish every stock check counts and every
// eater eats. A stock is counted in HP, not in one kind. Which to take: where pack slots limit the trip (fights, Slayer,
// goutweed) the strongest first, elsewhere (pickpocketing) the weakest, which leaves the strong ones for the fights.
import { readConfigs } from '../../wiki/world/sources/configs';
import { readDbrows } from '../../wiki/world/sources/dbrows';
import { readFoods } from '../../wiki/world/model/items';
import type { PlanView } from './plan';

let heals: Map<string, number> | undefined;

/** The hitpoints one of the food of that display name heals (consume_normal.dbrow), 0 for an item with no such row. */
export function foodHeal(name: string): number {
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

/** The fish healing at least `minHeal` a bite, strongest first. */
export const fishHealing = (minHeal: number): Fish[] => FISH.filter(f => foodHeal(f) >= minHeal);
/** Matches the fish of `kinds` by whole name. */
export const fishPattern = (kinds: readonly Fish[] = FISH): RegExp => new RegExp(`^(${kinds.join('|')})$`, 'i');

/** The cooked Trout Death Plateau's Tenzing takes: not for eating until the quest is done (nothing later catches Trout). */
export const DEATH_TROUT = 10;
const reserved = (v: PlanView, f: Fish) => (f === 'Trout' && !v.questDone('death') ? DEATH_TROUT : 0);

/** Banked fish of the kind that may be eaten; 0 while the bank has not been seen. */
export const bankedFish = (v: PlanView, f: Fish) => Math.max(0, (v.bank(f) ?? 0) - reserved(v, f));
const hp = (kinds: readonly Fish[], n: (f: Fish) => number) => kinds.reduce((sum, f) => sum + n(f) * foodHeal(f), 0);
/** Fish of `kinds` in the pack. */
export const packFish = (v: PlanView, kinds: readonly Fish[] = FISH) => kinds.reduce((n, f) => n + v.inv(f), 0);
export const packHp = (v: PlanView, kinds: readonly Fish[] = FISH) => hp(kinds, f => v.inv(f));
export const bankHp = (v: PlanView, kinds: readonly Fish[] = FISH) => hp(kinds, f => bankedFish(v, f));
export const ownedHp = (v: PlanView, kinds: readonly Fish[] = FISH) => packHp(v, kinds) + bankHp(v, kinds);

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
        const most = reserved(v, f) > 0 ? Math.min(count, bankedFish(v, f)) : count;
        return most > 0 ? [{ item: f, count: most, upTo: true, fillTo: { items: [...FISH], count } }] : [];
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
    return got >= want ? count : count + Math.ceil((want - got) / foodHeal(kinds.at(-1)!));
}
