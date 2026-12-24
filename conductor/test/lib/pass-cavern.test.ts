import { expect, test } from 'bun:test';
import { cavernWay, inCavern, sameGround } from '../../lib/pass-cavern';
import { configId } from '../../lib/packs';

const t = (level: number, x: number, z: number) => ({ level, x, z });
const NILHOOF = t(0, 2315, 9805);
const KALRAG = t(0, 2355, 9907);
const TEMPLE = t(1, 2145, 4647);
const WITCH = t(1, 2158, 4567);

test("the dwarves' floor and the platforms are joined by the tunnels only", () => {
    expect(sameGround(NILHOOF, t(0, 2318, 9802))).toBe(true);
    expect(sameGround(NILHOOF, WITCH)).toBe(false);
    expect(cavernWay(NILHOOF, WITCH)!.over.some(c => c.does === 'Ascend')).toBe(true);
    expect(cavernWay(WITCH, NILHOOF)!.over.some(c => c.does === 'Descend')).toBe(true);
});

test('every way goes from crossing to crossing over ground that joins them', () => {
    const places = [NILHOOF, KALRAG, TEMPLE, WITCH, t(1, 2134, 4701), t(1, 2131, 4601)];
    for (const from of places)
        for (const to of places) {
            const way = cavernWay(from, to);
            expect(way).toBeDefined();
            let at = from;
            for (const c of way!.over) {
                expect(configId('loc', c.loc)).toBeDefined();
                expect(sameGround(at, c.from)).toBe(true);
                at = c.to;
            }
            expect(sameGround(at, to)).toBe(true);
        }
});

test('the rest of the Pass is not the cavern', () => {
    expect(inCavern(t(0, 2494, 9716))).toBe(false);
    expect(inCavern(TEMPLE)).toBe(true);
});
