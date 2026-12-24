// One shard of a check: runs the test files it is given one after another, a process each, and writes what each said to
// the report as soon as it ended, a line a file. tools/lib/test-runner.ts starts it and reads the report.
//   bun test-shard.ts <root> <report> <figures dir or -> <kept dir or -> <file...>
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { cwdOf } from './check';
import { stamp } from './check-store';
import type { Seen } from './marks';
import { writeFigures } from './test-shards';

/** What one test process did. */
export interface FileRun {
    file: string;
    code: number;
    killed: string | undefined;
    seconds: number;
    output: string;
    junit: string;
    /** What it depends on; undefined when nobody asked or it did not get to its end. */
    seen?: Seen;
}

/** A test process that says nothing for longer hangs. */
const LIMIT_MS = 10 * 60_000;
/** Milliseconds a test without a limit of its own may take: with bun's 5000 sound tests failed on a loaded machine. */
const TEST_LIMIT = ['--timeout', '30000'];

/**
 * The machine's memory as bun's engine is told it, in bytes: it lets its heap grow by that before it collects, and on a
 * machine with 32 GB one test file held 3.7 GB of which 0.6 GB was in use. Told of 0.5 GB it holds 2.1 GB.
 */
const HEAP = process.env.BUN_JSC_forceRAMSize || '500000000';

/** Where the figures are kept, and what kept.ts knows; undefined: not at all. */
interface Dirs {
    figures?: string;
    kept?: string;
}

/** The memory of all that runs in this job's scope (onetest.sh), in MB; undefined where it has none of its own. */
function scopeMb(): number | undefined {
    try {
        const group = readFileSync('/proc/self/cgroup', 'utf8').trim().split('::')[1] ?? '';
        if (!/\/run-[^/]+\.scope$/.test(group)) return undefined;
        const anon = /^anon (\d+)/m.exec(readFileSync(`/sys/fs/cgroup${group}/memory.stat`, 'utf8'))?.[1];
        return anon === undefined ? undefined : Number(anon) / 1024 / 1024;
    } catch {
        return undefined;
    }
}

async function runFile(root: string, file: string, scratch: string, dirs: Dirs): Promise<FileRun> {
    const cwd = cwdOf(file);
    const junit = join(scratch, 'junit.xml');
    const trace = join(scratch, 'seen.json');
    for (const f of [junit, trace]) rmSync(f, { force: true });
    const from = performance.now();
    // a test that starts other programs takes what all of them take together
    const before = scopeMb() ?? 0;
    let most = 0;
    const look = setInterval(() => (most = Math.max(most, (scopeMb() ?? 0) - before)), 200);
    const child = Bun.spawn(
        [
            process.execPath,
            'test',
            ...TEST_LIMIT,
            ...(dirs.kept ? ['--preload', join(import.meta.dir, 'test-trace.ts')] : []),
            '--reporter=junit',
            `--reporter-outfile=${junit}`,
            `./${relative(cwd, file)}`,
        ],
        {
            cwd: join(root, cwd),
            stdout: 'pipe',
            stderr: 'pipe',
            timeout: LIMIT_MS,
            killSignal: 'SIGKILL',
            // Only failures are printed, whoever runs this.
            env: {
                ...process.env,
                CLAUDECODE: '1',
                BUN_JSC_forceRAMSize: HEAP,
                FORCE_COLOR: '0',
                ...(dirs.kept && { RS_TRACE_ROOT: root, RS_TRACE_OUT: trace, RS_TRACE_DIR: dirs.kept }),
            },
        },
    );
    const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    await child.exited;
    clearInterval(look);
    const seconds = (performance.now() - from) / 1000;
    if (dirs.figures && !child.signalCode && child.exitCode === 0) {
        const peakMb = Math.round(Math.max(most, (child.resourceUsage()?.maxRSS ?? 0) / 1024));
        const took = Math.round(seconds * 10) / 10;
        writeFigures(dirs.figures, { test: file, at: stamp(), seconds: took, peakMb, heap: HEAP });
    }
    return {
        file,
        code: child.exitCode ?? -1,
        killed: child.signalCode ?? undefined,
        seconds,
        output: out + err,
        junit: existsSync(junit) ? readFileSync(junit, 'utf8') : '',
        ...(existsSync(trace) && { seen: JSON.parse(readFileSync(trace, 'utf8')) as Seen }),
    };
}

if (import.meta.main) {
    const [root, report, figures, kept, ...files] = process.argv.slice(2) as [
        string,
        string,
        string,
        string,
        ...string[],
    ];
    const dirs = { ...(figures !== '-' && { figures }), ...(kept !== '-' && { kept }) };
    const scratch = mkdtempSync(join(tmpdir(), 'rs-shard-'));
    try {
        for (const file of files)
            appendFileSync(report, `${JSON.stringify(await runFile(root, file, scratch, dirs))}\n`);
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}
