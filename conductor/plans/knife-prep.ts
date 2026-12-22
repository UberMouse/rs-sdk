// Lost City's tools: a Knife and any axe for the leprechaun's tree, from the bank. Only a bank without a Knife sends the
// bot to Shantay's shop at the Shantay Pass (6 gp, no pass needed at the stall).
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { bankAt, buy, one, upTo } from '@conductor/plans/lib/phases';

const AXES = ['Bronze axe', 'Iron axe', 'Steel axe', 'Black axe', 'Mithril axe', 'Adamant axe', 'Rune axe'];
const axes = (v: PlanView) => AXES.reduce((n, a) => n + v.inv(a) + v.worn(a), 0);
const axesBanked = (v: PlanView) => AXES.reduce((n, a) => n + (v.bank(a) ?? 0), 0);
/** A Knife, and an axe when one is banked: without one the quest fetches it itself. */
export const treeKitHeld = (v: PlanView) => v.inv('Knife') > 0 && (axes(v) > 0 || axesBanked(v) === 0);

export default definePlan({
    name: 'knife-prep',
    spells: true,
    description: "Lost City's Knife and axe from the bank, or the Knife from the Shantay Pass shop.",
    until: treeKitHeld,
    progress: v => [v.inv('Knife'), axes(v)].join('|'),
    phases: [
        bankAt(
            'fetch',
            undefined,
            {
                take: [
                    upTo('Coins', 20),
                    upTo('Knife', 1),
                    ...AXES.map(a => ({ ...upTo(a, 1), fillTo: { items: AXES, count: 1 } })),
                ],
            },
            v => v.runs('fetch') === 0,
            { optionalItems: ['Coins', 'Knife', ...AXES] },
        ),
        buy('shop-knife', 'Shantay', { x: 3304, z: 3123 }, one('Knife'), v => v.inv('Knife') === 0, { maxFails: 3 }),
    ],
});
