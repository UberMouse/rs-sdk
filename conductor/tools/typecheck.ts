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
import { existsSync, readdirSync, readFileSync } from 'fs';
import { dirname, isAbsolute, join, relative } from 'path';
import { cachedCheck, passCache, stateKey } from '../../wiki/world/check-cached';

const ROOT = join(import.meta.dir, '..', '..');

/** The folders and files the program is made of; NOT_INPUTS are the folders tsconfig.verify.json leaves out. */
const INPUTS = [
    'conductor',
    'sdk',
    'wiki',
    'server/vendor',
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

/** Runs the type check, or skips it; the exit code. `args` go to the compiler, and then nothing is skipped. */
export function typecheck(full: boolean, args: readonly string[] = []): number {
    const native = installed('typescript7/bin/tsc');
    const tsc = native ?? installed('typescript/bin/tsc');
    if (!tsc) throw new Error('no TypeScript installed: run bun install');
    if (!native) console.log('typecheck: typescript7 is not installed (run bun install), using the slower tsc 5');

    let files: string[] = [];
    const check = (): number => {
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
    if (args.length) return check();

    return cachedCheck({
        name: 'typecheck',
        key: () =>
            stateKey(
                ROOT,
                INPUTS,
                // Which compiler runs is not told by the installed packages alone.
                [Bun.version, native ? 'native' : 'tsc 5', ...installedPackages()],
                NOT_INPUTS,
            ),
        check,
        unrecordable: () => {
            if (!files.length) return 'the compiler listed no files';
            const outside = outsideInputs(files);
            return outside && `${outside} is in the program and not in INPUTS of conductor/tools/typecheck.ts`;
        },
        cache: passCache('typecheck'),
        full: full || process.env.TYPECHECK_FULL === '1',
        log: line => console.log(line),
    });
}

if (import.meta.main) {
    const args = process.argv.slice(2);
    process.exitCode = typecheck(
        args.includes('--full'),
        args.filter(a => a !== '--full'),
    );
}
