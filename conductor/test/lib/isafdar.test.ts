import { describe, expect, test } from 'bun:test';
import { FOREST, inIsafdar, isDense, pitExit, trapBetween, trapped } from '../../lib/isafdar';
import { configId } from '../../lib/packs';

const t = (x: number, z: number) => ({ x, z, level: 0 });
const EXIT = t(2312, 3216);
const IORWERTH = t(2205, 3254);
const TRACKER = t(2256, 3149);
const TYRAS_CAMP = t(2188, 3168);
const noDense = (c: Parameters<typeof isDense>[0]) => !isDense(c);

describe('Isafdar', () => {
    test('Lord Iorwerth and his tracker are reached before the dense forest opens, the camp of Tyras is not', () => {
        for (const [a, b] of [
            [EXIT, IORWERTH],
            [IORWERTH, TRACKER],
            [TRACKER, IORWERTH],
        ] as const)
            expect(FOREST.way(a, b, noDense)).toBeDefined();
        expect(FOREST.way(TRACKER, TYRAS_CAMP, noDense)).toBeUndefined();
        expect(FOREST.way(TRACKER, TYRAS_CAMP)!.over.some(c => c.loc === 'regicide_cross_over2_tyras_camp')).toBe(true);
    });

    test('a way goes from crossing to crossing over ground that joins them', () => {
        const { over } = FOREST.way(EXIT, TYRAS_CAMP)!;
        let at = EXIT;
        for (const c of over) {
            expect(FOREST.same(at, c.from)).toBe(true);
            at = c.to;
        }
        expect(FOREST.same(at, TYRAS_CAMP)).toBe(true);
    });

    test('a plain walk never steps on a trap', () => {
        const path = FOREST.path(EXIT, FOREST.way(EXIT, IORWERTH)!.over[0]!.from)!;
        expect(path[0]).toEqual(EXIT);
        expect(path.filter(trapped)).toEqual([]);
    });

    test('every pit has its way out into the forest', () => {
        for (const [x, z] of [
            [2354, 9656],
            [2354, 9643],
            [2313, 9657],
            [2336, 9656],
        ] as const) {
            const out = pitExit(t(x, z))!;
            expect(inIsafdar(out) && !trapped(out)).toBe(true);
        }
        expect(pitExit(EXIT)).toBeUndefined();
    });

    test('a click across a pit is seen, with the margin asked for', () => {
        expect(trapBetween(t(2205, 3203), t(2213, 3203), 0)).toBe(true);
        expect(trapBetween(t(2205, 3206), t(2213, 3206), 0)).toBe(false);
        expect(trapBetween(t(2205, 3206), t(2213, 3206), 2)).toBe(true);
    });

    test('every crossing is a loc of the game', () => {
        const locs = FOREST.way(EXIT, TYRAS_CAMP)!.over.map(c => c.loc);
        expect(locs.filter(l => configId('loc', l) === undefined)).toEqual([]);
    });
});
