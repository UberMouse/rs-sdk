// What a purchase costs at a shelf others have bought from.
import type { PlanView } from '@conductor/lib/plan';
import { costAt } from '@conductor/lib/shop-stock';

export interface Need {
    item: string;
    /** How many to hold in the pack in all. */
    count: number;
}

const missing = (v: PlanView, n: Need) => Math.max(0, n.count - v.inv(n.item));

/**
 * The coins that what is still missing of `needs` costs at `at`, by its shelf as last seen. `unseen` is what one never seen
 * is taken to hold: full by default, for a purse that has to be earned; 0 for what a full bank gives.
 */
export const supplyCost = (v: PlanView, needs: readonly Need[], at: { title: string }, unseen = Infinity): number =>
    needs.reduce(
        (sum, n) => sum + costAt(at.title, n.item, missing(v, n), v.shelf(at.title, n.item)?.count ?? unseen),
        0,
    );
