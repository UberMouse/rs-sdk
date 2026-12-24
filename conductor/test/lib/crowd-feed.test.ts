import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world } from '../world';
import {
    ASK_EVERY_MS,
    BACK_OFF_MS,
    countPlayers,
    CROWD_MEAN_MS,
    CROWD_STALE_MS,
    crowdFeed,
    crowdKey,
    runWorldFeed,
    worldFeedPath,
    feedIsKept,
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
const reader = (path: string, now: () => number, withSelf = false) =>
    crowdFeed({ path, server: 'far.example', now, withSelf });
const read = (path: string, now: number) => reader(path, () => now).at(ROOM);

/** Runs the feed on a clock of its own until `ms` have passed; what was asked, when, and what was said. */
const play = async (
    path: string,
    ms: number,
    answer: (n: number) => Response,
    from = 1_000_000,
    slept: () => Promise<void> = async () => {},
) => {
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
        areas: [ROOM],
        log: m => said.push(m),
        signal: stop.signal,
        now: () => now,
        lockWaitMs: 50,
        sleep: async t => {
            await slept();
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
        expect(reader(kept(five(T)), () => T).at(UPSTAIRS)).toBeUndefined();
    });
});

test('players are counted by floor and distance, and no name is kept', () => {
    const answer = [player(100, 0, 'My Bot'), player(109, 0, 'a'), player(111, 0, 'b'), player(100, 2, 'c')];
    expect(countPlayers(answer, [ROOM, UPSTAIRS])).toEqual({ [crowdKey(ROOM)]: 2, [crowdKey(UPSTAIRS)]: 1 });
    expect(() => countPlayers({ error: 'x' }, [ROOM])).toThrow();
    expect(() => countPlayers([{ name: 'x' }], [ROOM])).toThrow();
});

describe('the bot itself is taken off the counts', () => {
    const T = 10_000_000;
    /** A reader whose bot was seen at `x` on `level` at each of the last five minutes but the first `missed`. */
    const watched = (x: number, level = 0, missed = 0) => {
        let now = 0;
        const path = file();
        const samples = five(T).map(at => ({ at, counts: { [crowdKey(ROOM)]: 3 } }));
        writeFileSync(path, JSON.stringify({ server: 'far.example', notBefore: 0, samples }));
        const feed = reader(path, () => now, true);
        for (const at of five(T).slice(missed)) {
            now = at + 2_000;
            feed.observe(
                world()
                    .player({ at: { x, z: 200, level } })
                    .build(),
            );
        }
        return feed.at(ROOM)?.players;
    };
    test('where it stood in the area when they were made, and only there', () => {
        expect(watched(105)).toBe(2);
        expect(watched(111)).toBe(3);
        expect(watched(105, 1)).toBe(3);
    });
    test('a count made before anybody knew where it stood is left out', () => {
        expect(watched(105, 0, 1)).toBeUndefined();
    });
});

test('all checkouts share one file for a server, another for the next', () => {
    const env = { XDG_CACHE_HOME: '/c' };
    expect(worldFeedPath('far.example', env)).toBe('/c/rs-sdk/world-feed/far.example.json');
    expect(worldFeedPath('a/../b:80', env)).toBe('/c/rs-sdk/world-feed/a_.._b_80.json');
    expect(worldFeedPath('far.example', {})).toEndWith('/.cache/rs-sdk/world-feed/far.example.json');
});

describe('the feed against a local endpoint', () => {
    test('one question a minute, one path, counts on file and no names', async () => {
        const path = file();
        const { asked, said, end } = await play(path, 4 * ASK_EVERY_MS, good);
        expect(asked).toEqual([0, 1, 2, 3, 4].map(n => ({ at: n * ASK_EVERY_MS, path: '/playerpositions' })));
        expect(said).toEqual([]);
        expect(readFileSync(path, 'utf8')).not.toContain('Secret');
        const feed = reader(path, () => end);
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

    test('three feeds on one file ask once a minute between them', async () => {
        const path = file();
        let now = 1_000_000;
        const asked: number[] = [];
        const server = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch: () => {
                asked.push(now);
                return good();
            },
        });
        const stop = new AbortController();
        const sleeping: (() => void)[] = [];
        const feeds = [1, 2, 3].map(() =>
            runWorldFeed({
                origin: `http://127.0.0.1:${server.port}`,
                server: 'far.example',
                path,
                areas: [ROOM],
                log: () => {},
                signal: stop.signal,
                now: () => now,
                sleep: () => new Promise<void>(wake => sleeping.push(wake)),
            }),
        );
        for (let minute = 0; minute < 4; minute++) {
            while (sleeping.length < feeds.length) await Bun.sleep(1);
            now += ASK_EVERY_MS;
            // All of them wake in the same moment.
            for (const wake of sleeping.splice(0)) wake();
        }
        while (sleeping.length < feeds.length) await Bun.sleep(1);
        stop.abort();
        for (const wake of sleeping) wake();
        await Promise.all(feeds);
        await server.stop(true);
        expect(asked).toEqual([0, 1, 2, 3, 4].map(n => 1_000_000 + n * ASK_EVERY_MS));
    });

    test('a feed killed with the lock in its hand holds up no other', async () => {
        const path = file();
        const hold = `const { Database } = require('bun:sqlite'); const db = new Database(${JSON.stringify(`${path}.lock`)}, { create: true });
            db.exec('BEGIN EXCLUSIVE'); console.log('held'); setInterval(() => {}, 1000);`;
        const holder = Bun.spawn([process.execPath, '-e', hold], { stdout: 'pipe' });
        await holder.stdout.getReader().read();
        holder.kill('SIGKILL');
        await holder.exited;
        expect((await play(path, 0, good)).asked).toHaveLength(1);
    });

    test('a file held for longer than the wait asks nothing, says so once, and the feed goes on once it is let go', async () => {
        const path = file();
        const db = new Database(`${path}.lock`, { create: true });
        db.exec('BEGIN EXCLUSIVE');
        let minutes = 0;
        const { asked, said } = await play(path, 3 * ASK_EVERY_MS, good, undefined, async () => {
            if (++minutes === 2) db.close();
        });
        expect(asked.map(a => a.at)).toEqual([2 * ASK_EVERY_MS, 3 * ASK_EVERY_MS]);
        expect(said).toHaveLength(1);
        expect(said[0]).toContain('cannot be changed');
    });

    test.each([undefined, null, 'soon'])(
        'a file whose next time is %p is asked by the minute all the same',
        async notBefore => {
            const path = file();
            writeFileSync(path, JSON.stringify({ server: 'far.example', notBefore, samples: [] }));
            const { asked } = await play(path, 2 * ASK_EVERY_MS, good);
            expect(asked.map(a => a.at)).toEqual([0, ASK_EVERY_MS, 2 * ASK_EVERY_MS]);
        },
    );

    test('a sample that is none is passed over', () => {
        const path = kept(five(1_000_000));
        const f = JSON.parse(readFileSync(path, 'utf8'));
        writeFileSync(path, JSON.stringify({ ...f, samples: [null, 5, { at: 'x' }, ...f.samples] }));
        expect(read(path, 1_000_000)).toEqual({ players: 4, age: 0 });
        writeFileSync(path, JSON.stringify({ ...f, samples: [null] }));
        expect(read(path, 1_000_000)).toBeUndefined();
    });

    test('a file of samples without counts says nothing', () => {
        const path = file();
        const samples = five(1_000_000).map(at => ({ at }));
        writeFileSync(path, JSON.stringify({ server: 'far.example', notBefore: 0, samples }));
        expect(read(path, 1_000_000)).toBeUndefined();
    });

    test('it goes on by the minute once answered again', async () => {
        const { asked, said } = await play(file(), BACK_OFF_MS + ASK_EVERY_MS, n =>
            n === 1 ? new Response('', { status: 500 }) : good(),
        );
        expect(asked.map(a => a.at)).toEqual([0, BACK_OFF_MS, BACK_OFF_MS + ASK_EVERY_MS]);
        expect(said).toHaveLength(2);
    });
});

test('a feed is kept while one asks, also through its pause after a refusal, and no longer', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'feed-')), 'f.json');
    const at = (notBefore: number) => writeFileSync(path, JSON.stringify({ server: 's', notBefore, samples: [] }));
    expect(feedIsKept(path, 's', 1_000_000)).toBe(false);
    at(1_000_000 + ASK_EVERY_MS);
    expect(feedIsKept(path, 's', 1_000_000)).toBe(true);
    expect(feedIsKept(path, 'other', 1_000_000)).toBe(false);
    expect(feedIsKept(path, 's', 1_000_000 + 3 * ASK_EVERY_MS)).toBe(false);
    at(1_000_000 + BACK_OFF_MS);
    expect(feedIsKept(path, 's', 1_000_000 + BACK_OFF_MS)).toBe(true);
    at(1_000_000 + 9 * BACK_OFF_MS);
    expect(feedIsKept(path, 's', 1_000_000)).toBe(false);
});
