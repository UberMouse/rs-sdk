// slayer-supplies for the record route to Slayer 99 (routes/skill-slayer.ts): the Ropes and passes of the Kalphite tasks and the
// runes this block casts. The maxing route's list (plans/slayer-supplies.ts) also has Herblore's and Runecraft's Law runes, and the
// Earth runes and the wool of an amulet this account does not make.
import type { PlanView } from '@conductor/lib/plan';
import { owned, ROPES, SLAYER_LAWS, SLAYER_RUNES } from '@conductor/plans/lib/ironman';
import { stockPlan } from '@conductor/plans/lib/stock';

/** What the block casts: 64 Law, 238 Air and 30 Earth of what slyrec3 set out with (2026-12-24); 10 of the 50 Earth are the amulet's. */
export const KIT_RUNES = { 'Law rune': SLAYER_LAWS, ...SLAYER_RUNES, 'Earth rune': 40 } as const;
/**
 * Coins no rune is bought with: a new gem (25), the boats (60), Saniboch's fee with what his dungeon asks to be left (1,175) and the
 * Mirror shield at an emptied shelf (5,245). A walk without a rune costs ticks, a task without its fee is a reroll.
 */
export const KEPT_COINS = 7_000;
const priceOf = (rune: string) => (rune === 'Law rune' ? 400 : 30);

/** How many of a rune to end with: the block's, or as many as the coins over KEPT_COINS reach. None once it is under way. */
export const runesWanted = (rune: keyof typeof KIT_RUNES, v: PlanView): number => {
    if (v.level('Slayer') >= 2) return 0;
    const spare = Math.max(0, owned(v, 'Coins') - KEPT_COINS);
    return Math.min(KIT_RUNES[rune], owned(v, rune) + Math.floor(spare / priceOf(rune)));
};

export default stockPlan(
    'slayer-kit',
    `Bank ${ROPES} Ropes and ${ROPES} Shantay passes for Kalphite tasks, and the block's teleport runes, ${KEPT_COINS} coins kept`,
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
        ...(Object.keys(KIT_RUNES) as (keyof typeof KIT_RUNES)[]).map(item => ({
            item,
            count: (v: PlanView) => runesWanted(item, v),
            npc: 'Magic Store owner',
            at: { x: 2595, z: 3088, level: 1 },
            stock: KIT_RUNES[item],
            price: priceOf(item),
            stackable: true,
            // Yanille bank: from East Ardougne the walk to the Guild's upper floor finds no way by itself
            via: { x: 2612, z: 3093 },
            asCoinsReach: true as const,
        })),
    ],
);
