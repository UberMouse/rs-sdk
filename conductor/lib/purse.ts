// The coins a leg may spend and the ones it lacks, by what the route says of them (`PlanView.purse`, lib/route-coins.ts
// pursePlanned): a purchase never takes what a later leg needs, and a leg short of its own need earns it first.
import type { PlanView } from './plan';
import type { Leg, LegSpec } from './route';

/** The name of the prep that earns a leg's coins (lib/route.ts COINS_PREP). */
export const COINS_PREP_NAME = 'leg-coins';
/** The name of the prep that brings the bot off an island or the like before a leg (plans/lib/way-out.ts). */
export const WAY_OUT_PREP_NAME = 'way-out';
/** A leg's specs but the ones any leg may have, for its coins and the way out: what says what the leg itself does and needs. */
export const ownSpecs = (leg: Leg): LegSpec[] => [
    leg,
    ...(leg.prep ?? []).filter(p => p.name !== COINS_PREP_NAME && p.name !== WAY_OUT_PREP_NAME),
];

/** Pack and bank together; a bank not yet seen counts as empty. */
const coinsOwned = (v: PlanView): number => v.coins + (v.bank('Coins') ?? 0);

/**
 * Pack coins the leg may spend: all of them but what the later legs need and the bank does not hold. With the bank not
 * yet seen, the whole pack: a full shelf is not left for coins that may well be banked. `keep`: for a plan that leaves more.
 */
export function spendable(v: PlanView, keep = v.purse.keep): number {
    if (v.bank('Coins') === undefined) return v.coins;
    return Math.max(0, Math.min(v.coins, coinsOwned(v) - keep));
}

/** Coins missing for `cost` with the later legs' kept; of a bank not yet seen neither side is counted. */
export function owedCoins(v: PlanView, cost: number): number {
    const free = v.bank('Coins') === undefined ? v.coins : coinsOwned(v) - v.purse.keep;
    return Math.max(0, cost - free);
}

/** Coins the leg lacks at its start: its own need and the later legs' (0 outside a route). */
export const coinsMissing = (v: PlanView): number => Math.max(0, v.purse.need + v.purse.keep - coinsOwned(v));
