// jail-magic: what it buys with full and with bare shelves, and where it goes on after a restart.
import { describe, expect, test } from 'bun:test';
import plan, { runesFor } from '../../plans/jail-magic';
import { xpForLevel } from '../../lib/xp';
import { next, paramsOf, viewOf } from '../view';
import { type World, world } from '../world';

const start = (magic: number, x: number, z: number, level = 0): World =>
    world().player({ at: { x, z, level } }).skill('Magic', magic, xpForLevel(magic));
const view = (w: World) => viewOf(plan, w);
const at = (w: World) => next(plan, view(w));
const shop = (magic = 1) => start(magic, 3012, 3259);
const RUNE: Record<string, number> = {
    'Fire rune': 554,
    'Water rune': 555,
    'Air rune': 556,
    'Earth rune': 557,
    'Mind rune': 558,
    'Death rune': 560,
    'Chaos rune': 562,
};
/** With all the runes of a full shelf. */
const packed = (w: World) =>
    Object.entries(runesFor(view(w), false)).reduce((p, [k, n]) => p.inv(k, n, { id: RUNE[k] }), w);
/** What it asks Betty for right after a visit to her. */
const askedAgain = (w: World) =>
    (paramsOf(plan, 'betty', viewOf(plan, w, { last: 'betty' })).buy as { item: string }[]).map(b => b.item);

describe('jail-magic: the runes', () => {
    test('Death runes carry it from 41, Chaos from 29, Mind to there', () => {
        const need = runesFor(view(shop()), false);
        expect(need['Death rune']).toBe(Math.ceil((xpForLevel(66) - xpForLevel(41)) / 950));
        expect(need['Chaos rune']).toBe(Math.ceil((xpForLevel(41) - xpForLevel(29)) / 650));
        expect(need['Mind rune']).toBe(Math.ceil(xpForLevel(29) / 290));
    });

    test('no Death runes: Chaos for the rest; neither: Mind', () => {
        const noDeath = runesFor(view(shop().inv('Chaos rune', 400, { id: RUNE['Chaos rune'] })), true);
        expect(noDeath['Death rune']).toBeUndefined();
        expect(noDeath['Chaos rune']).toBeGreaterThan(120);
        const neither = runesFor(view(shop()), true);
        expect(neither['Chaos rune']).toBeUndefined();
        expect(neither['Mind rune']).toBeGreaterThan(340);
    });

    test('a worn Staff of fire saves every Fire rune', () => {
        expect(runesFor(view(shop()), false)['Fire rune']).toBeGreaterThan(100);
        const staff = shop().equipment({ name: 'Staff of fire', id: 1387 });
        expect(runesFor(view(staff), false)['Fire rune']).toBeUndefined();
    });

    test('later levels ask for less, 66 for nothing', () => {
        expect(runesFor(view(shop(50)), false)['Mind rune']).toBeUndefined();
        expect(runesFor(view(shop(66)), false)).toEqual({});
    });
});

describe('jail-magic: the way', () => {
    test('from Ardougne by the two ships, on from each deck', () => {
        expect(at(start(1, 2660, 3305))).toBe('sail-brimhaven');
        expect(at(start(1, 2774, 3234, 1))).toBe('off-at-brimhaven');
        expect(at(start(1, 2772, 3228))).toBe('cross-karamja-east');
        expect(at(start(1, 2954, 3147))).toBe('sail-sarim');
        expect(at(start(1, 3031, 3217, 1))).toBe('off-at-sarim');
    });

    test('Betty, then the corridor, then the casts', () => {
        expect(at(shop())).toBe('betty');
        expect(at(packed(shop()))).toBe('to-jail');
        expect(at(packed(start(1, 3012, 3191)))).toBe('cast');
    });

    test('a pack with no slot for every rune drops the gifts first, and full it takes no line for bare', () => {
        const full = shop()
            .inv('Tinderbox', 1, { id: 590 })
            .inv('Bronze arrow', 25, { id: 882 })
            .inv('Logs', 26, { id: 1511 });
        expect(at(full)).toBe('room');
        expect(paramsOf(plan, 'room', view(full)).drop).toContainEqual({ item: '^Bronze arrow$', count: 1 });
        expect(askedAgain(full)).toContain('Death rune');
        expect(askedAgain(shop())).not.toContain('Death rune');
    });

    test('at the bars it casts the pack empty before it goes back to her', () => {
        expect(
            at(
                start(60, 3012, 3191)
                    .inv('Death rune', 2, { id: RUNE['Death rune'] })
                    .inv('Air rune', 20, { id: RUNE['Air rune'] }),
            ),
        ).toBe('cast');
        expect(at(start(60, 3012, 3191).inv('Air rune', 20, { id: RUNE['Air rune'] }))).toBe('betty');
    });
});
