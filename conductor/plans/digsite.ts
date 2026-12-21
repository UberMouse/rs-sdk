// Digsite Quest (server/content/scripts/quests/quest_itexam/*.rs2, id itexam; the quest tab shows only red/yellow/green,
// so every stage is read from held items, the floor and the position).
//   Shop: tinderbox + chisel (Falador general store), vial + pestle and mortar (Jatix, Taverley), cup of tea (Varrock).
//   Examiner (start, Unstamped letter) -> Curator in the Varrock museum (Stamped letter) -> Examiner (exam 1 starts
//   and is failed on purpose: no errands yet).
//   Exam 1: the three Students (identical names, told apart by where they stand) each want a rock sample: 1 from a
//   Digsite workman's pocket (Steal-from), 3 from a bush, 2 from the panning points (tea for the Panning guide, a
//   panning tray from the ground); the samples are handed in only when all three are held.
//   Exams 2 and 3: talk to the three Students (their tips), the third exam also wants an Opal for Student 2 (panned
//   uncut opal cut with the chisel); the answers are in the exam choices below.
//   Then dig at a level 3 site (trowel, specimen jar, specimen brush) for the Talisman of Zaros -> Terry (Invitation
//   letter) -> a workman (permit; the Book on chemicals is taken first and marks "permit given").
//   Cave: rope on the winch, Arcenia root (ground), chest key from the cave workman; chest -> powder, barrel + vial ->
//   liquid, Terry names them; mix with ground charcoal and the root; compound on the Brick, tinderbox from the exact
//   tile (3379,9826) -> blast; Stone tablet (ground, skeleton cave) -> Terry.
// Restart-safe: phases come from held items, the quest tab, the floor and the position.
import { phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import {
    at,
    buy,
    combine,
    dialog,
    F,
    interactUse,
    itemOp,
    locOp,
    one,
    search,
    talkTo,
    talkUse,
    tile,
    walk,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { dialogOpen, hasId, lvl, px, pz, started as questStarted } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import pickup from '@conductor/tasks/pickup';
import { chebyshev } from '@conductor/lib/util';

const ID = 'itexam';
// obj ids of items that share a name
const TRAY_EMPTY = 677;
const TRAY_MUD = 679;
const MIX_PRE = 705;
const MIX_POST = 706;

const n = (v: PlanView, name: string) => v.inv(name);
const surface = (v: PlanView) => pz(v) < 6000 && lvl(v) === 0;
const near = (v: PlanView, x: number, z: number, r: number) =>
    surface(v) && chebyshev({ x: px(v), z: pz(v) }, { x, z }) <= r;
const inCave153 = (v: PlanView) => pz(v) >= 9790 && pz(v) <= 9860 && px(v) >= 3330;
const inCave152 = (v: PlanView) => pz(v) >= 9725 && pz(v) < 9790 && px(v) >= 3330;

// Where the three Student kinds stand (spawn tiles; each wanders 2): a spot with only that kind near it.
const S1 = { x: 3363, z: 3397 };
const S3 = { x: 3349, z: 3410 };
const S2 = { x: 3348, z: 3424 };
const nearS1 = (v: PlanView) => near(v, S1.x, S1.z, 5);
const nearS3 = (v: PlanView) => near(v, S3.x, S3.z, 5);
const nearS2 = (v: PlanView) => near(v, S2.x, S2.z, 5);
const nearAnyStudent = (v: PlanView) => nearS1(v) || nearS3(v) || nearS2(v);
const spot = (s: { x: number; z: number }) => at(s.x, s.z, 1, 0);
const student = (s: { x: number; z: number }) => ({ npc: 'Student', at: spot(s) });
const EXAMINER = { npc: 'Examiner', at: at(3361, 3343, 3, 0) };
const TERRY = { npc: 'Archaeological expert', at: at(3355, 3334, 3, 0) };

// stage by items
const started = (v: PlanView) => questStarted(v, ID);
const cert1 = (v: PlanView) => n(v, 'Level 1 certificate') > 0;
const cert2 = (v: PlanView) => n(v, 'Level 2 certificate') > 0;
const cert3 = (v: PlanView) => n(v, 'Level 3 certificate') > 0;
const letters = (v: PlanView) => n(v, 'Unstamped letter') + n(v, 'Stamped letter');
const samples = (v: PlanView) => n(v, 'Rock sample 1') + n(v, 'Rock sample 2') + n(v, 'Rock sample 3');
const stage2 = (v: PlanView) => started(v) && letters(v) === 0 && !cert1(v) && !(nearS2(v) && samples(v) === 0);
const opalReady = (v: PlanView) => n(v, 'Opal') + n(v, 'Uncut opal') > 0;
const permit = (v: PlanView) => n(v, 'Book on chemicals') > 0 && n(v, 'Invitation letter') === 0;
const root = (v: PlanView) => n(v, 'Arcenia root');
const compound = (v: PlanView) => n(v, 'Chemical compound');
const pre = (v: PlanView) => (hasId(v, MIX_PRE) ? 1 : 0);
const post = (v: PlanView) => (hasId(v, MIX_POST) ? 1 : 0);
// the powder side of the chain (the liquid side is made at the barrel before the first cave visit)
const powderChain = (v: PlanView) =>
    n(v, 'Chemical powder') + n(v, 'Ammonium nitrate') + pre(v) + post(v) + compound(v);
// Visit 1 (private winch at (3370,3428), lands in the west part: workman, key, root) and visit 2 (winch at
// (3352,3417), lands in the east part: the bricks); the two parts of the cave are not connected before the blast.
const WINCH1 = { x: 3352, z: 3417 };
const WINCH2 = { x: 3370, z: 3428 };
const wantDown1 = (v: PlanView) =>
    permit(v) && surface(v) && compound(v) === 0 && root(v) === 0 && n(v, 'Chest key') === 0 && powderChain(v) === 0;
const wantDown2 = (v: PlanView) => permit(v) && surface(v) && compound(v) > 0;
const nearW = (v: PlanView, w: { x: number; z: number }) => near(v, w.x, w.z, 2);
const west = (v: PlanView) => inCave153(v) && px(v) < 3362;
const east = (v: PlanView) => inCave153(v) && px(v) >= 3362;
const trayMud = (v: PlanView) => hasId(v, TRAY_MUD);
const trayEmpty = (v: PlanView) => hasId(v, TRAY_EMPTY);

const BRICK = { x: 3379, z: 9826 };
const nearBrick = (v: PlanView) => inCave153(v) && chebyshev({ x: px(v), z: pz(v) }, BRICK) <= 2;

const JUNK = [
    'Buttons',
    'Belt buckle',
    'Broken armour',
    'Damaged armour',
    'Broken arrow',
    'Broken staff',
    'Old tooth',
    'Broken glass',
    'Bones',
    'Nuggets',
    'Uncut jade',
    'Spade',
    'Leather gloves',
    'Bucket',
    'Iron dagger',
    'Rock sample',
    'Crushed gemstone',
    'Black med helm',
    'Bronze spear',
    'Throwing knife',
    'Old boots',
    'Leather boots',
    'Needle',
    'Pie dish',
    'Clay',
    'Oyster',
    'Vase',
    'Rusty sword',
    'Copper ore',
    'Rotten apple',
    'Ceramic remains',
];

// Use an item on an NPC: lib/phases has no builder for it (interactUse targets locs), and eight phases here do it.
const giveNpc = (name: string, npc: string, item: string, spotAt: { x: number; z: number }, when: Predicate) =>
    phase(interact, { target: 'npc', name: npc, use: { item }, at: spotAt }, { name, when });
const giveTerry = (name: string, item: string, when: Predicate) =>
    giveNpc(name, '^Archaeological expert$', item, TERRY.at, when);

// A steal that fails changes nothing, and the plan's idle rail ends the plan on it: two phases that walk the bot
// between the west and east side of the dig site make every run move.
const stealPhases = (name: string, wanted: (v: PlanView) => boolean) =>
    [
        { suffix: 'east', x: 3357, z: 3415, side: (v: PlanView) => px(v) < 3352 },
        { suffix: 'west', x: 3347, z: 3411, side: (v: PlanView) => px(v) >= 3352 },
    ].map(a =>
        phase(
            interact,
            { target: 'npc', name: '^Digsite workman$', option: '^Steal-from$', at: at(a.x, a.z, 1, 0) },
            { name: `${name}-${a.suffix}`, when: v => wanted(v) && a.side(v), ...F(40) },
        ),
    );

// The quest tab and the exam certificates and key items held; the stealing and winch cycles do not count.
const FLAGS: [string, (v: PlanView) => boolean][] = [
    ['cert1', cert1],
    ['cert2', cert2],
    ['cert3', cert3],
    ['letters', v => letters(v) > 0],
    ['samples', v => samples(v) > 0],
    ['permit', permit],
    ['root', v => root(v) > 0],
    ['compound', v => compound(v) > 0],
];

export default questPlan(ID, {
    name: 'digsite',
    description:
        'Digsite Quest: shop, examiner + curator, three exams (student rock samples, tips, opal), talisman dig, mine shaft permit, chemicals and compound, blast the bricks, stone tablet to Terry.',
    phases: [
        dialog('dialog', dialogOpen, { onFail: 'continue' }),

        // ---- junk dropped when the pack runs low ----
        ...JUNK.map(name =>
            phase(
                items,
                { drop: [{ item: `^${name}$` }] },
                { name: `drop-${name.toLowerCase().replace(/ /g, '-')}`, when: v => n(v, name) > 0 && v.free < 5 },
            ),
        ),

        // stage 5 onward: the panning tray is spent, and the workman steals leave spare brushes
        phase(
            items,
            { drop: [{ item: '^Panning tray$' }] },
            { name: 'drop-tray', when: v => cert3(v) && n(v, 'Panning tray') > 0 && v.free < 5 },
        ),
        phase(
            items,
            { drop: [{ item: '^Specimen brush$', count: 1 }] },
            { name: 'drop-brush', when: v => n(v, 'Specimen brush') > 1 && v.free < 5 },
        ),

        // ---- the end: tablet ----
        giveTerry('tablet-hand', '^Stone tablet$', v => n(v, 'Stone tablet') > 0 && surface(v)),
        locOp(
            'ladder-out',
            '^Rope$',
            '^Climb-up$',
            at(3370, 9763, 1, 0),
            v => n(v, 'Stone tablet') > 0 && inCave152(v),
        ),
        phase(
            pickup,
            { area: { x: 3374, z: 9747, radius: 4 }, items: [{ item: 'Stone tablet', count: 1 }] },
            { name: 'tablet', when: v => inCave152(v) && n(v, 'Stone tablet') === 0 },
        ),

        // ---- the cave before the blast ----
        interactUse(
            'ignite',
            '^Tinderbox$',
            '^Brick$',
            at(BRICK.x, BRICK.z, 1, 0),
            v => nearBrick(v) && compound(v) === 0 && n(v, 'Tinderbox') > 0,
            { onFail: 'continue' },
            { tile: tile(3379, 9825), expect: 'explosion|noise|bones' },
        ),
        interactUse(
            'pour',
            '^Chemical compound$',
            '^Brick$',
            at(BRICK.x, BRICK.z, 1, 0),
            v => inCave153(v) && compound(v) > 0,
            undefined,
            { tile: tile(3379, 9825) },
        ),
        locOp(
            'ladder-up-west',
            '^Rope$',
            '^Climb-up$',
            at(3353, 9817, 1, 0),
            v => west(v) && root(v) > 0 && n(v, 'Chest key') > 0,
        ),
        locOp(
            'ladder-up-east',
            '^Rope$',
            '^Climb-up$',
            at(3370, 9827, 1, 0),
            v => east(v) && compound(v) === 0 && !nearBrick(v),
        ),
        talkTo(
            'workman-key',
            { npc: 'Digsite workman', at: at(3352, 9821, 2, 0) },
            v => west(v) && root(v) > 0 && n(v, 'Chest key') === 0 && powderChain(v) === 0,
            F(4),
            {
                choices: [
                    'invited to research',
                    'chest key',
                    'suppose I could use',
                    '^Please\\?',
                    'go on',
                    '^Pretty please!$',
                    'sugar on top',
                ],
            },
        ),
        phase(
            pickup,
            { area: { x: 3351, z: 9822, radius: 5 }, items: [{ item: 'Arcenia root', count: 1 }] },
            { name: 'root', when: v => west(v) && root(v) === 0 && post(v) === 0 && compound(v) === 0 },
        ),

        // ---- surface chemistry (permit given) ----
        combine(
            'mix-compound',
            { use: '^Arcenia root$', on: { name: '^Mixed chemicals$', id: MIX_POST } },
            v => root(v) > 0 && post(v) > 0,
        ),
        combine(
            'mix-charcoal',
            { use: '^Ground charcoal$', on: { name: '^Mixed chemicals$', id: MIX_PRE } },
            v => n(v, 'Ground charcoal') > 0 && pre(v) > 0,
        ),
        combine(
            'mix-nitro',
            { use: '^Nitroglycerin$', on: '^Ammonium nitrate$' },
            v => n(v, 'Nitroglycerin') > 0 && n(v, 'Ammonium nitrate') > 0,
        ),
        combine(
            'grind',
            { use: '^Pestle and mortar$', on: '^Charcoal$' },
            v => n(v, 'Charcoal') > 0 && n(v, 'Pestle and mortar') > 0,
        ),
        giveTerry('terry-powder', '^Chemical powder$', v => n(v, 'Chemical powder') > 0 && surface(v)),
        giveTerry('terry-liquid', '^Unidentified liquid$', v => n(v, 'Unidentified liquid') > 0 && surface(v)),
        talkUse(
            'barrel',
            ['^Trowel$', '^Vial$'],
            '^Barrel$',
            undefined,
            at(3364, 3377, 2, 0),
            v => permit(v) && surface(v) && n(v, 'Vial') > 0,
        ),
        interactUse(
            'chest-open',
            '^Chest key$',
            '^Chest$',
            at(3374, 3378, 2, 0),
            v => permit(v) && surface(v) && n(v, 'Chest key') > 0,
        ),
        search(
            'chest-search',
            '^Chest$',
            undefined,
            at(3374, 3378, 2, 0),
            undefined,
            v => permit(v) && surface(v) && root(v) > 0 && n(v, 'Chest key') === 0 && powderChain(v) === 0,
            { onFail: 'continue' },
        ),
        search(
            'charcoal',
            '^Specimen tray$',
            undefined,
            at(3367, 3386, 2, 0),
            '^\\s*You find',
            v =>
                permit(v) &&
                surface(v) &&
                n(v, 'Specimen jar') > 0 &&
                n(v, 'Charcoal') + n(v, 'Ground charcoal') + post(v) + compound(v) === 0,
        ),
        ...stealPhases(
            'steal-tools',
            v =>
                cert3(v) &&
                surface(v) &&
                v.free >= 4 &&
                (n(v, 'Specimen brush') === 0 ||
                    (n(v, 'Rope') < 2 && n(v, 'Book on chemicals') === 0) ||
                    (wantDown1(v) && n(v, 'Rope') === 0)),
        ),
        interactUse(
            'tie-1',
            '^Rope$',
            '^Winch$',
            at(WINCH2.x, WINCH2.z, 2, 0),
            v => wantDown1(v) && n(v, 'Rope') === 2,
            undefined,
            { tile: WINCH2 },
        ),
        locOp(
            'descend-1',
            '^Winch$',
            '^Operate$',
            at(WINCH2.x, WINCH2.z, 2, 0),
            v => wantDown1(v) && n(v, 'Rope') === 1,
            undefined,
            { tile: WINCH2 },
        ),
        interactUse(
            'tie-2',
            '^Rope$',
            '^Winch$',
            at(WINCH1.x, WINCH1.z, 2, 0),
            v => wantDown2(v) && n(v, 'Rope') > 0,
            undefined,
            { tile: WINCH1 },
        ),
        locOp(
            'descend-2',
            '^Winch$',
            '^Operate$',
            at(WINCH1.x, WINCH1.z, 2, 0),
            v => wantDown2(v) && nearW(v, WINCH1) && n(v, 'Rope') === 0,
            undefined,
            { tile: WINCH1 },
        ),

        // ---- permit: Terry's letter, the marker book, the workman ----
        giveNpc(
            'workman-letter',
            '^Digsite workman$',
            '^Invitation letter$',
            at(3354, 3408, 3, 0),
            v => n(v, 'Invitation letter') > 0 && n(v, 'Book on chemicals') > 0,
        ),
        search(
            'book',
            '^Bookcase$',
            tile(3366, 3334),
            at(3366, 3335, 1, 0),
            undefined,
            v => n(v, 'Invitation letter') > 0 && n(v, 'Book on chemicals') === 0,
        ),
        giveTerry('terry-talisman', '^Talisman of zaros$', v => n(v, 'Talisman of zaros') > 0),
        interactUse(
            'dig',
            '^Trowel$',
            '^Soil$',
            at(3353, 3408, 2, 0),
            v =>
                surface(v) &&
                cert3(v) &&
                n(v, 'Book on chemicals') === 0 &&
                n(v, 'Invitation letter') === 0 &&
                n(v, 'Talisman of zaros') === 0 &&
                n(v, 'Specimen jar') > 0 &&
                n(v, 'Specimen brush') > 0 &&
                n(v, 'Trowel') > 0 &&
                v.free >= 3,
            F(30),
            { expect: 'find|clean' },
        ),

        // ---- exam 3 ----
        talkTo('exam3', EXAMINER, v => cert2(v) && !cert3(v) && nearS2(v) && n(v, 'Opal') === 0, undefined, {
            choices: ['ready for the last exam', 'specimen jars', 'short strokes', 'keep them away'],
        }),
        talkTo('student2-opal', student(S2), v => cert2(v) && !cert3(v) && nearS2(v) && n(v, 'Opal') > 0),
        talkTo('student2-ask', student(S2), v => cert2(v) && !cert3(v) && nearS3(v) && n(v, 'Opal') > 0),
        talkTo('student3-tip3', student(S3), v => cert2(v) && !cert3(v) && nearS1(v) && n(v, 'Opal') > 0),
        talkTo('student1-tip3', student(S1), v => cert2(v) && !cert3(v) && !nearAnyStudent(v) && n(v, 'Opal') > 0),

        // ---- exam 2 ----
        talkTo('exam2', EXAMINER, v => cert1(v) && !cert2(v) && nearS2(v), undefined, {
            choices: ['ready for the next exam', 'rough form', 'carefully handled', 'cleaving point'],
        }),
        talkTo('student2-tip2', student(S2), v => cert1(v) && !cert2(v) && nearS3(v)),
        talkTo('student3-tip2', student(S3), v => cert1(v) && !cert2(v) && nearS1(v)),
        talkTo('student1-tip2', student(S1), v => cert1(v) && !cert2(v) && !nearAnyStudent(v)),

        // ---- opal (any stage after the quest starts, while none is held) ----
        combine(
            'cut-opal',
            { use: '^Chisel$', on: '^Uncut opal$' },
            v => n(v, 'Uncut opal') > 0 && n(v, 'Opal') === 0 && n(v, 'Chisel') > 0,
            // a low Crafting level smashes some opals ("Nothing interesting happens", a Crushed gemstone): pan another
            F(15),
        ),

        // ---- exam 1 ----
        talkTo(
            'exam1',
            EXAMINER,
            v => started(v) && !cert1(v) && letters(v) === 0 && nearS2(v) && samples(v) === 0,
            undefined,
            {
                choices: [
                    'certainly',
                    'study of the earth',
                    'All that have passed the appropriate',
                    'Gloves and boots',
                ],
            },
        ),
        giveNpc(
            'deliver-2',
            '^Student$',
            '^Rock sample 3$',
            spot(S2),
            v => stage2(v) && n(v, 'Rock sample 3') > 0 && samples(v) === 1,
        ),
        giveNpc(
            'deliver-3',
            '^Student$',
            '^Rock sample 2$',
            spot(S3),
            v => stage2(v) && n(v, 'Rock sample 3') > 0 && n(v, 'Rock sample 2') > 0 && samples(v) === 2,
        ),
        giveNpc(
            'deliver-1',
            '^Student$',
            '^Rock sample 1$',
            spot(S1),
            v => stage2(v) && samples(v) === 3 && opalReady(v),
        ),
        itemOp('pan-search', '^Panning tray$', '^Search$', v => stage2(v) && trayMud(v)),
        locOp(
            'pan',
            '^Panning point$',
            '^Look$',
            at(3378, 3374, 2, 0),
            v =>
                stage2(v) &&
                trayEmpty(v) &&
                n(v, 'Cup of tea') === 0 &&
                n(v, 'Rock sample 1') > 0 &&
                n(v, 'Rock sample 3') > 0 &&
                (n(v, 'Rock sample 2') === 0 || !opalReady(v)),
            F(30),
            { expect: 'lift the full tray' },
        ),
        phase(
            pickup,
            { area: { x: 3369, z: 3379, radius: 4 }, items: [{ item: 'Panning tray', count: 1 }] },
            {
                name: 'tray',
                when: v =>
                    stage2(v) &&
                    n(v, 'Panning tray') === 0 &&
                    n(v, 'Cup of tea') === 0 &&
                    n(v, 'Rock sample 1') > 0 &&
                    n(v, 'Rock sample 3') > 0,
            },
        ),
        talkTo(
            'guide-tea',
            { npc: 'Panning guide', at: at(3376, 3377, 2, 0) },
            v => stage2(v) && n(v, 'Cup of tea') > 0 && n(v, 'Rock sample 1') > 0 && n(v, 'Rock sample 3') > 0,
        ),
        search(
            'bush',
            '^Bush$',
            tile(3357, 3372),
            at(3357, 3373, 1, 0),
            undefined,
            v => stage2(v) && n(v, 'Rock sample 1') > 0 && n(v, 'Rock sample 3') === 0 && n(v, 'Rock sample 2') === 0,
        ),
        ...stealPhases('steal', v => stage2(v) && samples(v) === 0 && v.free >= 4),

        // ---- stage 5: the dig needs a jar and a brush; the winch needs a rope ----
        search(
            'jar',
            '^Sacks$',
            tile(3359, 3398),
            at(3359, 3399, 1, 0),
            undefined,
            v => cert3(v) && n(v, 'Specimen jar') === 0 && n(v, 'Stone tablet') === 0,
        ),

        // ---- the start: the stamp, the letter, the shopping ----
        talkTo('letter-in', EXAMINER, v => started(v) && n(v, 'Stamped letter') > 0, undefined, {
            choices: ['.', '.', '.'],
        }),
        talkTo(
            'curator',
            { npc: 'Curator', at: at(3255, 3445, 3, 0) },
            v => started(v) && n(v, 'Unstamped letter') > 0,
        ),
        talkTo(
            'start',
            EXAMINER,
            v =>
                v.quest(ID) === 'none' &&
                n(v, 'Tinderbox') > 0 &&
                n(v, 'Chisel') > 0 &&
                n(v, 'Vial') > 0 &&
                n(v, 'Pestle and mortar') > 0 &&
                n(v, 'Cup of tea') > 0,
            undefined,
            { choices: ['take an exam'] },
        ),
        walk(
            'to-varrock',
            { x: 3253, z: 3420, level: 0 },
            v =>
                v.quest(ID) === 'none' &&
                n(v, 'Cup of tea') === 0 &&
                n(v, 'Vial') > 0 &&
                n(v, 'Pestle and mortar') > 0 &&
                px(v) < 3150,
            undefined,
            {
                tolerance: 4,
                waypoints: [
                    { x: 3080, z: 3420 },
                    { x: 3185, z: 3436 },
                ],
            },
        ),
        buy(
            'shop-tea',
            'Tea seller',
            { x: 3271, z: 3411 },
            one('Cup of tea'),
            v =>
                v.quest(ID) === 'none' &&
                n(v, 'Cup of tea') === 0 &&
                n(v, 'Tinderbox') > 0 &&
                n(v, 'Chisel') > 0 &&
                n(v, 'Vial') > 0 &&
                n(v, 'Pestle and mortar') > 0,
        ),
        buy(
            'shop-jatix',
            'Jatix',
            { x: 2899, z: 3427 },
            one('Vial', 'Pestle and mortar'),
            v =>
                v.quest(ID) === 'none' &&
                n(v, 'Tinderbox') > 0 &&
                n(v, 'Chisel') > 0 &&
                (n(v, 'Vial') === 0 || n(v, 'Pestle and mortar') === 0),
        ),
        buy(
            'shop-falador',
            'Shop keeper',
            { x: 2956, z: 3388 },
            one('Tinderbox', 'Chisel'),
            v => v.quest(ID) === 'none' && (n(v, 'Tinderbox') === 0 || n(v, 'Chisel') === 0),
        ),
    ],
    progress: v => progressFlags(v, ID, FLAGS),
});
