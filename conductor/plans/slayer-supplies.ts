// A Rope and a Shantay pass are used up on every trip into the Kalphite Lair, and the Slayer plans never buy them: bank a
// few of each first. Ropes are Aemad's stock in East Ardougne, passes Shantay's (5 gp). The teleports' runes are bought
// here, with Law runes over the block's own for the Runecraft loop (plans/lib/ironman.ts SLAYER_VISIT_LAWS).
import { amuletWool, ROPES, SLAYER_RUNES, SLAYER_VISIT_LAWS } from '@conductor/plans/lib/ironman';
import type { PlanView } from '@conductor/lib/plan';
import { stockPlan } from '@conductor/plans/lib/stock';

export default stockPlan(
    'slayer-supplies',
    `Bank ${ROPES} Ropes and ${ROPES} Shantay passes for Kalphite tasks, and the runes of the teleports`,
    [
        {
            item: 'Rope',
            count: () => ROPES,
            npc: 'Aemad',
            at: { x: 2614, z: 3293 },
            stock: ROPES,
            price: 40,
            least: 1,
            enough: 5, // Kalphite trips; the restock in the middle of the block gets more
        },
        {
            item: 'Shantay pass',
            count: () => ROPES,
            npc: 'Shantay',
            at: { x: 3304, z: 3123 },
            stock: ROPES,
            price: 10,
            least: 1,
        },
        // bought for the start only: a mid-block restock is for the Ropes and passes
        ...Object.entries({ 'Law rune': SLAYER_VISIT_LAWS, ...SLAYER_RUNES }).map(([item, block]) => ({
            item,
            count: (v: PlanView) => (v.level('Slayer') >= 2 ? 0 : block),
            npc: 'Magic Store owner',
            at: { x: 2595, z: 3088, level: 1 },
            stock: block,
            price: item === 'Law rune' ? 400 : 30,
            stackable: true,
            // Yanille bank: from East Ardougne the walk to the Guild's upper floor finds no way by itself
            via: { x: 2612, z: 3093 },
            asCoinsReach: true as const,
        })),
        // strings the Amulet of power (plans/power-amulet.ts); last, so that its failure
        // keeps nothing else from being bought
        {
            item: 'Ball of wool',
            count: amuletWool,
            npc: 'Aemad',
            at: { x: 2614, z: 3293 },
            stock: 1,
            price: 10,
            least: 1,
            asCoinsReach: true,
        },
    ],
);
