// The Waterfall rush begun again with the client: the quest journal (waterfall_journal.rs2) says how far it is.
import { describe, expect, test } from 'bun:test';
import waterfallRush from '../../plans/waterfall-rush';
import { planView } from '../../lib/plan/view';
import { world } from '../world';
import { resumed } from './resumed';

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

const next = (
    held: Record<string, number>,
    where: { x: number; z: number },
    { runs = {}, counts = {} }: { runs?: Record<string, number>; counts?: Record<string, number> } = {},
) => {
    const w = Object.entries(held).reduce(
        (sum, [name, n], i) => sum.inv(name, n, { id: 10 + i }),
        world().player({ at: where }).quests({ waterfall: 'started' }),
    );
    const v = planView(w.build(), {
        def: waterfallRush,
        summaries: new Map(waterfallRush.phases.map(p => [p.name, { runs: runs[p.name!] ?? 0 }])),
        last: null,
        bank: null,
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

    test('new runes over pillars half filled: a refusal moves on, and the statue waits for them all', () => {
        const room = { x: 2565, z: 9912 };
        const amulet = { ...kit, "Glarial's amulet": 1 };
        expect(next(amulet, room)).toBe('pillar-1-air');
        const one = { 'Air rune refused': 1, 'Air rune refused 0': 1 };
        expect(next(amulet, room, { counts: one })).toBe('pillar-1-earth');
        // one Air rune over and one refused; an Earth rune over with none refused is a pillar still to fill
        const over = { "Glarial's amulet": 1, 'Air rune': 1 };
        const done = { ...one, 'Air rune refused 5': 1 };
        expect(next(over, room, { counts: done })).toBe('statue');
        expect(next({ ...over, 'Earth rune': 1 }, room, { counts: done })).toBe('pillar-6-earth');
        expect(next({ ...over, 'Air rune': 2 }, room, { counts: { ...done, 'Air rune refused 4': 1 } })).not.toBe(
            'statue',
        );
    });
});
