// Cook's Assistant (server/content/scripts/quests/quest_cook, general_use/scripts/windmills.rs2, npc/scripts/cow_milking.rs2):
// Cook (start) -> egg (farm ground spawn), empty bucket and pot (General Store) ->
// milk the bucket on a cow -> grain from the wheat field, into the Lumbridge mill hopper (level 2), Hopper controls,
// take the flour with the pot from the Flour bin (level 0) -> Cook (hand in).
// Phases are chosen from held items, the quest tab and where the bot stands; the mill steps that fail when their
// stage is not reached (empty hopper, empty bin) use onFail 'continue' so the neighbouring step gets the turn.
import {
    all,
    any,
    begun,
    buy,
    floor,
    get,
    inv,
    not,
    one,
    op,
    questSteps,
    started,
    talk,
    task,
    use,
    who,
} from '@conductor/plans/lib/quest-steps';
import { nearSpot } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';
import pick from '@conductor/tasks/pick';
import shop from '@conductor/tasks/shop';

const ID = 'cook';
const cook = who(/Cook/, [3209, 3215, 3, 0]); // unanchored, as the plan always matched it
const MILL = { x: 3166, z: 3306 };
const STORE = { x: 3212, z: 3247 };

const potEmpty = all('Pot', '!Pot of flour');
const needsShop = any(all('!Pot', '!Pot of flour'), all('!Bucket', '!Bucket of milk'));
const coins = inv('Coins');

export default questSteps(ID, {
    name: 'cooks-assistant',
    description:
        "Cook's Assistant: Cook, egg + bucket + pot (ground spawns), milk the bucket on a cow, grain into the Lumbridge mill and flour into the pot, hand in.",
    fails: { skip: 8 },
    // The quest tab and the three ingredients fetched.
    flags: { egg: 'Egg', milk: 'Bucket of milk', flour: 'Pot of flour' },
    steps: [
        talk('hand-in', cook, [started(ID), 'Egg', 'Bucket of milk', 'Pot of flour']),
        use('grain-in-hopper', 'Grain', 'Hopper', [3166, 3306, 3, 2], 'Grain'),
        op('operate', 'Hopper controls', 'Operate', [3166, 3306, 3, 2], [potEmpty, floor(2)], {
            expect: 'slides down the chute',
        }),
        use(
            'take-flour',
            'Pot',
            'Flour bin',
            [3166, 3309, 2, 0],
            [potEmpty, '!Grain', any(floor(2), v => nearSpot(v, MILL, 5, 0))],
        ),
        task(
            'milk',
            interact,
            {
                target: 'npc',
                name: '^cow$',
                use: { item: '^bucket$' },
                expect: 'you milk the cow',
                at: { x: 3253, z: 3270, tolerance: 3 },
            },
            ['Bucket', '!Bucket of milk'],
        ),
        task('grain', pick, { loc: 'Wheat', item: 'Grain', count: 1, area: { x: 3158, z: 3298, radius: 8 } }, [
            potEmpty,
            '!Grain',
        ]),
        talk('cook-start', cook, not(begun(ID)), { bare: true, ch: ["What's wrong", "Yes, I'll help you"] }),
        // The pot and the bucket lie on blocked tiles (kitchen counter, farm), which pickup skips as unreachable:
        // buy them at the Lumbridge General Store, selling a few Salmon first when the bot has no coins.
        task('sell-salmon', shop, { npc: 'Shop keeper', at: STORE, sell: [{ item: 'Salmon', count: 3 }] }, [
            needsShop,
            coins.lt(10),
        ]),
        buy('buy-pot', 'Shop keeper', STORE, one('Pot'), ['!Pot', '!Pot of flour', coins.ge(10)]),
        buy('buy-bucket', 'Shop keeper', STORE, one('Bucket'), ['!Bucket', '!Bucket of milk', coins.ge(10)]),
        get('egg', [3227, 3298, 6], [{ item: 'Egg', count: 1 }], '!Egg'),
    ],
});
