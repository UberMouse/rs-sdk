// The grid of the Underground Pass (server/content/scripts/quests/quest_upass/scripts/upass_grid.rs2): three columns,
// each safe on one of five bands of two rows. The bands are drawn once an account (setupassgrilltrap), each at most one
// from the band before, and nothing shows them: a wrong one drops the bot into the pit (15 damage), which tells it.
interface Spot {
    x: number;
    z: number;
}

const BANDS = [1, 2, 3, 4, 5] as const;
type Band = (typeof BANDS)[number];
/** The bands each column may still have. */
export type GridBands = readonly [readonly Band[], readonly Band[], readonly Band[]];
export const UNKNOWN_GRID: GridBands = [BANDS, BANDS, BANDS];

const SOUTH_ROW = 9673;
/** East of the grid, and west of it by the lever: no trap there. */
export const GRID_EAST_X = 2477;
export const GRID_WEST_X = 2466;
/** Where the columns overlap both bands are safe: the bot stops there to change bands. */
const STOPS_X = [2474, 2470, GRID_WEST_X] as const;
/** The lever's column has no floor on the top row. */
const TOP_ROW_WEST = 9681;

const bandOf = (z: number): number => Math.floor((z - SOUTH_ROW) / 2) + 1;
const nearestRow = (z: number, band: Band): number => {
    const south = SOUTH_ROW + 2 * (band - 1);
    return Math.min(Math.max(z, south), south + 1);
};

/** The column (0 to 2) the bot has yet to cross from `x`; 3 once west of the grid. */
export const columnFrom = (x: number): number => (x >= GRID_EAST_X ? 0 : x >= 2473 ? 1 : x > GRID_WEST_X ? 2 : 3);

/** The bands column `i` can have, given what is known of the one before. */
export const bandsLeft = (grid: GridBands, i: number): readonly Band[] => {
    const before = i > 0 ? bandsLeft(grid, i - 1) : BANDS;
    return grid[i]!.filter(b => before.some(p => Math.abs(p - b) <= 1));
};

export interface GridLeg {
    to: Spot;
    /** The band this leg stands on: a fall rules it out, and a leg `over` its column proves it. Absent where nothing can fall. */
    tries?: { column: number; band: Band; over: boolean };
}

/** The next leg from `at` towards the lever: to the row of the band taken, then across the column. */
export function gridLeg(grid: GridBands, at: Spot): GridLeg | undefined {
    const column = columnFrom(at.x);
    if (column > 2) return undefined;
    // the nearest band first: every one left is as likely
    const here = bandOf(at.z);
    const band = [...bandsLeft(grid, column)].sort((a, b) => Math.abs(a - here) - Math.abs(b - here))[0];
    if (band === undefined) return undefined;
    const row = nearestRow(at.z, band);
    if (row !== at.z)
        return {
            to: { x: Math.min(at.x, GRID_EAST_X), z: row },
            ...(column > 0 && { tries: { column, band, over: false } }),
        };
    if (column === 2 && at.z > TOP_ROW_WEST) return { to: { x: at.x, z: TOP_ROW_WEST } };
    return { to: { x: STOPS_X[column]!, z: at.z }, tries: { column, band, over: true } };
}

/** What a leg tells once it has `held`, or dropped the bot. */
export function learned(grid: GridBands, tries: NonNullable<GridLeg['tries']>, held: boolean): GridBands {
    if (held && !tries.over) return grid;
    const next = grid.map((bands, i) =>
        i !== tries.column ? bands : held ? [tries.band] : bands.filter(b => b !== tries.band),
    );
    return next as unknown as GridBands;
}
