import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    ASK_EVERY_MS,
    BACK_OFF_MS,
    countPlayers,
    CROWD_MEAN_MS,
    CROWD_STALE_MS,
    crowdFeed,
    crowdKey,
    runWorldFeed,
} from '../../lib/crowd-feed';

const M = 60_000;
/** Counts of the five minutes up to `t`. */
const five = (t: number) => [4, 3, 2, 1, 0].map(n => t - n * M);
const ROOM = { x: 100, z: 200, radius: 10 };
const UPSTAIRS = { ...ROOM, level: 2 };
const dirs: string[] = [];
const file = () => {
    const dir = mkdtempSync(join(tmpdir(), 'world-feed-'));
    dirs.push(dir);
    return join(dir, 'world-feed.json');
};
afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true });
});

const kept = (at: number[], server = 'far.example') => {
    const path = file();
    const samples = at.map((t, i) => ({ at: t, counts: { [crowdKey(ROOM)]: 2 * i } }));
    writeFileSync(path, JSON.stringify({ server, notBefore: 0, samples }));
    return path;
};
const read = (path: string, now: number) => crowdFeed({ path, server: 'far.example', now: () => now }).at(ROOM);

/** Runs the feed on a clock of its own until `ms` have passed; what was asked, when, and what was said. */
const play = async (path: string, ms: number, answer: (n: number) => Response, from = 1_000_000) => {
    let now = from;
    const asked: { at: number; path: string }[] = [];
    const said: string[] = [];
    const stop = new AbortController();
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch: req => {
            asked.push({ at: now - from, path: new URL(req.url).pathname });
            return answer(asked.length);
        },
    });
    await runWorldFeed({
        origin: `http://127.0.0.1:${server.port}`,
        server: 'far.example',
        path,
        self: 'mybot',
        areas: [ROOM],
        log: m => said.push(m),
        signal: stop.signal,
        now: () => now,
        sleep: async t => {
            if (now + t > from + ms) stop.abort();
            else now += t;
        },
    });
    await server.stop(true);
    return { asked, said, end: now };
};
const good = () => Response.json([{ x: 101, z: 200, level: 0, name: 'Secret Name' }]);

const player = (x: number, level: number, name: string) => ({ x, z: 200, level, name });

describe('the reader', () => {
    test('the mean of the last minutes, and the age of the newest count', () => {
        const T = 10_000_000;
        // the first is half an hour before the newest: left out; the rest are 2, 4, 6, 8, 10
        const at = [CROWD_MEAN_MS, 4 * M, 3 * M, 2 * M, M, 0].map(ago => T - ago);
        expect(read(kept(at), T + 1000)).toEqual({ players: 6, age: 1000 });
        expect(read(kept(at.slice(2)), T + 1000)).toBeUndefined();
    });

    test('nothing for a stale, missing, broken or foreign file, one from later than now, and an area not counted', () => {
        const T = 10_000_000;
        expect(read(kept(five(T)), T + CROWD_STALE_MS)).toBeDefined();
        expect(read(kept(five(T)), T + CROWD_STALE_MS + 1)).toBeUndefined();
        expect(read(kept(five(T)), T - 1)).toBeUndefined();
        expect(read(kept([]), T)).toBeUndefined();
        expect(read(kept(five(T), 'other.example'), T)).toBeUndefined();
        expect(read('/nowhere/world-feed.json', T)).toBeUndefined();
        const broken = file();
        writeFileSync(broken, '{"server":');
        expect(read(broken, T)).toBeUndefined();
        expect(crowdFeed({ path: kept(five(T)), server: 'far.example', now: () => T }).at(UPSTAIRS)).toBeUndefined();
    });
});

test('players are counted by floor and distance, the bot itself left out, and no name is kept', () => {
    const answer = [player(100, 0, 'My Bot'), player(109, 0, 'a'), player(111, 0, 'b'), player(100, 2, 'c')];
    expect(countPlayers(answer, [ROOM, UPSTAIRS], 'my_bot')).toEqual({ [crowdKey(ROOM)]: 1, [crowdKey(UPSTAIRS)]: 1 });
    expect(() => countPlayers({ error: 'x' }, [ROOM], 'b')).toThrow();
    expect(() => countPlayers([{ name: 'x' }], [ROOM], 'b')).toThrow();
});

describe('the feed against a local endpoint', () => {
    test('one question a minute, one path, counts on file and no names', async () => {
        const path = file();
        const { asked, said, end } = await play(path, 4 * ASK_EVERY_MS, good);
        expect(asked).toEqual([0, 1, 2, 3, 4].map(n => ({ at: n * ASK_EVERY_MS, path: '/playerpositions' })));
        expect(said).toEqual([]);
        expect(readFileSync(path, 'utf8')).not.toContain('Secret');
        const feed = crowdFeed({ path, server: 'far.example', now: () => end });
        expect(feed.at(ROOM)).toEqual({ players: 1, age: 0 });
    });

    test('started again at once, it waits out the minute of the one before', async () => {
        const path = file();
        await play(path, 0, good);
        const again = await play(path, ASK_EVERY_MS, good, 1_000_000 + 5_000);
        expect(again.asked.map(a => a.at)).toEqual([ASK_EVERY_MS - 5_000]);
    });

    test.each([
        ['a refusal', () => new Response('no', { status: 403 })],
        ['a server error', () => new Response('no', { status: 502 })],
        ['an answer that is no list', () => new Response('<html>')],
        ['a redirect', () => Response.redirect('/elsewhere')],
    ])('%s: ten minutes between questions, said once, over a restart too', async (_, answer) => {
        const path = file();
        const { asked, said, end } = await play(path, 2 * BACK_OFF_MS, answer);
        expect(asked.map(a => a.at)).toEqual([0, BACK_OFF_MS, 2 * BACK_OFF_MS]);
        expect(asked.every(a => a.path === '/playerpositions')).toBe(true);
        expect(said).toHaveLength(1);
        const restart = await play(path, BACK_OFF_MS, answer, end + 1_000);
        expect(restart.asked).toHaveLength(1);
        expect(restart.said).toEqual([]);
    });

    test('it goes on by the minute once answered again', async () => {
        const { asked, said } = await play(file(), BACK_OFF_MS + ASK_EVERY_MS, n =>
            n === 1 ? new Response('', { status: 500 }) : good(),
        );
        expect(asked.map(a => a.at)).toEqual([0, BACK_OFF_MS, BACK_OFF_MS + ASK_EVERY_MS]);
        expect(said).toHaveLength(2);
    });
});
