// Witch's Potion (quest id hetty, varp %hetty 0 -> 1 started -> 2 objects given -> 3 done). Hetty (Rimmington, 2968,3206)
// starts it ("I am in search of a quest" -> "Yes help me become one with my darker side"). Ingredients: rat's tail (a rat
// drops it only while the quest is started, shot with the account's bow), burnt meat (the account holds none: a cow's Raw beef
// is cooked on the Rimmington range, then the Cooked meat cooked again, which always burns), onion
// (picked in the field north of Rimmington), eye of newt (3 gp, Betty's Magic Emporium, Port Sarim). Give all four to
// Hetty, then Drink From her cauldron: 325 Magic XP.
// The `burn` phase burns every Cooked meat held (the account's food included), so the plan assumes the account carries
// none. Cow loot yields one Raw beef per kill.
import { phase, type PlanView } from '@conductor/lib/plan';
import { at, buy, type Opts, F, locOp, talkTo } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { has, ran, started } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import cooking from '@conductor/tasks/cooking';
import pick from '@conductor/tasks/pick';

const ID = 'hetty';
const HETTY = at(2968, 3206, 3);
const live = (v: PlanView) => started(v, ID);
const hasTail = (v: PlanView) => has(v, "Rat's tail");
const hasBurnt = (v: PlanView) => has(v, 'Burnt meat');
const hasRaw = (v: PlanView) => has(v, 'Raw beef');
const hasCooked = (v: PlanView) => has(v, 'Cooked meat');
const hasOnion = (v: PlanView) => has(v, 'Onion');
const hasNewt = (v: PlanView) => has(v, 'Eye of newt');
const gave = (v: PlanView) => v.runs('give') > 0 && v.last?.phase === 'give' && v.last.status === 'done';

/** Rimmington's range, by Hetty's house. */
const RANGE_AREA = { x: 2970, z: 3209, radius: 6 };
/** Cows west of Rimmington (3 spawns): the account has no meat to burn. */
const COW_AREA = { x: 2933, z: 3272, radius: 15 };
/** The account fights with its bow (Ranged 99, no melee weapon): worn, or fetched from the bank (`kit`). */
const RANGED = {
    skill: 'Ranged',
    weapon: 'Magic shortbow',
    ammo: 'Iron arrow',
    allowMaxed: true,
    maxLevelGap: 10,
} as const;

const DRINK = at(2968, 3207, 2);
const drink = (name: string, when: (v: PlanView) => boolean, opts: Opts) =>
    locOp(name, '^Cauldron$', '^Drink From$', DRINK, when, opts);

export default questPlan(ID, {
    name: 'witchs-potion',
    description:
        "Witch's Potion: Hetty, a rat's tail shot with the bow, Burnt meat from a cow's beef cooked twice, onion field, eye of newt at Betty's, hand in, drink from the cauldron.",
    // The bow and arrows of the Ranged fights; the coins buy the eye of newt.
    kit: [{ item: 'Magic shortbow' }, { item: 'Iron arrow', count: 50 }, { item: 'Coins', count: 5 }],
    // The quest tab and the four ingredients as they are fetched, then Hetty's give and the drink.
    progress: v =>
        progressFlags(v, ID, [
            ['tail', hasTail],
            ['raw', hasRaw],
            ['cooked', hasCooked],
            ['meat', hasBurnt],
            ['onion', hasOnion],
            ['newt', hasNewt],
            ['give', w => ran(w, 'give')],
            ['drink', w => ran(w, 'drink')],
        ]),
    phases: [
        drink('drink-b', v => ran(v, 'drink'), { maxFails: 3 }),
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
        // Burnt meat: re-cooking Cooked meat on a range burns it every time.
        phase(
            cooking,
            { food: 'Cooked meat', area: RANGE_AREA },
            { name: 'burn', when: v => live(v) && hasTail(v) && !hasBurnt(v) && hasCooked(v), maxFails: 3 },
        ),
        phase(
            cooking,
            { food: 'Raw beef', area: RANGE_AREA },
            {
                name: 'cook',
                when: v => live(v) && hasTail(v) && !hasBurnt(v) && hasRaw(v) && !hasCooked(v),
                maxFails: 3,
            },
        ),
        phase(
            combat,
            { target: 'Cow', ...RANGED, area: COW_AREA, loot: ['Raw beef', 'Iron arrow'] },
            {
                name: 'cow',
                when: v => live(v) && hasTail(v) && !hasBurnt(v) && !hasRaw(v) && !hasCooked(v),
                until: hasRaw,
                maxFails: 4,
            },
        ),
        phase(
            combat,
            { target: 'Rat', ...RANGED, area: { x: 2957, z: 3204, radius: 29 }, loot: ["Rat's tail", 'Iron arrow'] },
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
