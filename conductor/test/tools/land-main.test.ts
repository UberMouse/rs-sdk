// tools/land.ts --main as a program, on a small repository of its own: `main` in the main checkout, `staging` in a worktree.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { type CheckRecord, emptyRecord } from '../../tools/lib/check';
import { gitIn, stateOf, writeRecord } from '../../tools/lib/check-store';
import { commitPlayed, keepPlay, readLegs } from '../../tools/lib/legs-record';

const box = mkdtempSync(join(tmpdir(), 'rs-main-'));
const home = join(box, 'home');
const stagingTree = join(box, 'staging');
const git = gitIn(home);
const state = join(home, '.durable-state');
const journal = join(state, 'journal.jsonl');

const WANTED = ['lost-city', 'holy-grail'];
const GOOD = { goal: true, deaths: 0, ticks: 900, status: 'done', log: '/x.log' };

const write = (file: string, text: string) => {
    mkdirSync(join(home, file, '..'), { recursive: true });
    writeFileSync(join(home, file), text);
};
let made = 0;
/** A commit on a branch of its own off main. */
function commit(files: Record<string, string>): string {
    git('checkout', '-q', '-b', `b${++made}`, 'main');
    for (const file in files) write(file, files[file]!);
    git('add', '-A');
    git('commit', '-qm', `feat: ${made}`);
    const hash = git('rev-parse', 'HEAD');
    git('checkout', '-q', 'main');
    return hash;
}
const change = () => commit({ 'conductor/lib/a.ts': `export const a = ${made + 1};\n` });
const check = (hash: string, more: Partial<CheckRecord> = {}) =>
    writeRecord(join(state, 'checks'), {
        ...emptyRecord(stateOf(git, hash).key),
        commits: [hash],
        base: 'main',
        grounded: true,
        full: true,
        at: '2026-12-25T00:00:00Z',
        ...more,
    });
const legs = (hash: string, names: readonly string[] = WANTED, play = GOOD) =>
    names.forEach(leg => keepPlay(git, hash, WANTED, leg, play));
/** A commit that lacks nothing. */
const ready = (hash = change()) => {
    check(hash);
    legs(hash);
    return hash;
};
function land(...args: string[]) {
    const { RS_CHECKS_DIR: _, ...env } = process.env;
    const run = Bun.spawnSync([process.execPath, join(REPO_ROOT, 'conductor/tools/land.ts'), ...args], {
        cwd: home,
        env,
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return { code: run.exitCode, said: run.stdout.toString() + run.stderr.toString() };
}
const heads = () => ['main', 'staging'].map(b => git('rev-parse', b));
/** `args` are refused with each of `why` named, and nothing has moved. */
function refused(args: string[], ...why: string[]) {
    const before = heads();
    const lines = existsSync(journal) ? readFileSync(journal, 'utf8') : '';
    const { code, said } = land(...args);
    for (const w of why) expect(said).toContain(w);
    expect(code).toBe(2);
    expect(heads()).toEqual(before);
    expect(existsSync(journal) ? readFileSync(journal, 'utf8') : '').toBe(lines);
    return said;
}

const checksKept = process.env.RS_CHECKS_DIR;
beforeAll(() => {
    delete process.env.RS_CHECKS_DIR;
    mkdirSync(home);
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    write('conductor/lib/a.ts', 'export const a = 0;\n');
    write('CLAUDE.md', 'rules\n');
    write('.gitignore', '.durable-state/\n');
    git('add', '-A');
    git('commit', '-qm', 'start');
    git('worktree', 'add', '-q', '-b', 'staging', stagingTree);
});
beforeEach(() => {
    git('checkout', '-q', 'main');
});
afterAll(() => {
    if (checksKept !== undefined) process.env.RS_CHECKS_DIR = checksKept;
    rmSync(box, { recursive: true, force: true });
});

describe('land.ts --main refuses', () => {
    test('a commit with nothing on record, naming both records at once', () => {
        const hash = change();
        const said = refused(['--main', hash], 'no check on record', 'no quest legs on record');
        expect(said).toContain(`check.ts ${hash.slice(0, 9)} --full-routes --again`);
    });

    test('a check of the same files that is not on record for this commit', () => {
        const hash = change();
        check(hash, { commits: ['0'.repeat(40)] });
        legs(hash);
        refused(['--main', hash], 'no check on record');
    });

    test('a green check without full routes, and one that was no whole check', () => {
        const hash = change();
        legs(hash);
        check(hash, { full: undefined });
        refused(['--main', hash], 'not one with full routes');
        check(hash, { base: undefined });
        refused(['--main', hash], 'not one with full routes');
    });

    test('a red check, naming the file; the same file green later on this commit is enough', () => {
        const hash = change();
        legs(hash);
        const failures = [{ file: 'conductor/test/a.test.ts', name: 'a', error: 'x' }];
        check(hash, { tests: { 'conductor/test/a.test.ts': 'fail' }, failures });
        refused(['--main', hash], 'is red', 'conductor/test/a.test.ts');
        check(hash, { tests: { 'conductor/test/a.test.ts': 'died' } });
        refused(['--main', hash], 'is red');
        check(hash, { tests: { 'conductor/test/a.test.ts': 'skip' } });
        refused(['--main', hash], 'no server answered');
        check(hash, { code: { types: { ok: false, errors: 'x' } } });
        refused(['--main', hash], 'is red');
        check(hash, { tests: { 'conductor/test/a.test.ts': 'pass' } });
        expect(land('--main', hash).code).toBe(0);
    });

    test('quest legs of a neighbour, a leg not played, one short of its goal, one that died', () => {
        const before = change();
        legs(before);
        const hash = change();
        check(hash);
        refused(['--main', hash], 'no quest legs on record');
        legs(hash, ['lost-city']);
        expect(refused(['--main', hash], 'not played: holy-grail')).not.toContain('not played: lost-city');
        legs(hash, ['holy-grail'], { ...GOOD, goal: false, status: 'FAILED (stuck)' });
        refused(['--main', hash], 'not at their goal: holy-grail (FAILED (stuck))');
        legs(hash, ['holy-grail'], { ...GOOD, deaths: 1 });
        refused(['--main', hash], 'died in quest legs');
        // no later play takes a death back
        legs(hash, ['holy-grail']);
        refused(['--main', hash], 'died in quest legs');
    });

    test('changed instruction files without the word of the person', () => {
        const hash = ready(commit({ 'CLAUDE.md': 'new rules\n', 'server/AGENTS.md': 'more\n' }));
        refused(['--main', hash], 'CLAUDE.md, server/AGENTS.md changed against main', '--with-docs');
        refused(['--main', hash, '--with-docs', ' '], 'needs what the person agreed to');
        expect(land('--main', hash, '--with-docs', 'yes to the new rules, 25 Dec').code).toBe(0);
        expect(readFileSync(journal, 'utf8')).toContain('yes to the new rules, 25 Dec');
    });

    test('a branch that cannot go forward, before either is moved', () => {
        const hash = ready();
        gitIn(stagingTree)('commit', '-q', '--allow-empty', '-m', 'its own');
        try {
            refused(['--main', hash], 'staging has commits');
        } finally {
            gitIn(stagingTree)('reset', '-q', '--hard', 'main');
        }
        const behind = ready(git('rev-parse', 'main^'));
        refused(['--main', behind], 'main has commits');
    });

    test('uncommitted changes where a branch is checked out', () => {
        const hash = ready();
        writeFileSync(join(stagingTree, 'CLAUDE.md'), 'mine\n');
        try {
            refused(['--main', hash], `uncommitted changes in ${stagingTree}`);
        } finally {
            gitIn(stagingTree)('checkout', '-q', '--', 'CLAUDE.md');
        }
    });

    test('a commit it is at already, one it does not know, and the options of another landing', () => {
        refused(['--main', 'main'], 'already');
        refused(['--main', 'nonsense'], 'is no commit here');
        refused(['--main', 'main', '--unchecked', 'x'], 'usage');
        refused(['main', '--with-docs', 'x'], '--with-docs goes with --main');
    });
});

describe('land.ts --main', () => {
    test('moves main and staging, files and all, and says so in the journal', () => {
        const hash = ready();
        const { code, said } = land('--main', hash);
        expect({ code, heads: heads() }).toEqual({ code: 0, heads: [hash, hash] });
        expect(said).toContain('nothing is pushed');
        const text = git('show', `${hash}:conductor/lib/a.ts`);
        for (const tree of [home, stagingTree])
            expect(readFileSync(join(tree, 'conductor/lib/a.ts'), 'utf8').trim()).toBe(text);
        expect(JSON.parse(readFileSync(journal, 'utf8').trim().split('\n').at(-1)!)).toMatchObject({
            objective: 'main',
            commit: hash.slice(0, 9),
        });
    });

    test('moves a branch that no worktree has checked out', () => {
        const hash = ready();
        git('checkout', '-q', '--detach');
        expect(land('--main', hash).code).toBe(0);
        expect(heads()).toEqual([hash, hash]);
    });
});

test('the legs of a commit add up over workers, and are kept only for a clean checkout', () => {
    const hash = change();
    legs(hash, ['lost-city']);
    legs(hash, ['holy-grail']);
    expect(Object.keys(readLegs(git, hash)!.legs)).toEqual(['lost-city', 'holy-grail']);
    expect(commitPlayed(git)).toBe(git('rev-parse', 'HEAD'));
    write('conductor/lib/new.ts', '');
    expect(commitPlayed(git)).toBeNull();
    rmSync(join(home, 'conductor/lib/new.ts'));
});
