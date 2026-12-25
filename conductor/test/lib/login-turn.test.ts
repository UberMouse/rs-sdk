import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
    allowCommand,
    clientTurn,
    endHold,
    endsForGood,
    endTry,
    goFirst,
    HANDLED_MS,
    HOLD_CODES,
    isUberBot,
    type LoginDeps,
    type LoginFiles,
    logInInTurn,
    logInOrWait,
    noLoginLine,
    REFUSED_GONE,
    loginFiles,
    mayKnock,
    mayLogInQuickly,
    passOnRefusal,
    QUICK_LOGINS,
    QUICK_WINDOW_MS,
    quickRefused,
    takeTurn,
    turnWait,
    wasAnswered,
    whatHolds,
    whatIsInTheWay,
    whatKeepsOut,
} from '../../lib/login-turn';
import { freshAlarm, look } from '../../lib/run-alarm';
import { LOGGED_IN_AGAIN, LoginRefused } from '../../lib/supervise';
import { wakes } from '../../lib/wake';
import { Logins, takeUp } from '../../../server/webclient/src/lite/line';

const files = (): LoginFiles => ({ path: join(mkdtempSync(join(tmpdir(), 'turn-')), 'far.example.json') });
const GATE = 'http://localhost:7801';
const onFile = (f: LoginFiles) => JSON.parse(readFileSync(f.path, 'utf8'));

const ended = (login: Promise<void>) =>
    login.then(
        () => null,
        (e: Error) => e,
    );
/** A bot that logs in on a clock of its own. */
function bot(name: string, f: LoginFiles, over: Partial<LoginDeps> = {}, from = 0) {
    const seen = {
        now: from,
        starts: [] as number[],
        lines: [] as string[],
        pings: [] as { at: number; line: string }[],
    };
    const deps: LoginDeps = {
        files: f,
        bot: name,
        gateway: GATE,
        start: async () => void seen.starts.push(seen.now),
        inGame: async () => false,
        stopped: () => seen.now > from + 600_000,
        allow: 'bun allow',
        log: line => void seen.lines.push(line),
        ping: line => void (seen.lines.push(line), seen.pings.push({ at: seen.now, line })),
        now: () => seen.now,
        sleep: async ms => void (seen.now += ms),
        lastSeen: () => null,
        ...over,
    };
    return {
        seen,
        logIn: () => ended(logInInTurn(deps)),
        logInOrWait: (before?: () => void) => ended(logInOrWait(deps, before)),
    };
}
const refusing = (code: number | null) => ({
    start: async () => {
        throw new LoginRefused('the server said no', code);
    },
});
/** `name` logs in at `from`, and the start of its client takes `ms`. */
const logsIn = async (f: LoginFiles, name: string, from: number, ms: number, meanwhile = () => {}) => {
    const b = bot(name, f, { start: async () => (meanwhile(), void (b.seen.now += ms)) }, from);
    expect(await b.logIn()).toBeNull();
};
/** Holds the file's lock, as another process would. */
function locked(f: LoginFiles): { [Symbol.dispose](): void } {
    mkdirSync(dirname(f.path), { recursive: true });
    const db = new Database(`${f.path}.lock`, { create: true });
    db.exec('BEGIN EXCLUSIVE');
    return { [Symbol.dispose]: () => db.close() };
}

test('30 s between two logins, 65 s after 8 of them with less than a minute between', () => {
    expect(turnWait([], 5)).toBe(0);
    expect(turnWait([0], 1_000)).toBe(29_000);
    const seven = [0, 1, 2, 3, 4, 5, 6].map(i => i * 30_000);
    expect(turnWait(seven, 180_000)).toBe(30_000);
    expect(turnWait([...seven, 210_000], 210_000)).toBe(65_000);
    expect(turnWait([...seven, 240_000], 240_000)).toBe(30_000);
});

test('a login later than now, from before the clock was set back, holds nobody and leaves the others in the count', async () => {
    expect(turnWait([10_000_000], 0)).toBe(0);
    expect(turnWait([5_000, 10_000_000], 6_000)).toBe(29_000);
    const f = files();
    writeFileSync(f.path, JSON.stringify({ logins: [10_000_000] }));
    const b = bot('UberBot1', f);
    expect(await b.logIn()).toBeNull();
    expect(b.seen.starts).toEqual([0]);
    const next = bot('UberBot2', f);
    expect(await next.logIn()).toBeNull();
    expect(next.seen.starts).toEqual([30_000]);
});

test("bots that knock without end never fill the server's counts: 30 with no pause of 60 s, 5 with none of 15 s", () => {
    const logins: number[] = [];
    let now = 0;
    while (logins.length < 200) {
        now += turnWait(logins, now);
        logins.push(now);
    }
    const longest = (pause: number) => {
        let most = 1;
        let count = 1;
        for (let i = 1; i < logins.length; i++) {
            count = logins[i]! - logins[i - 1]! >= pause ? 1 : count + 1;
            most = Math.max(most, count);
        }
        return most;
    };
    expect(longest(60_000)).toBe(8);
    expect(longest(15_000)).toBe(1);
});

test('the pause goes from the end of a slow login, whoever made it', async () => {
    for (const name of ['UberBot1', 'other']) {
        const f = files();
        const slow = bot(name, f, { start: async () => void (slow.seen.now += 50_000) });
        expect(await slow.logIn()).toBeNull();
        const next = bot('UberBot2', f, {}, 50_000);
        expect(await next.logIn()).toBeNull();
        expect(next.seen.starts).toEqual([80_000]);
    }
});

test('two processes that ask at once: one goes, the other hears of its try', async () => {
    const f = files();
    const code = `import { takeTurn } from ${JSON.stringify(join(import.meta.dir, '../../lib/login-turn.ts'))};
        await Bun.sleep(Number(process.argv[2]) - Date.now());
        console.log(JSON.stringify(takeTurn({ path: process.argv[1] }, process.argv[3], 'x', Date.now())));`;
    const at = String(Date.now() + 1_500);
    const said = await Promise.all(
        ['UberBot1', 'UberBot2'].map(async name => {
            const p = Bun.spawn([process.execPath, '-e', code, f.path, at, name], {
                stdout: 'pipe',
                stderr: 'inherit',
            });
            return JSON.parse(await new Response(p.stdout).text());
        }),
    );
    expect(said.filter(t => t.go)).toHaveLength(1);
    expect(said.filter(t => t.trying)).toHaveLength(1);
});

test('a refusal that may be meant for all keeps every bot out until somebody has looked', async () => {
    expect([...HOLD_CODES]).toEqual([4, 7, 9, 11, 16, 18]);
    for (const code of [4, 7, 9, 11, 16, 18]) {
        const f = files();
        expect(await bot('UberBot1', f, refusing(code)).logIn()).toMatchObject({ code, message: 'the server said no' });
        const held = bot('UberBot2', f, {}, 9_999_999);
        expect(await held.logIn()).toBeInstanceOf(LoginRefused);
        expect(held.seen.starts).toEqual([]);
        const other = bot('other', f);
        expect(await other.logIn()).toMatchObject({ code });
        expect(other.seen.starts).toEqual([]);
        expect(whatKeepsOut(f, 'other')).toContain(`UberBot1 at 1970`);
        // the first one stands
        endTry(f, 'UberBot3', 16, 7);
        expect(onFile(f).hold).toEqual({ bot: 'UberBot1', code, at: 0 });
        expect(endHold(f)).toContain(`UberBot1 at 1970-01-01T00:00:00.000Z (login code ${code})`);
        expect(whatHolds(f)).toBeNull();
        expect(await bot('UberBot2', f, {}, Date.now() + 60_000).logIn()).toBeNull();
    }
});

test('the refusal of an ordinary bot keeps every bot out, itself too', async () => {
    for (const code of [4, 7, 9, 11, 16, 18]) {
        const f = files();
        const other = bot('hrb', f, refusing(code));
        expect(await other.logIn()).toMatchObject({ code, message: 'the server said no' });
        expect(other.seen.lines.join()).toContain('until somebody has looked');
        expect(await bot('UberBot1', f, {}, 9_999_999).logIn()).toMatchObject({ code });
        expect(await bot('hrb', f, {}, 9_999_999).logIn()).toMatchObject({ code });
        expect(onFile(f).hold).toEqual({ bot: 'hrb', code, at: 0 });
    }
});

test('an ordinary bot ends for good at three codes alone, an UberBot at every refusal that may be for all', () => {
    expect([...endsForGood('hrb')]).toEqual([3, 4, 18]);
    expect([...new Set(endsForGood('UberBot1'))].toSorted((a, b) => a - b)).toEqual([3, 4, 7, 9, 11, 16, 18]);
});

test('a wrong password and a lost line hold nobody', async () => {
    const f = files();
    for (const code of [3, 5, 6, null])
        expect(await bot('UberBot1', f, refusing(code)).logIn()).toMatchObject({ code });
    expect(await bot('other', f, refusing(5)).logIn()).toMatchObject({ code: 5 });
    expect(whatHolds(f)).toBeNull();
    expect(endHold(f)).toBeNull();
    expect([isUberBot('uberbot12'), isUberBot('UberBot'), isUberBot('myUberBot1')]).toEqual([true, false, false]);
});

test('a try without an end holds the UberBots until that bot is in the game or somebody has looked', async () => {
    const f = files();
    expect(takeTurn(f, 'UberBot1', GATE, 0)).toEqual({ go: true });
    const waits = bot('UberBot2', f);
    expect((await waits.logIn())?.message).toContain('told to stop');
    expect(waits.seen.starts).toEqual([]);
    expect(waits.seen.lines.filter(l => l.startsWith('waiting: UberBot1 began to log in'))).toHaveLength(1);

    const asked: string[] = [];
    const goes = bot('UberBot2', f, { inGame: async (...who) => asked.push(who.join(' ')) > 2 });
    expect(await goes.logIn()).toBeNull();
    expect(asked).toEqual(Array(3).fill(`UberBot1 ${GATE}`));
    // 30 s from when it was seen in the game
    expect(goes.seen.starts).toEqual([40_000]);

    takeTurn(f, 'UberBot1', GATE, 9_999_999);
    expect(whatIsInTheWay(f)).toContain('UberBot1 began to log in');
    // no reason to refuse a start: that one waits for its turn
    expect(whatHolds(f)).toBeNull();
    expect(endHold(f)).toContain('nothing says how that ended');
    expect(onFile(f).trying).toBeUndefined();
    expect(whatIsInTheWay(f)).toBeNull();
});

test('a client refused with a code that can pass keeps no ordinary supervisor out, and one for all goes over it', async () => {
    const f = files();
    expect(quickRefused(f, 'hrb', 5, 10)).toBe(true);
    expect(await bot('UberBot1', f, {}, 9_999_999).logIn()).toMatchObject({ code: 5 });
    expect(whatKeepsOut(f, 'hrb')).toBeNull();
    expect(await bot('hrb', f, {}, 20).logIn()).toBeNull();
    expect(await bot('hrb', f, refusing(9), 30).logIn()).toMatchObject({ code: 9 });
    expect(onFile(f).hold).toEqual({ bot: 'hrb', code: 9, at: 30 });
});

const HOUR = 3_600_000;
/** `name` logs in an hour before now, for up to three hours, and somebody runs `allow` after one: the file has the real time of that. */
function lookedAtLater(name: string, f: LoginFiles, refusals: (number | null)[], over: Partial<LoginDeps> = {}) {
    const from = Date.now() - HOUR;
    let now = from;
    const tries: number[] = [];
    const b = bot(name, f, {
        now: () => now,
        sleep: async ms => {
            now += ms;
            if (now - from >= HOUR && now - ms - from < HOUR) endHold(f);
        },
        stopped: () => now > from + 3 * HOUR,
        lastSeen: () => from - 12_000,
        ping: line => void b.seen.pings.push({ at: now - from, line }),
        start: async () => {
            tries.push(now - from);
            const code = refusals.shift();
            if (code !== undefined) throw new LoginRefused('the server said no', code);
        },
        ...over,
    });
    return { ...b, tries };
}

describe('a bot that a refusal keeps out', () => {
    test('says so at once, asks the server nothing more and goes on by itself after `allow`', async () => {
        for (const name of ['hrb', 'UberBot1'])
            for (const code of HOLD_CODES) {
                const b = lookedAtLater(name, files(), [code]);
                expect(await b.logInOrWait()).toBeNull();
                expect(b.tries).toHaveLength(2);
                expect(b.tries[1]).toBeGreaterThanOrEqual(HOUR);
                expect(b.seen.pings).toHaveLength(1);
                const { at, line } = b.seen.pings[0]!;
                expect(at).toBe(0);
                expect(wakes(line)).toBe(true);
                expect(line).toContain(`login-refused code ${code} (`);
                expect(line).toContain('last seen in the game 12 s ago');
                expect(line).toEndWith('after `bun allow`');
                // else the message to the conductor loses the command
                expect(line.length).toBeLessThan(440);
                expect(b.seen.lines.at(-1)).toBe(REFUSED_GONE);
            }
    });

    test('does so for a refusal of another bot, and for one its own client got', async () => {
        const f = files();
        await bot('UberBot1', f, refusing(16), Date.now() - 2 * HOUR).logIn();
        const held = lookedAtLater('hrb', f, [], { lastSeen: () => null });
        expect(await held.logInOrWait()).toBeNull();
        expect(held.tries).toEqual([HOUR]);
        expect(held.seen.pings.map(p => p.line).join()).toMatch(/code 16 .*the answer to UberBot1.*A first login/);

        const g = files();
        let refusal: { code: number; at: number } | null = { code: 11, at: Date.now() - HOUR };
        const its = lookedAtLater('hrb', g, []);
        const before = () => void (refusal && passOnRefusal(g, 'hrb', refusal, () => (refusal = null)));
        expect(await its.logInOrWait(before)).toBeNull();
        expect(its.tries).toEqual([HOUR]);
        expect(its.seen.pings.map(p => p.at)).toEqual([0]);
    });

    test('is let in by a file that cannot be read, but not after a refusal of its own', async () => {
        const f = files();
        writeFileSync(f.path, '[]');
        const b = lookedAtLater('hrb', f, [9]);
        expect(await b.logInOrWait()).toBeNull();
        expect(b.tries).toEqual([0, HOUR]);
    });

    test('is told to stop while it waits, and comes back to any other code itself', async () => {
        const b = lookedAtLater('hrb', files(), [16]);
        const stops = lookedAtLater('hrb', files(), [16], { stopped: () => true });
        expect((await stops.logInOrWait())?.message).toContain('told to stop');
        expect(stops.tries).toEqual([0]);
        expect(await b.logInOrWait()).toBeNull();
        for (const code of [3, 5, 8, 12, 13, 14, 21, null]) {
            const other = lookedAtLater('hrb', files(), [code]);
            expect(await other.logInOrWait()).toMatchObject({ code });
            expect(other.seen.pings).toEqual([]);
        }
    });

    test('stands in alarm.json until it is allowed, and the thread of the run hears of it once', () => {
        const line = 'WATCHDOG hrb login-refused code 9 (login limit), at 1970. After `bun allow`';
        const seen = lookAt([line, 'some other line']);
        expect(seen.loginRefused).toBe(line);
        expect(seen.outbox.map(m => m.text).join()).toContain(line);
        expect(lookAt([line, REFUSED_GONE]).loginRefused).toBeUndefined();
        // the route may end by an error of its own after it
        const crashed = 'WATCHDOG hrb crashed: Error: x | at y';
        const both = lookAt([crashed, line, crashed]);
        expect([both.loginRefused, both.crash]).toEqual([line, expect.stringContaining(crashed)]);
        const away = noLoginLine('hrb', 10, 'login refused (14)');
        expect(wakes(away)).toBe(true);
        expect(lookAt([away, 'the client does not start (try 9): x']).noLogin).toBe(away);
        expect(lookAt([away, LOGGED_IN_AGAIN]).noLogin).toBeUndefined();
    });
});

/** When a new supervisor of `name`, up at `at`, sends its login. */
const nextLogin = async (f: LoginFiles, name: string, at: number) => {
    const b = bot(name, f, {}, at);
    expect(await b.logIn()).toBeNull();
    return b.seen.starts[0];
};
/** A supervisor that is killed in the middle of a start at 0. */
const killedInStart = async (name: string, f: LoginFiles) => {
    void bot(name, f, { start: () => new Promise(() => {}) }).logIn();
    await Bun.sleep(0);
};

describe('no second login of a bot while the server may still be at its last one', () => {
    test('its client was killed, or stopped by its supervisor, during a login of its own', async () => {
        const f = files();
        expect(mayLogInQuickly(f, 'hrb', 1_000)).toBe(true);
        expect(await nextLogin(f, 'hrb', 4_000)).toBe(1_000 + HANDLED_MS);
        const got = files();
        mayLogInQuickly(got, 'hrb', 1_000);
        wasAnswered(got, 'hrb');
        expect(await nextLogin(got, 'hrb', 4_000)).toBe(4_000);
        expect(await nextLogin(f, 'other', 4_000)).toBe(4_000);
    });

    test('its supervisor was killed during the start of a client', async () => {
        const f = files();
        await killedInStart('hrb', f);
        // the new one has stopped that client just now
        expect(await nextLogin(f, 'hrb', 5_000)).toBe(5_000 + HANDLED_MS);
        const got = files();
        await killedInStart('hrb', got);
        clientTurn('far.example', 'hrb', got, () => 3_000);
        expect(await nextLogin(got, 'hrb', 5_000)).toBe(5_000);
    });

    test('a start was given up or cut off without an answer, or the world gave up on the login server', async () => {
        for (const code of [null, 8]) {
            const f = files();
            expect(await bot('hrb', f, refusing(code)).logIn()).toMatchObject({ code });
            expect(await nextLogin(f, 'hrb', 5_000)).toBe(HANDLED_MS);
        }
        for (const start of [
            refusing(5).start,
            async () => {
                throw new Error('the server is down');
            },
        ]) {
            const f = files();
            expect(await bot('hrb', f, { start }).logIn()).not.toBeNull();
            expect(await nextLogin(f, 'hrb', 5_000)).toBe(5_000);
        }
    });

    test('its line was cut during a login of its own: the client waits too, an UberBot as well', () => {
        for (const name of ['hrb', 'UberBot1']) {
            const f = files();
            const turn = clientTurn('far.example', name, f, () => now);
            let now = 1_000;
            expect(turn.mayLogIn()).toBe(true);
            now = 1_000 + HANDLED_MS - 1;
            expect([turn.mayKnock(), turn.mayLogIn()]).toEqual(['open', 'open']);
            now++;
            expect([turn.mayKnock(), turn.mayLogIn()]).toEqual([true, true]);
            turn.answered();
            now += 21_000;
            expect(turn.mayLogIn()).toBe(true);
        }
    });

    test('a refusal that comes meanwhile keeps it out', async () => {
        const f = files();
        mayLogInQuickly(f, 'hrb', 1_000);
        const b = bot(
            'hrb',
            f,
            { sleep: async ms => void ((b.seen.now += ms), quickRefused(f, 'UberBot1', 9, 2_000)) },
            4_000,
        );
        expect(await b.logIn()).toMatchObject({ code: 9 });
        expect(b.seen.starts).toEqual([]);
    });
});

/** What run-host has in alarm.json after these lines of the log. */
const lookAt = (lines: readonly string[]) =>
    look(
        freshAlarm(0),
        { now: 0, log: lines.map(l => `1970-01-01T00:00:00.000Z ${l}`), revived: null, diskFreeGb: 50 },
        'UberBot2',
    );
const alarm = (lines: readonly string[]) => lookAt(lines).loginNote;

describe('a bot that waits for a login note nobody ended', () => {
    test('wakes the conductor once, when the note is older than any login takes', async () => {
        const f = files();
        takeTurn(f, 'UberBot1', GATE, 0);
        const b = bot('UberBot2', f, {}, 30_000);
        await b.logIn();
        // it comes back to the same note
        await b.logIn();
        expect(b.seen.pings).toHaveLength(1);
        const { at, line } = b.seen.pings[0]!;
        expect(at).toBeGreaterThan(65_000);
        expect(at).toBeLessThanOrEqual(70_000);
        expect(wakes(line)).toBe(true);
        for (const part of ['WATCHDOG UberBot2 ', 'UberBot1', '1970-01-01T00:00:00.000Z', '`bun allow`', 'refusal'])
            expect(line).toContain(part);
        // the next one is another
        endHold(f);
        const from = Date.now() + 60_000;
        takeTurn(f, 'UberBot3', GATE, from);
        const next = bot('UberBot2', f, {}, from);
        await next.logIn();
        expect(next.seen.lines[0]).toContain('is gone');
        expect(next.seen.pings.map(p => p.line.includes('UberBot3'))).toEqual([true]);
    });

    test('wakes nobody where the other bot turns up in the game or its login ends by then', async () => {
        for (const inGame of [true, false]) {
            const f = files();
            takeTurn(f, 'UberBot1', GATE, 0);
            const b = bot('UberBot2', f, {
                inGame: async () => {
                    if (b.seen.now >= 60_000 && !inGame) endTry(f, 'UberBot1', null, b.seen.now);
                    return b.seen.now >= 60_000 && inGame;
                },
            });
            expect(await b.logIn()).toBeNull();
            expect(b.seen.pings).toEqual([]);
        }
    });

    test('wakes too where the clock was set back since the note', async () => {
        const f = files();
        takeTurn(f, 'UberBot1', GATE, 9_999_999);
        const b = bot('UberBot2', f);
        await b.logIn();
        expect(b.seen.pings.map(p => p.at)).toEqual([70_000]);
    });

    test('stands in alarm.json by name until it goes on, or a new supervisor says it anew', async () => {
        const f = files();
        takeTurn(f, 'UberBot1', GATE, 0);
        const b = bot('UberBot2', f, { inGame: async () => b.seen.now >= 100_000 });
        expect(await b.logIn()).toBeNull();
        const said = b.seen.lines.findIndex(wakes);
        expect(alarm(b.seen.lines.slice(0, said))).toBeUndefined();
        const until = b.seen.lines.slice(0, said + 1);
        expect(alarm(until)).toContain('login-note of UberBot1');
        expect(alarm([...until, 'the client does not start (try 2): locked'])).toContain('login-note of UberBot1');
        expect(alarm(b.seen.lines)).toBeUndefined();
        expect(alarm([...until, 'supervising route r'])).toBeUndefined();
    });

    test('names the command with its server where that is not the public one', () => {
        expect(allowCommand('Pub.example', 'pub.example')).toBe('bun conductor/tools/bots.ts allow');
        expect(allowCommand('localhost:8890', 'pub.example')).toBe(
            'bun conductor/tools/bots.ts allow --server localhost:8890',
        );
    });
});

test('an ordinary bot logs in whatever is wrong with the file, and says so once', async () => {
    const corrupt = files();
    writeFileSync(corrupt.path, '{"logins":');
    const unwritable: LoginFiles = { path: '/proc/none/far.example.json' };
    for (const f of [corrupt, unwritable]) {
        const b = bot('other', f);
        expect([await b.logIn(), await b.logIn()]).toEqual([null, null]);
        expect(b.seen.starts).toEqual([0, 0]);
        expect(b.seen.lines).toHaveLength(1);
        // its own refusal stays what it is
        expect(await bot('other', f, refusing(4)).logIn()).toMatchObject({ code: 4 });
    }
    const f = files();
    using _ = locked(f);
    const from = Date.now();
    const b = bot('other', f);
    expect(await b.logIn()).toBeNull();
    expect(b.seen.starts).toEqual([0]);
    expect(Date.now() - from).toBeLessThan(2_000);
});

test('an UberBot does not log in without the file, and says why', async () => {
    const corrupt = files();
    writeFileSync(corrupt.path, '[]');
    const busy = files();
    using _ = locked(busy);
    for (const [f, why] of [
        [corrupt, 'cannot be read (not a list of logins)'],
        [busy, 'locked'],
    ] as const) {
        const b = bot('UberBot1', f);
        const e = await b.logIn();
        expect(e?.message).toContain('the logins on file are not to be had');
        expect(e?.message).toContain(why);
        expect(e).not.toBeInstanceOf(LoginRefused);
        expect(b.seen.starts).toEqual([]);
    }
    expect(whatHolds(corrupt)).toContain('cannot be read');
    expect(endHold(corrupt)).toContain('cannot be read');
    expect(whatHolds(corrupt)).toBeNull();
}, 15_000);

test('a refusal that cannot be written stays the refusal, and its try holds the others', async () => {
    const f = files();
    let lock: ReturnType<typeof locked> | undefined;
    const b = bot('UberBot1', f, {
        start: async () => {
            lock = locked(f);
            throw new LoginRefused('the server said no', 16);
        },
    });
    const e = await b.logIn();
    lock![Symbol.dispose]();
    expect(e).toBeInstanceOf(LoginRefused);
    expect(e).toMatchObject({ code: 16, message: 'the server said no' });
    expect(b.seen.lines.join()).toContain('not on file');
    expect(takeTurn(f, 'UberBot2', GATE, 9_999_999)).toMatchObject({ trying: { bot: 'UberBot1' } });
}, 15_000);

test('one file for a server however it is spelled, not in the cache; what an older build wrote there counts', async () => {
    const f = loginFiles('Far.Example');
    expect(f).toEqual(loginFiles('far.example'));
    expect(f.path).toBe(join(homedir(), '.local/state/rs-sdk/logins/far.example.json'));
    expect(f.old).toBe(join(homedir(), '.cache/rs-sdk/logins/far.example.json'));

    const old = files().path;
    writeFileSync(old, JSON.stringify({ logins: [0], hold: { bot: 'UberBot1', code: 9, at: 0 } }));
    const both: LoginFiles = { path: files().path, old };
    expect(await bot('UberBot2', both).logIn()).toMatchObject({ code: 9 });
    expect(endHold(both)).toContain('login code 9');
    expect(existsSync(old)).toBe(false);
    writeFileSync(old, JSON.stringify({ logins: [100_000_000_000_000] }));
    expect(takeTurn(both, 'UberBot2', GATE, 100_000_000_001_000)).toEqual({ waitMs: 29_000 });
});

const MIN = 60_000;
const LATE = 100 * MIN;
/** `name` takes its line up at `at`; its login leaves 5 s after its knock. */
const cut = (f: LoginFiles, name: string, at: number) => {
    let now = at;
    const turn = clientTurn('far.example', name, f, () => now);
    return turn.mayKnock() === true && ((now += 5_000), turn.mayLogIn());
};

/** A clock for several clients at once: it goes on when all of them sleep. */
function clock() {
    let now = LATE;
    const asleep: { at: number; wake: () => void }[] = [];
    return {
        now: () => now,
        sleep: (ms: number) => new Promise<void>(wake => void asleep.push({ at: now + ms, wake })),
        async run(until: Promise<unknown>) {
            let over = false;
            void until.finally(() => (over = true));
            for (;;) {
                await new Promise(r => setImmediate(r));
                if (over) return;
                const next = asleep.toSorted((a, b) => a.at - b.at)[0];
                if (!next) continue;
                asleep.splice(asleep.indexOf(next), 1);
                now = Math.max(now, next.at);
                next.wake();
            }
        },
    };
}

/** Each of `names` is cut `cuts` ms after its last login, one cut after the other; when its logins went, from LATE. */
async function play(names: string[], cuts: number[], f = files(), refuse?: number) {
    const c = clock();
    const went: Record<string, (number | 'leave')[]> = {};
    const knocks: Record<string, number> = {};
    const one = async (name: string) => {
        const logins = new Logins(LATE - 3_600_000);
        const turn = clientTurn('far.example', name, f, c.now);
        went[name] = [];
        knocks[name] = 0;
        for (const ms of [0, ...cuts]) {
            await c.sleep(ms);
            const got = await takeUp<string>(
                {
                    now: c.now,
                    sleep: c.sleep,
                    silentMs: () => Infinity,
                    stopped: () => false,
                    kept: async () => true,
                    refused: () => false,
                    turn,
                    open: async (go, _, knock) => {
                        if (!(await knock())) throw new Error('given up');
                        knocks[name]!++;
                        if (!(await go())) throw new Error('given up');
                        return 'in';
                    },
                },
                logins,
                c.now(),
            );
            went[name]!.push(got === 'leave' ? got : c.now() - LATE);
            if (got === 'leave') return;
            if (went[name]!.length === refuse) quickRefused(f, name, 16, c.now());
        }
    };
    await c.run(Promise.all(names.map(one)));
    return { went, knocks };
}

/** Whether `name` may log in; a login that may is answered. */
const ask = (f: LoginFiles, name: string, ms: number) => {
    const may = mayLogInQuickly(f, name, LATE + ms);
    if (may === true) wasAnswered(f, name);
    return may;
};
const withMain = () => {
    const f = files();
    goFirst(f, 'main');
    return f;
};

describe('a login of a client whose line broke', () => {
    test('is made at once while all bots here are at no more than half of the limits, this one counted in', () => {
        const f = files();
        // by device, of 5 with no pause of 15 s: the second goes, the third does not, nor before the pause is sure
        expect([0, 1, 2, 19_000].map(ms => mayLogInQuickly(f, `UberBot${ms}`, LATE + ms))).toEqual([
            true,
            true,
            'full',
            'full',
        ]);
        expect(mayLogInQuickly(f, 'UberBot4', LATE + 21_001)).toBe(true);
        // by address, of 30 with no pause of 60 s: a connection made ready counts, whether a login follows or not
        const g = files();
        const knocks = Array.from({ length: 20 }, (_, i) => mayKnock(g, 'UberBot1', LATE + i * 3_000));
        expect(knocks.filter(Boolean)).toHaveLength(14);
        expect(mayKnock(g, 'UberBot2', LATE + 13 * 3_000 + 65_000)).toBe(true);
    });

    test('counts the logins the supervisors made, and they count it', () => {
        const f = files();
        for (const at of [0, 1_000]) endTry(f, 'UberBot1', null, LATE + at);
        expect(mayLogInQuickly(f, 'UberBot2', LATE + 2_000)).toBe('full');
        expect(mayLogInQuickly(f, 'UberBot2', LATE + 30_000)).toBe(true);
        expect(takeTurn(f, 'UberBot3', GATE, LATE + 31_000)).toEqual({ waitMs: 29_000 });
        // connections alone fill the count too
        const knocks = Array.from({ length: 8 }, (_, i) => i * 1_000);
        expect(turnWait([], 8_000, knocks)).toBe(64_000);
        expect(turnWait([], 8_000, knocks.slice(1))).toBe(0);
    });

    describe('one login of a supervisor', () => {
        test('counts once by device: a line cut soon after it is taken up at once, and one more waits', async () => {
            for (const name of ['UberBot1', 'other']) {
                const f = files();
                await logsIn(f, name, LATE, 3_000);
                expect(mayLogInQuickly(f, name, LATE + 14_000)).toBe(true);
                expect(mayLogInQuickly(f, 'UberBot2', LATE + 15_000)).toBe('full');
            }
        });

        test('counts from its start to its end: the server got it anywhere between', async () => {
            const f = files();
            endTry(f, 'UberBot3', null, LATE - 5_000);
            // while it runs, longer than any pause
            await logsIn(f, 'other', LATE, 45_000, () =>
                expect(mayLogInQuickly(f, 'UberBot2', LATE + 40_000)).toBe('full'),
            );
            // within 15 s of the one before it and of now, if it was sent at the start or at the end
            expect(mayLogInQuickly(f, 'UberBot2', LATE + 46_000)).toBe('full');
        });

        test('counts twice by address: its client asks a second time after login code 6', async () => {
            const f = files();
            await logsIn(f, 'other', LATE, 3_000);
            const knocks = Array.from({ length: 15 }, (_, i) => mayKnock(f, 'other', LATE + 4_000 + i));
            expect(knocks.filter(Boolean)).toHaveLength(12);
        });

        test('counts twice where an older build has written since, which keeps only the two times', async () => {
            const f = files();
            await logsIn(f, 'other', LATE, 3_000);
            const { logins } = onFile(f);
            expect(logins).toHaveLength(2);
            writeFileSync(f.path, JSON.stringify({ logins }));
            expect(mayLogInQuickly(f, 'UberBot1', LATE + 14_000)).toBe('full');
        });
    });

    describe('counts by address with its knock as one connection', () => {
        test('four are four, and eight in one count make the next turn wait 65 s', () => {
            const f = files();
            const names = ['UberBot1', 'UberBot2', 'other'];
            for (let i = 0; i < 7; i++) expect(cut(f, names[i % 3]!, LATE + i * 25_000)).toBe(true);
            const last = LATE + 6 * 25_000 + 5_000;
            expect(takeTurn(f, 'UberBot4', GATE, last)).toEqual({ waitMs: 30_000 });
            expect(cut(f, 'other', last + 20_000)).toBe(true);
            expect(takeTurn(f, 'UberBot4', GATE, last + 25_000)).toEqual({ waitMs: 65_000 });
        });

        test('no more than half the limit goes in one count, by what the server gets', () => {
            const f = files();
            const went = Array.from({ length: 15 }, (_, i) => cut(f, `UberBot${i}`, LATE + i * 25_000));
            expect(went).toEqual([...Array(14).fill(true), false]);
        });

        test('a knock no login went over is one of its own, however near', () => {
            const f = files();
            let now = LATE;
            const turn = clientTurn('far.example', 'UberBot1', f, () => now);
            turn.mayKnock();
            now += 1_000;
            turn.mayKnock();
            now += 1_000;
            expect(turn.mayLogIn()).toBe(true);
            const { logins, knocks, quick } = onFile(f);
            expect(quick).toEqual([{ bot: 'UberBot1', at: LATE + 2_000, knock: LATE + 1_000 }]);
            // these two and six more fill a count of eight
            const more = Array.from({ length: 6 }, () => LATE + 3_000);
            expect(turnWait([...logins, ...more], LATE + 3_000, knocks, quick)).toBe(65_000);
            expect(turnWait([...logins, ...more.slice(1)], LATE + 3_000, knocks, quick)).toBe(30_000);
        });

        test('what an older build wrote counts as two', () => {
            const quick = { bot: 'UberBot1', at: 5_000 };
            const logins = [5_000, ...Array.from({ length: 6 }, () => 11_000)];
            expect(turnWait(logins, 11_000, [0], [quick])).toBe(65_000);
            expect(turnWait(logins, 11_000, [0], [{ ...quick, knock: 0 }])).toBe(30_000);
        });
    });

    describe('by the client’s own loop (lite/line.ts)', () => {
        test('one bot is back after a second cut, 5, 18 or 30 s after the first login', async () => {
            for (const [ms, back] of [
                [5_000, 10_500],
                [18_000, 18_000],
                [30_000, 30_000],
            ] as const) {
                const { went } = await play(['UberBot1'], [ms]);
                expect(went.UberBot1![1]).toBeWithin(back, back + 100);
            }
        });

        test('of two bots cut at once, who is over the count by device waits for it on its connection and goes', async () => {
            for (const names of [
                ['UberBot1', 'UberBot2'],
                ['UberBot1', 'other'],
            ])
                for (const ms of [5_000, 18_000, 30_000]) {
                    const { went, knocks } = await play(names, [ms]);
                    const all = Object.values(went).map(w => w[1] as number);
                    // both first logins are at 0: the count is clear at 20 s
                    for (const at of all) expect(at).toBeWithin(Math.max(ms, 20_000), Math.max(ms, 20_000) + 700);
                    expect(Object.values(knocks)).toEqual([2, 2]);
                }
        });

        test('a fourth in ten minutes does not go, and a refusal in between stops all', async () => {
            const { went } = await play(['UberBot1'], [30_000, 30_000, 30_000]);
            expect(went.UberBot1).toEqual([0, 30_000, 60_000, 'leave']);
            const f = files();
            const both = await play(['UberBot1', 'other'], [18_000], f, 1);
            expect(both.went).toEqual({ UberBot1: [0, 'leave'], other: ['leave'] });
        });
    });

    describe('of a bot that is no UberBot goes first', () => {
        test('two UberBots that ask before it leave it a place', () => {
            const f = withMain();
            expect(ask(f, 'UberBot1', 0)).toBe(true);
            expect(ask(f, 'UberBot2', 1)).toBe('full');
            expect(ask(f, 'main', 2_000)).toBe(true);
            // two of five in all, as ever
            expect(ask(f, 'main', 3_000)).toBe('full');
            expect(ask(f, 'UberBot2', 22_001)).toBe(true);
        });

        test('it asks first, and all are cut again when the count is clear: it has a place whoever is quicker', () => {
            const f = withMain();
            expect([ask(f, 'main', 0), ask(f, 'UberBot1', 1), ask(f, 'UberBot2', 2)]).toEqual([true, true, 'full']);
            expect([ask(f, 'UberBot2', 20_001), ask(f, 'UberBot1', 20_002)]).toEqual([true, 'full']);
            expect(ask(f, 'main', 20_003)).toBe(true);
        });

        test('it does not wait for a login under way, which has its place in both counts', async () => {
            const f = withMain();
            takeTurn(f, 'UberBot1', GATE, LATE - 10_000);
            const got = await play(['main', 'UberBot2'], [], f);
            expect(got.went.UberBot2).toEqual(['leave']);
            expect(got.went.main![0]).toBeWithin(0, 400);

            // by device: the one under way and one more
            const g = withMain();
            takeTurn(g, 'UberBot1', GATE, LATE - 10_000);
            expect([ask(g, 'other', 0), ask(g, 'main', 1)]).toEqual([true, 'full']);
            // by address: 13 with it, and the last place
            const h = withMain();
            takeTurn(h, 'UberBot1', GATE, LATE - 10_000);
            const knocks = Array.from({ length: 14 }, (_, i) => mayKnock(h, 'main', LATE + i));
            expect(knocks.filter(Boolean)).toHaveLength(13);
        });

        test('the UberBots leave it room for its three logins in the count by address', () => {
            const f = withMain();
            const knock = (name: string, i: number) => mayKnock(f, name, LATE + i * 100);
            expect(Array.from({ length: 12 }, (_, i) => knock('UberBot1', i)).filter(Boolean)).toHaveLength(11);
            expect([12, 13, 14, 15].map(i => knock('main', i))).toEqual([true, true, true, false]);
        });

        test('an UberBot that its supervisor has just started has its place by that', async () => {
            const f = withMain();
            await logsIn(f, 'UberBot1', LATE, 3_000);
            expect(ask(f, 'UberBot2', 5_000)).toBe('full');
            expect(ask(f, 'main', 5_001)).toBe(true);
            // and so has one of which an older build wrote no name
            const old = withMain();
            writeFileSync(old.path, JSON.stringify({ ...onFile(old), logins: [LATE] }));
            expect(ask(old, 'UberBot2', 5_000)).toBe('full');
        });

        test('both places are the UberBots’ where it does not play, or nothing says so', async () => {
            const over = Bun.spawn(['sleep', '60']);
            const dead = files();
            goFirst(dead, 'main', over.pid);
            expect(ask(dead, 'UberBot3', -60_000)).toBe(true);
            expect(ask(dead, 'UberBot4', -59_999)).toBe('full');
            over.kill(9);
            await over.exited;
            const file = (first?: unknown) => {
                const f = files();
                writeFileSync(f.path, JSON.stringify({ logins: [], first }));
                return f;
            };
            const reused = file([{ bot: 'main', pid: process.pid, start: '1' }]);
            for (const f of [dead, reused, file(), file('x'), file([null])])
                expect([ask(f, 'UberBot1', 0), ask(f, 'UberBot2', 1)]).toEqual([true, true]);
        });

        test('its client says so itself, and an UberBot’s does not', () => {
            const f = files();
            clientTurn('far.example', 'UberBot1', f);
            expect(existsSync(f.path)).toBe(false);
            clientTurn('far.example', 'main', f);
            expect(onFile(f).first).toMatchObject([{ bot: 'main', pid: process.pid }]);
            // somebody who looks at a login leaves it
            goFirst(f, 'main');
            takeTurn(f, 'UberBot1', GATE, LATE);
            endHold(f);
            expect(onFile(f).first).toHaveLength(1);
        });
    });

    test('is not made a fourth time in ten minutes by one bot', () => {
        const f = files();
        const at = Array.from({ length: QUICK_LOGINS + 1 }, (_, i) => mayLogInQuickly(f, 'UberBot1', LATE + i * MIN));
        expect(at).toEqual([true, true, true, false]);
        expect(mayLogInQuickly(f, 'UberBot2', LATE + 4 * MIN)).toBe(true);
        expect(mayLogInQuickly(f, 'UberBot1', LATE + QUICK_WINDOW_MS)).toBe(true);
    });

    test('is not made by anyone after any refusal of one, also beside an old try without an end', () => {
        for (const code of [5, 16]) {
            const f = files();
            takeTurn(f, 'UberBot3', GATE, LATE);
            quickRefused(f, 'other', code, LATE);
            for (const name of ['UberBot1', 'other']) {
                expect(mayKnock(f, name, LATE + 60 * MIN)).toBe(false);
                expect(mayLogInQuickly(f, name, LATE + 60 * MIN)).toBe(false);
            }
            expect(takeTurn(f, 'UberBot1', GATE, LATE + 60 * MIN)).toMatchObject({ hold: { bot: 'other', code } });
        }
    });

    test('of an UberBot is not made while the try of another may be under way, and is once no start takes that long', () => {
        for (const may of [mayKnock, mayLogInQuickly]) {
            const f = files();
            takeTurn(f, 'UberBot1', GATE, LATE);
            const { trying } = onFile(f);
            expect(may(f, 'UberBot2', LATE + 64_000)).toBe(false);
            // the clock was set back: nothing says how old it is
            expect(may(f, 'UberBot2', LATE - 60 * MIN)).toBe(false);
            expect(may(f, 'UberBot2', LATE + 66_000)).toBe(true);
            // the note stays, and a supervisor waits for it as ever
            expect(onFile(f).trying).toEqual(trying);
            expect(takeTurn(f, 'UberBot3', GATE, LATE + 60 * MIN)).toEqual({ trying });
        }
    });

    test('beside an old try has that one in its count', () => {
        const f = files();
        takeTurn(f, 'UberBot1', GATE, LATE);
        expect(mayLogInQuickly(f, 'UberBot2', LATE + 66_000)).toBe(true);
        expect(mayLogInQuickly(f, 'other', LATE + 67_000)).toBe('full');
    });

    test('that is refused beside an old try holds everybody until somebody has looked', async () => {
        const f = files();
        takeTurn(f, 'UberBot1', GATE, LATE);
        expect(mayLogInQuickly(f, 'other', LATE + 66_000)).toBe(true);
        quickRefused(f, 'other', 16, LATE + 67_000);
        for (const name of ['UberBot1', 'UberBot2', 'other'])
            for (const may of [mayKnock, mayLogInQuickly]) expect(may(f, name, LATE + 60 * MIN)).toBe(false);
        // a supervisor hears of the refusal, not of the note, and that bot in the game does not end it
        const held = bot('UberBot2', f, { inGame: async () => true }, LATE + 60 * MIN);
        expect(await held.logIn()).toMatchObject({ code: 16 });
        endHold(f);
        expect(mayKnock(f, 'other', Date.now() + 30_000)).toBe(true);
    });

    test('is not made by any bot without the file; one that another process holds is to be asked for again', () => {
        for (const name of ['UberBot1', 'other'])
            for (const may of [mayKnock, mayLogInQuickly]) {
                const corrupt = files();
                writeFileSync(corrupt.path, '{"logins":');
                expect(may(corrupt, name, LATE)).toBe(false);
                const held = files();
                {
                    using _ = locked(held);
                    expect(may(held, name, LATE)).toBe('locked');
                }
                expect(existsSync(held.path)).toBe(false);
                expect(may(held, name, LATE + 1_000)).toBe(true);
                expect(onFile(held)[may === mayKnock ? 'knocks' : 'logins']).toEqual([LATE + 1_000]);
            }
    });

    test('is counted by the time it is written at, not by when the lock was asked for', async () => {
        const f = files();
        const code = `import { mayLogInQuickly } from ${JSON.stringify(join(import.meta.dir, '../../lib/login-turn.ts'))};
            console.log('up');
            console.log(mayLogInQuickly({ path: process.argv[1] }, 'UberBot3', Date.now));`;
        const lock = locked(f);
        const p = Bun.spawn([process.execPath, '-e', code, f.path], { stdout: 'pipe' });
        const said = p.stdout.getReader();
        await said.read();
        await Bun.sleep(150);
        const before = Date.now();
        writeFileSync(f.path, JSON.stringify({ logins: [before] }));
        lock[Symbol.dispose]();
        expect(new TextDecoder().decode((await said.read()).value).trim()).toBe('true');
        expect(onFile(f).quick[0].at).toBeGreaterThanOrEqual(before);
    });

    test('counts what a clock since set back wrote a little later than now, and both of two in one millisecond', () => {
        for (const at of [LATE, LATE + 5_000]) {
            const f = files();
            writeFileSync(f.path, JSON.stringify({ logins: [at, at] }));
            expect(mayLogInQuickly(f, 'UberBot1', LATE + 1_000)).toBe('full');
        }
        // the old file's copy of the same login is no second one
        const both: LoginFiles = { path: files().path, old: files().path };
        for (const p of [both.path, both.old!]) writeFileSync(p, JSON.stringify({ logins: [LATE] }));
        expect(mayLogInQuickly(both, 'UberBot1', LATE + 1_000)).toBe(true);
    });

    test('is not made a fourth time either after somebody has looked at a refusal', () => {
        const f = files();
        const now = Date.now();
        for (let i = QUICK_LOGINS; i > 0; i--) expect(mayLogInQuickly(f, 'UberBot1', now - i * MIN)).toBe(true);
        mayKnock(f, 'UberBot1', now - 1_000);
        quickRefused(f, 'UberBot1', 16, now);
        expect(endHold(f)).toContain('login code 16');
        expect(onFile(f).knocks).toEqual([now - 1_000]);
        expect(mayLogInQuickly(f, 'UberBot1', Date.now() + 30_000)).toBe(false);
        expect(mayLogInQuickly(f, 'UberBot2', Date.now() + 30_000)).toBe(true);
    });

    test('that was refused holds all, though its client could not write it, before the supervisor waits for a turn', () => {
        const f = files();
        let forgotten = 0;
        const pass = (name: string, at = LATE) => {
            try {
                passOnRefusal(f, name, { code: 16, at }, () => forgotten++);
            } catch (e) {
                return e;
            }
            return null;
        };
        {
            using _ = locked(f);
            const e = pass('UberBot1');
            expect(e).toBeInstanceOf(Error);
            expect(e).not.toBeInstanceOf(LoginRefused);
            expect(forgotten).toBe(0);
        }
        expect(pass('UberBot1')).toMatchObject({ code: 16 });
        expect(forgotten).toBe(1);
        expect(onFile(f).hold).toEqual({ bot: 'UberBot1', code: 16, at: LATE });
        // one from before somebody looked holds nobody again
        endHold(f);
        expect(pass('UberBot1')).toBeNull();
        expect(whatHolds(f)).toBeNull();
    });

    test('two processes that ask at once for the last place: one gets it', async () => {
        const f = files();
        const code = `import { mayLogInQuickly } from ${JSON.stringify(join(import.meta.dir, '../../lib/login-turn.ts'))};
            await Bun.sleep(Number(process.argv[2]) - Date.now());
            console.log(mayLogInQuickly({ path: process.argv[1] }, process.argv[3], Date.now()));`;
        const at = Date.now() + 1_500;
        writeFileSync(f.path, JSON.stringify({ logins: [at - 5_000] }));
        const said = await Promise.all(
            ['UberBot1', 'UberBot2', 'UberBot3'].map(name =>
                new Response(
                    Bun.spawn([process.execPath, '-e', code, f.path, String(at), name], { stdout: 'pipe' }).stdout,
                ).text(),
            ),
        );
        expect(said.map(x => x.trim()).toSorted()).toEqual(['full', 'full', 'true']);
        expect(onFile(f).logins).toHaveLength(2);
    });
});
