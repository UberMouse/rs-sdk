import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../../../lib/env';
import {
    addSteps,
    type CheckRecord,
    chooseBase,
    emptyRecord,
    hasFailed,
    hidesTests,
    isEmpty,
    isGreen,
    isTest,
    judge,
    merged,
    missing,
    type Plan,
    planCheck,
    planFiles,
    type Ran,
    readSuites,
    readTestRun,
    recordText,
    RULES,
    type StepResult,
    testsOf,
    verdictOf,
} from '../../../tools/lib/check';

const T = {
    lib: 'conductor/test/lib/a.test.ts',
    route: 'conductor/test/routes.test.ts',
    plan: 'conductor/test/plans/p.test.ts',
    engine: 'conductor/test/engine/e.test.ts',
    task: 'conductor/test/tasks/t.test.ts',
    lite: 'server/webclient/src/lite/l.test.ts',
};
const files = new Set([...Object.values(T), 'conductor/test/integration/x.test.ts', 'conductor/lib/a.ts']);
const reaching = (...tests: string[]) => ({ reaches: (_: readonly string[], t: string) => tests.includes(t) });
const plan = (changed: string[], over: Partial<Parameters<typeof planCheck>[0]> = {}): Plan =>
    planCheck({ files, changed, graph: reaching(), ...over });

describe('planCheck', () => {
    test('a source change: what it reaches, and plans, engine and tasks whole', () => {
        const p = plan(['conductor/lib/a.ts'], { graph: reaching(T.lib) });
        expect(p.tests).toEqual({ change: [T.lib], routes: [], plans: [T.plan], engine: [T.engine], tasks: [T.task] });
        expect(p.code).toEqual(['types', 'lint']);
    });
    test('route tests when reached or asked for', () => {
        expect(plan(['conductor/lib/a.ts'], { graph: reaching(T.route) }).tests.routes).toEqual([T.route]);
        expect(plan(['conductor/lib/a.ts'], { fullRoutes: true }).tests.routes).toEqual([T.route]);
    });
    test('the rules run once any source changed, whatever reaches them', () => {
        const rules = plan(['conductor/lib/a.ts'], { files: new Set([...files, ...RULES]) });
        expect(
            testsOf(rules)
                .filter(t => RULES.includes(t))
                .toSorted(),
        ).toEqual([...RULES]);
        expect(testsOf(plan([T.task], { files: new Set([...files, ...RULES]) }))).toEqual([]);
    });
    test('a change to a test alone runs what it reaches', () => {
        expect(testsOf(plan([T.task], { graph: reaching(T.task) }))).toEqual([T.task]);
    });
    test('docs no test reads run nothing, not even what always reaches', () => {
        expect(isEmpty(plan(['learnings/x.md', 'conductor/docs/y.md'], { graph: reaching(T.lib) }))).toBe(true);
    });
    test('a page a test reads runs that test only', () => {
        const p = plan(['wiki/npcs/Rat.md'], { graph: reaching(T.plan) });
        expect(testsOf(p)).toEqual([T.plan]);
        expect(p.code).toEqual([]);
    });
    test('a dependency change runs everything', () => {
        for (const f of ['bun.lock', 'conductor/tsconfig.json'])
            expect(testsOf(plan([f])).sort()).toEqual(Object.values(T).sort());
    });
    test('what failed on the base runs again', () => {
        expect(testsOf(plan([], { carried: [T.route] }))).toEqual([T.route]);
        expect(plan(['wiki/skills/x.md'], { carriedCode: ['types'] }).code).toEqual(['types']);
    });
    test('changed code no test reaches, and a test file that is gone, are noted', () => {
        const input = { files: new Set([...files, 'server/engine/src/a.ts']) };
        const notes = plan(['server/engine/src/a.ts', 'conductor/test/lib/gone.test.ts'], input).notes;
        expect(notes[0]).toContain('server/engine/src/a.ts');
        expect(notes[1]).toContain('gone.test.ts');
    });
    test('lint settings bring types and lint; an unknown base brings every test', () => {
        expect(plan(['.oxlintrc.json']).code).toEqual(['types', 'lint']);
        expect(testsOf(plan([], { whole: true }))).toHaveLength(Object.values(T).length);
    });
});

test('planFiles: the test files named and the tests that import a file named', () => {
    const graph = { imported: (t: string) => (t === T.lib ? ['conductor/lib/a.ts'] : []) };
    expect(testsOf(planFiles(files, ['conductor/lib/a.ts', T.plan], graph)).sort()).toEqual([T.lib, T.plan].sort());
    const all = new Set([...files, ...RULES]);
    expect(testsOf(planFiles(all, [T.plan], graph))).toEqual([T.plan]);
    expect(testsOf(planFiles(all, [T.plan], graph, true))).toEqual([...RULES, T.plan].toSorted());
});
test('every rule is a test file of this repository, in order', () => {
    expect(RULES.filter(f => !existsSync(join(REPO_ROOT, f)))).toEqual([]);
    expect([...RULES].toSorted()).toEqual([...RULES]);
});

describe('readTestRun', () => {
    const output = `bun test v1.3.13 (bf2e2cec)

conductor/test/x.test.ts:
noise
error: expect(received).toBe(expected)

Expected: 2
Received: 1

      at <anonymous> (/x.test.ts:2:75)
(fail) outer > bad one [12.00ms]
(pass) outer > ok
TypeError: boom
(fail) outer > throws

conductor/test/y.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module './nope' from 'y.test.ts'
-------------------------------

 2 pass
 1 skip
 3 fail
 1 error
Ran 6 tests across 3 files. [48.00ms]
`;
    test('counts, and each failure with its file and first error', () => {
        const run = readTestRun(output);
        expect([run.pass, run.fail, run.finished]).toEqual([2, 3, true]);
        expect(run.failures).toEqual([
            {
                file: 'conductor/test/x.test.ts',
                name: 'outer > bad one',
                error: 'error: expect(received).toBe(expected) | Expected: 2 | Received: 1',
            },
            { file: 'conductor/test/x.test.ts', name: 'outer > throws', error: 'TypeError: boom' },
            {
                file: 'conductor/test/y.test.ts',
                name: '(outside a test)',
                error: "error: Cannot find module './nope' from 'y.test.ts'",
            },
        ]);
    });
    test('a difference stands in for the two values', () => {
        const diff =
            'x.test.ts:\nerror: expect(received).toEqual(expected)\n\n  [\n+   "a",\n  ]\n\n- Expected  - 0\n+ Received  + 1\n(fail) t\n';
        expect(readTestRun(diff).failures[0]!.error).toBe('error: expect(received).toEqual(expected) | +   "a",');
    });
    test('a process that died in the middle is not finished', () => {
        expect(readTestRun(output.slice(0, 200)).finished).toBe(false);
    });

    test('a test over its time limit is told as that: bun prints it after the name', () => {
        const late = 'x.test.ts:\n(fail) slow one [25426.48ms]\n  ^ this test timed out after 20000ms.\n(fail) next\n';
        expect(readTestRun(late).failures.map(f => f.error)).toEqual([
            'this test timed out after 20000ms',
            'no message',
        ]);
    });
    test('file names of a run in another folder', () => {
        expect(readTestRun('src/l.test.ts:\nerror: x\n(fail) a\n', 'server/webclient').failures[0]!.file).toBe(
            'server/webclient/src/l.test.ts',
        );
    });
});

const step = (count: number, fail = 0, file = ''): StepResult => ({
    name: 'tasks',
    files: count,
    pass: count,
    fail,
    skipped: 0,
    seconds: 2,
    failures: fail ? [{ file, name: 'n', error: 'e' }] : [],
});

const suite = (tests: number, failed = 0, skipped = 0) => ({ tests, failed, skipped });

describe('judge', () => {
    const clean = { pass: 1, fail: 0, failures: [], finished: true };
    const base = {
        files: ['a', 'b'],
        code: 0,
        said: clean,
        suites: new Map([
            ['a', suite(3, 0, 1)],
            ['b', suite(2)],
        ]),
        hiding: new Set<string>(),
        serverless: new Set<string>(),
    };
    test('tests ran, none failed, the process agrees', () => {
        expect(judge(base)).toEqual({ verdicts: { a: 'pass', b: 'pass' }, failures: [], skipped: 1 });
    });
    test('a file no test ran of fails, reported or not', () => {
        expect(judge({ ...base, suites: new Map([['a', suite(3)]]) }).verdicts).toEqual({ a: 'pass', b: 'fail' });
        expect(judge({ ...base, suites: new Map([...base.suites, ['b', suite(0)]]) }).verdicts.b).toBe('fail');
    });
    test('an only fails its file', () => {
        expect(judge({ ...base, hiding: new Set(['a']) }).verdicts).toEqual({ a: 'fail', b: 'pass' });
        // in two pieces, or the check fails this very file
        expect(hidesTests(`describe('x', () => { test${'.only'}('y', f); });`)).toBe(true);
        expect(hidesTests('const only = pages.only;')).toBe(false);
    });
    test('a failure the output does not name', () => {
        expect(judge({ ...base, suites: new Map([...base.suites, ['b', suite(2, 1)]]) }).verdicts.b).toBe('fail');
        expect(judge({ ...base, code: 1 }).verdicts).toEqual({ a: 'fail', b: 'fail' });
        const elsewhere = { ...clean, fail: 1, failures: [{ file: 'c', name: 'n', error: 'e' }] };
        expect(judge({ ...base, code: 1, said: elsewhere }).verdicts).toEqual({ a: 'fail', b: 'fail' });
    });
    test('without its server a file is open, and all its tests count as skipped', () => {
        const run = judge({ ...base, serverless: new Set(['b']) });
        expect(run).toMatchObject({ verdicts: { a: 'pass', b: 'skip' }, skipped: 3 });
    });
    test('the counts of a junit report, describe blocks aside', () => {
        const xml = `<testsuites name="bun test" tests="5"><testsuite name="src/x.test.ts" file="src/x.test.ts" tests="4" assertions="1" failures="2" skipped="1" time="0">
            <testsuite name="outer" file="src/x.test.ts" line="2" tests="3" failures="0" skipped="0">`;
        expect([...readSuites(xml, 'web')]).toEqual([['web/src/x.test.ts', suite(4, 2, 1)]]);
    });
});

test('every file bun test would run is a test here, the ones that need a server aside', () => {
    for (const f of ['conductor/lib/x.test.ts', 'conductor/test/x.spec.ts', 'sdk/x_test.tsx'])
        expect(isTest(f)).toBe(true);
    for (const f of ['conductor/test/integration/x.test.ts', 'conductor/lib/contest.ts']) expect(isTest(f)).toBe(false);
});

describe('records', () => {
    const whole = plan(['conductor/lib/a.ts']);
    const passed: CheckRecord = {
        ...emptyRecord('k'),
        commits: ['c1'],
        base: 'c0',
        tests: { [T.plan]: 'pass', [T.engine]: 'pass', [T.task]: 'pass' },
        code: { types: { ok: true, errors: '' }, lint: { ok: true, errors: '' } },
    };
    test('nothing is missing from a whole one', () => {
        expect(isEmpty(missing(whole, passed))).toBe(true);
        expect(isGreen(passed)).toBe(true);
    });
    test('what a part left open is what runs', () => {
        const { [T.task]: _, ...tests } = passed.tests;
        expect(testsOf(missing(whole, { ...passed, tests }))).toEqual([T.task]);
    });
    test('a failed test, type check or lint is a failed record; single files are no whole check', () => {
        expect(hasFailed({ ...passed, tests: { [T.task]: 'fail' } })).toBe(true);
        expect(hasFailed({ ...passed, code: { lint: { ok: false, errors: 'x' } } })).toBe(true);
        expect(isGreen({ ...passed, base: undefined })).toBe(false);
        expect(recordText({ ...passed, base: undefined })).toContain('no whole check');
    });
    test('a file without its server is asked again, and no pass is claimed', () => {
        const open: CheckRecord = { ...passed, tests: { ...passed.tests, [T.task]: 'skip' } };
        expect(testsOf(missing(whole, open))).toEqual([T.task]);
        expect(isGreen(open)).toBe(false);
        expect(verdictOf(open)).toContain('NOT WHOLE');
        expect(verdictOf({ ...passed, steps: [{ ...step(3), skipped: 2 }] })).toBe('passed, skipped: 2');
    });
    test('two checks side by side: a failure stays, whoever writes last', () => {
        const red = { [T.task]: 'fail' as const };
        const failures = [{ file: T.task, name: 'n', error: 'e' }];
        const none: Ran = { tests: {}, failures: [], code: {}, steps: [], seconds: 1 };
        const now: CheckRecord = { ...passed, at: 'T2', tests: red, failures };
        const green: Ran = { ...none, tests: { [T.task]: 'pass' } };
        expect(merged(undefined, now, green, false)).toMatchObject({ tests: red, failures });
        expect(merged({ ...now, at: 'T1' }, now, green, true)).toMatchObject({ tests: red, failures });
        const alone = merged(now, now, green, true);
        expect([alone.tests[T.task], alone.failures]).toEqual(['pass', []]);
        const redRun = { ...none, tests: red, failures };
        expect(merged(undefined, passed, redRun, false)).toMatchObject({ tests: red, failures });
        const types = { ok: false, errors: 'x' };
        const after = merged(undefined, { ...passed, code: { types } }, { ...none, code: passed.code }, false);
        expect(after.code.types).toEqual(types);
    });
    test('files of a killed process fail the record and run again', () => {
        const died: CheckRecord = { ...passed, base: undefined, tests: { ...passed.tests, [T.task]: 'died' } };
        expect(hasFailed(died)).toBe(true);
        expect(verdictOf(died)).toContain(T.task);
        expect(testsOf(missing(whole, died))).toEqual([T.task]);
        const rerun: Ran = { tests: { [T.task]: 'pass' }, failures: [], code: {}, steps: [], seconds: 1 };
        expect(hasFailed(merged(died, died, rerun, false))).toBe(false);
    });
    test('the base is the nearest ancestor with a whole check, and its failures come along', () => {
        const red = {
            ...passed,
            commits: ['c2'],
            tests: { [T.route]: 'fail' as const },
            code: { types: { ok: false, errors: 'x' } },
        };
        const part = { ...passed, commits: ['c3'], base: undefined };
        expect(chooseBase(['c3', 'c2', 'c1'], [passed, red, part], 'f')).toEqual({
            base: 'c2',
            carried: [T.route],
            carriedCode: ['types'],
            checked: true,
            grounded: false,
        });
        expect(chooseBase(['c9'], [passed], 'f')).toEqual({
            base: 'f',
            carried: [],
            carriedCode: [],
            checked: false,
            grounded: false,
        });
    });
    test('steps run in parts add up, and a death is forgotten once its files ran', () => {
        expect(addSteps([step(8, 1)], [step(3)])).toEqual([{ ...step(11), seconds: 4 }]);
        expect(addSteps([step(8, 1, T.task)], [step(3)])[0]!.fail).toBe(1);
    });
});
