// jail-magic: what it buys for the runes it brings, with full and with bare shelves, and where it goes on after a restart.
import { describe, expect, test } from 'bun:test';
import { JAIL_CHAOS } from '../../plans/fresh-knights';
import plan, { runesFor } from '../../plans/jail-magic';
import { xpForLevel } from '../../lib/xp';
import { next, paramsOf, viewOf } from '../view';
import { type World, world } from '../world';

const start = (magic: number, x: number, z: number, level = 0): World =>
    world().player({ at: { x, z, level } }).skill('Magic', magic, xpForLevel(magic));
const view = (w: World) => viewOf(plan, w);
const at = (w: World) => next(plan, view(w));
const RUNE: Record<string, number> = {
    'Fire rune': 554,
    'Water rune': 555,
    'Air rune': 556,
    'Earth rune': 557,
    'Mind rune': 558,
    'Chaos rune': 562,
};
const rune = (w: World, name: string, n: number) => w.inv(name, n, { id: RUNE[name]! });
/** The runes the opening leaves Ardougne with. */
const brought = (w: World) => rune(rune(w, 'Mind rune', 15), 'Chaos rune', JAIL_CHAOS);
const shop = (magic = 1) => start(magic, 3012, 3259);
/** With all it asks Betty for. */
const packed = (w: World) =>
    Object.entries(runesFor(view(brought(w)), false)).reduce((p, [name, n]) => rune(p, name, n), brought(w));
/** What it asks Betty for right after a visit to her. */
const askedAgain = (w: World) =>
    (paramsOf(plan, 'betty', viewOf(plan, w, { last: 'betty' })).buy as { item: string }[]).map(b => b.item);

describe('jail-magic: the runes', () => {
    test('she is never asked for Chaos, Mind or Death runes, which she never had', () => {
        const buy = paramsOf(plan, 'betty', view(rune(shop(), 'Mind rune', 15))).buy as { item: string }[];
        expect(buy.map(b => b.item).filter(i => /chaos|mind|death/i.test(i))).toEqual([]);
    });

    test('only elemental runes are needed for them, and neither Mind nor Death runes ever bought', () => {
        const need = runesFor(view(brought(shop())), false);
        expect(Object.keys(need).sort()).toEqual(['Air rune', 'Earth rune', 'Fire rune', 'Water rune']);
        const buy = paramsOf(plan, 'betty', view(brought(shop()))).buy as { item: string }[];
        expect(buy.map(b => b.item).sort()).toEqual(['Air rune', 'Earth rune', 'Fire rune', 'Water rune']);
    });

    test('no Water or Earth at the shop: more Air and Fire', () => {
        const full = runesFor(view(brought(shop())), false);
        const bare = runesFor(view(brought(shop())), true);
        expect(bare['Water rune']).toBeUndefined();
        expect(bare['Earth rune']).toBeUndefined();
        expect(bare['Air rune']!).toBeGreaterThan(full['Air rune']!);
        expect(bare['Fire rune']!).toBeGreaterThan(full['Fire rune']!);
    });

    test('a worn Staff of fire saves every Fire rune', () => {
        const staff = brought(shop()).equipment({ name: 'Staff of fire', id: 1387 });
        expect(runesFor(view(staff), false)['Fire rune']).toBeUndefined();
    });
});

const fetches = (w: World, minds: number) => next(plan, viewOf(plan, w, { bank: { 'Mind rune': minds } }));
const after = (w: World) => next(plan, viewOf(plan, w, { last: 'betty' }));
describe('jail-magic: the way', () => {
    test('from Ardougne by the two ships, on from each deck', () => {
        expect(at(start(17, 2660, 3305))).toBe('sail-brimhaven');
        expect(at(start(1, 2774, 3234, 1))).toBe('off-at-brimhaven');
        expect(at(start(1, 2772, 3228))).toBe('cross-karamja-east');
        expect(at(start(1, 2954, 3147))).toBe('sail-sarim');
        expect(at(start(1, 3031, 3217, 1))).toBe('off-at-sarim');
    });

    test('from the Paladins, upstairs in the castle, down to the harbour first', () => {
        expect(at(start(17, 2585, 3289, 1))).toBe('down-to-harbour');
    });

    test('the Mind runes left in the bank at Ardougne come along', () => {
        expect(fetches(start(1, 2585, 3289, 1), 40)).toBe('take-mind-runes');
        expect(fetches(start(1, 2585, 3289, 1), 0)).toBe('down-to-harbour');
        expect(fetches(rune(start(1, 2660, 3305), 'Mind rune', 40), 0)).toBe('sail-brimhaven');
        expect(fetches(start(1, 2683, 3268, 1), 40)).not.toBe('take-mind-runes');
    });

    test("a death took the tutorial's Mind runes: Betty's first, and it waits by her until she has them", () => {
        const robbed = rune(shop(), 'Chaos rune', JAIL_CHAOS);
        expect(at(robbed)).toBe('betty');
        expect((paramsOf(plan, 'betty', view(robbed)).buy as { item: string }[])[0]!.item).toBe('Mind rune');
        expect(at(rune(robbed, 'Air rune', 2_000))).toBe('betty');
        expect(after(rune(rune(robbed, 'Air rune', 2_000), 'Fire rune', 2_000))).toBe('betty-refill');
    });

    test('Betty short of Air: what there is is cast, and with none it waits by her', () => {
        expect(after(rune(brought(shop()), 'Air rune', 30))).toBe('to-jail');
        expect(after(brought(shop()))).toBe('betty-refill');
    });

    test('Betty, then the corridor, then the casts', () => {
        expect(at(brought(shop()))).toBe('betty');
        expect(at(packed(shop()))).toBe('to-jail');
        expect(at(packed(start(1, 3012, 3191)))).toBe('cast');
    });

    test('a pack with no slot for every rune drops the gifts first, and full it takes no line for bare', () => {
        const full = brought(shop())
            .inv('Tinderbox', 1, { id: 590 })
            .inv('Bronze arrow', 25, { id: 882 })
            .inv('Logs', 24, { id: 1511 });
        expect(at(full)).toBe('room');
        expect(paramsOf(plan, 'room', view(full)).drop).toContainEqual({ item: '^Bronze arrow$', count: 1 });
        expect(askedAgain(full)).toContain('Water rune');
        expect(askedAgain(brought(shop()))).not.toContain('Water rune');
    });

    test('at the bars it casts the pack empty before it goes back to her', () => {
        const bars = start(60, 3012, 3191);
        expect(at(rune(rune(bars, 'Chaos rune', 2), 'Air rune', 20))).toBe('cast');
        expect(at(rune(rune(start(60, 3012, 3259), 'Chaos rune', 2), 'Air rune', 1))).toBe('betty');
    });

    test('nothing left to cast is a dead end, not a wait', () => {
        const ends = plan.deadEnds!['no-casts']!;
        expect(ends(view(shop(40)))).toBe(true);
        expect(next(plan, viewOf(plan, shop(40), { last: 'betty' }))).toBeUndefined();
        expect(ends(view(rune(shop(40), 'Chaos rune', 1)))).toBe(false);
    });
});
