// The client that answers on arrival, wired as it runs: the real session loop, stream and gateway runner, between a game
// server and a gateway that only this file speaks for.
//
// Needs the interface archive; set LITE_TEST_ORIGIN to point elsewhere. Skips if the server is unreachable.

import { afterEach, beforeAll, describe, expect, spyOn, test as bunTest } from 'bun:test';
import type { ServerWebSocket } from 'bun';

import './dom-shim.js';

import ClientStream from '#/io/ClientStream.js';
import { ServerProt } from '#/io/ServerProt.js';

import { loadCache } from './cache.js';
import { GameConnection } from './net/GameConnection.js';
import { LiteGatewayRunner } from './runner.js';
import { startSession, type SessionEnd, type SessionOptions } from './session.js';

const ORIGIN = process.env.LITE_TEST_ORIGIN ?? 'http://localhost:8888';
const CACHE_DIR = process.env.LITE_TEST_CACHE ?? '/tmp/rs-sdk-lite-test-cache';

let available = false;
const cleanup: (() => void)[] = [];

beforeAll(async () => {
    try {
        await loadCache({ origin: ORIGIN, cacheDir: CACHE_DIR, quiet: true });
        available = true;
    } catch {
        available = false;
    }
});

afterEach(() => {
    for (const f of cleanup.splice(0).reverse()) f();
});

const test = (name: string, fn: () => Promise<void>): void =>
    bunTest(
        name,
        async () => {
            if (!available) {
                console.warn('skipped: no server to load the interface archive from');
                return;
            }
            await fn();
        },
        15_000
    );

/** PLAYER_INFO moving nobody, and the shortest packet that follows one in a tick. */
const PLAYER_INFO = [ServerProt.PLAYER_INFO, 0, 2, 0, 0];
const energy = (n: number): number[] => [ServerProt.UPDATE_RUNENERGY, n];

/** A server that takes one websocket and notes when each message came and how long it was. */
async function listen() {
    const got: { at: number; bytes: number; text: string }[] = [];
    let opened!: (ws: ServerWebSocket<unknown>) => void;
    const peer = new Promise<ServerWebSocket<unknown>>(r => (opened = r));
    const server = Bun.serve({
        port: 0,
        fetch: (req, s) => (s.upgrade(req) ? undefined : new Response('x')),
        websocket: {
            open: ws => opened(ws),
            message: (_, m) => void got.push({ at: performance.now(), bytes: m.length, text: String(m) })
        }
    });
    cleanup.push(() => void server.stop(true));
    return { port: server.port!, got, peer };
}

async function play(opts: Partial<SessionOptions> = {}) {
    const game = await listen();
    const connect = spyOn(GameConnection, 'connect').mockImplementation(async () => {
        const stream = new ClientStream(await ClientStream.openSocket(`localhost:${game.port}`, false));
        const connection = new (GameConnection as never as new (...a: unknown[]) => GameConnection)(stream, { nextInt: 0 }, 0, false);
        connection.out.random = { nextInt: 0 } as never;
        connection.out.pos = 0;
        return connection;
    });
    cleanup.push(() => connect.mockRestore());
    const session = await startSession({
        host: new URL(ORIGIN).host,
        username: 'arrival',
        password: 'x',
        quiet: true,
        cacheDir: CACHE_DIR,
        loginJitterMs: 0,
        ...opts
    });
    cleanup.push(() => session.stop());
    const peer = await game.peer;
    return { client: session.client, session, got: game.got, peer, send: (...p: number[][]) => void peer.send(new Uint8Array(p.flat())) };
}

/** A runner on that session whose every action writes one byte, and the gateway that sends it actions. */
async function drive(opts: Partial<SessionOptions> = {}) {
    const game = await play(opts);
    const client = game.client as unknown as Record<string, unknown> & { writeOpcode(n: number): void };
    client.collectBotState = () => null;
    client.executeBotAction = () => {
        client.writeOpcode(1);
        return { success: true, message: 'ok' };
    };
    const gateway = await listen();
    const runner = new LiteGatewayRunner(game.session, `ws://localhost:${gateway.port}`);
    cleanup.push(() => runner.stop());
    runner.connect();
    const ws = await gateway.peer;
    await until(() => gateway.got.length > 0);
    const act = (actionTimeoutMs?: number) => void ws.send(JSON.stringify({ type: 'action', actionId: 'a', action: { type: 'x' }, actionTimeoutMs }));
    const results = () => gateway.got.filter(m => m.text.includes('actionResult')).length;
    return { ...game, runner, act, results, answers: gateway.got };
}

async function until(done: () => boolean, ms = 5000): Promise<void> {
    const end = performance.now() + ms;
    while (!done() && performance.now() < end) await new Promise(r => setImmediate(r));
}

const ended = (stopped: Promise<SessionEnd>, ms: number) => Promise.race([stopped, Bun.sleep(ms).then(() => null)]);

describe('a client that answers on arrival', () => {
    test('a wall clock that steps back a minute stops neither the frames nor the look at the socket', async () => {
        const g = await play();
        const real = Date.now;
        const clock = spyOn(Date, 'now').mockImplementation(() => real() - 60_000);
        cleanup.push(() => clock.mockRestore());
        // the frame being waited for was set before the step; this wake makes the loop look at the clock again
        g.client.onFlushDue!();
        const from = g.client.cycle.value;
        const ticks = setInterval(() => g.send(PLAYER_INFO, energy(5)), 100);
        await Bun.sleep(1000);
        clearInterval(ticks);
        expect(g.client.cycle.value - from).toBeGreaterThan(20);
        g.peer.close();
        expect((await ended(g.session.stopped, 2000))?.reason).toBe('disconnected');
    });

    test('a message is read as it comes, not on the next frame', async () => {
        const g = await play();
        const waits: number[] = [];
        for (let i = 0; i < 20; i++) {
            await Bun.sleep(23 + ((i * 7) % 20));
            const due = g.client.packetsReceived + 2;
            const at = performance.now();
            g.send(PLAYER_INFO, energy(5));
            await until(() => g.client.packetsReceived >= due);
            waits.push(performance.now() - at);
        }
        expect(waits.sort((a, b) => a - b)[10]).toBeLessThan(5);
    });

    test('tick-end publishes whole ticks from a server that sends each packet in a message of its own', async () => {
        const g = await play({ publishAt: 'tick-end' });
        const seen: number[] = [];
        g.client.setOnGameTickCallback(() => void seen.push(g.client.runenergy));
        for (let i = 1; i <= 50; i++) {
            g.send(PLAYER_INFO);
            g.send(energy(200));
            g.send(energy(i));
            await Bun.sleep(41);
        }
        await Bun.sleep(50);
        expect(seen).toHaveLength(50);
        // none of them before the frames alone published; a frame can still fall between two of the messages
        expect(seen.filter((e, i) => e === i + 1).length).toBeGreaterThan(30);
    });

    test('actions awaited one after another make no more messages than one a frame and the first few', async () => {
        const g = await drive();
        g.got.length = 0;
        const start = performance.now();
        let n = 0;
        while (performance.now() - start < 1200) {
            g.act();
            n++;
            const due = g.results() + 1;
            await until(() => g.results() >= due);
        }
        await Bun.sleep(100);
        const most = Math.max(...g.got.map(m => g.got.filter(o => o.at >= m.at && o.at < m.at + 400).length));
        expect(most).toBeLessThanOrEqual(24);
        expect(n).toBeLessThan(80);
        expect(n).toBeGreaterThan(10);
    });

    test('an action whose time ran out before its timer fired is answered as expired, not run', async () => {
        const g = await drive();
        // the poll, which answers it too, may be as late as the timer
        clearInterval(g.runner['tickTimer']!);
        g.got.length = 0;
        // the queue keeps 1 s of the controller's time for the way back: 1.01 s leaves it 10 ms
        const setTimer = globalThis.setTimeout;
        const late = spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void, ms?: number) => setTimer(f, ms === 2 ? 40 : ms)) as never);
        cleanup.push(() => late.mockRestore());
        g.act(1010);
        await until(() => g.results() > 0);
        expect(g.answers.at(-1)!.text).toContain('queue_expired');
        await Bun.sleep(60);
        expect(g.got).toHaveLength(0);
        expect(g.results()).toBe(1);
    });

    test('an expired action is answered once, with the poll running too', async () => {
        const g = await drive();
        for (let i = 1; i <= 10; i++) {
            g.act(1000);
            await Bun.sleep(47);
            expect(g.results()).toBe(i);
        }
        expect(g.answers.filter(m => m.text.includes('queue_expired'))).toHaveLength(10);
    });

    test('a batch leaves in one message, before the next frame', async () => {
        const g = await drive();
        const waits: number[] = [];
        let whole = 0;
        for (let i = 0; i < 20; i++) {
            await Bun.sleep(65);
            g.got.length = 0;
            const at = performance.now();
            for (let k = 0; k < 4; k++) g.act();
            await until(() => g.got.length > 0);
            whole += g.got[0]!.bytes === 4 ? 1 : 0;
            waits.push(g.got[0]!.at - at);
        }
        // on a busy machine the four can reach the client more than BATCH_MS apart, and leave in two
        expect(whole).toBeGreaterThan(14);
        expect(waits.sort((a, b) => a - b)[10]).toBeLessThan(12);
    });

    test('the first action of a batch waits for one that comes a moment later', async () => {
        const g = await drive();
        clearInterval(g.runner['tickTimer']!);
        const onAction = (g.runner as unknown as { onAction(a: unknown, id: string): void }).onAction.bind(g.runner);
        let whole = 0;
        for (let i = 0; i < 20; i++) {
            await Bun.sleep(65);
            g.got.length = 0;
            onAction({ type: 'x' }, 'a');
            const at = performance.now();
            while (performance.now() - at < 0.5) await new Promise(r => setImmediate(r));
            onAction({ type: 'x' }, 'b');
            await until(() => g.got.reduce((n, m) => n + m.bytes, 0) >= 2);
            whole += g.got[0]!.bytes === 2 ? 1 : 0;
        }
        expect(whole).toBeGreaterThan(14);
    });

    test('with onArrival off nothing wakes the loop or the queue between frames', async () => {
        const g = await drive({ onArrival: false });
        expect(g.client.pace).toBeNull();
        expect(g.client.onFlushDue).toBeNull();
        const timers = spyOn(globalThis, 'setTimeout');
        cleanup.push(() => timers.mockRestore());
        g.act();
        await until(() => g.results() > 0);
        expect(g.results()).toBe(1);
        expect(timers.mock.calls.filter(c => c[1] === 2)).toHaveLength(0);
        const from = g.client.cycle.value;
        const at = performance.now();
        await Bun.sleep(1000);
        // one sleep of 20 ms a frame, not a second wait on top
        expect((performance.now() - at) / (g.client.cycle.value - from)).toBeLessThan(30);
    });
});
