// Jungle Potion (quest id junglepotion; wiki/quests/jungle-potion.md): Port Sarim -> Karamja (Captain Tobias, 30 gp),
// Trufitus in Tai Bwo Wannai (start), then five herbs in turn: Snake weed (vines SW), Ardrigal (palm NE), Sito foil
// (scorched earth S), Volencia moss (rock SE), Rogues purse (cave wall in the pothole dungeon N). Each herb is searched
// unidentified, identified (Herblore 3), and handed to Trufitus, who then names the next one.
// Needs Druidic Ritual done, Herblore 3, 30+ coins and some food. The quest tab shows none/started/done only, so the
// herb being fetched is read from Trufitus' clue text in the dialog history; after a restart (or with the history
// rolled over) the "Not yet, what's the clue again?" talk puts it back. The server lets only the current stage's loc
// give a counted herb, so each search phase is gated on its clue.
import type { PlanView } from '@conductor/lib/plan';
import { at, itemOp, locOp, search, talkTo, walk } from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { lvl, px, pz, started } from '@conductor/plans/lib/view';

const ID = 'junglepotion';
const HERBS = /^(Snake weed|Ardrigal|Sito foil|Volencia moss|Rogues purse)$/i;
// one clue phrase per herb stage, in quest order (Trufitus' hand-in and clue dialogs)
const CLUES = [/kisses/i, /profusion/i, /blackened/i, /clings to rocks/i, /darkness/i];

const underground = (v: PlanView) => pz(v) > 9000;
const surface = (v: PlanView) => pz(v) < 6000 && lvl(v) === 0;
// Karamja is south of z 3190 (Port Sarim, the mainland, is z 3200+ at x 3000+)
const karamja = (v: PlanView) => surface(v) && pz(v) < 3190 && px(v) < 2990;
const portSarim = (v: PlanView) => surface(v) && pz(v) >= 3190 && px(v) >= 2990 && px(v) <= 3060;
const onDeck = (v: PlanView) => lvl(v) === 1 && px(v) >= 2940 && px(v) <= 2975 && pz(v) >= 3130 && pz(v) <= 3160;
const coins = (v: PlanView) => v.inv('Coins');

const live = (v: PlanView) => started(v, ID);
const herbs = (v: PlanView) => v.inv(HERBS);
const unid = (v: PlanView) => v.inv(/^Unidentified herb$/i);
// 0..4 = the herb Trufitus last asked for, -1 = none seen
const stage = (v: PlanView) => {
    const pages = [...v.state.recentDialogs].sort((a, b) => b.tick - a.tick);
    for (const p of pages) {
        const t = p.text.join(' ');
        const i = CLUES.findIndex(c => c.test(t));
        if (i >= 0) return i;
    }
    return -1;
};
const needSearch = (v: PlanView, k: number) => live(v) && stage(v) === k && herbs(v) === 0 && unid(v) === 0;

const trufitus = { npc: '^Trufitus$', at: at(2809, 3086, 3) };
const searchHerb = (name: string, k: number, spot: { x: number; z: number }, loc: string) =>
    search(name, loc, undefined, at(spot.x, spot.z, 4), undefined, v => needSearch(v, k) && surface(v) && karamja(v), {
        maxFails: 4,
    });

export default questPlan(ID, {
    name: 'jungle-potion',
    description: 'Jungle Potion: boat to Karamja, Trufitus, five herbs searched, identified and handed in one by one.',
    phases: [
        // Anywhere else on the mainland: walk to Captain Tobias at the Port Sarim quay first.
        walk(
            'to-port-sarim',
            { x: 3028, z: 3216, level: 0 },
            v => !karamja(v) && !portSarim(v) && !onDeck(v) && v.quest(ID) === 'none',
            { maxFails: 3 },
            { tolerance: 3 },
        ),
        // --- consumers first ---
        itemOp('identify', '^Unidentified herb$', '^Identify$', v => unid(v) > 0),
        locOp('cave-out', '^Hand holds$', '^Climb$', at(2830, 9522, 2, 0), v => underground(v) && herbs(v) > 0),
        talkTo('hand-in', trufitus, v => live(v) && herbs(v) > 0 && !underground(v), undefined, {
            choices: ['Of course'],
        }),
        // --- the herbs ---
        searchHerb('vine', 0, { x: 2761, z: 3016 }, '^Marshy jungle vine$'),
        searchHerb('palm', 1, { x: 2874, z: 3120 }, '^Palm tree$'),
        searchHerb('scorched', 2, { x: 2790, z: 3048 }, '^Scorched earth$'),
        searchHerb('rock', 3, { x: 2851, z: 3035 }, '^Rock$'),
        search(
            'cave-herb',
            '^Fungus covered Cavern wall$',
            undefined,
            at(2866, 9517, 4, 0),
            undefined,
            v => needSearch(v, 4) && underground(v),
            { maxFails: 4 },
        ),
        locOp(
            'cave-in',
            '^Rocks$',
            '^Search$',
            at(2824, 3117, 3),
            v => needSearch(v, 4) && karamja(v) && surface(v),
            { maxFails: 3 },
            { choices: ['enter the cave'] },
        ),
        // --- the clue, when none is in the history ---
        talkTo(
            'clue',
            trufitus,
            v => live(v) && herbs(v) === 0 && unid(v) === 0 && stage(v) < 0 && karamja(v),
            undefined,
            { choices: ['Not yet'] },
        ),
        // --- start the quest ---
        talkTo('start', trufitus, v => v.quest(ID) === 'none' && karamja(v), undefined, {
            choices: ['where is everyone', 'Me\\? How can I help', 'just the challenge'],
        }),
        // --- the boat ---
        locOp(
            'disembark',
            '^Gangplank$',
            'Cross',
            undefined,
            onDeck,
            { maxFails: 4 },
            {
                tile: { x: 2956, z: 3144, level: 1 },
            },
        ),
        talkTo(
            'ship',
            { npc: '^Captain Tobias$', at: at(3028, 3216, 3) },
            v => portSarim(v) && coins(v) >= 30 && v.quest(ID) !== 'done',
            { maxFails: 4 },
            { choices: ['Yes please'], travels: true },
        ),
    ],
    // The quest tab, the clue stage Trufitus reached and whether a herb is held; the herb searches do not count.
    progress: v => [v.quest(ID), stage(v), herbs(v) > 0 ? 'herb' : '', unid(v) > 0 ? 'unid' : ''].join('|'),
});
