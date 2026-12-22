// verify:conductor's type check: tsconfig.verify.json on the native TypeScript compiler (the
// `typescript7` package), about a third of the CPU and half the memory of the three `tsc` runs it
// replaces. `typescript` itself stays at 5: the tools that call the compiler API need it.
//
// A checkout that has not run `bun install` since typescript7 was added falls back to `tsc` 5, on the
// same program, and says so.
import { existsSync } from 'fs';
import { dirname, join } from 'path';

const ROOT = join(import.meta.dir, '..', '..');

/** `path` under the nearest node_modules holding it, from the repo root up (a worktree has its checkout's). */
function installed(path: string): string | undefined {
    for (let dir = ROOT; ; dir = dirname(dir)) {
        const at = join(dir, 'node_modules', path);
        if (existsSync(at)) return at;
        if (dir === dirname(dir)) return undefined;
    }
}

const native = installed('typescript7/bin/tsc');
const tsc = native ?? installed('typescript/bin/tsc');
if (!tsc) throw new Error('no TypeScript installed: run bun install');
if (!native) console.log('typecheck: typescript7 is not installed (run bun install), using the slower tsc 5');

const run = Bun.spawnSync(
    [
        process.execPath,
        tsc,
        '--noEmit',
        '-p',
        join(ROOT, 'tsconfig.verify.json'),
        // One checker: the least memory, for about the same wall time.
        ...(native ? ['--singleThreaded'] : []),
        ...process.argv.slice(2),
    ],
    { cwd: ROOT, stdout: 'inherit', stderr: 'inherit' },
);
// A compiler killed by a signal has no exit code: that is a failure.
process.exitCode = run.signalCode ? 1 : run.exitCode;
