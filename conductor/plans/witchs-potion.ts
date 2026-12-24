// Witch's Potion (quest id hetty, varp %hetty 0 -> 1 started -> 2 objects given -> 3 done). Hetty (Rimmington, 2968,3206)
// starts it ("I am in search of a quest" -> "Yes help me become one with my darker side"). Ingredients: rat's tail (a rat
// drops it only while the quest is started, shot with the account's bow), burnt meat (the account holds none: a cow's Raw beef
// is cooked on the Rimmington range, then the Cooked meat cooked again, which always burns), onion
// (picked in the field north of Rimmington), eye of newt (3 gp, Betty's Magic Emporium, Port Sarim). Give all four to
// Hetty, then Drink From her cauldron: 325 Magic XP.
// The `burn` phase burns every Cooked meat held (the account's food included), so the plan assumes the account carries
// none. Cow loot yields one Raw beef per kill.
import {
    all,
    begun,
    buy,
    type Cond,
    fight,
    held,
    lastDone,
    not,
    op,
    questSteps,
    ran,
    started,
    talk,
    task,
    who,
} from '@conductor/plans/lib/quest-steps';
import cooking from '@conductor/tasks/cooking';
import pick from '@conductor/tasks/pick';

const ID = 'hetty';
const on = started(ID);
const HETTY = who('Hetty', [2968, 3206, 3]);
/** Rimmington's range, by Hetty's house. */
const RANGE = { x: 2970, z: 3209, radius: 6 };
/** The account fights with its bow (Ranged 99, no melee weapon): worn, or fetched from the bank (`kit`). */
const BOW = {
    skill: 'Ranged',
    weapon: 'Magic shortbow',
    ammo: 'Iron arrow',
    allowMaxed: true,
    maxLevelGap: 10,
} as const;
const needsMeat = all(on, "Rat's tail", '!Burnt meat');
const meatDone = all(on, "Rat's tail", 'Burnt meat');
const drink = (name: string, when: Cond, skip?: number) =>
    op(name, 'Cauldron', 'Drink From', [2968, 3207, 2], when, { skip });

export default questSteps(ID, {
    name: 'witchs-potion',
    description:
        "Witch's Potion: Hetty, a rat's tail shot with the bow, Burnt meat from a cow's beef cooked twice, onion field, eye of newt at Betty's, hand in, drink from the cauldron.",
    // The bow and arrows of the Ranged fights; the coins buy the eye of newt.
    kit: [{ item: 'Magic shortbow' }, { item: 'Iron arrow', count: 50 }, { item: 'Coins', count: 5 }],
    flags: {
        tail: "Rat's tail",
        raw: 'Raw beef',
        cooked: 'Cooked meat',
        meat: 'Burnt meat',
        onion: 'Onion',
        newt: 'Eye of newt',
        give: ran('give').some,
        drink: ran('drink').some,
    },
    steps: [
        drink('drink-b', ran('drink').some),
        drink('drink', all(ran('give').some, lastDone('give')), 4),
        talk('give', HETTY, [meatDone, 'Onion', 'Eye of newt'], { ch: [], skip: 4 }),
        buy(
            'newt',
            'Betty',
            { x: 3012, z: 3259 },
            [{ item: 'Eye of newt', count: 1 }],
            [meatDone, 'Onion', '!Eye of newt'],
        ),
        task('onion', pick, { loc: 'Onion', item: 'Onion', count: 1, area: { x: 2951, z: 3250, radius: 14 } }, [
            meatDone,
            '!Onion',
        ]),
        // Burnt meat: re-cooking Cooked meat on a range burns it every time.
        task('burn', cooking, { food: 'Cooked meat', area: RANGE }, [needsMeat, 'Cooked meat']),
        task('cook', cooking, { food: 'Raw beef', area: RANGE }, [needsMeat, 'Raw beef', '!Cooked meat']),
        // The cows west of Rimmington (3 spawns).
        fight('cow', 'Cow', [2933, 3272, 15], [needsMeat, '!Raw beef', '!Cooked meat'], {
            p: { ...BOW, loot: ['Raw beef', 'Iron arrow'] },
            until: held('Raw beef'),
        }),
        fight('rat', 'Rat', [2957, 3204, 29], [on, "!Rat's tail"], {
            p: { ...BOW, loot: ["Rat's tail", 'Iron arrow'] },
            until: held("Rat's tail"),
        }),
        talk('start', HETTY, not(begun(ID)), { ch: ['in search of a quest', 'darker side'] }),
    ],
});
