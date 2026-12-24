import { afterAll, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gridOf, keepGrid, learnGrid } from '../../lib/grid-memory';
import { serverRecord } from '../../lib/kept-file';
import { type GridBands, UNKNOWN_GRID } from '../../lib/pass-grid';

const dir = mkdtempSync(join(tmpdir(), 'grid-'));
afterAll(() => {
    keepGrid(undefined);
    rmSync(dir, { recursive: true, force: true });
});
const LEARNT: GridBands = [[2], [1, 3, 4], [5]];

test('what one process learnt the next one knows, on the same server only', () => {
    const path = join(dir, 'grid.json');
    keepGrid(serverRecord(path, 'a'));
    expect(gridOf('bot')).toEqual(UNKNOWN_GRID);
    learnGrid('bot', LEARNT);
    keepGrid(serverRecord(path, 'a'));
    expect(gridOf('bot')).toEqual(LEARNT);
    keepGrid(serverRecord(path, 'b'));
    expect(gridOf('bot')).toEqual(UNKNOWN_GRID);
});

test('a file that says anything else is an unknown grid, and one that cannot be written stops nothing', () => {
    keepGrid({ read: () => [[9], [], 'x'], write: () => {} });
    expect(gridOf('bot')).toEqual(UNKNOWN_GRID);
    const said: unknown[] = [];
    const full = new Error('no space');
    keepGrid(
        {
            read: () => undefined,
            write: () => {
                throw full;
            },
        },
        e => said.push(e),
    );
    learnGrid('bot', LEARNT);
    expect(gridOf('bot')).toEqual(LEARNT);
    expect(said).toEqual([full]);
});
