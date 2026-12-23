// Witch's House (server/content/scripts/quests/quest_ball, quest id ball, varp ballquest 0-7).
// The boy (~(2929,3447)) starts it. The front door key is under the potted plant at (2900,3474) (Look-under); the door
// (2901,3473) opens with it; the diary lies on the floor upstairs at (2900,3473, level 1); the ladder (2907,3476) goes down to
// the basement (z + 6400); the iron gate (2902,9873) shocks bare hands (leather gloves worn), the cupboard (2898,9873) is
// Opened then Searched for the magnet; back up, cheese on the mouse hole (2903,3466) lures the mouse (it lives 50 ticks: the
// magnet goes on it at once), which unlocks the back door (2901,3465). Reading the diary after that moves the varp to 5, so a
// witch catch (Nora T. Hagg, patrols z 3463 x 2904-2930, Check witch.rs2) no longer resets the quest. The fountain
// (2909,3470, Check = op2) gives the shed key; the shed door (2934,3463) with the key spawns the experiment, four forms
// that each turn into the next on death; the ball is on the shed floor (2935,3460).
import { type PlanView } from '@conductor/lib/plan';
import {
    all,
    begun,
    buy,
    type Cond,
    down,
    fight,
    finished,
    floor,
    get,
    give,
    go,
    held,
    inv,
    item,
    lacks,
    lastDone,
    not,
    one,
    op,
    open,
    posX,
    posZ,
    questSteps,
    did,
    ran,
    search,
    stage,
    stairs,
    started,
    talk,
    task,
    up,
    use,
    who,
    within,
    worn,
} from '@conductor/plans/lib/quest-steps';
import { nearNpc } from '@conductor/plans/lib/view';
import pickup from '@conductor/tasks/pickup';
import wait from '@conductor/tasks/wait';

const ID = 'ball';
/** Position lags the end of a ladder interact: the last phase counts too. */
const underground: Cond = v => (posZ.gt(9000)(v) && !lastDone('up')(v)) || lastDone('down')(v);
const surface = not(underground);
const SHED = { x: 2935, z: 3461, radius: 6 };
const npcNear =
    (re: RegExp): Cond =>
    v =>
        nearNpc(v, re);
const experimentNear = npcNear(/^Witches experiment/);
const mouseNear = npcNear(/^Mouse$/);
const hasShedKey = held(/^Key$/);
const FORMS = [
    'Witches experiment',
    'Witches experiment second form',
    'Witches experiment third form',
    'Witches experiment fourth form',
];
const boy = who('Boy', [2929, 3447, 3]);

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
const needKey = all(not(hasShedKey), lacks('Ball'), ran('form1').none, ran('read').some);
const needBall = all(ran('form4').some, lacks('Ball'), not(experimentNear));
const going = all(hasShedKey, ran('form1').none, not(lastDone('shed')));
const coming = held('Ball');
/** A walk on the garden route, to within 1 tile of (x, z). */
const step = (name: string, x: number, z: number, when: Cond) => go(name, [x, z], when, { tol: 1, p: { minFood: 0 } });
/** One hop across a gap in a row, and the wait for the witch to be far enough. */
const HOP = (name: string, z: number, fromX: number, toX: number, ok: Cond, dir: Cond) =>
    stage(
        [dir, within(fromX, z, 1)],
        step(name, toX, z, ok),
        task(`${name}-wait`, wait, { ticks: 150 }, not(ok), { until: ok, skip: 20 }),
    );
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
    fight(
        `form${i + 1}`,
        form,
        SHED,
        v => nearNpc(v, new RegExp(`^${form}$`)) || (i === 0 ? lastDone('shed')(v) : v.last?.phase === `form${i}`),
        {
            skip: 6,
            p: {
                skill: 'Strength',
                weapon: 'Dragon longsword',
                allowMaxed: true,
                food: ['Swordfish'],
                eatBelow: 0.5,
                maxLevelGap: 60,
                respawnWaitTicks: 2,
            },
        },
    );

export default questSteps(ID, {
    name: 'witchs-house',
    description:
        "Witch's House: the boy, door key under the pot, diary upstairs, magnet from the basement cupboard, cheese and magnet on the mouse, diary read, fountain key, the shed, the four-form experiment, the ball back to the boy.",
    requires: {
        'combat level 45+': v => (v.state.player?.combatLevel ?? 0) >= 45,
    },
    // Coins for the gloves and the cheese; the melee weapon for the four forms (the account wields a bow otherwise).
    kit: [{ item: 'Coins', count: 20 }, { item: 'Dragon longsword' }],
    fails: { skip: 6 },
    // The quest tab, the key items of the quest in order, the phases that have run once each and the place underground.
    flags: {
        'door-key': 'Door key',
        enter: ran('enter').some,
        diary: 'Diary',
        read: ran('read').some,
        magnet: 'Magnet',
        gate: ran('gate-out').some,
        mouse: did('magnet').some,
        'shed-key': hasShedKey,
        ...Object.fromEntries([1, 2, 3, 4].map(i => [`form${i}`, ran(`form${i}`).some])),
        ball: coming,
        underground,
    },
    steps: [
        // Neither is in a bank or a pack that has not done the quest: Thessalia (Varrock) sells the gloves, Wydin (Port Sarim)
        // the cheese. Bought before the first step, once each, while the part they serve has not run.
        stage(
            not(finished(ID)),
            buy(
                'buy-gloves',
                'Thessalia',
                { x: 3204, z: 3417 },
                one('Leather gloves'),
                [
                    '!Leather gloves',
                    not(worn(/^Leather gloves$/)),
                    ran('gate-in').none,
                    ran('buy-gloves').none,
                    inv('Coins').ge(6),
                ],
                { obtains: ['Leather gloves'] },
            ),
            buy(
                'buy-cheese',
                'Wydin',
                { x: 3014, z: 3204 },
                one('Cheese'),
                ['!Cheese', ran('cheese').none, did('magnet').none, ran('buy-cheese').none, inv('Coins').ge(4)],
                { obtains: ['Cheese'] },
            ),
        ),
        item('wear', 'Leather gloves', 'Wear', ['Leather gloves', started(ID)]),
        talk('finish', boy, [coming, posX.le(2901), posZ.le(3465)], { retry: 4 }),
        // back out: the corridor, then the strip z 3460 westward
        ZROW.map((g, k) => HOP(`zw${k}`, 3460, g.x1, g.x0, g.ok, coming)),
        step('leave-shed', 2933, 3460, all(coming, posX.ge(2933), posZ.ge(3461))),
        get('ball', [2935, 3460, 3], ['Ball'], [needBall, posX.ge(2931)], { wait: 225 }),
        // --- the experiment: each form turns into the next on death ---
        FORMS.map(FIGHT).toReversed(),
        // to the shed with the key: the strip z 3466 eastward from the yard
        SROW.map((g, k) => HOP(`se${k}`, 3466, g.x0, g.x1, g.ok, going)),
        stage(
            going,
            step('to-p1', 2913, 3466, all(posZ.ge(3467), posX.le(2912))),
            use('shed', 'Key', 'Door', [2933, 3463], [posX.ge(2931), not(experimentNear)], { on: [2934, 3463] }),
        ),
        // to the fountain: the strip z 3466 westward from the corridor, after the strip z 3460 eastward from the west column
        step('to-yard', 2911, 3470, all(needKey, within(2913, 3466, 1))),
        SROW.map((g, k) => HOP(`sw${k}`, 3466, g.x1, g.x0, g.ok, needKey)),
        step('corridor-up', 2932, 3466, all(needKey, within(2933, 3460, 1))),
        ZROW.map((g, k) => HOP(`ze${k}`, 3460, g.x0, g.x1, g.ok, v => needKey(v) || needBall(v))),
        step(
            'enter-col',
            2900,
            3460,
            v => (needKey(v) || needBall(v)) && (posZ.le(3458)(v) || (posX.le(2908)(v) && posZ.ge(3466)(v))),
        ),
        op('fountain', 'Fountain', 'Check', [2910, 3471], [needKey, posX.ge(2909), posX.le(2913), posZ.ge(3468)], {
            on: [2909, 3470],
        }),
        item('read', 'Diary', 'Read', [did('magnet').some, 'Diary', ran('read').none]),
        // --- the basement: gloves, gate, cupboard, magnet, back up ---
        stage(
            underground,
            up('up', undefined, ['Magnet', ran('gate-out').some]),
            open('gate-out', 'Gate', undefined, ['Magnet', ran('gate-out').none], { on: [2902, 9873] }),
            search('cupboard-search', 'Cupboard', undefined, [ran('cupboard-open').some, '!Magnet']),
            open('cupboard-open', 'Cupboard', undefined, [ran('gate-in').some, ran('cupboard-open').none]),
            open('gate-in', 'Gate', undefined, ['!Leather gloves', ran('gate-in').none], { on: [2902, 9873] }),
        ),
        // --- the mouse: the magnet goes on it within its 50 ticks ---
        stage(
            [surface, 'Magnet'],
            give('magnet', 'Mouse', 'Magnet', undefined, mouseNear, { retry: 3 }),
            use('cheese', 'Cheese', 'Mouse hole', [2903, 3467], ['Cheese', not(mouseNear)], { skip: 4 }),
        ),
        down('down', [2906, 3475], [surface, floor(0), '!Magnet', 'Diary', did('magnet').none, ran('down').none], {
            on: [2907, 3476],
        }),
        stage(
            floor(1),
            stairs('stairs-down', 'Staircase', 'Walk-down', undefined, ['Diary', ran('stairs-down').none]),
            task(
                'diary',
                pickup,
                { area: { x: 2901, z: 3472, radius: 3, level: 1 }, items: [{ item: 'Diary' }], maxWaitTicks: 50 },
                '!Diary',
            ),
        ),
        go(
            'stairs-up',
            { x: 2902, z: 3471, level: 1 },
            [ran('enter').some, '!Diary', floor(0), ran('stairs-up').none],
            { tol: 2, p: { minFood: 0 } },
        ),
        open(
            'enter',
            'Door',
            undefined,
            [
                'Door key',
                started(ID),
                v => ran('enter').none(v) || (v.last?.phase === 'cheese' && v.last.status !== 'done'),
            ],
            { on: [2901, 3473] },
        ),
        op('plant', 'Potted plant', 'Look-under', [2899, 3474, 2], [started(ID), '!Door key', ran('enter').none], {
            on: [2900, 3474],
        }),
        talk('start', boy, not(begun(ID)), { retry: 3, ch: ['What.s the matter', 'Ok, I.ll see'] }),
    ],
});
