// The coins a route's leg may take and has to leave: what each leg states of them (Leg.coins, Leg.spends), and the purse its plan
// is given (`PlanView.purse`, which purse.ts reads).
import type { PlanView, Predicate } from './plan';
import type { Leg } from './route';
import type { Holdings } from './route-needs';
import { known } from './route-view';

/** What `leg` states it needs on this view. */
const statedCoins = (coins: Leg['coins'], view: PlanView): number =>
    Math.max(0, typeof coins === 'function' ? coins(view) : (coins ?? 0));

/**
 * `PlanView.purse` for a run of `leg` on this view: what it states, and the sum of what the other legs still to be done
 * state that live off the same coins, from the last leg that earned (`refills`) to the next that will. Before the one
 * that was to earn for `leg` is done (put off, `--go-on`) nothing is kept: it earns what the others need.
 */
export function pursePlanned(legs: readonly Leg[], leg: Leg, view: PlanView): PlanView['purse'] {
    const at = legs.indexOf(leg);
    const open = (l: Leg) => l.skip === undefined && known(l.until, view) !== true;
    const need = leg.refills ? 0 : statedCoins(leg.coins, view);
    const earner = legs.slice(0, at).findLastIndex(l => l.refills);
    if (earner >= 0 && open(legs[earner]!)) return { need, keep: 0 };
    /** The other of a pair that only one of pays. */
    const covered = (l: Leg) =>
        leg.insteadOf === l.name ||
        leg.name === l.insteadOf ||
        (l.insteadOf !== undefined && legs.some(o => o.name === l.insteadOf && open(o)));
    let keep = 0;
    for (const other of [...legs.slice(earner + 1, at), ...legs.slice(at + 1)]) {
        if ((other.coins === undefined && !other.refills) || !open(other)) continue;
        if (other.refills) break;
        if (!covered(other)) keep += statedCoins(other.coins, view);
    }
    return { need, keep };
}

/**
 * `leg`'s `until` with its own purse (`PlanView.purse`), as pursePlanned has it among `legs`: asked before the leg is played,
 * when the view's purse is still another leg's. Worked out only when the `until` reads it.
 */
export const untilOf =
    (legs: readonly Leg[], leg: Leg): Predicate =>
    v =>
        leg.until({
            ...v,
            get purse() {
                return pursePlanned(legs, leg, v);
            },
        });

/** What a leg takes at most, at emptied shelves. */
const takes = (leg: Leg, view: PlanView): number =>
    leg.refills ? 0 : statedCoins(leg.coins, view) + statedCoins(leg.spends, view);

/**
 * `PlanView.purse.ahead` for a run of `leg`: what it and every other leg still to be done may take, at emptied shelves. Those
 * before it too: put off (`--go-on`), they are played later.
 */
export const coinsAhead = (legs: readonly Leg[], leg: Leg, view: PlanView): number =>
    legs
        .filter(l => l === leg || (l.skip === undefined && known(l.until, view) !== true))
        .reduce((sum, l) => sum + takes(l, view), 0);

/** Whether a leg has the coins it takes and spares the legs before it theirs: then it waits for none of them to earn. */
export const hasItsCoins = (legs: readonly Leg[], leg: Leg, view: PlanView): boolean =>
    takes(leg, view) <= view.coins + (view.bank('Coins') ?? 0) && sparesCoins(legs, leg, view);

/**
 * Whether a leg leaves the legs before it still to be done the coins they cannot do without: those, in order, that pack
 * and bank reach to now. A leg they do not reach to has to earn in any case.
 */
export function sparesCoins(legs: readonly Leg[], leg: Leg, view: PlanView): boolean {
    const held = view.coins + (view.bank('Coins') ?? 0);
    let kept = 0;
    for (const l of legs.slice(0, legs.indexOf(leg))) {
        if (l.skip !== undefined || l.refills || l.name === leg.insteadOf || known(l.until, view) === true) continue;
        const need = statedCoins(l.coins, view);
        if (kept + need > held) break;
        kept += need;
    }
    return kept === 0 || kept + takes(leg, view) <= held;
}

/** The account as `--go-on` asks of it for `leg` (lib/route-needs.ts waitsFor); `legs` are those still to be done, in order. */
export const holdings = (legs: readonly Leg[], leg: Leg, view: PlanView): Holdings => ({
    view,
    coins: hasItsCoins(legs, leg, view),
    spares: sparesCoins(legs, leg, view),
});
