import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
    endHold,
    endsForGood,
    endTry,
    HOLD_CODES,
    isUberBot,
    type LoginDeps,
    type LoginFiles,
    logInInTurn,
    loginFiles,
    noteLogin,
    takeTurn,
    turnWait,
    whatHolds,
    whatIsInTheWay,
} from '../../lib/login-turn';
import { LoginRefused } from '../../lib/supervise';

const files = (): LoginFiles => ({ path: join(mkdtempSync(join(tmpdir(), 'turn-')), 'far.example.json') });
const GATE = 'http://localhost:7801';
const onFile = (f: LoginFiles) => JSON.parse(readFileSync(f.path, 'utf8'));

/** A bot that logs in on a clock of its own. */
function bot(name: string, f: LoginFiles, over: Partial<LoginDeps> = {}, from = 0) {
    const seen = { now: from, starts: [] as number[], lines: [] as string[] };
    const deps: LoginDeps = {
        files: f,
        bot: name,
        gateway: GATE,
        start: async () => void seen.starts.push(seen.now),
        inGame: async () => false,
        stopped: () => seen.now > from + 600_000,
        log: line => void seen.lines.push(line),
        now: () => seen.now,
        sleep: async ms => void (seen.now += ms),
        ...over,
    };
    return {
        seen,
        logIn: () =>
            logInInTurn(deps).then(
                () => null,
                (e: Error) => e,
            ),
    };
}
const refusing = (code: number | null) => ({
    start: async () => {
        throw new LoginRefused('the server said no', code);
    },
});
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

test('a refusal that may be meant for all holds every UberBot until somebody has looked, and no other bot', async () => {
    expect([...HOLD_CODES]).toEqual([4, 7, 9, 11, 16, 18]);
    for (const code of [4, 7, 9, 11, 16, 18]) {
        const f = files();
        expect(await bot('UberBot1', f, refusing(code)).logIn()).toMatchObject({ code, message: 'the server said no' });
        const held = bot('UberBot2', f, {}, 9_999_999);
        expect(await held.logIn()).toBeInstanceOf(LoginRefused);
        expect(held.seen.starts).toEqual([]);
        expect(await bot('other', f).logIn()).toBeNull();
        // the first one stands
        endTry(f, 'UberBot3', 16, 7);
        expect(onFile(f).hold).toEqual({ bot: 'UberBot1', code, at: 0 });
        expect(endHold(f)).toContain(`UberBot1 at 1970-01-01T00:00:00.000Z (login code ${code})`);
        expect(whatHolds(f)).toBeNull();
        expect(await bot('UberBot2', f, {}, Date.now() + 60_000).logIn()).toBeNull();
    }
});

test('the refusal of an ordinary bot holds the UberBots too, and never the other way round', async () => {
    for (const code of [4, 7, 9, 11, 16, 18]) {
        const f = files();
        const other = bot('hrb', f, refusing(code));
        expect(await other.logIn()).toMatchObject({ code, message: 'the server said no' });
        expect(other.seen.lines.join()).toContain('until somebody has looked');
        expect(await bot('UberBot1', f, {}, 9_999_999).logIn()).toMatchObject({ code });
        expect(await bot('hrb', f, {}, 9_999_999).logIn()).toBeNull();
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
    expect(waits.seen.lines).toHaveLength(1);
    expect(waits.seen.lines[0]).toContain('UberBot1 began to log in');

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

test('a login a client made by itself counts for the turn of the next UberBot', () => {
    const f = files();
    noteLogin(f, 100_000);
    expect(takeTurn(f, 'UberBot1', 'gw', 110_000)).toEqual({ waitMs: 20_000 });
});
