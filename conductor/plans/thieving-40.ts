// Men in Lumbridge to Thieving 25, then bank, shrimps in Al Kharid and Al-Kharid warriors to Thieving 40 and 700 coins.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import bank from '@conductor/tasks/bank';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import thieving from '@conductor/tasks/thieving';

const food = ['Shrimps', 'Bread'];
// Coins the fresh account needs after Thieving 40: the Steel scimitar (400), the steel axe (200), the fly rod (5) and
// the Al Kharid toll (10 gp each way, twice) for melee40 and tools-food, with a margin. Measured 2026-12-21: Thieving 40
// alone leaves 371 coins, which left tools-food's buy-rod with 3.
const COINS_AFTER = 700;
const enough = (v: PlanView) => v.level('Thieving') >= 40 && v.inv('Coins') >= COINS_AFTER;
const kept = ['Coins', 'Small fishing net', 'Bronze axe', 'Bronze pickaxe', 'Tinderbox', 'Shrimps', 'Bread'];

export default definePlan({
    name: 'thieving-40',
    description: 'Men to Thieving 25, bank, net+cook shrimps at Al Kharid, warriors to Thieving 40 and 700 coins held',
    until: enough,
    phases: [
        phase(
            thieving,
            { npc: 'Al-Kharid warrior', area: { x: 3292, z: 3172, radius: 6 }, food },
            {
                name: 'warriors',
                when: v => v.level('Thieving') >= 25 && v.runs('bank') > 0 && v.inv('Shrimps') >= 8,
                until: v => enough(v) || (v.inv('Shrimps') === 0 && v.inv('Bread') === 0),
            },
        ),
        phase(
            cooking,
            { food: 'Raw shrimps', area: { x: 3271, z: 3180, radius: 6 } },
            { when: v => v.inv('Raw shrimps') >= 10 || (v.full && v.inv('Raw shrimps') > 0) },
        ),
        phase(
            fishing,
            { method: 'net', area: { x: 3268, z: 3148, radius: 5 }, onFull: 'stop' },
            {
                name: 'net',
                when: v => v.level('Thieving') >= 25 && v.runs('bank') > 0 && v.inv('Shrimps') < 8,
                until: v => v.inv('Raw shrimps') >= 14,
            },
        ),
        phase(
            bank,
            { area: place('bank:al-kharid-bank').area(5), depositAllExcept: kept },
            { name: 'bank', when: v => v.level('Thieving') >= 25 && v.runs('bank') === 0 },
        ),
        phase(
            thieving,
            { npc: 'Man', area: { x: 3222, z: 3218, radius: 6 }, food },
            {
                name: 'men',
                when: v => v.level('Thieving') < 25,
                until: v => v.level('Thieving') >= 25,
            },
        ),
    ],
});
