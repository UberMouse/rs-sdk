import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Recorder } from '../../core/drivers/recording';
import { definePlan, type Phase, phase, type PlanDef, type PlanView } from '../../lib/plan';
import { compareDecisions, comparePlans } from '../../lib/plan-equiv';
import { type CorpusState } from '../../lib/plan-equiv-cases';
import { planRecordingIndex, recordingStates } from '../../lib/plan-equiv-recordings';
import { planPoints, predicateLiterals, regexSample, seededRng } from '../../lib/plan-literals';
import type { TaskResult } from '../../lib/task';
import { BLUE_DRAGONS_WAY } from '../../lib/way';
import travel from '../../tasks/travel';
import wait from '../../tasks/wait';
import { world } from '../world';

const STATES: CorpusState[] = [
    {
        state: world()
            .tick(100)
            .player({ at: { x: 3200, z: 3200 } })
            .skill('Woodcutting', 10, 1200)
            .build(),
        label: 's0',
    },
    {
        state: world()
            .tick(200)
            .player({ at: { x: 3250, z: 3250 } })
            .inv('Logs', 3)
            .skill('Woodcutting', 30, 14_000)
            .build(),
        label: 's1',
    },
];

interface Variant {
    hasAxe?: (v: PlanView) => boolean;
    order?: 'ab' | 'ba';
    toX?: number;
    toLevel?: boolean;
    spot?: { x: number; z: number; radius: number; level?: number };
    bWhen?: (v: PlanView) => boolean;
    onFail?: 'fail' | 'continue' | 'retry' | ((r: TaskResult) => 'fail' | 'continue');
}

/** A two-phase plan; each test changes one thing about it. */
function plan(o: Variant = {}): PlanDef {
    const spot = o.spot ?? { x: 3222, z: 3218, radius: 2, level: 1 };
    const a = phase(
        travel,
        { to: { x: o.toX ?? 3222, z: 3218, ...(o.toLevel !== false && { level: 0 }) } },
        { name: 'a', when: o.hasAxe ?? (v => v.inv('Bronze axe') > 0), onFail: o.onFail ?? 'fail' },
    );
    const b = phase(wait, { ticks: 2 }, { name: 'b', when: o.bWhen ?? (v => v.within(spot)) });
    return definePlan({
        name: 'equiv-test',
        phases: o.order === 'ba' ? [b, a] : [a, b],
        until: v => v.inv('Logs') >= 5 && v.last?.phase === 'b',
    });
}

// Both versions' literals: what the synthetic states draw on, as a plan file's source would hold them.
const SOURCE = `
    const spot = { x: 3222, z: 3218, radius: 2, level: 1 };
    v.inv('Bronze axe'); v.inv('Logs') >= 5; v.last?.phase === 'b'; r.code === 'unreachable';
`;

const compare = (base: PlanDef, head: PlanDef) =>
    comparePlans(base, head, { states: STATES, sources: [SOURCE], randomCases: 150 }).differences;

const byCode = (r: TaskResult) => (r.code === 'unreachable' ? 'continue' : 'fail');
const seeded = (seed: number) =>
    comparePlans(plan(), plan({ hasAxe: v => v.inv('Bronze axe') > 1 }), {
        states: STATES,
        sources: [SOURCE],
        randomCases: 50,
        seed,
    });

describe('comparePlans', () => {
    test('the same plan has no differences', () => {
        expect(compare(plan(), plan())).toEqual([]);
    });

    test('a predicate rewritten with the same meaning has no differences', () => {
        const same = plan({ hasAxe: v => v.state.inventory.some(i => /^bronze axe$/i.test(i.name)) });
        expect(compare(plan(), same)).toEqual([]);
    });

    test('a flipped when is a behaviour difference of that phase', () => {
        const d = compare(plan(), plan({ hasAxe: v => v.inv('Bronze axe') === 0 }));
        expect(d).toHaveLength(1);
        expect(d[0]).toStartWith('behaviour: phase "a" when:');
    });

    test('a reordered phase is a structure difference', () => {
        const d = compare(plan(), plan({ order: 'ba' }));
        expect(d).toContainEqual(expect.stringContaining('structure: phase order: base ["a","b"], head ["b","a"]'));
    });

    test('a param change is a structure difference of that phase', () => {
        const d = compare(plan(), plan({ toX: 3223 }));
        expect(d).toEqual([expect.stringMatching(/^structure: phase 0 \(a\) params: .*3222.*head .*3223/)]);
    });

    test("a dropped param `level` is a params difference, though level 0 is travel's own default", () => {
        const d = compare(plan(), plan({ toLevel: false }));
        expect(d).toEqual([expect.stringMatching(/^structure: phase 0 \(a\) params:/)]);
    });

    test("a dropped `level` in a predicate is a behaviour difference: a case stands on the spot's other floor", () => {
        const d = compare(plan(), plan({ spot: { x: 3222, z: 3218, radius: 2 } }));
        expect(d).toEqual([
            expect.stringMatching(/^behaviour: phase "b" when: \d+ case\(s\) differ, e\.g\. base false, head true/),
        ]);
    });

    test('a predicate that throws differs from one that does not', () => {
        const d = compare(plan({ bWhen: () => false }), plan({ bWhen: v => v.runs('nope') > 0 }));
        expect(d).toEqual([expect.stringMatching(/^behaviour: phase "b" when: .* base false, head throws/)]);
    });

    test('a function onFail is compared on synthetic results, a code from the source among them', () => {
        expect(compare(plan({ onFail: byCode }), plan({ onFail: byCode }))).toEqual([]);
        const d = compare(plan({ onFail: byCode }), plan({ onFail: () => 'fail' }));
        expect(d).toEqual([expect.stringMatching(/^behaviour: phase "a" onFail: .*base "continue", head "fail"/)]);
    });

    test('the same seed gives the same cases; another seed other ones', () => {
        expect(seeded(7)).toEqual(seeded(7));
        expect(seeded(7).differences).not.toEqual(seeded(8).differences);
    });
});

/** The search goes on for 40,000 cases where a real plan is compared: these have two phases. */
const SMALL = { states: STATES, sources: [SOURCE], randomCases: 300, searchCases: 2000 };
const decide = (base: PlanDef, head: PlanDef) => compareDecisions(base, head, SMALL).differences;

const unchosen = (onFail: 'continue' | 'retry') => {
    const d = plan({ hasAxe: () => true, bWhen: () => true, onFail });
    return compareDecisions(d, d, SMALL).unchosen;
};
const tells = (progress: PlanDef['progress']): PlanDef => ({ ...plan(), progress });
const over = (order: 'ab' | 'ba'): PlanDef => ({ ...plan({ order, bWhen: () => true }), until: () => true });

const gate = (done: boolean): PlanDef => ({ ...plan(), needsUnless: () => done });
const needs = (name: string): PlanDef => ({ ...plan(), requires: { [name]: () => false } });
describe('compareDecisions', () => {
    test('phases that exclude each other may be reordered', () => {
        const apart: Variant = { bWhen: v => v.inv('Bronze axe') === 0 };
        expect(decide(plan(apart), plan({ ...apart, order: 'ba' }))).toEqual([]);
    });

    test('phases that overlap may not', () => {
        const d = decide(plan({ bWhen: () => true }), plan({ bWhen: () => true, order: 'ba' }));
        expect(d).toEqual([expect.stringContaining('behaviour: next phase:')]);
    });

    test('progress is compared by what it tells apart, not by its text', () => {
        const logs = tells(v => `${v.inv('Logs')}`);
        expect(
            decide(
                logs,
                tells(v => `logs|${v.inv('Logs')}`),
            ),
        ).toEqual([]);
        expect(
            decide(
                logs,
                tells(v => String(v.inv('Logs') > 0)),
            ),
        ).toEqual([expect.stringContaining('behaviour: progress')]);
    });

    test('a phase no case reaches is named', () => {
        const never = plan({ bWhen: () => false });
        expect(compareDecisions(never, never, { ...SMALL, randomCases: 50 }).unchosen).toEqual(['b']);
    });

    test("a phase that failed sits out under 'continue' only: a retried one is chosen again", () => {
        expect(unchosen('continue')).toEqual([]);
        expect(unchosen('retry')).toEqual(['b']);
    });

    test('needsUnless and which requirement fails are compared', () => {
        expect(decide(gate(true), gate(false))).toContainEqual(expect.stringContaining('needsUnless'));
        expect(decide(needs('an axe'), needs('logs'))).toContainEqual(expect.stringContaining('requires'));
    });

    test('what a phase makes while it walks is compared', () => {
        const [a, b] = plan().phases;
        const recipe = { label: 'clean', use: 1, skill: 'Herblore', level: 3 };
        const carrying: PlanDef = { ...plan(), phases: [{ ...a!, carry: [recipe] }, b!] };
        expect(decide(plan(), carrying)).toEqual([expect.stringContaining('next phase')]);
    });

    test('nothing is chosen once the plan is over', () => {
        expect(decide(over('ab'), over('ba'))).toEqual([]);
    });

    test('the chosen phase is compared with its params and fail rule', () => {
        expect(decide(plan(), plan({ toX: 3223 }))).toEqual([expect.stringContaining('next phase')]);
        expect(decide(plan(), plan({ onFail: 'continue' }))).toContainEqual(expect.stringContaining('next phase'));
    });
});

/** Each optional field of a phase and of a plan, set: a new field is a type error until it has its line here. */
const PACE = { key: 'spot', skill: 'Woodcutting', area: { x: 3222, z: 3218, radius: 5 } };
const PHASE_CHANGES: Record<Exclude<keyof Phase, 'name' | 'task' | 'params'>, Partial<Phase>> = {
    when: { when: () => false },
    until: { until: v => v.inv('Logs') > 0 },
    atStop: { atStop: () => true },
    atOnce: { atOnce: () => true },
    pace: { pace: () => PACE },
    counts: { counts: () => ['seen'] },
    elsewhere: { elsewhere: () => true },
    onFail: { onFail: 'continue' },
    maxFails: { maxFails: 9 },
    settle: { settle: false },
    keeps: { keeps: ['Logs'] },
    forgetsPace: { forgetsPace: true },
    follows: { follows: true },
    lone: { lone: true },
    obtains: { obtains: ['Logs'] },
    carry: { carry: [{ label: 'clean', use: 1, skill: 'Herblore', level: 3 }] },
    spells: { spells: false },
    optionalItems: { optionalItems: ['Logs'] },
    leftOut: { leftOut: [{ site: 'oak-1', reason: 'far' }] },
};
const PLAN_CHANGES: Record<Exclude<keyof PlanDef, 'name' | 'phases'>, Partial<PlanDef>> = {
    description: { description: 'other' },
    until: { until: () => false },
    needsUnless: { needsUnless: () => true },
    kitUnless: { kitUnless: () => true },
    mayLogOut: { mayLogOut: () => false },
    progress: { progress: v => v.inv('Logs') },
    requires: { requires: { logs: v => v.inv('Logs') > 0 } },
    lacks: { lacks: () => ['Logs (a tree)'] },
    missing: { missing: () => ['Logs'] },
    alerts: { alerts: { 'no logs': v => v.inv('Logs') === 0 } },
    deadEnds: { deadEnds: { 'no logs': v => v.inv('Logs') === 0 } },
    defaults: { defaults: { maxFails: 9 } },
    settle: { settle: false },
    keptCounts: { keptCounts: ['seen'] },
    maxIdlePhases: { maxIdlePhases: 9 },
    noGain: { noGain: { ticks: 9000, why: 'a long wait' } },
    spells: { spells: false },
    healAtBank: { healAtBank: true },
    ways: { ways: [BLUE_DRAGONS_WAY] },
    needs: { needs: [{ item: 'Logs' }] },
    bankNeeds: { bankNeeds: [{ item: 'Logs' }] },
    expendable: { expendable: ['Logs'] },
    kit: { kit: [{ item: 'Logs' }] },
    method: { method: 'oaks' },
    rateSkill: { rateSkill: 'Prayer' },
};
/** What only the lints and reports read: no decision hangs on it. */
const LINT_ONLY = ['optionalItems', 'leftOut', 'description'];

const EVERY_CHANGE: [string, PlanDef][] = [
    ...Object.entries(PHASE_CHANGES).map(([field, change]): [string, PlanDef] => {
        // without `when`, so that a is chosen and what its fields decide shows
        const { phases } = always();
        return [`phase ${field}`, { ...always(), phases: [{ ...phases[0]!, ...change }, phases[1]!] }];
    }),
    ...Object.entries(PLAN_CHANGES).map(([field, change]): [string, PlanDef] => [
        `plan ${field}`,
        { ...always(), ...change },
    ]),
];
/** `plan()` with phase a always to be chosen, and retried, as `maxFails` counts only then; a function, as the tables above are read before the constants below. */
function always(): PlanDef {
    return plan({ hasAxe: () => true, onFail: 'retry' });
}

const fewCases = { states: STATES, sources: [SOURCE], randomCases: 60, searchCases: 200 };

describe('every field of a plan and a phase', () => {
    test.each(EVERY_CHANGE)('%s set is a difference', (_field, head) => {
        expect(comparePlans(always(), head, fewCases).differences).not.toEqual([]);
    });

    test.each(EVERY_CHANGE)('%s set decides something, unless only the lints read it', (field, head) => {
        const same = compareDecisions(always(), head, fewCases).differences.length === 0;
        expect(same).toBe(LINT_ONLY.includes(field.split(' ')[1]!));
    });
});

/** Phase a of `always()` with functions in it: two of them differ only in what the functions answer. */
const withA = (change: Partial<Phase>): PlanDef => {
    const { phases, ...rest } = always();
    return { ...rest, phases: [{ ...phases[0]!, ...change }, phases[1]!] };
};
const hasLogs = (v: PlanView) => v.inv('Logs') > 0;
const ANSWERS: [string, PlanDef, PlanDef][] = [
    ['params', withA({ params: () => ({ to: { x: 1, z: 1 } }) }), withA({ params: () => ({ to: { x: 1, z: 2 } }) })],
    ['pace', withA({ pace: () => PACE }), withA({ pace: v => (hasLogs(v) ? PACE : undefined) })],
    ['atStop', withA({ atStop: () => true }), withA({ atStop: hasLogs })],
    ['counts of a done run', withA({ counts: () => [] }), withA({ counts: r => (r.status === 'done' ? ['x'] : []) })],
    ['counts by the view', withA({ counts: () => [] }), withA({ counts: (_, v) => (hasLogs(v) ? ['x'] : []) })],
    ['elsewhere', withA({ elsewhere: () => false }), withA({ elsewhere: r => r.code === 'unreachable' })],
    [
        'onFail by the view',
        withA({ onFail: () => 'fail' }),
        withA({ onFail: (_, v) => (hasLogs(v) ? 'retry' : 'fail') }),
    ],
    [
        'spells keep',
        { ...always(), spells: { keep: [() => ({ 'Law rune': 1 })] } },
        { ...always(), spells: { keep: [() => ({ 'Law rune': 2 })] } },
    ],
    ['mayLogOut', { ...always(), mayLogOut: () => true }, { ...always(), mayLogOut: hasLogs }],
    ['deadEnds', { ...always(), deadEnds: { dry: () => true } }, { ...always(), deadEnds: { dry: hasLogs } }],
];

describe('what a function answers', () => {
    test.each(ANSWERS)('%s: another answer is a difference, the same one is none', (_name, base, head) => {
        for (const against of [comparePlans, compareDecisions]) {
            expect(against(base, base, fewCases).differences).toEqual([]);
            expect(against(base, head, fewCases).differences).not.toEqual([]);
        }
    });
});

describe('literals', () => {
    test('regexSample gives strings its pattern matches', () => {
        const rng = seededRng(3);
        for (const re of [
            /^Bronze axe$/i,
            /help us search|more Daconia/i,
            /^(Raw )?(shrimps|anchovies)$/,
            /\d+ coins?\b/,
        ])
            for (let i = 0; i < 5; i++) {
                const s = regexSample(re, rng);
                expect(s).not.toBeNull();
                expect(re.test(s!)).toBe(true);
            }
    });

    test('planPoints pairs coordinates, takes a small number after them as radius or floor, and spans boxes', () => {
        expect(planPoints([2809, 3441, 5])).toEqual([{ x: 2809, z: 3441, r: 5 }]);
        expect(planPoints([2515, 9579, 1])).toEqual([{ x: 2515, z: 9579, r: 1, level: 1 }]);
        expect(planPoints([2505, 2555, 9550, 9590])).toContainEqual({ x: 2530, z: 9570, r: 1 });
    });

    test("predicateLiterals follows a when's constants and helpers, and a builder's call arguments", () => {
        const src = `
            const KEY = 'A key';
            const has = (v, n) => v.inv(n) > 0;
            const inCellar = v => v.x >= 2505 && v.x <= 2555;
            const visit = (name, spot, want) => phase(talk, {}, { name, when: v => want(v) && v.within(spot) });
            export default definePlan({ phases: [
                phase(wait, {}, { when: v => inCellar(v) && has(v, KEY) }),
                ...visit('golrie', { x: 2515, z: 9579 }, v => v.quest('waterfall') === 'started'),
            ] });`;
        const lits = predicateLiterals(src);
        expect(lits.map(l => l.strings)).toEqual([['golrie', 'waterfall', 'started'], ['A key']]);
        expect(lits[0]!.numbers).toEqual([2515, 9579]);
        expect(lits[1]!.numbers).toEqual([2505, 2555, 0]);
    });
});

describe('recordings', () => {
    test("a plan's recorded phase runs are found from its log, and states sampled from them", () => {
        const runs = mkdtempSync(join(tmpdir(), 'plan-equiv-'));
        const dir = join(runs, 'bot1');
        const runId = '2026-01-01T00-00-00-001Z-travel';
        const rec = Recorder.toFile(
            join(dir, `${runId}.ticks.ndjson.gz`),
            { task: 'travel', bot: 'bot1', runId, logFile: '', params: {}, stops: [] },
            () => {},
        )!;
        for (let t = 0; t < 30; t++)
            rec.publish(
                world()
                    .tick(t)
                    .player({ at: { x: 3200 + t, z: 3200 } })
                    .build(),
            );
        rec.close();
        writeFileSync(
            join(dir, '2026-01-01T00-00-00-000Z-plan-equiv-test.ndjson'),
            [
                JSON.stringify({ type: 'start' }),
                JSON.stringify({ type: 'phase-start', phase: 'a', runId }),
                JSON.stringify({ type: 'phase-start', phase: 'b', runId: 'no-such-run' }),
            ].join('\n'),
        );
        const index = planRecordingIndex([runs]);
        expect(index.get('equiv-test')).toEqual([{ path: join(dir, `${runId}.ticks.ndjson.gz`), phase: 'a' }]);
        const states = recordingStates(index.get('equiv-test')!, seededRng(1), { perRecording: 4 });
        expect(states.map(s => s.state.player!.worldX)).toEqual([3200, 3207, 3214, 3221, 3229]);
        expect(states[0]!.label).toEndWith(`bot1/${runId}.ticks.ndjson.gz#0`);
    });
});
