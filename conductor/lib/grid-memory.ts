// What a character has learnt of the Pass's grid (pass-grid.ts), for the next walk over it: its bands stay the same for
// the account's life, and each fall that finds one costs 15 Hitpoints. In memory; run-task.ts gives it a file as well.
import { join } from 'node:path';
import { REPO_ROOT } from './env';
import { type GridBands, UNKNOWN_GRID } from './pass-grid';

export const gridRecordPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'grid.json');

export interface GridRecord {
    read(): unknown;
    write(grid: GridBands): void;
}
const known = new Map<string, GridBands>();
let record: GridRecord | undefined;
let onError: (why: unknown) => void = () => {};

/** Goes on from what `file` holds and writes there what is learnt; for the one bot of this process. */
export function keepGrid(file: GridRecord | undefined, warn: (why: unknown) => void = () => {}): void {
    record = file;
    onError = warn;
    known.clear();
}

const isGrid = (g: unknown): g is GridBands =>
    Array.isArray(g) &&
    g.length === 3 &&
    g.every(
        bands => Array.isArray(bands) && bands.length > 0 && bands.every(b => [1, 2, 3, 4, 5].includes(b as number)),
    );

export function gridOf(character: string): GridBands {
    const had = known.get(character);
    if (had) return had;
    const kept = record?.read();
    const grid = isGrid(kept) ? kept : UNKNOWN_GRID;
    known.set(character, grid);
    return grid;
}
export function learnGrid(character: string, grid: GridBands): void {
    known.set(character, grid);
    try {
        record?.write(grid);
    } catch (e) {
        onError(e);
    }
}
