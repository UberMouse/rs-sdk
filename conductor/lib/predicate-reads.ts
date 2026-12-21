// What a Predicate reads off its PlanView, found by running it on a recording view. Its own module so lib/route.ts and
// lib/fingerprint.ts both use it without importing each other.
import type { PlanView, Predicate } from './plan';

/** A stand-in for any value a predicate reads off the view: callable, with any property, `n` as a number or string. */
function anything(n: number): unknown {
    const p: unknown = new Proxy(() => {}, {
        get: (_, key) => (key === Symbol.toPrimitive ? () => n : p),
        apply: () => p,
    });
    return p;
}

/** One call of a PlanView member a predicate made: `level('Mining')` is `{ member: 'level', args: ['Mining'] }`. */
export interface PredicateCall {
    member: string;
    args: unknown[];
}

/**
 * The PlanView members a predicate reads and the calls it makes on them, found by running it on a view that records
 * them: each member answers anything (every call and property, compared as a number), once as 0 and once as a large
 * number, so both sides of an `&&` or `||` on a comparison are reached. Catches destructured params and helpers a
 * source-text match would miss; a branch neither run takes is not seen. A throw keeps the reads made before it.
 */
export function predicateCalls(f: Predicate): { reads: Set<string>; calls: PredicateCall[] } {
    const reads = new Set<string>();
    const calls: PredicateCall[] = [];
    for (const n of [0, 1e9]) {
        const v = new Proxy(
            {},
            {
                get(_, key) {
                    if (typeof key !== 'string') return anything(n);
                    reads.add(key);
                    const rest = anything(n);
                    // the member itself records its call's arguments; whatever it returns is anything
                    return new Proxy(() => {}, {
                        get: (_t, k) =>
                            k === Symbol.toPrimitive ? () => n : (rest as Record<PropertyKey, unknown>)[k],
                        apply: (_t, _this, args: unknown[]) => {
                            calls.push({ member: key, args });
                            return rest;
                        },
                    });
                },
            },
        ) as PlanView;
        try {
            f(v);
        } catch {
            // the reads up to the throw are what it reads on this path
        }
    }
    return { reads, calls };
}

/** The PlanView members a predicate reads (predicateCalls). */
export const predicateReads = (f: Predicate): Set<string> => predicateCalls(f).reads;
