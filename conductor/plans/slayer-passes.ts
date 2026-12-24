// The Kalphite tasks' Shantay passes for the record route to Slayer 99 (routes/skill-slayer.ts), bought while slayer-food's
// kebabs have the bot at the Al Kharid bank: slayer-supplies would fetch them from East Ardougne and go on to Yanille from here,
// about 300 ticks (slyrec3, 2026-12-24).
import { place } from '@conductor/lib/places';
import { ROPES } from '@conductor/plans/lib/ironman';
import { stockPlan } from '@conductor/plans/lib/stock';

export default stockPlan(
    'slayer-passes',
    `Bank ${ROPES} Shantay passes at Al Kharid for the Kalphite tasks`,
    [
        {
            item: 'Shantay pass',
            count: () => ROPES,
            npc: 'Shantay',
            at: { x: 3304, z: 3123 },
            stock: ROPES,
            price: 10,
            stackable: true,
        },
    ],
    place('bank:al-kharid-bank').area(5),
);
