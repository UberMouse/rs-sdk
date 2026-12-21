// Plague City (server/content/scripts/quests/quest_elena, id elena, varp elenaquest 0-30), start to done.
// The quest tab shows only none/started/done, so the stages ride on held items, position and the dialog history:
//   0 -> 1 Edmond (East Ardougne, 2568,3334); 1 Dwellberries (ground, McGrubor's Wood) to Alrena -> 2 Gas mask;
//   2 -> 3 Edmond; 3..7 four Buckets of water poured on the Mud patch (2566,3331); spade on it -> 8 and a fall into the
//   sewers (2561,9738); 8 -> 9 Rope on the Sewer pipe grill (2530,9701); 9 -> 10 Edmond (he stands in the sewer) pulls it;
//   10 Search the pipe (Gas mask worn) -> West Ardougne (2529,3304); 20 Jethick (2540,3305) shown the Picture (ground, Edmond's
//   house) gives a Book; 21 the book to Ted (door 2531,3328); 22 Ted; 23 Milli upstairs; 24 the plague house door
//   (2533,3272) "check anyway"; 25 the Clerk (urgent); 26 Bravek (note); the Hangover cure (Bucket of milk + Chocolate dust,
//   then Snape grass) to Bravek -> 27 Warrant; door, A small key from the Barrel (2534,3268), stairs down, door (2539,9672),
//   Elena -> 28; up, manhole, the sewer, Mud pile (2561,9738) to the garden, Edmond -> 30.
// Start save: lib:plague-city-start (Ardougne market, rope, 4 buckets, milk, chocolate dust, snape grass in the pack).
// Restart-safe: gates read held items, the position and the dialog and message history, never run counts.
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    combine,
    interactUse,
    locOp,
    openLoc,
    search,
    stairs,
    talkTo,
    tile,
    walk,
    wear,
    F,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { box, heard, lastIs, lvl, px, pz, started as questStarted, wears } from '@conductor/plans/lib/view';
import fill from '@conductor/tasks/fill';
import pickup from '@conductor/tasks/pickup';

const ID = 'elena';
const n = (v: PlanView, name: string) => v.inv(name);
const started = (v: PlanView) => questStarted(v, ID);
const done = (v: PlanView) => v.questDone(ID);
const surface = (v: PlanView) => pz(v) < 6000;
const east = (v: PlanView) => surface(v) && px(v) >= 2557;
const west = (v: PlanView) => surface(v) && px(v) < 2557;
const sewer = (v: PlanView) => pz(v) >= 9695;
const basement = (v: PlanView) => pz(v) > 9600 && pz(v) < 9695;
const insideHouse = (v: PlanView) => west(v) && box(v, 2531, 2541, 3262, 3271);
const nearBerries = (v: PlanView) => surface(v) && box(v, 2655, 2680, 3470, 3510);
const inWood = (v: PlanView) => surface(v) && box(v, 2620, 2700, 3440, 3515);
const wearing = (v: PlanView) => wears(v, /^gas mask$/i);

// stage markers
const hasMask = (v: PlanView) => n(v, 'Gas mask') > 0 || wears(v, /^gas mask$/i);
const softenTalk = (v: PlanView) => heard(v, /now for the digging/i);
const softened = (v: PlanView) => heard(v, /soft enough (to dig|already)/i);
const filled = (v: PlanView) => heard(v, /fill the bucket from the/i);
const ropeTied = (v: PlanView) => heard(v, /tie the end of the rope/i);
const pipeOpen = (v: PlanView) => heard(v, /done the job/i);
const shown = (v: PlanView) => heard(v, /timbered building|far north side/i);
const bookReturned = (v: PlanView) => heard(v, /missing that/i);
const tedTalked = (v: PlanView) => heard(v, /slightly over a week ago/i);
const milliTalked = (v: PlanView) => heard(v, /mossy windowless/i);
const houseAsked = (v: PlanView) => heard(v, /hopes up/i);
const clerkAsked = (v: PlanView) => heard(v, /keep it short|suppose they can come in/i);
const freed = (v: PlanView) => heard(v, /go and see my father/i);

const LOBBY = [
    { x: 2529, z: 3315 },
    { x: 2529, z: 3313 },
    { x: 2529, z: 3317 },
    { x: 2529, z: 3314 },
    { x: 2529, z: 3316 },
];
const EDMOND = { npc: '^Edmond$', at: at(2568, 3334, 2) };
const ALRENA = { npc: '^Alrena$', at: at(2573, 3333, 2) };
const BRAVEK = { npc: '^Bravek$', at: at(2536, 3314, 2) };
const PATCH = tile(2566, 3331);
const M3 = { maxFails: 3 };

export default questPlan(ID, {
    name: 'plague-city',
    description:
        'Plague City: Edmond, dwellberries, Alrena (gas mask), buckets and spade on the mud patch, rope on the grill, the pipe to West Ardougne, Jethick, Rehnisons, the Clerk, Bravek (hangover cure), the plague house, Elena, Edmond.',
    phases: [
        // --- the finish: Elena freed, back through the manhole and the sewer to the garden ---
        talkTo('finish', EDMOND, v => !done(v) && freed(v) && east(v), M3),
        locOp('mud-pile', '^Mud pile$', '^Climb$', at(2561, 9738, 2), v => !done(v) && freed(v) && sewer(v), {
            until: east,
            maxFails: 3,
        }),
        // Two phases (not one repeated): a phase that ends done at once in its start state, twice in a row, ends the plan.
        // The manhole is open after the pipe's climb out and closes again later; a missing option fails that phase.
        openLoc('manhole-open', '^Manhole$', at(2529, 3302, 2), v => !done(v) && freed(v) && west(v), F(6)),
        locOp('manhole-down', '^Manhole$', '^Climb-down$', at(2529, 3302, 2), v => !done(v) && freed(v) && west(v), {
            until: sewer,
            maxFails: 4,
        }),
        locOp(
            'stairs-up',
            '^Spooky stairs$',
            '^Walk-Up$',
            at(2537, 9671),
            v => !done(v) && freed(v) && basement(v),
            M3,
        ),
        // --- Elena in the basement cell ---
        // The cell door (2539,9672) opens with the key but closes behind the first try: two phases, so the plan's idle
        // rail does not end it on a repeat; the walk alone gets stuck at the door.
        ...['a', 'b'].map(k =>
            openLoc(
                `cell-door-${k}`,
                '^Door$',
                at(2539, 9672),
                v =>
                    started(v) &&
                    !freed(v) &&
                    basement(v) &&
                    n(v, 'A small key') > 0 &&
                    px(v) <= 2539 &&
                    (k === 'a') === (v.last?.phase !== 'cell-door-a'),
                F(6),
                tile(2539, 9672),
            ),
        ),
        talkTo(
            'elena',
            { npc: '^Elena$', at: at(2541, 9672) },
            v => started(v) && !freed(v) && basement(v) && n(v, 'A small key') > 0,
            M3,
        ),
        locOp(
            'stairs-down',
            '^Spooky stairs$',
            '^Walk-Down$',
            at(2536, 3267),
            v => started(v) && !freed(v) && n(v, 'A small key') > 0 && west(v),
            M3,
        ),
        // --- the warrant: the plague house door, the barrel key ---
        search(
            'barrel',
            '^Barrel$',
            undefined,
            at(2535, 3268),
            'small key',
            v => started(v) && n(v, 'Warrant') > 0 && n(v, 'A small key') === 0 && insideHouse(v),
            M3,
        ),
        openLoc(
            'enter-house',
            '^Door$',
            at(2533, 3274),
            v => started(v) && n(v, 'Warrant') > 0 && n(v, 'A small key') === 0 && west(v) && !insideHouse(v),
            { maxFails: 4 },
            tile(2533, 3272),
        ),
        talkTo('bravek-cure', BRAVEK, v => started(v) && n(v, 'Hangover cure') > 0 && west(v), M3, {
            choices: ["won't listen"],
        }),
        combine(
            'cure-grass',
            { use: '^Snape grass$', on: '^Chocolaty milk$', product: '^Hangover cure$' },
            v => started(v) && n(v, 'Chocolaty milk') > 0 && n(v, 'Snape grass') > 0,
        ),
        combine(
            'cure-milk',
            { use: '^Chocolate dust$', on: '^Bucket of milk$', product: '^Chocolaty milk$' },
            v => started(v) && n(v, 'A scruffy note') > 0 && n(v, 'Chocolate dust') > 0 && n(v, 'Bucket of milk') > 0,
        ),
        talkTo(
            'bravek-note',
            BRAVEK,
            v =>
                started(v) &&
                clerkAsked(v) &&
                n(v, 'A scruffy note') === 0 &&
                n(v, 'Hangover cure') === 0 &&
                n(v, 'Warrant') === 0 &&
                west(v),
            M3,
            { choices: ['really important', 'what is in the cure'] },
        ),
        // Bravek answers the Clerk only within 7 tiles of the player and wanders about (2536-2540,3312-3316), behind a wall
        // the lobby side (x <= 2529) cannot pass: after each try the bot stands on another lobby tile (chosen by the tick),
        // which also keeps the idle rail from ending the plan on repeated tries.
        ...LOBBY.map((t, i) =>
            walk(
                `clerk-pos-${i}`,
                t,
                v =>
                    started(v) &&
                    houseAsked(v) &&
                    !clerkAsked(v) &&
                    west(v) &&
                    (lastIs(v, 'clerk') || Math.abs(px(v) - 2529) > 3 || Math.abs(pz(v) - 3315) > 6) &&
                    Math.floor((v.state.tick ?? 0) / 3) % LOBBY.length === i &&
                    (Math.abs(px(v) - t.x) > 0 || Math.abs(pz(v) - t.z) > 0),
                M3,
                { tolerance: 1 },
            ),
        ),
        talkTo(
            'clerk',
            { npc: '^Clerk$', at: at(2529, 3315, 3) },
            v => started(v) && houseAsked(v) && !clerkAsked(v) && west(v),
            M3,
            { choices: ['permission to enter', 'urgent'] },
        ),
        // Milli is upstairs in the Rehnison house; the walk does not plan down from level 1.
        stairs(
            'rehnison-down',
            '^Stairs$',
            '^Walk-down$',
            at(2528, 3332, 1, 1),
            v => started(v) && west(v) && lvl(v) === 1,
            M3,
        ),
        locOp(
            'house-ask',
            '^Door$',
            '^Open$',
            at(2533, 3274),
            v => started(v) && milliTalked(v) && !houseAsked(v) && west(v),
            M3,
            { tile: tile(2533, 3272), choices: ['kidnap victim', 'check anyway'] },
        ),
        talkTo(
            'milli',
            { npc: '^Milli Rehnison$', at: at(2531, 3330, 2, 1) },
            v => started(v) && tedTalked(v) && !milliTalked(v),
            M3,
        ),
        talkTo(
            'ted',
            { npc: '^Ted Rehnison$', at: at(2531, 3331, 2) },
            v => started(v) && bookReturned(v) && !tedTalked(v) && west(v),
            M3,
        ),
        locOp('rehnisons', '^Door$', '^Open$', at(2531, 3326), v => started(v) && n(v, 'Book') > 0 && west(v), M3, {
            tile: tile(2531, 3328),
            expect: 'missing that',
        }),
        talkTo(
            'jethick',
            { npc: '^Jethick$', at: at(2540, 3305, 2) },
            v => started(v) && n(v, 'Picture') > 0 && n(v, 'Book') === 0 && !shown(v) && west(v),
            M3,
            { choices: ['looking for a woman'] },
        ),
        // --- the pipe to West Ardougne (gas mask worn) ---
        search(
            'pipe',
            '^Sewer pipe$',
            undefined,
            at(2530, 9704, 2),
            undefined,
            v => started(v) && sewer(v) && pipeOpen(v) && !freed(v) && wearing(v),
            { until: west, ...F(6) },
        ),
        talkTo(
            'edmond-sewer',
            { npc: '^Edmond$', at: at(2535, 9719, 2) },
            v => started(v) && sewer(v) && ropeTied(v) && !pipeOpen(v),
            M3,
        ),
        interactUse(
            'rope',
            '^Rope$',
            '^Sewer pipe$',
            at(2530, 9704, 2),
            v => started(v) && sewer(v) && n(v, 'Rope') > 0,
            M3,
            {
                expect: 'tie the end of the rope',
            },
        ),
        // --- the garden: buckets, then the spade ---
        interactUse(
            'dig',
            '^Spade$',
            '^Mud patch$',
            at(2566, 3330),
            v =>
                started(v) &&
                east(v) &&
                filled(v) &&
                (n(v, 'Bucket of water') === 0 || softened(v)) &&
                n(v, 'Spade') > 0 &&
                !sewer(v),
            M3,
            { tile: PATCH, expect: 'sewer' },
        ),
        interactUse(
            'pour',
            '^Bucket of water$',
            '^Mud patch$',
            at(2566, 3330),
            v => started(v) && east(v) && filled(v) && n(v, 'Bucket of water') > 0 && !softened(v),
            F(6),
            { tile: PATCH },
        ),
        phase(
            fill,
            { container: 'Bucket', area: { x: 2629, z: 3311, radius: 5 } },
            {
                name: 'fill',
                when: v => started(v) && east(v) && softenTalk(v) && !filled(v) && n(v, 'Bucket') > 0,
                maxFails: 3,
            },
        ),
        talkTo('edmond-dig', EDMOND, v => started(v) && east(v) && hasMask(v) && !softenTalk(v) && !filled(v), M3),
        wear('wear-mask', ['Gas mask'], v => started(v) && n(v, 'Gas mask') > 0),
        // The berries lie inside the wood (the Loose Railing is the only way): the walk out squeezes back through it.
        walk(
            'leave-wood',
            { x: 2650, z: 3310 },
            v => started(v) && n(v, 'Dwellberries') > 0 && !hasMask(v) && inWood(v),
            M3,
            { tolerance: 4, waypoints: [{ x: 2725, z: 3485 }] },
        ),
        talkTo(
            'alrena',
            ALRENA,
            v => started(v) && east(v) && !inWood(v) && n(v, 'Dwellberries') > 0 && !hasMask(v),
            M3,
        ),
        // The Forester gate (2650,3469) is locked and its dialog traps the walk: reach the berry (2667,3494) from the east
        // (the walk squeezes through the Loose Railing at 2662,3500).
        walk(
            'to-berries',
            { x: 2668, z: 3492 },
            v => started(v) && east(v) && n(v, 'Dwellberries') === 0 && !hasMask(v) && !nearBerries(v),
            M3,
            {
                tolerance: 2,
                waypoints: [
                    { x: 2650, z: 3300 },
                    { x: 2725, z: 3485 },
                ],
            },
        ),
        phase(
            pickup,
            {
                area: { x: 2666, z: 3488, radius: 9 },
                items: [{ item: 'Dwellberries', count: 1 }],
                maxWaitTicks: 300,
            },
            {
                name: 'berries',
                when: v => started(v) && (east(v) || inWood(v)) && n(v, 'Dwellberries') === 0 && !hasMask(v),
                maxFails: 3,
            },
        ),
        // --- the start: spade and picture from Edmond's house, then Edmond ---
        phase(
            pickup,
            {
                area: { x: 2575, z: 3333, radius: 6 },
                items: [
                    { item: 'Spade', count: 1 },
                    { item: 'Picture', count: 1 },
                ],
            },
            {
                name: 'collect',
                when: v => !done(v) && east(v) && (n(v, 'Spade') === 0 || n(v, 'Picture') === 0),
                maxFails: 3,
            },
        ),
        talkTo('start', EDMOND, v => v.quest(ID) === 'none', M3, {
            choices: ["What's happened", 'Can I help find her'],
        }),
    ],
    // The quest tab, the dialog and message events that mark each step, the mask and the place under the city; the
    // berries and food of a fetch cycle are not progress.
    progress: v =>
        `${progressFlags(v, ID, [
            ['mask', hasMask],
            ['filled', filled],
            ['soft', softened],
            ['rope', ropeTied],
            ['pipe', pipeOpen],
            ['shown', shown],
            ['book', bookReturned],
            ['ted', tedTalked],
            ['milli', milliTalked],
            ['house', houseAsked],
            ['clerk', clerkAsked],
            ['freed', freed],
        ])}|${sewer(v) ? 'sewer' : basement(v) ? 'basement' : insideHouse(v) ? 'house' : ''}`,
});
