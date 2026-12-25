import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ParkedRings } from '../../lib/parked';
import { TICK_STALL_MS } from '../../lib/engine/watch';
import { describe, expect, test } from 'bun:test';
import { RESTOCK_CODE, RESTOCK_MAX_MS, RESTOCK_MIN_MS } from '../../lib/restock';
import { DEATHS_CODE, FAILED_IN_A_ROW_CODE, STATUS_IN_DOUBT_CODE } from '../../lib/route-result';
import {
    BACKOFF_MS,
    LINE_DOWN_WAIT_MS,
    LOGOUT_AGAIN_MS,
    LOGOUT_RETRY_MS,
    LOGOUT_TRIES,
    LEAST_WAIT_MS,
    LoginRefused,
    LOGIN_WAIT_MS,
    LOGGED_IN_AGAIN,
    NO_LOGIN_MS,
    REFUSED_FOR_GOOD,
    END_WAIT_MS,
    GATEWAY_WAIT_MS,
    HANG_MS,
    IN_GAME_WAIT_MS,
    POLL_MS,
    type BotStatus,
    IDLE_RETRY_MS,
    PUT_OFF_TRIES,
    UNANSWERED_BACKOFF_MS,
    routeOutput,
    type RunEnd,
    supervise,
    withoutLooked,
} from '../../lib/supervise';
import { startFailure } from '../../tools/lib/client';

const end = (kind: string | null, legsMet = 0, reason = 'why'): RunEnd => ({
    code: kind === 'complete' ? 0 : 1,
    result: kind === null ? null : { task: 'route:r', status: 'x', stop: { kind, leg: 'leg', reason } },
    legsMet,
    onlyShort: false,
});
const FINE: BotStatus = { inGame: true, stateAge: 100, controllers: 0 };

interface Script {
    parked?: ParkedRings;
    /** Each route's length in ms and its end; Infinity runs until told to stop. */
    runs: { ms: number; end: RunEnd }[];
    /** The gateway's word at a time. */
    status?(now: number, w: World): BotStatus | null;
    client?(now: number, w: World): 'running' | 'gone' | 'none';
    /** Throws while the client cannot start. */
    startClient?(now: number): void;
    codeChanged?(at: number, now: number): boolean;
    /** Whether the client says that it is logging in again by itself. */
    takingUp?(now: number): boolean;
    /** Whether a logout takes (default: yes). */
    logOut?(now: number, w: World): boolean;
    stopAt?: number;
    /** The end of a route told to stop. */
    killed?: RunEnd;
}
interface World {
    clients: number;
    lastClientAt: number;
    /** The supervisor logged the bot out, and no client has been started since. */
    out: boolean;
}

/** The supervisor on a clock that only its own sleeps move. */
async function run(s: Script) {
    let now = 0;
    const w: World = { clients: 0, lastClientAt: -1, out: false };
    const logouts: number[] = [];
    const starts: number[] = [];
    const clients: number[] = [];
    const pings: string[] = [];
    const kept: string[] = [];
    const deathsWaits: (string | null)[] = [];
    const noLogins: { at: number; why: string }[] = [];
    const logs: string[] = [];
    const stops: number[] = [];
    let live: { until: number; finish(e: RunEnd): void; end: RunEnd } | null = null;
    const settle = async () => {
        if (live && now >= live.until) {
            live.finish(live.end);
            live = null;
        }
        for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    const how = await supervise(
        {
            now: () => now,
            sleep: async ms => {
                now += ms;
                if (now > 24 * 3_600_000) throw new Error('the supervisor never ended');
                await settle();
            },
            status: async () => {
                const said = s.status ? s.status(now, w) : FINE;
                return said && w.out ? { ...said, inGame: false, stateAge: null } : said;
            },
            // a logged-out client has exited
            client: () => (w.out ? 'gone' : (s.client?.(now, w) ?? 'running')),
            logOut: async () => {
                logouts.push(now);
                w.out = s.logOut?.(now, w) ?? true;
                return w.out;
            },
            takingUp: () => s.takingUp?.(now) ?? false,
            startClient: async () => {
                s.startClient?.(now);
                clients.push(now);
                w.clients++;
                w.lastClientAt = now;
                w.out = false;
            },
            keepLogin: (route, leg) => void kept.push(`${route}/${leg}`),
            parked: s.parked,
            noLogin: why => void noLogins.push({ at: now, why }),
            deathsWait: (_, stillIn) => void deathsWaits.push(stillIn),
            startRun: () => {
                const next = s.runs[starts.length];
                if (!next) throw new Error('more starts than the script has');
                starts.push(now);
                let finish!: (e: RunEnd) => void;
                const done = new Promise<RunEnd>(r => (finish = r));
                live = { until: now + next.ms, finish, end: next.end };
                return {
                    done,
                    stop: () => {
                        stops.push(now);
                        if (live) live.finish(s.killed ?? end('killed'));
                        live = null;
                    },
                };
            },
            codeChanged: at => s.codeChanged?.(at, now) ?? false,
            ping: l => void pings.push(l),
            log: l => void logs.push(l),
            stopped: () => s.stopAt !== undefined && now >= s.stopAt,
        },
        { hangMs: 20_000 },
    );
    return { how, starts, stops, clients, pings, now, logouts, kept, deathsWaits, noLogins, logs, out: w.out };
}

const MIN = 60_000;

/** When each login was tried, the line back or the server saying yes at `back`. */
const triesUntil = async (back: number, error: () => Error) => {
    const tries: number[] = [];
    await run({
        runs: [{ ms: 0, end: end('complete') }],
        status: (_, w) => ({ ...FINE, inGame: w.clients > 0 }),
        startClient: now => {
            tries.push(now);
            if (now < back) throw error();
        },
    });
    return tries;
};
const gaps = (at: number[]) => at.slice(1).map((t, i) => t - at[i]!);

/** A client whose line falls silent at 10 s, says so 3 s later, and is back `ms` after it fell. */
const away = (ms: number) => {
    const [silent, back] = [10_000, 10_000 + ms];
    return run({
        runs: [
            { ms: Infinity, end: end(null) },
            { ms: 0, end: end('complete') },
        ],
        stopAt: ms < 20_000 ? 60_000 : undefined,
        takingUp: now => now >= silent + 3_000 && now < back,
        status: now => ({ ...FINE, stateAge: now >= silent && now < back ? now - silent : 100 }),
    });
};

/** A route whose client is not in the game from `from`, for `ms`; a new client ends the trouble. */
const troubled = (from: number, ms: number) =>
    run({
        runs: [
            { ms: MIN, end: end('complete') },
            { ms: MIN, end: end('complete') },
        ],
        status: (now, w) => ({ ...FINE, inGame: w.clients > 0 || now < from || now >= from + ms }),
    });

describe('supervise', () => {
    test('a complete route ends it, as does its own --until', async () => {
        expect(await run({ runs: [{ ms: 5000, end: end('complete') }] })).toMatchObject({
            how: 'complete',
            clients: [],
        });
        expect((await run({ runs: [{ ms: 5000, end: end('cap') }] })).how).toBe('until');
        // for good: not started again
        for (const kind of ['ironman-lost', 'ironman-at-risk', 'xp-rate', 'gateway']) {
            const lost = await run({ runs: [{ ms: 5000, end: end(kind) }] });
            expect(lost.how).toBe('for-good');
            expect(lost.starts).toHaveLength(1);
            expect(lost.pings).toEqual(['stopped for good (leg: why)']);
            expect(lost.logouts).toHaveLength(1);
        }
    });

    describe("a route refused for its client's settings", () => {
        const refused = { ms: 1000, end: end('client-settings') };

        test('by a client found running is mended by one started here: logged out, started, played on', async () => {
            const r = await run({
                runs: [refused, refused, { ms: MIN, end: end('complete', 1) }],
                client: (_, w) => (w.clients > 0 ? 'running' : 'none'),
            });
            expect(r.how).toBe('complete');
            expect(r.clients).toHaveLength(1);
        });

        test('by one started here ends for good, said once: the next would have the same', async () => {
            const r = await run({
                runs: [refused],
                status: (_, w) => ({ ...FINE, inGame: w.clients > 0 }),
                client: (_, w) => (w.clients > 0 ? 'running' : 'gone'),
            });
            expect(r.how).toBe('for-good');
            expect(r.clients).toHaveLength(1);
            expect(r.pings.filter(l => l.includes('stopped for good'))).toHaveLength(1);
            expect(r.out).toBe(true);
        });
    });

    test('a route killed after a leg is started again at once', async () => {
        const r = await run({
            runs: [
                { ms: MIN, end: end(null, 1) },
                { ms: 1000, end: end('complete') },
            ],
        });
        expect(r.starts).toEqual([0, MIN]);
        expect(r.pings[0]).toContain('without a RESULT');
    });

    test('one that gets nowhere waits longer each time, and a leg that met its goal starts the count again', async () => {
        const futile = { ms: 1000, end: end('failed') };
        const r = await run({
            runs: [
                futile,
                futile,
                futile,
                { ms: 1000, end: end('failed', 1) },
                futile,
                { ms: 0, end: end('complete') },
            ],
        });
        const waits = r.starts.slice(1).map((t, i) => t - r.starts[i]! - 1000);
        expect(waits).toEqual([BACKOFF_MS[1], BACKOFF_MS[2], BACKOFF_MS[3], 0, BACKOFF_MS[1]]);
    });

    test('a client that dies stops the route, and both are started at once', async () => {
        const dies = 30_000;
        const r = await run({
            runs: [
                { ms: Infinity, end: end(null) },
                { ms: 1000, end: end('complete') },
            ],
            client: (now, w) => (now >= dies && w.clients === 0 ? 'gone' : 'running'),
            status: (now, w) => (now >= dies && w.clients === 0 ? { ...FINE, inGame: false } : FINE),
        });
        expect(r.how).toBe('complete');
        expect(r.clients).toEqual([dies + END_WAIT_MS]);
        expect(r.starts).toEqual([0, dies + END_WAIT_MS]);
        expect(r.pings[0]).toContain('the client has exited: starting both again');
    });

    test('trouble that is over within END_WAIT_MS leaves the route alone; trouble that stays starts both again', async () => {
        // at the start of the route, as after a login, and in the middle of it
        for (const from of [1, 10_000]) {
            const over = await troubled(from, END_WAIT_MS);
            expect(over).toMatchObject({ how: 'complete', starts: [0], clients: [], pings: ['route complete'] });
            const stays = await troubled(from, MIN);
            expect(stays.starts).toHaveLength(2);
            expect(stays.clients).toHaveLength(1);
            expect(stays.pings[0]).toBe('the client is not in the game: starting both again');
        }
    });

    test('a client with no state for hangMs is replaced; a gateway that does not answer is no reason', async () => {
        const hangs = await run({
            runs: [
                { ms: Infinity, end: end(null) },
                { ms: 0, end: end('complete') },
            ],
            status: (now, w) => ({ ...FINE, stateAge: w.clients ? 0 : now }),
        });
        expect(hangs.clients).toEqual([21_000 + END_WAIT_MS]);
        const silent = await run({ runs: [{ ms: MIN, end: end('complete') }], status: () => null });
        expect(silent.clients).toEqual([]);
    });

    test('a client is given time to come back to a gateway that just did; one that does not is replaced', async () => {
        /** The gateway is away from 10 s to `up`, and has the client again `late` after that. */
        const back = (up: number, late: number, routeMs = MIN) =>
            run({
                runs: [
                    { ms: routeMs, end: end(routeMs === MIN ? 'complete' : 'failed') },
                    { ms: 0, end: end('complete') },
                ],
                status: (now, w) =>
                    now < 10_000 ? FINE : now < up ? null : { ...FINE, inGame: w.clients > 0 || now >= up + late },
            });
        for (let up = 13_000; up < 14_000; up += 100)
            expect(await back(up, 6_000)).toMatchObject({ clients: [], starts: [0] });
        // the route has given up on it meanwhile: started again with the client there is
        const ended = await back(40_500, 6_000, 42_000);
        expect(ended.clients).toEqual([]);
        expect(ended.starts[1]).toBeGreaterThanOrEqual(46_500);
        const gone = await back(13_000, 10 * MIN);
        expect(gone.clients).toHaveLength(1);
        expect(gone.clients[0]).toBeLessThanOrEqual(13_000 + IN_GAME_WAIT_MS + END_WAIT_MS + 2 * POLL_MS);
    });

    // run-task.ts waits that long for its gateway
    test('a route waits for its gateway past the look that would replace a silent client, and ends before a stall', () => {
        expect(GATEWAY_WAIT_MS).toBeGreaterThan(HANG_MS + POLL_MS + END_WAIT_MS);
        expect(GATEWAY_WAIT_MS).toBeLessThan(TICK_STALL_MS);
    });

    test('a client that logs in again by itself is left to it; a route it keeps waiting is stopped before its engine calls it a stall', async () => {
        const short = await away(15_000);
        expect(short.clients).toEqual([]);
        expect(short.starts).toEqual([0]);
        const long = await away(MIN);
        expect(long.clients).toEqual([]);
        expect(long.pings[0]).toContain('starting the route again once it is back');
        expect(long.stops[0]! - 10_000).toBeLessThan(TICK_STALL_MS);
        expect(long.starts[1]).toBeGreaterThanOrEqual(10_000 + MIN);
        expect(long.starts[1]).toBeLessThanOrEqual(10_000 + MIN + 2 * POLL_MS);
    });

    test('a client that does not connect is tried again, said once in SAY_AGAIN_MS', async () => {
        const back = 5 * MIN;
        const r = await run({
            runs: [{ ms: 0, end: end('complete') }],
            status: (_, w) => ({ ...FINE, inGame: w.clients > 0 }),
            startClient: now => {
                if (now < back) throw new Error('refused');
            },
        });
        expect(r.how).toBe('complete');
        expect(r.clients[0]! - back).toBeLessThanOrEqual(BACKOFF_MS.at(-1)!);
        expect(r.pings.filter(p => p.includes('does not start'))).toHaveLength(1);
    });

    test('a dropped line is tried every LINE_DOWN_WAIT_MS; a server that stays down is knocked at less and less', async () => {
        const tries = await triesUntil(30 * MIN, () => new Error('connection refused'));
        const longest = (from: number, to: number) =>
            Math.max(...gaps(tries).filter((_, i) => tries[i]! >= from && tries[i + 1]! <= to));
        expect(longest(0, MIN)).toBe(LINE_DOWN_WAIT_MS);
        expect(longest(3 * MIN, 9 * MIN)).toBeCloseTo(30_000);
        expect(longest(12 * MIN, 30 * MIN)).toBeCloseTo(60_000);
        expect(tries.filter(t => t < 8 * MIN).length).toBeLessThan(40);
    });

    const died: RunEnd = {
        ...end('put-off', 1),
        result: { status: 'failed', stop: { kind: 'put-off', leg: 'leg', reason: 'x', code: DEATHS_CODE } },
    };

    test('a wait because of deaths is said once, with whether the bot is out', async () => {
        const wait = (over: Partial<Script>) => run({ runs: [{ ms: MIN, end: died }], stopAt: 60 * MIN, ...over });
        expect((await wait({})).deathsWaits).toEqual([null]);
        const stays = await wait({ logOut: () => false });
        expect(stays.deathsWaits).toEqual(['it is still in the game']);
        expect((await wait({ runs: [{ ms: MIN, end: end('put-off') }], stopAt: MIN + 1 })).deathsWaits).toEqual([]);
    });

    describe('logins that do not hold', () => {
        const HOUR = 60 * MIN;
        /** The most logins in any hour. */
        const mostAnHour = (at: number[]) => Math.max(...at.map(t => at.filter(x => x >= t && x < t + HOUR).length));
        /** Six hours of clients that each stay in the game for `lasts`, played by routes of `route`. */
        const flapping = (lasts: number, route: { ms: number; end: RunEnd } = { ms: Infinity, end: end(null) }) => {
            const on = (now: number, w: World) => w.clients > 0 && now < w.lastClientAt + lasts;
            return run({
                runs: Array.from({ length: 2_000 }, () => route),
                client: (now, w) => (on(now, w) ? 'running' : 'gone'),
                status: (now, w) => ({ ...FINE, inGame: on(now, w) }),
                stopAt: 6 * HOUR,
            });
        };

        test('refused each time: ten in the first hour, never more, and the growing wait', async () => {
            const tries = await triesUntil(6 * HOUR, () => new LoginRefused('already logged in', 5));
            expect(gaps(tries).slice(0, 6)).toEqual([
                5_000,
                5_000,
                MIN,
                5 * MIN,
                LOGIN_WAIT_MS.at(-1)!,
                LOGIN_WAIT_MS.at(-1)!,
            ]);
            expect(mostAnHour(tries)).toBeLessThanOrEqual(10);
        });

        test('taken, and dropped seconds later each time: the same, whatever the route was doing', async () => {
            for (const lasts of [3_000, 30_000, 59_000]) {
                const { clients } = await flapping(lasts);
                expect(mostAnHour(clients)).toBeLessThanOrEqual(10);
                expect(clients.length).toBeGreaterThan(20);
            }
        });

        test('logged out by the supervisor itself, as the route dies at once each time: the same', async () => {
            const { clients } = await flapping(Infinity, { ms: 0, end: end(null) });
            expect(mostAnHour(clients)).toBeLessThanOrEqual(10);
        });

        test('taken and dropped after a minute or more: no more than thirty', async () => {
            expect(mostAnHour((await flapping(61_000)).clients)).toBeLessThanOrEqual(30);
        });

        test('one drop comes back at once, after ten minutes that held also when some before did not', async () => {
            // the times the client is up, one login after another
            const up = [3_000, 3_000, 3_000, 11 * MIN, Infinity];
            const on = (now: number, w: World) => w.clients > 0 && now < w.lastClientAt + up[w.clients - 1]!;
            const { clients } = await run({
                runs: Array.from({ length: 5 }, () => ({ ms: Infinity, end: end(null) })),
                client: (now, w) => (on(now, w) ? 'running' : 'gone'),
                status: (now, w) => ({ ...FINE, inGame: on(now, w) }),
                stopAt: 30 * MIN,
            });
            const waits = clients.slice(1).map((t, i) => t - clients[i]! - up[i]!);
            const seen = END_WAIT_MS + 1_000;
            expect(waits[0]).toBeLessThanOrEqual(seen);
            expect(waits[2]).toBeGreaterThanOrEqual(MIN);
            expect(waits[3]).toBeLessThanOrEqual(seen);
        });

        test('a wrong password, a ban and a lock end it for good at the first word of it', async () => {
            for (const code of REFUSED_FOR_GOOD) {
                let tries = 0;
                const r = await run({
                    runs: [],
                    status: () => ({ ...FINE, inGame: false }),
                    client: () => 'gone',
                    startClient: () => {
                        tries++;
                        throw new LoginRefused(`login refused (${code})`, code);
                    },
                });
                expect(r).toMatchObject({ how: 'for-good', starts: [] });
                expect(tries).toBe(1);
                expect(r.pings).toEqual([`stopped for good (login refused (${code}))`]);
            }
        });

        test('too many logins: ten minutes at least for a limit, 75 s where it may be our own login still in work', async () => {
            expect(LEAST_WAIT_MS).toEqual({ 9: 10 * MIN, 16: 75_000 });
            for (const [code, least] of Object.entries(LEAST_WAIT_MS)) {
                const tries = await triesUntil(3 * HOUR, () => new LoginRefused('too many', Number(code)));
                expect(gaps(tries)[0]).toBe(least);
                expect(Math.min(...gaps(tries))).toBe(least);
                expect(mostAnHour(tries)).toBeLessThanOrEqual(10);
            }
        });

        test('ten minutes without a login are said once, with the last answer, and that it is in again', async () => {
            const down = async (ms: number) =>
                run({
                    runs: [{ ms: MIN, end: end('complete') }],
                    status: (_, w) => ({ ...FINE, inGame: w.clients > 0 }),
                    client: (_, w) => (w.clients > 0 ? 'running' : 'gone'),
                    startClient: now => {
                        if (now < ms) throw new LoginRefused('login refused (14)', 14);
                    },
                });
            const long = await down(40 * MIN);
            expect(long.noLogins).toEqual([{ at: NO_LOGIN_MS, why: 'login refused (14)' }]);
            expect(long.logs).toContain(LOGGED_IN_AGAIN);
            const short = await down(5 * MIN);
            expect(short.noLogins).toEqual([]);
            expect(short.logs).not.toContain(LOGGED_IN_AGAIN);
        });

        /** From the drop at the end of the last login until the next; `up` is how long each stays up. */
        const backAfter = async (up: number[], script: Partial<Script> = {}) => {
            const on = (now: number, w: World) =>
                w.clients > 0 && now < w.lastClientAt + (up[w.clients - 1] ?? Infinity);
            const { clients } = await run({
                runs: Array.from({ length: up.length + 1 }, () => ({ ms: Infinity, end: end(null) })),
                client: (now, w) => (on(now, w) ? 'running' : 'gone'),
                status: (now, w) => ({ ...FINE, inGame: on(now, w) }),
                stopAt: 6 * HOUR,
                ...script,
            });
            return clients[up.length]! - clients[up.length - 1]! - up.at(-1)!;
        };

        test('a drop after some minutes that held is back within 90 s, however many before it did not', async () => {
            for (const held of [61_000, 2 * MIN, 9 * MIN])
                expect(await backAfter([3_000, 3_000, 3_000, 3_000, 3_000, 3_000, held])).toBeLessThan(90_000);
        });

        test('six rounds of a shop with the bot logged out between them, then a drop in a fight: back within 90 s', async () => {
            for (const round of [100_000, 200_000]) {
                const emptied = end('put-off');
                Object.assign(emptied.result!.stop, { code: DEATHS_CODE });
                const back = await backAfter([...Array.from({ length: 6 }, () => Infinity), 3 * MIN], {
                    runs: [
                        ...Array.from({ length: 6 }, () => ({ ms: round, end: emptied })),
                        ...Array.from({ length: 2 }, () => ({ ms: Infinity, end: end(null) })),
                    ],
                    // what ends each wait: fifteen minutes from one round to the next
                    codeChanged: (at, now) => now - at >= 15 * MIN,
                });
                expect(back).toBeLessThan(90_000);
            }
        });

        test('a route-reload ends the wait for a login, once', async () => {
            const tries: number[] = [];
            await run({
                runs: [],
                status: () => ({ ...FINE, inGame: false }),
                client: () => 'gone',
                startClient: now => {
                    tries.push(now);
                    throw new LoginRefused('limit', 9);
                },
                // the file is there from the second minute on, until a route starts
                codeChanged: (at, now) => at === Infinity && now >= 2 * MIN,
                stopAt: 15 * MIN,
            });
            expect(tries).toEqual([0, 2 * MIN, 12 * MIN]);
        });

        test('a client that hangs in a long wait is not replaced again and again to log out with', async () => {
            const r = await run({
                runs: [{ ms: 1_000, end: died }],
                status: (now, w) => ({ ...FINE, stateAge: now - Math.max(0, w.lastClientAt) }),
                logOut: () => false,
                stopAt: 6 * HOUR,
            });
            expect(r.clients.length).toBeGreaterThan(5);
            expect(mostAnHour(r.clients)).toBeLessThanOrEqual(10);
        });

        test('the start of a client that failed: the code it was refused with, or whether it was a login at all', () => {
            const refused = startFailure('m', 4, '[lite-runner] login refused (16): Too many login attempts');
            expect(refused).toBeInstanceOf(LoginRefused);
            expect((refused as LoginRefused).code).toBe(16);
            expect((startFailure('m', 3, 'This lite client is revision 1') as LoginRefused).code).toBe(6);
            // cut off, or silent, with the login on its way
            expect(startFailure('m', null, '[lite-runner] sending the login\n')).toBeInstanceOf(LoginRefused);
            // and before it
            const down =
                'error: Unable to connect. Is the computer able to access the url?\n      at async fetchChecksums (cache.ts:134:23)';
            expect(startFailure('m', null, '')).not.toBeInstanceOf(LoginRefused);
            expect(startFailure('m', 1, down)).not.toBeInstanceOf(LoginRefused);
        });
    });

    test('a long wait is sat out of the world, and the client logs in again when it ends', async () => {
        const fixed = 30 * MIN;
        const r = await run({
            runs: [
                { ms: 1_000, end: died },
                { ms: 0, end: end('complete') },
            ],
            codeChanged: (_, now) => now >= fixed,
        });
        // one at the wait, one at the route's end
        expect(r.logouts).toEqual([1_000, fixed + 1_000]);
        expect(r.clients).toEqual([fixed]);
        expect(r.starts).toEqual([0, fixed]);
    });

    test('the route over, or the supervisor stopped, leaves the bot out of the world', async () => {
        expect(await run({ runs: [{ ms: 5_000, end: end('complete') }] })).toMatchObject({ out: true });
        expect(await run({ runs: [{ ms: 5_000, end: end('cap') }] })).toMatchObject({ out: true });
        const stopped = await run({ runs: [{ ms: Infinity, end: end('complete') }], stopAt: 10_000 });
        expect(stopped).toMatchObject({ how: 'stopped', out: true });
    });

    test('a short wait between starts is not worth a relog', async () => {
        const r = await run({
            runs: [
                { ms: 1_000, end: end(null) },
                { ms: 1_000, end: end('complete') },
            ],
        });
        expect(r.starts).toEqual([0, 1_000 + BACKOFF_MS[1]]);
        expect(r.logouts).toEqual([2_000 + BACKOFF_MS[1]]);
    });

    test('a logout that does not take is tried again, and said once', async () => {
        const r = await run({
            runs: [
                { ms: 1_000, end: died },
                { ms: 0, end: end('complete') },
            ],
            codeChanged: (_, now) => now >= 1_000 + 3 * LOGOUT_RETRY_MS,
            logOut: now => now > 1_000 + LOGOUT_RETRY_MS,
        });
        expect(r.logouts.slice(0, 3)).toEqual([1_000, 1_000 + LOGOUT_RETRY_MS, 1_000 + 2 * LOGOUT_RETRY_MS]);
        expect(r.pings.filter(p => p.includes('could not log the bot out'))).toHaveLength(1);
    });

    test('a bot another controller drives is never logged out', async () => {
        const r = await run({
            runs: [],
            status: () => ({ ...FINE, controllers: 1 }),
            stopAt: MIN,
        });
        expect(r.logouts).toEqual([]);
    });

    test('stopped while the client logs in: its login is waited for, then logged out', async () => {
        let loggedIn = Infinity;
        const s: Script = {
            runs: [],
            status: now => ({ ...FINE, inGame: now > loggedIn }),
            startClient: now => {
                loggedIn = now;
                s.stopAt = now;
            },
        };
        const r = await run(s);
        expect(r).toMatchObject({ how: 'stopped', out: true, starts: [] });
        expect(r.logouts).toHaveLength(1);
    });

    test('a status that does not answer once is no sign the bot is out', async () => {
        let asked = 0;
        const r = await run({
            runs: [{ ms: 5_000, end: end('complete') }],
            status: now => (now >= 5_000 && asked++ === 0 ? null : FINE),
        });
        expect(r.out).toBe(true);
        expect(r.pings.filter(p => p.includes('could not log'))).toEqual([]);
    });

    test('a refused logout is tried again before the supervisor ends', async () => {
        let tries = 0;
        const r = await run({ runs: [{ ms: 5_000, end: end('complete') }], logOut: () => ++tries > 2 });
        expect(r).toMatchObject({ how: 'complete', out: true });
        expect(r.logouts).toHaveLength(3);
        expect(r.pings.filter(p => p.includes('could not log'))).toEqual([]);
    });

    test('a logout that never takes ends after LOGOUT_TRIES, and is said', async () => {
        const r = await run({ runs: [{ ms: 5_000, end: end('complete') }], logOut: () => false });
        expect(r.logouts).toHaveLength(LOGOUT_TRIES);
        expect(r.pings.filter(p => p.includes('could not log the bot out'))).toHaveLength(1);
    });

    test('a client that hangs in a long wait is replaced, and the new one logs out', async () => {
        const hung = 20_000;
        const r = await run({
            runs: [
                { ms: 1_000, end: died },
                { ms: 0, end: end('complete') },
            ],
            // the first logout fails, and by the next try the client says nothing
            status: (now, w) => ({ ...FINE, stateAge: w.clients === 0 && now >= hung ? now : 100 }),
            logOut: (now, w) => now > hung && w.clients > 0,
            codeChanged: (_, now) => now >= 30 * MIN,
        });
        expect(r.clients[0]).toBe(1_000 + LOGOUT_RETRY_MS);
        expect(r.out).toBe(true);
    });

    test('another controller is waited for, never pushed off', async () => {
        const leaves = 3 * MIN;
        const r = await run({
            runs: [{ ms: 0, end: end('complete') }],
            status: now => ({ ...FINE, controllers: now < leaves ? 1 : 0 }),
        });
        expect(r.starts).toEqual([leaves]);
        expect(r.pings.filter(p => p.includes('another controller'))).toHaveLength(1);
    });

    test("someone else's client is used, and waited for when it hangs", async () => {
        const used = await run({ runs: [{ ms: 0, end: end('complete') }], client: () => 'none' });
        expect(used.clients).toEqual([]);
        const r = await run({
            runs: [{ ms: 0, end: end('complete') }],
            client: () => 'none',
            status: now => (now < MIN ? { ...FINE, stateAge: 50_000 } : FINE),
        });
        expect(r.clients).toEqual([]);
        expect(r.starts).toEqual([MIN]);
        // ours has exited and another has the bot
        const taken = await run({ runs: [{ ms: 0, end: end('complete') }], client: () => 'gone' });
        expect(taken.clients).toEqual([]);
    });

    test('a reload starts it at once; nothing left to play waits for changed code, or IDLE_RETRY_MS', async () => {
        const done = { ms: 0, end: end('complete') };
        const reload = await run({ runs: [{ ms: 1000, end: end('reload') }, done] });
        expect(reload.starts).toEqual([0, 1000]);
        const stops = Array.from({ length: PUT_OFF_TRIES }, () => ({ ms: 1000, end: end('put-off') }));
        const fixed = await run({ runs: [...stops, done], codeChanged: (_, now) => now >= 5 * MIN });
        expect(fixed.starts.at(-1)).toBe(5 * MIN);
        const idle = await run({ runs: [...stops, done] });
        expect(idle.starts.at(-1)! - idle.starts.at(-2)!).toBe(1000 + IDLE_RETRY_MS);
        // legs that failed one after another leave others to play: no long wait
        const inARow = stops.map(r => ({
            ...r,
            end: {
                ...r.end,
                result: { ...r.end.result!, stop: { ...r.end.result!.stop, code: FAILED_IN_A_ROW_CODE } },
            },
        }));
        const more = await run({ runs: [...inARow, done] });
        expect(more.starts.at(-1)! - more.starts.at(-2)!).toBe(1000 + BACKOFF_MS[PUT_OFF_TRIES]!);
        // one in which a leg met its goal is run again at once
        const played = await run({ runs: [{ ms: 1000, end: end('put-off', 1) }, done] });
        expect(played.starts).toEqual([0, 1000]);
    });

    /** A route process that prints these legs and has nothing left to play. */
    const process = (ms: number, legs: object[], kind: string | null = 'put-off') => {
        const out = routeOutput(() => {});
        for (const l of legs) out.line(`LEG ${JSON.stringify({ status: 'done', ...l })}`);
        return { ms, end: { ...end(kind, out.legsMet()), onlyShort: out.onlyShort() } };
    };
    const shop = { leg: 'guild-natures', goalMet: false };
    test('nothing left to play rings once, not at each pause nor at the next supervisor, and anew after a goal met', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'parked-'));
        const rung: string[] = [];
        const supervisor = () =>
            new ParkedRings({
                bot: 'b',
                failures: join(dir, 'route-failures.json'),
                status: join(dir, 'route-status.json'),
                since: 0,
                kept: join(dir, 'parked.json'),
                ping: line => void rung.push(line),
                log: () => {},
            });
        const stuck = process(2 * MIN, [shop]);
        const pauses = [...Array(PUT_OFF_TRIES + 2).fill(stuck), { ms: 0, end: end('complete') }];
        await run({ parked: supervisor(), runs: pauses });
        await run({ parked: supervisor(), runs: pauses });
        expect(rung).toEqual([expect.stringContaining('WATCHDOG b nothing-left: nothing left to play')]);
        const met = process(MIN, [{ leg: 'x', goalMet: true }]);
        await run({ parked: supervisor(), runs: [met, ...pauses] });
        expect(rung).toHaveLength(2);
    });

    test('the same leg going on short of its goal over and over reaches the pause', async () => {
        // however long its process runs
        for (const ms of [2 * MIN, 9 * MIN]) {
            const again = process(ms, [shop, { leg: 'guild-natures/kit', goalMet: true }]);
            const r = await run({ runs: [...Array(PUT_OFF_TRIES + 2).fill(again), { ms: 0, end: end('complete') }] });
            expect(gaps(r.starts).slice(-3)).toEqual(Array(3).fill(ms + IDLE_RETRY_MS));
            expect(r.pings.some(p => p.startsWith('nothing left to play'))).toBe(true);
        }
    });
    test('a long process cut off in the middle of a leg counts by its length, as does one with a failed or unjudged leg', async () => {
        const done = { ms: 0, end: end('complete') };
        const long = 9 * MIN;
        const waits = async (one: { ms: number; end: RunEnd }) =>
            gaps((await run({ runs: [...Array(PUT_OFF_TRIES + 2).fill(one), done] })).starts);
        const atOnce = Array(PUT_OFF_TRIES + 2).fill(long);
        for (const kind of ['reload', 'failed', 'killed', null])
            expect(await waits(process(long, [shop], kind))).toEqual(atOnce);
        expect(await waits(process(long, [shop, { leg: 'b', status: 'failed' }]))).toEqual(atOnce);
        expect(await waits(process(long, [shop, { leg: 'b' }]))).toEqual(atOnce);
    });
    test('a leg looked at once an hour, refused between, makes no login loop', async () => {
        const failed = [{ leg: 'gnome-errands', status: 'failed' }];
        for (const look of [MIN, 9 * MIN]) {
            // the look, then starts that find it refused until the hour is over
            const hour = [process(look, failed), ...Array(9).fill(process(1000, []))];
            const hours = [1, 2, 3, 4, 5, 6, 7, 8].flatMap(() => hour);
            const { clients } = await run({ runs: [...hours, { ms: 0, end: end('complete') }] });
            const most = (ms: number) =>
                Math.max(...clients.map(a => clients.filter(t => t >= a && t < a + ms).length));
            // no more than the starts that wait for changed code make by themselves
            expect([most(15 * MIN), most(60 * MIN)]).toEqual([2, 6]);
        }
    });
    test('reloads and crashes are no tries of a leg: they neither bring the pause closer nor put it off', async () => {
        const done = { ms: 0, end: end('complete') };
        const short = process(MIN, [shop]);
        const longest = async (...runs: { ms: number; end: RunEnd }[]) => {
            const { starts } = await run({ runs: [...runs, done] });
            return Math.max(...gaps(starts).map((g, i) => g - runs[i]!.ms));
        };
        for (const kind of ['reload', null]) {
            const cut = process(MIN, [shop], kind);
            expect(await longest(cut, cut, short)).toBeLessThan(IDLE_RETRY_MS);
            // nor do they start the count again
            expect(await longest(short, cut, short, cut, short)).toBe(IDLE_RETRY_MS);
        }
        const met = process(MIN, [{ leg: 'a', goalMet: true }]);
        expect(await longest(short, short, met, short, short)).toBeLessThan(IDLE_RETRY_MS);
    });
    test('one short leg beside legs that meet their goal pauses nothing', async () => {
        const plays = ['a', 'b', 'c', 'd', 'e', 'f'].map(leg => process(2 * MIN, [shop, { leg, goalMet: true }]));
        const r = await run({ runs: [...plays, { ms: 0, end: end('complete') }] });
        expect(gaps(r.starts)).toEqual(Array(plays.length).fill(2 * MIN));
    });

    test('a server that only answers from its database: the same growing pause, and it gets quiet', async () => {
        const notLive = { ms: 10_000, end: end('ironman-not-live') };
        notLive.end.result!.stop.code = 'ironman-not-live';
        const r = await run({ runs: Array.from({ length: 400 }, () => notLive), stopAt: 20 * 3_600_000 });
        expect(gaps(r.starts).slice(0, 3)).toEqual(UNANSWERED_BACKOFF_MS.slice(0, 3).map(ms => ms + 10_000));
        expect(r.starts.length).toBeLessThan(125);
        expect(r.pings.length).toBeLessThan(30);
        const back = await run({ runs: [notLive, { ms: 1000, end: end('complete') }] });
        expect(back.how).toBe('complete');
    });

    test('a leg that gained nothing has the bot logged out and in, and the route goes on at once', async () => {
        const r = await run({
            runs: [
                { ms: 30 * MIN, end: end('relog') },
                { ms: 1000, end: end('complete') },
            ],
        });
        expect(r.how).toBe('complete');
        expect(r.logouts).toHaveLength(2);
        expect(r.clients).toHaveLength(1);
        expect(r.starts[1]! - 30 * MIN).toBeLessThan(5_000);
        expect(r.pings.some(p => p.startsWith('logging the bot out and in again (leg: why)'))).toBe(true);
    });

    test('a bot that cannot be logged out is played on with', async () => {
        const runs = [
            { ms: 30 * MIN, end: end('relog') },
            { ms: 1000, end: end('complete') },
        ];
        const r = await run({ runs, logOut: now => now > 31 * MIN });
        expect(r.how).toBe('complete');
        expect(r.clients).toHaveLength(0);
        expect(r.kept).toEqual(['r/leg']);
    });

    test('a logout that takes a few tries is waited for, and one that never comes keeps the leg its login once alone', async () => {
        const late = await run({
            runs: [
                { ms: 30 * MIN, end: end('relog') },
                { ms: 1000, end: end('complete') },
            ],
            logOut: now => now > 30 * MIN + 2 * LOGOUT_AGAIN_MS,
        });
        expect(late.clients).toHaveLength(1);
        expect(late.kept).toEqual([]);
        const never = await run({
            runs: [...[1, 2, 3].map(() => ({ ms: 30 * MIN, end: end('relog') })), { ms: 1000, end: end('complete') }],
            logOut: () => false,
        });
        expect(never.kept).toEqual(['r/leg']);
    });

    test('the ticks without a gain are in its log as the route says them', () => {
        const said: string[] = [];
        const out = routeOutput(l => said.push(l));
        out.line('NO-GAIN {"ticks":1000,"at":"slayer/fight"}');
        out.line('NO-GAIN {"ticks":3000,"at":"slayer/fight","step":"the run ends"}');
        out.line('NO-GAIN {"ticks":0,"at":"slayer/fight"}');
        expect(said).toEqual([
            'no gain for 1000 ticks at slayer/fight',
            'no gain for 3000 ticks at slayer/fight: the run ends',
            'gaining again at slayer/fight',
        ]);
        out.line('NO-GAIN {"ticks":10000,"at":"slayer/fight","slow":"1 XP a 1,000 ticks, 900 before"}');
        out.line('NO-GAIN {"ticks":0,"at":"slayer/fight","slow":""}');
        expect(said.slice(3)).toEqual([
            'hardly any gain for 10000 ticks at slayer/fight: 1 XP a 1,000 ticks, 900 before',
            'back at its pace at slayer/fight',
        ]);
    });

    describe('a route that waits for a shelf', () => {
        const waits = (waitMs?: number): Script['runs'][number] => {
            const e = end('restock');
            Object.assign(e.result!.stop, { code: RESTOCK_CODE, ...(waitMs !== undefined && { waitMs }) });
            return { ms: 1000, end: e };
        };
        const over = { ms: 1000, end: end('complete') };

        test('is started again after that time, the bot logged out meanwhile, and no wait counts as a failure', async () => {
            const r = await run({ runs: [...Array.from({ length: 6 }, () => waits(400_000)), over] });
            expect(gaps(r.starts)).toEqual(Array.from({ length: 6 }, () => 401_000));
            expect(r.logouts.length).toBeGreaterThanOrEqual(6);
            expect(r.clients.length).toBe(6);
        });

        /** How long a drop leaves the bot out after `n` waits of 20 s of play each. */
        const out = async (n: number) => {
            let dropAt = Infinity;
            const r = await run({
                runs: [
                    ...Array.from({ length: n }, () => ({ ...waits(15 * MIN), ms: 20_000 })),
                    { ms: Infinity, end: end('killed') },
                    over,
                ],
                client: (now, w) => {
                    if (w.clients === n && dropAt === Infinity) dropAt = now + 50_000;
                    return w.clients === n && now >= dropAt ? 'gone' : 'running';
                },
                status: (now, w) => ({ ...FINE, inGame: !(w.clients === n && now >= dropAt) }),
            });
            return r.clients.find(c => c > dropAt)! - dropAt;
        };

        // before: 3 to 6 waits of 20 s each left it out for up to 603 s after the next drop
        test('a logout for it is no login that did not hold: the next drop is picked up as fast as any', async () => {
            expect(await out(6)).toBe(await out(1));
            expect(await out(6)).toBeLessThan(30_000);
        });

        test('a login that held until the wait clears the short ones before it', async () => {
            /** What a drop costs after five, each 10 s into its login, then a wait after `ms` of play. The first client is number 0. */
            const after = async (ms: number) => {
                const upAt: number[] = [];
                const gone = (now: number, n: number) => {
                    upAt[n] ??= now;
                    return n !== 5 && n < 7 && now >= upAt[n] + 10_000;
                };
                const drop = { ms: Infinity, end: end('killed') };
                const r = await run({
                    runs: [drop, drop, drop, drop, drop, { ...waits(15 * MIN), ms }, drop, over],
                    client: (now, w) => (gone(now, w.clients) ? 'gone' : 'running'),
                    status: (now, w) => ({ ...FINE, inGame: !gone(now, w.clients) }),
                });
                return r.clients[6]! - (upAt[6]! + 10_000);
            };
            expect([await after(20 * MIN), await after(MIN)]).toEqual([3_000, 603_000]);
        });

        test('one that takes long to end after its own logout is waited for all the same', async () => {
            const slow = { ...waits(15 * MIN), ms: 30_000 };
            const r = await run({
                runs: [slow, over],
                status: (now, w) => ({ ...FINE, inGame: w.clients > 0 || now < 15_000 }),
                killed: slow.end,
            });
            expect(r.starts[1]).toBeGreaterThanOrEqual(15 * MIN);
        });

        test('waits 5 to 15 minutes whatever it asks for, changed code included', async () => {
            const r = await run({
                runs: [waits(), waits(3_600_000), waits(3_600_000), over],
                codeChanged: (_, now) => now > 30 * MIN,
            });
            expect(gaps(r.starts)).toEqual(
                [RESTOCK_MIN_MS, RESTOCK_MAX_MS, RESTOCK_MIN_MS + 9 * MIN].map((ms, i) =>
                    i < 2 ? ms + 1000 : expect.any(Number),
                ),
            );
            const quick = await run({ runs: [waits(3_600_000), over], codeChanged: () => true });
            expect(gaps(quick.starts)).toEqual([RESTOCK_MIN_MS + 1000]);
        });
    });

    test('a server that never says what was saved: a pause of its own that grows, whatever the route did meanwhile', async () => {
        // each start does a leg and runs for six minutes: neither brings the answer nearer
        const silent = { ms: 6 * MIN, end: end('put-off', 1) };
        silent.end.result!.stop.code = STATUS_IN_DOUBT_CODE;
        const r = await run({ runs: Array.from({ length: 50 }, () => silent), stopAt: 5 * 3_600_000 });
        expect(r.how).toBe('stopped');
        const pauses = gaps(r.starts).map(g => g - 6 * MIN);
        for (const [i, ms] of pauses.entries())
            expect(ms).toBeGreaterThanOrEqual(UNANSWERED_BACKOFF_MS[Math.min(i, UNANSWERED_BACKOFF_MS.length - 1)]!);
        expect(r.starts.length).toBeLessThan(25);
        // once it answers the route goes on; after another end the pauses start again
        const other = { ms: 1000, end: end('failed', 1) };
        const back = await run({ runs: [silent, silent, other, silent, { ms: 1000, end: end('complete') }] });
        expect(back.how).toBe('complete');
        expect(gaps(back.starts).at(-1)).toBeLessThan(6 * MIN + UNANSWERED_BACKOFF_MS[1]);
    });

    test('a route with nothing left to play after its deaths waits for code changed since it started', async () => {
        const asked: number[] = [];
        const r = await run({
            runs: [
                { ms: 1_000, end: died },
                { ms: 0, end: end('complete') },
            ],
            codeChanged: (at, now) => {
                asked.push(at);
                return now >= 3_600_000;
            },
        });
        expect(r.starts[1]).toBe(3_600_000);
        // a change made while it ran may be the fix already: its new process loads it
        expect(asked.at(-1)).toBe(r.starts[0]!);
    });

    test('a route that ends by itself as its client leaves keeps its RESULT', async () => {
        const r = await run({
            runs: [{ ms: 31_000, end: end('complete') }],
            status: now => (now >= 30_000 ? { ...FINE, inGame: false } : FINE),
        });
        expect(r.how).toBe('complete');
        expect(r.clients).toEqual([]);
    });

    test('told to stop, it stops the route and starts nothing', async () => {
        const r = await run({ runs: [{ ms: Infinity, end: end(null) }], stopAt: 10_000 });
        expect(r).toMatchObject({ how: 'stopped', starts: [0], clients: [] });
    });
});

test('--looked holds for the first start alone', () => {
    expect(withoutLooked(['--from', 'a', '--looked'])).toEqual({ more: ['--from', 'a'], looked: true });
    expect(withoutLooked(['--from', 'a'])).toEqual({ more: ['--from', 'a'], looked: false });
});

test('routeOutput reads the RESULT, counts the legs that met their goal and says what is put off', () => {
    const pings: string[] = [];
    const out = routeOutput(l => void pings.push(l));
    for (const l of [
        'LEG {"leg":"a","status":"done","goalMet":true}',
        // went on with less than its goal, and a prep
        'LEG {"leg":"c","status":"done","goalMet":false}',
        'LEG {"leg":"b/kit","status":"done","goalMet":true}',
        'LEG {"leg":"b","status":"failed"}',
        'PUT-OFF {"leg":"b","kind":"failed","reason":"no axe","tries":2}',
        'DEATH {"leg":"b","tile":{"x":1,"z":2,"level":0},"by":"Kurask","lost":["Shark","Rope"]}',
        'DEATH {"leg":null,"tile":null,"by":null,"lost":[]}',
        'LEG {broken',
        'RESULT {"task":"route:r","status":"failed","stop":{"kind":"put-off","leg":"b","reason":"x"}}',
    ])
        out.line(l);
    expect(out.legsMet()).toBe(1);
    expect(out.result()?.stop.kind).toBe('put-off');
    expect(pings).toEqual([
        'put off b (try 2): failed: no axe',
        'died in b at (1,2,0), last hit by Kurask: lost Shark, Rope',
        'died in no leg, last hit by nothing seen: lost nothing seen',
    ]);
});
