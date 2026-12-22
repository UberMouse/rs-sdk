// A Rope and a Shantay pass are used up on every trip into the Kalphite Lair, and the Slayer plans never buy them: bank a
// few of each first. Ropes are Aemad's stock in East Ardougne, passes Shantay's (5 gp). The teleports' Law runes come with
// the first Magic Guild visit (plans/guild-runes-ironman.ts); what the Herblore part left short of them is bought here.
import { ROPES, SLAYER_LAWS } from '@conductor/plans/lib/ironman';
import { stockPlan } from '@conductor/plans/lib/stock';

export default stockPlan(
    'slayer-supplies',
    `Bank ${ROPES} Ropes and ${ROPES} Shantay passes for Kalphite tasks, and ${SLAYER_LAWS} Law runes for teleports`,
    [
        { item: 'Rope', count: () => ROPES, npc: 'Aemad', at: { x: 2614, z: 3293 }, stock: ROPES, price: 40 },
        { item: 'Shantay pass', count: () => ROPES, npc: 'Shantay', at: { x: 3304, z: 3123 }, stock: ROPES, price: 10 },
        {
            item: 'Law rune',
            // bought for the start only: a mid-block restock is for the Ropes and passes
            count: v => (v.level('Slayer') >= 2 ? 0 : SLAYER_LAWS),
            npc: 'Magic Store owner',
            at: { x: 2595, z: 3088, level: 1 },
            stock: SLAYER_LAWS,
            price: 400,
            stackable: true,
            // Yanille bank: from East Ardougne the walk to the Guild's upper floor finds no way by itself
            via: { x: 2612, z: 3093 },
        },
    ],
);
