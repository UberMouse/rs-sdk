// Cook's Assistant (server/content/scripts/quests/quest_cook, general_use/scripts/windmills.rs2, npc/scripts/cow_milking.rs2):
// Cook (start) -> egg (farm ground spawn), empty bucket and pot (General Store) ->
// milk the bucket on a cow -> grain from the wheat field, into the Lumbridge mill hopper (level 2), Hopper controls,
// take the flour with the pot from the Flour bin (level 0) -> Cook (hand in).
// Phases are chosen from held items, the quest tab and where the bot stands; the mill steps that fail when their
// stage is not reached (empty hopper, empty bin) use onFail 'continue' so the neighbouring step gets the turn.
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, buy, F, interactUse, locOp, one, talkTo } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { lvl as level, nearSpot as near, started } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';
import pick from '@conductor/tasks/pick';
import pickup from '@conductor/tasks/pickup';
import shop from '@conductor/tasks/shop';

const ID = 'cook';
const cook = { npc: 'Cook', at: at(3209, 3215, 3, 0) };
const MILL = { x: 3166, z: 3306 };
const STORE = { x: 3212, z: 3247 };

const potEmpty = (v: PlanView) => v.inv('Pot') > 0 && v.inv('Pot of flour') === 0;
const needsShop = (v: PlanView) =>
    (v.inv('Pot') === 0 && v.inv('Pot of flour') === 0) || (v.inv('Bucket') === 0 && v.inv('Bucket of milk') === 0);
const R = F(8);

export default questPlan(ID, {
    name: 'cooks-assistant',
    description:
        "Cook's Assistant: Cook, egg + bucket + pot (ground spawns), milk the bucket on a cow, grain into the Lumbridge mill and flour into the pot, hand in.",
    phases: [
        talkTo(
            'hand-in',
            cook,
            v => started(v, ID) && v.inv('Egg') > 0 && v.inv('Bucket of milk') > 0 && v.inv('Pot of flour') > 0,
            R,
        ),
        interactUse('grain-in-hopper', '^Grain$', '^Hopper$', at(3166, 3306, 3, 2), v => v.inv('Grain') > 0, R),
        locOp(
            'operate',
            '^Hopper controls$',
            '^Operate$',
            at(3166, 3306, 3, 2),
            v => potEmpty(v) && level(v) === 2,
            R,
            { expect: 'slides down the chute' },
        ),
        interactUse(
            'take-flour',
            '^Pot$',
            '^Flour bin$',
            at(3166, 3309, 2, 0),
            v => potEmpty(v) && v.inv('Grain') === 0 && (level(v) === 2 || near(v, MILL, 5, 0)),
            R,
        ),
        phase(
            interact,
            {
                target: 'npc',
                name: '^cow$',
                use: { item: '^bucket$' },
                expect: 'you milk the cow',
                at: at(3253, 3270, 3),
            },
            { name: 'milk', when: v => v.inv('Bucket') > 0 && v.inv('Bucket of milk') === 0, ...R },
        ),
        phase(
            pick,
            { loc: 'Wheat', item: 'Grain', count: 1, area: { x: 3158, z: 3298, radius: 8 } },
            { name: 'grain', when: v => potEmpty(v) && v.inv('Grain') === 0, ...R },
        ),
        talkTo('cook-start', cook, v => v.quest(ID) === 'none', undefined, {
            choices: ["What's wrong", "Yes, I'll help you"],
        }),
        // The pot and the bucket lie on blocked tiles (kitchen counter, farm), which pickup skips as unreachable:
        // buy them at the Lumbridge General Store, selling a few Salmon first when the bot has no coins.
        phase(
            shop,
            { npc: 'Shop keeper', at: STORE, sell: [{ item: 'Salmon', count: 3 }] },
            { name: 'sell-salmon', when: v => needsShop(v) && v.inv('Coins') < 10, ...R },
        ),
        buy(
            'buy-pot',
            'Shop keeper',
            STORE,
            one('Pot'),
            v => v.inv('Pot') === 0 && v.inv('Pot of flour') === 0 && v.inv('Coins') >= 10,
            R,
        ),
        buy(
            'buy-bucket',
            'Shop keeper',
            STORE,
            one('Bucket'),
            v => v.inv('Bucket') === 0 && v.inv('Bucket of milk') === 0 && v.inv('Coins') >= 10,
            R,
        ),
        phase(
            pickup,
            { area: { x: 3227, z: 3298, radius: 6 }, items: [{ item: 'Egg', count: 1 }] },
            { name: 'egg', when: v => v.inv('Egg') === 0, ...R },
        ),
    ],
    // The quest tab and the three ingredients fetched.
    progress: v =>
        [
            v.quest(ID),
            v.inv('Egg') > 0 ? 'egg' : '',
            v.inv('Bucket of milk') > 0 ? 'milk' : '',
            v.inv('Pot of flour') > 0 ? 'flour' : '',
        ].join('|'),
});
