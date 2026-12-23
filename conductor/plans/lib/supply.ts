// A purchase that says what it needs, for shelves other players buy from too: it takes what is there, looks in the next shop,
// waits at the last counter, and then stops the plan or goes on without. It unfolds into ordinary shop phases. A single
// shop whose item is back within the shop task's own patience needs none of this: `buy` (phases.ts) waits by itself.
import { type Phase, phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { costAt } from '@conductor/lib/shop-stock';
import type { Opts } from '@conductor/plans/lib/phases';
import shop from '@conductor/tasks/shop';

export interface Need {
    item: string;
    /** How many to hold in the pack in all. */
    count: number;
    /** How many will do once every shop has been asked; default `count`. */
    least?: number;
    maxUnitPrice?: number;
}
export interface Shop {
    npc: string;
    /** What it opens as: `v.shelf` and the prices go by it. */
    title: string;
    at: { x: number; z: number; level?: number };
    /** The items of the needs it stocks; default all. */
    stocks?: readonly string[];
}
export interface Supply {
    needs: (v: PlanView) => readonly Need[];
    /** In the order of the walk. All but the last are asked and left; at the last the bot waits. */
    from: readonly Shop[];
    /** Whether the purchase is due at all; it is over once every `count` is held, or every `least` with each shop asked. */
    when: Predicate;
    /** Ticks to wait at the last shop (the shop task's `patience`). */
    patience?: number;
    /** Rounds of all the shops before it is given up; default 1. */
    rounds?: number;
    /**
     * With less than `least` after the last round: 'stop' ends the plan, 'go-on' leaves the need, to the plan's later phases or
     * to a leg that passes the shop later.
     */
    without: 'stop' | 'go-on';
}

const missing = (v: PlanView, n: Need, upTo = n.count) => Math.max(0, upTo - v.inv(n.item));
const wanted = (v: PlanView, { needs }: Supply, at: Shop) =>
    needs(v).filter(n => missing(v, n) > 0 && (at.stocks?.includes(n.item) ?? true));
const enough = (v: PlanView, s: Supply) => s.needs(v).every(n => missing(v, n, n.least ?? n.count) === 0);

const phaseName = (name: string, i: number) => (i === 0 ? name : `${name}-${i + 1}`);
/** The shops that stock something still missing, by their place in `from`, with how often each was asked. */
const open = (name: string, s: Supply, v: PlanView) =>
    s.from.flatMap((at, i) => (wanted(v, s, at).length ? [{ i, runs: v.runs(phaseName(name, i)) }] : []));

export function supply(name: string, s: Supply, opts: Omit<Opts, 'onFail' | 'maxFails'> = {}): Phase[] {
    const { from, rounds = 1 } = s;
    const last = from.length - 1;
    /** The shop whose turn it is: the first asked least often. */
    const turn = (v: PlanView): number | undefined => {
        if (!s.when(v)) return undefined;
        const shops = open(name, s, v);
        const least = Math.min(...shops.map(x => x.runs));
        if (least > 0 && enough(v, s)) return undefined;
        if (least >= rounds && s.without === 'go-on') return undefined;
        return shops.find(x => x.runs === least)?.i;
    };
    return from.map((at, i) =>
        phase(
            shop,
            v => ({
                npc: at.npc,
                at: at.at,
                patience: i === last ? s.patience : 0,
                buy: wanted(v, s, at).map(n => ({
                    item: n.item,
                    count: missing(v, n),
                    // the shops still to come may have the rest
                    minCount: i === last ? missing(v, n, n.least ?? n.count) : 0,
                    ...(n.maxUnitPrice && { maxUnitPrice: n.maxUnitPrice }),
                })),
            }),
            {
                ...opts,
                name: phaseName(name, i),
                when: v => turn(v) === i,
                onFail: 'continue',
                // of the last shop with 'stop', a round short fails the plan
                maxFails: i === last && s.without === 'stop' ? rounds : rounds + 1,
            },
        ),
    );
}

/**
 * The coins that what is still missing of `needs` costs at `at`, by its shelf as last seen. `unseen` is what one never seen
 * is taken to hold: full by default, for a purse that has to be earned; 0 for what a full bank gives.
 */
export const supplyCost = (v: PlanView, needs: readonly Need[], at: Pick<Shop, 'title'>, unseen = Infinity): number =>
    needs.reduce(
        (sum, n) => sum + costAt(at.title, n.item, missing(v, n), v.shelf(at.title, n.item)?.count ?? unseen),
        0,
    );
