// tools/lib/start-check.ts on a small repository of its own.
import { afterAll, beforeEach, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
    decided,
    type Group,
    lacking,
    listed,
    loadedFiles,
    START_RECORDS,
    startCheck,
    waive,
} from '../../tools/lib/start-check';

const tmp = mkdtempSync(join(tmpdir(), 'start-check-test-'));
let repo = '';
let clock = 0;
let count = 0;
function git(...args: string[]): string {
    // each commit a minute after the one before
    const at = `${1_700_000_000 + 60 * clock} +0000`;
    const env = {
        PATH: process.env.PATH,
        HOME: tmp,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_AUTHOR_DATE: at,
        GIT_COMMITTER_DATE: at,
        GIT_AUTHOR_NAME: 'a',
        GIT_AUTHOR_EMAIL: 'a@a',
        GIT_COMMITTER_NAME: 'a',
        GIT_COMMITTER_EMAIL: 'a@a',
    };
    const r = spawnSync('git', ['-C', repo, ...args], { env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
}
const write = (file: string, text: string) => {
    mkdirSync(dirname(join(repo, file)), { recursive: true });
    writeFileSync(join(repo, file), text);
};
/** Commits the files on the branch that is out; its id. */
function commit(subject: string, files: Record<string, string>): string {
    for (const [file, text] of Object.entries(files)) write(file, text);
    clock++;
    git('add', '-A');
    git('commit', '-q', '-m', subject);
    return git('rev-parse', 'HEAD');
}
const TEN = Array.from({ length: 10 }, (_, i) => `// ${i}`).join('\n');
const STALL = 'conductor/plans/lib/stall.ts';
const loaded = () => loadedFiles(repo, 'main', ['conductor/plans/knights.ts']);
const told = (asOf?: number) =>
    lacking(repo, 'main', loaded(), asOf).map(g => [g.branch, ...g.commits.map(c => c.subject)]);

beforeEach(() => {
    repo = join(tmp, `repo${count++}`);
    mkdirSync(repo);
    clock = 0;
    git('init', '-q', '-b', 'main');
    commit('first', {
        // its end says what loadRoute gives, for the code that asks it
        'conductor/lib/run-cli.ts': `export const PLANS_DIR = import.meta.dir + '/../plans';
export const loadRoute = async () => ({ path: import.meta.dir + '/../routes/r.ts', def: { legs: [
    { plan: 'knights', prep: [{ task: { name: 'bank' } }] }, { plan: 'other', skip: 'not now' }] } });`,
        'conductor/routes/r.ts': 'export default 1;',
        'conductor/plans/knights.ts': `import { steal } from './lib/stall';\nimport type { T } from './lib/types';\nexport default steal;`,
        [STALL]: `export const steal = 1;\n${TEN}\n`,
        'conductor/plans/lib/types.ts': 'export type T = 1;',
        'conductor/plans/other.ts': 'export default 1;',
        'conductor/tasks/bank.ts': 'export default 1;',
    });
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const cure = (n = 2) => ({ [STALL]: `export const steal = ${n};\n${TEN}\n` });
/** Leaves `main` out again, after `make` on a new branch. */
function on<T>(branch: string, make: () => T): T {
    git('switch', '-q', '-c', branch);
    const made = make();
    git('switch', '-q', 'main');
    return made;
}

test('a run loads what its code imports, and no types', () => {
    expect(loaded()).toEqual(['conductor/plans/knights.ts', STALL]);
});

test('a cure on a branch that is not merged anywhere is told, under the branch it was made on', () => {
    on('cure', () => commit('the cure', cure()));
    on('batch', () => {
        commit('of the batch', { [STALL]: `export const steal = 1;\n${TEN}\nexport const b = 1;\n` });
        git('merge', '-q', '--no-ff', '-m', 'merge: cure', 'cure');
    });
    expect(told()).toEqual([
        ['batch', 'of the batch'],
        ['cure', 'the cure'],
    ]);
    expect(told(1_700_000_060_000)).toEqual([]);
});

test('a commit that changes only what the run does not load is left out', () => {
    on('elsewhere', () => commit('another plan', { 'conductor/plans/other.ts': 'export default 2;' }));
    expect(told()).toEqual([]);
});

test('a change the hash has under another id is left out, by its patch and by its lines', () => {
    const id = on('cure', () => commit('the cure', cure()));
    clock++;
    git('cherry-pick', id);
    expect(git('rev-parse', 'HEAD')).not.toBe(id);
    // changed again later on: the lines alone would not find it any more
    commit('goes on', cure(3));
    on('squashed', () => commit('part one', { [STALL]: `export const steal = 3;\n${TEN}\n// x\n` }));
    commit('one of several in one', { [STALL]: `export const steal = 3;\n${TEN}\n// x\n`, 'conductor/new.ts': '1;' });
    expect(told()).toEqual([]);
});

test('an older copy of a commit that came in changed is left out, a newer one is told', () => {
    on('work', () => commit('the cure', cure()));
    git('merge', '-q', '--ff-only', 'work');
    git('switch', '-q', 'work');
    clock++;
    write(STALL, `export const steal = 22;\n${TEN}\n`);
    git('commit', '-q', '--amend', '-a', '--no-edit');
    git('switch', '-q', 'main');
    const groups = lacking(repo, 'main', loaded());
    expect(groups.map(g => g.commits.map(c => c.like))).toEqual([[git('rev-parse', 'main')]]);
    // the other way round: main has the newer one
    expect(lacking(repo, 'work', loaded())).toEqual([]);
});

test('a waiver holds for a commit, a branch as it was listed, or all before a time, and always has a reason', () => {
    const id = on('cure', () => commit('the cure', cure()));
    on('later', () => commit('later', cure(5)));
    const groups = lacking(repo, 'main', loaded());
    const tip = `cure@${id.slice(0, 9)}`;
    expect(listed(groups)).toContain(tip);
    const left = (text: string) => waive(groups, text).open.map(g => g.branch);
    expect(left('')).toEqual(['later', 'cure']);
    expect(left(`# why\n${id.slice(0, 9)} not this route`)).toEqual(['later']);
    expect(left(`${tip} not this route`)).toEqual(['later']);
    expect(left('before 2023-11-14T22:15:30Z rehearsed since')).toEqual(['later']);
    expect(waive(groups, `${tip} not this route`).waived).toEqual([
        { commit: id, subject: 'the cure', branch: 'cure', reason: 'not this route' },
    ]);
    for (const wrong of [id, 'cure no tip', 'cure@0000000 moved', 'before someday x', 'abcdef0 unknown'])
        expect(() => waive(groups, wrong)).toThrow();
});

test('a start in a clone sees the branches of where it was cloned from, by the legs of its route; its record holds for the next', () => {
    const source = repo;
    const id = on('cure', () => commit('the cure', cure()));
    on('bank', () => commit('a prep of a leg', { 'conductor/tasks/bank.ts': 'export default 2;' }));
    on('skipped', () => commit('of a skipped leg', { 'conductor/plans/other.ts': 'export default 2;' }));
    repo = join(tmp, `clone${count}`);
    spawnSync('git', ['clone', '-q', '--branch', 'main', source, repo]);
    const dir = join(tmp, `runs${count}`);
    mkdirSync(dir);
    const start = (waivers?: string) => startCheck(repo, '--route', 'r', { waivers, dir });
    expect(start().open.map(g => g.branch)).toEqual(['bank', 'cure']);
    const { open, record } = start(`${id} not here\nbefore 2030-01-01 old`);
    expect(open).toEqual([]);
    expect(record.waived.map(w => w.reason)).toEqual(['old', 'not here']);
    writeFileSync(join(dir, START_RECORDS), `${JSON.stringify(record)}\n`);
    expect(start().open).toEqual([]);
    // one that comes after the waiver is told
    repo = source;
    git('switch', '-q', 'cure');
    commit('one more', cure(7));
    repo = join(tmp, `clone${count}`);
    expect(start().open.map(g => g.commits.map(c => c.subject))).toEqual([['one more']]);
    write(STALL, 'export const steal = 9;');
    expect(() => start()).toThrow('not committed');
});

test('a public start is refused while one commit is neither taken in nor waived, and names it', () => {
    const groups: Group[] = [
        {
            branch: 'b',
            tip: 'f'.repeat(40),
            others: 0,
            commits: ['1111111', '2222222'].map(id => ({ id, subject: `cure ${id}`, at: 0, files: ['a.ts'] })),
        },
    ];
    const decide = (waivers: string) => {
        const { open, waived } = waive(groups, waivers);
        return decided({ open, record: { at: '', hash: 'h', work: 'r', source: '/', files: 1, waived } });
    };
    expect(decide('').refused).toContain('cure 1111111');
    expect(decide('1111111 not here').refused).toContain('cure 2222222');
    expect(decide('1111111 not here\n2222222 nor this')).toMatchObject({ refused: null, record: { hash: 'h' } });
});
