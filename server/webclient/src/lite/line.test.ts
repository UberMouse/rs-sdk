import { afterEach, describe, expect, jest, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { AGAIN_MS, FULL_MS, GIVE_UP_MS, LOCKED_MS, keeperLives, type LineDeps, LOGIN_GAP_MS, Logins, MOST_LOGINS, noOwnLogin, READY_MS, SILENT_MS, Silence, takeUp, TRY_MS, type Turn } from './line.js';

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
        kept: async () => true,
        refused: e => e === 'refused',
        open: async (go, _, knock) => {
            if (!(await knock())) throw new Error('given up');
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
            b.deps.open = (go, signal, knock) => (b.at() < 8_000 ? Promise.reject(new Error('no answer')) : open(go, signal, knock));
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

describe('the turn of all bots here', () => {
    test('hears of a login that got in, and of none that was cut off', async () => {
        let answered = 0;
        const b = broken({ closed: true, turn: turn({ answered: () => void answered++ }) });
        const { open } = b.deps;
        const heard: number[] = [];
        b.deps.open = async (go, signal, knock) => {
            const line = await open(go, signal, knock);
            heard.push(answered);
            if (b.seen.logins.length === 1) throw new Error('cut in the middle');
            return line;
        };
        expect(await b.end()).toBe('in');
        expect([...heard, answered]).toEqual([0, 0, 1]);
    });

    const turn = (over: Partial<Turn>): Turn => ({ mayKnock: () => true, mayLogIn: () => true, refused: () => {}, ...over });

    test('a no leaves the login to the supervisor, before the server hears of it', async () => {
        const knock = broken({ closed: true, turn: turn({ mayKnock: () => false }) });
        expect(await knock.end()).toBe('leave');
        expect(knock.seen.tries).toEqual([]);
        const login = broken({ closed: true, turn: turn({ mayLogIn: () => false }) });
        expect(await login.end()).toBe('leave');
        expect(login.seen.tries).toHaveLength(1);
        expect(login.seen.logins).toEqual([]);
    });

    test('a file that another process holds is asked for again for a moment, and then it is a no', async () => {
        for (const what of ['mayKnock', 'mayLogIn'] as const) {
            const free = broken({ closed: true });
            free.deps.turn = turn({ [what]: () => free.at() >= 1_000 || 'locked' });
            expect(await free.end()).toBe('in');
            expect(free.seen.logins[0]).toBeGreaterThanOrEqual(1_000);
            expect(free.seen.logins[0]).toBeLessThan(1_500);
            const held = broken({ closed: true, turn: turn({ [what]: () => 'locked' }) });
            expect(await held.end()).toBe('leave');
            expect(held.seen.logins).toEqual([]);
            expect(held.at()).toBeLessThan(LOCKED_MS + 500);
        }
    });

    test('a full count is waited for over the same connection, and ends in a no before the server logs the player out', async () => {
        const clears = broken({ closed: true });
        clears.deps.turn = turn({ mayLogIn: () => clears.at() >= 20_000 || 'full' });
        expect(await clears.end()).toBe('in');
        expect(clears.seen.tries).toEqual([0]);
        expect(clears.seen.logins[0]).toBeLessThan(20_500);
        const never = broken({ closed: true, turn: turn({ mayLogIn: () => 'full' }) });
        expect(await never.end()).toBe('leave');
        expect(never.at()).toBeLessThan(FULL_MS + 500);
        const late = broken({ closed: true, turn: turn({ mayLogIn: () => 'full' }) });
        const { open } = late.deps;
        late.deps.open = (go, signal, knock) => (late.at() < GIVE_UP_MS - 10_000 ? Promise.reject(new Error('no line')) : open(go, signal, knock));
        expect(await late.end()).toBe('leave');
        expect(late.at()).toBeLessThan(GIVE_UP_MS + 500);
        // a refusal of another bot meanwhile
        const refused = broken({ closed: true });
        refused.deps.turn = turn({ mayLogIn: () => (refused.at() < 5_000 ? 'full' : false) });
        expect(await refused.end()).toBe('leave');
        expect(refused.at()).toBeLessThan(5_500);
    });

    test('the login goes on file before it is sent, and a byte on the old line then still keeps it back', async () => {
        const order: string[] = [];
        const b = broken({ closed: true, turn: turn({ mayLogIn: () => (order.push(`file ${b.seen.logins.length}`), true) }) });
        expect(await b.end()).toBe('in');
        expect(order).toEqual(['file 0']);
        let heard = false;
        const back = broken({ turn: turn({ mayLogIn: () => (heard = true) }) });
        const { silentMs } = back.deps;
        back.deps.silentMs = () => (heard ? 0 : silentMs());
        expect(await back.end()).toBe('spoke');
        expect(back.seen.logins).toEqual([]);
    });
});

describe('a line that closed', () => {
    test('is taken up at once, and tried again shortly while there is none', async () => {
        const b = broken({ closed: true });
        expect(await b.end()).toBe('in');
        expect(b.seen.logins).toEqual([0]);
        const later = broken({ closed: true });
        const { open } = later.deps;
        later.deps.open = (go, signal, knock) => (later.at() < 10_000 ? Promise.reject(new Error('no line')) : open(go, signal, knock));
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
        // it asks first whether somebody still plays the bot
        for (let i = 0; i < 5; i++) await Promise.resolve();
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

    test('with nobody left to play the bot there is no login, also when they go while one is waited for', async () => {
        const nobody = broken({ closed: true, kept: async () => false });
        expect(await nobody.end()).toBe('leave');
        expect(nobody.seen.tries).toEqual([]);
        const goes = broken({ closed: true, lastLogin: START - 1_000 });
        goes.deps.kept = async () => goes.at() < 5_000;
        expect(await goes.end()).toBe('leave');
        expect(goes.seen.tries).toHaveLength(1);
        expect(goes.seen.logins).toEqual([]);
    });

    test('a login waits until the server would let it take the player over', async () => {
        const b = broken({ closed: true, lastLogin: START - 1_000 });
        expect(await b.end()).toBe('in');
        expect(b.seen.logins[0]).toBeGreaterThanOrEqual(LOGIN_GAP_MS - 1_000);
    });

    test('the next login only waits until it may take the player over; more than a few are left to the supervisor', () => {
        const l = new Logins(0);
        for (let i = 0; i < MOST_LOGINS; i++) {
            const at = START + i * 15_000;
            expect(l.wait(at)).toBe(0);
            l.sent(at);
            expect(l.wait(at + 5_000)).toBe(i < MOST_LOGINS - 1 ? LOGIN_GAP_MS - 5_000 : null);
        }
        expect(l.wait(START + 60_000)).toBeNull();
    });
});

test('a keeper that was killed, or whose number another process has now, watches over nobody', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'keeper-'));
    const file = join(dir, 'keeper');
    expect(keeperLives(file)).toBe(false);
    const p = Bun.spawn(['sleep', '60']);
    const start = readFileSync(`/proc/${p.pid}/stat`, 'utf8').split(' ')[21];
    writeFileSync(file, `${p.pid} ${start}`);
    expect(keeperLives(file)).toBe(true);
    writeFileSync(file, `${p.pid} 1`);
    expect(keeperLives(file)).toBe(false);
    writeFileSync(file, `${p.pid} ${start}`);
    p.kill(9);
    await p.exited;
    expect(keeperLives(file)).toBe(false);
    rmSync(dir, { recursive: true });
});

test('no login of its own on a server that is not ours unless it is counted with those of the other bots', () => {
    expect(noOwnLogin('localhost:8888', true, false)).toBeNull();
    expect(noOwnLogin('far.example', true, true)).toBeNull();
    expect(noOwnLogin('far.example', true, false)).toContain('LITE_LOGIN_TURN');
    expect(noOwnLogin('far.example', false, true)).not.toBeNull();
});
