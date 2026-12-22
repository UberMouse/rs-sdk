// Lost City's tools: a Knife and any axe for the leprechaun's tree, from the bank. Only a bank without a Knife sends the
// bot to Shantay's shop at the Shantay Pass (6 gp, no pass needed at the stall).
import { AXE } from '@conductor/lib/intents';
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { bankAt, buy, one, upTo } from '@conductor/plans/lib/phases';

/** A Knife, and an axe when one is banked: without one the quest fetches it itself. */
export const treeKitHeld = (v: PlanView) => v.inv('Knife') > 0 && (v.held(AXE) > 0 || !v.bank(AXE));

export default definePlan({
    name: 'knife-prep',
    spells: true,
    description: "Lost City's Knife and axe from the bank, or the Knife from the Shantay Pass shop.",
    until: treeKitHeld,
    progress: v => [v.inv('Knife'), v.held(AXE)].join('|'),
    phases: [
        bankAt('fetch', undefined, { take: [upTo('Coins', 20), upTo('Knife', 1), AXE] }, v => v.runs('fetch') === 0, {
            optionalItems: ['Coins', 'Knife'],
        }),
        buy('shop-knife', 'Shantay', { x: 3304, z: 3123 }, one('Knife'), v => v.inv('Knife') === 0, { maxFails: 3 }),
    ],
});
