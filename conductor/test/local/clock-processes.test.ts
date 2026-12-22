import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileStamp } from '../../lib/stamp';
import { tickRateFields } from '../../lib/tick-rate';
import { setWallClock } from '../../local/clock/info';
import { letTimePass, processAlive } from '../../local/clock/join';
import { CLOCK_BYTES, initClock, LockstepClock, readClock, type Role } from '../../local/clock/lockstep';
import { engineOnClock } from '../../local/clock/stack';

const PRELOAD = join(import.meta.dir, '../../local/clock/preload.ts');
const PEER = join(import.meta.dir, '../fixtures/clock-peer.ts');

const cleanups: (() => void)[] = [];
afterEach(() => {
    for (const c of cleanups.splice(0)) c();
});

/** A clock file and real processes on it; the test is the tool that lets time pass. */
function stack(ticks: number) {
    const dir = mkdtempSync(join(tmpdir(), 'clock-'));
    cleanups.push(() => rmSync(dir, { recursive: true }));
    const file = join(dir, 'clock');
    const bytes = new Uint8Array(CLOCK_BYTES);
    initClock(bytes.buffer, 1_800_000_000_000, { speed: Infinity, toolSpeed: Infinity });
    writeFileSync(file, bytes);
    const probe = Bun.serve({ port: 0, fetch: () => new Response() });
    const port = probe.port!;
    probe.stop(true);
    const start = (role: Role) => {
        const proc = Bun.spawn([process.execPath, '--preload', PRELOAD, PEER, role, String(port), String(ticks)], {
            env: { ...process.env, FAST_CLOCK: file, CLOCK_ROLE: role },
            stdout: 'pipe',
            stderr: 'inherit',
        });
        cleanups.push(() => proc.kill('SIGKILL'));
        return proc;
    };
    const status = async () => readClock((await Bun.file(file).bytes()).slice().buffer)!;
    const until = async (seen: (s: Awaited<ReturnType<typeof status>>) => boolean) => {
        while (!seen(await status())) await Bun.sleep(5);
    };
    return { file, port, start, status, until };
}

describe('processes on one clock', () => {
    test('a killed child its parent has not collected counts as dead', () => {
        const child = Bun.spawn(['sleep', '100']);
        expect(processAlive(child.pid)).toBe(true);
        child.kill('SIGKILL');
        // No await: this process cannot collect the child while it is in here, as when it waits for the lock.
        for (const end = performance.now() + 5_000; processAlive(child.pid) && performance.now() < end;);
        expect(processAlive(child.pid)).toBe(false);
    });

    test('a reply is never late by the real time anyone took', async () => {
        const { file, port, start } = stack(150);
        const engine = start('engine');
        while (!(await fetch(`http://localhost:${port}`).catch(() => null))) await Bun.sleep(20);
        start('client');
        cleanups.push(letTimePass(file));
        const out = (await new Response(engine.stdout).text()).trim().split('\n').at(-1)!;
        const { replies, virtualMs } = JSON.parse(out) as { replies: number[]; virtualMs: number };
        expect(replies.length).toBe(150);
        // The next turn of the client's loop, the same on every tick: one that lost real time would be a turn later.
        expect(replies[0]).toBeLessThanOrEqual(20);
        expect(new Set(replies).size).toBe(1);
        expect(virtualMs).toBeGreaterThanOrEqual(150 * 400);
    }, 30_000);

    test('stands still with nobody to drive it, and a killed process does not hold it', async () => {
        const { file, port, start, status, until } = stack(1_000_000);
        const engine = start('engine');
        while (!(await fetch(`http://localhost:${port}`).catch(() => null))) await Bun.sleep(20);
        const client = start('client');
        await until(s => s.procs.length === 2);
        const { now } = await status();
        await Bun.sleep(700);
        expect((await status()).now).toBe(now);

        const done = letTimePass(file);
        await until(s => s.now > now + 4_000);
        client.kill('SIGKILL');
        await client.exited;
        await until(s => s.procs.length === 2); // the engine and this test
        // A wake-up on its way to a killed process must not take its sender along.
        for (let i = 0; i < 8; i++) {
            const next = start('client');
            await until(s => s.procs.length === 3 && s.procs.some(p => p.pid === next.pid && !p.busy));
            next.kill('SIGKILL');
            await next.exited;
            await until(s => s.procs.length === 2);
        }
        expect(engine.exitCode).toBeNull();
        const at = (await status()).now;
        await until(s => s.now > at + 4_000);

        done();
        await Bun.sleep(100);
        const frozen = (await status()).now;
        await Bun.sleep(700);
        expect((await status()).now).toBe(frozen);
    }, 30_000);
});

describe('what tools see of a clock', () => {
    test('file names are stamped in real time on a fast stack', () => {
        setWallClock(() => Date.parse('2020-01-02T03:04:05.006Z'));
        cleanups.push(() => setWallClock(undefined));
        expect(fileStamp()).toBe('2020-01-02T03-04-05-006Z');
    });

    test('a clock is a stack’s only while its engine lives, and a run’s rate keeps it', () => {
        const dir = mkdtempSync(join(tmpdir(), 'clock-'));
        cleanups.push(() => rmSync(dir, { recursive: true }));
        const file = join(dir, 'clock');
        const bytes = new Uint8Array(CLOCK_BYTES);
        initClock(bytes.buffer, 0, { speed: Infinity, toolSpeed: Infinity });
        const host = { alive: () => true, wake: () => {}, realNow: () => 0 };
        const engine = (pid: number) => new LockstepClock(bytes.buffer, { pid, port: 0, role: 'engine' }, host);
        const dead = engine(2 ** 22 + 1); // over the kernel's largest pid
        writeFileSync(file, bytes);
        expect(engineOnClock(file)).toBe(false);
        dead.leave();
        engine(process.pid);
        writeFileSync(file, bytes);
        expect(engineOnClock(file)).toBe(true);

        const clock = { speed: null, slow: { steps: 0, longestMs: 0 } };
        expect(tickRateFields({ tickMs: 400, clock })).toEqual({ tickMs: 400, clock });
    });
});
