// One check of one state of the code, in one place of the test queue (tools/onetest.sh), and never twice.
//
//   bun conductor/tools/check.ts <commit>            a commit, from any folder: here when this worktree is on it, with
//                                                    nothing uncommitted, else in a checkout of its own (lib/checkout.ts)
//   bun conductor/tools/check.ts .                   the files as they are, uncommitted ones too
//       [--full-routes]     the route tests whole, also where the change does not reach them
//       [--files [f ...]]   only the test files named, or those that import a file named (default: what is uncommitted
//                           or, with nothing uncommitted, what the last commit touched); no whole check
//       [--base <ref>]      compare with this ancestor; nearer than the one found here, it makes no whole check
//       [--again]           run it although the answer is on record
//       [--apart]           in a checkout of its own also when this worktree is on it, whatever is uncommitted here
//       [--first]           to the front of the queue: only for a check that holds up a landing
//   bun conductor/tools/check.ts --show <commit|.>   what is on record for it; runs nothing
//
// First the type check, format and lint, before the place in the queue where the machine has room: a red one ends the
// check, and no test is run. Then the tests the change reaches (lib/test-graph.ts), and once any source changed the plan,
// engine and task tests whole. The change is what differs from the nearest ancestor that had a whole check, or else from
// where the branch left `next`; on `next` with no checked ancestor every test runs. Tests that failed on that commit run
// again. Every test step runs whatever failed before it. The answer is kept in .durable-state/checks/<state>.json of
// the main checkout, the full output beside it (.log); a state is named by the files that matter, so a commit that
// changes only learnings/ or docs/ has its answer already.
//
// A file passes only when bun counted tests in it and none failed. Tests that skip themselves are counted (`skipped: n`);
// those that need a game server and find none leave the check NOT WHOLE until it is run with one (LITE_TEST_ORIGIN).
//
// Exit code: 0 passed, 1 failed or not whole, 2 not run (a wrong call, or files that are not the commit's).
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
    batches,
    type CheckRecord,
    chooseBase,
    CODE_STEPS,
    type CodeStep,
    emptyRecord,
    failureLines,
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
    stepLine,
    type StepResult,
    stoppedEarly,
    TEST_STEPS,
    testsOf,
    verdictOf,
    wantsServer,
    type TestStep,
} from './lib/check';
import {
    checksDir,
    commitOf,
    type Git,
    gitIn,
    locked,
    mainCheckout,
    readRecord,
    readRecords,
    stamp,
    type State,
    stateOf,
    treeOfFiles,
    writeRecord,
} from './lib/check-store';
import { noteCheck } from './lib/next-note';
import { type Checkout, takeCheckout } from './lib/checkout';
import { TestGraph } from './lib/test-graph';

/** A test process that says nothing for longer hangs, and the whole queue with it. */
const PROCESS_LIMIT_MS = 10 * 60_000;

/** Where the web client's tests take game files from: the shared local server, never the public one. */
const ORIGIN = process.env.LITE_TEST_ORIGIN ?? 'http://localhost:8888';

/** Whether ORIGIN answers with the checksums those tests start from. */
const serverAnswers = (): boolean =>
    Bun.spawnSync(['curl', '-fsS', '-m', '5', '-o', '/dev/null', `${ORIGIN}/crc`]).exitCode === 0;

class Refusal extends Error {}

/** It has packages of its own, which a new worktree lacks. */
const WEB = 'server/webclient';

/** The worktree the check runs in. */
let root = gitIn(process.cwd())('rev-parse', '--show-toplevel');
let git: Git = gitIn(root);
const lines = (text: string): string[] => text.split('\n').filter(Boolean);
const say = (text: string): void => console.log(text);

interface Subject {
    /** The commit, or undefined when the files differ from HEAD's. */
    commit: string | undefined;
    state: State;
    tree: string;
}

function filesNow(): { state: State; tree: string } {
    const scratch = join(tmpdir(), `rs-check-index-${process.pid}`);
    try {
        const tree = treeOfFiles(root, scratch);
        return { tree, state: stateOf(git, tree) };
    } finally {
        rmSync(scratch, { force: true });
    }
}

function subjectOf(ref: string): Subject {
    if (ref === '.') {
        const now = filesNow();
        const clean = now.tree === git('rev-parse', 'HEAD^{tree}');
        return { ...now, commit: clean ? git('rev-parse', 'HEAD') : undefined };
    }
    const commit = commitOf(git, ref);
    if (!commit) throw new Refusal(`${ref} is no commit here`);
    return { commit, tree: git('rev-parse', `${commit}^{tree}`), state: stateOf(git, commit) };
}

/** Goes on in a checkout of `commit`'s own. */
function goApart(commit: string): Checkout {
    let checkout: Checkout;
    try {
        checkout = takeCheckout(git, commit);
    } catch (e) {
        throw new Refusal(`no checkout for ${commit.slice(0, 9)}: ${e instanceof Error ? e.message : String(e)}`);
    }
    root = checkout.path;
    git = gitIn(root);
    say(`in a checkout of its own: ${root}`);
    return checkout;
}

/** The test run is on the files on disk: they must be the ones asked about. */
function requireFiles(subject: Subject, ref: string): void {
    const now = filesNow();
    if (now.state.key === subject.state.key) return;
    const head = git('rev-parse', '--short', 'HEAD');
    throw new Refusal(
        git('status', '--porcelain')
            ? `the files here are not ${ref}'s: there are uncommitted changes. Commit them, or check them with '.'`
            : `this worktree is on ${head}, not on ${ref}: check it out first`,
    );
}

interface Base {
    base: string;
    /** The tests that failed there, and types or lint if they did. */
    carried: string[];
    carriedCode: CodeStep[];
    /** It had a whole check itself. */
    checked: boolean;
    /** Nothing is known of what `next` held before: only every test will do. */
    whole: boolean;
    /** What it held is known, back to a run of every test. */
    grounded: boolean;
    /** A check against it says all there is to say; not so for a --base nearer than the one found here. */
    counts: boolean;
}

const isAncestor = (older: string, newer: string): boolean => git('merge-base', older, newer) === older;

/** The commit to compare with. */
function baseOf(subject: Subject, given: string | undefined, records: readonly CheckRecord[]): Base {
    const found = findBase(subject, records);
    if (!given) return found;
    const base = commitOf(git, given);
    if (!base || !isAncestor(base, subject.commit ?? 'HEAD')) throw new Refusal(`--base ${given} is no ancestor`);
    return { ...chooseBase([base], records, base), whole: false, counts: !found.whole && isAncestor(base, found.base) };
}

function findBase(subject: Subject, records: readonly CheckRecord[]): Base {
    const from = subject.commit ?? git('rev-parse', 'HEAD');
    const trunk = ['next', 'main'].find(b => commitOf(git, b));
    const fork = trunk ? git('merge-base', trunk, from) : undefined;
    const ancestors = lines(git('rev-list', '--first-parent', '-n', '100', from)).slice(subject.commit ? 1 : 0);
    const onTrunk = !fork || fork === from;
    const upTo = onTrunk || !ancestors.includes(fork) ? ancestors : ancestors.slice(0, ancestors.indexOf(fork) + 1);
    const base = chooseBase(
        upTo,
        onTrunk ? records.filter(r => r.grounded) : records,
        onTrunk ? (ancestors[0] ?? from) : fork,
    );
    const stopped = fork && !onTrunk && !base.checked && records.find(r => r.commits.includes(fork) && stoppedEarly(r));
    if (stopped) {
        // `next` is red there and its tests were not run: all it took in since its last whole check is looked at too
        const before = lines(git('rev-list', '--first-parent', '-n', '100', fork)).slice(1);
        const sound = chooseBase(
            before,
            records.filter(r => r.grounded),
            fork,
        );
        const red = CODE_STEPS.filter(s => sound.carriedCode.includes(s) || stopped.code[s]?.ok === false);
        return { ...sound, carriedCode: red, whole: !sound.checked, counts: true };
    }
    return { ...base, whole: onTrunk && !base.checked, counts: true };
}

/** Whether `next` itself stood at `commit`. */
const wasNext = (commit: string): boolean =>
    commitOf(git, 'next') !== undefined &&
    lines(git('rev-list', '--first-parent', '-n', '100', 'next')).includes(commit);

const changedSince = (base: string, tree: string): string[] =>
    lines(git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', base, tree));

interface Outcome {
    output: string;
    code: number;
    killed: string | undefined;
    seconds: number;
}

/** Short of memory, the machine kills this and all it starts before a bot (as lib/oom-scores.ts has it). */
function goFirst(): void {
    const file = '/proc/self/oom_score_adj';
    try {
        if (Number(readFileSync(file, 'utf8')) < 800) writeFileSync(file, '800');
    } catch {
        // no such file here
    }
}

function run(command: string[], cwd: string, limit?: number): Outcome {
    const from = performance.now();
    const child = Bun.spawnSync(command, {
        cwd: join(root, cwd),
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: limit,
        killSignal: 'SIGKILL',
        env: {
            ...process.env,
            // Only failures are printed, whoever runs this.
            CLAUDECODE: '1',
            FORCE_COLOR: '0',
            LITE_TEST_ORIGIN: ORIGIN,
        },
    });
    return {
        output: child.stdout.toString() + child.stderr.toString(),
        code: child.exitCode,
        killed: child.signalCode,
        seconds: (performance.now() - from) / 1000,
    };
}

/** Milliseconds a test without a limit of its own may take: with bun's 5000 sound tests failed on a loaded machine. */
const TEST_LIMIT = ['--timeout', '30000'];

function runTests(name: TestStep, tests: readonly string[], ran: Ran, log: string): StepResult {
    const step: StepResult = { name, files: 0, pass: 0, fail: 0, skipped: 0, seconds: 0, failures: [] };
    const having = (word: (source: string) => boolean) =>
        new Set(tests.filter(t => word(readFileSync(join(root, t), 'utf8'))));
    const hiding = having(hidesTests);
    const server = having(wantsServer);
    const serverless = server.size && !serverAnswers() ? server : new Set<string>();
    const report = join(tmpdir(), `rs-check-junit-${process.pid}.xml`);
    for (const { cwd, files } of batches(tests)) {
        const paths = files.map(f => `./${relative(cwd, f)}`);
        rmSync(report, { force: true });
        const reporter = ['--reporter=junit', `--reporter-outfile=${report}`];
        const done = run([process.execPath, 'test', ...TEST_LIMIT, ...reporter, ...paths], cwd, PROCESS_LIMIT_MS);
        appendFileSync(log, `\n$ (${cwd || '.'}) bun test ${paths.join(' ')}\n${done.output}`);
        const said = readTestRun(done.output, cwd);
        step.pass += said.pass;
        step.fail += said.fail;
        step.seconds += done.seconds;
        // The next check runs these files again.
        if (!said.finished || done.killed) {
            step.fail += Math.max(1, said.failures.length - said.fail);
            for (const file of files) ran.tests[file] = said.failures.some(f => f.file === file) ? 'fail' : 'died';
            step.failures.push(...said.failures, {
                file: '',
                name: `bun test ${paths.join(' ')}`,
                error: done.killed
                    ? `killed by ${done.killed} after ${Math.round(done.seconds)} s (low memory, or a test that hangs)`
                    : `ended with code ${done.code} and no result: see the log`,
            });
            continue;
        }
        const suites = readSuites(existsSync(report) ? readFileSync(report, 'utf8') : '', cwd);
        const { verdicts, failures, skipped } = judge({ files, code: done.code, said, suites, hiding, serverless });
        step.files += files.length;
        step.fail += failures.length - said.failures.length;
        step.skipped += skipped;
        step.failures.push(...failures);
        Object.assign(ran.tests, verdicts);
    }
    rmSync(report, { force: true });
    if (serverless.size) say(`     no server at ${ORIGIN}: ${[...serverless].join(', ')} looked at nothing`);
    return step;
}

const CODE_COMMANDS: Record<CodeStep, string[][]> = {
    types: [[process.execPath, 'conductor/tools/typecheck.ts']],
    lint: [
        [process.execPath, 'run', 'fmt:check'],
        [process.execPath, 'run', 'lint'],
    ],
};

/** What the type check, 1.5 GB for ten seconds, must find available to run beside the queue. */
const EARLY_MB = 4000;
const NO_SLOT = 75;
/** Runs a command only in a build slot that is free now; without one, or without the slots, it ends with NO_SLOT. */
const IN_FREE_SLOT = [
    'kx-build-slot',
    '--label',
    'check-types',
    '--timeout',
    '0',
    '--',
    'sh',
    '-c',
    `[ -n "$KX_BUILD_SLOT_HELD" ] || exit ${NO_SLOT}; exec nice "$@"`,
    'sh',
];

/** Undefined when it is left for the queue: `early`, and no room for it now. */
function runCode(name: CodeStep, ran: Ran, log: string, early: boolean): StepResult | undefined {
    const step: StepResult = { name, files: 0, pass: 0, fail: 0, skipped: 0, seconds: 0, failures: [] };
    const slot = early && name === 'types';
    if (slot && (!Bun.which('kx-build-slot') || freemem() / 1e6 < EARLY_MB)) return undefined;
    for (const command of CODE_COMMANDS[name]) {
        const done = run(slot ? [...IN_FREE_SLOT, ...command] : command, '');
        if (slot && done.code === NO_SLOT) return undefined;
        appendFileSync(log, `\n$ ${command.slice(1).join(' ')}\n${done.output}`);
        step.seconds += done.seconds;
        if (done.code === 0 && !done.killed) continue;
        step.fail++;
        const errors = lines(done.output).filter(l => /error|warning|^\S+\.ts\b/i.test(l) && !l.startsWith('$'));
        step.failures.push({
            file: '',
            name: command.slice(1).join(' '),
            error: (errors.length ? errors : lines(done.output)).slice(0, 8).join('\n       ').slice(0, 1500),
        });
    }
    ran.code[name] = { ok: step.fail === 0, errors: step.failures.map(f => f.error).join('\n') };
    return step;
}

/** Runs what `todo` holds: no test once types or lint are red. `early`: only those two, as far as there is room. */
function runPlan(todo: Plan, log: string, early = false): Ran {
    const ran: Ran = { tests: {}, failures: [], code: {}, steps: [], seconds: 0 };
    const add = (step: StepResult): void => {
        ran.steps.push(step);
        ran.seconds += step.seconds;
        ran.failures.push(...step.failures.filter(f => f.file));
        say([stepLine(step), ...failureLines(step.failures)].join('\n'));
    };
    for (const name of todo.code) {
        const step = runCode(name, ran, log, early);
        if (step) add(step);
    }
    if (early || CODE_STEPS.some(s => ran.code[s]?.ok === false)) return ran;
    for (const name of TEST_STEPS) if (todo.tests[name].length) add(runTests(name, todo.tests[name], ran, log));
    return ran;
}

/** The deleted files are in it, with nothing in them. */
const graphOf = (files: ReadonlySet<string>, changed: readonly string[]): TestGraph =>
    new TestGraph({
        files: new Set([...files, ...changed]),
        read: f => (files.has(f) ? readFileSync(join(root, f), 'utf8') : ''),
    });

const addCommit = (record: CheckRecord, commit: string | undefined): CheckRecord =>
    commit && !record.commits.includes(commit) ? { ...record, commits: [...record.commits, commit] } : record;

/** Changes the record as it is on disk now, and writes it. */
function keep(dir: string, key: string, change: (record: CheckRecord) => CheckRecord) {
    return locked(dir, () => {
        const record = change(readRecord(dir, key) ?? emptyRecord(key));
        return { record, at: writeRecord(dir, record) };
    });
}

/** The same command again, from inside the queue and from `cwd`. */
function throughQueue(what: string, first: boolean, args: readonly string[], cwd: string): never {
    const label = `check-${what}`;
    say('waiting for a place in the test queue');
    const child = Bun.spawnSync(
        [join(import.meta.dir, 'onetest.sh'), label, process.execPath, import.meta.path, ...args],
        {
            cwd,
            stdout: 'inherit',
            stderr: 'inherit',
            env: { ...process.env, ...(first ? { ONETEST_FIRST: '1' } : {}) },
        },
    );
    process.exit(child.exitCode ?? 1);
}

function main(): number {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            show: { type: 'boolean' },
            files: { type: 'boolean' },
            'full-routes': { type: 'boolean' },
            base: { type: 'string' },
            again: { type: 'boolean' },
            apart: { type: 'boolean' },
            first: { type: 'boolean' },
        },
    });
    const [ref, ...named] = positionals;
    if (!ref || (named.length && !values.files))
        throw new Refusal('usage: check.ts <commit|.> [--files [f ...]] [--full-routes] [--base <ref>] [--show]');
    const subject = subjectOf(ref);
    const dir = checksDir(git);
    const { key, files } = subject.state;
    const old = readRecord(dir, key);

    if (values.show) {
        if (!old) {
            say(`${ref}: no check on record (state ${key})`);
            return 2;
        }
        say(recordText(old));
        return isGreen(old) ? 0 : 1;
    }

    let plan: Plan;
    let base: string | undefined;
    let grounded = false;
    let notes: string[] = [];
    let checkout: Checkout | undefined;
    if (values.files) {
        requireFiles(subject, ref);
        const touched = named.length
            ? named.map(f => relative(root, resolve(f)))
            : changedSince(subject.commit ? `${subject.commit}^` : 'HEAD', subject.tree);
        plan = planFiles(files, touched, graphOf(files, []));
        say(`only the tests of ${touched.length} files: ${testsOf(plan).length} test files, no whole check`);
    } else {
        const enough = old?.grounded || !wasNext(subject.commit ?? git('rev-parse', 'HEAD'));
        const known = old?.base !== undefined && enough && !values.base && !values['full-routes'];
        if ((known || (old && stoppedEarly(old))) && !values.again) {
            if (subject.commit && !old.commits.includes(subject.commit))
                keep(dir, key, record => addCommit(record, subject.commit));
            say(`on record, nothing run: ${recordText(old)}`);
            return isGreen(old) ? 0 : 1;
        }
        const elsewhere = git('rev-parse', 'HEAD') !== subject.commit && filesNow().state.key !== subject.state.key;
        if (subject.commit && ref !== '.' && (values.apart || elsewhere)) checkout = goApart(subject.commit);
        requireFiles(subject, ref);
        const from = baseOf(subject, values.base, readRecords(dir));
        if (from.counts) base = from.base;
        grounded = from.whole || from.grounded;
        const changed = changedSince(from.base, subject.tree);
        plan = planCheck({
            files,
            changed,
            graph: graphOf(files, changed),
            carried: from.carried,
            carriedCode: from.carriedCode,
            whole: from.whole,
            fullRoutes: values['full-routes'],
        });
        notes = plan.notes;
        say(
            `check of ${subject.commit?.slice(0, 9) ?? 'the files here'} against ${from.base.slice(0, 9)}${from.checked ? '' : ' (which had no whole check itself)'}${from.counts ? '' : ', which is no whole check'}: ` +
                `${changed.length} files changed, ${testsOf(plan).length} of ${[...files].filter(isTest).length} test files`,
        );
        for (const note of notes) say(`note: ${note}`);
    }

    const todo = values.again ? plan : missing(plan, old);
    if (testsOf(todo).some(t => t.startsWith(`${WEB}/`)) && !existsSync(join(root, WEB, 'node_modules')))
        throw new Refusal(
            `tests of ${WEB} are due and its packages are not installed: (cd ${join(root, WEB)} && bun install)`,
        );
    const log = join(dir, `${key}.log`);
    const runNow = (early: boolean): Ran | undefined => {
        mkdirSync(dir, { recursive: true });
        appendFileSync(log, `\n=== ${new Date().toISOString()} ${ref} in ${root}\n`);
        const ran = runPlan(todo, log, early);
        if (filesNow().state.key === key) return ran;
        say('the files changed while this ran: the result is not kept');
        return undefined;
    };
    const keepRun = (ran: Ran) =>
        keep(dir, key, now => {
            const sum = { ...addCommit(merged(old, now, ran, values.again === true), subject.commit), at: stamp() };
            // What was not run, died or found no server is open: no whole check until it is run to its end.
            if (!isEmpty(missing(plan, sum))) {
                delete sum.base;
                delete sum.grounded;
            } else if (base) Object.assign(sum, { base, notes, grounded: grounded || now?.grounded === true });
            return sum;
        });
    const finish = (ran: Ran): number => {
        const { record, at } = keepRun(ran);
        noteCheck(git, subject.commit);
        if (stoppedEarly(record)) say('no test is run while types or lint are red');
        say(
            `${verdictOf(record)}, ${Math.round(record.seconds)} s of running. Record ${at}${isEmpty(todo) ? '' : `, full output ${log}`}`,
        );
        return hasFailed(record) || !isEmpty(missing(plan, record)) ? 1 : 0;
    };

    const heavy = todo.code.length > 0 || testsOf(todo).length > 2;
    if (heavy && !process.env.RS_ONETEST_HELD) {
        // `--again` replaces a record in one go, so that one runs whole in the queue.
        if (todo.code.length && !values.again) {
            const ran = runNow(true);
            if (!ran) return 2;
            if (CODE_STEPS.some(s => ran.code[s]?.ok === false)) return finish(ran);
            if (ran.steps.length) keepRun(ran);
        }
        // `HEAD` may mean another commit by the time it runs, and the folder it was called in may be gone.
        const args = process.argv.slice(2).map(a => (a === ref && ref !== '.' ? subject.commit! : a));
        const home = checkout && mainCheckout(git);
        checkout?.release();
        throughQueue(
            subject.commit?.slice(0, 9) ?? 'files',
            values.first === true,
            checkout && !values.apart ? [...args, '--apart'] : args,
            home ?? process.cwd(),
        );
    }
    if (isEmpty(todo)) return finish({ tests: {}, failures: [], code: {}, steps: [], seconds: 0 });
    const ran = runNow(false);
    return ran ? finish(ran) : 2;
}

goFirst();
try {
    process.exitCode = main();
} catch (e) {
    if (!(e instanceof Refusal)) throw e;
    console.error(`check: ${e.message}`);
    process.exitCode = 2;
}
