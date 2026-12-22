// Men in Lumbridge to Thieving 25, then bank, shrimps in Al Kharid and Al-Kharid warriors to Thieving 40 and 660 coins.
import { isAttacked } from '@conductor/lib/interrupts';
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { flee } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import cooking from '@conductor/tasks/cooking';
import fishing from '@conductor/tasks/fishing';
import items from '@conductor/tasks/items';
import thieving from '@conductor/tasks/thieving';

const food = ['Shrimps', 'Bread'];
// Coins the fresh account needs after Thieving 40: the Steel scimitar (400), the steel axe (200), the fly rod (5) and
// the Al Kharid toll (10 gp each way, twice) for melee40 and tools-food: 645, with a margin. Measured 2026-12-21:
// Thieving 40 alone leaves 371 coins, which left tools-food's buy-rod with 3. 700 cost a second fish-and-cook trip with
// 695 held (385 ticks, 2026-12-22). The route's leg ends on the same number.
export const COINS_AFTER = 660;
const robbed = (v: PlanView) => v.level('Thieving') >= 40 && v.inv('Coins') >= COINS_AFTER;
// tools-food, two legs on, requires these; netting and cooking the food trains them.
export const fed = (v: PlanView) => v.level('Fishing') >= 20 && v.level('Cooking') >= 25;
const enough = (v: PlanView) => robbed(v) && fed(v);
const NET_MAX_FAILS = 8;
const alKharidBank = place('bank:al-kharid-bank');
const { x: bankX, z: bankZ } = alKharidBank.stand;
const kept = ['Coins', 'Small fishing net', 'Bronze axe', 'Bronze pickaxe', 'Tinderbox', 'Shrimps', 'Bread'];

export default definePlan({
    name: 'thieving-40',
    description: 'Men to Thieving 25, bank, net+cook shrimps at Al Kharid, warriors to Thieving 40 and 660 coins held',
    until: enough,
    phases: [
        // A level 14 scorpion at the river fails a `net` run: walk off to the bank before netting again. (A run refused
        // under attack at its start is the plan runner's to get out of.)
        flee(
            'flee-scorpion',
            { x: bankX, z: bankZ },
            v =>
                (v.last?.phase === 'net' || v.last?.phase === 'flee-scorpion') &&
                v.last.status === 'failed' &&
                isAttacked(v.state),
            { onFail: 'retry', maxFails: 3 },
            { tolerance: 3 },
        ),
        // The net catches anchovies too, which nothing here or later eats: dropped, or they fill the pack.
        phase(items, v => ({ drop: [{ item: '^Raw anchovies$', count: v.inv('Raw anchovies') }] }), {
            name: 'drop-anchovies',
            when: v => v.inv('Raw anchovies') > 0,
        }),
        phase(
            thieving,
            { npc: 'Al-Kharid warrior', area: { x: 3292, z: 3172, radius: 11 }, food },
            {
                name: 'warriors',
                when: v => v.level('Thieving') >= 25 && v.runs('bank') > 0 && v.inv('Shrimps') >= 8 && !robbed(v),
                until: v => robbed(v) || (v.inv('Shrimps') === 0 && v.inv('Bread') === 0),
            },
        ),
        phase(
            cooking,
            { food: 'Raw shrimps', area: { x: 3271, z: 3180, radius: 6 }, dropBurnt: true },
            { when: v => v.inv('Raw shrimps') >= 10 || (v.full && v.inv('Raw shrimps') > 0) },
        ),
        phase(
            fishing,
            // All five tiles the two spots hop between (wiki/resources/fishing-spot/saltfish.md): with the north two only,
            // the bot waited 790 ticks while a spot stood at (3276,3140) (2026-12-22), and past 700 ticks the run fails.
            { method: 'net', area: { x: 3273, z: 3143, radius: 11 }, onFull: 'stop' },
            {
                name: 'net',
                when: v =>
                    v.level('Thieving') >= 25 && v.runs('bank') > 0 && (v.inv('Shrimps') < 8 || (robbed(v) && !fed(v))),
                until: v => v.inv('Raw shrimps') >= 14,
                // A level 14 scorpion roams the river bank and lives by the south spot: a run it breaks up is tried again (after
                // `flee-scorpion`). With little food it can win several in a row, each keeping the shrimps netted and HP
                // growing back before the next.
                onFail: 'retry',
                maxFails: NET_MAX_FAILS,
            },
        ),
        phase(
            bank,
            { area: alKharidBank.area(5), depositAllExcept: kept },
            { name: 'bank', when: v => v.level('Thieving') >= 25 && v.runs('bank') === 0 },
        ),
        phase(
            thieving,
            { npc: 'Man', area: { x: 3222, z: 3218, radius: 15 }, food },
            {
                name: 'men',
                when: v => v.level('Thieving') < 25,
                until: v => v.level('Thieving') >= 25,
            },
        ),
    ],
});
