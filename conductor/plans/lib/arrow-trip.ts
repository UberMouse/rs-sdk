// Arrows for a hunt by bow that has shot its last: with other players about none are picked up again. From wherever the bot is it
// goes to Varrock East for coins and to Lowe for as many as the rest of the hunt shoots, or as the coins pay for. Iron: a Magic
// shortbow hits with it for 74/80 of Steel, and past 500 sold it is 18 coins against 72. Steel only where the Iron runs short.
import { arrowsFor, BOW } from '@conductor/lib/intents';
import { phase, type Phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { costAt } from '@conductor/lib/shop-stock';
import { MAX_XP, xpForLevel } from '@conductor/lib/xp';
import { xpOf } from '@conductor/plans/lib/ironman';
import { IRON_ARROW, STEEL_ARROW } from '@conductor/plans/lib/named';
import { flee, upTo } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import { shopping } from '@conductor/plans/lib/shelves';
import shop from '@conductor/tasks/shop';

const LOWE = { npc: 'Lowe', at: { x: 3232, z: 3423 } };
const LOWES = "Lowe's Archery Emporium";
const VARROCK_BANK = place('bank:varrock-east-bank').area(3);
/** His own stock of Iron and of Steel. */
const SHELF = { [IRON_ARROW]: 1500, [STEEL_ARROW]: 1000 };
type Metal = keyof typeof SHELF;

/** Fewer than this owned are none on the ghasts' side. */
const NONE = 20;
/** A trip for fewer than this is not worth its 450 ticks, nor the walk to the ghasts. */
const LEAST = 100;
/** Ranged XP an arrow gives on a ghast for each Ranged level: 5.9 to 7.2 measured from 50 to 99 with Mithril and Steel (c6fresh2). */
const XP_A_LEVEL = 5;
/** Ranged XP for each Prayer XP: 4,500 a kill to its 750. */
const RANGED_A_PRAYER = 6;

/** What the rest of the hunt shoots, to Ranged or Prayer 99, whichever is first. */
export function arrowsToGo(v: PlanView): number {
    let left = Math.min(MAX_XP - xpOf(v, 'Ranged'), RANGED_A_PRAYER * (MAX_XP - xpOf(v, 'Prayer')));
    let from = xpOf(v, 'Ranged');
    let count = 0;
    for (let level = v.level('Ranged'); level < 99 && left > 0; level++) {
        const here = Math.min(left, xpForLevel(level + 1) - from);
        count += here / (XP_A_LEVEL * level);
        left -= here;
        from += here;
    }
    return Math.ceil(count);
}

/** The most of them, up to `most`, that `coins` pay for from a full shelf. */
function affordable(metal: Metal, coins: number, most: number): number {
    let low = 0;
    let high = Math.min(most, SHELF[metal]);
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (costAt(LOWES, metal, mid) <= coins) low = mid;
        else high = mid - 1;
    }
    return low;
}

/** The coins the later legs can do without, pack and bank. */
const free = (v: PlanView) => Math.max(0, v.coins + (v.bank('Coins') ?? 0) - v.purse.keep);
/** Of the bow's arrows, pack, quiver and bank; undefined while the bank is unread. */
const owned = (v: PlanView): number | undefined => {
    const banked = v.bank(arrowsFor(v));
    return banked === undefined ? undefined : v.held(arrowsFor(v)) + banked;
};
/** What the hunt lacks of its arrows; no trip is for fewer than LEAST, or a last few would take one each. */
const lacks = (v: PlanView) => {
    const count = arrowsToGo(v) - (owned(v) ?? 0);
    return count > 0 ? Math.max(LEAST, count) : 0;
};
/** The Iron a trip is for; 0 where the coins do not pay for one. */
function order(v: PlanView): number {
    const count = affordable(IRON_ARROW, free(v), lacks(v));
    return count >= LEAST ? count : 0;
}
/** The coins to bring for `count`: each at an empty shelf's price, for what others, or the trip before, took off it. */
const purseFor = (v: PlanView, metal: Metal, count: number) => Math.min(free(v), count * costAt(LOWES, metal, 1, 1));
const ironCoins = (v: PlanView) => purseFor(v, IRON_ARROW, order(v));

/** The bow is there and nothing worth the name for it to shoot. */
const dry = (v: PlanView) =>
    v.level('Ranged') < 99 &&
    (owned(v) ?? Infinity) < (v.x < 3400 ? LEAST : NONE) &&
    v.held(BOW) + (v.bank(BOW) ?? 0) > 0;
/** No arrows are left, and the coins buy new ones. */
export const arrowsPayable: Predicate = v => dry(v) && order(v) > 0;

const nearLowe = (v: PlanView) => v.within({ ...LOWE.at, radius: 40 });
const IRON_PHASE = 'lowe-iron';
const STEEL_COINS = 'steel-coins';
const STEEL_PHASE = 'lowe-steel';
/**
 * The most Steel a trip buys, and the coins for it. From a full shelf 400 are 14,184 coins, 404 ticks of earning more than Iron at its
 * dearest; past that a second trip for Iron (450) is cheaper. A shelf at its last price, 72 each, gives 208 for them.
 */
const STEEL_MOST = 400;
const STEEL_COINS_MOST = 15_000;
/** The visit's Iron came short: that run failed, and since then at most the coins for Steel were fetched or Lowe had too few of it. */
const ironShort = (v: PlanView) => v.lastFailed(IRON_PHASE) || v.lastDone(STEEL_COINS) || v.lastFailed(STEEL_PHASE);
/** Less the Steel a shop had some of: the next one is asked for the rest. */
const steelOrder = (v: PlanView): number =>
    ironShort(v) ? affordable(STEEL_ARROW, free(v), Math.min(STEEL_MOST - v.held(STEEL_ARROW), lacks(v))) : 0;
const steelCoins = (v: PlanView) => Math.min(STEEL_COINS_MOST, purseFor(v, STEEL_ARROW, steelOrder(v)));
/** What a leg that hunts by bow takes at most, for Iron or, where that is sold out, Steel: nothing while it has arrows. */
export const arrowCoins = (v: PlanView): number =>
    arrowsPayable(v)
        ? Math.max(ironCoins(v), Math.min(STEEL_COINS_MOST, purseFor(v, STEEL_ARROW, Math.min(STEEL_MOST, lacks(v)))))
        : 0;
/** On the way for arrows: every other phase waits. */
export const fetchingArrows: Predicate = v => arrowsPayable(v) || steelOrder(v) > 0;

/** What one purchase may ask for (MAX_SHOP_ACTION_QUANTITY). */
const A_CALL = 1000;
/** `least` or the run fails; the shelf is not waited for at the counter. */
const buy = (item: Metal, count: number, least: number) => {
    const asked = Math.max(1, count);
    const first = Math.min(asked, A_CALL);
    return {
        ...LOWE,
        buy: [
            { item, count: first, minCount: Math.min(least, first) },
            ...(asked > first ? [{ item, count: asked - first, minCount: 0 }] : []),
        ],
        patience: 0,
    };
};

/** The food goes in too: a hunt with none starts at the bank, where the arrows over a visit's stay. */
const coinsFor = (name: string, keep: readonly string[], coins: (v: PlanView) => number, when: Predicate) =>
    phase(
        bank,
        v => ({
            area: VARROCK_BANK,
            depositAllExcept: [...keep, BOW, arrowsFor(v)],
            withdraw: [upTo('Coins', Math.max(1, coins(v)))],
        }),
        { name, when },
    );

/** The trip, before the plan's other phases; `keep` is what stays in the pack. The way back is the plan's own. */
export const arrowTrip = (keep: readonly string[]): Phase[] => [
    flee('to-varrock', { x: 3254, z: 3420, level: 0 }, v => arrowsPayable(v) && !nearLowe(v), {
        onFail: 'retry',
        maxFails: 3,
    }),
    coinsFor('arrow-coins', keep, ironCoins, v => arrowsPayable(v) && !ironShort(v) && v.coins < ironCoins(v)),
    phase(shop, v => buy(IRON_ARROW, order(v), LEAST), {
        name: IRON_PHASE,
        when: v => arrowsPayable(v) && !ironShort(v),
        // an empty row: the Steel is on the same counter
        onFail: 'continue',
        maxFails: 2,
    }),
    // what the Iron's coins have over is put back: at the counter all that is held may be spent
    coinsFor(
        STEEL_COINS,
        keep,
        steelCoins,
        v => v.lastFailed(IRON_PHASE) && (v.coins < steelCoins(v) || v.coins > STEEL_COINS_MOST),
    ),
    // its failure ends the plan with what was sold out, which the route waits for (lib/restock.ts)
    shopping(v => buy(STEEL_ARROW, steelOrder(v), Math.max(0, LEAST - v.held(arrowsFor(v)))), {
        name: STEEL_PHASE,
        when: v => steelOrder(v) > 0,
        maxFails: 1,
    }),
];
