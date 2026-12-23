// tools/land.ts and tools/check.ts as programs, on a small repository of their own: a main checkout with `next` in a
// worktree beside it.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyRecord } from '../../tools/lib/check';
import { gitIn, readRecord, stateOf, treeOfFiles, writeRecord } from '../../tools/lib/check-store';
import type { NextNote } from '../../tools/lib/land';
import { REPO_ROOT } from '../../lib/env';

const box = mkdtempSync(join(tmpdir(), 'rs-land-'));
const home = join(box, 'home');
const nextTree = join(box, 'next');
const git = gitIn(home);
const checks = join(home, '.durable-state', 'checks');

const tool = (name: string, ...args: string[]) => toolWith({}, name, ...args);
function toolWith(more: Record<string, string>, name: string, ...args: string[]) {
    const { RS_CHECKS_DIR: _, ...env } = process.env;
    const run = Bun.spawnSync([process.execPath, join(REPO_ROOT, 'conductor/tools', name), ...args], {
        cwd: home,
        // these few files need no place in the machine's test queue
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
/** As if nothing had the queue or a build slot yet, which a check that runs this has; the queue is one of its own. */
const OUTSIDE = { RS_ONETEST_HELD: '', KX_BUILD_SLOT_HELD: '', RS_ONETEST_DIR: join(box, 'q') };
const VERDICT = ['--objective', 'thing', '--verdict', 'read, fine'];

beforeAll(() => {
    mkdirSync(home);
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
        expect(tool('check.ts', 'three').said).toContain('this worktree is on');
        write('conductor/lib/new.ts', 'export {};\n');
        expect(tool('check.ts', 'HEAD').said).toContain('uncommitted changes');
        rmSync(join(home, 'conductor/lib/new.ts'));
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
            write(`${dir}/${name}.test.ts`, `import { test } from 'bun:test'; test('${name}', () => { ${body} });`);
        testFile('kill', "process.kill(process.pid, 'SIGKILL');");
        testFile('red', "throw new Error('red');");
        testFile('slow', 'return Bun.sleep(2000);');
        expect(tool('check.ts', '.', '--files', `${dir}/kill.test.ts`).code).toBe(1);
        expect(tool('check.ts', '--show', '.')).toMatchObject({ code: 1 });
        rmSync(join(home, dir, 'kill.test.ts'));
        const { RS_CHECKS_DIR: _, ...env } = process.env;
        const slow = Bun.spawn(
            [process.execPath, join(REPO_ROOT, 'conductor/tools/check.ts'), '.', '--files', `${dir}/slow.test.ts`],
            { cwd: home, env, stdout: 'ignore', stderr: 'ignore' },
        );
        await Bun.sleep(800);
        expect(tool('check.ts', '.', '--files', `${dir}/red.test.ts`).code).toBe(1);
        expect(await slow.exited).toBe(1);
        expect(tool('check.ts', '--show', '.').said).toContain('red.test.ts > red');
        rmSync(join(home, 'conductor/test'), { recursive: true });
        git('checkout', '-q', 'main');
    }, 30_000);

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

    test('red types or lint end the check before any test, and before the queue where there is room', () => {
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

        // no build slot is free: types wait for the queue, format and lint do not
        const bin = join(box, 'bin');
        mkdirSync(bin);
        writeFileSync(
            join(bin, 'kx-build-slot'),
            '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done; shift; exec "$@"\n',
            {
                mode: 0o755,
            },
        );
        const queued = { ...OUTSIDE, PATH: `${bin}:${process.env.PATH}` };
        write('lint.ts', failing('no-unused'));
        save();
        const early = toolWith(queued, 'check.ts', 'HEAD');
        expect(early).toMatchObject({ code: 1 });
        expect(early.said).toContain('FAILED: lint');
        expect(early.said).not.toContain('waiting for a place');
        write('lint.ts', '');
        write('conductor/lib/b.ts', 'export {};\n');
        save();
        const late = toolWith(queued, 'check.ts', 'HEAD');
        expect(late.said).toMatch(/ok {3}lint[^]*waiting for a place[^]*FAIL types/);
        expect(late).toMatchObject({ code: 1 });

        write('conductor/tools/typecheck.ts', '');
        const green = save();
        expect(toolWith(queued, 'check.ts', 'HEAD')).toMatchObject({ code: 0 });
        expect(green()).toMatchObject({ code: { types: { ok: true }, lint: { ok: true } }, tests: { [file]: 'pass' } });
        expect(green()?.base).toBeDefined();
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
