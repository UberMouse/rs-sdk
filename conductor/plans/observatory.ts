// Observatory Quest (server/content/scripts/quests/quest_itgronigen, id itgronigen, varp 0-6, 7 = done), start to done.
// The quest tab shows only none/started/done, so the stages ride on held items, position and the dialog history:
//   0 -> 1 Professor (reception, 2438,3186); 1 -> 2 three Planks; 2 -> 3 Bronze bar; 3 -> 4 Molten glass;
//   4: the Lens mould is under a Sack (2389,9454) in the dungeon (ladder 2444,3191 down, arrival 2420,9459) behind the
//   Keep gate (2390,9457), opened by a Keep key from the chest at (2428,9419) (Open, then Search; the other chests hold
//   poisonous spiders); the Professor takes the mould (-> 5) and hands the glass back; the mould used on the glass makes a
//   Lens; the Lens to the Professor (-> 6, "Meet me at the Observatory"); dungeon ladder up (2423,9439) into the dome
//   (2440,3165), Telescope (2440,3157) Use: a random constellation, the Professor finishes the quest.
// Start save: lib:observatory-start (3 planks, bronze bar and molten glass held: no cheap source; 10 swordfish).
// Restart-safe: gates read held items, the position, the dialog and message history and the quest journal, never run counts.
import {
    all,
    any,
    begun,
    down,
    finished,
    heard,
    type Cond,
    inBox,
    inv,
    mix,
    not,
    op,
    open,
    posZ,
    questSteps,
    readJournal,
    search,
    stage,
    started,
    talk,
    up,
    use,
    who,
    written,
} from '@conductor/plans/lib/quest-steps';

const ID = 'itgronigen';
const dungeon = posZ.gt(9000);
const surface = posZ.lt(6000);
const dome = all(surface, inBox(2430, 2450, 3150, 3174));

const planks = inv('Plank');
const bar = inv('Bronze bar');
const glass = inv('Molten glass');
const mould = inv('Lens mould');
const lens = inv('Lens');
const key = inv('Keep key');
const told = any(heard(/at last I can fix the telescope/i), written(ID, /has gone ahead to the Observatory/));
const allHanded = all(planks.none, bar.none, glass.none, mould.none, lens.none);
const needMould = all(started(ID), allHanded, not(told));
// The sack alcove south of the Keep gate (2390,9457): reached from the north once the gate is open.
const alcove = inBox(2388, 2393, 9449, 9457);

const prof = who('Observatory professor', [2438, 3184, 2]);
/** A hand-in at the Professor, on the surface. */
const hand = (name: string, ...c: Cond[]) => talk(name, prof, [surface, ...c]);
const CHEST = [2428, 9419] as const;
const AT_CHEST = [2428, 9420] as const;

export default questSteps(ID, {
    name: 'observatory',
    spells: false, // on foot until a cast here has been played (conductor/docs/plans.md)
    description:
        'Observatory Quest: the Professor, planks, bronze bar, molten glass, the dungeon (keep key chest, gate, lens mould sack), the lens, the telescope.',
    // Handed to the Professor in turn; no phase gets them (planks: the Mort'ton building store or a sawmill; molten glass: a
    // furnace with soda ash and a bucket of sand), so a pack without them is refused here and not at the third handing.
    needs: [{ item: 'Plank', count: 3 }, { item: 'Bronze bar' }, { item: 'Molten glass' }],
    needsUnless: begun(ID),
    fails: { max: 3 },
    // the key's chest: others close it between the open and the search
    maxIdlePhases: 8,
    // The quest tab, the parts of the telescope in the pack, the professor's word and the place: the bank cycle is no progress.
    flags: {
        planks: planks.some,
        bar: bar.some,
        glass: glass.some,
        mould: mould.some,
        lens: lens.some,
        key: key.some,
        told,
        dungeon,
    },
    steps: [
        readJournal(ID, 'start'),
        // --- the finish: the telescope in the dome ---
        stage(
            [not(finished(ID)), told],
            op('telescope', 'Telescope', 'Use', [2440, 3159, 2], dome, { ch: ['constellation'] }),
            up('dome-ladder', [2423, 9441], dungeon, { until: surface, on: [2423, 9439] }),
        ),
        // --- hand-ins at the Professor ---
        talk('start', prof, [not(begun(ID)), surface], { ch: ['look through that telescope', 'Sounds interesting'] }),
        stage(
            started(ID),
            hand('give-lens', lens.some, not(told)),
            mix('make-lens', 'Molten glass', 'Lens mould', 'Lens', [glass.some, mould.some, lens.none]),
            hand('give-mould', mould.some, glass.none, lens.none),
            hand('give-glass', glass.some, bar.none, planks.none, mould.none, lens.none),
            hand('give-bar', bar.some, planks.none),
            hand('give-planks', planks.ge(3)),
            // --- the dungeon ---
            up('ladder-up', [2420, 9458], [dungeon, not(told), not(needMould)], { until: surface, on: [2420, 9460] }),
        ),
        stage(
            [needMould, dungeon],
            search('sack', 'Sack', undefined, alcove, { on: [2389, 9454] }),
            stage(
                not(alcove),
                use('gate', 'Keep key', 'Keep gate', [2391, 9459], key.some, { skip: 4 }),
                stage(
                    key.none,
                    search('chest-search', 'Chest', AT_CHEST, { on: CHEST, skip: 8 }),
                    open('chest-open', 'Chest', AT_CHEST, { on: CHEST, skip: 8 }),
                ),
            ),
        ),
        down('ladder-down', [2444, 3189], [started(ID), surface, not(dome), any(needMould, told)], {
            until: dungeon,
            on: [2444, 3191],
        }),
    ],
});
