// Jungle Potion (quest id junglepotion; wiki/quests/jungle-potion.md): Port Sarim -> Karamja (Captain Tobias, 30 gp),
// Trufitus in Tai Bwo Wannai (start), then five herbs in turn: Snake weed (vines SW), Ardrigal (palm NE), Sito foil
// (scorched earth S), Volencia moss (rock SE), Rogues purse (cave wall in the pothole dungeon N). Each herb is searched
// unidentified, identified (Herblore 3), and handed to Trufitus, who then names the next one.
// Needs Druidic Ritual done, Herblore 3, 30+ coins and some food. The quest tab shows none/started/done only, so the
// herb being fetched is read from Trufitus' clue text in the dialog history; after a restart (or with the history
// rolled over) the "Not yet, what's the clue again?" talk puts it back. The server lets only the current stage's loc
// give a counted herb, so each search phase is gated on its clue.
import type { PlanView } from '@conductor/lib/plan';
import {
    all,
    floor,
    go,
    inBox,
    inv,
    item,
    not,
    op,
    posX,
    posZ,
    questSteps,
    search,
    started,
    talk,
    tally,
    who,
} from '@conductor/plans/lib/quest-steps';

const ID = 'junglepotion';
const on = started(ID);
const notStarted = (v: PlanView) => v.quest(ID) === 'none';

const underground = posZ.gt(9000);
const surface = all(posZ.lt(6000), floor(0));
// Karamja is south of z 3190 (Port Sarim, the mainland, is z 3200+ at x 3000+)
const karamja = all(surface, posZ.lt(3190), posX.lt(2990));
const portSarim = all(surface, inBox(2990, 3060, 3190, Infinity));
const onDeck = inBox(2940, 2975, 3130, 3160, 1);

const herbs = inv(/^(Snake weed|Ardrigal|Sito foil|Volencia moss|Rogues purse)$/i);
const unidentified = inv(/^Unidentified herb$/i);
const noHerb = all(on, herbs.none, unidentified.none);
// one clue phrase per herb, in quest order (Trufitus' hand-in and clue dialogs)
const CLUES = [/kisses/i, /profusion/i, /blackened/i, /clings to rocks/i, /darkness/i];
/** 0..4 = the herb Trufitus last asked for, -1 = none seen */
const asked = tally(v => {
    const pages = [...v.state.recentDialogs].sort((a, b) => b.tick - a.tick).map(p => p.text.join(' '));
    return CLUES.findIndex(c => c.test(pages.find(t => CLUES.some(k => k.test(t))) ?? ''));
});

const TRUFITUS = who('Trufitus', [2809, 3086, 3]);
const herb = (name: string, n: number, x: number, z: number, loc: string) =>
    search(name, loc, [x, z, 4], [noHerb, asked.is(n), karamja]);

export default questSteps(ID, {
    name: 'jungle-potion',
    description: 'Jungle Potion: boat to Karamja, Trufitus, five herbs searched, identified and handed in one by one.',
    // The clue stage Trufitus reached and whether a herb is held; the herb searches do not count.
    progress: v => [v.quest(ID), asked(v), herbs.some(v), unidentified.some(v)].join('|'),
    steps: [
        // Anywhere else on the mainland: walk to Captain Tobias at the Port Sarim quay first.
        go('to-port-sarim', { x: 3028, z: 3216, level: 0 }, [notStarted, not(karamja), not(portSarim), not(onDeck)], {
            tol: 3,
        }),
        item('identify', 'Unidentified herb', 'Identify', unidentified.some),
        op('cave-out', 'Hand holds', 'Climb', [2830, 9522, 2, 0], [underground, herbs.some]),
        talk('hand-in', TRUFITUS, [on, herbs.some, not(underground)], { ch: ['Of course'] }),
        // --- the herbs ---
        herb('vine', 0, 2761, 3016, 'Marshy jungle vine'),
        herb('palm', 1, 2874, 3120, 'Palm tree'),
        herb('scorched', 2, 2790, 3048, 'Scorched earth'),
        herb('rock', 3, 2851, 3035, 'Rock'),
        search('cave-herb', 'Fungus covered Cavern wall', [2866, 9517, 4, 0], [noHerb, asked.is(4), underground]),
        op('cave-in', 'Rocks', 'Search', [2824, 3117, 3], [noHerb, asked.is(4), karamja], { ch: ['enter the cave'] }),
        // --- the clue, when none is in the history ---
        talk('clue', TRUFITUS, [noHerb, asked.lt(0), karamja], { ch: ['Not yet'] }),
        talk('start', TRUFITUS, [notStarted, karamja], {
            ch: ['where is everyone', 'Me\\? How can I help', 'just the challenge'],
        }),
        // --- the boat ---
        op('disembark', 'Gangplank', /Cross/, undefined, onDeck, { on: [2956, 3144, 1] }),
        talk('ship', who('Captain Tobias', [3028, 3216, 3]), [portSarim, inv('Coins').ge(30), v => !v.questDone(ID)], {
            ch: ['Yes please'],
            p: { travels: true },
        }),
    ],
});
