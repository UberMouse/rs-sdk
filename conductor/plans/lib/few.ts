// What stays in the pack at a bank visit, with a number to everything. A name kept without one has no end: the pack an
// earlier leg filled with it stays full, each visit finds no slot, and the plan ends or goes round for good.
import { type Intent, isIntent, toKeep } from '@conductor/lib/intents';
import type { PlanView } from '@conductor/lib/plan';
import { type BankSpec, topUp } from '@conductor/plans/lib/phases';

const slotsOf = (v: PlanView, name: string) => v.state.inventory.filter(i => i.name === name).length;

/**
 * `keep`, of each no more slots than `most` says (one without a word there; a stack is one): of what there is too much all is
 * banked and the right number fetched again. `take` is what the visit fetches besides. For a name an ordinary thing shares
 * with a quest's own, leave it out of `keep` and take the quest's by its `ids`.
 */
export const few = (
    v: PlanView,
    keep: readonly (string | Intent)[],
    most: Readonly<Record<string, number>> = {},
    take: NonNullable<BankSpec['take']> = [],
): BankSpec => {
    const over = keep.filter(k => {
        const name = isIntent(k) ? toKeep(k, v) : k;
        return name !== undefined && slotsOf(v, name) > (most[name] ?? 1);
    });
    return {
        keep: keep.filter(k => !over.includes(k)),
        take: [...over.map(k => (isIntent(k) ? k : topUp(k, most[k] ?? 1))), ...take],
    };
};
