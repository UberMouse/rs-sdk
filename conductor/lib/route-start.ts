// Which legs a route's run starts with, and whether it has to read the bank to know.
import type { PlanView } from './plan';
import { COINS_PREP_NAME } from './purse';
import type { Leg, RouteDef } from './route';
import { untilOf } from './route-coins';
import { decide, predicateReadsBank } from './route-view';

/** A leg left out of a run, and why. */
export interface SkippedLeg {
    leg: Leg;
    reason: string;
}

export const UNTIL_MET = 'until met';

/**
 * Where a run starts: the first leg whose `until` is unmet (the resume rule), every leg before it skipped (`until met`,
 * or its `skip` reason), and from there on the legs in order. A `skip` leg never counts as unmet. `from` forces the
 * start leg (the conductor's override): the legs before it are skipped `before --from`. A route with every leg met has
 * nothing pending.
 */
export function nextLeg(legs: Leg[], view: PlanView, from?: string): { skipped: SkippedLeg[]; pending: Leg[] } {
    let start: number;
    if (from !== undefined) {
        start = legs.findIndex(l => l.name === from);
        if (start < 0) throw new Error(`no leg "${from}"; legs: ${legs.map(l => l.name).join(', ')}`);
    } else {
        // an until that hangs on an unread bank is not met: runRoute reads the bank before it judges the leg
        start = legs.findIndex(l => l.skip === undefined && decide(untilOf(legs, l), view) !== true);
        if (start < 0) start = legs.length;
    }
    const before = from !== undefined ? `before --from ${from}` : UNTIL_MET;
    const skipped = legs.slice(0, start).map(leg => ({ leg, reason: leg.skip ?? before }));
    return { skipped, pending: legs.slice(start) };
}

/**
 * Whether the `until`, `requires` or a prep's `until` of the leg a run starts with reads the bank: then the bank must be
 * opened once before selection and its record given to runRoute (`RouteDeps.bank`), as `PlanView.bank()` is undefined until
 * it has been seen open. For a later leg runRoute opens it when it comes to it, or when one is put off: a trip there now may
 * cost the toll that the first leg's coins are for. A safety gate, so it takes either evidence: the recorded reads (helpers, destructuring) or the
 * source text (a branch the recording runs do not reach); a false positive only costs a bank open.
 */
export function routeReadsBank(route: RouteDef, view: PlanView, from?: string): boolean {
    const { pending } = nextLeg(route.legs, view, from);
    const first = pending.find(l => l.skip === undefined);
    return first !== undefined && legReadsBank(first);
}

/**
 * Whether a leg's `until`, `enough`, `requires` or a prep's `until` reads the bank. Not the prep that earns its coins: a
 * pack that holds them needs no look at the bank, and one that does not has it opened when that prep is judged.
 */
export const legReadsBank = (l: Leg): boolean =>
    [
        l.until,
        l.enough ?? [],
        l.waitFor ?? [],
        Object.values(l.requires ?? {}),
        (l.prep ?? []).filter(p => p.name !== COINS_PREP_NAME).map(p => p.until),
    ]
        .flat()
        .some(predicateReadsBank);
