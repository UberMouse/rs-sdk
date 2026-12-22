// verify:conductor's last step: `bun wiki/world/build.ts --check`, skipped when the very same inputs
// and generated pages already passed it on this machine. The check takes gigabytes; hashing takes a
// second. `--full` (`bun run verify:conductor --full`) or WORLD_CHECK_FULL=1 runs it regardless.
//
// A pass is a file named after the hash of everything the check reads, in a cache folder outside git
// that all worktrees share. The hash covers, byte for byte: the code build.ts imports (as Bun
// resolves it, so conductor/ and sdk/ files are in it), the data it reads from disk (DATA,
// which holds the generated pages, so a hand edit to one is a different state), the root files that
// pick package versions and module paths, the Bun version, and contentHash() (world.json records the
// last commit of server/content). A new read of a path outside DATA and the imports must be added here.
import { createHash } from 'crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { homedir } from 'os';
import { dirname, isAbsolute, join, relative } from 'path';
import { contentHash } from './content-hash';
import { ROOT } from './paths';
import { cmp } from './util';

/** What build.ts and the page generators read from disk, under the repo root; folders are read whole. */
export const DATA = [
    'wiki',
    'server/content',
    'server/engine/src',
    'server/engine/tools/pack/config/NpcConfig.ts',
    'server/vendor/rsmod-pathfinder',
    // Read as a file by sdk/collision-data.ts, so it is not among the imports.
    'sdk/collision-data.json',
] as const;

/**
 * The imported files known to read the disk, only under DATA or what contentHash covers (env.ts and
 * runner.ts read bot.env, which the check does not use). Any other imported file that does means DATA
 * may be short of a path, so there is no skip until it is looked at and listed here.
 */
const READERS: ReadonlySet<string> = new Set([
    'conductor/lib/env.ts',
    'conductor/lib/packs.ts',
    'sdk/collision-data.ts',
    'sdk/runner.ts',
    'server/vendor/rsmod-pathfinder/rsmod-pathfinder.js',
    'wiki/generate-items.ts',
    'wiki/generate-npcs.ts',
    'wiki/generate-shops.ts',
    'wiki/world/content-hash.ts',
    'wiki/world/load.ts',
    'wiki/world/model/combat.ts',
    'wiki/world/model/cycle.ts',
    'wiki/world/model/items.ts',
    'wiki/world/model/npcs.ts',
    'wiki/world/model/server.ts',
    'wiki/world/render.ts',
    'wiki/world/sources/configs.ts',
    'wiki/world/sources/constants.ts',
    'wiki/world/sources/dbrows.ts',
    'wiki/world/sources/maps.ts',
    'wiki/world/sources/npc-movement.ts',
    'wiki/world/sources/packs.ts',
    'wiki/world/sources/triggers.ts',
    'wiki/world/sources/zones.ts',
    'wiki/world/stale.ts',
]);

const READS = /\b(readFileSync|readdirSync|readFile|readdir|openSync|createReadStream|Bun\.file|Bun\.mmap|Glob)\b/;

/** The first of `files` that reads the disk and is not in READERS. */
export const unknownReader = (root: string, files: readonly string[]): string | undefined =>
    files.find(f => /\.[cm]?[jt]s$/.test(f) && !READERS.has(f) && READS.test(readFileSync(join(root, f), 'utf8')));

const ROOT_FILES = ['package.json', 'bun.lock', 'tsconfig.json', 'bunfig.toml'];

/**
 * The repo files build.ts imports, `node_modules` left to bun.lock. Each module is only scanned for its
 * imports (a literal `import()` included) and resolved as Bun resolves it; Bun.build would parse them all,
 * collision-data.json too, for half a gigabyte.
 */
export function importedFiles(root: string, entry = 'wiki/world/build.ts'): string[] {
    const transpilers = { ts: new Bun.Transpiler({ loader: 'ts' }), js: new Bun.Transpiler({ loader: 'js' }) };
    const seen = new Set<string>();
    const queue = [join(root, entry)];
    for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
        if (seen.has(file)) continue;
        seen.add(file);
        if (!/\.[cm]?[jt]s$/.test(file)) continue;
        const transpiler = /\.[cm]?js$/.test(file) ? transpilers.js : transpilers.ts;
        for (const { path } of transpiler.scanImports(readFileSync(file, 'utf8').replace(/^#!.*/, ''))) {
            const found = Bun.resolveSync(path, dirname(file));
            // Built-ins resolve to a bare name, packages into node_modules.
            if (isAbsolute(found) && !found.split('/').includes('node_modules')) queue.push(found);
        }
    }
    return [...seen].map(file => relative(root, file));
}

/** Every file under `path` (itself, when it is a file); nothing when it does not exist. */
function filesUnder(root: string, path: string): string[] {
    const at = join(root, path);
    if (!existsSync(at)) return [];
    if (!lstatSync(at).isDirectory()) return [path];
    return readdirSync(at, { withFileTypes: true }).flatMap(e => {
        if (e.name === 'node_modules') return [];
        return e.isDirectory() ? filesUnder(root, `${path}/${e.name}`) : [`${path}/${e.name}`];
    });
}

/** The hash of `paths` (repo-relative; folders whole) and `extra`: names and bytes, so a move counts too. */
export function stateKey(root: string, paths: readonly string[], extra: readonly string[]): string {
    const hash = createHash('sha256');
    for (const value of extra) hash.update(`${value}\0`);
    const files = [...new Set(paths.flatMap(p => filesUnder(root, p)))].sort(cmp);
    for (const file of files) {
        const at = join(root, file);
        // The check reads through a link, and what is behind it is not hashed: no key, so it runs in full.
        if (lstatSync(at).isSymbolicLink()) throw new Error(`${file} is a symlink`);
        const bytes = readFileSync(at);
        hash.update(`${file}\0${bytes.length}\0`);
        hash.update(bytes);
    }
    return hash.digest('hex');
}

function currentKey(): string {
    const imports = importedFiles(ROOT);
    const unknown = unknownReader(ROOT, imports);
    if (unknown) throw new Error(`${unknown} reads the disk and is not in READERS of wiki/world/check-cached.ts`);
    return stateKey(ROOT, [...DATA, ...ROOT_FILES, ...imports], [Bun.version, contentHash()]);
}

export interface CheckRun {
    /** The hash of the state on disk now; it throws when it cannot be told. */
    key(): string;
    /** Runs the full check; its exit code. */
    check(): number;
    cache: string;
    full: boolean;
    log(line: string): void;
}

/** Skips the check when this state has passed before, else runs it and records a pass; the exit code. */
export function cachedCheck({ key, check, cache, full, log }: CheckRun): number {
    let before: string | null = null;
    try {
        before = key();
    } catch (error) {
        log(`world check: running in full, its inputs could not be hashed (${String(error)})`);
    }
    if (before && !full && existsSync(join(cache, before))) {
        const passed = readFileSync(join(cache, before), 'utf8').trim();
        log(
            `world check: SKIPPED, these inputs and generated pages (${before.slice(0, 12)}) already passed ${passed}; --full runs it`,
        );
        return 0;
    }
    const code = check();
    // A failure takes back an earlier pass of this state (a --full run can find one).
    if (code !== 0 && before) rmSync(join(cache, before), { force: true });
    if (code !== 0 || !before) return code;
    try {
        // Files edited while it ran were maybe not what it checked: record nothing then.
        if (key() !== before) log('world check: passed, not recorded: its inputs changed while it ran');
        else {
            mkdirSync(cache, { recursive: true });
            writeFileSync(join(cache, before), `${new Date().toISOString()} in ${ROOT}\n`);
        }
    } catch (error) {
        log(`world check: passed, not recorded (${String(error)})`);
    }
    return code;
}

if (import.meta.main) {
    process.exitCode = cachedCheck({
        key: currentKey,
        check: () => {
            const run = Bun.spawnSync([process.execPath, join(ROOT, 'wiki/world/build.ts'), '--check'], {
                cwd: ROOT,
                stdout: 'inherit',
                stderr: 'inherit',
            });
            // A check killed by a signal has no exit code: that is a failure.
            return run.signalCode ? 1 : run.exitCode;
        },
        cache: join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'rs-sdk', 'world-check'),
        full: process.argv.includes('--full') || process.env.WORLD_CHECK_FULL === '1',
        log: line => console.log(line),
    });
}
