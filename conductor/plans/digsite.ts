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
import { combine } from '@conductor/plans/lib/phases';
import {
    all,
    any,
    begun,
    buy,
    type Cond,
    drop,
    get,
    give,
    go,
    inv,
    item,
    mix,
    not,
    one,
    op,
    questSteps,
    raw,
    search,
    stage,
    started,
    talk,
    task,
    total,
    use,
    useEach,
    who,
    within,
} from '@conductor/plans/lib/quest-steps';
import { chebyshev } from '@conductor/lib/util';
import { hasId, lvl, px, pz } from '@conductor/plans/lib/view';
import interact from '@conductor/tasks/interact';

const ID = 'itexam';
// obj ids of items that share a name
const TRAY_EMPTY = 677;
const TRAY_MUD = 679;
const MIX_PRE = 705;
const MIX_POST = 706;

const questOn = started(ID);
const fresh = not(begun(ID));
const surface: Cond = v => pz(v) < 6000 && lvl(v) === 0;
const near = (x: number, z: number, r: number) => all(surface, within(x, z, r));
const free =
    (n: number): Cond =>
    v =>
        v.free >= n;
const lowFree: Cond = v => v.free < 5;
const inCave153: Cond = v => pz(v) >= 9790 && pz(v) <= 9860 && px(v) >= 3330;
const inCave152: Cond = v => pz(v) >= 9725 && pz(v) < 9790 && px(v) >= 3330;

// Where the three Student kinds stand (spawn tiles; each wanders 2): a spot with only that kind near it.
const S1 = [3363, 3397] as const;
const S3 = [3349, 3410] as const;
const S2 = [3348, 3424] as const;
const nearS1 = near(...S1, 5);
const nearS3 = near(...S3, 5);
const nearS2 = near(...S2, 5);
const nearAnyStudent = any(nearS1, nearS3, nearS2);
const spot = (s: readonly [number, number]) => [s[0], s[1], 1, 0] as const;
const student = (s: readonly [number, number]) => who(/Student/, spot(s));
const EXAMINER = who(/Examiner/, [3361, 3343, 3, 0]);
const TERRY = [3355, 3334, 3, 0] as const;

// stage by items
const cert1 = 'Level 1 certificate';
const cert2 = 'Level 2 certificate';
const cert3 = 'Level 3 certificate';
const letters = any('Unstamped letter', 'Stamped letter');
const samples = total(inv('Rock sample 1'), inv('Rock sample 2'), inv('Rock sample 3'));
const stage2 = all(questOn, not(letters), `!${cert1}`, not(all(nearS2, samples.none)));
const opalReady = any('Opal', 'Uncut opal');
const permit = all('Book on chemicals', '!Invitation letter');
const root = inv('Arcenia root');
const compound = inv('Chemical compound');
const pre: Cond = v => hasId(v, MIX_PRE);
const post: Cond = v => hasId(v, MIX_POST);
// the powder side of the chain (the liquid side is made at the barrel before the first cave visit)
const powderChain = any('Chemical powder', 'Ammonium nitrate', pre, post, compound.some);
// Visit 1 (private winch at (3370,3428), lands in the west part: workman, key, root) and visit 2 (winch at
// (3352,3417), lands in the east part: the bricks); the two parts of the cave are not connected before the blast.
const WINCH1 = [3352, 3417] as const;
const WINCH2 = [3370, 3428] as const;
const wantDown1 = all(permit, surface, compound.none, root.none, '!Chest key', not(powderChain));
const wantDown2 = all(permit, surface, compound.some);
const west = all(inCave153, (v => px(v) < 3362) as Cond);
const east = all(inCave153, (v => px(v) >= 3362) as Cond);
const trayMud: Cond = v => hasId(v, TRAY_MUD);
const trayEmpty: Cond = v => hasId(v, TRAY_EMPTY);

const BRICK = [3379, 9826] as const;
const nearBrick: Cond = v => inCave153(v) && chebyshev({ x: px(v), z: pz(v) }, { x: BRICK[0], z: BRICK[1] }) <= 2;

const JUNK = (
    'Buttons|Belt buckle|Broken armour|Damaged armour|Broken arrow|Broken staff|Old tooth|Broken glass|Bones|Nuggets|' +
    'Uncut jade|Spade|Leather gloves|Bucket|Iron dagger|Rock sample|Crushed gemstone|Black med helm|Bronze spear|' +
    'Throwing knife|Old boots|Leather boots|Needle|Pie dish|Clay|Oyster|Vase|Rusty sword|Copper ore|Rotten apple|' +
    'Ceramic remains'
).split('|');

// A steal that fails changes nothing, and the plan's idle rail ends the plan on it: two phases that walk the bot
// between the west and east side of the dig site make every run move.
const steal = (name: string, wanted: Cond) =>
    [
        { suffix: 'east', x: 3357, z: 3415, side: (v => px(v) < 3352) as Cond },
        { suffix: 'west', x: 3347, z: 3411, side: (v => px(v) >= 3352) as Cond },
    ].map(a =>
        task(
            `${name}-${a.suffix}`,
            interact,
            {
                target: 'npc',
                name: '^Digsite workman$',
                option: '^Steal-from$',
                at: { x: a.x, z: a.z, level: 0, tolerance: 1 },
            },
            [wanted, a.side],
            { skip: 40 },
        ),
    );
const giveTerry = (name: string, it: string, w: Cond | string | (Cond | string)[]) =>
    give(name, 'Archaeological expert', it, TERRY, w);

export default questSteps(ID, {
    name: 'digsite',
    description:
        'Digsite Quest: shop, examiner + curator, three exams (student rock samples, tips, opal), talisman dig, mine shaft permit, chemicals and compound, blast the bricks, stone tablet to Terry.',
    dialog: true,
    // The quest tab and the exam certificates and key items held; the stealing and winch cycles do not count.
    flags: {
        cert1,
        cert2,
        cert3,
        letters,
        samples: samples.some,
        permit,
        root: root.some,
        compound: compound.some,
    },
    steps: [
        // ---- junk dropped when the pack runs low ----
        JUNK.map(name => drop(`drop-${name.toLowerCase().replace(/ /g, '-')}`, [name], [name, lowFree])),

        // stage 5 onward: the panning tray is spent, and the workman steals leave spare brushes
        drop('drop-tray', ['Panning tray'], [cert3, 'Panning tray', lowFree]),
        drop('drop-brush', [{ item: 'Specimen brush', count: 1 }], [inv('Specimen brush').ge(2), lowFree]),

        // ---- the end: tablet ----
        giveTerry('tablet-hand', 'Stone tablet', ['Stone tablet', surface]),
        op('ladder-out', 'Rope', 'Climb-up', [3370, 9763, 1, 0], ['Stone tablet', inCave152]),
        get('tablet', [3374, 9747, 4], [{ item: 'Stone tablet', count: 1 }], [inCave152, '!Stone tablet']),

        // ---- the cave before the blast ----
        use('ignite', 'Tinderbox', 'Brick', [...BRICK, 1, 0], [nearBrick, compound.none, 'Tinderbox'], {
            on: [3379, 9825],
            expect: 'explosion|noise|bones',
            skip: true,
        }),
        use('pour', 'Chemical compound', 'Brick', [...BRICK, 1, 0], [inCave153, compound.some], { on: [3379, 9825] }),
        op('ladder-up-west', 'Rope', 'Climb-up', [3353, 9817, 1, 0], [west, root.some, 'Chest key']),
        op('ladder-up-east', 'Rope', 'Climb-up', [3370, 9827, 1, 0], [east, compound.none, not(nearBrick)]),
        talk(
            'workman-key',
            who(/Digsite workman/, [3352, 9821, 2, 0]),
            [west, root.some, '!Chest key', not(powderChain)],
            {
                skip: 4,
                ch: [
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
        get('root', [3351, 9822, 5], [{ item: 'Arcenia root', count: 1 }], [west, root.none, not(post), compound.none]),

        // ---- surface chemistry (permit given) ----
        raw(
            combine(
                'mix-compound',
                { use: '^Arcenia root$', on: { name: '^Mixed chemicals$', id: MIX_POST } },
                v => root.some(v) && post(v),
            ),
        ),
        raw(
            combine(
                'mix-charcoal',
                { use: '^Ground charcoal$', on: { name: '^Mixed chemicals$', id: MIX_PRE } },
                v => inv('Ground charcoal')(v) > 0 && pre(v),
            ),
        ),
        mix('mix-nitro', 'Nitroglycerin', 'Ammonium nitrate', undefined, ['Nitroglycerin', 'Ammonium nitrate']),
        mix('grind', 'Pestle and mortar', 'Charcoal', undefined, ['Charcoal', 'Pestle and mortar']),
        giveTerry('terry-powder', 'Chemical powder', ['Chemical powder', surface]),
        giveTerry('terry-liquid', 'Unidentified liquid', ['Unidentified liquid', surface]),
        stage(
            [permit, surface],
            useEach('barrel', ['Trowel', 'Vial'], 'Barrel', [3364, 3377, 2, 0], 'Vial'),
            use('chest-open', 'Chest key', 'Chest', [3374, 3378, 2, 0], 'Chest key'),
            search('chest-search', 'Chest', [3374, 3378, 2, 0], [root.some, '!Chest key', not(powderChain)], {
                skip: true,
            }),
            search(
                'charcoal',
                'Specimen tray',
                [3367, 3386, 2, 0],
                ['Specimen jar', not(any('Charcoal', 'Ground charcoal', post, compound.some))],
                { expect: '^\\s*You find' },
            ),
        ),
        steal(
            'steal-tools',
            all(
                cert3,
                surface,
                free(4),
                any('!Specimen brush', all(inv('Rope').le(1), '!Book on chemicals'), all(wantDown1, '!Rope')),
            ),
        ),
        use('tie-1', 'Rope', 'Winch', [...WINCH2, 2, 0], [wantDown1, inv('Rope').is(2)], { on: WINCH2 }),
        op('descend-1', 'Winch', 'Operate', [...WINCH2, 2, 0], [wantDown1, inv('Rope').is(1)], { on: WINCH2 }),
        use('tie-2', 'Rope', 'Winch', [...WINCH1, 2, 0], [wantDown2, 'Rope'], { on: WINCH1 }),
        op('descend-2', 'Winch', 'Operate', [...WINCH1, 2, 0], [wantDown2, near(...WINCH1, 2), inv('Rope').none], {
            on: WINCH1,
        }),

        // ---- permit: Terry's letter, the marker book, the workman ----
        give(
            'workman-letter',
            'Digsite workman',
            'Invitation letter',
            [3354, 3408, 3, 0],
            ['Invitation letter', 'Book on chemicals'],
        ),
        search('book', 'Bookcase', [3366, 3335, 1, 0], ['Invitation letter', '!Book on chemicals'], {
            on: [3366, 3334],
        }),
        giveTerry('terry-talisman', 'Talisman of zaros', 'Talisman of zaros'),
        use(
            'dig',
            'Trowel',
            'Soil',
            [3353, 3408, 2, 0],
            [
                surface,
                cert3,
                '!Book on chemicals',
                '!Invitation letter',
                '!Talisman of zaros',
                'Specimen jar',
                'Specimen brush',
                'Trowel',
                free(3),
            ],
            { expect: 'find|clean', skip: 30 },
        ),

        // ---- exam 3 ----
        stage(
            [cert2, `!${cert3}`],
            talk('exam3', EXAMINER, [nearS2, '!Opal'], {
                ch: ['ready for the last exam', 'specimen jars', 'short strokes', 'keep them away'],
            }),
            talk('student2-opal', student(S2), [nearS2, 'Opal']),
            talk('student2-ask', student(S2), [nearS3, 'Opal']),
            talk('student3-tip3', student(S3), [nearS1, 'Opal']),
            talk('student1-tip3', student(S1), [not(nearAnyStudent), 'Opal']),
        ),

        // ---- exam 2 ----
        stage(
            [cert1, `!${cert2}`],
            talk('exam2', EXAMINER, nearS2, {
                ch: ['ready for the next exam', 'rough form', 'carefully handled', 'cleaving point'],
            }),
            talk('student2-tip2', student(S2), nearS3),
            talk('student3-tip2', student(S3), nearS1),
            talk('student1-tip2', student(S1), not(nearAnyStudent)),
        ),

        // ---- opal (any stage after the quest starts, while none is held) ----
        // a low Crafting level smashes some opals ("Nothing interesting happens", a Crushed gemstone): pan another
        mix('cut-opal', 'Chisel', 'Uncut opal', undefined, ['Uncut opal', '!Opal', 'Chisel'], { skip: 15 }),

        // ---- exam 1 ----
        talk('exam1', EXAMINER, [questOn, `!${cert1}`, not(letters), nearS2, samples.none], {
            ch: ['certainly', 'study of the earth', 'All that have passed the appropriate', 'Gloves and boots'],
        }),
        stage(
            stage2,
            give('deliver-2', 'Student', 'Rock sample 3', spot(S2), ['Rock sample 3', samples.is(1)]),
            give('deliver-3', 'Student', 'Rock sample 2', spot(S3), ['Rock sample 3', 'Rock sample 2', samples.is(2)]),
            give('deliver-1', 'Student', 'Rock sample 1', spot(S1), [samples.is(3), opalReady]),
            item('pan-search', 'Panning tray', 'Search', trayMud),
            op(
                'pan',
                'Panning point',
                'Look',
                [3378, 3374, 2, 0],
                [trayEmpty, '!Cup of tea', 'Rock sample 1', 'Rock sample 3', any('!Rock sample 2', not(opalReady))],
                { expect: 'lift the full tray', skip: 30 },
            ),
            get(
                'tray',
                [3369, 3379, 4],
                [{ item: 'Panning tray', count: 1 }],
                ['!Panning tray', '!Cup of tea', 'Rock sample 1', 'Rock sample 3'],
            ),
            talk('guide-tea', who(/Panning guide/, [3376, 3377, 2, 0]), [
                'Cup of tea',
                'Rock sample 1',
                'Rock sample 3',
            ]),
            search('bush', 'Bush', [3357, 3373, 1, 0], ['Rock sample 1', '!Rock sample 3', '!Rock sample 2'], {
                on: [3357, 3372],
            }),
            steal('steal', all(samples.none, free(4))),
        ),

        // ---- stage 5: the dig needs a jar and a brush; the winch needs a rope ----
        search('jar', 'Sacks', [3359, 3399, 1, 0], [cert3, '!Specimen jar', '!Stone tablet'], { on: [3359, 3398] }),

        // ---- the start: the stamp, the letter, the shopping ----
        talk('letter-in', EXAMINER, [questOn, 'Stamped letter'], { ch: ['.', '.', '.'] }),
        talk('curator', who(/Curator/, [3255, 3445, 3, 0]), [questOn, 'Unstamped letter']),
        stage(
            fresh,
            talk('start', EXAMINER, ['Tinderbox', 'Chisel', 'Vial', 'Pestle and mortar', 'Cup of tea'], {
                ch: ['take an exam'],
            }),
            go(
                'to-varrock',
                { x: 3253, z: 3420, level: 0 },
                ['!Cup of tea', 'Vial', 'Pestle and mortar', v => px(v) < 3150],
                {
                    tol: 4,
                    p: {
                        waypoints: [
                            { x: 3080, z: 3420 },
                            { x: 3185, z: 3436 },
                        ],
                    },
                },
            ),
            buy('shop-tea', 'Tea seller', { x: 3271, z: 3411 }, one('Cup of tea'), [
                '!Cup of tea',
                'Tinderbox',
                'Chisel',
                'Vial',
                'Pestle and mortar',
            ]),
            buy('shop-jatix', 'Jatix', { x: 2899, z: 3427 }, one('Vial', 'Pestle and mortar'), [
                'Tinderbox',
                'Chisel',
                any('!Vial', '!Pestle and mortar'),
            ]),
            buy(
                'shop-falador',
                'Shop keeper',
                { x: 2956, z: 3388 },
                one('Tinderbox', 'Chisel'),
                any('!Tinderbox', '!Chisel'),
            ),
        ),
    ],
});
