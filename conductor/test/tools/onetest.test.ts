// The queue of the machine's heavy commands (tools/onetest.sh, tools/lib/one-test.ts), on locks of its own.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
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

describe('onetest.sh', () => {
    test('without kx-build-slot it runs the command, and gives its exit code', async () => {
        const run = queue('t', 'echo ran; exit 3');
        expect(await new Response(run.stdout).text()).toBe('ran\n');
        expect(await run.exited).toBe(3);
        expect(tickets()).toEqual([]);
    });

    test('inside the queue or a build slot it runs at once, the queue held or not', async () => {
        const held = await holder();
        for (const inside of ['RS_ONETEST_HELD', 'KX_BUILD_SLOT_HELD'])
            expect(await queue('inner', 'exit 4', { [inside]: '1' }).exited).toBe(4);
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
