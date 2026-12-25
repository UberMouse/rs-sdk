// tools/check.ts when the queue refuses a job (tools/onetest.sh, a full disk): as a program, on a small repository and a
// queue of its own.
import { afterAll, describe, expect } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from '../../lib/env';
import { gitIn } from '../../tools/lib/check-store';
import { sideBySide } from '../side-by-side';

const root = mkdtempSync(join(tmpdir(), 'rs-refused-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const write = (path: string, text: string, mode = 0o644) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, { mode });
};

/** A `df` that finds the disk full for a job whose words hold $FULL_FOR, and only for that one. */
const bin = join(root, 'bin');
write(
    join(bin, 'df'),
    `#!${Bun.which('bash')}
free=999999999
if [ -n "$FULL_FOR" ] && tr '\\0' ' ' </proc/$PPID/cmdline | grep -q -- "$FULL_FOR"; then free=1024; fi
printf 'Filesystem 1024-blocks Used Available\\nx 1 1 %s\\n' $free
`,
    0o755,
);
const PATH = [bin, ...process.env.PATH!.split(':').filter(d => !existsSync(join(d, 'kx-build-slot')))].join(':');

const TEST = "import { test } from 'bun:test';\ntest('t', () => {});\n";
/** Kills the runner of its shard, which then never says anything. */
const DIES = "import { test } from 'bun:test';\ntest('t', () => void process.kill(process.ppid, 'SIGKILL'));\n";
/** One of the rule files: it runs in the stage before the others. */
const RULE = 'conductor/test/plans.test.ts';

let n = 0;
/** A repository with these tests, each in a shard of its own, and check.ts in it. */
function bench(tests: Record<string, string>) {
    const dir = join(root, `run-${n++}`);
    const home = join(dir, 'repo');
    const proc = join(dir, 'proc');
    write(join(proc, 'meminfo'), 'MemAvailable: 30000000 kB\n');
    write(join(proc, 'stat'), 'cpu  1 1 1 1000000 1 1 1\n');
    write(join(home, '.gitignore'), '.durable-state/\n');
    write(join(home, 'package.json'), JSON.stringify({ scripts: { 'fmt:check': 'bun ok.ts', lint: 'bun ok.ts' } }));
    write(join(home, 'ok.ts'), '');
    write(join(home, 'conductor/tools/typecheck.ts'), '');
    for (const [file, text] of Object.entries(tests)) {
        write(join(home, file), text);
        write(
            join(dir, 'figures', `${file.replaceAll('/', '__')}.json`),
            JSON.stringify({ test: file, at: '', seconds: 30, peakMb: 200 }),
        );
    }
    const git = gitIn(home);
    git('init', '-q', '-b', 'main');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('add', '-A');
    git('commit', '-qm', 'start');

    const check = async (args: string[], more: Record<string, string> = {}) => {
        // this test runs in the queue itself: the check is to stand in one of its own
        const { RS_ONETEST_HELD: _, KX_BUILD_SLOT_HELD: __, RS_CHECKS_DIR: ___, ...env } = process.env;
        const run = Bun.spawn([process.execPath, join(REPO_ROOT, 'conductor/tools/check.ts'), ...args], {
            cwd: home,
            env: {
                ...env,
                PATH,
                RS_ONETEST_DIR: join(dir, 'queue'),
                RS_ONETEST_PROC: proc,
                RS_TEST_FIGURES_DIR: join(dir, 'figures'),
                ONETEST_MEMORY: 'none',
                ONETEST_DISK: '10240',
                ...more,
            },
            stdout: 'pipe',
            stderr: 'pipe',
        });
        const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
        return { code: await run.exited, said: out + err };
    };
    const checks = join(home, '.durable-state/checks');
    const records = () => (existsSync(checks) ? readdirSync(checks).filter(f => f.endsWith('.json')) : []);
    const record = () => JSON.parse(readFileSync(join(checks, records()[0]!), 'utf8'));
    return { check, records, record };
}

/** The one line a refused check says of it. */
const refused = (said: string) => said.split('\n').filter(l => /did not start|does not start/.test(l));
const LINE =
    'check: nothing is kept, a job did not start: 1 MB free on the disk of the repo, a job needs 10240 (ONETEST_DISK)';
const A = 'conductor/test/lib/a.test.ts';
const B = 'conductor/test/lib/b.test.ts';

describe('check.ts when the queue refuses a job', () => {
    sideBySide('one shard among good ones: not run, one line, nothing on record; then it passes', async () => {
        const { check, records } = bench({ [A]: TEST, [B]: TEST });
        const run = await check(['HEAD'], { FULL_FOR: 'b.test.ts' });
        expect(refused(run.said)).toEqual([LINE]);
        expect(run.code).toBe(2);
        expect(records()).toEqual([]);
        const next = await check(['HEAD']);
        expect(next.said).toContain('passed');
        expect(next.code).toBe(0);
    });

    sideBySide('every shard: one line, nothing on record', async () => {
        const { check, records } = bench({ [A]: TEST, [B]: TEST });
        const run = await check(['.', '--files', A, B], { FULL_FOR: '.test.ts' });
        expect(refused(run.said)).toEqual([LINE]);
        expect(run.code).toBe(2);
        expect(records()).toEqual([]);
    });

    sideBySide('a shard of the rules, and the type check: the same', async () => {
        const { check, records } = bench({ [RULE]: TEST, [A]: TEST });
        for (const full of ['plans.test.ts', 'check-types']) {
            const run = await check(['HEAD'], { FULL_FOR: full });
            expect(refused(run.said)).toEqual([LINE]);
            expect(run.said).not.toContain('a rule is red');
            expect(run.code).toBe(2);
        }
        expect(records()).toEqual([]);
    });

    sideBySide('a shard that dies is red, on record', async () => {
        const { check, record } = bench({ [A]: TEST, [B]: DIES });
        const run = await check(['HEAD']);
        expect(run.said).toContain('its process and the one that ran it were killed');
        expect(run.code).toBe(1);
        expect(record().tests).toEqual({ [A]: 'pass', [B]: 'died' });
    });
});
