// One check of one state of the code, in the machine's test queue (tools/onetest.sh), and never twice.
//
//   bun conductor/tools/check.ts <commit>            a commit, from any folder: here when this worktree is on it, with
//                                                    nothing uncommitted, else in a checkout of its own (lib/checkout.ts)
//   bun conductor/tools/check.ts .                   the files as they are, uncommitted ones too
//       [--full-routes]     the route tests whole, also where the change does not reach them
//       [--files [f ...]]   only the test files named, or those that import a file named (default: what is uncommitted
//                           or, with nothing uncommitted, all this branch changed); no whole check
//       [--list]            only says which test files that is and how long they take; runs nothing and waits for nothing
//       [--base <ref>]      compare with this ancestor; nearer than the one found here, it makes no whole check
//       [--again]           run it although the answer is on record, and every test of it, passed before or not.
//                           --full-routes --again is what a new `main` and the real run need: compared with the last
//                           commit that had such a run, or every test
//       [--go-on]           run the other tests although a rule is red
//       [--apart]           in a checkout of its own also when this worktree is on it, whatever is uncommitted here
//       [--first]           to the front of the queue: only for a check that holds up a landing
//   bun conductor/tools/check.ts --show <commit|.>   what is on record for it; runs nothing
//
// First the type check, in full, with format and lint: a red one ends the check, and no test is run. Then the rules
// (lib/check.ts RULES), the seconds of tests most checks were red on: a red one ends the check too, unless --again or
// --go-on asks for everything; `. --files` with no file named always runs them. Then the tests the change reaches (lib/test-graph.ts), and once any source changed the plan,
// engine and task tests whole. The change is what differs from the nearest ancestor that had a whole check, or else from
// where the branch left `next`; on `next` with no checked ancestor every test runs. Tests that failed on that commit run
// again. The tests run in shards of some 25 s, a process
// for each file, and each shard has a place of its own in the queue. Past the rules every test runs whatever failed before it. The answer is kept in .durable-state/checks/<state>.json of
// the main checkout, the full output beside it (.log); a state is named by the files that matter, so a commit that
// changes only learnings/ or docs/ has its answer already.
//
// A file passes only when bun counted tests in it and none failed. Tests that skip themselves are counted (`skipped: n`);
// those that need a game server and find none leave the check NOT WHOLE until it is run with one (LITE_TEST_ORIGIN).
//
// A job the queue refuses to start (onetest.sh, a full disk) ends the check: one line says why, and nothing is kept on
// record, red or passed. Tests that had run keep their kept passes (lib/kept.ts).
//
// Exit code: 0 passed, 1 failed or not whole, 2 not run (a wrong call, no test to run with
// --files, files that are not the commit's, or a job that was refused).
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
    type CheckRecord,
    chooseBase,
    CODE_STEPS,
    type CodeStep,
    cwdOf,
    emptyRecord,
    type Failure,
    failureLines,
    hasFailed,
    hidesTests,
    isEmpty,
    isGreen,
    isTest,
    judge,
    merged,
    missing,
    notForMain,
    type Plan,
    planCheck,
    planFiles,
    type Ran,
    readSuites,
    readTestRun,
    recordText,
    RULES,
    rulesRed,
    stepLine,
    type StepResult,
    stoppedEarly,
    TEST_STEPS,
    testsOf,
    verdictOf,
    wantsServer,
} from './lib/check';
import {
    checksDir,
    commitOf,
    type Git,
    gitIn,
    locked,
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
import { Files, keepPass, keptDir, passedAt, prune, reportWrong, sampleOf, wrongPass } from './lib/kept';
import { figuresDir, figuresOf, readFigures, shardsOf } from './lib/test-shards';
import { Refusal, runShards, throwIfRefused } from './lib/test-runner';
import type { FileRun } from './lib/test-shard';

/** Where the web client's tests take game files from: the shared local server, never the public one. */
const ORIGIN = process.env.LITE_TEST_ORIGIN ?? 'http://localhost:8888';

/** Whether ORIGIN answers with the checksums those tests start from. */
const serverAnswers = (): boolean =>
    Bun.spawnSync(['curl', '-fsS', '-m', '5', '-o', '/dev/null', `${ORIGIN}/crc`]).exitCode === 0;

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

/** The commit a full run compares with: the nearest that had one itself, else every test runs. */
function fullBase(subject: Subject, records: readonly CheckRecord[]): Base {
    const from = subject.commit ?? git('rev-parse', 'HEAD');
    const ancestors = lines(git('rev-list', '--first-parent', '-n', '100', from)).slice(subject.commit ? 1 : 0);
    const full = records.filter(r => r.full);
    const base = chooseBase(ancestors, full, ancestors[0] ?? from);
    return { ...base, whole: !base.checked, counts: true };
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
        const carried = [...new Set([...sound.carried, ...rulesRed(stopped)])];
        return { ...sound, carried, carriedCode: red, whole: !sound.checked, counts: true };
    }
    return { ...base, whole: onTrunk && !base.checked, counts: true };
}

/** Whether `next` itself stood at `commit`. */
const wasNext = (commit: string): boolean =>
    commitOf(git, 'next') !== undefined &&
    lines(git('rev-list', '--first-parent', '-n', '100', 'next')).includes(commit);

const changedSince = (base: string, tree: string): string[] =>
    lines(git('-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', base, tree));

/** Short of memory, the machine kills this and all it starts before a bot (as lib/oom-scores.ts has it). */
function goFirst(): void {
    const file = '/proc/self/oom_score_adj';
    try {
        if (Number(readFileSync(file, 'utf8')) < 800) writeFileSync(file, '800');
    } catch {
        // no such file here
    }
}

/** What a check runs with, whoever calls it: only failures are printed. */
const ENV = { CLAUDECODE: '1', FORCE_COLOR: '0', LITE_TEST_ORIGIN: ORIGIN };

/** Whether this process has its place in the queue, or a build slot, already. */
const held = (): boolean => Boolean(process.env.RS_ONETEST_HELD || process.env.KX_BUILD_SLOT_HELD);

const emptyStep = (name: StepResult['name']): StepResult => ({
    name,
    files: 0,
    pass: 0,
    fail: 0,
    skipped: 0,
    seconds: 0,
    failures: [],
});

interface How {
    first: boolean;
    again: boolean;
    /** A red rule does not end it. */
    goOn: boolean;
}

/** Runs the tests of the plan in shards, the rules first, and puts what they said to `ran`. */
async function runTests(todo: Plan, ran: Ran, log: string, { first, again, goOn }: How, key: string): Promise<void> {
    const files = new Files(root, keptDir(git));
    const figures = readFigures(figuresDir(git));
    const wrong = wrongPass(files.dir);
    if (wrong)
        say(
            `KEPT PASSES ARE NOT USED, one was wrong. The conductor reads why, then removes ${files.dir}/WRONG:\n${wrong}`,
        );
    const passed = new Set(again || wrong ? [] : testsOf(todo).filter(t => passedAt(files, t)));
    const sample = sampleOf([...passed], t => figuresOf(figures, t).seconds, Math.random);
    for (const t of sample) passed.delete(t);
    const tests = testsOf(todo).filter(t => !passed.has(t));
    const having = (word: (source: string) => boolean) =>
        new Set(tests.filter(t => word(readFileSync(join(root, t), 'utf8'))));
    const hiding = having(hidesTests);
    const server = having(wantsServer);
    const serverless = server.size && !serverAnswers() ? server : new Set<string>();
    const steps = new Map(TEST_STEPS.map(name => [name, emptyStep(name)]));
    const stepOf = (file: string): StepResult => steps.get(TEST_STEPS.find(s => todo.tests[s].includes(file))!)!;
    if (passed.size)
        say(
            `     ${passed.size} passed before, and nothing they depend on has changed: ${tests.length} to run, ${sample.length} of them to see that this holds`,
        );
    const died = (file: string, output: Failure[], error: string): void => {
        const step = stepOf(file);
        ran.tests[file] = output.length ? 'fail' : 'died';
        step.fail += Math.max(1, output.length);
        step.failures.push(...output, { file: '', name: `bun test ${file}`, error });
    };
    const take = (run: FileRun): void => {
        const cwd = cwdOf(run.file);
        const step = stepOf(run.file);
        appendFileSync(log, `\n$ (${cwd || '.'}) bun test ./${relative(cwd, run.file)}\n${run.output}`);
        const said = readTestRun(run.output, cwd);
        step.seconds += run.seconds;
        // The next check runs the file again.
        if (!said.finished || run.killed) {
            const how = run.killed
                ? `killed by ${run.killed} after ${Math.round(run.seconds)} s (low memory, or a test that hangs)`
                : `ended with code ${run.code} and no result: see the log`;
            died(run.file, said.failures, how);
            return;
        }
        step.pass += said.pass;
        step.fail += said.fail;
        const suites = readSuites(run.junit, cwd);
        const judged = judge({ files: [run.file], code: run.code, said, suites, hiding, serverless });
        step.files++;
        step.fail += judged.failures.length - said.failures.length;
        step.skipped += judged.skipped;
        step.failures.push(...judged.failures);
        Object.assign(ran.tests, judged.verdicts);
    };
    const how = {
        root,
        figures: figuresDir(git),
        // the run that must prove everything has no watcher in the tests either
        kept: again ? undefined : files.dir,
        label: `check-${root.split('/').at(-1)}`,
        first,
        held: held(),
        env: { ...ENV, ...(again && { RS_FULL_RUN: '1' }) },
    };
    const onEach = {
        ...how,
        onShard: (runs: FileRun[], gone: string[]) => {
            runs.forEach(take);
            // a pass is kept for the files it ran on: not when somebody edits them meanwhile
            if (filesNow().state.key === key)
                for (const r of runs)
                    if (r.seen && ran.tests[r.file] === 'pass') keepPass(files, r.file, stamp(), r.seen);
            for (const file of gone) died(file, [], 'its process and the one that ran it were killed (low memory?)');
        },
    };
    const rules = tests.filter(t => RULES.includes(t));
    await runShards(shardsOf(rules, figures), onEach);
    const stop = !goOn && rules.some(t => ran.tests[t] !== 'pass' && ran.tests[t] !== 'skip');
    if (!stop)
        await runShards(
            shardsOf(
                tests.filter(t => !rules.includes(t)),
                figures,
            ),
            onEach,
        );
    // a kept pass of a test that fails now, and fails again: what kept.ts writes down has a hole
    const failed = sample.filter(t => ran.tests[t] === 'fail');
    await runShards(shardsOf(failed, figures), {
        ...how,
        onShard: runs => {
            for (const r of runs)
                if (r.code !== 0 && !r.killed) {
                    const text = `${stamp()} ${r.file} fails on state ${key}, where its kept pass still held`;
                    reportWrong(files.dir, text);
                    say(`A KEPT PASS WAS WRONG: ${text}. The ${passed.size} others count as not run`);
                    passed.clear();
                }
        },
    });
    for (const t of passed) {
        ran.tests[t] = 'pass';
        stepOf(t).files++;
    }
    if (serverless.size) say(`     no server at ${ORIGIN}: ${[...serverless].join(', ')} looked at nothing`);
    for (const step of steps.values()) if (step.files || step.fail) addStep(ran, step);
}

const CODE_COMMANDS: Record<CodeStep, string[][]> = {
    types: [[process.execPath, 'conductor/tools/typecheck.ts', '--whole']],
    lint: [
        [process.execPath, 'run', 'fmt:check'],
        [process.execPath, 'run', 'lint'],
    ],
};

async function runCode(name: CodeStep, ran: Ran, log: string, first: boolean): Promise<void> {
    const step = emptyStep(name);
    for (const command of CODE_COMMANDS[name]) {
        const queued = name === 'types' && !held();
        const from = performance.now();
        const refused = join(tmpdir(), `rs-check-refused-${process.pid}`);
        const child = Bun.spawn([...(queued ? [join(import.meta.dir, 'onetest.sh'), 'check-types'] : []), ...command], {
            cwd: root,
            stdout: 'pipe',
            stderr: 'pipe',
            env: {
                ...process.env,
                ...ENV,
                ONETEST_FOR: String(process.pid),
                ONETEST_REFUSED: refused,
                ...(first ? { ONETEST_FIRST: '1' } : {}),
            },
        });
        const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
        const code = await child.exited;
        if (queued) throwIfRefused(refused);
        const output = out + err;
        appendFileSync(log, `\n$ ${command.slice(1).join(' ')}\n${output}`);
        step.seconds += (performance.now() - from) / 1000;
        if (code === 0) continue;
        step.fail++;
        const errors = lines(output).filter(l => /error|warning|^\S+\.ts\b/i.test(l) && !l.startsWith('$'));
        step.failures.push({
            file: '',
            name: command.slice(1).join(' '),
            error: (errors.length ? errors : lines(output)).slice(0, 8).join('\n       ').slice(0, 1500),
        });
    }
    ran.code[name] = { ok: step.fail === 0, errors: step.failures.map(f => f.error).join('\n') };
    addStep(ran, step);
}

function addStep(ran: Ran, step: StepResult): void {
    ran.steps.push(step);
    ran.seconds += step.seconds;
    ran.failures.push(...step.failures.filter(f => f.file));
    say([stepLine(step), ...failureLines(step.failures)].join('\n'));
}

/** Runs what `todo` holds: no test once types or lint are red. */
async function runPlan(todo: Plan, log: string, how: How, key: string): Promise<Ran> {
    const ran: Ran = { tests: {}, failures: [], code: {}, steps: [], seconds: 0 };
    for (const name of [...todo.code].sort()) {
        await runCode(name, ran, log, how.first);
        if (ran.code[name]?.ok === false) return ran;
    }
    await runTests(todo, ran, log, how, key);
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

/** The test files of a plan, the slowest first, with what they took when they last ran. */
function listTests(tests: readonly string[]): void {
    const figures = readFigures(figuresDir(git));
    const of = (t: string) => figuresOf(figures, t);
    for (const t of tests.toSorted((a, b) => of(b).seconds - of(a).seconds))
        say(`${of(t).seconds} s, ${of(t).peakMb} MB  ${t}`);
    say(
        `${tests.length} test files, ${Math.round(tests.reduce((sum, t) => sum + of(t).seconds, 0))} s: nothing was run`,
    );
}

async function main(): Promise<number> {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            show: { type: 'boolean' },
            files: { type: 'boolean' },
            list: { type: 'boolean' },
            'full-routes': { type: 'boolean' },
            base: { type: 'string' },
            again: { type: 'boolean' },
            'go-on': { type: 'boolean' },
            apart: { type: 'boolean' },
            first: { type: 'boolean' },
        },
    });
    const [ref, ...named] = positionals;
    if (!ref || (named.length && !values.files))
        throw new Refusal(
            'usage: check.ts <commit|.> [--files [f ...]] [--list] [--full-routes] [--base <ref>] [--go-on] [--show]',
        );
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
    let full = false;
    let notes: string[] = [];
    let checkout: Checkout | undefined;
    if (values.files) {
        const wanted = named.map(f => relative(root, resolve(f)));
        if (subject.commit && ref !== '.' && values.apart) checkout = goApart(subject.commit);
        requireFiles(subject, ref);
        const touched = wanted.length
            ? wanted
            : // with nothing uncommitted all this branch did: the last commit alone may be a merge, which touched nothing
              changedSince(subject.commit ? findBase(subject, []).base : 'HEAD', subject.tree);
        plan = planFiles(files, touched, graphOf(files, []), touched.length > 0 && !wanted.length);
        if (!testsOf(plan).length)
            throw new Refusal(
                touched.length
                    ? `no test file imports ${touched.slice(0, 5).join(', ')}${touched.length > 5 ? ' ...' : ''}: nothing was tested`
                    : 'nothing to test: no file differs from where this branch left next',
            );
        say(`only the tests of ${touched.length} files: ${testsOf(plan).length} test files, no whole check`);
    } else {
        const enough = old?.grounded || !wasNext(subject.commit ?? git('rev-parse', 'HEAD'));
        const known = old?.base !== undefined && enough && !values.base && !values['full-routes'];
        // --go-on goes past a red rule, never past red types or lint
        const stopped =
            old && stoppedEarly(old) && !(values['go-on'] && CODE_STEPS.every(s => old.code[s]?.ok !== false));
        if ((known || stopped) && !values.again && !values.list) {
            if (subject.commit && !old.commits.includes(subject.commit))
                keep(dir, key, record => addCommit(record, subject.commit));
            say(`on record, nothing run: ${recordText(old)}`);
            return isGreen(old) ? 0 : 1;
        }
        const elsewhere = git('rev-parse', 'HEAD') !== subject.commit && filesNow().state.key !== subject.state.key;
        if (subject.commit && ref !== '.' && (values.apart || elsewhere)) checkout = goApart(subject.commit);
        requireFiles(subject, ref);
        full = values['full-routes'] === true && values.again === true && !values.base;
        const records = readRecords(dir);
        const from = full ? fullBase(subject, records) : baseOf(subject, values.base, records);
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
    if (values.list) {
        checkout?.release();
        listTests(testsOf(plan));
        return 0;
    }

    const todo = values.again ? plan : missing(plan, old);
    if (testsOf(todo).some(t => t.startsWith(`${WEB}/`)) && !existsSync(join(root, WEB, 'node_modules')))
        throw new Refusal(
            `tests of ${WEB} are due and its packages are not installed: (cd ${join(root, WEB)} && bun install)`,
        );
    const log = join(dir, `${key}.log`);
    const runNow = async (): Promise<Ran | undefined> => {
        mkdirSync(dir, { recursive: true });
        appendFileSync(log, `\n=== ${new Date().toISOString()} ${ref} in ${root}\n`);
        const again = values.again === true;
        // what the author asked for is few files: they run whatever a rule says
        const goOn = again || values['go-on'] === true || values.files === true;
        const ran = await runPlan(todo, log, { first: values.first === true, again, goOn }, key);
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
                delete sum.full;
            } else if (base)
                Object.assign(sum, {
                    base,
                    notes,
                    grounded: grounded || now?.grounded === true,
                    ...(full && { full }),
                });
            return sum;
        });
    prune(keptDir(git), Date.now());
    const finish = (ran: Ran): number => {
        const { record, at } = keepRun(ran);
        noteCheck(git, subject.commit);
        const left = testsOf(missing(plan, record)).length;
        if (stoppedEarly(record) && left)
            say(
                rulesRed(record).length
                    ? `a rule is red: ${left} test files were not run (--go-on runs them)`
                    : 'no test is run while types or lint are red',
            );
        say(
            `${verdictOf(record)}, ${Math.round(ran.seconds)} s of running in ${Math.round((performance.now() - began) / 1000)} s. Record ${at}${isEmpty(todo) ? '' : `, full output ${log}`}${notForMain(record)}`,
        );
        return hasFailed(record) || !isEmpty(missing(plan, record)) ? 1 : 0;
    };

    let ran: Ran | undefined;
    try {
        ran = isEmpty(todo) ? { tests: {}, failures: [], code: {}, steps: [], seconds: 0 } : await runNow();
    } finally {
        checkout?.release();
    }
    return ran ? finish(ran) : 2;
}

const began = performance.now();
goFirst();
try {
    process.exitCode = await main();
} catch (e) {
    if (!(e instanceof Refusal)) throw e;
    console.error(`check: ${e.message}`);
    process.exitCode = 2;
}
