// Dwarf Cannon (server scripts: quests/quest_mcannon/scripts/, varp mcannon 0-10, 11 = done), start to done.
// The quest tab shows only none/started/done, so the stages ride on held items, position and the dialog history:
//   0 -> 1 Dwarf Commander (camp 2571,3463): six Railings; 1: replace the six broken railings (loc ids 15-20, "Try to
//   replace", a Crafting roll, a failed try cuts 3 HP); report (-> 2); 2: the watchtower south (ladder 2570,3441), take the
//   Dwarf remains, hand them in (-> 3); 3: the cave entrance by the goblins (~2623,3394) -> 4 -> the crate with Lollk
//   (cave) -> 5; back to the Commander (Tool kit, -> 6); the Broken MultiCannon in the shed (door 2576,3461): the first
//   inspect (-> 7), then Pipe, Barrel, Axle, Shaft (Crafting/Smithing rolls) and a last inspect (-> 8); the Commander
//   (-> 9, send to Nulodion, Ice Mountain south 3011,3453, door 3015,3453); Nulodion gives the notes and the mould (-> 10);
//   the Commander takes them (-> done).
// Start save: lib:dwarf-cannon-start (Crafting 85, Smithing 87 so the repair rolls rarely fail; 10 swordfish; nothing else).
// Restart-safe: gates read held items, the position, locs and the dialog and message history, never run counts.
// A failed railing try changes nothing the idle rail sees, so a `nudge` walk to a fresh tile follows each failure.
import { type PlanView, phase } from '@conductor/lib/plan';
import { at, dialog, F, ladderDown, ladderUp, locOp, search, talkTo, tile, walk } from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { dialogOpen, heard, lvl as level, px, pz, started as questStarted } from '@conductor/plans/lib/view';
import pickup from '@conductor/tasks/pickup';

const ID = 'mcannon';
const n = (v: PlanView, name: string) => v.inv(name);
const started = (v: PlanView) => questStarted(v, ID);
const surface = (v: PlanView) => pz(v) < 6000;

const railings = (v: PlanView) => n(v, 'Railing');
const remains = (v: PlanView) => n(v, 'Dwarf remains');
const kit = (v: PlanView) => n(v, 'Tool kit');
const mould = (v: PlanView) => n(v, 'Ammo mould');
const notes = (v: PlanView) => n(v, "Nulodion's notes.");

const toldTower = (v: PlanView) => heard(v, /Black Guard watch tower/i);
const handedRemains = (v: PlanView) => heard(v, /seek out the Goblins base/i);
const freedChild = (v: PlanView) => heard(v, /Thank the heavens, you saved me/i);
const fixedCannon = (v: PlanView) => heard(v, /working order/i);
const sentToNulodion = (v: PlanView) => heard(v, /located just South of the Ice Mountain/i);

const CAMP = at(2571, 3462, 3);
const COMMANDER = { npc: '^Dwarf Commander$', at: CAMP };
const CANNON = at(2576, 3461, 3);

// The six broken railings, loc ids 15-20 (id 14 is a sound one), in the order tried, with the Commander's six held.
const BROKEN = [
    { x: 2572, z: 3460 },
    { x: 2564, z: 3460 },
    { x: 2559, z: 3462 },
    { x: 2557, z: 3464 },
    { x: 2558, z: 3472 },
    { x: 2556, z: 3475 },
];
// Nudge targets inside the camp, spaced so each walk really moves; picked by HP so repeated failures differ.
const NUDGE = [
    { x: 2563, z: 3464 },
    { x: 2566, z: 3464 },
    { x: 2569, z: 3465 },
    { x: 2572, z: 3465 },
    { x: 2565, z: 3468 },
    { x: 2568, z: 3469 },
    { x: 2571, z: 3469 },
];
const failedTry = (v: PlanView) => {
    const last = v.last?.phase ?? '';
    const k = /^fix-(\d)$/.exec(last);
    return k !== null && railings(v) === 6 - Number(k[1]);
};

const railingPhases = BROKEN.map((r, i) =>
    locOp(
        `fix-${i}`,
        '^Railing$',
        '^Inspect$',
        at(r.x, r.z, 2),
        v => started(v) && railings(v) === 6 - i && !(failedTry(v) && v.last?.phase === `fix-${i}`),
        F(6),
        { tile: r, expect: 'railing is broken', choices: ['Try to replace'] },
    ),
);

const nudgePhases = NUDGE.map((t, i) =>
    walk(`nudge-${i}`, t, v => started(v) && failedTry(v) && v.hp.current % NUDGE.length === i, F(3), {
        tolerance: 1,
    }),
);

export default questPlan(ID, {
    name: 'dwarf-cannon',
    description:
        'Dwarf Cannon: the Commander, six railings, the watchtower remains, Lollk in the goblin cave, the cannon repair in the shed, Nulodion at Ice Mountain, back to the Commander.',
    // The quest tab and the story's key items and events; railing and nudge retries do not count.
    progress: v =>
        progressFlags(v, ID, [
            ['tower', toldTower],
            ['remains', w => remains(w) > 0],
            ['handed', handedRemains],
            ['child', freedChild],
            ['railings', w => railings(w) > 0],
            ['fixed', fixedCannon],
            ['nulodion', sentToNulodion],
            ['notes', w => notes(w) > 0],
            ['mould', w => mould(w) > 0],
            ['kit', w => kit(w) > 0],
        ]),
    phases: [
        dialog('dialog', dialogOpen, { onFail: 'continue' }),
        // --- the finish ---
        talkTo('finish', COMMANDER, v => started(v) && surface(v) && mould(v) > 0 && notes(v) > 0, { maxFails: 3 }),
        talkTo(
            'nulodion',
            { npc: '^Nulodion$', at: at(3011, 3453, 2) },
            v => started(v) && surface(v) && sentToNulodion(v) && mould(v) === 0,
            { maxFails: 3 },
        ),
        talkTo(
            'to-nulodion',
            COMMANDER,
            v => started(v) && surface(v) && kit(v) > 0 && fixedCannon(v) && !sentToNulodion(v) && mould(v) === 0,
            { maxFails: 3 },
            { choices: ['just for you'] },
        ),
        // --- the cannon in the shed ---
        locOp(
            'inspect-last',
            '^Broken MultiCannon$',
            '^Inspect$',
            CANNON,
            v => started(v) && kit(v) > 0 && !fixedCannon(v) && heard(v, /fix the <?shaft/i) && !sentToNulodion(v),
            F(4),
            { expect: 'working order' },
        ),
        ...['pipe', 'barrel', 'axle', 'shaft'].map((part, i, all) =>
            locOp(
                `repair-${part}`,
                '^Broken MultiCannon$',
                '^Inspect$',
                CANNON,
                v =>
                    started(v) &&
                    kit(v) > 0 &&
                    heard(v, /better fix it with the toolkit|damaged components/i) &&
                    !fixedCannon(v) &&
                    !sentToNulodion(v) &&
                    all.slice(0, i).every(p => heard(v, new RegExp(`fix the <?${p}`, 'i'))) &&
                    !heard(v, new RegExp(`fix the <?${part}`, 'i')),
                F(4),
                { choices: [part] },
            ),
        ),
        locOp(
            'inspect-first',
            '^Broken MultiCannon$',
            '^Inspect$',
            CANNON,
            v =>
                started(v) &&
                kit(v) > 0 &&
                !heard(v, /better fix it with the toolkit|damaged components|fix the <?pipe/i) &&
                !fixedCannon(v) &&
                !sentToNulodion(v),
            { maxFails: 3 },
        ),
        // --- Lollk is back: the Commander gives the Tool kit ---
        talkTo(
            'toolkit',
            COMMANDER,
            v => started(v) && surface(v) && freedChild(v) && kit(v) === 0 && !fixedCannon(v) && !sentToNulodion(v),
            { maxFails: 3 },
            { choices: ["Ok, I'll see what I can do"] },
        ),
        // --- the goblin cave ---
        locOp(
            'cave-out',
            '^Mud pile$',
            '^Climb-over$',
            at(2620, 9797),
            v => started(v) && !surface(v) && freedChild(v),
            { until: v => surface(v), maxFails: 3 },
            { tile: tile(2621, 9796) },
        ),
        search(
            'crate',
            '^Crate$',
            tile(2571, 9850),
            at(2570, 9850, 2),
            'Thank the heavens',
            v =>
                started(v) &&
                !surface(v) &&
                !freedChild(v) &&
                Math.abs(px(v) - 2571) <= 12 &&
                Math.abs(pz(v) - 9851) <= 12,
            { maxFails: 3 },
        ),
        walk(
            'cave-walk',
            { x: 2571, z: 9849 },
            v => started(v) && !surface(v) && !freedChild(v),
            { until: v => Math.abs(px(v) - 2571) <= 12 && Math.abs(pz(v) - 9851) <= 12, maxFails: 3 },
            { tolerance: 3 },
        ),
        walk(
            'to-cave',
            { x: 2621, z: 3393 },
            v =>
                started(v) &&
                surface(v) &&
                handedRemains(v) &&
                !freedChild(v) &&
                kit(v) === 0 &&
                Math.abs(px(v) - 2621) > 4,
            { until: v => !surface(v) || Math.abs(px(v) - 2621) <= 4, maxFails: 3 },
            { tolerance: 3 },
        ),
        locOp(
            'cave-in',
            '^Cave Entrance$',
            '^Enter$',
            at(2621, 3394, 3),
            v => started(v) && surface(v) && handedRemains(v) && !freedChild(v) && kit(v) === 0,
            { until: v => !surface(v), maxFails: 3 },
        ),
        // --- the watchtower ---
        talkTo('remains-in', COMMANDER, v => started(v) && surface(v) && level(v) === 0 && remains(v) > 0, {
            maxFails: 3,
        }),
        talkTo(
            'report-fences',
            COMMANDER,
            v => started(v) && surface(v) && railings(v) === 0 && !toldTower(v) && remains(v) === 0 && kit(v) === 0,
            { maxFails: 3 },
        ),
        ladderDown(
            'tower-down-1',
            at(2569, 3441),
            v => started(v) && remains(v) > 0 && level(v) === 1,
            { until: v => level(v) === 0, maxFails: 3 },
            { tile: tile(2570, 3441) },
        ),
        ladderDown(
            'tower-down-2',
            at(2569, 3443),
            v => started(v) && remains(v) > 0 && level(v) === 2,
            { until: v => level(v) === 1, maxFails: 3 },
            { tile: tile(2570, 3443) },
        ),
        phase(
            pickup,
            { area: { x: 2570, z: 3442, radius: 7, level: 2 }, items: [{ item: 'Dwarf remains' }] },
            {
                name: 'remains-take',
                when: v => started(v) && toldTower(v) && !handedRemains(v) && remains(v) === 0 && level(v) === 2,
                maxFails: 3,
            },
        ),
        ladderUp(
            'tower-up-2',
            at(2569, 3443),
            v => started(v) && toldTower(v) && !handedRemains(v) && remains(v) === 0 && level(v) === 1,
            { until: v => level(v) === 2, maxFails: 3 },
            { tile: tile(2570, 3443) },
        ),
        ladderUp(
            'tower-up-1',
            at(2569, 3441),
            v => started(v) && toldTower(v) && !handedRemains(v) && remains(v) === 0 && level(v) === 0,
            { until: v => level(v) === 1, maxFails: 3 },
            { tile: tile(2570, 3441) },
        ),
        // --- the railings ---
        ...nudgePhases,
        ...railingPhases,
        talkTo(
            'start',
            COMMANDER,
            v => v.quest(ID) === 'none' && surface(v),
            { maxFails: 3 },
            { choices: ['love to help'] },
        ),
    ],
});
