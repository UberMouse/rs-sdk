// Where check.ts looks at a commit that the folder it was called in is not on: worktrees kept beside the main checkout
// (<main checkout>-checks/1 to 3), each for one check at a time. One that is not exactly the commit's files and freshly
// installed packages is thrown away and made again, so nothing of an earlier check or of an author's folder is in it.
import { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Git, GitError, gitIn, mainCheckout } from './check-store';

/** The queue lets two checks run; the third is for one that only looks at types before it queues. */
const KEPT = 3;

/** The folders with packages of their own that tests load. */
const PACKAGES = ['', 'server/webclient'];

export interface Checkout {
    path: string;
    release(): void;
}

/** The locks this process has: one that nothing refers to is closed by the garbage collector, and so let go. */
const held = new Set<Database>();

/** SQLite's lock on `file`, which ends with this process however it dies; undefined when another has it. */
function tryLock(file: string): Database | undefined {
    const lock = new Database(file);
    try {
        lock.run('PRAGMA busy_timeout = 0');
        lock.run('BEGIN EXCLUSIVE');
        held.add(lock);
        return lock;
    } catch (e) {
        lock.close();
        if ((e as { code?: string }).code?.startsWith('SQLITE_BUSY')) return undefined;
        throw e;
    }
}

/** Puts the worktree at `path` on `commit`; false when it is no sound worktree or holds anything else. */
function moved(git: Git, path: string, commit: string): boolean {
    if (!existsSync(path)) return false;
    const there = gitIn(path);
    try {
        // in a folder without its .git file, git would answer for a repository further up
        if (there('rev-parse', '--show-toplevel') !== path || mainCheckout(there) !== mainCheckout(git)) return false;
        there('-c', 'core.hooksPath=/dev/null', 'checkout', '--quiet', '--detach', '--force', commit);
        const packages = PACKAGES.map(p => `!! ${join(p, 'node_modules')}/`);
        const extra = there('status', '--porcelain', '--ignored').split('\n').filter(Boolean);
        return extra.every(l => packages.includes(l));
    } catch (e) {
        if (e instanceof GitError) return false;
        throw e;
    }
}

/** Installs what the lockfiles say, when that is not what is installed. */
function install(path: string): void {
    const folders = PACKAGES.filter(p => existsSync(join(path, p, 'bun.lock')));
    const hash = createHash('sha256').update(Bun.version);
    for (const p of folders) {
        hash.update(`\0${p}\0`);
        for (const name of ['package.json', 'bun.lock']) hash.update(readFileSync(join(path, p, name)));
    }
    const want = hash.digest('hex');
    // written last, and gone with the packages: an install that was cut short is done again
    const stamp = join(path, 'node_modules', '.installed-for');
    if (folders.length && existsSync(stamp) && readFileSync(stamp, 'utf8') === want) return;
    rmSync(stamp, { force: true });
    // those of a folder whose lockfile is gone too
    for (const p of PACKAGES) rmSync(join(path, p, 'node_modules'), { recursive: true, force: true });
    if (!folders.length) return;
    for (const p of folders) {
        const cwd = join(path, p);
        const run = Bun.spawnSync([process.execPath, 'install', '--frozen-lockfile', '--ignore-scripts'], {
            cwd,
            stdout: 'pipe',
            stderr: 'pipe',
        });
        if (run.exitCode !== 0) throw new Error(`bun install in ${cwd} failed: ${run.stderr.toString().trim()}`);
    }
    mkdirSync(join(path, 'node_modules'), { recursive: true });
    writeFileSync(stamp, want);
}

/** Written into the folder of the checkouts as it is made: nothing is deleted in one without it, or in another's. */
const MARKER = '.made-by-check.ts';

/** The folder the checkouts are in, by its real path. */
function poolOf(git: Git): string {
    const main = mainCheckout(git);
    const pool = process.env.RS_CHECK_POOL || `${main}-checks`;
    const marker = join(pool, MARKER);
    if (!existsSync(pool) || !readdirSync(pool).length) {
        mkdirSync(pool, { recursive: true });
        writeFileSync(marker, main);
    }
    if (!existsSync(marker) || readFileSync(marker, 'utf8') !== main)
        throw new Error(`${pool} holds files and is not the folder check.ts made for ${main}`);
    return realpathSync(pool);
}

/** A worktree on `commit`, this process's own until it releases it or ends. Waits while all are in use. */
export function takeCheckout(git: Git, commit: string): Checkout {
    const pool = poolOf(git);
    for (;;) {
        for (let n = 1; n <= KEPT; n++) {
            const lock = tryLock(join(pool, `${n}.lock`));
            if (!lock) continue;
            const path = join(pool, String(n));
            if (!moved(git, path, commit)) {
                rmSync(path, { recursive: true, force: true });
                git(
                    '-c',
                    'core.hooksPath=/dev/null',
                    'worktree',
                    'add',
                    '--quiet',
                    '--force',
                    '--detach',
                    path,
                    commit,
                );
            }
            install(path);
            return {
                path,
                release: () => {
                    held.delete(lock);
                    lock.close();
                },
            };
        }
        Bun.sleepSync(1000);
    }
}
