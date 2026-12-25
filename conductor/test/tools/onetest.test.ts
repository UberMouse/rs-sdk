// The queue of the machine's heavy commands (tools/onetest.sh, tools/lib/one-test.ts), on locks of its own.
import { afterAll, describe, expect } from 'bun:test';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sideBySide } from '../side-by-side';

const TOOLS = join(import.meta.dir, '../../tools');
const SCRIPT = join(TOOLS, 'onetest.sh');
const root = mkdtempSync(join(tmpdir(), 'onetest-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** The memory the script sees; unless a test says otherwise there is room for one command of 2,500 MB at a time. */
const machine = (at: string, availableMb: number): string => {
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, 'meminfo'), `MemTotal: 34000000 kB\nMemAvailable: ${availableMb * 1024} kB\n`);
    writeFileSync(join(at, 'stat'), 'cpu  1 1 1 1000000 1 1 1\n');
    return at;
};
const SHORT = machine(join(root, 'short'), 5600);

/** The PATH without kx-build-slot. */
const PATH = process.env
    .PATH!.split(':')
    .filter(d => !existsSync(join(d, 'kx-build-slot')))
    .join(':');

async function until(what: string, holds: () => boolean): Promise<void> {
    for (let i = 0; i < 400; i++) {
        if (holds()) return;
        await Bun.sleep(25);
    }
    throw new Error(`never: ${what}`);
}

const works = Bun.spawnSync(['bash', '-c', 'systemd-run --user --scope -q -p MemoryMax=1G true']).exitCode === 0;

let n = 0;
/** A queue in a folder of its own, so that the tests, which mostly wait, run side by side. */
function bench() {
    const dir = join(root, `run-${n++}`);
    mkdirSync(dir);
    const env = (more: Record<string, string> = {}) => ({
        HOME: process.env.HOME!,
        PATH,
        XDG_RUNTIME_DIR: dir,
        RS_ONETEST_PROC: SHORT,
        // the real disk says nothing about the queue
        ONETEST_DISK: '0',
        ...more,
    });
    const start = (command: string[], more?: Record<string, string>) =>
        Bun.spawn(command, { env: env(more), stdout: 'pipe', stderr: 'pipe' });
    const queue = (label: string, command: string, more?: Record<string, string>) =>
        start([SCRIPT, label, 'bash', '-c', command], more);
    const tickets = () =>
        existsSync(join(dir, 'rs-onetest/onetest.queue')) ? readdirSync(join(dir, 'rs-onetest/onetest.queue')) : [];
    const log = () => (existsSync(join(dir, 'log')) ? readFileSync(join(dir, 'log'), 'utf8').trim().split('\n') : []);
    /** Holds the queue until the test writes `go`, or its folder is removed at the end. */
    async function holder(more?: Record<string, string>) {
        const run = queue(
            'holder',
            `echo holder >>${dir}/log; while [ -d ${dir} ] && [ ! -e ${dir}/go ]; do sleep 0.05; done`,
            more,
        );
        await until('the holder runs', () => log().includes('holder'));
        return { run, go: () => writeFileSync(join(dir, 'go'), '') };
    }
    // the user's systemd is found by XDG_RUNTIME_DIR, so the queue's folder is named by itself
    const scoped = (more: Record<string, string> = {}) => ({
        XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? '',
        RS_ONETEST_DIR: join(dir, 'rs-onetest'),
        ...more,
    });
    /** Runs until the test writes `go-<name>`. */
    const busy = (name: string, more: Record<string, string>) =>
        start(
            [
                SCRIPT,
                name,
                'bash',
                '-c',
                `echo ${name} >>${dir}/log; while [ -d ${dir} ] && [ ! -e ${dir}/go-${name} ]; do sleep 0.05; done`,
            ],
            more,
        );
    const go = (name: string) => writeFileSync(join(dir, `go-${name}`), '');
    /** Says that so many cores were idle for the last 15 seconds. */
    const idle = (cores: number) =>
        writeFileSync(
            join(dir, 'rs-onetest/cpu'),
            `${(Date.now() - 15_000) * 1000} ${1_000_000 - (cores + 0.5) * 1500}\n`,
        );
    const end = async (runs: Record<string, Bun.Subprocess>) => {
        for (const name in runs) go(name);
        for (const run of Object.values(runs)) expect(await run.exited).toBe(0);
        expect(tickets()).toEqual([]);
        expect(readdirSync(join(dir, 'rs-onetest/beside'))).toEqual([]);
    };
    /** A command that waits its turn by itself. */
    const tool = () => {
        const file = join(dir, 'tool.ts');
        writeFileSync(
            file,
            `import { inTurn } from '${join(TOOLS, 'lib/one-test')}';
await inTurn('tool');
require('node:fs').appendFileSync('${dir}/log', 'tool\\n');`,
        );
        return [process.execPath, file];
    };
    return { dir, start, queue, tickets, log, holder, scoped, busy, go, idle, end, tool, env };
}

describe('onetest.sh', () => {
    sideBySide('short of disk no job starts', async () => {
        const { dir, queue, tickets, log } = bench();
        // more than any disk has
        const run = queue('t', `echo ran >>${dir}/log`, { ONETEST_DISK: '999999999', RS_SCRATCH_DIR: dir });
        const said = await new Response(run.stderr).text();
        expect(await run.exited).toBe(75);
        expect(said).toMatch(/t does not start: \d+ MB free on the disk of the repo, a job needs 999999999/);
        expect(log()).toEqual([]);
        expect(tickets()).toEqual([]);
        // a job inside one that runs goes on
        const inner = { ONETEST_DISK: '999999999', RS_ONETEST_HELD: '1' };
        expect(await queue('inner', 'exit 4', inner).exited).toBe(4);
        expect(await queue('off', 'exit 5', { ONETEST_DISK: 'none' }).exited).toBe(5);
    });

    sideBySide('without systemd it runs the command without a limit, and says so', async () => {
        const { queue } = bench();
        const run = queue('t', 'cat /proc/self/oom_score_adj; exit 3');
        expect(await new Response(run.stderr).text()).toContain('no memory limit');
        expect(Number(await new Response(run.stdout).text())).toBeGreaterThanOrEqual(800);
        expect(await run.exited).toBe(3);
        expect(await new Response(queue('t', '', { ONETEST_MEMORY: 'none' }).stderr).text()).toBe('');
    });

    sideBySide.skipIf(!works)(
        'over the limit the biggest process is killed, and the one that started it goes on',
        async () => {
            const { queue, scoped } = bench();
            const eat = `${process.execPath} -e 'const a = []; for (;;) a.push(new Uint8Array(1e7).fill(1))'`;
            const run = queue('t', `${eat}; echo "child $?"; exit 5`, scoped({ ONETEST_MEMORY: '300M' }));
            expect(await new Response(run.stdout).text()).toBe('child 137\n');
            expect(await run.exited).toBe(5);
        },
    );

    sideBySide.skipIf(!works)(
        'with the limit, arguments, exit codes and signals come through as without',
        async () => {
            const { dir, start, queue, log, scoped, env } = bench();
            const run = start([SCRIPT, 't', 'bash', '-c', 'echo "$1"; exit 3', 'x', '$HOME %h'], scoped());
            expect(await new Response(run.stderr).text()).toBe('');
            expect(await new Response(run.stdout).text()).toBe('$HOME %h\n');
            expect(await run.exited).toBe(3);
            expect(await queue('t', 'kill -TERM $$', scoped()).exited).toBe(143);
            expect(await start([SCRIPT, 't', 'no-such-command'], scoped()).exited).toBe(127);
            // a signal to the group, as inTurn sends it
            const group = spawn(SCRIPT, ['t', 'bash', '-c', `echo on >>${dir}/log; sleep 2; echo late >>${dir}/log`], {
                env: env(scoped()),
                detached: true,
                stdio: 'ignore',
            });
            const ended = new Promise<number | null>(done => group.on('exit', done));
            await until('it runs', () => log().includes('on'));
            process.kill(-group.pid!, 'SIGTERM');
            expect(await ended).toBe(143);
            await Bun.sleep(2_200);
            expect(log()).toEqual(['on']);
        },
        20_000,
    );

    sideBySide('inside the queue or a build slot it runs at once, the queue held or not', async () => {
        const { queue, holder } = bench();
        const held = await holder();
        // the command is told that it has its turn, or a check.ts in a build slot would queue itself for ever
        for (const inside of ['RS_ONETEST_HELD', 'KX_BUILD_SLOT_HELD'])
            expect(await queue('inner', 'exit $((RS_ONETEST_HELD + 3))', { [inside]: '1' }).exited).toBe(4);
        held.go();
        expect(await held.run.exited).toBe(0);
    });

    sideBySide(
        'first come, first served, but ONETEST_FIRST before the rest; a killed waiter holds nobody up',
        async () => {
            const { dir, queue, tickets, log, holder } = bench();
            const held = await holder();
            const waiting: Bun.Subprocess[] = [];
            for (const [label, more] of [['dead'], ['a'], ['b'], ['first', { ONETEST_FIRST: '1' }]] as const) {
                waiting.push(queue(label, `echo ${label} >>${dir}/log`, more));
                await until(`${label} waits`, () => tickets().length === waiting.length);
            }
            waiting[0]!.kill('SIGKILL');
            held.go();
            await Promise.all(waiting.map(w => w.exited));
            expect(log()).toEqual(['holder', 'first', 'a', 'b']);
            expect(tickets()).toEqual([]);
        },
        20_000,
    );
});

describe('beside the queue', () => {
    sideBySide(
        'a job starts at once when its need leaves 3 GB, whoever waits before it; a bigger one waits',
        async () => {
            const { dir, tickets, log, holder, busy, idle, end } = bench();
            const held = await holder({ ONETEST_NEED: '0' });
            idle(16);
            const RS_ONETEST_PROC = machine(join(dir, 'proc'), 5000);
            const big = busy('big', { RS_ONETEST_PROC, ONETEST_NEED: '2100' });
            await until('the big one waits', () => tickets().length === 1);
            const small = busy('small', { RS_ONETEST_PROC, ONETEST_NEED: '1200' });
            await until('the small one runs', () => log().includes('small'));
            // 5000 less the 1200 that the first has not taken yet: 900 more do not fit
            const second = busy('second', { RS_ONETEST_PROC, ONETEST_NEED: '900' });
            const third = busy('third', { RS_ONETEST_PROC, ONETEST_NEED: '700' });
            await until('the third one runs', () => log().includes('third'));
            await Bun.sleep(1_500);
            expect(log()).toEqual(['holder', 'small', 'third']);
            held.go();
            expect(await held.run.exited).toBe(0);
            machine(RS_ONETEST_PROC, 12_000);
            await end({ big, small, second, third });
        },
        20_000,
    );

    sideBySide(
        'a job that was killed gives its room back',
        async () => {
            const { dir, log, holder, busy, go, end } = bench();
            const held = await holder({ ONETEST_NEED: '0' });
            const more = { RS_ONETEST_PROC: machine(join(dir, 'proc'), 4000), ONETEST_NEED: '1000' };
            const dead = busy('dead', more);
            await until('it runs', () => log().includes('dead'));
            dead.kill('SIGKILL');
            const next = busy('next', more);
            await until('the next one runs', () => log().includes('next'));
            go('dead');
            held.go();
            expect(await held.run.exited).toBe(0);
            await end({ next });
        },
        20_000,
    );
});

describe('the first of the queue', () => {
    sideBySide(
        'waits until its need leaves 3 GB, ONETEST_FIRST or not, and one that fits runs meanwhile',
        async () => {
            const { dir, tickets, log, busy, go, end } = bench();
            const RS_ONETEST_PROC = machine(join(dir, 'proc'), 4900);
            const first = busy('first', { RS_ONETEST_PROC, ONETEST_NEED: '2000' });
            await until('it waits', () => tickets().length === 1);
            const before = busy('before', { RS_ONETEST_PROC, ONETEST_NEED: '2000', ONETEST_FIRST: '1' });
            await until('both wait', () => tickets().length === 2);
            const small = busy('small', { RS_ONETEST_PROC, ONETEST_NEED: '500' });
            await until('the small one runs', () => log().includes('small'));
            await Bun.sleep(1_500);
            expect(log()).toEqual(['small']);
            // the small one has taken nothing of its 500 yet
            machine(RS_ONETEST_PROC, 5500);
            await until('the one with ONETEST_FIRST runs', () => log().includes('before'));
            await Bun.sleep(1_500);
            expect(log()).toEqual(['small', 'before']);
            go('before');
            await end({ first, before, small });
            expect(await new Response(first.stderr).text()).toContain(
                'first is the first of the queue and waits for memory: 4900 MB free, it needs 2000 and must leave 3000 (0 min',
            );
        },
        20_000,
    );

    sideBySide(
        'after long waiting it starts when it leaves 2 GB, never below',
        async () => {
            const { dir, log, busy, end } = bench();
            const RS_ONETEST_PROC = machine(join(dir, 'proc'), 3900);
            const run = busy('first', { RS_ONETEST_PROC, ONETEST_NEED: '2000', RS_ONETEST_PATIENCE: '1' });
            await Bun.sleep(3_000);
            expect(log()).toEqual([]);
            machine(RS_ONETEST_PROC, 4100);
            await until('it runs', () => log().includes('first'));
            await end({ first: run });
        },
        20_000,
    );
});

describe('inTurn', () => {
    sideBySide(
        'killed while it waits, by any signal, its queued run never starts',
        async () => {
            const { start, tickets, log, holder, tool } = bench();
            const held = await holder();
            for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
                const run = start(tool());
                await until('the tool waits', () => tickets().length === 1);
                run.kill(signal);
                await run.exited;
                await until('its ticket is gone', () => tickets().length === 0);
            }
            held.go();
            await held.run.exited;
            await Bun.sleep(300);
            expect(log()).toEqual(['holder']);
        },
        20_000,
    );

    sideBySide(
        'killed while its run is on, it takes the run along and frees the queue',
        async () => {
            const { dir, start, queue, log, tool } = bench();
            const [bun, file] = tool() as [string, string];
            writeFileSync(
                file,
                `${readFileSync(file, 'utf8')}\nawait Bun.sleep(2_000);\nrequire('node:fs').appendFileSync('${dir}/log', 'late\\n');`,
            );
            const run = start([bun, file]);
            await until('the run is on', () => log().includes('tool'));
            run.kill('SIGTERM');
            await run.exited;
            expect(await queue('next', `echo next >>${dir}/log`).exited).toBe(0);
            await Bun.sleep(2_500);
            expect(log()).toEqual(['tool', 'next']);
        },
        20_000,
    );
});
