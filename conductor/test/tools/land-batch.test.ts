// tools/land.ts --batch as a program, on a small repository of its own.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { emptyRecord } from '../../tools/lib/check';
import { gitIn, readRecord, stateOf, writeRecord } from '../../tools/lib/check-store';
import { batchOf, firstRed, type NextNote } from '../../tools/lib/land';

const box = mkdtempSync(join(tmpdir(), 'rs-batch-'));
const home = join(box, 'home');
const git = gitIn(home);
const next = () => git('rev-parse', 'next');

const write = (file: string, text: string) => {
    mkdirSync(join(home, file, '..'), { recursive: true });
    writeFileSync(join(home, file), text);
};
/** A commit on a branch of its own off main; its line of the batch file. */
function commit(name: string, files: Record<string, string>): string {
    git('checkout', '-q', '-b', name, 'main');
    for (const file in files) write(file, files[file]!);
    git('add', '-A');
    git('commit', '-qm', `feat: ${name}`);
    git('checkout', '-q', 'main');
    return JSON.stringify({ commit: name, objective: name, verdict: 'read, fine', line: `the ${name}` });
}
function land(...lines: string[]) {
    const file = join(box, 'batch');
    writeFileSync(file, lines.join('\n'));
    const { RS_CHECKS_DIR: _, ...env } = process.env;
    const run = Bun.spawnSync([process.execPath, join(REPO_ROOT, 'conductor/tools/land.ts'), '--batch', file], {
        cwd: home,
        env: { ...env, RS_ONETEST_HELD: '1' },
        stdout: 'pipe',
        stderr: 'pipe',
    });
    return { code: run.exitCode, said: run.stdout.toString() + run.stderr.toString() };
}
const expects = (module: string, value: number) =>
    `import { expect, test } from 'bun:test'; import { v } from '../../lib/${module}';\ntest('${module}', () => expect(v()).toBe(${value}));\n`;
const gives = (value: string) => `export const v = () => ${value};\n`;

beforeAll(() => {
    mkdirSync(home);
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    write('.gitignore', '.durable-state/\n');
    write('package.json', JSON.stringify({ scripts: { 'fmt:check': 'bun fmt.ts', lint: 'bun lint.ts' } }));
    for (const file of ['fmt.ts', 'lint.ts', 'conductor/tools/typecheck.ts']) write(file, '');
    for (const module of ['a', 'b']) {
        write(`conductor/lib/${module}.ts`, gives('1'));
        write(`conductor/test/lib/${module}.test.ts`, expects(module, 1));
    }
    git('add', '-A');
    git('commit', '-qm', 'start');
    const { key } = stateOf(git, 'HEAD');
    const at = '2026-12-23T00:00:00Z';
    const commits = [git('rev-parse', 'HEAD')];
    writeRecord(join(home, '.durable-state/checks'), {
        ...emptyRecord(key),
        commits,
        base: 'main',
        grounded: true,
        at,
    });
    git('worktree', 'add', '-q', '-b', 'next', join(box, 'next'));
});
afterAll(() => rmSync(box, { recursive: true, force: true }));

test('the first red one, asked by halves', () => {
    for (let n = 1; n <= 9; n++)
        for (let bad = 1; bad <= n; bad++) {
            let asked = 0;
            expect(firstRed(n, i => (asked++, i >= bad))).toBe(bad);
            expect(asked).toBeLessThanOrEqual(Math.ceil(Math.log2(n)));
        }
});

test('a batch file that is not whole is refused by its line', () => {
    const line = '{"commit":"a","objective":"b","verdict":"c","line":"d"}';
    expect(batchOf(`${line}\n\n${line}\n`)).toHaveLength(2);
    expect(batchOf(`${line}\n{"commit":"a","objective":"b","verdict":"","line":"d"}`)).toContain('line 2');
    expect(batchOf('{"commit":"a","objective":"b","verdict":"c","line":"d","unchecked":"x"}')).toContain('line 1');
    expect(batchOf('')).toBe('no landing in it');
});

test('the red one and the one in conflict are left out, the rest lands as it was checked', () => {
    const lines = [
        commit('one', { 'conductor/lib/one.ts': 'export {};\n' }),
        commit('two', { 'conductor/lib/two.ts': 'export {};\n' }),
        commit('bad', { 'conductor/lib/a.ts': gives('2') }),
        commit('clash', { 'conductor/lib/a.ts': gives('3') }),
        commit('last', { 'conductor/lib/b.ts': gives('2 - 1') }),
    ];
    const main = git('rev-parse', 'main');
    const run = land(...lines);
    expect(run.said).toMatch(/left out \w+ \(clash\): conflicts in conductor\/lib\/a\.ts/);
    expect(run.said).toMatch(/left out \w+ \(bad\): red with it: conductor\/test\/lib\/a\.test\.ts/);
    expect(run.said).toMatch(/landed 3 of 5/);
    expect(run.said).toContain('before next becomes main: check.ts next --full-routes --again');
    expect(run.code).toBe(1);
    const landed = git('log', '--first-parent', '--format=%s', `${main}..next`).split('\n');
    expect(landed).toEqual(['merge: the last (last)', 'merge: the two (two)', 'merge: the one (one)']);
    expect(git('rev-parse', 'main')).toBe(main);
    expect(gitIn(join(box, 'next'))('status', '--porcelain')).toBe('');
    const note = JSON.parse(readFileSync(join(home, '.durable-state/next.json'), 'utf8')) as NextNote;
    expect(note).toMatchObject({ next: next(), checked: { passed: true, forMain: false }, uncheckedSince: [] });
    expect(note.landed.map(l => l.objective)).toEqual(['last', 'two', 'one']);
}, 60_000);

// a red rule ends the check: what it left out has to run before anything lands
test.each([
    ['test', 'conductor/test/lib/once.test.ts'],
    ['rule', 'conductor/test/named-tiers.test.ts'],
])(
    'a %s that fails once and then passes blames nobody, and is told',
    (name, file) => {
        const once = `import { test } from 'bun:test'; import { existsSync, writeFileSync } from 'node:fs';
test('once', () => { if (!existsSync('${box}/${name}')) { writeFileSync('${box}/${name}', ''); throw new Error('once'); } });\n`;
        const beside = `conductor/test/lib/beside-${name}.test.ts`;
        const run = land(
            commit(name, { [file]: once, [beside]: "import { test } from 'bun:test'; test('b', () => {});\n" }),
        );
        expect(run.said).toContain(`passed, only when run again: ${file}`);
        expect(readRecord(join(home, '.durable-state/checks'), stateOf(git, 'next').key)?.tests[beside]).toBe('pass');
        expect(run.code).toBe(0);
    },
    60_000,
);

test('red types are laid to the commit that brought them', () => {
    const before = next();
    const red = commit('typed', { 'conductor/tools/typecheck.ts': "console.log('error TS1'); process.exit(1);\n" });
    const run = land(commit('three', { 'conductor/lib/three.ts': 'export {};\n' }), red);
    expect(run.said).toMatch(/left out \w+ \(typed\): red with it: types, format or lint/);
    expect(run.code).toBe(1);
    expect(git('log', '--first-parent', '--format=%s', `${before}..next`)).toBe('merge: the three (three)');
}, 60_000);

test('when next itself is red nothing lands', () => {
    const tree = gitIn(join(box, 'next'));
    writeFileSync(join(box, 'next/conductor/lib/b.ts'), gives('5'));
    tree('commit', '-qam', 'by hand');
    const before = next();
    const run = land(commit('four', { 'conductor/test/lib/b.test.ts': `// b\n${expects('b', 1)}` }));
    expect(run.said).toContain('next itself is red, nothing is landed: conductor/test/lib/b.test.ts');
    expect(run.code).toBe(2);
    expect(next()).toBe(before);
}, 60_000);
