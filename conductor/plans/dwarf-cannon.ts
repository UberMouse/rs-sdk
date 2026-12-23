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
import { type PlanView } from '@conductor/lib/plan';
import {
    begun,
    type Cond,
    down,
    floor,
    go,
    heard,
    type If,
    inv,
    not,
    type O,
    op,
    questSteps,
    search,
    stage,
    started,
    talk,
    task,
    up,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { px, pz } from '@conductor/plans/lib/view';
import pickup from '@conductor/tasks/pickup';

const ID = 'mcannon';
const surface: Cond = v => pz(v) < 6000;

const railings = inv('Railing');
const remains = inv('Dwarf remains');
const kit = inv('Tool kit');
const mould = inv('Ammo mould');
const notes = inv("Nulodion's notes");

const toldTower = heard(/Black Guard watch tower/i);
const handedRemains = heard(/seek out the Goblins base/i);
const freedChild = heard(/Thank the heavens, you saved me/i);
const fixedCannon = heard(/working order/i);
const sentToNulodion = heard(/located just South of the Ice Mountain/i);
const fixedPart = (part: string) => heard(new RegExp(`fix the <?${part}`, 'i'));
const PARTS = ['pipe', 'barrel', 'axle', 'shaft'];
const nearCrate = within(2571, 9851, 12);
const atCave: Cond = v => Math.abs(px(v) - 2621) <= 4;

const commander = who('Dwarf Commander', [2571, 3462, 3]);
const cannon = (name: string, w: If, o: O & { ch?: string[]; expect?: string }) =>
    op(name, 'Broken MultiCannon', 'Inspect', [2576, 3461, 3], w, o);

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

export default questSteps(ID, {
    name: 'dwarf-cannon',
    description:
        'Dwarf Cannon: the Commander, six railings, the watchtower remains, Lollk in the goblin cave, the cannon repair in the shed, Nulodion at Ice Mountain, back to the Commander.',
    dialog: true,
    fails: { retry: 3 },
    // The quest tab and the story's key items and events; railing and nudge retries do not count.
    flags: {
        tower: toldTower,
        remains: remains.some,
        handed: handedRemains,
        child: freedChild,
        railings: railings.some,
        fixed: fixedCannon,
        nulodion: sentToNulodion,
        notes: notes.some,
        mould: mould.some,
        kit: kit.some,
    },
    steps: [
        stage(
            started(ID),
            // --- the finish ---
            stage(
                surface,
                talk('finish', commander, [mould.some, notes.some]),
                talk('nulodion', who('Nulodion', [3011, 3453, 2]), [sentToNulodion, mould.none]),
                talk('to-nulodion', commander, [kit.some, fixedCannon, not(sentToNulodion), mould.none], {
                    ch: ['just for you'],
                }),
            ),
            // --- the cannon in the shed ---
            stage(
                [kit.some, not(fixedCannon), not(sentToNulodion)],
                cannon('inspect-last', fixedPart('shaft'), { expect: 'working order', skip: 4 }),
                PARTS.map((part, i) =>
                    cannon(
                        `repair-${part}`,
                        [
                            heard(/better fix it with the toolkit|damaged components/i),
                            ...PARTS.slice(0, i).map(fixedPart),
                            not(fixedPart(part)),
                        ],
                        { ch: [part], skip: 4 },
                    ),
                ),
                cannon(
                    'inspect-first',
                    not(heard(/better fix it with the toolkit|damaged components|fix the <?pipe/i)),
                    {},
                ),
            ),
            // --- Lollk is back: the Commander gives the Tool kit ---
            talk('toolkit', commander, [surface, freedChild, kit.none, not(fixedCannon), not(sentToNulodion)], {
                ch: ["Ok, I'll see what I can do"],
            }),
            // --- the goblin cave ---
            op('cave-out', 'Mud pile', 'Climb-over', [2620, 9797], [not(surface), freedChild], {
                until: surface,
                on: [2621, 9796],
            }),
            stage(
                [not(surface), not(freedChild)],
                search('crate', 'Crate', [2570, 9850, 2], nearCrate, { on: [2571, 9850], expect: 'Thank the heavens' }),
                go('cave-walk', [2571, 9849], { tol: 3, until: nearCrate }),
            ),
            stage(
                [surface, handedRemains, not(freedChild), kit.none],
                go('to-cave', [2621, 3393], not(atCave), { tol: 3, until: v => !surface(v) || atCave(v) }),
                op('cave-in', 'Cave Entrance', 'Enter', [2621, 3394, 3], { until: not(surface) }),
            ),
            // --- the watchtower ---
            stage(
                surface,
                talk('remains-in', commander, [floor(0), remains.some]),
                talk('report-fences', commander, [railings.none, not(toldTower), remains.none, kit.none]),
            ),
            stage(
                remains.some,
                down('tower-down-1', [2569, 3441], floor(1), { until: floor(0), on: [2570, 3441] }),
                down('tower-down-2', [2569, 3443], floor(2), { until: floor(1), on: [2570, 3443] }),
            ),
            stage(
                [toldTower, not(handedRemains), remains.none],
                task(
                    'remains-take',
                    pickup,
                    { area: { x: 2570, z: 3442, radius: 7, level: 2 }, items: [{ item: 'Dwarf remains' }] },
                    floor(2),
                ),
                up('tower-up-2', [2569, 3443], floor(1), { until: floor(2), on: [2570, 3443] }),
                up('tower-up-1', [2569, 3441], floor(0), { until: floor(1), on: [2570, 3441] }),
            ),
            // --- the railings ---
            NUDGE.map((t, i) =>
                go(`nudge-${i}`, t, [failedTry, v => v.hp.current % NUDGE.length === i], { tol: 1, skip: 3 }),
            ),
            BROKEN.map((r, i) =>
                op(
                    `fix-${i}`,
                    'Railing',
                    'Inspect',
                    [r.x, r.z, 2],
                    [railings.is(6 - i), v => !(failedTry(v) && v.last?.phase === `fix-${i}`)],
                    { on: [r.x, r.z], expect: 'railing is broken', ch: ['Try to replace'], skip: 6 },
                ),
            ),
        ),
        talk('start', commander, [not(begun(ID)), surface], { ch: ['love to help'] }),
    ],
});
