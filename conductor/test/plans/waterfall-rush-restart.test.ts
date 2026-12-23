// The Waterfall rush begun again with the client: the quest journal (waterfall_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import waterfallRush from '../../plans/waterfall-rush';
import { planView } from '../../lib/plan/view';
import { ended } from '../view';
import { world } from '../world';
import { type Resumed, resumed } from './resumed';

const ALMERA = "The boy, Hudon's looking for treasure in the waterfall.";
const HUDON = 'I found Hudon a short raft ride down the river. Maybe I need to do a little research.';
const BOOK = 'I found a book in the tourist office about Baxtorian.';

const FALLS_ROAD = { x: 2530, z: 3450 };
const ISLAND = { x: 2512, z: 3478 };

const runes = (air: number, earth: number, water: number) => ({
    "Glarial's amulet": 1,
    "Glarial's urn": 1,
    'Air rune': air,
    'Earth rune': earth,
    'Water rune': water,
});

/** The next step in Draynor Village after a death, with what was run before. */
const inDraynor = (before: Partial<Resumed>) =>
    resumed(waterfallRush, {
        quest: 'waterfall',
        journal: BOOK,
        at: { x: 3092, z: 3246 },
        held: { Coins: 200, Rope: 1 },
        ...before,
    });

describe('waterfall-rush begun again', () => {
    test.each([
        ['nothing read yet', FALLS_ROAD, [], undefined, 'journal-read'],
        ['Hudon is next', FALLS_ROAD, [], ALMERA, 'to-hudon'],
        ['Hudon has spoken, still on his island', ISLAND, [], HUDON, 'swim'],
        ['Hudon has spoken', FALLS_ROAD, [], HUDON, 'bookcase'],
        ['the book is not read', FALLS_ROAD, ['Book on baxtorian'], HUDON, 'read-book'],
        ['the book is read: the prayer first', FALLS_ROAD, ['Book on baxtorian'], BOOK, 'surface-on'],
        [
            'the pebble in hand: prayer before the walk past the moss giants',
            FALLS_ROAD,
            ["Glarial's pebble"],
            undefined,
            'surface-on',
        ],
        [
            'amulet and urn in hand: prayer before the walk',
            FALLS_ROAD,
            ["Glarial's amulet", "Glarial's urn"],
            undefined,
            'surface-on',
        ],
        ["Golrie's cellar: prayer before the journal", { x: 2540, z: 9560 }, [], undefined, 'cellar-on'],
        [
            'the cellar with the pebble: prayer before the ladder',
            { x: 2540, z: 9560 },
            ["Glarial's pebble"],
            undefined,
            'cellar-on',
        ],
        ["Glarial's tomb: prayer before the journal", { x: 2550, z: 9840 }, [], undefined, 'tomb-on'],
        ['the falls: prayer before the journal', { x: 2580, z: 9880 }, [], undefined, 'falls-on'],
    ])('%s', (_name, at, held, journal, next) => {
        expect(resumed(waterfallRush, { quest: 'waterfall', at, held, journal })).toBe(next);
    });

    const PILLAR_ROOM = { x: 2565, z: 9912 };
    test.each([
        ['the first pillar has its Air rune', runes(5, 6, 6), 'pillar-1-earth'],
        ['the third pillar lacks its Water rune', runes(3, 3, 4), 'pillar-3-water'],
    ])('%s', (_name, held, next) => {
        expect(resumed(waterfallRush, { quest: 'waterfall', at: PILLAR_ROOM, held })).toBe(next);
    });

    test('a rope already bought stays in the pack at the bank', () => {
        const bankPhase = waterfallRush.phases.find(p => p.name === 'start-bank')!;
        expect((bankPhase.params as { depositAllExcept: string[] }).depositAllExcept).toContain('Rope');
    });
});

type Shelves = Parameters<typeof planView>[1]['shelves'];
const next = (
    held: Record<string, number>,
    where: { x: number; z: number },
    {
        runs = {},
        counts = {},
        shelves,
    }: { runs?: Record<string, number>; counts?: Record<string, number>; shelves?: Shelves } = {},
) => {
    const w = Object.entries(held).reduce(
        (sum, [name, n], i) => sum.inv(name, n, { id: 10 + i }),
        world().player({ at: where }).quests({ waterfall: 'started' }),
    );
    const v = planView(w.build(), {
        def: waterfallRush,
        summaries: new Map(waterfallRush.phases.map(p => [p.name, ended(runs[p.name!] ?? 0)])),
        last: null,
        bank: null,
        ...(shelves && { shelves }),
        journal: { text: () => BOOK, age: () => 1 },
        slayer: undefined,
        counted: new Map(Object.entries(counts)),
    });
    return waterfallRush.phases.find(p => !p.when || p.when(v))?.name;
};

describe('waterfall-rush after a death', () => {
    // Lumbridge, 10 Hitpoints, one coin and the rope kept; the runes and the quest items are gone.
    const at = { x: 3222, z: 3218 };
    const kit = { Rope: 1, 'Air rune': 6, 'Earth rune': 6, 'Water rune': 6 };
    const DRAYNOR = { x: 3092, z: 3243 };
    const banked = { runs: { 'again-bank': 1 } };

    test('coins from the Men, past the jail, the bank, the runes, and back over the mountain', () => {
        expect(next({ Coins: 1, Rope: 1 }, at)).toBe('again-coins');
        expect(next({ Coins: 48, Rope: 1 }, at)).toBe('again-jail-on');
        expect(next({ Coins: 48, Rope: 1 }, DRAYNOR)).toBe('again-bank');
        expect(next({ Coins: 48, Rope: 1, 'Air rune': 6 }, DRAYNOR, banked)).toBe('again-runes');
        expect(next({ Coins: 63, 'Air rune': 6 }, DRAYNOR, banked)).toBe('again-rope');
        expect(next(kit, DRAYNOR, banked)).toBe('again-foot');
        expect(next(kit, { x: 2874, z: 3430 }, banked)).toBe('surface-on');
    });

    test('dropped runes that are not at the tombstone after two looks are bought again', () => {
        const found = { "Glarial's amulet": 1, "Glarial's urn": 1, Rope: 1 };
        const tomb = { x: 2560, z: 3444 };
        const praying = (runs: Record<string, number>) => next(found, tomb, { runs });
        expect(praying({ 'surface-on': 1 })).toBe('surface-on');
        const after = (n: number) =>
            waterfallRush.phases
                .filter(p => ['take-runes', 'back-for-runes'].includes(p.name!))
                .find(p => {
                    const w = Object.keys(found).reduce(
                        (sum, name, i) => sum.inv(name, 1, { id: 10 + i }),
                        world().player({ at: tomb }).quests({ waterfall: 'started' }),
                    );
                    return p.when!(
                        planView(w.build(), {
                            def: waterfallRush,
                            summaries: new Map(
                                waterfallRush.phases.map(q => [q.name, { runs: q.name === 'take-runes' ? n : 0 }]),
                            ),
                            last: null,
                            bank: null,
                            journal: { text: () => BOOK, age: () => 1 },
                            slayer: undefined,
                        }),
                    );
                })?.name;
        expect(after(0)).toBe('take-runes');
        expect(after(2)).toBe('back-for-runes');
    });

    // [pillars full from before a death, uses until the client is cut (0: never)]
    test.each([0, 1, 3, 5, 6].flatMap(full => [0, 1, 4, 8, 13].map(cut => [full, cut] as const)))(
        'six new runes of each over %i full pillars, begun again after %i uses: every pillar full, then the statue',
        (full, cut) => {
            const names = ['Air rune', 'Earth rune', 'Water rune'];
            const has = Object.fromEntries(names.map(n => [n, 6])) as Record<string, number>;
            const on = new Set(names.flatMap(n => Array.from({ length: full }, (_, i) => `${n} on ${i}`)));
            let counts: Record<string, number> = {};
            let last: string | undefined;
            for (let uses = 0; uses <= 30; uses++) {
                if (cut && uses === cut) counts = {};
                const phase = next({ ...has, "Glarial's amulet": 1 }, { x: 2565, z: 9912 }, { counts });
                if (phase === 'statue') break;
                const [, pillar, colour] = /^pillar-(\d)-(\w+)$/.exec(phase ?? '')!;
                const rune = names.find(n => n.toLowerCase().startsWith(colour!))!;
                const key = `${rune} on ${Number(pillar) - 1}`;
                // the same phase twice in a row with nothing changed ends the plan
                if (uses !== cut) expect(phase).not.toBe(last);
                last = phase;
                if (!on.has(key)) has[rune]!--;
                on.add(key);
                counts[key] = 1;
            }
            expect(on.size).toBe(18);
        },
    );
});

// Public server, 2026-12-23: another customer had emptied Betty's shelf, where a rune then costs 24 coins and not 4; the
// 22 coins held bought none, and the leg failed the same way until the route stopped.
describe('waterfall-rush at an empty rune shelf', () => {
    const SHOP = { x: 3012, z: 3259 };
    const fresh = { Rope: 1, 'Air rune': 6, 'Water rune': 6, 'Earth rune': 4 };
    /** Betty's shelf as the try before found it: seen once there was one. */
    const EMPTY = { seen: () => ({ count: 0, ago: 5 }) };
    const at = (coins: number, held: Record<string, number>, runs: Record<string, number>) => {
        const w = Object.entries({ ...fresh, ...held, Coins: coins }).reduce(
            (sum, [name, n], i) => (n > 0 ? sum.inv(name, n, { id: 10 + i }) : sum),
            world().player({ at: SHOP }),
        );
        return planView(w.build(), {
            def: waterfallRush,
            summaries: new Map(waterfallRush.phases.map(p => [p.name, ended(runs[p.name!] ?? 0)])),
            last: null,
            bank: null,
            ...(runs['buy-runes'] && { shelves: EMPTY }),
            journal: { text: () => undefined, age: () => undefined },
            slayer: undefined,
            counted: new Map(),
        });
    };
    const nextAt = (...a: Parameters<typeof at>) => {
        const v = at(...a);
        return waterfallRush.phases.find(p => !p.when || p.when(v))?.name;
    };

    test('the first try is made with the coins of a full shelf', () => {
        expect(nextAt(22, {}, { 'start-bank': 1 })).toBe('buy-runes');
    });

    test('after a try that brought too little, the coins for 24 a rune come from the Man nearby, then the counter again', () => {
        const tried = { 'start-bank': 1, 'buy-runes': 1 };
        expect(nextAt(22, {}, tried)).toBe('rune-coins');
        expect(nextAt(52, {}, tried)).toBe('rune-coins');
        // 5 stay for the Khali brew of the next leg
        expect(nextAt(53, {}, tried)).toBe('buy-runes');
        expect(nextAt(29, { 'Earth rune': 5 }, tried)).toBe('buy-runes');
        expect(nextAt(0, { 'Earth rune': 6 }, tried)).toBe('mountain-foot');
        const coins = waterfallRush.phases.find(p => p.name === 'rune-coins')!;
        expect(coins.until!(at(52, {}, tried))).toBe(false);
        expect(coins.until!(at(53, {}, tried))).toBe(true);
    });

    test('it takes what the shelf has and asks again: one back in 10 ticks', () => {
        const buying = waterfallRush.phases.find(p => p.name === 'buy-runes')!;
        const params = buying.params as (v: ReturnType<typeof at>) => unknown;
        expect(params(at(48, {}, {}))).toMatchObject({ buy: [{ item: 'Earth rune', count: 2, minCount: 1 }] });
        expect(params(at(48, { 'Earth rune': 5 }, {}))).toMatchObject({ buy: [{ item: 'Earth rune', count: 1 }] });
        expect(buying.onFail).toBe('retry');
    });

    test('after a death the same: no walk back to Lumbridge for the higher price', () => {
        const runs = { 'again-bank': 1, 'again-runes': 1 };
        const shelves = EMPTY;
        expect(next({ Coins: 30, Rope: 1, 'Air rune': 6 }, SHOP, { runs, shelves })).toBe('again-rune-coins');
        expect(next({ Coins: 293, Rope: 1, 'Air rune': 6 }, SHOP, { runs, shelves })).toBe('again-runes');
    });

    test('a bank stop that failed is made again, before the coins and the runes', () => {
        const bank = waterfallRush.phases.find(p => p.name === 'again-bank')!;
        expect(bank.onFail).toBe('retry');
        expect(inDraynor({ failed: 'again-bank' })).toBe('again-bank');
        expect(inDraynor({ ran: ['again-bank'] })).not.toBe('again-bank');
    });
});
