import { describe, expect, test } from 'bun:test';
import { MAX_XP } from '../../../lib/xp';
import {
    advance,
    type LegRunEnd,
    pace,
    type PaceInput,
    type PaceView,
    type ReferenceRun,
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
});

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
