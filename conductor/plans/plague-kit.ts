// Everything Plague City takes in the pack: a Rope, four empty Buckets (each general store stocks two), a Bucket of milk
// and Chocolate dust (Heckel Funch, Grand Tree upstairs), and a Snape grass (ground spawn). What the bank holds is
// fetched first; the rest of the pack is banked. The route owns it all by then: the groceries and the quest's
// Dwellberries from gnome-errands, the grass from the Port Sarim landing (part 3), the buckets for the glass and the
// waterfall's rope. Berries not banked are left to the quest, which picks them. What the next leg takes from a bank stays in the pack: the
// teleport runes and Lost City's knife and axe.
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { definePlan, type Phase, phase, type PlanView } from '@conductor/lib/plan';
import { bankAt, topUp, upTo } from '@conductor/plans/lib/phases';
import { owned } from '@conductor/plans/lib/ironman';
import { DWELLBERRIES } from '@conductor/plans/lib/named';
import { takeRunes } from '@conductor/plans/lib/rune-kit';
import { takeTreeKit, TREE_KIT } from '@conductor/plans/knife-prep';
import pickup from '@conductor/tasks/pickup';
import { shopping } from '@conductor/plans/lib/shelves';

/** What the quest takes, by exact name, and how many. */
export const PLAGUE_KIT: Record<string, number> = {
    Rope: 1,
    Bucket: 4,
    'Bucket of milk': 1,
    'Chocolate dust': 1,
    'Snape grass': 1,
};
const short = (v: PlanView, item: string) => Math.max(0, PLAGUE_KIT[item]! - v.inv(item));
export const plagueKitHeld = (v: PlanView) => Object.keys(PLAGUE_KIT).every(i => short(v, i) === 0);
/** Asked for from the bank, never fetched here. */
const BANKED = [DWELLBERRIES];
const GRASS = 'Snape grass';
/** One Snape grass off its own spawn tiles: another player's drop beside them is left. */
export const PICK_GRASS = {
    area: { x: 2906, z: 3296, radius: 5 },
    items: [{ item: GRASS, count: 1, tiles: ITEM_SPAWNS[GRASS] }],
    maxWaitTicks: 225,
    ignoreAttackers: true,
};
const AEMAD = { x: 2614, z: 3293 };
const funch = { x: 2493, z: 3488, level: 1 };
const coins = (v: PlanView) => v.coins >= 200;

export default definePlan({
    name: 'plague-kit',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description: 'Rope, 4 Buckets, Bucket of milk, Chocolate dust and Snape grass into the pack for Plague City',
    until: plagueKitHeld,
    progress: v =>
        Object.keys(PLAGUE_KIT)
            .map(i => v.inv(i))
            .join('|'),
    phases: [
        bankAt(
            'fetch',
            undefined,
            {
                keep: ['Coins', ...Object.keys(PLAGUE_KIT), ...BANKED, ...TELEPORT_KIT, ...TREE_KIT],
                take: [
                    upTo('Coins', 1000),
                    ...Object.entries(PLAGUE_KIT).map(([item, n]) => ({
                        ...upTo(item, n),
                        fillTo: { items: [item], count: n },
                    })),
                    ...BANKED.map(item => topUp(item, 1)),
                    ...takeRunes,
                    ...takeTreeKit,
                ],
            },
            v => v.runs('fetch') === 0,
            // only what the bank happens to hold: the phases below buy and pick up the rest
            { optionalItems: [...Object.keys(PLAGUE_KIT), ...BANKED, ...TELEPORT_KIT, 'Knife'] },
        ),
        ...kitShopping(short),
    ],
});

/**
 * Buys or picks what is short of the kit, by `lacks`, where `at` holds: here, and in the quest
 * for what a bank did not hold (its phases named `kit-`).
 */
export function kitShopping(
    lacks: (v: PlanView, item: string) => number,
    at: (v: PlanView) => boolean = () => true,
    prefix = '',
): Phase[] {
    const groceries = (v: PlanView) => lacks(v, 'Bucket of milk') > 0 || lacks(v, 'Chocolate dust') > 0;
    const ropeless = (v: PlanView) => lacks(v, 'Rope') > 0 && owned(v, 'Rope') < 1;
    return [
        // two on each store's shelf, one back in 100 ticks: the second store is asked for the rest
        shopping(
            v => ({
                npc: 'Shop keeper',
                at: { x: 3218, z: 3413 },
                buy: [{ item: 'Bucket', count: Math.max(1, lacks(v, 'Bucket')) }],
            }),
            {
                name: `${prefix}buckets`,
                when: v => at(v) && coins(v) && lacks(v, 'Bucket') > 0,
                obtains: ['Bucket'],
                onFail: 'retry',
                maxFails: 3,
            },
            v => (groceries(v) ? funch : ropeless(v) ? AEMAD : PICK_GRASS.area),
        ),
        shopping(
            v => ({
                npc: 'Heckel Funch',
                at: funch,
                buy: ['Bucket of milk', 'Chocolate dust']
                    .filter(i => lacks(v, i) > 0)
                    .map(item => ({ item, count: 1 })),
            }),
            {
                name: `${prefix}groceries`,
                when: v => at(v) && coins(v) && groceries(v),
                obtains: ['Bucket of milk', 'Chocolate dust'],
            },
        ),
        shopping(
            { npc: 'Aemad', at: AEMAD, buy: [{ item: 'Rope', count: 1 }] },
            { name: `${prefix}rope`, when: v => at(v) && coins(v) && ropeless(v) },
        ),
        phase(pickup, PICK_GRASS, { name: `${prefix}snape`, when: v => at(v) && lacks(v, GRASS) > 0 }),
    ];
}
