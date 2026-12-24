import { describe, expect, test } from 'bun:test';
import { MAX_XP, xpForLevel } from '../../../lib/xp';
import referenceRuns from '../../../tools/plan-view/reference-runs.json';
import {
    advance,
    type LegRunEnd,
    pace,
    type PaceInput,
    type PaceView,
    type ReferenceRun,
    thin,
    ticksAt,
} from '../../../tools/plan-view/split-pace';
import { AIM_TICKS, TARGET_TICKS, type TrailPoint, type Xp } from '../../../tools/plan-view/splits';

const best: ReferenceRun = {
    name: 'best',
    ticks: 30_600,
    legs: [
        ['agility-99', 7000],
        ['priest-in-peril', 2000],
        ['druidic-ritual', 600],
        ['opening-coins', 3000],
        ['slayer-supplies', 200],
        ['slayer-99', 10_000],
        ['herblore-99', 7000],
        ['rc-runes', 800],
    ],
    curves: {
        agility: [
            [0, 0],
            [MAX_XP, 7000],
        ],
        // slow at first
        slayer: [
            [0, 0],
            [0, 500],
            [500_000, 6500],
            [MAX_XP, 10_000],
        ],
        herblore: [
            [0, 0],
            [MAX_XP, 7000],
        ],
    },
    steps: {
        'priest-in-peril': [
            ['talk', 200],
            ['dog', 500],
            ['temple', 1200],
        ],
    },
};
const route = [...best.legs.map(([leg]) => leg), 'knight-coins'];

interface Stretch {
    leg: string;
    prep?: string;
    ticks: number;
    /** What the account has at the stretch's end. */
    xp?: Xp;
    /** [ticks into the stretch, phase done or XP]. */
    at?: [number, string | Xp][];
    status?: LegRunEnd['status'];
}

/** A run of stretches played one after another, on the best run above. */
function play(stretches: Stretch[], more: Partial<PaceInput> & { ticking?: boolean; before?: number } = {}): PaceView {
    const legs: Record<string, number> = {};
    const trail: TrailPoint[] = [];
    let xp: Xp = {};
    for (const s of stretches) {
        const leg = s.prep ? `${s.leg}/${s.prep}` : s.leg;
        const from = legs[leg] ?? 0;
        trail.push({ leg, ticks: from, xp });
        for (const [t, what] of s.at ?? []) {
            if (typeof what !== 'string') xp = { ...xp, ...what };
            trail.push({ leg, ticks: from + t, ...(typeof what === 'string' ? { phase: what } : { xp }) });
        }
        legs[leg] = from + s.ticks;
        xp = { ...xp, ...s.xp };
        trail.push({ leg, ticks: legs[leg], ...(s.xp && { xp }) });
    }
    const { ticking = true, before = 0, ...input } = more;
    const last = stretches.at(-1)!;
    const v = pace({
        bot: 'me',
        route,
        references: [best],
        runs: stretches.map(s => ({ leg: s.leg, prep: s.prep !== undefined, status: s.status ?? 'open' })),
        complete: false,
        count: {
            ticks: before + Object.values(legs).reduce((a, b) => a + b, 0),
            legs,
            before,
            current: last.prep ? `${last.leg}/${last.prep}` : last.leg,
            ticking,
            msPerTick: 400,
            loginsUnchecked: 0,
            trail,
        },
        ...input,
    })!;
    agree(v);
    return v;
}

/** Whatever the state, the run's figure is its sections' together, and the projected end the best run's plus that. */
function agree(v: PaceView) {
    expect(v.projected).toBe(v.reference.ticks + v.behind);
    expect(v.room).toBe(TARGET_TICKS - v.projected);
    expect(v.aimRoom).toBe(AIM_TICKS - v.projected);
    for (const s of v.sections) {
        expect(s.behind).toBe(s.ticks - s.credit);
        expect(s.legs.reduce((a, r) => a + r.ticks, 0)).toBe(s.ticks);
    }
    if (!v.unseen) {
        const left = v.sections.reduce((a, s) => a + s.reference - s.credit, 0);
        expect(v.behind).toBe(v.sections.reduce((a, s) => a + s.behind, v.before ?? 0));
        expect(v.ticks + left).toBe(v.projected);
    }
}
const section = (v: PaceView, id: string) => v.sections.find(s => s.id === id)!;
const agility: Stretch = { leg: 'agility-99', ticks: 7000, xp: { Agility: MAX_XP }, status: 'done' };

describe('a skill being trained', () => {
    test('is behind as soon as the best run had its XP in fewer ticks, and says where it will end', () => {
        const v = play([
            {
                leg: 'slayer-99',
                ticks: 4500,
                at: [
                    [500, { Slayer: 0 }],
                    [4500, { Slayer: 250_000 }],
                ],
            },
        ]);
        // the best run stood at 250,000 after 3,500
        expect(section(v, 'slayer')).toMatchObject({ state: 'playing', basis: 'xp', credit: 3500, behind: 1000 });
        // 6,500 of the best run's ticks are left, each taking 4000/3000 here since the first XP; the supplies were not needed
        expect(section(v, 'slayer').here).toEqual({
            behind: 1000,
            reference: 10_000,
            projected: Math.round(4500 + (6500 * 4000) / 3000),
        });
        expect(v.behind).toBe(1000);
    });

    test('is ahead the same way', () => {
        const v = play([{ leg: 'agility-99', ticks: 3000, xp: { Agility: MAX_XP / 2 } }]);
        expect(section(v, 'agility')).toMatchObject({ credit: 3500, behind: -500, here: { projected: 6000 } });
    });

    test('is level until its first XP is due, and too early to project', () => {
        const v = play([{ leg: 'slayer-99', ticks: 300 }]);
        expect(section(v, 'slayer')).toMatchObject({ behind: 0, grace: 200, here: { projected: null } });
        expect(section(play([{ leg: 'slayer-99', ticks: 700 }]), 'slayer').behind).toBe(200);
    });

    test('is projected only once enough of it is done: Crafting after a third, Herblore never', () => {
        const curve = [
            [0, 0],
            [MAX_XP, 6000],
        ] as [number, number][];
        const legs = [...best.legs, ['entrana-glass', 6000]] as ReferenceRun['legs'];
        const references = [{ ...best, ticks: best.ticks + 6000, legs, curves: { ...best.curves, crafting: curve } }];
        const at = (leg: string, skill: string, share: number, id: string) =>
            section(play([{ leg, ticks: 4000, xp: { [skill]: MAX_XP * share } }], { references }), id).here!.projected;
        expect(at('entrana-glass', 'Crafting', 0.3, 'crafting')).toBeNull();
        expect(at('entrana-glass', 'Crafting', 0.4, 'crafting')).toBe(10_000);
        expect(at('herblore-99', 'Herblore', 0.9, 'herblore')).toBeNull();
        // 290 of the best run's 7,000 ticks: over 4%, but under 300
        expect(at('agility-99', 'Agility', 290 / 7000, 'agility')).toBeNull();
        expect(at('agility-99', 'Agility', 310 / 7000, 'agility')).not.toBeNull();
        // 350 of its 10,000: over 300, but under 4%; it does 500,000 XP in 6,000 ticks
        const slayer = (ticks: number) => at('slayer-99', 'Slayer', (ticks * 500_000) / 6000 / MAX_XP, 'slayer');
        expect(slayer(350)).toBeNull();
        expect(slayer(410)).not.toBeNull();
    });

    test('its lines are about its legs alone; the errands of the split are in the row', () => {
        const v = play([
            { leg: 'slayer-supplies', ticks: 700, status: 'done' },
            { leg: 'slayer-99', ticks: 4500, at: [[500, { Slayer: 0 }]], xp: { Slayer: 250_000 } },
        ]);
        expect(section(v, 'slayer')).toMatchObject({ behind: 1500, here: { behind: 1000, reference: 10_000 } });
    });

    test('stopped half way counts for the half done, and goes on from there', () => {
        const half: Stretch = { leg: 'herblore-99', ticks: 5000, xp: { Herblore: MAX_XP / 2 }, status: 'failed' };
        const off = play([half, { leg: 'rc-runes', ticks: 100 }]);
        expect(section(off, 'herblore')).toMatchObject({ state: 'paused', credit: 3500, behind: 1500 });
        expect(section(off, 'herblore').levels).toEqual([['Herblore', 89]]);
        expect(off.behind).toBe(1500);
        const resumed = play([
            half,
            { leg: 'rc-runes', ticks: 800, status: 'done' },
            { leg: 'herblore-99', ticks: 4000, xp: { Herblore: MAX_XP }, status: 'done' },
        ]);
        expect(section(resumed, 'herblore')).toMatchObject({ state: 'done', behind: 2000 });
    });

    test('whichever leg trains it, against the same XP; what the best run did instead is not won', () => {
        const v = play([
            { leg: 'herblore-to-slayer', ticks: 2000, xp: { Herblore: MAX_XP / 4 }, status: 'passed' },
            { leg: 'slayer-supplies', ticks: 200, status: 'done' },
        ]);
        expect(section(v, 'herblore')).toMatchObject({ credit: 1750, behind: 250, state: 'paused' });
    });

    test('its quarter of the best run has no curve: only longer than all of it is behind', () => {
        const references = [{ ...best, curves: {} }];
        const at = (ticks: number) =>
            section(play([{ leg: 'agility-99', ticks, xp: { Agility: 5000 } }], { references }), 'agility');
        expect(at(6000)).toMatchObject({ basis: 'end', behind: 0, here: { projected: null }, grace: 1000 });
        expect(at(7100)).toMatchObject({ basis: 'end', behind: 100 });
    });

    test('says how much more XP than the best run it has to make', () => {
        const references = [
            {
                ...best,
                curves: {
                    ...best.curves,
                    prayer: [
                        [400_000, 0],
                        [MAX_XP, 1000],
                    ] as never,
                },
            },
        ];
        const v = play(
            [
                { ...agility, xp: { ...agility.xp, Prayer: 300_000 } },
                { leg: 'ghast-prayer', ticks: 900 },
            ],
            {
                references,
            },
        );
        expect(section(v, 'prayer').shortOf).toBe(100_000);
    });
});

const wood = (xp: number): Stretch => ({ leg: 'fm-wc-99', ticks: 900, xp: { Firemaking: xp }, status: 'done' });
const priest = (ticks: number, at: Stretch['at'], status?: LegRunEnd['status']): Stretch => ({
    leg: 'priest-in-peril',
    ticks,
    at,
    ...(status && { status }),
});

describe('quests and errands', () => {
    test('are held against the last step done, and behind only once the next step is overdue', () => {
        const v = play([
            priest(900, [
                [250, 'talk'],
                [700, 'dog'],
            ]),
        ]);
        expect(section(v, 'quests')).toMatchObject({ basis: 'steps', credit: 700, behind: 200, grace: 500 });
        const late = play([
            priest(1500, [
                [250, 'talk'],
                [700, 'dog'],
            ]),
        ]);
        expect(section(late, 'quests')).toMatchObject({ credit: 1200, behind: 300 });
    });

    test('a step out of turn says nothing', () => {
        expect(section(play([priest(100, [[60, 'temple']])]), 'quests').behind).toBe(0);
    });

    test('put off, one keeps what it cost and is done against the same quest later', () => {
        const first = priest(900, [[250, 'talk']], 'failed');
        const off = play([first, { leg: 'druidic-ritual', ticks: 700, status: 'done' }]);
        expect(section(off, 'quests').legs.map(r => [r.leg, r.state, r.behind])).toEqual([
            ['priest-in-peril', 'paused', 400],
            ['druidic-ritual', 'done', 100],
        ]);
        const later = play([first, { leg: 'druidic-ritual', ticks: 700, status: 'done' }, priest(1500, [], 'done')]);
        expect(section(later, 'quests')).toMatchObject({ state: 'done', behind: 500 });
    });

    test('played again after a restart, a leg costs its ticks and earns nothing twice', () => {
        const again = play([priest(2000, [], 'done'), priest(300, [[50, 'talk']])]);
        expect(section(again, 'quests').ticks).toBe(2300);
        expect(section(again, 'quests').credit).toBeLessThanOrEqual(2000);
        const done = play([priest(2000, [], 'done'), priest(300, [], 'done'), { leg: 'druidic-ritual', ticks: 600 }]);
        expect(section(done, 'quests').legs[0]).toMatchObject({ behind: 300, tries: 2 });
    });

    test('a prep after a leg was done begins that leg again', () => {
        const done = priest(2000, [], 'done');
        const coins: Stretch = { leg: 'priest-in-peril', prep: 'leg-coins', ticks: 50, status: 'done' };
        const state = (...of: Stretch[]) =>
            section(play(of), 'quests').legs.find(r => r.leg === 'priest-in-peril')!.state;
        expect(state(done)).toBe('done');
        expect(state(coins, done)).toBe('done');
        expect(state(done, coins)).toBe('paused');
    });

    test('a leg stopped from outside is done once the route goes on to a later one, not when it goes back', () => {
        const on = play([priest(1900, []), { leg: 'druidic-ritual', ticks: 10 }]);
        expect(section(on, 'quests').legs[0]!.state).toBe('done');
        const back = play([{ leg: 'druidic-ritual', ticks: 100 }, priest(10, [])]);
        expect(section(back, 'quests').legs[1]!.state).toBe('paused');
    });
});

describe('legs skipped, extra and unknown', () => {
    test('a skipped leg is not time won while its section is open; what was not needed is settled as it closes', () => {
        const skipped: Stretch[] = [
            agility,
            { leg: 'priest-in-peril', ticks: 2000, status: 'done' },
            { leg: 'opening-coins', ticks: 100, status: 'failed' },
            { leg: 'slayer-99', ticks: 10_000, at: [[500, { Slayer: 0 }]], xp: { Slayer: 500_000 } },
        ];
        const open = play(skipped);
        // the supplies were not bought: 6,500 is all the credit there is
        expect(section(open, 'slayer')).toMatchObject({ credit: 6500, behind: 3500 });
        // nothing left open in the quests: the ritual was not needed
        expect(section(open, 'quests')).toMatchObject({ state: 'done', behind: -600 });
        const row = section(open, 'quests').legs.find(r => r.leg === 'druidic-ritual');
        expect(row).toMatchObject({ state: 'skipped', behind: null, ticks: 0 });
    });

    test('a leg after an open one may still come: it is not skipped', () => {
        const v = play([
            { leg: 'priest-in-peril', ticks: 100, status: 'failed' },
            { leg: 'slayer-supplies', ticks: 200, status: 'done' },
        ]);
        expect(section(v, 'quests')).toMatchObject({ state: 'paused', behind: 0 });
        expect(section(v, 'quests').legs[1]!.state).toBe('todo');
    });

    test('coins say nothing before they are settled, unless they took longer than the best run; then the run steps once', () => {
        const coins: Stretch[] = [
            { leg: 'opening-coins', ticks: 6, status: 'failed' },
            { leg: 'elemental-workshop', prep: 'leg-coins', ticks: 1500, status: 'done' },
        ];
        const v = play([...coins, { leg: 'slayer-supplies', ticks: 10 }]);
        expect(section(v, 'coins')).toMatchObject({ ticks: 1506, credit: 1506, behind: 0, state: 'paused' });
        expect(section(v, 'smithing-quests').ticks).toBe(0);
        const end = play([...coins, { leg: 'rc-runes', ticks: 10 }]);
        expect(section(end, 'coins')).toMatchObject({ behind: 1506 - 3000, state: 'done', gold: false });
        const long = play([...coins, { leg: 'opening-coins', ticks: 2000 }]);
        expect(section(long, 'coins')).toMatchObject({ basis: 'end', behind: 506, here: { behind: 506 } });
    });

    test('a split played again after it closed is the one being played, and all of it is extra', () => {
        const v = play([
            { leg: 'opening-coins', ticks: 3000, status: 'done' },
            { leg: 'rc-runes', ticks: 100 },
            { leg: 'body-talisman', prep: 'pay-coins', ticks: 80 },
        ]);
        expect(section(v, 'coins')).toMatchObject({
            state: 'playing',
            basis: 'over',
            behind: 80,
            here: { behind: 80 },
        });
        expect(section(v, 'coins').legs.map(r => [r.leg, r.state])).toEqual([
            ['opening-coins', 'done'],
            ['body-talisman/pay-coins', 'playing'],
        ]);
        const later = advance(v, 'body-talisman/pay-coins', 10);
        agree(later);
        expect(section(later, 'coins').here!.behind).toBe(90);
        // its plan ended, the next has not begun
        const over = play([agility, { leg: 'agility-99', ticks: 50, status: 'done' }]);
        expect(section(over, 'agility')).toMatchObject({ state: 'done', here: null });
    });

    test('a leg that stands in for another earns that one, once', () => {
        const references = [{ ...best, ticks: 31_100, legs: [...best.legs, ['guild-runes-teleport', 500]] as never }];
        const way = [...route.slice(0, 1), 'guild-runes-teleport', ...route.slice(1), 'guild-runes-teleport-late'];
        const late: Stretch = { leg: 'guild-runes-teleport-late', ticks: 150, status: 'done' };
        const v = play([{ ...agility, xp: { ...agility.xp, Magic: MAX_XP } }, late], { references, route: way });
        expect(section(v, 'magic-66')).toMatchObject({ state: 'done', behind: -350 });
        expect(section(v, 'magic-66').legs.map(x => [x.leg, x.reference, x.behind])).toEqual([[late.leg, 500, -350]]);
    });

    test("a leg left in a dead end is settled by its split's goal, not before", () => {
        const kit: Stretch = { leg: 'yew-kit', ticks: 100, status: 'passed' };
        const half = play([kit, { ...wood(5000), status: 'open' }]);
        expect(section(half, 'firemaking').legs.find(r => r.leg === 'yew-kit')!.state).toBe('paused');
        expect(section(play([kit, wood(MAX_XP)]), 'firemaking').state).toBe('done');
    });

    test('a leg nobody knows is extra work of the section it was played in, never a row of its own', () => {
        const rows = play([agility]).sections.map(s => s.id);
        const v = play([agility, { leg: 'odd-job', ticks: 50 }]);
        expect(v.sections.map(s => s.id)).toEqual(rows);
        expect(section(v, 'agility')).toMatchObject({ ticks: 7050, basis: 'new', behind: 50 });
        expect(section(v, 'agility').legs.at(-1)).toMatchObject({ name: 'Extra work', reference: null, behind: 50 });
    });

    test('logs that begin in the middle: the playtime stands against what the best run took, or nothing is said', () => {
        const slayer: Stretch = { leg: 'slayer-supplies', ticks: 200, status: 'done' };
        const quiet = play([slayer]);
        expect(quiet.behind).toBe(0);
        expect(quiet.unseen).toBeGreaterThan(0);
        // Agility, the quests and the coins; Herblore is not trained yet
        const came = play([{ ...slayer, at: [[0, { Agility: MAX_XP }]] }], { before: 13_000 });
        expect(came.behind).toBe(13_000 - 12_600);
        expect(came.before).toBe(400);
        expect(section(came, 'herblore').state).toBe('todo');
        // rows and that line are the whole of it, and nobody gets a star for work the logs do not hold
        const partly = play([{ ...agility, ticks: 156 }], { before: 5000 });
        expect(partly.behind).toBe(partly.before! + section(partly, 'agility').behind);
        expect(section(partly, 'agility')).toMatchObject({ state: 'done', gold: false });
        expect(quiet.before).toBeNull();
    });
});

test('a finished route is over or under by its whole time, a best run against the next', () => {
    const second: ReferenceRun = {
        ...best,
        name: 'second',
        ticks: 31_600,
        legs: [...best.legs.slice(1), ['agility-99', 8000]],
    };
    const v = play(
        best.legs.map(([leg, ticks]): Stretch => ({ leg, ticks, status: 'done' })),
        { bot: 'best', references: [best, second], complete: true, ticking: false },
    );
    expect(v).toMatchObject({ behind: -1000, projected: 30_600, current: null, done: v.sections.length });
    expect(section(v, 'agility').gold).toBe(true);
    expect(section(v, 'slayer').gold).toBe(false);
});

test('advance moves the clock on, and the figure once the next step or XP is due', () => {
    const v = play([{ leg: 'slayer-99', ticks: 300 }]);
    const soon = advance(v, 'slayer-99', 150);
    agree(soon);
    expect([soon.ticks, soon.behind]).toEqual([450, 0]);
    const late = advance(soon, 'slayer-99', 100);
    agree(late);
    expect([late.ticks, late.behind, section(late, 'slayer').behind]).toEqual([550, 50, 50]);
    expect(advance(v, 'slayer-99', 0)).toBe(v);
});

test('ticksAt reads a curve where it last stood at an XP; thin keeps it within its error', () => {
    const curve: [number, number][] = [
        [0, 0],
        [0, 50],
        [100, 150],
        [200, 260],
        [300, 350],
    ];
    expect([-1, 0, 50, 300, 999].map(xp => ticksAt(curve, xp))).toEqual([0, 50, 100, 350, 350]);
    const thinned = thin(curve, 20);
    expect(thinned.length).toBeLessThan(curve.length);
    for (const [xp] of curve.slice(1)) expect(Math.abs(ticksAt(thinned, xp) - ticksAt(curve, xp))).toBeLessThan(55);
});

describe('the reference runs', () => {
    const runs = new Map((referenceRuns as unknown as ReferenceRun[]).map(r => [r.name, r]));

    test('end where their last saves say, and their legs add up to that', () => {
        expect(runs.get('c6fresh2')!.ticks).toBe(228_656);
        expect(runs.get('c6fresh1')!.ticks).toBe(252_610);
        for (const r of runs.values()) expect(r.legs.reduce((a, [, t]) => a + t, 0)).toBe(r.ticks);
    });

    test('have the legs of the hand-made comparison (reports/fresh-run-3.md)', () => {
        const legs = new Map(runs.get('c6fresh2')!.legs);
        const at = (leg: string) => legs.get(leg);
        expect([at('waterfall-rush'), at('agility-99'), at('slayer-99'), at('body-runecraft-99')]).toEqual([
            1999, 7002, 67_865, 41_199,
        ]);
        expect(at('skip-tutorial')! + at('first-coins')! + at('restless-ghost')!).toBe(757);
    });

    test('have a curve that only rises for every skill section, up to its goal', () => {
        for (const r of runs.values()) {
            expect(Object.keys(r.curves!).length).toBe(13);
            for (const curve of Object.values(r.curves!))
                for (const [i, [xp, t]] of curve.entries()) {
                    expect(xp).toBeGreaterThanOrEqual(curve[i - 1]?.[0] ?? 0);
                    expect(t).toBeGreaterThanOrEqual(curve[i - 1]?.[1] ?? 0);
                }
            expect(r.curves!['magic-66']!.at(-1)![0]).toBe(xpForLevel(66));
        }
    });

    test('show the Slayer of mPfVqXgFu falling behind long before its end', () => {
        // XP and ticks of slayer-99 as its logs have them, 2026-12-23 and 24; it ended at 77,861 ticks, 9,996 over
        const points: [xp: number, ticks: number][] = [
            [0, 416],
            [175_750, 12_825],
            [218_050, 18_894],
            [331_540, 28_692],
            [532_565, 43_826],
            [758_760, 59_594],
        ];
        const figures = points.slice(1).map((_, n) => {
            const i = n + 1;
            const at = points.slice(0, i + 1).map(([xp, t]): [number, Xp] => [t, { Slayer: xp }]);
            const v = play([{ leg: 'slayer-99', ticks: points[i]![1], at: [[0, { Slayer: 0 }], ...at] }], {
                references: [runs.get('c6fresh2')!],
            });
            const { behind, projected } = section(v, 'slayer').here!;
            return { late: behind > 2500, headed: projected! > 74_000 && projected! < 84_000 };
        });
        // level at a sixth of the way; from a quarter on, late and headed for about where it ended
        expect(figures[0]!.late).toBe(false);
        expect(figures.slice(1).filter(f => !f.late || !f.headed)).toEqual([]);
    });
});
