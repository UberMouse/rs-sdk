import { afterEach, describe, expect, jest, test } from 'bun:test';

import { AGAIN_MS, HELD_MS, type LineDeps, LOGIN_GAP_MS, Logins, MOST_LOGINS, READY_MS, SILENT_MS, Silence, takeUp, TRY_MS } from './line.js';

afterEach(() => void jest.useRealTimers());

/** The longest pause seen on a line of the public server that went on by itself. */
const LONGEST_PAUSE_MS = 5_400;
const START = 1_000_000;

/** A line that broke at START, on a clock that only the sleeps move: closed, or silent until it `speaks`. */
function broken(over: Partial<LineDeps<string>> & { closed?: boolean; speaks?: number; lastLogin?: number } = {}) {
    let now = over.closed ? START : START + 3_000;
    const seen = { tries: [] as number[], logins: [] as number[] };
    const logins = new Logins(over.lastLogin ?? 0);
    const deps: LineDeps<string> = {
        now: () => now,
        sleep: async ms => void (now += ms),
        silentMs: () => (over.closed ? Infinity : now >= START + (over.speaks ?? Infinity) ? 0 : now - START),
        stopped: () => now > START + 400_000,
        refused: e => e === 'refused',
        open: async go => {
            seen.tries.push(now - START);
            if (!(await go())) throw new Error('given up');
            seen.logins.push(now - START);
            return 'in';
        },
        ...over,
    };
    return { seen, logins, end: () => takeUp(deps, logins, START), deps, at: () => now - START };
}

describe('a line that fell silent', () => {
    test('one that speaks again after the longest pause ever seen is left alone', async () => {
        const b = broken({ speaks: LONGEST_PAUSE_MS });
        expect(await b.end()).toBe('spoke');
        expect(b.seen.logins).toEqual([]);
    });

    test('one that stays silent has its player logged in anew at SILENT_MS, on a connection made ready before', async () => {
        const b = broken();
        expect(await b.end()).toBe('in');
        expect(b.seen.tries[0]).toBeLessThan(SILENT_MS);
        expect(b.seen.logins[0]).toBeGreaterThanOrEqual(SILENT_MS);
        expect(b.seen.logins[0]).toBeLessThan(SILENT_MS + 100);
    });

    test('a connection that comes late has to stand a moment, and a byte on the old line then keeps the login back', async () => {
        const late = (speaks?: number) => {
            const b = broken({ speaks });
            const { open } = b.deps;
            b.deps.open = (go, signal) => (b.at() < 8_000 ? Promise.reject(new Error('no answer')) : open(go, signal));
            return b;
        };
        const stays = late();
        expect(await stays.end()).toBe('in');
        expect(stays.seen.logins[0]! - stays.seen.tries[0]!).toBeGreaterThanOrEqual(READY_MS);
        const back = late(8_900);
        expect(await back.end()).toBe('spoke');
        expect(back.seen.logins).toEqual([]);
    });

    test('the time this process did not run is no silence', () => {
        let now = 0;
        const s = new Silence(() => now);
        s.look(1);
        for (let i = 0; i < 10; i++) {
            now += 20;
            s.look(1);
        }
        now += 60_000;
        expect(s.look(1)).toBeLessThan(1_000);
        expect(s.look(2)).toBe(0);
    });
});

describe('a line that closed', () => {
    test('is taken up at once, and tried again shortly while there is none', async () => {
        const b = broken({ closed: true });
        expect(await b.end()).toBe('in');
        expect(b.seen.logins).toEqual([0]);
        const later = broken({ closed: true });
        const { open } = later.deps;
        later.deps.open = (go, signal) => (later.at() < 10_000 ? Promise.reject(new Error('no line')) : open(go, signal));
        expect(await later.end()).toBe('in');
        expect(later.seen.logins[0]).toBeLessThanOrEqual(10_000 + AGAIN_MS);
    });

    test('a connection that says nothing is given up after TRY_MS', async () => {
        jest.useFakeTimers();
        let tries = 0;
        const b = broken({
            closed: true,
            open: (_, signal) =>
                ++tries === 1 ? new Promise((__, reject) => signal.addEventListener('abort', () => reject(new Error('given up')))) : Promise.resolve('in'),
        });
        const end = b.end();
        (jest as unknown as { advanceTimersByTime(ms: number): void }).advanceTimersByTime(TRY_MS);
        expect(await end).toBe('in');
    });

    test('a refusal of the server ends it: no second login', async () => {
        let tries = 0;
        const b = broken({
            closed: true,
            open: async go => {
                tries++;
                await go();
                throw 'refused';
            },
        });
        expect(await b.end().catch(e => e)).toBe('refused');
        expect(tries).toBe(1);
    });

    test('a login waits until the server would let it take the player over', async () => {
        const b = broken({ closed: true, lastLogin: START - 1_000 });
        expect(await b.end()).toBe('in');
        expect(b.seen.logins[0]).toBeGreaterThanOrEqual(LOGIN_GAP_MS - 1_000);
    });

    test('logins that do not hold, and more than a few, are left to the supervisor, which counts them', () => {
        const l = new Logins(0);
        l.sent(START);
        expect(l.wait(START + HELD_MS - 1, START + HELD_MS)).toBeNull();
        let at = START;
        for (let i = 1; i < MOST_LOGINS; i++) {
            at += HELD_MS;
            expect(l.wait(at, at)).toBe(0);
            l.sent(at);
        }
        expect(l.wait(at + HELD_MS, at + HELD_MS)).toBeNull();
    });
});
