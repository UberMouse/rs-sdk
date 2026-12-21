// Witch's Potion (quest id hetty, varp %hetty 0 -> 1 started -> 2 objects given -> 3 done). Hetty (Rimmington, 2968,3206)
// starts it ("I am in search of a quest" -> "Yes help me become one with my darker side"). Ingredients: rat's tail (a rat
// drops it only while the quest is started), burnt meat (from the save: burning is a random chance, 4 of 4 raw beef cooked fine on the Rimmington range), onion
// (picked in the field north of Rimmington), eye of newt (3 gp, Betty's Magic Emporium, Port Sarim). Give all four to
// Hetty, then Drink From her cauldron: 325 Magic XP.
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, buy, type Opts, F, locOp, talkTo } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { has, started } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import pick from '@conductor/tasks/pick';

const ID = 'hetty';
const HETTY = at(2968, 3206, 3);
const live = (v: PlanView) => started(v, ID);
const hasTail = (v: PlanView) => has(v, "Rat's tail");
const hasBurnt = (v: PlanView) => has(v, 'Burnt meat');
const hasOnion = (v: PlanView) => has(v, 'Onion');
const hasNewt = (v: PlanView) => has(v, 'Eye of newt');
const gave = (v: PlanView) => v.runs('give') > 0 && v.last?.phase === 'give' && v.last.status === 'done';

const DRINK = at(2968, 3207, 2);
const drink = (name: string, when: (v: PlanView) => boolean, opts: Opts) =>
    locOp(name, '^Cauldron$', '^Drink From$', DRINK, when, opts);

export default questPlan(ID, {
    name: 'witchs-potion',
    description:
        "Witch's Potion: Hetty, rat's tail, onion field, eye of newt at Betty's, hand in, drink from the cauldron.",
    // The quest tab and the four ingredients as they are fetched, then Hetty's give and the drink.
    progress: v =>
        progressFlags(v, ID, [
            ['tail', hasTail],
            ['meat', hasBurnt],
            ['onion', hasOnion],
            ['newt', hasNewt],
            ['give', w => w.runs('give') > 0],
            ['drink', w => w.runs('drink') > 0],
        ]),
    phases: [
        drink('drink-b', v => v.runs('drink') > 0, { maxFails: 3 }),
        drink('drink', gave, F(4)),
        talkTo(
            'give',
            { npc: '^Hetty$', at: HETTY },
            v => live(v) && hasTail(v) && hasBurnt(v) && hasOnion(v) && hasNewt(v),
            F(4),
            {
                choices: [],
            },
        ),
        buy(
            'newt',
            'Betty',
            { x: 3012, z: 3259 },
            [{ item: 'Eye of newt', count: 1 }],
            v => live(v) && hasTail(v) && hasBurnt(v) && hasOnion(v) && !hasNewt(v),
            { maxFails: 3 },
        ),
        phase(
            pick,
            { loc: 'Onion', item: 'Onion', count: 1, area: { x: 2951, z: 3250, radius: 14 } },
            { name: 'onion', when: v => live(v) && hasTail(v) && hasBurnt(v) && !hasOnion(v), maxFails: 3 },
        ),
        phase(
            combat,
            {
                target: 'Rat',
                skill: 'Strength',
                allowMaxed: true,
                area: { x: 2957, z: 3204, radius: 29 },
                loot: ["Rat's tail"],
                maxLevelGap: 10,
            },
            { name: 'rat', when: v => live(v) && !hasTail(v), until: hasTail, maxFails: 4 },
        ),
        talkTo(
            'start',
            { npc: '^Hetty$', at: HETTY },
            v => v.quest(ID) === 'none',
            { maxFails: 3 },
            {
                choices: ['in search of a quest', 'darker side'],
            },
        ),
    ],
});
