// Observatory Quest (server/content/scripts/quests/quest_itgronigen, id itgronigen, varp 0-6, 7 = done), start to done.
// The quest tab shows only none/started/done, so the stages ride on held items, position and the dialog history:
//   0 -> 1 Professor (reception, 2438,3186); 1 -> 2 three Planks; 2 -> 3 Bronze bar; 3 -> 4 Molten glass;
//   4: the Lens mould is under a Sack (2389,9454) in the dungeon (ladder 2444,3191 down, arrival 2420,9459) behind the
//   Keep gate (2390,9457), opened by a Keep key from the chest at (2428,9419) (Open, then Search; the other chests hold
//   poisonous spiders); the Professor takes the mould (-> 5) and hands the glass back; the mould used on the glass makes a
//   Lens; the Lens to the Professor (-> 6, "Meet me at the Observatory"); dungeon ladder up (2423,9439) into the dome
//   (2440,3165), Telescope (2440,3157) Use: a random constellation, the Professor finishes the quest.
// Start save: lib:observatory-start (3 planks, bronze bar and molten glass held: no cheap source; 10 swordfish).
// Restart-safe: gates read held items, the position and the dialog and message history, never run counts.
import { type PlanView } from '@conductor/lib/plan';
import {
    at,
    combine,
    F,
    interactUse,
    ladderDown,
    ladderUp,
    locOp,
    openLoc,
    search,
    talkTo,
    tile,
} from '@conductor/plans/lib/phases';
import { questPlan } from '@conductor/plans/lib/quest-plan';
import { heard, px, pz, started as questStarted } from '@conductor/plans/lib/view';

const ID = 'itgronigen';
const n = (v: PlanView, name: string) => v.inv(name);
const started = (v: PlanView) => questStarted(v, ID);
const done = (v: PlanView) => v.questDone(ID);
const dungeon = (v: PlanView) => pz(v) > 9000;
const surface = (v: PlanView) => pz(v) < 6000;
const dome = (v: PlanView) => surface(v) && px(v) >= 2430 && px(v) <= 2450 && pz(v) >= 3150 && pz(v) <= 3174;

const planks = (v: PlanView) => n(v, 'Plank');
const bar = (v: PlanView) => n(v, 'Bronze bar');
const glass = (v: PlanView) => n(v, 'Molten glass');
const mould = (v: PlanView) => n(v, 'Lens mould');
const lens = (v: PlanView) => n(v, 'Lens');
const key = (v: PlanView) => n(v, 'Keep key');
const told = (v: PlanView) => heard(v, /at last I can fix the telescope/i);
const allHanded = (v: PlanView) => planks(v) === 0 && bar(v) === 0 && glass(v) === 0 && mould(v) === 0 && lens(v) === 0;
const needMould = (v: PlanView) => started(v) && allHanded(v) && !told(v);
// The sack alcove south of the Keep gate (2390,9457): reached from the north once the gate is open.
const alcove = (v: PlanView) => px(v) >= 2388 && px(v) <= 2393 && pz(v) >= 9449 && pz(v) <= 9457;

const PROF = { npc: '^Observatory professor$', at: at(2438, 3184, 2) };
const talkWhen = (f: (v: PlanView) => boolean) => (v: PlanView) => started(v) && surface(v) && f(v);
const M3 = { maxFails: 3 };
const CHEST = tile(2428, 9419);
const AT_CHEST = at(2428, 9420);

export default questPlan(ID, {
    name: 'observatory',
    description:
        'Observatory Quest: the Professor, planks, bronze bar, molten glass, the dungeon (keep key chest, gate, lens mould sack), the lens, the telescope.',
    // Handed to the Professor in turn; no phase gets them (planks: the Mort'ton building store or a sawmill; molten glass: a
    // furnace with soda ash and a bucket of sand), so a pack without them is refused here and not at the third handing.
    kit: [{ item: 'Bronze bar' }],
    needs: [{ item: 'Plank', count: 3 }, { item: 'Molten glass' }],
    needsUnless: v => v.quest(ID) !== 'none',
    // The quest tab, the parts of the telescope in the pack, the professor's word and the place: the bank cycle is no progress.
    progress: v =>
        [
            v.quest(ID),
            planks(v) > 0 ? 'planks' : '',
            bar(v) > 0 ? 'bar' : '',
            glass(v) > 0 ? 'glass' : '',
            mould(v) > 0 ? 'mould' : '',
            lens(v) > 0 ? 'lens' : '',
            key(v) > 0 ? 'key' : '',
            told(v) ? 'told' : '',
            dungeon(v) ? 'dungeon' : '',
        ].join('|'),
    phases: [
        // --- the finish: the telescope in the dome ---
        locOp('telescope', '^Telescope$', '^Use$', at(2440, 3159, 2), v => !done(v) && told(v) && dome(v), M3, {
            choices: ['constellation'],
        }),
        ladderUp(
            'dome-ladder',
            at(2423, 9441),
            v => !done(v) && told(v) && dungeon(v),
            { until: v => surface(v), maxFails: 3 },
            { tile: tile(2423, 9439) },
        ),
        // --- hand-ins at the Professor ---
        talkTo('start', PROF, v => v.quest(ID) === 'none' && surface(v), M3, {
            choices: ['look through that telescope', 'Sounds interesting'],
        }),
        talkTo(
            'give-lens',
            PROF,
            talkWhen(v => lens(v) > 0 && !told(v)),
            M3,
        ),
        combine(
            'make-lens',
            { use: '^Molten glass$', on: '^Lens mould$', product: '^Lens$' },
            v => started(v) && glass(v) > 0 && mould(v) > 0 && lens(v) === 0,
            M3,
        ),
        talkTo(
            'give-mould',
            PROF,
            talkWhen(v => mould(v) > 0 && glass(v) === 0 && lens(v) === 0),
            M3,
        ),
        talkTo(
            'give-glass',
            PROF,
            talkWhen(v => glass(v) > 0 && bar(v) === 0 && planks(v) === 0 && mould(v) === 0 && lens(v) === 0),
            M3,
        ),
        talkTo(
            'give-bar',
            PROF,
            talkWhen(v => bar(v) > 0 && planks(v) === 0),
            M3,
        ),
        talkTo(
            'give-planks',
            PROF,
            talkWhen(v => planks(v) >= 3),
            M3,
        ),
        // --- the dungeon ---
        ladderUp(
            'ladder-up',
            at(2420, 9458),
            v => started(v) && dungeon(v) && !told(v) && !needMould(v),
            { until: v => surface(v), maxFails: 3 },
            { tile: tile(2420, 9460) },
        ),
        search(
            'sack',
            '^Sack$',
            tile(2389, 9454),
            undefined,
            undefined,
            v => needMould(v) && dungeon(v) && alcove(v),
            M3,
        ),
        interactUse(
            'gate',
            '^Keep key$',
            '^Keep gate$',
            at(2391, 9459),
            v => needMould(v) && dungeon(v) && !alcove(v) && key(v) > 0,
            F(4),
        ),
        search(
            'chest-search',
            '^Chest$',
            CHEST,
            AT_CHEST,
            undefined,
            v => needMould(v) && dungeon(v) && !alcove(v) && key(v) === 0,
            F(8),
        ),
        openLoc(
            'chest-open',
            '^Chest$',
            AT_CHEST,
            v => needMould(v) && dungeon(v) && !alcove(v) && key(v) === 0,
            F(8),
            CHEST,
        ),
        ladderDown(
            'ladder-down',
            at(2444, 3189),
            v => started(v) && surface(v) && !dome(v) && (needMould(v) || told(v)),
            { until: v => dungeon(v), maxFails: 3 },
            { tile: tile(2444, 3191) },
        ),
    ],
});
