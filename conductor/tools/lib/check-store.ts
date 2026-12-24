// The git and disk half that tools/check.ts and tools/land.ts share: the state of the files a check is about, and the
// records of checks made. Records are in the main checkout's .durable-state/checks, so every worktree reads the same.
import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { type CheckRecord, matters } from './check';

export class GitError extends Error {}

export type Git = (...args: string[]) => string;

/** Runs git in `cwd`; its output without the last newline. Throws GitError with what git said. */
export const gitIn =
    (cwd: string, env: Record<string, string> = {}): Git =>
    (...args) => {
        const run = Bun.spawnSync(['git', ...args], {
            cwd,
            env: { ...process.env, ...env },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        if (run.exitCode !== 0) throw new GitError(`git ${args.join(' ')}: ${run.stderr.toString().trim()}`);
        return run.stdout.toString().replace(/\n$/, '');
    };

/** The commit `ref` means, or undefined. */
export function commitOf(git: Git, ref: string): string | undefined {
    try {
        return git('rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    } catch {
        return undefined;
    }
}

/** The main checkout, whichever worktree `git` runs in. */
export const mainCheckout = (git: Git): string =>
    dirname(resolve(git('rev-parse', '--path-format=absolute', '--git-common-dir')));

/** The tree of the working files as they are, uncommitted and new ones included; the index is left alone. */
export function treeOfFiles(root: string, scratch: string): string {
    const git = gitIn(root, { GIT_INDEX_FILE: scratch });
    git('read-tree', 'HEAD');
    git('add', '-A');
    return git('write-tree');
}

/** Goes up when a check looks at more than it did: what passed before then has to pass again. */
const RULES = 2;

export interface State {
    /** The name of the state: the same for two commits that differ only in what no test reads. */
    key: string;
    files: Set<string>;
}

/** The state `tree` (a commit or a tree) holds: a hash over every file that matters, and the Bun that runs it. */
export function stateOf(git: Git, tree: string): State {
    const hash = createHash('sha256').update(`${RULES} ${Bun.version}`);
    const files = new Set<string>();
    for (const line of git('ls-tree', '-r', '-z', '--full-tree', tree).split('\0')) {
        const file = line.slice(line.indexOf('\t') + 1);
        if (!file) continue;
        files.add(file);
        if (matters(file)) hash.update(`${line}\0`);
    }
    return { key: hash.digest('hex').slice(0, 16), files };
}

export const checksDir = (git: Git): string =>
    process.env.RS_CHECKS_DIR ?? join(mainCheckout(git), '.durable-state', 'checks');

export function readRecord(dir: string, key: string): CheckRecord | undefined {
    const file = join(dir, `${key}.json`);
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as CheckRecord) : undefined;
}

export const readRecords = (dir: string): CheckRecord[] =>
    existsSync(dir)
        ? readdirSync(dir)
              .filter(f => f.endsWith('.json'))
              .map(f => readRecord(dir, f.slice(0, -5))!)
        : [];

/** Now, as the journal writes it. Its own, as nothing here may load the code that is checked: that may be broken. */
export const stamp = (): string => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

/** Written whole or not at all: another agent may be reading. */
export function writeWhole(file: string, value: unknown, indent = 1): void {
    mkdirSync(dirname(file), { recursive: true });
    const part = `${file}.${process.pid}`;
    writeFileSync(part, `${JSON.stringify(value, null, indent)}\n`);
    renameSync(part, file);
}

/**
 * Runs `change` while no other process is in here: read and write of a record belong together. The lock is SQLite's, so
 * a process that dies lets go of it. `name` is another lock beside that of the records, `waitMs` how long to wait for it.
 */
export function locked<T>(dir: string, change: () => T, name = 'lock', waitMs = 60_000): T {
    mkdirSync(dir, { recursive: true });
    const lock = new Database(join(dir, `${name}.sqlite`));
    try {
        lock.run(`PRAGMA busy_timeout = ${waitMs}`);
        lock.run('BEGIN EXCLUSIVE');
        return change();
    } finally {
        lock.close();
    }
}

export function writeRecord(dir: string, record: CheckRecord): string {
    const file = join(dir, `${record.key}.json`);
    writeWhole(file, record);
    return file;
}
