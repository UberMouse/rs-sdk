import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GainWatch } from '../../lib/gain-watch';
import {
    dropRestocks,
    refillMs,
    RESTOCK_ALL,
    RESTOCK_MAX_MS,
    RESTOCK_MIN_MS,
    RESTOCK_TRIES,
    restockBook,
    CRASHES,
    UNDER_WAY_TICKS,
} from '../../lib/restock';

const dir = mkdtempSync(join(tmpdir(), 'restocks-'));
afterAll(() => rmSync(dir, { recursive: true }));

const line = (short: number, each: number) => ({ shop: 'Aubury', item: 'Mind rune', short, each });

let n = 0;
type Gains = Pick<GainWatch, 'last' | 'waiting'>;
/** Processes that share one file. */
const processes = () => {
    const path = join(dir, `${n++}.json`);
    const warned: string[] = [];
    const start = (gains?: Gains) => restockBook({ path, warn: m => warned.push(m), ...(gains && { gains }) });
    return { path, warned, start };
};
/** A look that finds `short` still wanted, with `got` bought since the last. */
const look = (short: number, got = 0, leg = 'magic') => ({
    leg,
    lacks: [line(short, 10)],
    bought: { 'mind rune': got },
});
/** The waits of looks each in a process of its own. */
const waits = (p: ReturnType<typeof processes>, looks: [short: number, got: number][]) =>
    looks.map(([short, got]) => p.start().wait('magic', look(short, got)));

describe('the waits for a sold-out shelf', () => {
    test('end after the second that brought nothing, over any number of processes and hours', () => {
        const p = processes();
        expect(p.start().left('magic')).toBe(true);
        expect(
            waits(p, [
                [100, 0],
                [100, 0],
                [100, 0],
                [100, 0],
            ]),
        ).toEqual([1, 2, null, null]);
        expect(p.start().left('magic')).toBe(false);
        // another leg has its own
        expect(p.start().wait('runes', look(5))).toBe(1);
        expect(p.warned).toEqual([]);
    });

    test('a later look that buys a share of it opens them again', () => {
        const p = processes();
        waits(p, [
            [100, 0],
            [100, 0],
            [100, 0],
        ]);
        expect(
            waits(p, [
                [80, 20],
                [80, 0],
                [80, 0],
            ]),
        ).toEqual([1, 2, null]);
    });

    test('go on to RESTOCK_TRIES in a row while each brings little, and past them where one brought its share', () => {
        const few = Array.from({ length: RESTOCK_TRIES + 1 }, (): [number, number] => [100, 1]);
        expect(waits(processes(), few)).toEqual([1, 2, 3, 4, 5, 6, null]);
        const share = Array.from({ length: RESTOCK_TRIES + 1 }, (): [number, number] => [50, 10]);
        expect(waits(processes(), share).at(-1)).toBe(1);
        // it came in full, and now another line is out
        const p = processes();
        waits(p, [
            [100, 0],
            [100, 1],
        ]);
        const other = { leg: 'magic', lacks: [{ ...line(9, 10), item: 'Air rune' }], bought: { 'mind rune': 100 } };
        expect(p.start().wait('magic', other)).toBe(1);
    });

    describe('for several lines', () => {
        /** The public run's order for the goutweed potions, 2026-12-23. */
        const SHORT = { 'Vial of water': 24, 'Eye of newt': 12, Vial: 14 };
        type Lot = Partial<Record<keyof typeof SHORT, number>>;
        /** The waits of looks that find `short` less what each brought. */
        const rows = (looks: Lot[]) => {
            const p = processes();
            const left: Record<string, number> = { ...SHORT };
            return looks.map(got => {
                for (const [item, count] of Object.entries(got)) left[item]! -= count;
                const lacks = Object.entries(left).flatMap(([item, count]) =>
                    count > 0 ? [{ ...line(count, 30), item }] : [],
                );
                const bought = Object.fromEntries(
                    Object.entries(got).map(([item, count]) => [item.toLowerCase(), count]),
                );
                return p.start().wait('herblore', { leg: 'herblore', lacks, bought });
            });
        };

        test('a share of one that brings little of all together begins no new row', () => {
            const water = { 'Vial of water': 1 };
            expect(rows([{}, {}, water, {}, { 'Eye of newt': 3, Vial: 1 }, water, water])).toEqual([
                1,
                2,
                3,
                4,
                5,
                6,
                null,
            ]);
        });

        test('one bought in full with nothing of the others ends within the row', () => {
            // 12 of 50 are over a sixth, once: then two that bring nothing
            expect(rows([{}, { 'Eye of newt': 12 }, {}, {}])).toEqual([1, 1, 2, null]);
            expect(rows([{}, { 'Eye of newt': 6 }, { 'Eye of newt': 6 }, {}, {}])).toEqual([1, 2, 3, 4, null]);
        });

        test('a sixth of each every time goes on', () => {
            const sixth = { 'Vial of water': 4, 'Eye of newt': 2, Vial: 3 };
            expect(rows([{}, sixth, sixth, sixth, sixth])).toEqual([1, 1, 1, 1, 1]);
        });

        test('an item listed twice, an order in parts, is credited once', () => {
            const p = processes();
            const others = [
                { ...line(50, 300), item: 'Law rune' },
                { ...line(100, 18), item: 'Water rune' },
            ];
            const first = [...others, { ...line(200, 18), item: 'Water rune' }];
            expect(p.start().wait('guild', { leg: 'guild', lacks: first })).toBe(1);
            // 35 of 350, not 70 of 385
            const then = [...others, { ...line(165, 18), item: 'Water rune' }];
            const bought = { 'water rune': 35 };
            expect(p.start().wait('guild', { leg: 'guild', lacks: then, bought })).toBe(2);
        });
    });

    test('are bounded in all, whatever they bring, until the leg is done', () => {
        const p = processes();
        const all = waits(
            p,
            Array.from({ length: 200 }, () => [10, 90]),
        );
        expect(all.filter(w => w !== null)).toHaveLength(RESTOCK_ALL);
        p.start().done('magic');
        expect(p.start().wait('magic', look(10))).toBe(1);
        dropRestocks(p.path);
        expect(p.start().wait('magic', look(10))).toBe(1);
    });

    test('name the leg that waits until it is played to another end', () => {
        const p = processes();
        expect(p.start().waiting()).toBeNull();
        p.start().wait('glass/buckets', look(8, 0, 'glass'));
        expect(p.start().waiting()).toBe('glass');
        p.start().played('temple');
        expect(p.start().waiting()).toBe('glass');
        p.start().played('glass');
        expect(p.start().waiting()).toBeNull();
    });

    test('a leg left behind stays so until a leg is done, or it runs something else', () => {
        const p = processes();
        p.start().leave('magic', 'a');
        expect([p.start().isLeft('magic', 'a'), p.start().isLeft('magic', 'b')]).toEqual([true, false]);
        expect(p.start().isLeft('wood', 'a')).toBe(false);
        p.start().idle();
        expect(p.start().isLeft('magic', 'a')).toBe(true);
        p.start().reached();
        expect(p.start().isLeft('magic', 'a')).toBe(false);
    });

    test('an item is known to be bare once the waits for it are used up, and no longer when it is not sold out', () => {
        const p = processes();
        const bare = (item: string, row = 'magic') => p.start().isBare(row, item);
        waits(p, [
            [100, 0],
            [100, 0],
        ]);
        expect(bare('Mind rune')).toBe(false);
        waits(p, [[100, 0]]);
        expect([bare('Mind rune'), bare('Law rune'), bare('Mind rune', 'runes')]).toEqual([true, false, false]);
        p.start().looked('magic', [line(5, 10)]);
        expect(bare('Mind rune')).toBe(true);
        // too few coins for it, say: that is no word on the shelf
        p.start().looked('magic', []);
        expect(bare('Mind rune')).toBe(false);
        waits(p, [[100, 0]]);
        p.start().done('magic');
        expect(bare('Mind rune')).toBe(false);
    });

    test('of two items short together, the one that came back is not bare', () => {
        const p = processes();
        const law = { shop: 'Magic Store owner', item: 'Law rune', short: 150, each: 300 };
        const go = (lacks: (typeof law)[]) => p.start().wait('guild', { leg: 'guild', lacks });
        go([law, { ...law, item: 'Fire rune', short: 30, each: 18 }]);
        go([law]);
        go([law]);
        expect([p.start().isBare('guild', 'Law rune'), p.start().isBare('guild', 'Fire rune')]).toEqual([true, false]);
    });

    test('a row that has waited is known for it in the next process, till it is done', () => {
        const p = processes();
        expect(p.start().satOut('magic')).toBe(false);
        p.start().wait('magic', look(1));
        expect(p.start().satOut('magic')).toBe(true);
        p.start().done('magic');
        expect(p.start().satOut('magic')).toBe(false);
    });

    test('a wait that cannot be counted is none', () => {
        const warned: string[] = [];
        const book = restockBook({ path: '/proc/none/restocks.json', warn: m => warned.push(m) });
        expect(book.wait('magic', look(1))).toBeNull();
        expect(warned).toHaveLength(1);
    });

    test('last as long as the slowest line takes, within 5 to 15 minutes', () => {
        expect(refillMs([line(10, 10)], 400)).toBe(RESTOCK_MIN_MS);
        expect(refillMs([line(10, 10), line(100, 10)], 400)).toBe(400_000);
        expect(refillMs([line(50, 300)], 400)).toBe(RESTOCK_MAX_MS);
    });
});

const XP = { gain: 'xp', what: '+1' } as const;
/**
 * A process that gained something before, begins it at tick 500 and sees `ticks` of it, in which it does `what`: gains something
 * before its first UNDER_WAY_TICKS are over, or after them too, or waits on purpose.
 */
const downIn = (
    p: ReturnType<typeof processes>,
    ticks = 1,
    leg = 'wood',
    as = 'a',
    what: 'early' | 'gain' | 'wait' | null = null,
) => {
    const gains: Gains = { last: { ...XP }, waiting: false };
    const book = p.start(gains);
    book.playing(leg, as, 500);
    if (what === 'early' || what === 'gain') gains.last = { ...XP };
    gains.waiting = what === 'wait';
    book.seen(500 + Math.min(ticks, UNDER_WAY_TICKS));
    if (what === 'gain') gains.last = { ...XP };
    book.seen(500 + ticks);
    return book;
};
const lastNow = (p: ReturnType<typeof processes>, leg = 'wood', as = 'a') => p.start().isLast(leg, as);

describe('a leg that takes its process down', () => {
    test('is last after so many in a row, counted once each, and not with another plan', () => {
        const p = processes();
        for (let i = 1; i < CRASHES; i++) {
            // a gain so soon may be a teleport's, however long it is played after it
            downIn(p, i * UNDER_WAY_TICKS - 1, 'wood', 'a', 'early');
            // processes that end before they play a leg add nothing
            for (let j = 0; j < CRASHES; j++) expect(lastNow(p)).toBe(false);
        }
        // nor does time alone help it, nor what was gained before it began
        downIn(p, 20 * UNDER_WAY_TICKS);
        expect(lastNow(p)).toBe(true);
        expect([p.start().crashes('wood'), p.start().crashes('mine')]).toEqual([CRASHES, 0]);
        expect(lastNow(p, 'wood', 'b')).toBe(false);
        // a crash in another leg takes nothing from it
        downIn(p, 1, 'mine');
        expect([lastNow(p), lastNow(p, 'mine')]).toEqual([true, false]);
        expect(p.start().cutOff()).toMatchObject({ leg: 'mine' });
    });

    test('starts anew once well under way, by a gain or at a wait on purpose, or ended by itself; an end that is said is none', () => {
        for (const clears of [
            (p: ReturnType<typeof processes>) => downIn(p, UNDER_WAY_TICKS + 1, 'wood', 'a', 'gain'),
            (p: ReturnType<typeof processes>) => downIn(p, UNDER_WAY_TICKS, 'wood', 'a', 'wait'),
            (p: ReturnType<typeof processes>) => downIn(p).ended('wood'),
        ]) {
            const p = processes();
            for (let i = 0; i < CRASHES; i++) downIn(p);
            clears(p);
            for (let i = 1; i < CRASHES; i++) downIn(p);
            expect(lastNow(p)).toBe(false);
        }
        const p = processes();
        for (let i = 0; i < 2 * CRASHES; i++) downIn(p).said();
        expect(lastNow(p)).toBe(false);
        expect(p.start().cutOff()).toMatchObject({ leg: 'wood' });
    });
});
