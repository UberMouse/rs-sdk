// verify:conductor's type check: tsconfig.verify.json on the native TypeScript compiler (the
// `typescript7` package), about a third of the CPU and half the memory of the three `tsc` runs it
// replaces. `typescript` itself stays at 5: the tools that call the compiler API need it.
//
// A checkout that has not run `bun install` since typescript7 was added falls back to `tsc` 5, on the
// same program, and says so.
//
// Skipped when the same inputs already passed on this machine (wiki/world/check-cached.ts): every file
// under INPUTS, the compiler and every installed package's version. A pass whose program held any other file
// of the repo is not recorded. `--full` or TYPECHECK_FULL=1 runs it regardless.
//
// What the compiler learned is kept (its tsbuildinfo) and the next run looks only at what changed and at what that
// reaches: 1 GB and 3 s for a file that few import, in place of 1.5 GB and 14 s; one that much of the code imports still
// takes 12 s and up to 1.7 GB. A worktree without one starts from the last one of any other.
// `--whole`, what a whole check asks for, looks at every file, and is skipped only for a pass that did so too.
import { createHash } from 'crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs';
import { dirname, isAbsolute, join, relative } from 'path';
import { cachedCheck, passCache, stateKey } from '../../wiki/world/check-cached';

const ROOT = join(import.meta.dir, '..', '..');

/** The folders and files the program is made of; NOT_INPUTS are the folders tsconfig.verify.json leaves out. */
const INPUTS = [
    'conductor',
    'sdk',
    'wiki',
    'server/vendor',
    // a test plays the client's own loop
    'server/webclient/src/lite/line.ts',
    'tsconfig.json',
    'tsconfig.verify.json',
    'package.json',
    'bun.lock',
];
const NOT_INPUTS: ReadonlySet<string> = new Set(['conductor/runs']);

/** `path` under the nearest node_modules holding it, from the repo root up (a worktree has its checkout's). */
function installed(path: string): string | undefined {
    for (let dir = ROOT; ; dir = dirname(dir)) {
        const at = join(dir, 'node_modules', path);
        if (existsSync(at)) return at;
        if (dir === dirname(dir)) return undefined;
    }
}

/**
 * `name@version` of every package installed for this checkout, the nearest copy of a name winning, nested
 * copies too: the program's declarations come from these, and an install can lag behind bun.lock.
 */
export function installedPackages(root: string = ROOT): string[] {
    const found = new Map<string, string>();
    const read = (modules: string, under: string): void => {
        if (!existsSync(modules)) return;
        for (const entry of readdirSync(modules)) {
            if (entry.startsWith('.')) continue;
            const names = entry.startsWith('@') ? readdirSync(join(modules, entry)).map(n => `${entry}/${n}`) : [entry];
            for (const name of names) {
                const manifest = join(modules, name, 'package.json');
                if (!existsSync(manifest) || found.has(under + name)) continue;
                found.set(under + name, String(JSON.parse(readFileSync(manifest, 'utf8')).version));
                read(join(modules, name, 'node_modules'), `${under}${name}/`);
            }
        }
    };
    for (let dir = root; ; dir = dirname(dir)) {
        read(join(dir, 'node_modules'), '');
        if (dir === dirname(dir)) break;
    }
    return [...found].map(([name, version]) => `${name}@${version}`).sort();
}

/** The first of the program's `files` that is the repo's own and not covered by INPUTS. */
export const outsideInputs = (files: readonly string[]): string | undefined =>
    files
        .filter(f => !f.split('/').includes('node_modules'))
        .map(f => relative(ROOT, f))
        .find(
            f =>
                !INPUTS.some(i => f === i || f.startsWith(`${i}/`)) || [...NOT_INPUTS].some(n => f.startsWith(`${n}/`)),
        );

/**
 * The file `run` may read and write what the compiler learned in, its own while it runs: two checks of one worktree
 * write their own. Its paths are relative to its folder, which has the same place in every worktree. `key` names what it
 * is good for, compiler and packages. It is kept with its hash: one that is cut short, edited or of another key is not
 * used, and the compiler then looks at everything.
 */
export function withKept(root: string, shared: string, key: string, run: (file: string) => number): number {
    const folder = join(root, 'node_modules', '.cache');
    const kept = join(folder, 'typecheck.json');
    const mine = join(folder, `typecheck.${process.pid}.tsbuildinfo`);
    mkdirSync(folder, { recursive: true });
    mkdirSync(dirname(shared), { recursive: true });
    const learned = unsealed(kept, key) ?? unsealed(shared, key);
    if (learned !== undefined) writeFileSync(mine, learned);
    try {
        const code = run(mine);
        if (existsSync(mine))
            for (const to of [kept, shared]) {
                writeFileSync(`${to}.${process.pid}`, sealed(readFileSync(mine, 'utf8'), key));
                renameSync(`${to}.${process.pid}`, to);
            }
        return code;
    } finally {
        rmSync(mine, { force: true });
    }
}

const sealOf = (text: string, key: string): string => createHash('sha256').update(`${key}\0${text}`).digest('hex');
const sealed = (text: string, key: string): string => JSON.stringify({ seal: sealOf(text, key), text });

/** The text in `file` if it is whole and was made for `key`. */
function unsealed(file: string, key: string): string | undefined {
    if (!existsSync(file)) return undefined;
    try {
        const { seal, text } = JSON.parse(readFileSync(file, 'utf8')) as { seal?: string; text?: string };
        return text !== undefined && seal === sealOf(text, key) ? text : undefined;
    } catch {
        return undefined;
    }
}

/** Runs the type check, or skips it; the exit code. `args` go to the compiler, and then nothing is skipped. */
export function typecheck(full: boolean, args: readonly string[] = [], whole = full): number {
    const native = installed('typescript7/bin/tsc');
    const tsc = native ?? installed('typescript/bin/tsc');
    if (!tsc) throw new Error('no TypeScript installed: run bun install');
    if (!native) console.log('typecheck: typescript7 is not installed (run bun install), using the slower tsc 5');

    let files: string[] = [];
    const check = (): number => {
        if (!native || whole) return compile([]);
        const key = [Bun.version, ...installedPackages()].join('\n');
        return withKept(ROOT, join(passCache('typecheck-kept'), 'last.json'), key, kept =>
            compile(['--incremental', '--tsBuildInfoFile', kept]),
        );
    };
    const compile = (more: readonly string[]): number => {
        const run = Bun.spawnSync(
            [
                process.execPath,
                tsc,
                '--noEmit',
                '-p',
                join(ROOT, 'tsconfig.verify.json'),
                // One checker: the least memory, for about the same wall time.
                ...(native ? ['--singleThreaded'] : []),
                // The program's files, to know the key covered them.
                '--listFiles',
                ...more,
                ...args,
            ],
            { cwd: ROOT, stdout: 'pipe', stderr: 'inherit' },
        );
        const lines = run.stdout.toString().split('\n');
        files = lines.filter(line => isAbsolute(line) && existsSync(line));
        const listed = new Set(files);
        const said = lines.filter(line => !listed.has(line)).join('\n');
        if (said.trim()) console.log(said.trimEnd());
        // A compiler killed by a signal has no exit code: that is a failure.
        if (run.signalCode) console.log(`typecheck: killed by ${run.signalCode} (low memory?), run it again`);
        return run.signalCode ? 1 : run.exitCode;
    };
    if (args.length) return compile([]);

    let state: string | undefined;
    const key = (): string =>
        stateKey(
            ROOT,
            INPUTS,
            // Which compiler runs is not told by the installed packages alone.
            [Bun.version, native ? 'native' : 'tsc 5', ...installedPackages()],
            NOT_INPUTS,
        );
    // a pass that looked at every file answers for the quicker check too, not the other way round
    if (!whole && existsSync(join(passCache('typecheck'), (state = key())))) {
        console.log(`typecheck: SKIPPED, these exact inputs (${state.slice(0, 12)}) already passed in full`);
        return 0;
    }
    return cachedCheck({
        name: 'typecheck',
        key,
        check,
        unrecordable: () => {
            if (!files.length) return 'the compiler listed no files';
            const outside = outsideInputs(files);
            return outside && `${outside} is in the program and not in INPUTS of conductor/tools/typecheck.ts`;
        },
        cache: passCache(whole ? 'typecheck' : 'typecheck-quick'),
        full: full || process.env.TYPECHECK_FULL === '1',
        log: line => console.log(line),
    });
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    process.exitCode = typecheck(
        args.includes('--full'),
        args.filter(a => a !== '--full' && a !== '--whole'),
        args.includes('--full') || args.includes('--whole'),
    );
}
