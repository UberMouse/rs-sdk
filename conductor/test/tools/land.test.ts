// tools/land.ts and tools/check.ts as programs, on a small repository of their own: a main checkout with `next` in a
// worktree beside it.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyRecord } from '../../tools/lib/check';
import { gitIn, readRecord, stateOf, treeOfFiles, writeRecord } from '../../tools/lib/check-store';
import { takeCheckout } from '../../tools/lib/checkout';
import type { NextNote } from '../../tools/lib/land';
import { readFigures, writeFigures } from '../../tools/lib/test-shards';
import { REPO_ROOT } from '../../lib/env';

const box = mkdtempSync(join(tmpdir(), 'rs-land-'));
const home = join(box, 'home');
const nextTree = join(box, 'next');
const git = gitIn(home);
const checks = join(home, '.durable-state', 'checks');

const tool = (name: string, ...args: string[]) => toolWith({}, name, ...args);
function toolWith(more: Record<string, string>, name: string, ...args: string[]) {
    const { RS_CHECKS_DIR: _, RS_FULL_RUN: _full, ...env } = process.env;
    const run = Bun.spawnSync([process.execPath, join(REPO_ROOT, 'conductor/tools', name), ...args], {
        cwd: home,
        // without the mark of a full run this test may itself be part of; these few files need no place in the machine's test queue
        env: { ...env, RS_ONETEST_HELD: '1', ...more },
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return { code: run.exitCode, said: run.stdout.toString() + run.stderr.toString() };
}
const write = (file: string, text: string) => {
    mkdirSync(join(home, file, '..'), { recursive: true });
    writeFileSync(join(home, file), text);
};
/** A commit on a branch of its own off main; its hash. */
function commit(branch: string, file: string, text: string): string {
    git('checkout', '-q', '-b', branch, 'main');
    write(file, text);
    git('add', '-A');
    git('commit', '-qm', `feat: ${branch}`);
    const hash = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');
    return hash;
}
const pass = (hash: string) =>
    writeRecord(checks, {
        ...emptyRecord(stateOf(git, hash).key),
        commits: [hash],
        base: 'main',
        grounded: true,
        at: '2026-12-23T00:00:00Z',
    });
const next = () => git('rev-parse', 'next');
const note = () => JSON.parse(readFileSync(join(home, '.durable-state', 'next.json'), 'utf8')) as NextNote;
/** A script that finds one error. */
const failing = (what: string) => `console.log('a.ts(1,1): error ${what}'); process.exit(1);\n`;
const bin = join(box, 'bin');
/**
 * As if nothing had the queue or a build slot yet, which a check that runs this has. The queue is one of its own and
 * the slot a stand-in: the machine's slots are waited for behind every other test on it.
 */
const OUTSIDE = {
    RS_ONETEST_HELD: '',
    KX_BUILD_SLOT_HELD: '',
    RS_ONETEST_DIR: join(box, 'q'),
    // a machine with room, whatever this one has
    RS_ONETEST_PROC: join(box, 'proc'),
    PATH: `${bin}:${process.env.PATH}`,
};
/** A test that says it runs by writing `on`, and goes on once `go` is there: the check that runs it lasts as long. */
const HOLD = { on: join(box, 'hold-on'), go: join(box, 'hold-go') };
const holds = `const fs = require('node:fs'); fs.writeFileSync('${HOLD.on}', '');
for (let i = 0; i < 1000 && !fs.existsSync('${HOLD.go}'); i++) await Bun.sleep(20);`;
const letGo = () => writeFileSync(HOLD.go, '');
const isHeld = async () => {
    for (let i = 0; i < 1000 && !existsSync(HOLD.on); i++) await Bun.sleep(20);
    expect(existsSync(HOLD.on)).toBe(true);
};
const holdAnew = () => Object.values(HOLD).forEach(f => rmSync(f, { force: true }));
const VERDICT = ['--objective', 'thing', '--verdict', 'read, fine'];

beforeAll(() => {
    mkdirSync(home);
    mkdirSync(bin);
    mkdirSync(join(box, 'proc'));
    writeFileSync(join(box, 'proc', 'meminfo'), `MemAvailable: ${20_000 * 1024} kB\n`);
    writeFileSync(join(box, 'proc', 'stat'), 'cpu 1 1 1 1000000 1 1 1\n');
    writeFileSync(join(bin, 'kx-build-slot'), '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done; shift; exec "$@"\n', {
        mode: 0o755,
    });
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    write('conductor/lib/a.ts', 'export const a = 1;\n');
    write('.gitignore', '.durable-state/\n');
    // types, format and lint: scripts that find nothing
    write('package.json', JSON.stringify({ scripts: { 'fmt:check': 'bun fmt.ts', lint: 'bun lint.ts' } }));
    for (const file of ['fmt.ts', 'lint.ts', 'conductor/tools/typecheck.ts']) write(file, '');
    git('add', '-A');
    git('commit', '-qm', 'start');
    git('worktree', 'add', '-q', '-b', 'next', nextTree);
});
afterAll(() => rmSync(box, { recursive: true, force: true }));

describe('land.ts', () => {
    test('refuses without a verdict and without a check, and changes nothing', () => {
        const hash = commit('one', 'conductor/lib/one.ts', 'export {};\n');
        const before = next();
        expect(tool('land.ts', hash, '--objective', 'thing')).toMatchObject({ code: 2 });
        const unchecked = tool('land.ts', hash, ...VERDICT);
        expect(unchecked.code).toBe(2);
        expect(unchecked.said).toContain('no check on record');
        expect(next()).toBe(before);
    });

    test('merges a checked commit, writes the journal line and the note, and not twice', () => {
        const hash = git('rev-parse', 'one');
        const main = git('rev-parse', 'main');
        pass(hash);
        const fields = ['rounds=1', 'found=2', 'fixed=2', 'deferred=0', 'dropped=0'].flatMap(f => ['--field', f]);
        const run = tool('land.ts', hash, ...VERDICT, '--task', 'shop', ...fields);
        expect(run).toMatchObject({ code: 0 });
        expect(git('log', '-1', '--format=%s', 'next')).toBe('merge: one (thing)');
        expect(git('rev-parse', 'next^2')).toBe(hash);
        expect(git('rev-parse', 'main')).toBe(main);
        const journal = readFileSync(join(home, '.durable-state', 'journal.jsonl'), 'utf8')
            .trim()
            .split('\n');
        expect(JSON.parse(journal.at(-1)!)).toMatchObject({
            kind: 'review',
            task: 'shop',
            found: 2,
            objective: 'thing',
        });
        expect(note()).toMatchObject({
            next: next(),
            landed: [{ commit: hash, check: 'passed 2026-12-23T00:00:00Z' }],
        });
        // the merged files are those of the branch: its check is the check of next
        expect(tool('land.ts', hash, ...VERDICT).said).toContain('in next already');
    });

    test('a batch goes in unchecked with its reason, and is told until next is checked', () => {
        const hash = commit('two', 'conductor/lib/two.ts', 'export {};\n');
        expect(tool('land.ts', hash, ...VERDICT, '--unchecked', 'batch 3').code).toBe(0);
        expect(note().uncheckedSince[0]).toContain('two');
        expect(note().checked).toBeNull();
        pass(next());
        expect(tool('land.ts', '--note').code).toBe(0);
        expect(note()).toMatchObject({ checked: { passed: true }, uncheckedSince: [], lastGood: { commit: next() } });
    });

    test('a conflict is taken back and its files are named', () => {
        const mine = commit('three', 'conductor/lib/a.ts', 'export const a = 3;\n');
        const other = commit('four', 'conductor/lib/a.ts', 'export const a = 4;\n');
        expect(tool('land.ts', mine, ...VERDICT, '--unchecked', 'x').code).toBe(0);
        const before = next();
        const run = tool('land.ts', other, ...VERDICT, '--unchecked', 'x');
        expect(run.code).toBe(1);
        expect(run.said).toContain('conflicts in conductor/lib/a.ts');
        expect(next()).toBe(before);
        expect(gitIn(nextTree)('status', '--porcelain')).toBe('');
    });
});

describe('check.ts', () => {
    test('refuses files that are not the commit asked about', () => {
        expect(tool('check.ts', 'three', '--files').said).toContain('this worktree is on');
        write('conductor/lib/new.ts', 'export {};\n');
        expect(tool('check.ts', 'HEAD').said).toContain('uncommitted changes');
        rmSync(join(home, 'conductor/lib/new.ts'));
    });

    test('--list names the tests a check would run, and runs none', () => {
        const file = 'conductor/test/lib/listed.test.ts';
        write(file, "throw new Error('it ran');\n");
        for (const more of [['--files'], ['--files', file], []]) {
            const run = tool('check.ts', '.', ...more, '--list');
            expect(run).toMatchObject({ code: 0 });
            expect(run.said).toContain(`MB  ${file}\n1 test files, 3 s: nothing was run`);
        }
        expect(tool('check.ts', '--show', '.').code).toBe(2);
        rmSync(join(home, file));
    });

    test('docs alone need no run, and the answer is on record after', () => {
        write('learnings/x.md', 'a fact\n');
        git('add', '-A');
        git('commit', '-qm', 'docs');
        const head = git('rev-parse', 'HEAD');
        const run = tool('check.ts', 'HEAD');
        expect(run).toMatchObject({ code: 0 });
        expect(run.said).toContain('0 of 0 test files');
        expect(readRecord(checks, stateOf(git, head).key)?.commits).toContain(head);
        expect(tool('check.ts', 'HEAD').said).toContain('on record, nothing run');
        expect(tool('check.ts', '--show', 'HEAD').code).toBe(0);
    });

    test('a killed test process is a failure on record, and side by side a failure stays', async () => {
        git('checkout', '-q', '-b', 'killed');
        const dir = 'conductor/test/lib';
        const testFile = (name: string, body: string) =>
            write(
                `${dir}/${name}.test.ts`,
                `import { test } from 'bun:test'; test('${name}', async () => { ${body} });`,
            );
        testFile('kill', "process.kill(process.pid, 'SIGKILL');");
        const score = "require('node:fs').readFileSync('/proc/self/oom_score_adj', 'utf8')";
        testFile('red', `throw new Error('red at ' + ${score});`);
        holdAnew();
        testFile('slow', holds);
        expect(tool('check.ts', '.', '--files', `${dir}/kill.test.ts`).code).toBe(1);
        expect(tool('check.ts', '--show', '.')).toMatchObject({ code: 1 });
        rmSync(join(home, dir, 'kill.test.ts'));
        const { RS_CHECKS_DIR: _, RS_FULL_RUN: _full, ...env } = process.env;
        const slow = Bun.spawn(
            [process.execPath, join(REPO_ROOT, 'conductor/tools/check.ts'), '.', '--files', `${dir}/slow.test.ts`],
            { cwd: home, env, stdout: 'ignore', stderr: 'ignore' },
        );
        await isHeld();
        expect(tool('check.ts', '.', '--files', `${dir}/red.test.ts`).code).toBe(1);
        letGo();
        expect(await slow.exited).toBe(1);
        expect(tool('check.ts', '--show', '.').said).toContain('red.test.ts > red');
        // what it starts goes before a bot when memory is short
        expect(Number(/red at (\d+)/.exec(tool('check.ts', '--show', '.').said)?.[1])).toBeGreaterThanOrEqual(800);
        rmSync(join(home, 'conductor/test'), { recursive: true });
        git('checkout', '-q', 'main');
    }, 60_000);

    test('next is never taken for sound without a run of every test', () => {
        const file = 'conductor/test/lib/broken.test.ts';
        const hash = commit('broken', file, "import { test } from 'bun:test'; test('b', () => { throw 1; });");
        expect(tool('land.ts', hash, ...VERDICT, '--unchecked', 'x').code).toBe(0);
        git('checkout', '-q', '--detach', 'next');
        // a pass against a base nobody checked, as a branch of the same files would leave it
        const key = stateOf(git, 'HEAD').key;
        writeRecord(checks, { ...emptyRecord(key), commits: [next()], base: 'main' });
        expect(tool('land.ts', '--note').code).toBe(0);
        expect(note().checked).toBeNull();
        write('conductor/data.txt', 'x\n');
        const run = tool('check.ts', '.');
        expect(run.said).toContain('1 of 1 test files');
        expect(run.said).toContain('broken.test.ts > b');
        expect(run.code).toBe(1);
        rmSync(join(home, 'conductor/data.txt'));
        expect(tool('check.ts', 'HEAD')).toMatchObject({ code: 1 });
        expect(readRecord(checks, key)).toMatchObject({ grounded: true, tests: { [file]: 'fail' } });
        git('checkout', '-q', 'main');
    }, 60_000);

    test('red types or lint end the check before any test, and lint before the queue', () => {
        git('checkout', '-q', '-b', 'typed');
        write('conductor/tools/typecheck.ts', failing('TS1'));
        const file = 'conductor/test/lib/ran.test.ts';
        write(file, "import { test } from 'bun:test'; test('ran', () => {});");
        const save = () => {
            git('add', '-A');
            git('commit', '-qm', 'typed');
            return readRecord.bind(null, checks, stateOf(git, 'HEAD').key);
        };
        const red = save();
        const run = tool('check.ts', 'HEAD');
        expect(run).toMatchObject({ code: 1 });
        expect(run.said).toContain('error TS1');
        expect(run.said).toContain('FAILED: types');
        // no whole check: a later one must not take it for its base, as nothing is known of the tests
        expect(red()).toMatchObject({ code: { types: { ok: false }, lint: { ok: true } }, tests: {} });
        expect(red()?.base).toBeUndefined();
        expect(tool('check.ts', 'HEAD').said).toContain('on record, nothing run: FAILED: types');
        expect(tool('check.ts', '--show', 'HEAD').code).toBe(1);
        expect(tool('land.ts', 'typed', ...VERDICT).said).toContain('failed (types or lint)');

        write('lint.ts', failing('no-unused'));
        save();
        const early = toolWith(OUTSIDE, 'check.ts', 'HEAD');
        expect(early).toMatchObject({ code: 1 });
        expect(early.said).toContain('FAILED: lint');
        expect(early.said).not.toContain('FAIL types');
        write('lint.ts', '');
        write('conductor/lib/b.ts', 'export {};\n');
        save();
        const late = toolWith(OUTSIDE, 'check.ts', 'HEAD');
        expect(late.said).toMatch(/ok {3}lint[^]*FAIL types/);
        expect(late).toMatchObject({ code: 1 });

        write('conductor/tools/typecheck.ts', '');
        const green = save();
        expect(toolWith(OUTSIDE, 'check.ts', 'HEAD')).toMatchObject({ code: 0 });
        expect(green()).toMatchObject({ code: { types: { ok: true }, lint: { ok: true } }, tests: { [file]: 'pass' } });
        expect(green()?.base).toBeDefined();
        git('checkout', '-q', 'main');
    }, 60_000);

    test('a red rule ends the check before the other tests, unless all are asked for', () => {
        const [rule, other] = ['conductor/test/plans.test.ts', 'conductor/test/lib/ruled.test.ts'];
        const fails = "import { test } from 'bun:test'; test('r', () => { throw new Error('ruled'); });\n";
        commit('ruled', rule, fails);
        git('checkout', '-q', 'ruled');
        write(other, PASS);
        write('conductor/lib/ruled.ts', 'export {};\n');
        git('add', '-A');
        git('commit', '-qm', 'ruled');
        const record = () => readRecord(checks, stateOf(git, 'HEAD').key);
        const run = tool('check.ts', 'HEAD');
        expect(run).toMatchObject({ code: 1 });
        expect(run.said).toContain('a rule is red: 1 test files were not run');
        expect(record()?.tests).toEqual({ [rule]: 'fail' });
        expect(record()?.base).toBeUndefined();
        expect(tool('check.ts', 'HEAD').said).toContain('on record, nothing run: FAILED');
        expect(tool('check.ts', 'HEAD', '--go-on')).toMatchObject({ code: 1 });
        expect(record()).toMatchObject({ tests: { [rule]: 'fail', [other]: 'pass' }, base: expect.any(String) });
        // asked for by --again, and with single files, nothing is left out
        write(other, `${PASS}// again\n`);
        git('commit', '-qam', 'again');
        expect(tool('check.ts', 'HEAD', '--again')).toMatchObject({ code: 1 });
        expect(record()?.tests).toEqual({ [rule]: 'fail', [other]: 'pass' });
        // the author's own look runs the rules though nothing he touched is imported by them
        write(other, `${PASS}// touched\n`);
        const own = tool('check.ts', '.', '--files');
        expect(own.said).toContain('2 test files, no whole check');
        expect(own.said).toContain('plans.test.ts > r');
        git('checkout', '-q', '--', other);
        git('checkout', '-q', 'main');
    }, 60_000);
    test('a new main needs a run that kept nothing, compared with the last one like it or with nothing', () => {
        git('checkout', '-q', '-b', 'full', 'main');
        const test1 = 'conductor/test/lib/full.test.ts';
        write(
            test1,
            "import { expect, test } from 'bun:test'; test('f', () => expect(process.env.RS_FULL_RUN).toBe('1'));",
        );
        const save = (): string => {
            git('add', '-A');
            git('commit', '-qm', 'full');
            return stateOf(git, 'HEAD').key;
        };
        const first = save();
        const partly = tool('check.ts', 'HEAD');
        expect(partly.said).toContain('1 fail');
        const whole = tool('check.ts', 'HEAD', '--full-routes', '--again');
        expect(whole).toMatchObject({ code: 0 });
        expect(whole.said).not.toContain('enough for next');
        expect(readRecord(checks, first)).toMatchObject({ full: true, grounded: true });

        write('conductor/test/lib/more.test.ts', PASS);
        const second = save();
        const usual = tool('check.ts', 'HEAD');
        expect(usual.said).toContain('1 of 2 test files');
        expect(usual.said).toContain('enough for next; a new main and the real run need it with --full-routes --again');
        expect(readRecord(checks, second)?.full).toBeUndefined();
        write('conductor/test/lib/third.test.ts', PASS);
        const third = save();
        // back to the first, as what lies between was no full run
        expect(tool('check.ts', 'HEAD', '--full-routes', '--again').said).toContain('2 of 3 test files');
        expect(readRecord(checks, third)?.full).toBe(true);
        git('checkout', '-q', 'main');
    }, 60_000);

    test('a base nearer than the fork makes no whole check', () => {
        git('checkout', '-q', '-b', 'narrow');
        write('learnings/y.md', 'more\n');
        write('conductor/data.txt', 'x\n');
        git('add', '-A');
        git('commit', '-qm', 'data');
        expect(tool('check.ts', 'HEAD', '--base', 'HEAD').said).toContain('which is no whole check');
        expect(readRecord(checks, stateOf(git, 'HEAD').key)?.base).toBeUndefined();
        expect(tool('land.ts', 'narrow', ...VERDICT).code).toBe(2);
        expect(tool('check.ts', 'HEAD', '--base', 'three').said).toContain('no ancestor');
        git('checkout', '-q', 'main');
    });

    test('the state of the files counts uncommitted ones and leaves the index alone', () => {
        const scratch = join(box, 'index');
        const clean = treeOfFiles(home, scratch);
        expect(clean).toBe(git('rev-parse', 'HEAD^{tree}'));
        write('conductor/lib/new.ts', 'export {};\n');
        expect(treeOfFiles(home, scratch)).not.toBe(clean);
        expect(git('diff', '--cached', '--name-only')).toBe('');
        rmSync(join(home, 'conductor/lib/new.ts'));
        expect(existsSync(join(nextTree, 'conductor/lib/new.ts'))).toBe(false);
    });
});

/** The parents of the commit the worktree at `path` is on. */
const parentsIn = (path: string) => gitIn(path)('log', '-1', '--format=%P').split(' ');
const PASS = "import { test } from 'bun:test'; test('t', () => {});\n";
const pool = (n: number) => join(`${home}-checks`, String(n));

const pairTest = (name: string) => `conductor/test/lib/${name}.test.ts`;
const pair = (left: number, right: number, more = '') =>
    `export const left = () => ${left};\nexport const other = () => 9;\n\n\n\nexport const right = () => ${right};\n${more}`;

describe('a commit no worktree is on', () => {
    // It passes only where an ignored file lies, as an author's folder may hold one.
    const needsRuns = `import { expect, test } from 'bun:test'; import { existsSync } from 'node:fs';
test('t', () => expect(existsSync('.durable-state')).toBe(true));\n`;

    test('is checked in a checkout of its own, which holds nothing of any other folder', () => {
        const file = 'conductor/test/lib/apart.test.ts';
        const hash = commit('apart', file, needsRuns);
        write('conductor/lib/mine.ts', 'uncommitted\n');
        const run = tool('check.ts', hash);
        expect(run.said).toContain(`in a checkout of its own: ${pool(1)}`);
        expect(run).toMatchObject({ code: 1 });
        expect(readRecord(checks, stateOf(git, hash).key)?.tests).toMatchObject({ [file]: 'fail' });
        // here it is what the author works on, and is let be
        expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
        expect(existsSync(join(home, 'conductor/lib/mine.ts'))).toBe(true);
        rmSync(join(home, 'conductor/lib/mine.ts'));
        expect(tool('check.ts', hash).said).toContain('on record, nothing run');
    });

    test('through the queue: the commit named at the start, and what every file said, in however many shards', () => {
        const hash = commit('queued', 'conductor/test/lib/queued.test.ts', PASS);
        const run = toolWith(OUTSIDE, 'check.ts', 'queued');
        expect(run.said).toContain('in a checkout of its own');
        expect(run).toMatchObject({ code: 0 });
        expect(readRecord(checks, stateOf(git, hash).key)?.commits).toEqual([hash]);

        // each file is told to need a shard of its own
        const figures = join(home, '.durable-state', 'test-figures');
        git('checkout', '-q', 'queued');
        const names = Array.from({ length: 6 }, (_, n) => `conductor/test/lib/many-${n}.test.ts`);
        for (const [n, file] of names.entries()) {
            write(file, n === 3 ? PASS.replace('() => {}', "() => { throw new Error('three'); }") : PASS);
            writeFigures(figures, { test: file, at: '', seconds: 20 + n, peakMb: n === 5 ? 3500 : 100 * n });
        }
        const many = toolWith(OUTSIDE, 'check.ts', '.', '--files');
        expect(many.said).toContain('6 files, 5 pass, 1 fail');
        expect(many.said).toContain('many-3.test.ts > t');
        expect(many.code).toBe(1);
        // what they took is known now; of the failed one nothing new
        expect(readFigures(figures).get(names[0]!)!.peakMb).toBeGreaterThan(20);
        expect(readFigures(figures).get(names[3]!)!.seconds).toBe(23);
        for (const file of names) rmSync(join(home, file));
        git('checkout', '-q', 'main');
        // no test is no pass
        const none = tool('check.ts', '.', '--files');
        expect(none.said).toContain('nothing was tested');
        expect(none.code).toBe(2);
    }, 60_000);

    test('the merge of two checked branches runs only what it changed, and a kept pass that is wrong is found', () => {
        const said = join(box, 'said');
        writeFileSync(said, 'fine');
        const uses = (name: string) => `import { expect, test } from 'bun:test'; import { readFileSync } from 'node:fs';
import { ${name} } from '../../lib/pair';
test('${name}', () => { expect(${name}()).toBeGreaterThan(0); expect(readFileSync('${said}', 'utf8')).toBe('fine'); });`;
        git('checkout', '-q', '-b', 'pair', 'main');
        write('conductor/lib/pair.ts', pair(1, 1));
        const figures = join(home, '.durable-state', 'test-figures');
        const names = ['left', 'right', 'other'];
        // so long that a sample is one of them
        const long = () =>
            names.forEach(n => writeFigures(figures, { test: pairTest(n), at: '', seconds: 90, peakMb: 100 }));
        for (const name of names) write(pairTest(name), uses(name));
        const save = (what: string) => {
            git('add', '-A');
            git('commit', '-qm', what);
            long();
            return tool('check.ts', 'HEAD');
        };
        expect(save('pair').said).not.toContain('passed before');
        git('checkout', '-q', '-b', 'pair-left');
        write('conductor/lib/pair.ts', pair(2, 1));
        expect(save('left').said).toContain(
            '1 passed before, and nothing they depend on has changed: 2 to run, 1 of them',
        );
        git('checkout', '-q', '-b', 'pair-right', 'pair');
        write('conductor/lib/pair.ts', pair(1, 2));
        expect(save('right')).toMatchObject({ code: 0 });
        git('merge', '-q', '--no-edit', 'pair-left');
        long();
        const merged = tool('check.ts', 'HEAD');
        expect(merged.said).toContain('2 passed before, and nothing they depend on has changed: 1 to run, 1 of them');
        expect(merged.said).toContain('3 files');
        expect(merged.code).toBe(0);

        // what a trace cannot see: another program's file
        writeFileSync(said, 'not so');
        write('conductor/lib/pair.ts', pair(2, 2, '// a comment\n'));
        const wrong = save('wrong');
        expect(wrong.said).toContain('A KEPT PASS WAS WRONG');
        expect(wrong.said).toContain('The 2 others count as not run');
        expect(wrong.code).toBe(1);
        const after = tool('check.ts', 'HEAD', '--again');
        expect(after.said).toContain('KEPT PASSES ARE NOT USED');
        expect(after.said).toContain('3 fail');
        rmSync(join(home, '.durable-state/test-kept/WRONG'));
        git('checkout', '-q', 'main');
    }, 60_000);

    test('two at once are in two checkouts, and one that broke or holds a stray file is made again', async () => {
        const first = takeCheckout(git, 'queued');
        const second = takeCheckout(git, 'apart');
        expect([first.path, second.path]).toEqual([pool(1), pool(2)]);
        expect(gitIn(second.path)('rev-parse', 'HEAD')).toBe(git('rev-parse', 'apart'));
        first.release();
        // another process sees the second as taken
        const other = Bun.spawnSync([
            process.execPath,
            '-e',
            `import { takeCheckout } from '${REPO_ROOT}/conductor/tools/lib/checkout';
import { gitIn } from '${REPO_ROOT}/conductor/tools/lib/check-store';
const git = gitIn('${home}'); console.log(takeCheckout(git, 'main').path, takeCheckout(git, 'main').path);`,
        ]);
        expect(other.stdout.toString()).toBe(`${pool(1)} ${pool(3)}\n`);
        second.release();

        const again = (): string[] => {
            const taken = takeCheckout(git, 'queued');
            const there = gitIn(taken.path);
            taken.release();
            expect(taken.path).toBe(pool(1));
            expect(there('rev-parse', 'HEAD')).toBe(git('rev-parse', 'queued'));
            return there('status', '--porcelain', '--ignored').split('\n').filter(Boolean);
        };
        mkdirSync(join(pool(1), '.durable-state'));
        writeFileSync(join(pool(1), '.durable-state/x'), '');
        writeFileSync(join(pool(1), 'conductor/lib/a.ts'), 'changed');
        writeFileSync(join(pool(1), 'conductor/lib/stray.ts'), '');
        expect(again()).toEqual([]);
        rmSync(join(pool(1), '.git'));
        expect(again()).toEqual([]);
        rmSync(pool(1), { recursive: true });
        expect(again()).toEqual([]);
        writeFileSync(join(home, '.git/worktrees/1/index.lock'), '');
        expect(again()).toEqual([]);
    }, 60_000);

    test('its packages are those of its own lockfile, installed when that changed', () => {
        git('checkout', '-q', '-b', 'packages', 'main');
        write('.gitignore', '.durable-state/\nnode_modules/\n');
        write('dep/package.json', JSON.stringify({ name: 'dep', version: '1.0.0' }));
        write('package.json', JSON.stringify({ name: 'r', dependencies: { dep: 'file:./dep' } }));
        expect(Bun.spawnSync([process.execPath, 'install'], { cwd: home }).exitCode).toBe(0);
        rmSync(join(home, 'node_modules'), { recursive: true });
        git('add', '-A');
        git('commit', '-qm', 'packages');
        git('checkout', '-q', 'main');
        const installed = (): string => {
            const taken = takeCheckout(git, 'packages');
            taken.release();
            const mark = join(taken.path, 'node_modules/mark');
            const was = existsSync(mark) ? 'kept' : 'new';
            writeFileSync(mark, '');
            expect(existsSync(join(taken.path, 'node_modules/dep/package.json'))).toBe(true);
            return was;
        };
        expect(installed()).toBe('new');
        expect(installed()).toBe('kept');
        // where none can be made the check did not run, which is not a red one
        const odd = join(box, 'file');
        writeFileSync(odd, '');
        expect(toolWith({ RS_CHECK_POOL: odd }, 'check.ts', 'packages')).toMatchObject({ code: 2 });
        // a folder with something in it that check.ts did not make: a wrong RS_CHECK_POOL
        const foreign = join(box, 'foreign');
        mkdirSync(join(foreign, '1'), { recursive: true });
        writeFileSync(join(foreign, '1/work'), '');
        const refused = toolWith({ RS_CHECK_POOL: foreign }, 'check.ts', 'packages');
        expect(refused).toMatchObject({ code: 2 });
        expect(refused.said).toContain('is not the folder check.ts made');
        expect(existsSync(join(foreign, '1/work'))).toBe(true);
        // an install that was cut short left no stamp
        rmSync(join(pool(1), 'node_modules/.installed-for'));
        expect(installed()).toBe('new');

        // the same lockfile in another folder is another install, and packages without a lockfile go
        git('checkout', '-q', 'packages');
        mkdirSync(join(home, 'server/webclient'), { recursive: true });
        for (const f of ['package.json', 'bun.lock', 'dep']) git('mv', f, `server/webclient/${f}`);
        git('commit', '-qm', 'moved');
        git('checkout', '-q', 'main');
        const { path, release } = takeCheckout(git, 'packages');
        release();
        expect(existsSync(join(path, 'server/webclient/node_modules/dep'))).toBe(true);
        expect(existsSync(join(path, 'node_modules/dep'))).toBe(false);
    }, 60_000);
});

const land = (ref: string) => tool('land.ts', ref, ...VERDICT, '--check');
const lines = (said: string) => said.trim().split('\n').length;

/** A landing with --check whose merge is under test until letGo(), given back as that check is on. */
async function slowLanding(name: string) {
    // slow only once merged: beside the file of the first landing
    const slow = `import { test } from 'bun:test'; import { existsSync } from 'node:fs';
test('t', async () => { if (!existsSync('conductor/test/lib/lands.test.ts')) return; ${holds} });\n`;
    holdAnew();
    const hash = commit(name, `conductor/test/lib/${name}.test.ts`, slow);
    const { RS_CHECKS_DIR: _, RS_FULL_RUN: _full, ...env } = process.env;
    const script = join(REPO_ROOT, 'conductor/tools/land.ts');
    const run = Bun.spawn([process.execPath, script, name, ...VERDICT, '--check'], {
        cwd: home,
        env: { ...env, RS_ONETEST_HELD: '1' },
        stdout: 'pipe',
        stderr: 'pipe',
    });
    for (let i = 0; i < 200 && parentsIn(pool(1))[1] !== hash; i++) await Bun.sleep(50);
    expect(parentsIn(pool(1))[1]).toBe(hash);
    await isHeld();
    return { hash, run };
}

describe('land.ts --check', () => {
    test('checks the commit and its merge, lands that merge, and says so in one line', () => {
        // sound ground: `next` with a whole check of its own
        const base = next();
        pass(base);
        const hash = commit('lands', 'conductor/test/lib/lands.test.ts', PASS);
        const run = land('lands');
        expect(run).toMatchObject({ code: 0 });
        expect(lines(run.said)).toBe(1);
        expect(run.said).toContain('checked as merged, passed');
        expect(git('rev-parse', 'next^1', 'next^2').split('\n')).toEqual([base, hash]);
        expect(git('log', '-1', '--format=%s', 'next')).toBe('merge: lands (thing)');
        expect(note()).toMatchObject({ next: next(), checked: { passed: true }, lastGood: { commit: next() } });
        expect(gitIn(nextTree)('status', '--porcelain')).toBe('');
        expect(readRecord(checks, stateOf(git, hash).key)?.base).toBeDefined();
    }, 60_000);

    test('a red commit, a red merge and a conflict stay out', () => {
        const before = next();
        const red = commit('red', 'conductor/test/lib/red.test.ts', "import 'nothing-here';");
        expect(land('red')).toMatchObject({ code: 2 });
        expect(land('red').said).toContain(`the check of ${red.slice(0, 9)} failed (conductor/test/lib/red.test.ts`);

        // passes by itself, and not beside the file that `next` has
        const clash = `import { expect, test } from 'bun:test'; import { existsSync } from 'node:fs';
test('t', () => expect(existsSync('conductor/test/lib/lands.test.ts')).toBe(false));\n`;
        commit('clash', 'conductor/test/lib/clash.test.ts', clash);
        const merged = land('clash');
        expect(merged).toMatchObject({ code: 2 });
        expect(merged.said).toContain('passed, its merge with next did not');

        commit('conflict', 'conductor/lib/a.ts', 'export const a = 9;\n');
        const conflict = land('conflict');
        expect(conflict).toMatchObject({ code: 1 });
        expect(conflict.said).toContain('conflicts in conductor/lib/a.ts');
        expect(readRecord(checks, stateOf(git, 'conflict').key)).toBeUndefined();
        expect(tool('land.ts', 'red', '--objective', 'thing', '--check').said).toContain('no review verdict');
        expect(tool('land.ts', 'red', ...VERDICT, '--check', '--unchecked', 'x')).toMatchObject({ code: 2 });
        expect(next()).toBe(before);
    }, 60_000);

    test('a second landing waits for the first, which lands as it was checked', async () => {
        const { hash, run } = await slowLanding('late');
        const other = commit('other', 'conductor/lib/other.ts', 'export {};\n');
        const second = Bun.spawn(
            [process.execPath, join(REPO_ROOT, 'conductor/tools/land.ts'), other, ...VERDICT, '--unchecked', 'x'],
            { cwd: home, stdout: 'ignore', stderr: 'ignore' },
        );
        await Bun.sleep(500);
        letGo();
        expect(await second.exited).toBe(0);
        expect(await run.exited).toBe(0);
        expect(await new Response(run.stdout).text()).toContain('checked as merged, passed');
        expect(git('rev-parse', 'next^2', 'next^1^2').split('\n')).toEqual([other, hash]);
    }, 60_000);

    test('next moved by hand, or its worktree put on something else, during the check: refused, and lands when called again', async () => {
        const there = gitIn(nextTree);
        const byHand: [string, () => void, () => void, string][] = [
            ['moved', () => there('commit', '-q', '--allow-empty', '-m', 'by hand'), () => {}, 'call this again'],
            ['off', () => there('checkout', '-q', '--detach'), () => there('checkout', '-q', 'next'), 'no longer on'],
        ];
        for (const [name, act, undo, said] of byHand) {
            const { hash, run } = await slowLanding(name);
            act();
            const held = next();
            letGo();
            expect(await run.exited).toBe(2);
            expect(await new Response(run.stderr).text()).toContain(said);
            expect(next()).toBe(held);
            undo();
            expect(land(name)).toMatchObject({ code: 0 });
            expect(git('rev-parse', 'next^2')).toBe(hash);
        }
    }, 60_000);

    test('a next that is red in types stays red for a branch that changes no typed file', () => {
        const hash = commit('untyped', 'conductor/tools/typecheck.ts', failing('TS9'));
        expect(tool('land.ts', hash, ...VERDICT, '--unchecked', 'x').code).toBe(0);
        expect(tool('check.ts', next()).said).toContain('FAILED: types');
        git('checkout', '-q', '-b', 'script', 'next');
        write('conductor/x.sh', 'true\n');
        git('add', '-A');
        git('commit', '-qm', 'script');
        const run = tool('check.ts', 'HEAD');
        git('checkout', '-q', 'main');
        expect(run).toMatchObject({ code: 1 });
        expect(run.said).toContain('FAILED: types');
    }, 60_000);
});
