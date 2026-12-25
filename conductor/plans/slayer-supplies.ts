// A Rope and a Shantay pass are used up on every trip into the Kalphite Lair, and the Slayer plans never buy them: bank a
// few of each first. Ropes are Aemad's stock in East Ardougne, passes Shantay's (5 gp). The teleports' runes are bought
// here, with Law runes over the block's own for the Runecraft loop (plans/lib/ironman.ts SLAYER_VISIT_LAWS).
import { amuletWool, ROPES, SLAYER_RUNES, SLAYER_VISIT_LAWS } from '@conductor/plans/lib/ironman';
import { AEMAD } from '@conductor/plans/lib/shelves';
import { guildRune, ROPE, SHANTAY_PASS } from '@conductor/plans/lib/slayer-wares';
import { stockPlan } from '@conductor/plans/lib/stock';

export default stockPlan(
    'slayer-supplies',
    `Bank ${ROPES} Ropes and ${ROPES} Shantay passes for Kalphite tasks, and the runes of the teleports`,
    [
        // enough: 5 Kalphite trips; the restock in the middle of the block gets more
        { ...ROPE, least: 1, enough: 5 },
        { ...SHANTAY_PASS, least: 1 },
        // bought for the start only: a mid-block restock is for the Ropes and passes
        ...Object.entries({ 'Law rune': SLAYER_VISIT_LAWS, ...SLAYER_RUNES }).map(([item, block]) =>
            guildRune(item, block, v => (v.level('Slayer') >= 2 ? 0 : block)),
        ),
        // strings the Amulet of power (plans/power-amulet.ts); last, so that its failure
        // keeps nothing else from being bought
        {
            item: 'Ball of wool',
            count: amuletWool,
            npc: AEMAD.npc,
            at: AEMAD.at,
            stock: 1,
            price: 10,
            least: 1,
            asCoinsReach: true,
        },
    ],
);
