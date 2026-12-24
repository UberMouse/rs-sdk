import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Shard, readFigures, shardsOf, type TestFigures, writeFigures } from '../../../tools/lib/test-shards';

const figures = (of: Record<string, [seconds: number, peakMb: number]>): Map<string, TestFigures> =>
    new Map(Object.entries(of).map(([file, [seconds, peakMb]]) => [file, { test: file, at: '', seconds, peakMb }]));
const tests = (shards: Shard[]) => shards.map(s => s.tests);

test('a shard is full after 25 seconds, and one file that takes longer has it alone', () => {
    const known = figures({ a: [10, 300], b: [10, 300], c: [10, 300], long: [90, 300] });
    expect(tests(shardsOf(['a', 'b', 'c', 'long'], known))).toEqual([['a', 'b'], ['c'], ['long']]);
});

test('small files are not put with a big one: a shard needs what its biggest file does', () => {
    const shards = shardsOf(['big', 'small', 'less'], figures({ big: [5, 2000], small: [5, 250], less: [5, 200] }));
    expect(shards.map(s => [s.tests, s.needMb])).toEqual([
        [['big'], 2100],
        [['small', 'less'], 350],
    ]);
});

test('one that takes gigabytes is not taken for a small one before its first run', () => {
    const heavy = 'wiki/world/test/world.real.test.ts';
    expect(shardsOf([heavy, 'new'], new Map()).map(s => [s.tests, s.needMb])).toEqual([
        [[heavy], 2500],
        [['new'], 1500],
    ]);
});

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
