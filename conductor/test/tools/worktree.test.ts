// tools/worktree.ts on repositories of its own in temporary folders.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const SCRIPT = join(import.meta.dir, '../../tools/worktree.ts');
const root = realpathSync(mkdtempSync(join(tmpdir(), 'worktree-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const env = {
    PATH: process.env.PATH!,
    HOME: join(root, 'home'),
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@t',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@t',
};
const write = (path: string, text: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
};
const git = (cwd: string, ...args: string[]) => {
    const run = Bun.spawnSync(['git', ...args], { cwd, env });
    if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
    return run.stdout.toString().trim();
};
const tool = (cwd: string, ...args: string[]) => {
    const run = Bun.spawnSync([process.execPath, SCRIPT, ...args], { cwd, env, stdout: 'pipe', stderr: 'pipe' });
    return { code: run.exitCode, out: run.stdout.toString() + run.stderr.toString() };
};
const SOURCE = { 'package.json': '{"name":"x"}\n', 'conductor/a.ts': 'export {};\n' };
const lay = (dir: string) => {
    for (const [file, text] of Object.entries(SOURCE)) write(join(dir, file), text);
};

let main = '';
let tree = '';
let scratch = '';
let n = 0;
beforeEach(() => {
    const at = join(root, `run-${n++}`);
    main = join(at, 'main');
    tree = join(at, 'tree');
    scratch = join(at, 'scratch');
    mkdirSync(scratch, { recursive: true });
    lay(main);
    write(join(main, '.gitignore'), 'runs/\nnode_modules/\n.durable-state/\n');
    write(join(main, 'server/webclient/package.json'), '{"name":"w"}\n');
    git(main, 'init', '-q');
    git(main, 'add', '.');
    git(main, 'commit', '-qm', 'one');
    git(main, 'worktree', 'add', '-q', '--detach', tree);
});

describe('new', () => {
    test('makes the branch at the commit and installs both packages', () => {
        const run = tool(tree, 'new', 'tidy', 'HEAD');
        expect(run.out).toContain('bun install in .');
        expect(run.out).toContain('bun install in server/webclient');
        expect(run.code).toBe(0);
        expect(git(tree, 'branch', '--show-current')).toBe('tidy');
    });

    test('refuses in a worktree named next or staging, which stays on its branch', () => {
        for (const name of ['next', 'staging']) {
            const held = join(tree, '..', name);
            git(main, 'worktree', 'add', '-q', '-b', name, held);
            expect(tool(held, 'new', 'tidy', 'HEAD').out).toContain(`the folder ${name} stays on its branch`);
            expect(git(held, 'branch', '--show-current')).toBe(name);
        }
    });

    test('refuses a dirty tree, a branch that exists, no such commit, and the main checkout', () => {
        git(main, 'branch', 'taken');
        expect(tool(tree, 'new', 'taken', 'HEAD').out).toContain('exists already');
        expect(tool(tree, 'new', 'tidy', 'nothing').out).toContain('no commit nothing');
        expect(tool(main, 'new', 'tidy', 'HEAD').out).toContain('main checkout');
        write(join(tree, 'conductor/a.ts'), 'edited\n');
        const run = tool(tree, 'new', 'tidy', 'HEAD');
        expect(run.code).toBe(1);
        expect(run.out).toContain('the tree is dirty');
        expect(readFileSync(join(tree, 'conductor/a.ts'), 'utf8')).toBe('edited\n');
        expect(git(main, 'branch', '--list', 'tidy')).toBe('');
    });
});

describe('done', () => {
    test('copies the recordings that the main checkout has not', () => {
        write(join(tree, 'conductor/runs/bot/one.log'), 'one');
        const kept = join(main, '.durable-state/worktree-runs/me');
        write(join(kept, 'bot/two.log'), 'kept');
        write(join(tree, 'conductor/runs/bot/two.log'), 'x');
        expect(tool(tree, 'done', 'me').out).toContain('recordings: 1 files');
        expect(readFileSync(join(kept, 'bot/one.log'), 'utf8')).toBe('one');
        expect(readFileSync(join(kept, 'bot/two.log'), 'utf8')).toBe('kept');
        expect(tool(tree, 'done', 'me').out).toContain('recordings: 0 files');
        expect(tool(tree, 'done', '../me').code).toBe(1);
    });

    test('lists the extracts, and deletes them only with --remove', () => {
        lay(join(scratch, 'agent/plain'));
        write(join(scratch, 'agent/plain/node_modules/m/index.js'), 'installed');
        git(scratch, 'clone', '-q', main, 'clone');
        symlinkSync(join(scratch, 'agent'), join(scratch, 'clone/node_modules'));
        write(join(scratch, 'notes/n.txt'), 'no extract');
        const listed = tool(tree, 'done', 'me', '--scratch', scratch);
        expect(listed.out).toContain('source extracts below');
        expect(listed.out).toContain('2 may go');
        expect(existsSync(join(scratch, 'agent/plain'))).toBe(true);
        expect(tool(tree, 'done', 'me', '--scratch', scratch, '--remove').out).toContain('removed 2 of 2');
        expect(existsSync(join(scratch, 'agent/plain'))).toBe(false);
        expect(existsSync(join(scratch, 'clone'))).toBe(false);
        expect(existsSync(join(scratch, 'notes/n.txt'))).toBe(true);
    });

    test('leaves and names worktrees, edits, foreign commits and folders in use', async () => {
        const at = (name: string) => join(scratch, name);
        git(main, 'worktree', 'add', '-q', '--detach', at('wt'));
        lay(at('holder'));
        git(main, 'worktree', 'add', '-q', '--detach', at('holder/inner'));
        lay(at('edited'));
        write(at('edited/conductor/a.ts'), 'edited\n');
        git(scratch, 'clone', '-q', main, 'ahead');
        write(at('ahead/conductor/b.ts'), 'new\n');
        git(at('ahead'), 'add', '.');
        git(at('ahead'), 'commit', '-qm', 'two');
        git(scratch, 'clone', '-q', main, 'dirty');
        write(at('dirty/conductor/a.ts'), 'edited\n');
        lay(at('used'));
        const sleeper = Bun.spawn(['sleep', '30'], { cwd: at('used/conductor') });
        const run = tool(tree, 'done', 'me', '--scratch', scratch, '--remove');
        sleeper.kill();
        await sleeper.exited;
        const left = (name: string) =>
            run.out
                .split('\n')
                .find(l => l.includes(`${at(name)}  [left: `))
                ?.split('[left: ')[1];
        expect(left('wt')).toContain('a git worktree');
        expect(left('holder')).toContain('a git worktree');
        expect(left('edited')).toContain('conductor/a.ts');
        expect(left('ahead')).toContain('is not in our repository');
        expect(left('dirty')).toContain('uncommitted edits');
        expect(left('used')).toContain('a process works in it');
        expect(run.out).toContain('removed 0 of 6');
        for (const name of ['wt', 'holder/inner', 'edited', 'ahead', 'dirty', 'used'])
            expect(existsSync(at(name))).toBe(true);
    });

    test('never reaches outside the scratch folder', () => {
        const outside = join(scratch, '../outside');
        lay(outside);
        symlinkSync(outside, join(scratch, 'link'));
        lay(join(scratch, 'plain'));
        symlinkSync(outside, join(scratch, 'plain/to-outside'));
        expect(tool(tree, 'done', 'me', '--scratch', scratch, '--remove').out).toContain('removed 1 of 1');
        expect(existsSync(join(outside, 'package.json'))).toBe(true);
        for (const bad of ['', '/', dirname(main), join(main, 'conductor'), join(scratch, 'none')])
            expect(tool(tree, 'done', 'me', '--scratch', bad, '--remove').code).toBe(1);
        expect(tool(tree, 'done', 'me', '--remove').out).toContain('needs --scratch');
        expect(existsSync(join(main, 'package.json'))).toBe(true);
    });
});
