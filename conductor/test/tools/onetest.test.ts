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

/** The PATH without kx-build-slot, and with the awk that older copies of the script ask for the memory. */
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'awk'), `#!${Bun.which('bash')}\necho 1000\n`, { mode: 0o755 });
const PATH = [bin, ...process.env.PATH!.split(':').filter(d => !existsSync(join(d, 'kx-build-slot')))].join(':');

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
    /** What a command run through the script reads in BUN_JSC_forceRAMSize. */
    const told = async (words: string[], more?: Record<string, string>) => {
        const run = start([SCRIPT, 'x', 'bash', '-c', 'echo "${BUN_JSC_forceRAMSize:-none}" #', ...words], more);
        return (await new Response(run.stdout).text()).trim();
    };
    /** Runs until the test writes `go-<name>`. */
    const busy = (name: string, more: Record<string, string>, script = SCRIPT) =>
        start(
            [
                script,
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
    return { dir, start, queue, tickets, log, holder, scoped, told, busy, go, idle, end, tool, env };
}

describe('onetest.sh', () => {
    sideBySide('a `bun test` that names its files is taken for what they took before', async () => {
        const { dir, start } = bench();
        const figures = join(dir, 'figures');
        mkdirSync(figures);
        const took = (file: string, peakMb: number) =>
            writeFileSync(
                join(figures, file.replaceAll('/', '__') + '.json'),
                JSON.stringify({ test: file, seconds: 1, peakMb }),
            );
        took('a/one.test.ts', 300);
        took('a/two.test.ts', 700);
        took('a/big.test.ts', 4000);
        const taken = async (...words: string[]) => {
            const more = { RS_TEST_FIGURES_DIR: figures, RS_ONETEST_PROC: machine(join(dir, 'proc'), 30_000) };
            const run = start([SCRIPT, 'x', 'bash', '-c', `cat ${dir}/rs-onetest/beside/* #`, ...words], more);
            return (await new Response(run.stdout).text()).split('\n')[0]!.split(' ')[1];
        };
        expect(await taken('bun', 'test', './a/one.test.ts', 'a/two.test.ts')).toBe('1000');
        expect(await taken(`cd /x && bun test a/one.test.ts`)).toBe('500');
        expect(await taken('bun', 'test', 'a/new.test.ts')).toBe('1600');
        expect(await taken('bun', 'test', 'a/big.test.ts')).toBe('4200');
        expect(await taken('bun', 'test', 'a/big.test.ts', 'a/one.test.ts')).toBe('4200');
        expect(await taken('bun', 'test', 'conductor')).toBe('2500');
        expect(await taken('bun', 'read.ts', 'a/one.test.ts')).toBe('2500');
        expect(await taken('bun', 'conductor/tools/typecheck.ts')).toBe('1700');
    });

    sideBySide(
        "a `bun test` is told the machine has less memory, unless its caller has said how much; a type check isn't",
        async () => {
            const { told } = bench();
            expect(await told(['bun', 'test', 'a.test.ts'])).toBe('500000000');
            expect(await told(['bun', 'test', 'a.test.ts'], { BUN_JSC_forceRAMSize: '5000' })).toBe('5000');
            expect(await told(['bun', 'conductor/tools/typecheck.ts'])).toBe('none');
        },
    );

    sideBySide('short of disk no job starts, and it names the biggest scratch folders', async () => {
        const { dir, queue, tickets, log } = bench();
        const scratch = join(dir, 'scratch');
        for (const [name, kb] of [
            ['small', 8],
            ['big', 4000],
            ['middle', 900],
            ['less', 100],
        ] as const) {
            mkdirSync(join(scratch, name), { recursive: true });
            writeFileSync(join(scratch, name, 'f'), Buffer.alloc(kb * 1024, 1));
        }
        // more than any disk has
        const run = queue('t', `echo ran >>${dir}/log`, { ONETEST_DISK: '999999999', RS_SCRATCH_DIR: scratch });
        const said = await new Response(run.stderr).text();
        expect(await run.exited).toBe(75);
        expect(said).toMatch(/t does not start: \d+ MB free on the disk of the repo, a job needs 999999999/);
        expect([...said.matchAll(/scratch\/(\w+)\//g)].map(m => m[1])).toEqual(['big', 'middle', 'less']);
        expect(log()).toEqual([]);
        expect(tickets()).toEqual([]);
        // a job inside one that runs goes on
        const inner = { ONETEST_DISK: '999999999', RS_ONETEST_HELD: '1' };
        expect(await queue('inner', 'exit 4', inner).exited).toBe(4);
        expect(await queue('off', 'exit 5', { ONETEST_DISK: 'none' }).exited).toBe(5);
    });

    sideBySide('without kx-build-slot it runs the command, and gives its exit code', async () => {
        const { queue, tickets } = bench();
        const run = queue('t', 'echo ran; exit 3');
        expect(await new Response(run.stdout).text()).toBe('ran\n');
        expect(await run.exited).toBe(3);
        expect(tickets()).toEqual([]);
    });

    sideBySide('one that waits is not broken by an edit of the script', async () => {
        const { dir, start, tickets, holder } = bench();
        const held = await holder();
        const copy = join(dir, 'copy.sh');
        writeFileSync(copy, readFileSync(SCRIPT, 'utf8'), { mode: 0o755 });
        const run = start([copy, 't', 'bash', '-c', 'echo ran; exit 3']);
        await until('it waits', () => tickets().length === 1);
        writeFileSync(copy, `${'if (\n'.repeat(3000)}`);
        held.go();
        expect(await new Response(run.stdout).text()).toBe('ran\n');
        expect(await run.exited).toBe(3);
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
            const group = spawn(SCRIPT, ['t', 'bash', '-c', `echo on >>${dir}/log; sleep 3; echo late >>${dir}/log`], {
                env: env(scoped()),
                detached: true,
                stdio: 'ignore',
            });
            const ended = new Promise<number | null>(done => group.on('exit', done));
            await until('it runs', () => log().includes('on'));
            process.kill(-group.pid!, 'SIGTERM');
            expect(await ended).toBe(143);
            await Bun.sleep(3_200);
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
        'a second one only with 3 cores idle, each one just started taken off; never more than four',
        async () => {
            const { dir, tickets, log, holder, busy, idle, end } = bench();
            const held = await holder({ ONETEST_NEED: '0' });
            const more = { RS_ONETEST_PROC: machine(join(dir, 'proc'), 30_000), ONETEST_NEED: '500' };
            idle(3);
            const runs: Record<string, Bun.Subprocess> = { a: busy('a', more) };
            await until('one runs', () => log().includes('a'));
            for (const name of ['b', 'c', 'd', 'e']) runs[name] = busy(name, more);
            await until('the others wait', () => tickets().length === 4);
            await Bun.sleep(1_500);
            expect(log()).toEqual(['holder', 'a']);
            // the holder and the first have just started
            idle(5);
            await until('one more runs', () => log().length === 3);
            await Bun.sleep(1_500);
            expect(log().length).toBe(3);
            idle(16);
            await until('two more run', () => log().length === 5);
            await Bun.sleep(1_500);
            expect(log().length).toBe(5);
            held.go();
            expect(await held.run.exited).toBe(0);
            await end(runs);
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

    sideBySide(
        'older copies of the script stand in the same queue: each keeps its place and its lock',
        async () => {
            const { dir, tickets, log, busy, go, end } = bench();
            const before = Bun.spawnSync(['git', 'show', '5b80ddec4:conductor/tools/onetest.sh'], { cwd: TOOLS });
            if (before.exitCode !== 0) throw new Error('the copy of 5b80ddec4 is not in this repository');
            const old = join(dir, 'old.sh');
            writeFileSync(old, before.stdout, { mode: 0o755 });
            // an old one holds the queue; a new one waits, with an old one behind it, and goes first
            const oldRun = busy('old', {}, old);
            await until('the old one runs', () => log().includes('old'));
            const RS_ONETEST_PROC = machine(join(dir, 'proc-new'), 1000);
            const waits = busy('new', { RS_ONETEST_PROC });
            await until('the new one waits', () => tickets().length === 1);
            const oldNext = busy('oldNext', {}, old);
            await until('the next old one waits', () => tickets().length === 2);
            // a new one that runs beside the queue takes nobody's place
            const beside = busy('beside', { RS_ONETEST_PROC: machine(join(dir, 'proc'), 5000), ONETEST_NEED: '1000' });
            await until('it runs beside', () => log().includes('beside'));
            expect(log()).toEqual(['old', 'beside']);
            machine(RS_ONETEST_PROC, 9000);
            go('old');
            await until('the new one runs', () => log().includes('new'));
            await Bun.sleep(1_500);
            expect(log()).toEqual(['old', 'beside', 'new']);
            go('new');
            await until('the next old one runs', () => log().includes('oldNext'));
            await end({ oldRun, waits, oldNext, beside });
        },
        30_000,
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
            await Bun.sleep(2_200);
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
            const run = busy('first', { RS_ONETEST_PROC, ONETEST_NEED: '2000', RS_ONETEST_PATIENCE: '4' });
            await Bun.sleep(6_000);
            expect(log()).toEqual([]);
            machine(RS_ONETEST_PROC, 4100);
            await until('it runs', () => log().includes('first'));
            await end({ first: run });
        },
        20_000,
    );

    sideBySide(
        'after long waiting nobody takes the room it waits for, but not for ever',
        async () => {
            const { dir, tickets, log, busy, idle, end } = bench();
            const RS_ONETEST_PROC = machine(join(dir, 'proc'), 5600);
            const run = busy('first', { RS_ONETEST_PROC, ONETEST_NEED: '3500', RS_ONETEST_PATIENCE: '6' });
            await until('it waits', () => tickets().length === 1);
            const other = busy('other', { RS_ONETEST_PROC, ONETEST_NEED: '1000' });
            await until('another runs', () => log().includes('other'));
            await until('it is its turn alone', () =>
                readFileSync(join(dir, 'rs-onetest/waits'), 'utf8').includes('held'),
            );
            const small = busy('small', { RS_ONETEST_PROC, ONETEST_NEED: '500' });
            await Bun.sleep(1_500);
            expect(log()).toEqual(['other']);
            idle(8);
            await until('others may pass again', () => log().includes('small'));
            machine(RS_ONETEST_PROC, 9000);
            await until('it runs', () => log().includes('first'));
            await end({ first: run, small, other });
            expect(existsSync(join(dir, 'rs-onetest/waits'))).toBe(false);
        },
        30_000,
    );

    sideBySide(
        'it stops nobody when the jobs beside have not the memory it lacks',
        async () => {
            const { dir, tickets, log, busy, end } = bench();
            const RS_ONETEST_PROC = machine(join(dir, 'proc'), 5500);
            const run = busy('first', { RS_ONETEST_PROC, ONETEST_NEED: '4000', RS_ONETEST_PATIENCE: '4' });
            await until('it waits', () => tickets().length === 1);
            await Bun.sleep(4_500);
            const small = busy('small', { RS_ONETEST_PROC, ONETEST_NEED: '500' });
            await Bun.sleep(1_200);
            expect(log()).toEqual(['small']);
            machine(RS_ONETEST_PROC, 9000);
            await end({ first: run, small });
        },
        30_000,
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
                `${readFileSync(file, 'utf8')}\nawait Bun.sleep(4_000);\nrequire('node:fs').appendFileSync('${dir}/log', 'late\\n');`,
            );
            const run = start([bun, file]);
            await until('the run is on', () => log().includes('tool'));
            run.kill('SIGTERM');
            await run.exited;
            expect(await queue('next', `echo next >>${dir}/log`).exited).toBe(0);
            await Bun.sleep(4_500);
            expect(log()).toEqual(['tool', 'next']);
        },
        20_000,
    );

    sideBySide(
        'in a build slot it goes on at once; else it runs in its turn',
        async () => {
            const { start, log, holder, tool } = bench();
            const held = await holder();
            expect(await start(tool(), { KX_BUILD_SLOT_HELD: '1' }).exited).toBe(0);
            expect(log()).toEqual(['holder', 'tool']);
            const second = start(tool());
            held.go();
            expect(await second.exited).toBe(0);
            expect(log()).toEqual(['holder', 'tool', 'tool']);
        },
        20_000,
    );
});
