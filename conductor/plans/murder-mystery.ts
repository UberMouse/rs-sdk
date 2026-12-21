// Murder Mystery (server/content/scripts/quests/quest_murder, quest id murder, varps murderquest / murdersus /
// murder_evidence / murder_poisonproof_progress). The murderer is rolled at the guard's start (%murdersus 1-6:
// Anna, Bob, Carol, David, Elizabeth, Frank) and no varp is readable, so the plan reads it from the game:
//  - the thread from the smashed window (2747,3577) is red (Bob, Carol), green (Anna, David) or blue (Elizabeth,
//    Frank): its obj id (1808/1809/1810) names the pair of suspects;
//  - both of the pair's barrel items are dusted with flour and lifted with flypaper (Pot of flour / Flypaper on the
//    item, then the print on the dagger's print): the Killers' print (id 1815) appears for the match; a mismatch
//    destroys the checked print and a match keeps it (so the murderer is read from the pack: Killers' print held,
//    A's print still held -> A, else B);
//  - the poison salesman (Seers' Village) is asked who got poison, then the murderer is asked "Why'd you buy
//    poison" (only the murderer's answer moves the poison progress) and the murderer's own place is investigated
//    (compost heap Anna, beehive Bob, drain Carol, spiders' nest David upstairs, fountain Elizabeth, crest Frank);
//  - the guard is told "I know who did it" with all three proofs: the quest ends.
// Barrels: Anna (2733,3575) and Bob (2733,3578) on the ground floor, David (2733,3578), Carol (2733,3581), Frank
// (2747,3577) and Elizabeth (2747,3581) upstairs. Dagger (2746,3578) is a ground item in the study; flour barrel
// (2735,3582); flypaper in the sacks (2731,3582). The flour barrel and the sacks and barrels all need the quest started.
import { type PlanView } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { combine } from '@conductor/plans/lib/phases';
import {
    bank,
    begun,
    type Cond,
    finished,
    mix,
    not,
    op,
    questSteps,
    raw,
    search,
    started,
    talk,
    task,
    who,
} from '@conductor/plans/lib/quest-steps';
import { hasId, ran } from '@conductor/plans/lib/view';
import pickup from '@conductor/tasks/pickup';

const ID = 'murder';

const POT = 1931;
const POT_FLOUR = 1933;
const PAPER = 1811;
const DAGGER = 1813;
const DAGGER_DUST = 1814;
const KILLERS_PRINT = 1815;
const DAGGER_PRINT = 1822;
const THREAD = { red: 1808, green: 1809, blue: 1810 } as const;

interface Suspect {
    key: string;
    name: string;
    colour: keyof typeof THREAD;
    slot: 'A' | 'B';
    /** The barrel (Search) holding the silver item; the item's dusted form is id + 1. */
    barrel: { x: number; z: number; level: number; name: string };
    item: { id: number; name: string };
    print: number;
    /** Where the suspect stands (talk) and the place of their poison alibi (Investigate). */
    at: { x: number; z: number; level: number };
    spot: { name: string; x: number; z: number; level: number };
}

const SUSPECTS: Suspect[] = [
    {
        key: 'bob',
        name: 'Bob',
        colour: 'red',
        slot: 'A',
        barrel: { x: 2733, z: 3578, level: 0, name: "^Bobs' barrel$" },
        item: { id: 1798, name: '^Silver cup$' },
        print: 1817,
        at: { x: 2747, z: 3560, level: 0 },
        spot: { name: 'beehive', x: 2730, z: 3559, level: 0 },
    },
    {
        key: 'carol',
        name: 'Carol',
        colour: 'red',
        slot: 'B',
        barrel: { x: 2733, z: 3581, level: 1, name: "^Carols' barrel$" },
        item: { id: 1800, name: '^Silver bottle$' },
        print: 1818,
        at: { x: 2734, z: 3581, level: 1 },
        spot: { name: 'drain', x: 2736, z: 3573, level: 0 },
    },
    {
        key: 'anna',
        name: 'Anna',
        colour: 'green',
        slot: 'A',
        barrel: { x: 2733, z: 3575, level: 0, name: "^Annas' barrel$" },
        item: { id: 1796, name: '^Silver necklace$' },
        print: 1816,
        at: { x: 2734, z: 3575, level: 0 },
        spot: { name: 'compost heap', x: 2730, z: 3572, level: 0 },
    },
    {
        key: 'david',
        name: 'David',
        colour: 'green',
        slot: 'B',
        barrel: { x: 2733, z: 3578, level: 1, name: "^Davids' barrel$" },
        item: { id: 1802, name: '^Silver book$' },
        print: 1819,
        at: { x: 2739, z: 3581, level: 0 },
        spot: { name: "spiders' nest", x: 2740, z: 3574, level: 1 },
    },
    {
        key: 'elizabeth',
        name: 'Elizabeth',
        colour: 'blue',
        slot: 'A',
        barrel: { x: 2747, z: 3581, level: 1, name: "^Elizabeths' barrel$" },
        item: { id: 1804, name: '^Silver needle$' },
        print: 1820,
        at: { x: 2746, z: 3581, level: 1 },
        spot: { name: 'fountain', x: 2747, z: 3563, level: 0 },
    },
    {
        key: 'frank',
        name: 'Frank',
        colour: 'blue',
        slot: 'B',
        barrel: { x: 2747, z: 3577, level: 1, name: "^Franks' barrel$" },
        item: { id: 1806, name: '^Silver pot$' },
        print: 1821,
        at: { x: 2742, z: 3577, level: 0 },
        spot: { name: 'crest', x: 2746, z: 3573, level: 0 },
    },
];

const threadColour = (v: PlanView) => (Object.keys(THREAD) as (keyof typeof THREAD)[]).find(c => hasId(v, THREAD[c]));
const inPair = (v: PlanView, s: Suspect) => threadColour(v) === s.colour;
const pairOf = (v: PlanView, slot: 'A' | 'B') => SUSPECTS.find(s => s.colour === threadColour(v) && s.slot === slot);
const checkedA = (v: PlanView) => SUSPECTS.some(s => s.slot === 'A' && ran(v, `check-${s.key}`));

/** The murderer, read from the pack once the Killers' print is held (see the header); null before. */
function murderer(v: PlanView): Suspect | null {
    const a = pairOf(v, 'A');
    const b = pairOf(v, 'B');
    if (!a || !b || !hasId(v, KILLERS_PRINT)) return null;
    return hasId(v, a.print) ? a : b;
}

const dustPending = (v: PlanView, s: Suspect) =>
    inPair(v, s) &&
    hasId(v, s.item.id) &&
    !hasId(v, s.print) &&
    !hasId(v, KILLERS_PRINT) &&
    (s.slot === 'B' || !checkedA(v));
const daggerPending = (v: PlanView) => hasId(v, DAGGER) && !hasId(v, DAGGER_PRINT) && !hasId(v, KILLERS_PRINT);
const anyDust = (v: PlanView) => daggerPending(v) || SUSPECTS.some(s => dustPending(v, s));
const anyLift = (v: PlanView) => hasId(v, DAGGER_DUST) || SUSPECTS.some(s => inPair(v, s) && hasId(v, s.item.id + 1));
const barrelNeeded = (v: PlanView, s: Suspect) =>
    inPair(v, s) &&
    !hasId(v, s.item.id) &&
    !hasId(v, s.item.id + 1) &&
    !hasId(v, s.print) &&
    !hasId(v, KILLERS_PRINT) &&
    (s.slot === 'B' || !checkedA(v));
const searched = (v: PlanView) => SUSPECTS.some(s => ran(v, `loc-${s.key}`));
const has =
    (id: number): Cond =>
    v =>
        hasId(v, id);
const did =
    (name: string): Cond =>
    v =>
        ran(v, name);
const guard = who('Guard', [2741, 3562, 3, 0]);
const FLOUR = { name: '^Pot of flour$', id: POT_FLOUR };
const FLY = { name: '^Flypaper$', id: PAPER };
const DAGGER_NAME = '^Criminals. dagger$';

export default questSteps(ID, {
    name: 'murder-mystery',
    description:
        'Murder Mystery: guard, thread (colour names the suspect pair), dagger and two suspects dusted for prints to find the murderer, poison salesman, ask the murderer, investigate their poison place, guard.',
    // The flour barrel is taken from into an empty Pot (the account keeps its one in the bank).
    kit: [{ item: 'Pot' }],
    bankNeeds: [{ item: 'Swordfish', count: 5 }],
    fails: { skip: 6 },
    // The quest tab, the thread's colour (the suspect pair), the murderer once found, and the proofs gathered in order.
    progress: v =>
        [
            v.quest(ID),
            threadColour(v) ?? '',
            hasId(v, DAGGER) ? 'dagger' : '',
            hasId(v, KILLERS_PRINT) ? 'print' : '',
            murderer(v)?.key ?? '',
            ran(v, 'salesman') ? 'salesman' : '',
            searched(v) ? 'place' : '',
        ].join('|'),
    steps: [
        // Carol's room door (2735,3581, level 1) swings shut behind the barrel search: Carol is unreachable from the east side.
        op(
            'carol-door',
            /^Door$/,
            'Open',
            [2736, 3582, 2, 1],
            [v => murderer(v)?.key === 'carol', did('salesman'), not(did('ask-carol')), not(did('carol-door'))],
            { max: 3 },
        ),
        // The quest holds a dozen items at once (two prints, the dagger, thread, pot, paper, a suspect's silver item): a pack
        // of 21 food leaves no room, so the food goes to the Seers' Village bank and five swordfish come back.
        bank(
            'free-pack',
            place('bank:seers-village-bank').area(4),
            { keep: ['Pot', 'Coins'], take: [{ item: 'Swordfish', count: 5 }] },
            [v => v.free < 14, not(did('free-pack')), not(finished(ID))],
            { max: 3 },
        ),
        talk('accuse', guard, [started(ID), has(KILLERS_PRINT), searched], { max: 4, ch: ['I know who did it'] }),
        SUSPECTS.flatMap(s => {
            const isMurderer: Cond = v => murderer(v) === s;
            return [
                // 5: the murderer's own place, after they were asked about the poison. A RegExp: the place names match
                // as written, unanchored.
                op(
                    `loc-${s.key}`,
                    new RegExp(s.spot.name === 'crest' ? 'family crest' : s.spot.name),
                    'Investigate',
                    [s.spot.x, s.spot.z, 3, s.spot.level],
                    [isMurderer, did(`ask-${s.key}`), not(did(`loc-${s.key}`))],
                    { max: 4, on: [s.spot.x, s.spot.z, s.spot.level] },
                ),
                talk(
                    `ask-${s.key}`,
                    who(s.name, [s.at.x, s.at.z, 3, s.at.level]),
                    [isMurderer, did('salesman'), not(did(`ask-${s.key}`))],
                    { max: 4, ch: ["Why'd you buy poison"] },
                ),
            ];
        }),
        // `raw`: the prints match by the name suffix 'print$', which `mix` would anchor.
        SUSPECTS.map(s =>
            raw(
                combine(
                    `check-${s.key}`,
                    { use: { name: 'print$', id: s.print }, on: { name: 'print$', id: DAGGER_PRINT } },
                    v => {
                        if (!inPair(v, s) || !hasId(v, s.print) || !hasId(v, DAGGER_PRINT)) return false;
                        if (s.slot === 'A') return !checkedA(v) && hasId(v, pairOf(v, 'B')?.print ?? -1);
                        return checkedA(v) && v.runs(`check-${s.key}`) === 0;
                    },
                    { maxFails: 4 },
                ),
            ),
        ),
        mix('lift-dagger', FLY, { name: DAGGER_NAME, id: DAGGER_DUST }, undefined, [has(DAGGER_DUST), has(PAPER)]),
        SUSPECTS.map(s =>
            mix(`lift-${s.key}`, FLY, { name: s.item.name, id: s.item.id + 1 }, undefined, [
                v => inPair(v, s),
                has(s.item.id + 1),
                has(PAPER),
            ]),
        ),
        mix('dust-dagger', FLOUR, { name: DAGGER_NAME, id: DAGGER }, undefined, [has(POT_FLOUR), daggerPending]),
        SUSPECTS.map(s =>
            mix(`dust-${s.key}`, FLOUR, { name: s.item.name, id: s.item.id }, undefined, [
                has(POT_FLOUR),
                v => dustPending(v, s),
            ]),
        ),
        op('take-flour', 'Barrel of flour', 'Take From', [2735, 3581, 2, 0], [has(POT), not(has(POT_FLOUR)), anyDust], {
            on: [2735, 3582, 0],
        }),
        op('take-paper', 'Sacks', 'Investigate', [2732, 3581, 2, 0], [not(has(PAPER)), v => anyDust(v) || anyLift(v)], {
            ch: ['Yes, it might be useful'],
        }),
        SUSPECTS.map(s =>
            search(
                `barrel-${s.key}`,
                s.barrel.name,
                [s.barrel.x, s.barrel.z, 2, s.barrel.level],
                v => barrelNeeded(v, s),
                {
                    on: [s.barrel.x, s.barrel.z, s.barrel.level],
                },
            ),
        ),
        task(
            'dagger',
            pickup,
            { area: { x: 2746, z: 3578, radius: 4, level: 0 }, items: [{ item: "Criminals' dagger", count: 1 }] },
            [started(ID), not(has(DAGGER)), not(has(DAGGER_DUST)), not(has(DAGGER_PRINT)), not(has(KILLERS_PRINT))],
        ),
        talk(
            'salesman',
            who('Poison Salesman', [2737, 3491, 4, 0]),
            [started(ID), not(did('salesman')), v => threadColour(v) !== undefined],
            { max: 4, ch: ['Who did you sell Poison to'] },
        ),
        op(
            'thread',
            /Smashed window/,
            'Investigate',
            [2747, 3576, 2, 0],
            [started(ID), v => threadColour(v) === undefined],
        ),
        talk('start', guard, not(begun(ID)), { max: 3, ch: ["Sure, I'll help"] }),
    ],
});
