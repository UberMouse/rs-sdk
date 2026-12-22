import { describe, expect, test } from 'bun:test';
import {
    CLOCK_BYTES,
    type ClockLimits,
    initClock,
    LockstepClock,
    readClock,
    type Role,
    TO_CLIENT,
    TO_SERVER,
} from '../../local/clock/lockstep';

const START = 1_000_000;

const DRIVER = 100;

/**
 * Several "processes" over one clock. Real time is a number the test moves. Unless `run` is false a run with nothing
 * to do is there, as without one time does not pass.
 */
function world(limits: ClockLimits = { speed: Infinity, toolSpeed: Infinity }, run = true) {
    const buffer = new ArrayBuffer(CLOCK_BYTES);
    initClock(buffer, START, limits);
    const woken: number[] = [];
    const dead = new Set<number>();
    const real = { now: 5_000 };
    const host = {
        alive: (pid: number) => !dead.has(pid),
        wake: (port: number) => void woken.push(port),
        realNow: () => real.now,
    };
    let pid = 1;
    const proc = (role: Role) => {
        const me = { pid: pid++, role };
        return new LockstepClock(buffer, { ...me, port: me.pid }, host);
    };
    if (run) new LockstepClock(buffer, { pid: DRIVER, port: DRIVER, role: 'run' }, host).release(Infinity);
    return { buffer, proc, woken, dead, real };
}

describe('LockstepClock', () => {
    test('a lone process goes from timer to timer by itself', () => {
        const { proc, woken } = world();
        const a = proc('client');
        expect(a.release(START + 20)).toEqual({ kind: 'run' });
        expect(a.now()).toBe(START + 20);
        expect(a.release(START + 40)).toEqual({ kind: 'run' });
        expect(a.now()).toBe(START + 40);
        expect(woken).toEqual([]);
    });

    test('time stands still while any process is busy; the last to finish moves it and wakes the owner', () => {
        const { proc, woken } = world();
        const [a, b] = [proc('engine'), proc('client')];
        expect(a.release(START + 400)).toEqual({ kind: 'rest' });
        expect(a.now()).toBe(START);
        expect(b.release(START + 500)).toEqual({ kind: 'rest' });
        expect(b.now()).toBe(START + 400);
        expect(woken).toEqual([1]);
        expect(a.granted()).toBe(true);
        expect(a.granted()).toBe(false); // taken once
        expect(b.granted()).toBe(false);
    });

    test('a timer already due is run before anything is given up', () => {
        const { proc } = world();
        const a = proc('engine');
        expect(a.release(START)).toEqual({ kind: 'run' });
        expect(a.isBusy()).toBe(true);
    });

    test('a message in flight holds the clock until its receiver has dealt with it', () => {
        const { proc, woken } = world();
        const [server, client] = [proc('engine'), proc('client')];
        const conn = client.connect()!;
        expect(server.accept(conn)).toBe(true);
        client.opened(conn);
        client.release(START + 20);
        // sent within the server's step, before the client has seen it
        expect(server.sending(conn, TO_CLIENT)).toBe(true);
        expect(server.release(START + 400)).toEqual({ kind: 'rest' });
        expect(server.now()).toBe(START);
        client.received(conn, TO_CLIENT);
        expect(client.isBusy()).toBe(true);
        expect(client.now()).toBe(START);
        expect(client.release(START + 20)).toEqual({ kind: 'run' });
        expect(client.now()).toBe(START + 20);
        expect(woken).toEqual([]);
    });

    test('the stale-report trap: a process woken again after it rested still holds the clock', () => {
        // P sends to Q, Q answers, P rests: Q's own first rest must not count for its second waking.
        const { proc } = world();
        const [p, q] = [proc('client'), proc('gateway')];
        const conn = p.connect()!;
        q.accept(conn);
        p.opened(conn);
        q.release(START + 100);
        p.sending(conn, TO_SERVER);
        q.received(conn, TO_SERVER);
        q.sending(conn, TO_CLIENT);
        p.received(conn, TO_CLIENT);
        expect(p.release(START + 10)).toEqual({ kind: 'rest' });
        expect(p.now()).toBe(START);
        q.release(START + 100);
        expect(p.now()).toBe(START + 10);
    });

    test('a connection that is opening, and a hold, are work', () => {
        const { proc } = world();
        const a = proc('client');
        const conn = a.connect()!;
        expect(a.release(START + 1)).toEqual({ kind: 'rest' });
        a.opened(conn);
        a.hold();
        expect(a.release(START + 1)).toEqual({ kind: 'rest' });
        expect(a.now()).toBe(START);
        a.unhold();
        expect(a.release(START + 1)).toEqual({ kind: 'run' });
    });

    test('messages to a closed end are dropped from the count, and none are counted after', () => {
        const { proc } = world();
        const [server, client] = [proc('engine'), proc('client')];
        const conn = client.connect()!;
        server.accept(conn);
        client.opened(conn);
        client.sending(conn, TO_SERVER);
        server.closed(conn, 'server');
        expect(client.sending(conn, TO_SERVER)).toBe(false);
        client.closed(conn, 'client');
        server.release(Infinity);
        expect(client.release(START + 5)).toEqual({ kind: 'run' });
        // the cell is used again: the old name no longer means anything
        const next = client.connect()!;
        expect(next.index).toBe(conn.index);
        expect(server.accept(conn)).toBe(false);
        expect(client.sending(conn, TO_CLIENT)).toBe(false);
    });

    test('a process that died is taken out with all it held', () => {
        const { proc, dead, woken } = world();
        const [a, b] = [proc('engine'), proc('run')];
        const conn = b.connect()!;
        a.accept(conn);
        b.opened(conn);
        a.sending(conn, TO_CLIENT);
        a.release(START + 400);
        a.checkUp();
        expect(a.now()).toBe(START);
        dead.add(2);
        a.checkUp();
        expect(a.now()).toBe(START + 400);
        expect(woken).toEqual([1]);
        expect(a.granted()).toBe(true);
    });

    test('leaving passes the turn on', () => {
        const { buffer, proc, woken } = world();
        const [a, b] = [proc('engine'), proc('run')];
        a.release(START + 400);
        b.leave();
        expect(woken).toEqual([1]);
        expect(readClock(buffer)!.procs.map(p => p.role)).toEqual(['run', 'engine']);
    });

    test('a lock left by a killed process is broken', () => {
        const { buffer, proc, dead } = world();
        const a = proc('engine');
        dead.add(99);
        const lock = new Int32Array(buffer, ((8 + 16) * 2 + 1) * 4, 1);
        lock[0] = 99;
        expect(a.release(START + 1)).toEqual({ kind: 'run' });
        expect(lock[0]).toBe(0); // the cell written was the lock
    });

    test('without a run time stands still, with a tool it goes at the tool speed, with a run at the limit', () => {
        const { buffer, proc, real, woken, dead } = world({ speed: 100, toolSpeed: 8 }, false);
        const engine = proc('engine');
        expect(engine.release(START + 400)).toEqual({ kind: 'rest' });
        real.now += 60_000;
        engine.checkUp();
        expect(engine.now()).toBe(START);
        expect(readClock(buffer)!.blockers).toEqual([]);

        const tool = proc('tool');
        tool.checkUp();
        expect(woken).toEqual([1]); // the first step is overdue: taken at once
        expect(engine.granted()).toBe(true);
        expect(engine.now()).toBe(START + 400);
        // the 50 ms it may catch up, then 4 virtual s at 8x are 500 real ms
        expect(engine.release(START + 4_400)).toEqual({ kind: 'pace', ms: 450 });
        real.now += 450;
        expect(engine.release(START + 4_400)).toEqual({ kind: 'run' });
        tool.leave();
        expect(engine.release(START + 4_800)).toEqual({ kind: 'rest' });
        expect(engine.now()).toBe(START + 4_400);

        const run = proc('run');
        // it moves the clock, so it is the one to wait for the limit
        expect(run.release(Infinity)).toEqual({ kind: 'pace', ms: 4 });
        real.now += 4;
        expect(run.release(Infinity)).toEqual({ kind: 'rest' });
        expect(engine.granted()).toBe(true);
        expect(engine.now()).toBe(START + 4_800);
        // killed: the world freezes where it is
        dead.add(3);
        engine.checkUp();
        real.now += 60_000;
        expect(engine.release(START + 5_200)).toEqual({ kind: 'rest' });
        expect(engine.now()).toBe(START + 4_800);
    });

    test('names what holds it', () => {
        const { buffer, proc } = world();
        const [server, client] = [proc('engine'), proc('client')];
        const conn = client.connect()!;
        server.accept(conn);
        expect(client.blockers()).toEqual([
            'engine (pid 1) is working',
            'client (pid 2) is working',
            'client (pid 2) is connecting',
        ]);
        client.opened(conn);
        server.sending(conn, TO_CLIENT);
        server.release(Infinity);
        client.release(Infinity);
        expect(readClock(buffer)!.blockers).toEqual(['client (pid 2) has not read 1 message(s) from engine (pid 1)']);
    });

    // The rule everything rests on, against a model that keeps its own books: random processes wake, send, receive,
    // set timers and rest in random order, and the clock may only move when none has work and nothing is on its way,
    // and only to the earliest timer of all.
    test('never moves while anyone has work left (random runs)', () => {
        let moves = 0;
        for (let seed = 1; seed <= 100; seed++) {
            let state = seed;
            const random = (n: number) => {
                state = (state + 0x6d2b79f5) | 0;
                let t = Math.imul(state ^ (state >>> 15), 1 | state);
                t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
                return ((t ^ (t >>> 14)) >>> 0) % n;
            };
            const { proc, woken } = world();
            const peers = (['engine', 'gateway', 'client', 'client'] as const).map(role => proc(role));
            const timers = peers.map(() => Infinity);
            const working = peers.map(() => true);
            // every pair is connected; queues[from][to] are the messages on their way
            const queues = peers.map(() => peers.map(() => 0));
            const conn = peers.map((p, a) =>
                peers.map((q, b) => {
                    if (b <= a) return null;
                    const c = p.connect()!;
                    q.accept(c);
                    p.opened(c);
                    return c;
                }),
            );
            const link = (from: number, to: number) =>
                from < to
                    ? { ref: conn[from]![to]!, dir: TO_SERVER as typeof TO_SERVER | typeof TO_CLIENT }
                    : { ref: conn[to]![from]!, dir: TO_CLIENT as typeof TO_SERVER | typeof TO_CLIENT };
            let now = START;
            for (let step = 0; step < 600; step++) {
                const p = random(peers.length);
                const inbox = peers.map((_, from) => from).filter(from => queues[from]![p]! > 0);
                const act = random(10);
                if (inbox.length && act < 5) {
                    const from = inbox[random(inbox.length)]!;
                    const { ref, dir } = link(from, p);
                    peers[p]!.received(ref, dir);
                    queues[from]![p]!--;
                    working[p] = true;
                } else if (working[p] && act < 7) {
                    const to = (p + 1 + random(peers.length - 1)) % peers.length;
                    const { ref, dir } = link(p, to);
                    expect(peers[p]!.sending(ref, dir)).toBe(true);
                    queues[p]![to]!++;
                } else if (working[p]) {
                    timers[p] = random(20) ? now + 1 + random(50) : Infinity;
                    const others = working.some((w, i) => w && i !== p) || queues.some(q => q.some(n => n > 0));
                    const earliest = Math.min(...timers);
                    const next = peers[p]!.release(timers[p]!);
                    working[p] = false;
                    if (others || earliest === Infinity) {
                        expect(next.kind).toBe('rest');
                        expect(peers[p]!.now()).toBe(now);
                    } else {
                        expect(peers[p]!.now()).toBe(earliest);
                        moves++;
                        now = earliest;
                        const owner = next.kind === 'run' ? p : woken.at(-1)! - 1;
                        expect(timers[owner]).toBe(earliest);
                        if (owner !== p) expect(peers[owner]!.granted()).toBe(true);
                        working[owner] = true;
                    }
                }
                expect(peers[p]!.now()).toBe(now);
            }
        }
        expect(moves).toBeGreaterThan(200);
    });

    test('refuses a file of another version, and more processes than it has room for', () => {
        const { proc } = world();
        expect(
            () => new LockstepClock(new ArrayBuffer(CLOCK_BYTES), { pid: 1, port: 1, role: 'run' }, {} as never),
        ).toThrow(/version/);
        for (let i = 0; i < 15; i++) proc('client');
        expect(() => proc('client')).toThrow(/no room/);
    });
});
