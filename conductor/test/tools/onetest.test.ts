// The queue of the machine's heavy commands (tools/onetest.sh, tools/lib/one-test.ts), on locks of its own.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TOOLS = join(import.meta.dir, '../../tools');
const SCRIPT = join(TOOLS, 'onetest.sh');
const root = mkdtempSync(join(tmpdir(), 'onetest-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** The PATH without kx-build-slot, and with an awk that says memory is short: one command at a time. */
const bin = join(root, 'bin');
mkdirSync(bin);
writeFileSync(join(bin, 'awk'), `#!${Bun.which('bash')}\necho 1000\n`, { mode: 0o755 });
const PATH = [bin, ...process.env.PATH!.split(':').filter(d => !existsSync(join(d, 'kx-build-slot')))].join(':');

let dir = '';
let n = 0;
beforeEach(() => {
    dir = join(root, `run-${n++}`);
    mkdirSync(dir);
});
const env = (more: Record<string, string> = {}) => ({ HOME: process.env.HOME!, PATH, XDG_RUNTIME_DIR: dir, ...more });
const start = (command: string[], more?: Record<string, string>) =>
    Bun.spawn(command, { env: env(more), stdout: 'pipe', stderr: 'pipe' });
const queue = (label: string, command: string, more?: Record<string, string>) =>
    start([SCRIPT, label, 'bash', '-c', command], more);
const tickets = () =>
    existsSync(join(dir, 'rs-onetest/onetest.queue')) ? readdirSync(join(dir, 'rs-onetest/onetest.queue')) : [];
async function until(what: string, holds: () => boolean): Promise<void> {
    for (let i = 0; i < 200; i++) {
        if (holds()) return;
        await Bun.sleep(25);
    }
    throw new Error(`never: ${what}`);
}
const log = () => (existsSync(join(dir, 'log')) ? readFileSync(join(dir, 'log'), 'utf8').trim().split('\n') : []);
/** Holds the queue until the test writes `go`, or its folder is removed at the end. */
async function holder() {
    const run = queue(
        'holder',
        `echo holder >>${dir}/log; while [ -d ${dir} ] && [ ! -e ${dir}/go ]; do sleep 0.05; done`,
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
const works = Bun.spawnSync(['bash', '-c', 'systemd-run --user --scope -q -p MemoryMax=1G true']).exitCode === 0;

describe('onetest.sh', () => {
    test('without kx-build-slot it runs the command, and gives its exit code', async () => {
        const run = queue('t', 'echo ran; exit 3');
        expect(await new Response(run.stdout).text()).toBe('ran\n');
        expect(await run.exited).toBe(3);
        expect(tickets()).toEqual([]);
    });

    test('without systemd it runs the command without a limit, and says so', async () => {
        const run = queue('t', 'cat /proc/self/oom_score_adj; exit 3');
        expect(await new Response(run.stderr).text()).toContain('no memory limit');
        expect(Number(await new Response(run.stdout).text())).toBeGreaterThanOrEqual(800);
        expect(await run.exited).toBe(3);
        expect(await new Response(queue('t', '', { ONETEST_MEMORY: 'none' }).stderr).text()).toBe('');
    });

    test.skipIf(!works)(
        'over the limit the biggest process is killed, and the one that started it goes on',
        async () => {
            const eat = `${process.execPath} -e 'const a = []; for (;;) a.push(new Uint8Array(1e7).fill(1))'`;
            const run = queue('t', `${eat}; echo "child $?"; exit 5`, scoped({ ONETEST_MEMORY: '300M' }));
            expect(await new Response(run.stdout).text()).toBe('child 137\n');
            expect(await run.exited).toBe(5);
        },
    );

    test.skipIf(!works)(
        'with the limit, arguments, exit codes and signals come through as without',
        async () => {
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

    test('inside the queue or a build slot it runs at once, the queue held or not', async () => {
        const held = await holder();
        // the command is told that it has its turn, or a check.ts in a build slot would queue itself for ever
        for (const inside of ['RS_ONETEST_HELD', 'KX_BUILD_SLOT_HELD'])
            expect(await queue('inner', 'exit $((RS_ONETEST_HELD + 3))', { [inside]: '1' }).exited).toBe(4);
        held.go();
        expect(await held.run.exited).toBe(0);
    });

    test('first come, first served, but ONETEST_FIRST before the rest; a killed waiter holds nobody up', async () => {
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
    }, 20_000);
});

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

describe('inTurn', () => {
    test('killed while it waits, by any signal, its queued run never starts', async () => {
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
    }, 20_000);

    test('killed while its run is on, it takes the run along and frees the queue', async () => {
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
    }, 20_000);

    test('in a build slot it goes on at once; else it runs in its turn', async () => {
        const held = await holder();
        expect(await start(tool(), { KX_BUILD_SLOT_HELD: '1' }).exited).toBe(0);
        expect(log()).toEqual(['holder', 'tool']);
        const second = start(tool());
        held.go();
        expect(await second.exited).toBe(0);
        expect(log()).toEqual(['holder', 'tool', 'tool']);
    }, 20_000);
});
