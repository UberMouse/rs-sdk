// The world as a route's own predicates read it between legs, and what they say where the bank has not been read.
import type { BotWorldState } from '../../sdk/types';
import type { PlanDef, PlanView, Predicate } from './plan';
import { planView, type PlanViewContext } from './plan/view';
import { predicateReads } from './predicate-reads';

/** A plan with no phases: what the route's own view hands planView, so `runs()` of any phase name throws. */
const ROUTE_VIEW_DEF: PlanDef = { name: 'route', phases: [] };

/**
 * The view the route's predicates read between legs: the world now and the bank as the route last saw it open (null
 * before: `bank()` is then undefined), with no phase runs, journal or Slayer task of its own. `counted`: what plans keep
 * counted over their runs (`PlanDef.keptCounts`). `shelves`: as the shops were last seen (lib/shelf-memory.ts).
 */
export function routeView(
    state: BotWorldState,
    bank: ReadonlyMap<string, number> | null,
    purse?: PlanView['purse'],
    counted?: ReadonlyMap<string, number>,
    shelves?: PlanViewContext['shelves'],
): PlanView {
    return planView(state, {
        def: ROUTE_VIEW_DEF,
        summaries: new Map(),
        last: null,
        bank,
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
        ...(purse && { purse }),
        ...(counted && { counted }),
        ...(shelves && { shelves }),
    });
}

/** More of any item than a bank holds: the full side of decide's probe. */
const EVERYTHING = 1e9;

/**
 * A predicate's answer on a view. With the bank unread it is asked about an empty bank and about one holding
 * EVERYTHING: the answer when both agree, else undefined, as it hangs on what the bank holds.
 */
export function decide(p: Predicate, view: PlanView): boolean | undefined {
    if (view.bank('') !== undefined) return !!p(view);
    const empty = !!p({ ...view, bank: () => 0 });
    return empty === !!p({ ...view, bank: () => EVERYTHING }) ? empty : undefined;
}

/** decide, with a throw also undefined. */
export function known(p: Predicate, view: PlanView): boolean | undefined {
    try {
        return decide(p, view);
    } catch {
        return undefined;
    }
}

/** Every PlanView member, so a predicate's source text can be checked for the ones it names. */
const VIEW_KEYS = Object.keys({
    state: 1,
    inv: 1,
    full: 1,
    free: 1,
    bank: 1,
    shelf: 1,
    robbed: 1,
    level: 1,
    quest: 1,
    questDone: 1,
    hp: 1,
    runs: 1,
    timesDone: 1,
    count: 1,
    tally: 1,
    last: 1,
    x: 1,
    z: 1,
    floor: 1,
    within: 1,
    held: 1,
    worn: 1,
    npcs: 1,
    attackedBy: 1,
    locs: 1,
    ground: 1,
    said: 1,
    lastDone: 1,
    lastFailed: 1,
    combatLevel: 1,
    coins: 1,
    purse: 1,
    questStarted: 1,
    journalSays: 1,
    journalText: 1,
    journalAge: 1,
    slayer: 1,
    waitsOut: 1,
    outpaced: 1,
    workedAt: 1,
    crowdAt: 1,
} satisfies Record<keyof PlanView, 1>);

/** The PlanView members a predicate's source text names as words: every branch, but not what a helper reads. */
export const textReads = (f: Predicate): Set<string> => {
    const text = f.toString();
    return new Set(VIEW_KEYS.filter(k => new RegExp(`\\b${k}\\b`).test(text)));
};

/** Whether a predicate reads the bank, by either evidence (routeReadsBank). */
export const predicateReadsBank = (p: Predicate): boolean => predicateReads(p).has('bank') || textReads(p).has('bank');
