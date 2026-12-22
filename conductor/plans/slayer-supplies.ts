// A Rope and a Shantay pass are used up on every trip into the Kalphite Lair, and the Slayer plans never buy them: bank a
// few of each first. Ropes are Aemad's stock in East Ardougne, passes Shantay's (5 gp). The teleports' runes come with
// the first Magic Guild visit (plans/guild-runes-ironman.ts); what the Herblore part left short of them is bought here.
import { ROPES, SLAYER_LAWS, SLAYER_RUNES } from '@conductor/plans/lib/ironman';
import type { PlanView } from '@conductor/lib/plan';
import { stockPlan } from '@conductor/plans/lib/stock';

export default stockPlan(
    'slayer-supplies',
    `Bank ${ROPES} Ropes and ${ROPES} Shantay passes for Kalphite tasks, and the runes of the teleports`,
    [
        { item: 'Rope', count: () => ROPES, npc: 'Aemad', at: { x: 2614, z: 3293 }, stock: ROPES, price: 40 },
        { item: 'Shantay pass', count: () => ROPES, npc: 'Shantay', at: { x: 3304, z: 3123 }, stock: ROPES, price: 10 },
        // bought for the start only: a mid-block restock is for the Ropes and passes
        ...Object.entries({ 'Law rune': SLAYER_LAWS, ...SLAYER_RUNES }).map(([item, block]) => ({
            item,
            count: (v: PlanView) => (v.level('Slayer') >= 2 ? 0 : block),
            npc: 'Magic Store owner',
            at: { x: 2595, z: 3088, level: 1 },
            stock: block,
            price: item === 'Law rune' ? 400 : 30,
            stackable: true,
            // Yanille bank: from East Ardougne the walk to the Guild's upper floor finds no way by itself
            via: { x: 2612, z: 3093 },
        })),
    ],
);
