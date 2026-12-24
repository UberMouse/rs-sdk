import { expect, test } from 'bun:test';
import { columnFrom, type GridBands, gridLeg, learned, UNKNOWN_GRID } from '../../lib/pass-grid';
import { passSection } from '../../lib/pass-map';

const LANDING = { x: 2477, z: 9677 };
/** The bands setupassgrilltrap can draw. */
const CODES = [1, 2, 3, 4, 5].flatMap(a =>
    [a - 1, a, a + 1]
        .filter(b => b >= 1 && b <= 5)
        .flatMap(b => [b - 1, b, b + 1].filter(c => c >= 1 && c <= 5).map(c => [a, b, c] as const)),
);
/** upass_grid.rs2 [timer,upass_grid_traps]: safe on the band of any column that reaches over the tile. */
const safe = (code: readonly number[], x: number, z: number): boolean => {
    if (x < 2467 || x > 2476) return true;
    const band = Math.floor((z - 9673) / 2) + 1;
    return (
        (x >= 2473 && band === code[0]) ||
        (x >= 2469 && x <= 2474 && band === code[1]) ||
        (x <= 2470 && band === code[2])
    );
};
/** Plays the legs as the server walks them, two tiles a tick, each tick's tile checked; the falls it takes. */
function play(code: readonly number[], known: GridBands): { falls: number; grid: GridBands } {
    let at = LANDING;
    let grid = known;
    let falls = 0;
    for (let i = 0; i < 100; i++) {
        if (columnFrom(at.x) > 2) return { falls, grid };
        const leg = gridLeg(grid, at)!;
        let fell = false;
        while (!fell && (at.x !== leg.to.x || at.z !== leg.to.z)) {
            for (let n = 0; n < 2; n++)
                at = { x: at.x + Math.sign(leg.to.x - at.x), z: at.z + Math.sign(leg.to.z - at.z) };
            fell = !safe(code, at.x, at.z);
        }
        if (fell) {
            falls++;
            // every fall rules a band out
            expect(leg.tries).toBeDefined();
            at = LANDING;
        }
        if (leg.tries) grid = learned(grid, leg.tries, !fell);
    }
    throw new Error(`never across ${code.join('')}`);
}

test('crosses every grid the server can draw, and never falls once it is known', () => {
    expect(CODES.length).toBe(35);
    const falls = CODES.map(code => {
        const first = play(code, UNKNOWN_GRID);
        expect(first.grid.map(b => b[0]!)).toEqual([...code] as (typeof first.grid)[number][number][]);
        expect(play(code, first.grid).falls).toBe(0);
        return first.falls;
    });
    expect(Math.max(...falls)).toBeLessThanOrEqual(8);
});

test('the stops of the grid are tiles of its section', () => {
    for (const x of [2477, 2474, 2470, 2466])
        for (let z = 9673; z <= 9681; z++) expect(passSection({ level: 0, x, z })).toBe('grid');
});

test('each obstacle lands the bot in the next section', () => {
    const landings = [
        [2477, 9721, 0, 'slide'],
        [2466, 9723, 0, 'slideWest'],
        [2460, 9719, 0, 'bridge'],
        [2442, 9716, 0, 'rope'],
        [2466, 9699, 0, 'swung'],
        [2491, 9690, 0, 'gridEast'],
        [2481, 9679, 0, 'grid'],
        [2464, 9677, 0, 'traps'],
        [2423, 9660, 0, 'cells'],
        [2393, 9654, 0, 'cell'],
        [2392, 9646, 0, 'tunnel'],
        [2374, 9638, 0, 'cages'],
        // a fall from the ledge
        [2373, 9643, 0, 'cells'],
        [2381, 9619, 0, 'cagesEast'],
        [2404, 9620, 0, 'pipe'],
        [2411, 9605, 0, 'boulder'],
        [2386, 9605, 0, 'ruins'],
        [2371, 9666, 0, 'temple'],
        [2173, 4725, 1, 'platforms'],
    ] as const;
    for (const [x, z, level, name] of landings) expect(passSection({ level, x, z })).toBe(name);
});
