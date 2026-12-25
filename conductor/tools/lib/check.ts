// The deciding half of tools/check.ts: which tests a change needs, what a `bun test` run said, and how a check is
// recorded and told. Nothing here runs git or bun.
import { posix } from 'node:path';
import type { TestGraph } from './test-graph';

export const TEST_STEPS = ['change', 'routes', 'plans', 'engine', 'tasks'] as const;
export type TestStep = (typeof TEST_STEPS)[number];
/** The steps that are one command and no test files. */
export const CODE_STEPS = ['types', 'lint'] as const;
export type CodeStep = (typeof CODE_STEPS)[number];

/** What no test opens (seen by tracing them), so that a change there leaves a check as it is. */
export const NOT_READ = [
    '.claude/',
    '.githooks/',
    'learnings/',
    'docs/',
    'conductor/docs/',
    'conductor/README.md',
    'README.md',
    'CLAUDE.md',
];
export const matters = (file: string): boolean =>
    !NOT_READ.some(p => (p.endsWith('/') ? file.startsWith(p) : file === p));

/** What every program here is built with: a change means everything again. */
const EVERYTHING = /^(package\.json|bun\.lock|bunfig\.toml)$|(^|\/)tsconfig[\w.]*\.json$/;

const TEST_FILE = /[._](test|spec)\.[cm]?[jt]sx?$/;
const TESTED = ['conductor/', 'wiki/world/', 'sdk/', 'server/gateway/', 'server/webclient/src/'];
export const isTest = (file: string): boolean =>
    TEST_FILE.test(file) && !file.startsWith('conductor/test/integration/') && TESTED.some(p => file.startsWith(p));

/** The step a test file is run in when the fixed set holds it; undefined for the others. */
export function fixedStep(test: string): Exclude<TestStep, 'change'> | undefined {
    const dir = posix.dirname(test);
    if (dir === 'conductor/test') return 'routes';
    const under = /^conductor\/test\/(plans|engine|core|rehearse|tasks)(\/|$)/.exec(dir)?.[1];
    if (under === 'plans' || under === 'tasks') return under;
    return under ? 'engine' : undefined;
}

/**
 * The rules and tables that hold for all plans, tasks and legs at once: seconds in all, and what most red checks were red on.
 * They run before the other tests, and a red one ends the check (`rulesRed`).
 */
export const RULES: readonly string[] = [
    'conductor/test/area-spots.test.ts',
    'conductor/test/engine/player-fight.test.ts',
    'conductor/test/lib/catalog.test.ts',
    'conductor/test/lib/now/tasks.test.ts',
    'conductor/test/lib/outcome-codes.test.ts',
    'conductor/test/lib/plan-equiv.test.ts',
    'conductor/test/lib/shop-stock.test.ts',
    'conductor/test/lib/stuck-window.test.ts',
    'conductor/test/named-tiers.test.ts',
    'conductor/test/plan-places.test.ts',
    'conductor/test/plans.test.ts',
    'conductor/test/plans/quest-history.test.ts',
    'conductor/test/plans/quest-progress.test.ts',
    'conductor/test/tools/plan-view/source.test.ts',
    'conductor/test/tools/plan-view/split-sections.test.ts',
];
const isRule = (test: string): boolean => RULES.includes(test);

const CODE = /\.([cm]?[jt]sx?|sh|rs2)$/;

/** Code that runs in a bot or a tool, tests aside. */
const isSource = (file: string): boolean =>
    /\.[cm]?[jt]sx?$/.test(file) &&
    !file.startsWith('conductor/test/') &&
    !file.includes('/test/') &&
    !TEST_FILE.test(file) &&
    /^(conductor|sdk|wiki)\//.test(file);

export interface Plan {
    tests: Record<TestStep, string[]>;
    code: CodeStep[];
    /** What a pass does not say: changed code no test reaches, test files that are gone. */
    notes: string[];
}

export const testsOf = (plan: Plan): string[] => TEST_STEPS.flatMap(s => plan.tests[s]);

export interface PlanInput {
    files: ReadonlySet<string>;
    /** What changed since the base, deleted files too. */
    changed: readonly string[];
    graph: Pick<TestGraph, 'reaches'>;
    /** The tests that failed on the base: they are looked at again whatever changed. */
    carried?: readonly string[];
    /** Types or lint, when it failed on the base. */
    carriedCode?: readonly CodeStep[];
    fullRoutes?: boolean;
    /** Every test: nothing is known of the base, so no failure may hide behind it. */
    whole?: boolean;
}

/**
 * A whole check: every test the change reaches; the rules and the plan, engine and task tests whole once any source changed; the
 * route tests, the dear ones, only when reached or asked for; types and lint when there is code to look at.
 */
export function planCheck({
    files,
    changed,
    graph,
    carried = [],
    carriedCode = [],
    fullRoutes = false,
    whole = false,
}: PlanInput): Plan {
    const all = [...files].filter(isTest).sort();
    const everything = whole || changed.some(f => EVERYTHING.test(f));
    const source = everything || changed.some(isSource);
    const relevant = changed.filter(matters);
    const again = new Set(carried);
    const tests: Plan['tests'] = { change: [], routes: [], plans: [], engine: [], tasks: [] };
    for (const test of all) {
        const step = fixedStep(test);
        const fixed = isRule(test) ? source : step === 'routes' ? fullRoutes : step !== undefined && source;
        if (everything || fixed || again.has(test) || (relevant.length > 0 && graph.reaches(relevant, test)))
            tests[step ?? 'change'].push(test);
    }
    // a file at the root may be a tool's settings (.oxlintrc.json)
    const typed = relevant.some(
        f => !f.includes('/') || (/\.(ts|tsx|json|js)$/.test(f) && /^(conductor|sdk|wiki|server\/vendor)\//.test(f)),
    );
    const code = everything || typed ? [...CODE_STEPS] : CODE_STEPS.filter(s => carriedCode.includes(s));
    const untested = relevant.filter(
        f => files.has(f) && CODE.test(f) && !isTest(f) && !all.some(t => graph.reaches([f], t)),
    );
    const gone = changed.filter(f => isTest(f) && !files.has(f));
    const notes = [
        ...(untested.length ? [`no test reaches ${untested.join(', ')}`] : []),
        ...(gone.length ? [`test files that are gone: ${gone.join(', ')}`] : []),
    ];
    return { tests, code, notes };
}

/**
 * Only the test files among `named` and those that import one of `named` themselves: the quick look while building. With
 * `rules` these run too, whatever was named: they load the plans and tasks by their folder, which no import shows.
 */
export function planFiles(
    files: ReadonlySet<string>,
    named: readonly string[],
    graph: Pick<TestGraph, 'imported'>,
    rules = false,
): Plan {
    const want = new Set(named);
    const change = [...files]
        .filter(isTest)
        .filter(t => (rules && isRule(t)) || want.has(t) || graph.imported(t).some(f => want.has(f)))
        .sort();
    return { tests: { change, routes: [], plans: [], engine: [], tasks: [] }, code: [], notes: [] };
}

/** Where `bun test` runs for a test file: the web client has its own import aliases. */
export const cwdOf = (test: string): string => (test.startsWith('server/webclient/') ? 'server/webclient' : '');

export interface Failure {
    file: string;
    name: string;
    error: string;
}

export interface TestRun {
    pass: number;
    fail: number;
    failures: Failure[];
    /** bun's last line came: without it the process died and its files say nothing. */
    finished: boolean;
}

const MAX_ERROR = 300;

/** The first error of a stretch of test output, with what was expected and received. */
function firstError(lines: readonly string[]): string {
    const at = lines.findIndex(l => /^\s*(\w*[eE]rror|error|\w+Error): /.test(l) || /^error$/.test(l));
    if (at < 0) return (lines.findLast(l => l.trim()) ?? 'no message').trim().slice(0, MAX_ERROR);
    const after = lines.slice(at + 1, at + 60);
    const values = after.filter(l => /^\s*(Expected|Received)\b/.test(l)).slice(0, 2);
    // toEqual prints a difference instead of the two values
    const more = values.length ? values : after.filter(l => /^[-+] (?!(Expected|Received) )/.test(l)).slice(0, 4);
    return [lines[at]!, ...more]
        .map(l => l.trim())
        .join(' | ')
        .slice(0, MAX_ERROR);
}

/** The error between the two rules under an `Unhandled error` line at `at`; bun prints it for the first file only. */
function outsideError(lines: readonly string[], at: number): string {
    const end = lines.findIndex((l, i) => i > at + 1 && /^-{20,}$/.test(l));
    const between = lines.slice(at + 2, end < 0 ? at + 40 : end);
    return between.some(l => l.trim()) ? firstError(between) : 'it does not load; the same error as the file before it';
}

/** What `bun test` printed; `cwd` goes in front of its file names. */
export function readTestRun(output: string, cwd = ''): TestRun {
    const run: TestRun = { pass: 0, fail: 0, failures: [], finished: false };
    // eslint-disable-next-line no-control-regex
    const lines = output.replace(/\u001B\[[0-9;]*m/g, '').split('\n');
    let file = '';
    let since = 0;
    lines.forEach((line, i) => {
        const header = /^(\S+\.test\.tsx?):$/.exec(line);
        if (header) {
            file = posix.join(cwd, header[1]!);
            since = i + 1;
        }
        const result = /^\((pass|fail|skip|todo)\) (.*?)(?: \[[\d.]+m?s\])?$/.exec(line);
        if (result) {
            // bun says this one after the name, and prints no error for it
            const late = /this test timed out after \d+ms/.exec(lines[i + 1] ?? '')?.[0];
            if (result[1] === 'fail')
                run.failures.push({ file, name: result[2]!, error: late ?? firstError(lines.slice(since, i)) });
            since = late ? i + 2 : i + 1;
        }
        if (line === '# Unhandled error between tests')
            run.failures.push({ file, name: '(outside a test)', error: outsideError(lines, i) });
        const count = /^ *(\d+) (pass|fail)$/.exec(line);
        if (count) run[count[2] as 'pass' | 'fail'] = Number(count[1]);
        if (/^Ran \d+ tests? across \d+ files?\./.test(line)) run.finished = true;
    });
    return run;
}

/** What bun's junit report counted in one file. */
export interface Suite {
    tests: number;
    failed: number;
    skipped: number;
}

/** The counts per test file of a junit report. */
export function readSuites(xml: string, cwd = ''): Map<string, Suite> {
    const out = new Map<string, Suite>();
    for (const [tag] of xml.matchAll(/<testsuite [^>]*>/g)) {
        const attribute = (name: string) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1] ?? '';
        // a describe block has the file's name beside its own
        if (attribute('name') !== attribute('file')) continue;
        out.set(posix.join(cwd, attribute('file')), {
            tests: Number(attribute('tests')),
            failed: Number(attribute('failures')),
            skipped: Number(attribute('skipped')),
        });
    }
    return out;
}

/** `test.only` and its like: bun then leaves out the file's other tests and says nothing of it. */
export const hidesTests = (source: string): boolean => /\b(test|it|describe)\s*\.only\b/.test(source);

/** A test that wants a game server: without one its tests pass having looked at nothing. */
export const wantsServer = (source: string): boolean => source.includes('LITE_TEST_ORIGIN');

/** `skip`: the server it wants did not answer. `died`: its process was killed, so nothing is known. */
export type Verdict = 'pass' | 'fail' | 'skip' | 'died';
/** Of two answers on the same file, made side by side, the one that counts. */
const WORST: readonly Verdict[] = ['pass', 'skip', 'died', 'fail'];
/** Without an answer: the next check runs the file again. */
const isOpen = (v: Verdict | undefined): boolean => v !== 'pass' && v !== 'fail';

export interface BatchInput {
    files: readonly string[];
    code: number;
    said: TestRun;
    suites: ReadonlyMap<string, Suite>;
    /** Files with an `only`, and files whose server does not answer. */
    hiding: ReadonlySet<string>;
    serverless: ReadonlySet<string>;
}

/**
 * The verdict on each file of a process that ran to its end. A file passes only when bun counted tests in it, none
 * failed, and the process agrees: every other reading is a failure.
 */
export function judge({ files, code, said, suites, hiding, serverless }: BatchInput): {
    verdicts: Record<string, Verdict>;
    failures: Failure[];
    skipped: number;
} {
    const failures = said.failures.map(f => ({ ...f }));
    const failed = (file: string, name: string, error: string) => failures.push({ file, name, error });
    for (const file of files) {
        const suite = suites.get(file);
        if (hiding.has(file)) failed(file, '(the file)', 'an `.only` leaves out its other tests');
        if (failures.some(f => f.file === file)) continue;
        if (!suite?.tests) failed(file, '(the file)', 'no test of it ran');
        else if (suite.failed) failed(file, '(the file)', `${suite.failed} failed, and the output does not name them`);
    }
    // nobody to blame: then it may be any of them
    if ((code !== 0 || said.fail > 0) && !failures.some(f => files.includes(f.file)))
        for (const file of files)
            failed(file, '(the process)', `ended with code ${code} and names no failure: see the log`);
    const verdicts = Object.fromEntries(
        files.map(f => [f, failures.some(x => x.file === f) ? 'fail' : serverless.has(f) ? 'skip' : 'pass']),
    ) as Record<string, Verdict>;
    const skipped = files.reduce((n, f) => {
        const suite = suites.get(f);
        return n + (verdicts[f] === 'skip' ? (suite?.tests ?? 0) : (suite?.skipped ?? 0));
    }, 0);
    return { verdicts, failures, skipped };
}

/** One line of a check, a step's. */
export interface StepResult {
    name: TestStep | CodeStep;
    files: number;
    pass: number;
    fail: number;
    /** Tests that looked at nothing: skipped by their own word, or for want of a server. */
    skipped: number;
    seconds: number;
    failures: Failure[];
}

/**
 * The steps on record with those just run put to them. What was run is what was missing, so counts add up; a process
 * that died is no longer told of once its files ran.
 */
export function addSteps(old: readonly StepResult[], run: readonly StepResult[]): StepResult[] {
    const names = [...CODE_STEPS, ...TEST_STEPS].filter(n => [...old, ...run].some(s => s.name === n));
    return names.map(name => {
        const now = run.find(s => s.name === name);
        const before = old.find(s => s.name === name);
        if (!now || !before) return (now ?? before)!;
        const kept = before.failures.filter(f => f.file);
        return {
            name,
            files: before.files + now.files,
            pass: before.pass + now.pass,
            fail: kept.length + now.fail,
            skipped: before.skipped + now.skipped,
            seconds: before.seconds + now.seconds,
            failures: [...kept, ...now.failures],
        };
    });
}

/** What is known of one state of the files, kept in <checks>/<key>.json. */
export interface CheckRecord {
    key: string;
    /** Every commit that was found to hold this state. */
    commits: string[];
    at: string;
    /** What a whole check compared with; absent while only single files were run. */
    base?: string;
    /**
     * That base was sound itself, back to a run of every test. Without it a failure `next` already had
     * can be missing here, so it does for a branch and not for `next`.
     */
    grounded?: boolean;
    /**
     * Made with --full-routes --again: no kept pass was used, back to a run of every test. Only this is enough for a new
     * `main` and for the real run.
     */
    full?: boolean;
    /** The answer on each test file. */
    tests: Record<string, Verdict>;
    /** Per file that failed. */
    failures: Failure[];
    code: Partial<Record<CodeStep, { ok: boolean; errors: string }>>;
    steps: StepResult[];
    notes: string[];
    /** Running time of everything recorded, the queue left out. */
    seconds: number;
}

export const emptyRecord = (key: string): CheckRecord => ({
    key,
    commits: [],
    at: '',
    tests: {},
    failures: [],
    code: {},
    steps: [],
    notes: [],
    seconds: 0,
});

/** What `plan` asks and `record` does not answer yet. */
export function missing(plan: Plan, record: CheckRecord | undefined): Plan {
    if (!record) return plan;
    const tests = Object.fromEntries(
        TEST_STEPS.map(s => [s, plan.tests[s].filter(t => isOpen(record.tests[t]))]),
    ) as Plan['tests'];
    return { tests, code: plan.code.filter(c => !record.code[c]), notes: plan.notes };
}

export const isEmpty = (plan: Plan): boolean => !testsOf(plan).length && !plan.code.length;

const withVerdict = (record: CheckRecord, v: Verdict): string[] =>
    Object.keys(record.tests).filter(t => record.tests[t] === v);

/** The files left open because no server answered. */
export const openFiles = (record: CheckRecord): string[] => withVerdict(record, 'skip');

/** What one call of check.ts ran. */
export interface Ran {
    tests: Record<string, Verdict>;
    failures: Failure[];
    code: CheckRecord['code'];
    steps: StepResult[];
    seconds: number;
}

/**
 * `now` as it is on disk with what was run put to it. Another check of the same state may have written meanwhile, so a
 * failure on record stays: only `again`, and then only when nobody wrote since `before` was read, takes its place.
 */
export function merged(before: CheckRecord | undefined, now: CheckRecord, ran: Ran, again: boolean): CheckRecord {
    const replaces = again && before?.at === now.at;
    const tests = { ...now.tests };
    for (const [file, verdict] of Object.entries(ran.tests)) {
        const held = tests[file];
        const settled = held === undefined || replaces || (isOpen(held) && !isOpen(verdict));
        // an answer beats none, whichever came first
        if (settled) tests[file] = verdict;
        else if (!isOpen(held) && isOpen(verdict)) continue;
        else tests[file] = WORST[Math.max(WORST.indexOf(held), WORST.indexOf(verdict))]!;
    }
    const code = { ...now.code };
    for (const step of CODE_STEPS) {
        const mine = ran.code[step];
        if (mine && (replaces || code[step]?.ok !== false)) code[step] = mine;
    }
    const told = new Set<string>();
    const failures = [...ran.failures, ...now.failures].filter(f => {
        const id = `${f.file} > ${f.name}`;
        const keep = tests[f.file] === 'fail' && (replaces ? ran.failures.includes(f) || !ran.tests[f.file] : true);
        return keep && !told.has(id) && told.add(id);
    });
    const steps = replaces ? ran.steps : addSteps(now.steps, ran.steps);
    return { ...now, tests, code, failures, steps, seconds: now.seconds + ran.seconds };
}

/** A whole check was made, nothing in it failed and nothing was left open. */
export const isGreen = (record: CheckRecord): boolean =>
    record.base !== undefined && !hasFailed(record) && !openFiles(record).length;

export const hasFailed = (record: CheckRecord): boolean =>
    record.failures.length > 0 ||
    Object.values(record.tests).some(v => v === 'fail' || v === 'died') ||
    CODE_STEPS.some(s => record.code[s]?.ok === false);

/** The rules that failed. */
export const rulesRed = (record: Pick<CheckRecord, 'tests'>): string[] => RULES.filter(t => record.tests[t] === 'fail');

/** Types, lint or a rule were red, so the other tests were left out: the answer is red, and nothing may take it for a whole check. */
export const stoppedEarly = (record: CheckRecord): boolean =>
    record.base === undefined && (CODE_STEPS.some(s => record.code[s]?.ok === false) || rulesRed(record).length > 0);

/** The step lines and the failures, as the terminal and `--show` have them. */
export function stepLine(s: StepResult): string {
    const what = s.files
        ? `${s.files} files, ${s.pass} pass, ${s.fail} fail${s.skipped ? `, skipped: ${s.skipped}` : ''}`
        : s.fail
          ? 'FAILED'
          : 'ok';
    return `${s.fail || s.failures.length ? 'FAIL' : 'ok  '} ${s.name.padEnd(7)} ${what}, ${Math.round(s.seconds)} s`;
}

export const failureLines = (failures: readonly Failure[]): string[] =>
    failures.flatMap(f => [`     ${f.file ? `${f.file} > ` : ''}${f.name}`, `       ${f.error}`]);

/** The answer in a few words; `passed` alone only when everything asked was looked at. */
export function verdictOf(record: CheckRecord): string {
    if (hasFailed(record)) {
        const died = withVerdict(record, 'died');
        const parts = [
            ...(record.failures.length ? [`${record.failures.length} failed`] : []),
            ...(died.length ? [`the process of ${died.length} test files was killed (${died.join(', ')})`] : []),
            ...CODE_STEPS.filter(s => record.code[s]?.ok === false),
        ];
        return `FAILED: ${parts.join('; ') || 'a test'}`;
    }
    const open = openFiles(record);
    if (open.length) return `NOT WHOLE: no server answered for ${open.length} test files (${open.join(', ')})`;
    if (record.base === undefined) return 'passed what was run, which was no whole check';
    const skipped = record.steps.reduce((n, s) => n + s.skipped, 0);
    return skipped ? `passed, skipped: ${skipped}` : 'passed';
}

/** What a passed check is not enough for, or nothing. */
export const notForMain = (record: CheckRecord): string =>
    isGreen(record) && !record.full
        ? '\nenough for next; a new main and the real run need it with --full-routes --again'
        : '';

export function recordText(record: CheckRecord): string {
    return [
        `${verdictOf(record)} (${record.commits.map(c => c.slice(0, 9)).join(', ') || 'uncommitted files'}, ${record.at}, ${Math.round(record.seconds)} s${record.base ? `, against ${record.base.slice(0, 9)}` : ''})`,
        ...record.steps.flatMap(s => [stepLine(s), ...failureLines(s.failures)]),
        ...record.notes.map(n => `note: ${n}`),
    ]
        .join('\n')
        .concat(notForMain(record));
}

/** The commit to compare with: the nearest ancestor a whole check was made of, or `fallback`. */
export function chooseBase(
    ancestors: readonly string[],
    records: readonly CheckRecord[],
    fallback: string,
): { base: string; carried: string[]; carriedCode: CodeStep[]; checked: boolean; grounded: boolean } {
    const whole = records.filter(r => r.base !== undefined);
    for (const base of ancestors) {
        const record = whole.find(r => r.commits.includes(base));
        if (record)
            return {
                base,
                checked: true,
                grounded: record.grounded === true,
                carried: Object.keys(record.tests).filter(t => record.tests[t] !== 'pass'),
                carriedCode: CODE_STEPS.filter(s => record.code[s]?.ok === false),
            };
    }
    return { base: fallback, carried: [], carriedCode: [], checked: false, grounded: false };
}
