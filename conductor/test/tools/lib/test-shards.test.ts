import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Shard, readFigures, shardsOf, type TestFigures, writeFigures } from '../../../tools/lib/test-shards';

const figures = (of: Record<string, [seconds: number, peakMb: number]>): Map<string, TestFigures> =>
    new Map(Object.entries(of).map(([file, [seconds, peakMb]]) => [file, { test: file, at: '', seconds, peakMb }]));
const tests = (shards: Shard[]) => shards.map(s => s.tests);

test('every file is in one shard, those that never ran too', () => {
    const known = figures({ '0': [30, 100], '1': [2, 900] });
    const all = Array.from({ length: 40 }, (_, n) => String(n));
    expect(
        tests(shardsOf(all, known))
            .flat()
            .sort((a, b) => Number(a) - Number(b)),
    ).toEqual(all);
});

test('a peak goes up at once and comes down slowly: the queue leaves room by it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rs-figures-'));
    const peak = (peakMb: number) => {
        writeFigures(dir, { test: 'a', at: '', seconds: 1, peakMb });
        return readFigures(dir).get('a')!.peakMb;
    };
    expect([1000, 2000, 1000, 1000, 1700].map(peak)).toEqual([1000, 2000, 1800, 1620, 1700]);
    // under another heap setting the peak before says nothing
    writeFigures(dir, { test: 'a', at: '', seconds: 1, peakMb: 900, heap: '1000000000' });
    expect(readFigures(dir).get('a')!.peakMb).toBe(900);
    rmSync(dir, { recursive: true });
});
