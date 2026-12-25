// An agent's own worktree: its branch and packages at the start, its recordings and scratch extracts at the end.
//   bun conductor/tools/worktree.ts new <branch> <commit>
//   bun conductor/tools/worktree.ts done <name> [--scratch <dir>] [--remove]
// Both work on the worktree of the current folder. `done` copies its conductor/runs to the main checkout and lists the
// source extracts below <dir>; only --remove deletes them, and only those that hold nothing the repository lacks.
import { spawnSync } from 'node:child_process';
import {
    copyFileSync,
    existsSync,
    lstatSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    rmSync,
    statSync,
    utimesSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const USAGE = 'usage: worktree.ts new <branch> <commit> | done <name> [--scratch <dir>] [--remove]';
/** Made again by an install or a run, so nobody loses anything with them. */
const REBUILT = new Set(['node_modules', '__pycache__', '.DS_Store', '.direnv']);
const DEPTH = 6;
/** Worktrees named for the branch that work lands on. */
const HELD = new Set(['next', 'staging']);

class Refusal extends Error {}
const refuse = (why: string): never => {
    throw new Refusal(why);
};

function git(cwd: string, args: string[], input?: string): { ok: boolean; out: string } {
    const run = spawnSync('git', ['-c', 'core.fsmonitor=false', ...args], {
        cwd,
        input,
        encoding: 'utf8',
        maxBuffer: 1 << 29,
    });
    return { ok: run.status === 0, out: run.stdout ?? '' };
}
const lines = (text: string) => text.split('\n').filter(Boolean);

/** `dir` is `parent` or below it. */
const within = (dir: string, parent: string) => {
    const path = relative(parent, dir);
    return path !== '..' && !path.startsWith('../') && !isAbsolute(path);
};
const real = (path: string) => (existsSync(path) ? realpathSync(path) : resolve(path));

function checkouts(): { here: string; main: string } {
    const top = git(process.cwd(), ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']);
    if (!top.ok) refuse('not inside a git checkout');
    const [here, common] = lines(top.out) as [string, string];
    const main = dirname(common);
    if (real(here) === real(main)) refuse(`this is the main checkout (${main}): run it inside your own worktree`);
    return { here, main };
}

function start(branch: string, commit: string): void {
    const { here } = checkouts();
    if (HELD.has(basename(here)))
        refuse(`the folder ${basename(here)} stays on its branch, things land there: make a worktree of your own`);
    const dirty = lines(git(here, ['status', '--porcelain']).out);
    if (dirty.length) refuse(`the tree is dirty (${dirty.length} paths, first: ${dirty[0]!.slice(3)}): commit first`);
    if (git(here, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).ok)
        refuse(`the branch ${branch} exists already`);
    if (!git(here, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]).ok) refuse(`no commit ${commit}`);
    if (!git(here, ['switch', '-c', branch, commit]).ok) refuse(`git switch -c ${branch} ${commit} failed`);
    console.log(`on ${branch} at ${commit}`);
    for (const folder of ['.', 'server/webclient']) {
        const cwd = join(here, folder);
        if (!existsSync(join(cwd, 'package.json'))) continue;
        console.log(`bun install in ${folder}`);
        if (spawnSync(process.execPath, ['install'], { cwd, stdio: 'inherit' }).status !== 0)
            refuse(`bun install failed in ${folder}; the branch is made`);
    }
}

const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** Copies what `to` lacks, or holds an older and shorter copy of. Links are left. */
function copyNew(from: string, to: string, count: { files: number; bytes: number }): void {
    for (const entry of readdirSync(from, { withFileTypes: true })) {
        const source = join(from, entry.name);
        const target = join(to, entry.name);
        if (entry.isDirectory()) copyNew(source, target, count);
        if (!entry.isFile()) continue;
        const now = statSync(source);
        if (existsSync(target)) {
            const kept = statSync(target);
            if (now.size <= kept.size || now.mtimeMs <= kept.mtimeMs) continue;
        }
        mkdirSync(to, { recursive: true });
        copyFileSync(source, target);
        utimesSync(target, now.atime, now.mtime);
        count.files++;
        count.bytes += now.size;
    }
}

/** The folders below `dir` that hold package.json and conductor/. */
function extracts(dir: string, depth = 1): string[] {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return [];
    }
    return entries
        .filter(e => e.isDirectory() && !REBUILT.has(e.name) && e.name !== '.git')
        .flatMap(e => {
            const path = join(dir, e.name);
            const isExtract =
                existsSync(join(path, 'package.json')) &&
                lstatSync(join(path, 'conductor'), { throwIfNoEntry: false })?.isDirectory();
            if (isExtract) return [path];
            return depth < DEPTH ? extracts(path, depth + 1) : [];
        });
}

/** Runs `read`; what is gone, or another user's, is passed over. */
function attempt(read: () => void): void {
    try {
        read();
    } catch {
        // nothing to add
    }
}

/** Every path a process stands in, runs, holds open or names. */
function inUse(): string[] {
    const paths: string[] = [];
    for (const pid of readdirSync('/proc')) {
        if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
        const at = `/proc/${pid}`;
        attempt(() => paths.push(readlinkSync(`${at}/cwd`)));
        attempt(() => paths.push(...readFileSync(`${at}/cmdline`, 'utf8').split('\0').filter(isAbsolute)));
        attempt(() => {
            for (const fd of readdirSync(`${at}/fd`)) attempt(() => paths.push(readlinkSync(`${at}/fd/${fd}`)));
        });
    }
    return paths;
}

/** The size of a folder, its files that an install does not make again, and the first reason seen not to delete it. */
function survey(root: string): { bytes: number; files: string[]; why: string } {
    const found = { bytes: 0, files: [] as string[], why: '' };
    const walk = (dir: string, rebuilt: boolean) => {
        let names: string[];
        try {
            names = readdirSync(dir);
        } catch {
            found.why ||= `cannot read ${relative(root, dir)}`;
            return;
        }
        for (const name of names) {
            const path = join(dir, name);
            const stat = lstatSync(path, { throwIfNoEntry: false });
            if (!stat) continue;
            found.bytes += stat.blocks * 512;
            if (name === '.git' && !rebuilt) {
                // its own .git directory is judged by its commits
                if (dir !== root || !stat.isDirectory())
                    found.why ||= `holds a git checkout: ${relative(root, dir) || '.'}`;
                else walk(path, true);
            } else if (stat.isDirectory()) walk(path, rebuilt || REBUILT.has(name));
            else if (stat.isFile() && !rebuilt && !REBUILT.has(name)) found.files.push(path);
        }
    };
    walk(root, false);
    return found;
}

/** Why a clone may not go: edits, a stash, or commits that our repository lacks. */
function cloneHolds(clone: string, main: string): string {
    if (!lstatSync(join(clone, '.git'), { throwIfNoEntry: false })?.isDirectory()) return '';
    const status = git(clone, ['status', '--porcelain']);
    const stash = git(clone, ['stash', 'list']);
    const tips = git(clone, ['rev-list', '--no-walk', '--all', 'HEAD']);
    if (!status.ok || !stash.ok || !tips.ok) return 'a git checkout that git cannot read';
    // a linked node_modules is not matched by the ignore pattern `node_modules/`
    const edit = lines(status.out).find(l => !(l.startsWith('?? ') && REBUILT.has(basename(l.slice(3)))));
    if (edit) return `uncommitted edits: ${edit.slice(3)}`;
    if (stash.out) return 'holds a stash';
    const lacks = lines(tips.out).find(sha => !git(main, ['cat-file', '-e', `${sha}^{commit}`]).ok);
    return lacks ? `commit ${lacks.slice(0, 9)} is not in our repository` : '';
}

function tidy(name: string, scratchArg: string | undefined, remove: boolean): void {
    if (!/^\w[\w.-]*$/.test(name)) refuse(`not a plain folder name: ${name}`);
    const { here, main } = checkouts();
    let scratch = '';
    if (scratchArg !== undefined) {
        if (!scratchArg || !statSync(scratchArg, { throwIfNoEntry: false })?.isDirectory())
            refuse(`--scratch is not a folder: '${scratchArg}'`);
        scratch = realpathSync(scratchArg);
        if (within(real(main), scratch) || within(scratch, real(main)) || within(real(homedir()), scratch))
            refuse(`--scratch ${scratch} holds or lies in the main checkout or the home folder`);
    } else if (remove) refuse('--remove needs --scratch <dir>');

    const runs = join(here, 'conductor/runs');
    const kept = join(main, '.durable-state/worktree-runs', name);
    const count = { files: 0, bytes: 0 };
    if (existsSync(runs)) copyNew(runs, kept, count);
    console.log(`recordings: ${count.files} files (${size(count.bytes)}) copied to ${kept}`);
    if (!scratch) return;

    const list = git(main, ['worktree', 'list', '--porcelain']);
    if (!list.ok) refuse('git worktree list failed: nothing is removed');
    const worktrees = lines(list.out)
        .filter(l => l.startsWith('worktree '))
        .map(l => real(l.slice('worktree '.length)));
    const busy = inUse();
    let known: Set<string> | undefined;
    const lacking = (root: string, files: string[]): string => {
        if (files.some(f => f.includes('\n'))) return 'a file name with a line break';
        if (!files.length) return '';
        const all = git(main, ['rev-list', '--objects', '--all']);
        known ??= new Set(lines(all.out).map(l => l.slice(0, l.indexOf(' ') < 0 ? undefined : l.indexOf(' '))));
        const hashed = git(main, ['hash-object', '--no-filters', '--stdin-paths'], files.join('\n') + '\n');
        if (!all.ok || !hashed.ok) return 'its files cannot be compared with the repository';
        const at = lines(hashed.out).findIndex(sha => !known!.has(sha));
        return at < 0 ? '' : `not in our repository (an edit or a log): ${relative(root, files[at]!)}`;
    };

    const found = extracts(scratch).map(path => {
        const { bytes, files, why } = survey(path);
        const reason =
            (worktrees.some(w => within(path, w) || within(w, path)) && 'a git worktree, or holds one') ||
            (busy.some(p => within(p, path)) && 'a process works in it') ||
            why ||
            cloneHolds(path, main) ||
            lacking(path, files);
        return { path, bytes, reason };
    });
    console.log(`source extracts below ${scratch}: ${found.length}`);
    for (const { path, bytes, reason } of found)
        console.log(`  ${size(bytes).padStart(9)}  ${path}${reason ? `  [left: ${reason}]` : ''}`);
    const free = found.filter(f => !f.reason);
    const total = size(free.reduce((sum, f) => sum + f.bytes, 0));
    if (!remove) {
        console.log(`${free.length} may go (${total}): add --remove to delete them`);
        return;
    }
    let removed = 0;
    for (const { path } of free) {
        // below the scratch folder by its real path, and still unused
        if (path === scratch || !within(path, scratch) || real(path) !== path) continue;
        if (inUse().some(p => within(p, path))) continue;
        rmSync(path, { recursive: true, force: true });
        removed++;
    }
    console.log(`removed ${removed} of ${found.length} (${total})`);
}

try {
    const { values, positionals } = parseArgs({
        options: { scratch: { type: 'string' }, remove: { type: 'boolean' } },
        allowPositionals: true,
    });
    const [command, first, second, ...rest] = positionals;
    if (command === 'new' && first && second && !rest.length && !values.remove && values.scratch === undefined)
        start(first, second);
    else if (command === 'done' && first && !second) tidy(first, values.scratch, !!values.remove);
    else refuse(USAGE);
} catch (error) {
    if (!(error instanceof Refusal) && !(error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) throw error;
    console.error(`worktree: ${(error as Error).message}`);
    process.exit(1);
}
