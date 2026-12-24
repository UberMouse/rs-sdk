// One shard of a check: runs the test files it is given one after another, a process each, and writes what each said to
// the report as soon as it ended, a line a file. tools/lib/test-runner.ts starts it and reads the report.
//   bun test-shard.ts <root> <report> <figures dir or -> <file...>
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { cwdOf } from './check';
import { stamp } from './check-store';
import { writeFigures } from './test-shards';

/** What one test process did. */
export interface FileRun {
    file: string;
    code: number;
    killed: string | undefined;
    seconds: number;
    output: string;
    junit: string;
}

/** A test process that says nothing for longer hangs. */
const LIMIT_MS = 10 * 60_000;
/** Milliseconds a test without a limit of its own may take: with bun's 5000 sound tests failed on a loaded machine. */
const TEST_LIMIT = ['--timeout', '30000'];

function runFile(root: string, file: string, scratch: string, figures: string | undefined): FileRun {
    const cwd = cwdOf(file);
    const junit = join(scratch, 'junit.xml');
    rmSync(junit, { force: true });
    const from = performance.now();
    const child = Bun.spawnSync(
        [
            process.execPath,
            'test',
            ...TEST_LIMIT,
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
            env: { ...process.env, CLAUDECODE: '1', FORCE_COLOR: '0' },
        },
    );
    const seconds = (performance.now() - from) / 1000;
    if (figures && !child.signalCode && child.exitCode === 0) {
        const peakMb = Math.round((child.resourceUsage?.maxRSS ?? 0) / 1024);
        writeFigures(figures, { test: file, at: stamp(), seconds: Math.round(seconds * 10) / 10, peakMb });
    }
    return {
        file,
        code: child.exitCode,
        killed: child.signalCode ?? undefined,
        seconds,
        output: child.stdout.toString() + child.stderr.toString(),
        junit: existsSync(junit) ? readFileSync(junit, 'utf8') : '',
    };
}

if (import.meta.main) {
    const [root, report, figures, ...files] = process.argv.slice(2) as [string, string, string, ...string[]];
    const scratch = mkdtempSync(join(tmpdir(), 'rs-shard-'));
    try {
        for (const file of files)
            appendFileSync(
                report,
                `${JSON.stringify(runFile(root, file, scratch, figures === '-' ? undefined : figures))}\n`,
            );
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
}
