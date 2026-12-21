// Witch's House (server/content/scripts/quests/quest_ball, quest id ball, varp ballquest 0-7).
// The boy (~(2929,3447)) starts it. The front door key is under the potted plant at (2900,3474) (Look-under); the door
// (2901,3473) opens with it; the diary lies on the floor upstairs at (2900,3473, level 1); the ladder (2907,3476) goes down to
// the basement (z + 6400); the iron gate (2902,9873) shocks bare hands (leather gloves worn), the cupboard (2898,9873) is
// Opened then Searched for the magnet; back up, cheese on the mouse hole (2903,3466) lures the mouse (it lives 50 ticks: the
// magnet goes on it at once), which unlocks the back door (2901,3465). Reading the diary after that moves the varp to 5, so a
// witch catch (Nora T. Hagg, patrols z 3463 x 2904-2930, Check witch.rs2) no longer resets the quest. The fountain
// (2909,3470, Check = op2) gives the shed key; the shed door (2934,3463) with the key spawns the experiment, four forms
// that each turn into the next on death; the ball is on the shed floor (2935,3460).
import { phase, type PlanView } from '@conductor/lib/plan';
import {
    at,
    buy,
    F,
    interactUse,
    one,
    itemOp,
    ladderDown,
    ladderUp,
    locOp,
    openLoc,
    search,
    stairs,
    talkTo,
    tile,
    walk,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { lastDone, lvl, near, nearNpc, px, pz, started as questStarted, wears } from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import interact from '@conductor/tasks/interact';
import pickup from '@conductor/tasks/pickup';
import wait from '@conductor/tasks/wait';

const ID = 'ball';
/** Position lags the end of a ladder interact: the last phase counts too. */
const underground = (v: PlanView) => (pz(v) > 9000 && !lastDone(v, 'up')) || lastDone(v, 'down');
const surface = (v: PlanView) => !underground(v);
const started = (v: PlanView) => questStarted(v, ID);
const R = { onFail: 'continue', maxFails: 6 } as const;
const SHED = { x: 2935, z: 3461, radius: 6 };
const experimentNear = (v: PlanView) => nearNpc(v, /^Witches experiment/);
const hasShedKey = (v: PlanView) => v.inv(/^Key$/) > 0;
const FORMS = [
    'Witches experiment',
    'Witches experiment second form',
    'Witches experiment third form',
    'Witches experiment fourth form',
];
const boy = { npc: '^Boy$', at: at(2929, 3447, 3) };

// --- the garden: Nora T. Hagg (patrols z 3463, x 2904-2930, hunts within 3 tiles with line of sight) catches a player
// unless a hedge lies on the tile next to them away from her. Two rows are walked: the strip z 3460 (south, hedge row z 3461
// north of it: pockets x 2907-2909, 2915-2917, 2923-2925, 2929-2931) from the west column (x 2899-2901) to the corridor
// x 2933, and the strip z 3466 (hedge row z 3465 south of it: pockets x 2912-2914, 2919-2921, 2926-2928, 2932) from the
// corridor to the fountain yard (2909-2912, 3469-3475). A hop crosses a gap only while she is far from it.
const witchX = (v: PlanView) => v.state.nearbyNpcs.find(n => /^Nora T\. Hagg$/.test(n.name))?.x;
const witchOut = (v: PlanView, ok: (x: number) => boolean) => {
    const x = witchX(v);
    return x !== undefined && ok(x);
};
/** She is at least 6 columns clear of the gap (hunt radius 3, plus her walk during the hop). */
const clear = (start: number, end: number) => (v: PlanView) => witchOut(v, x => x >= end + 6 || x <= start - 6);
const needKey = (v: PlanView) => !hasShedKey(v) && v.inv('Ball') === 0 && v.runs('form1') === 0 && v.runs('read') > 0;
const needBall = (v: PlanView) => v.runs('form4') > 0 && v.inv('Ball') === 0 && !experimentNear(v);
const going = (v: PlanView) => hasShedKey(v) && v.runs('form1') === 0 && !lastDone(v, 'shed');
const coming = (v: PlanView) => v.inv('Ball') > 0;
/** A walk on the garden route, to within 1 tile of (x, z). */
const step = (name: string, x: number, z: number, when: (v: PlanView) => boolean) =>
    walk(name, { x, z }, when, R, { tolerance: 1, minFood: 0 });
/** One hop across a gap in a row, and the wait for the witch to be far enough. */
const HOP = (
    name: string,
    z: number,
    fromX: number,
    toX: number,
    ok: (v: PlanView) => boolean,
    dir: (v: PlanView) => boolean,
) => [
    step(name, toX, z, v => dir(v) && near(v, fromX, z, 1) && ok(v)),
    phase(
        wait,
        { ticks: 150 },
        {
            name: `${name}-wait`,
            when: v => dir(v) && near(v, fromX, z, 1) && !ok(v),
            until: ok,
            onFail: 'continue',
            maxFails: 20,
        },
    ),
];
/** Both directions of the gaps of the strip z 3460, from the west column (x 2900) to the corridor (x 2933). */
const ZROW = [
    { x0: 2900, x1: 2908, ok: clear(2901, 2906) },
    { x0: 2908, x1: 2916, ok: clear(2910, 2914) },
    { x0: 2916, x1: 2924, ok: clear(2918, 2922) },
    { x0: 2924, x1: 2930, ok: clear(2926, 2928) },
    { x0: 2930, x1: 2933, ok: (v: PlanView) => witchOut(v, x => x <= 2925) },
];
/** The gaps of the strip z 3466, from the corridor (x 2932) west to the yard (x 2913). */
const SROW = [
    { x0: 2927, x1: 2932, ok: (v: PlanView) => witchOut(v, x => x <= 2919) },
    { x0: 2920, x1: 2927, ok: (v: PlanView) => witchOut(v, x => x <= 2917) },
    { x0: 2913, x1: 2920, ok: (v: PlanView) => witchOut(v, x => x >= 2923 || x <= 2910) },
];

const FIGHT = (form: string, i: number) =>
    phase(
        combat,
        {
            target: form,
            skill: 'Strength',
            weapon: 'Dragon longsword',
            allowMaxed: true,
            area: SHED,
            food: ['Swordfish'],
            eatBelow: 0.5,
            maxLevelGap: 60,
            respawnWaitTicks: 2,
        },
        {
            name: `form${i + 1}`,
            when: v =>
                nearNpc(v, new RegExp(`^${form}$`)) || (i === 0 ? lastDone(v, 'shed') : v.last?.phase === `form${i}`),
            onFail: 'continue',
            maxFails: 6,
        },
    );

export default questPlan(ID, {
    name: 'witchs-house',
    description:
        "Witch's House: the boy, door key under the pot, diary upstairs, magnet from the basement cupboard, cheese and magnet on the mouse, diary read, fountain key, the shed, the four-form experiment, the ball back to the boy.",
    requires: {
        'combat level 45+': v => (v.state.player?.combatLevel ?? 0) >= 45,
    },
    // Coins for the gloves and the cheese; the melee weapon for the four forms (the account wields a bow otherwise).
    kit: [{ item: 'Coins', count: 20 }, { item: 'Dragon longsword' }],
    // The quest tab, the key items of the quest in order, the phases that have run once each and the place underground.
    progress: v =>
        progressFlags(v, ID, [
            ['door-key', w => w.inv('Door key') > 0],
            ['enter', w => w.runs('enter') > 0],
            ['diary', w => w.inv('Diary') > 0],
            ['read', w => w.runs('read') > 0],
            ['magnet', w => w.inv('Magnet') > 0],
            ['gate', w => w.runs('gate-out') > 0],
            ['mouse', w => w.runs('magnet') > 0],
            ['shed-key', hasShedKey],
            ...[1, 2, 3, 4].map(i => [`form${i}`, (w: PlanView) => w.runs(`form${i}`) > 0] as const),
            ['ball', coming],
            ['underground', underground],
        ]),
    phases: [
        // Neither is in a bank or a pack that has not done the quest: Thessalia (Varrock) sells the gloves, Wydin (Port Sarim)
        // the cheese. Bought before the first step, once each, while the part they serve has not run.
        buy(
            'buy-gloves',
            'Thessalia',
            { x: 3204, z: 3417 },
            one('Leather gloves'),
            v =>
                !v.questDone(ID) &&
                v.inv('Leather gloves') === 0 &&
                !wears(v, /^Leather gloves$/) &&
                v.runs('gate-in') === 0 &&
                v.runs('buy-gloves') === 0 &&
                v.inv('Coins') >= 6,
            { ...R, obtains: ['Leather gloves'] },
        ),
        buy(
            'buy-cheese',
            'Wydin',
            { x: 3014, z: 3204 },
            one('Cheese'),
            v =>
                !v.questDone(ID) &&
                v.inv('Cheese') === 0 &&
                v.runs('cheese') === 0 &&
                v.runs('magnet') === 0 &&
                v.runs('buy-cheese') === 0 &&
                v.inv('Coins') >= 4,
            { ...R, obtains: ['Cheese'] },
        ),
        itemOp('wear', '^Leather gloves$', '^Wear$', v => v.inv('Leather gloves') > 0 && started(v), R),
        talkTo('finish', boy, v => coming(v) && px(v) <= 2901 && pz(v) <= 3465, { maxFails: 4 }),
        // back out: the corridor, then the strip z 3460 westward
        ...ZROW.flatMap((g, k) => HOP(`zw${k}`, 3460, g.x1, g.x0, g.ok, coming)),
        step('leave-shed', 2933, 3460, v => coming(v) && px(v) >= 2933 && pz(v) >= 3461),
        phase(
            pickup,
            { area: { x: 2935, z: 3460, radius: 3 }, items: [{ item: 'Ball' }], maxWaitTicks: 225 },
            { name: 'ball', when: v => needBall(v) && px(v) >= 2931, ...R },
        ),
        // --- the experiment: each form turns into the next on death ---
        ...FORMS.map(FIGHT).toReversed(),
        // to the shed with the key: the strip z 3466 eastward from the yard
        ...SROW.flatMap((g, k) => HOP(`se${k}`, 3466, g.x0, g.x1, g.ok, going)),
        step('to-p1', 2913, 3466, v => going(v) && pz(v) >= 3467 && px(v) <= 2912),
        interactUse(
            'shed',
            '^Key$',
            '^Door$',
            at(2933, 3463),
            v => going(v) && px(v) >= 2931 && !experimentNear(v),
            R,
            {
                tile: tile(2934, 3463),
            },
        ),
        // to the fountain: the strip z 3466 westward from the corridor, after the strip z 3460 eastward from the west column
        step('to-yard', 2911, 3470, v => needKey(v) && near(v, 2913, 3466, 1)),
        ...SROW.flatMap((g, k) => HOP(`sw${k}`, 3466, g.x1, g.x0, g.ok, needKey)),
        step('corridor-up', 2932, 3466, v => needKey(v) && near(v, 2933, 3460, 1)),
        ...ZROW.flatMap((g, k) => HOP(`ze${k}`, 3460, g.x0, g.x1, g.ok, v => needKey(v) || needBall(v))),
        step(
            'enter-col',
            2900,
            3460,
            v => (needKey(v) || needBall(v)) && (pz(v) <= 3458 || (px(v) <= 2908 && pz(v) >= 3466)),
        ),
        locOp(
            'fountain',
            '^Fountain$',
            '^Check$',
            at(2910, 3471),
            v => needKey(v) && px(v) >= 2909 && px(v) <= 2913 && pz(v) >= 3468,
            R,
            { tile: tile(2909, 3470) },
        ),
        itemOp('read', '^Diary$', '^Read$', v => v.runs('magnet') > 0 && v.inv('Diary') > 0 && v.runs('read') === 0, R),
        // --- the basement: gloves, gate, cupboard, magnet, back up ---
        ladderUp('up', undefined, v => underground(v) && v.inv('Magnet') > 0 && v.runs('gate-out') > 0, R),
        openLoc(
            'gate-out',
            '^Gate$',
            undefined,
            v => underground(v) && v.inv('Magnet') > 0 && v.runs('gate-out') === 0,
            R,
            tile(2902, 9873),
        ),
        search(
            'cupboard-search',
            '^Cupboard$',
            undefined,
            undefined,
            undefined,
            v => underground(v) && v.runs('cupboard-open') > 0 && v.inv('Magnet') === 0,
            R,
        ),
        openLoc(
            'cupboard-open',
            '^Cupboard$',
            undefined,
            v => underground(v) && v.runs('gate-in') > 0 && v.runs('cupboard-open') === 0,
            R,
        ),
        openLoc(
            'gate-in',
            '^Gate$',
            undefined,
            v => underground(v) && v.inv('Leather gloves') === 0 && v.runs('gate-in') === 0,
            R,
            tile(2902, 9873),
        ),
        // --- the mouse: the magnet goes on it within its 50 ticks ---
        phase(
            interact,
            { target: 'npc', name: '^Mouse$', use: { item: '^Magnet$' } },
            { name: 'magnet', when: v => surface(v) && v.inv('Magnet') > 0 && nearNpc(v, /^Mouse$/), maxFails: 3 },
        ),
        interactUse(
            'cheese',
            '^Cheese$',
            '^Mouse hole$',
            at(2903, 3467),
            v => surface(v) && v.inv('Magnet') > 0 && v.inv('Cheese') > 0 && !nearNpc(v, /^Mouse$/),
            F(4),
        ),
        ladderDown(
            'down',
            at(2906, 3475),
            v =>
                surface(v) &&
                lvl(v) === 0 &&
                v.inv('Magnet') === 0 &&
                v.inv('Diary') > 0 &&
                v.runs('magnet') === 0 &&
                v.runs('down') === 0,
            R,
            { tile: tile(2907, 3476) },
        ),
        stairs(
            'stairs-down',
            '^Staircase$',
            '^Walk-down$',
            undefined,
            v => lvl(v) === 1 && v.inv('Diary') > 0 && v.runs('stairs-down') === 0,
            R,
        ),
        phase(
            pickup,
            { area: { x: 2901, z: 3472, radius: 3, level: 1 }, items: [{ item: 'Diary' }], maxWaitTicks: 50 },
            { name: 'diary', when: v => lvl(v) === 1 && v.inv('Diary') === 0, ...R },
        ),
        walk(
            'stairs-up',
            { x: 2902, z: 3471, level: 1 },
            v => v.runs('enter') > 0 && v.inv('Diary') === 0 && lvl(v) === 0 && v.runs('stairs-up') === 0,
            R,
            { tolerance: 2, minFood: 0 },
        ),
        openLoc(
            'enter',
            '^Door$',
            undefined,
            v =>
                v.inv('Door key') > 0 &&
                started(v) &&
                (v.runs('enter') === 0 || (v.last?.phase === 'cheese' && v.last.status !== 'done')),
            R,
            tile(2901, 3473),
        ),
        locOp(
            'plant',
            '^Potted plant$',
            '^Look-under$',
            at(2899, 3474, 2),
            v => started(v) && v.inv('Door key') === 0 && v.runs('enter') === 0,
            R,
            { tile: tile(2900, 3474) },
        ),
        talkTo(
            'start',
            boy,
            v => v.quest(ID) === 'none',
            { maxFails: 3 },
            { choices: ['What.s the matter', 'Ok, I.ll see'] },
        ),
    ],
});
