import { afterEach, describe, expect, test } from 'bun:test';
import { type IronmanStatus, ironmanWatch, readIronmanStatus } from '../../lib/ironman-status';
import { countSaved, leftInLife, mayStillSave, resetShopLedger, savedSoFar } from '../../lib/shop-ledger';

const KEPT: IronmanStatus = {
    ironman: true,
    reason: 'none',
    pvpXp: 0,
    pvpXpLimit: 10_000,
    shopAdvantageGp: 0,
    shopAdvantageGpLimit: 1_000,
    source: 'live',
};
const answers =
    (body: unknown, status = 200) =>
    async () =>
        new Response(JSON.stringify(body), { status });

const LIVE = 'Iron Man status read from the live world: an Iron Man, 0 coins saved in shops';

/** A watch over these answers in order, the last one repeated; an Error is no answer. */
function watching(...list: (Partial<IronmanStatus> | Error)[]) {
    const lines: string[] = [];
    let reads = 0;
    const watch = ironmanWatch({
        read: async () => {
            const a = list[Math.min(reads++, list.length - 1)]!;
            if (a instanceof Error) throw a;
            return { ...KEPT, ...a };
        },
        warn: line => lines.push(line),
        sleep: async () => {},
    });
    const next = async () => {
        watch.ask();
        return await watch.lost();
    };
    return { next, watch, lines, reads: () => reads };
}

describe('readIronmanStatus', () => {
    test("asks for the bot by name and sends nothing else of anyone's", async () => {
        const seen: [string, RequestInit][] = [];
        const s = await readIronmanStatus('http://game', 'my bot', async (url, init) => {
            seen.push([url, init]);
            return new Response(JSON.stringify({ ...KEPT, username: 'my_bot' }));
        });
        expect(s).toEqual(KEPT);
        expect(seen[0]![0]).toBe('http://game/api/ironman?player=my%20bot');
        expect(Object.keys(seen[0]![1])).toEqual(['signal']);
    });

    test('an unknown player, or a page that is no status, is no answer', async () => {
        expect(readIronmanStatus('', 'a', answers({ error: 'Player not found' }, 404))).rejects.toThrow('HTTP 404');
        expect(readIronmanStatus('', 'a', answers({ error: 'x' }))).rejects.toThrow('not a status');
        expect(readIronmanStatus('', 'a', answers(null))).rejects.toThrow('not a status');
    });
});

const may = () => mayStillSave('Magic Guild Store', 563);
const readSum = async (body: unknown) => (await readIronmanStatus('', 'a', answers(body))).shopAdvantageGp;

describe('what the account may still save at overfull shelves', () => {
    afterEach(resetShopLedger);
    test('a sum that is not said, or counts to another limit, is no sum', async () => {
        const { shopAdvantageGp: _, ...unsaid } = KEPT;
        expect(await readSum(unsaid)).toBeNull();
        expect(await readSum({ ...KEPT, shopAdvantageGpLimit: 100 })).toBeNull();
        expect(await readSum({ ...KEPT, shopAdvantageGp: 7 })).toBe(7);
    });

    test('5 coins until the server has answered and again after no answer, else 25', async () => {
        const w = watching({}, new Error('HTTP 502'), {}, { shopAdvantageGp: null });
        const seen = [may()];
        for (let i = 0; i < 4; i++) {
            await w.next();
            seen.push(may());
        }
        expect(seen).toEqual([5, 25, 5, 25, 5]);
    });

    test('what is bought while the answer is on its way is added to it', async () => {
        const w = watching({ shopAdvantageGp: 30 });
        w.watch.ask();
        countSaved('Magic Guild Store', 563, 4);
        await w.watch.lost();
        expect(savedSoFar()).toBe(34);
    });
});

describe('ironmanWatch', () => {
    test('a kept status says nothing', async () => {
        const w = watching({});
        expect(await w.next()).toBeNull();
        expect(await w.next()).toBeNull();
        // who answered, once
        expect(w.lines).toEqual([LIVE]);
    });

    test('lost: the reason, for good, and it is not asked for again', async () => {
        const w = watching({ ironman: false, reason: 'ground_pickup' }, {});
        expect(await w.next()).toContain('ground_pickup');
        expect(await w.next()).toContain('ground_pickup');
        expect(w.reads()).toBe(1);
    });

    test('a counter above 0 is told, once for each time it grows', async () => {
        const w = watching({ pvpXp: 12 }, { pvpXp: 12 }, { pvpXp: 40, shopAdvantageGp: 7 });
        for (let i = 0; i < 4; i++) expect(await w.next()).toBeNull();
        expect(w.lines).toEqual([
            LIVE,
            'Iron Man: 12 of 10000 XP from fighting players',
            'Iron Man: 40 of 10000 XP from fighting players',
            'Iron Man: 7 of 1000 coins saved at overstocked shops',
        ]);
    });

    test('no answer is a line and no stop, and the next one counts again', async () => {
        const w = watching(new Error('HTTP 502'), { ironman: false, reason: 'trade' });
        expect(await w.next()).toBeNull();
        expect(w.lines).toEqual(['Iron Man status not read: HTTP 502']);
        expect(await w.next()).toContain('trade');
    });

    test('an account older than the status (an old save) is told once and played', async () => {
        const w = watching({ ironman: false, reason: 'legacy' });
        expect(await w.next()).toBeNull();
        expect(await w.next()).toBeNull();
        expect(w.lines).toHaveLength(2);
        expect(leftInLife()).toBe(1000);
    });

    test('only the live world says that there is no status, and it can take that back', async () => {
        const legacy = { ironman: false, reason: 'legacy' } as const;
        const db = { ...legacy, source: 'database' } as const;
        const w = watching(db, { shopAdvantageGp: 950 }, db, legacy, { shopAdvantageGp: 950 });
        const left = [];
        for (let i = 0; i < 5; i++) {
            expect(await w.next()).toBeNull();
            left.push(leftInLife());
        }
        expect(left).toEqual([1000, 50, 50, 1000, 50]);
        // nor does it say one is lost
        expect(await watching({ ironman: false, reason: 'trade', source: 'database' }).next()).toBeNull();
    });

    test('a start waits for the live world to answer, and says so where it never does', async () => {
        const db = { source: 'database' } as const;
        const late = watching(db, db, {});
        await late.next();
        expect(await late.watch.notLive()).toBeNull();
        expect(late.reads()).toBe(3);
        const never = watching(db);
        await never.next();
        expect(await never.watch.notLive()).toContain('database only');
        expect(never.reads()).toBe(5);
        // no answer at all is another matter: the route starts
        const silent = watching(new Error('HTTP 502'));
        await silent.next();
        expect(await silent.watch.notLive()).toBeNull();
    });

    test('a slow answer holds nothing up: it is acted on when it is there, and not asked for twice meanwhile', async () => {
        let answer!: (s: IronmanStatus) => void;
        let reads = 0;
        const watch = ironmanWatch({
            read: () => {
                reads++;
                return new Promise<IronmanStatus>(r => (answer = r));
            },
            warn: () => {},
        });
        watch.ask();
        expect(await watch.lost(1)).toBeNull();
        watch.ask();
        expect(reads).toBe(1);
        answer({ ...KEPT, ironman: false, reason: 'pvp_xp' });
        expect(await watch.lost(1000)).toContain('pvp_xp');
    });
});
