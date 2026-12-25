// Food, read from the server's own content: what a bite heals and what a pack slot of it holds, the food every stock check
// counts, which bite to take when hurt and which to give up for a slot. A stock is counted in HP, not in one kind. Which to
// take is an intent (lib/intents.ts): `foodOf`, the strongest first, where pack slots limit the trip (fights, Slayer,
// goutweed); `leastFood`, the weakest that will do, elsewhere, which leaves the strong ones for the fights.
import { readConfigs } from '../../wiki/world/sources/configs';
import { readDbrows } from '../../wiki/world/sources/dbrows';
import { readFoods } from '../../wiki/world/model/items';
import type { Intent } from './intents';
import type { PlanView } from './plan';
import { exactName } from './util';

/** Bought at Al Kharid for a coin (plans/kebab-stock.ts). */
export const KEBAB = 'Kebab';
/**
 * The average bite of a kebab at 99 Hitpoints: 10.8 measured over 188, 11.1 by kebab.rs2's rolls (less at lower levels,
 * about 8.6 at 70). One in ten heals nothing or costs up to 4; ten in a row healed 76 at the worst, 109 on average.
 */
export const KEBAB_HEAL = 10.8;

export interface FoodData {
    name: string;
    /** Hitpoints a bite heals, on average. */
    heals: number;
    /** Hitpoints a bite cannot fall short of: a kebab's is rolled, so none. */
    sure: number;
    /** Hitpoints a pack slot of it is sure to hold, all its bites together (a cake has three). */
    fills: number;
}
let foods: ReadonlyMap<string, FoodData> | undefined;
/** Everything with an Eat option that heals, by lower-case display name; of two items of one name the worse one counts. */
export function gameFoods(): ReadonlyMap<string, FoodData> {
    if (foods) return foods;
    const heals = readFoods(readDbrows());
    const objs = readConfigs('obj');
    const out = new Map<string, FoodData>([
        [KEBAB.toLowerCase(), { name: KEBAB, heals: KEBAB_HEAL, sure: 0, fills: 0 }],
    ]);
    const slot = (obj: string | undefined): number => {
        const next = objs.get(obj ?? '')?.param?.find(p => p.startsWith(`${NEXT_BITE},`));
        return obj && heals.has(obj) ? heals.get(obj)! + slot(next?.slice(NEXT_BITE.length + 1)) : 0;
    };
    for (const [obj, sure] of heals) {
        const c = objs.get(obj);
        const name = c?.name?.[0];
        if (
            !name ||
            !sure ||
            !/^eat$/i.test(c.iop1?.[0] ?? '') ||
            (out.get(name.toLowerCase())?.sure ?? Infinity) <= sure
        )
            continue;
        out.set(name.toLowerCase(), { name, heals: sure, sure, fills: slot(obj) });
    }
    return (foods = out);
}
/** The obj param that names what is left of an item after a bite. */
const NEXT_BITE = 'next_obj_stage';
const dataOf = (name: string) => gameFoods().get(name.toLowerCase());

/** The hitpoints one bite of the food of that display name heals (a kebab's average), 0 for what is no food. */
export const foodHeal = (name: string): number => dataOf(name)?.heals ?? 0;
/** The hitpoints a bite cannot fall short of. */
export const sureHeal = (name: string): number => dataOf(name)?.sure ?? 0;

/** Their bite only hurts: Nightshade for 15, a Rock cake for 4 (quest_itwatchtower). */
const HURTS = /^(nightshade|rock cake)$/i;
/**
 * Whether eating it can save anyone. What heals a single Hitpoint (Cabbage, Equa leaves, a Pot of cream) is in a pack only for
 * a quest. What the table does not list (snails, a slimey eel) heals by its own script and counts.
 */
export const feeds = (name: string): boolean => foodHeal(name) !== 1 && !HURTS.test(name);

/**
 * The least a bite of what is packed, topped up with or eaten for room heals. Under it is food a quest asks for (Bread,
 * the pies, cake) and scraps: eaten only when Hitpoints are low and nothing else is held.
 */
const LEAST_HEAL = 7;
/** Food whose bite is sure to heal `minHeal`, the pack slot that holds the most first (a kebab, last, only at 0). */
export const foodOf = (minHeal = 0): Intent => ({
    best: 'food',
    where: { heals: { min: LEAST_HEAL }, ...(minHeal > 0 && { sure: { min: minHeal } }) },
});
/** The same, the least of it first: for where a strong one would be wasted. */
export const leastFood = (minHeal = 0): Intent => ({ ...foodOf(minHeal), by: { low: 'fills' } });
/** The least food whose slot holds `fills` Hitpoints, however small its bites (a Cake's three): for where an eat costs no tick. */
export const slotFood = (fills: number): Intent => ({
    best: 'food',
    where: { fills: { min: fills } },
    by: { low: 'fills' },
});
/**
 * What an ordinary leg packs: Swordfish, Sharks only when those are out, and with neither what heals less, the most of it
 * first. Not Trout, which Death Plateau takes. What fills a bank for the quests counts the same fish (`PLAIN_FOODS`).
 */
export const PLAIN_FOOD: Intent = { ...foodOf(9), by: { low: 'fills', from: 14 } };
/** The names `foodOf(minHeal)` means, in its order. */
export const fishHealing = (minHeal = 0): string[] =>
    [...gameFoods().values()]
        .filter(f => f.heals >= LEAST_HEAL && f.sure >= minHeal)
        .toSorted((a, b) => b.fills - a.fills)
        .map(f => f.name);
/** The names of PLAIN_FOOD. */
export const PLAIN_FOODS: readonly string[] = fishHealing(9);
/** Every food counted and packed, and the food fights eat. */
export const FOODS: readonly string[] = fishHealing();
/** The fish the account catches and keeps, strongest bite first (food.test.ts checks the order against `foodHeal`). */
export const FISH = ['Shark', 'Swordfish', 'Lobster', 'Tuna', 'Salmon', 'Trout'] as const;
export type Fish = (typeof FISH)[number];
/** Matches the food of `kinds` by whole name. */
export const fishPattern = (kinds: readonly string[] = FOODS): RegExp =>
    new RegExp(`^(${kinds.map(f => exactName(f).source.slice(1, -1)).join('|')})$`, 'i');

/** What is left for last when hurt: a kebab, whose bite may heal nothing, and after it food a quest may ask for. */
const lateness = (name: string) => (foodHeal(name) < LEAST_HEAL ? 2 : sureHeal(name) === 0 ? 1 : 0);
/** The food to eat of that held with `missing` Hitpoints gone: the bite that mends the most of them, the smallest that does. */
export function nextBite<T extends { name: string }>(held: readonly T[], missing: number): T | undefined {
    const mends = (i: T) => Math.min(sureHeal(i.name), missing);
    return held.toSorted(
        (a, b) => lateness(a.name) - lateness(b.name) || mends(b) - mends(a) || sureHeal(a.name) - sureHeal(b.name),
    )[0];
}
/** The food to give up for its pack slot: a kebab first, the best last. */
export const leastBite = <T extends { name: string }>(held: readonly T[]): T | undefined =>
    held.toSorted((a, b) => sureHeal(a.name) - sureHeal(b.name))[0];

/** The cooked Trout Death Plateau's Tenzing takes: not for eating until the quest is done (nothing later catches Trout). */
export const DEATH_TROUT = 10;
export const reservedFood = (v: Pick<PlanView, 'questDone'>, f: string) =>
    f === 'Trout' && !v.questDone('death') ? DEATH_TROUT : isQuestMeal(f) && !v.questDone('regicide') ? 1 : 0;

/**
 * A meal carried for somebody else, which no guard and no task eats: the rabbit for the guard at Regicide's catapult. It
 * mends 5, and a new one costs the way home to a range.
 */
export const isQuestMeal = (name: string): boolean => /^cooked rabbit$/i.test(name);

/** Banked fish of the kind that may be eaten; 0 while the bank has not been seen. */
export const bankedFish = (v: PlanView, f: string) => Math.max(0, (v.bank(f) ?? 0) - reservedFood(v, f));
/** The same of all the food an intent means; undefined while the bank has not been seen. */
export const bankedFood = (v: PlanView, food: Intent) => {
    const n = v.bank(food);
    return n && n - Math.min(v.bank('Trout') ?? 0, reservedFood(v, 'Trout'));
};
const hp = (kinds: readonly string[], n: (f: string) => number) =>
    kinds.reduce((sum, f) => sum + n(f) * foodHeal(f), 0);
/** Fish of `kinds` in the pack. */
export const packFish = (v: PlanView, kinds: readonly string[] = FOODS) => kinds.reduce((n, f) => n + v.inv(f), 0);
export const packHp = (v: PlanView, kinds: readonly string[] = FOODS) => hp(kinds, f => v.inv(f));
export const bankHp = (v: PlanView, kinds: readonly string[] = FOODS) => hp(kinds, f => bankedFish(v, f));
export const ownedHp = (v: PlanView, kinds: readonly string[] = FOODS) => packHp(v, kinds) + bankHp(v, kinds);

export interface TakeOptions {
    /** Which end of the list to take first. */
    first?: 'strong' | 'weak';
    /** Only food sure to heal at least this. */
    minHeal?: number;
}

/** Withdraw entries of a bank phase that bring the pack up to `count` food, never taking the reserved Trout. */
export function takeFish(v: PlanView, count: number, { first = 'strong', minHeal = 0 }: TakeOptions = {}) {
    const trout = reservedFood(v, 'Trout');
    const fill = first === 'strong' ? foodOf(minHeal) : leastFood(minHeal);
    return [{ fill, count, ...(trout > 0 && { leave: [{ item: 'Trout', count: trout }] }) }];
}

/** The HP that the strongest `slots` food of the pack and the bank heal, of those healing at least `minHeal`. */
export function bestLoadHp(v: PlanView, slots: number, minHeal = 0): number {
    let [left, got] = [slots, 0];
    for (const f of fishHealing(minHeal)) {
        const n = Math.max(0, Math.min(left, v.inv(f) + bankedFish(v, f)));
        got += n * foodHeal(f);
        left -= n;
    }
    return got;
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
