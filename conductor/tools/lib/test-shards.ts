// How long each test file takes and what memory it holds, as its last run showed it, and the shards a check makes by that.
// One file per test in the main checkout's .durable-state/test-figures, written by every check in any worktree.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Git, mainCheckout, writeWhole } from './check-store';

export interface TestFigures {
    test: string;
    at: string;
    seconds: number;
    peakMb: number;
    /** What bun was told the machine has (test-shard.ts HEAP): a peak under another says nothing of this one. */
    heap?: string;
}

export type Figures = ReadonlyMap<string, TestFigures>;

export const figuresDir = (git: Git): string =>
    process.env.RS_TEST_FIGURES_DIR ?? join(mainCheckout(git), '.durable-state', 'test-figures');

const fileOf = (dir: string, test: string): string => join(dir, `${test.replaceAll('/', '__')}.json`);

/** The peak is not the same each time, and the queue leaves room by it: a lower one takes off a tenth at a time. */
export function writeFigures(dir: string, one: TestFigures): void {
    const last = figureIn(fileOf(dir, one.test));
    const before = last && last.heap === one.heap ? last.peakMb : 0;
    writeWhole(fileOf(dir, one.test), { ...one, peakMb: Math.max(one.peakMb, Math.round(before * 0.9)) }, 0);
}

const figureIn = (file: string): TestFigures | undefined =>
    existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as TestFigures) : undefined;

export function readFigures(dir: string): Map<string, TestFigures> {
    const map = new Map<string, TestFigures>();
    if (!existsSync(dir)) return map;
    for (const name of readdirSync(dir))
        if (name.endsWith('.json')) {
            const one = JSON.parse(readFileSync(join(dir, name), 'utf8')) as TestFigures;
            map.set(one.test, one);
        }
    return map;
}

/** For a test no check has run yet: more memory than nearly all take. Those that take more, as measured on 2026-12-25. */
const UNKNOWN = { seconds: 3, peakMb: 1400 };
const HEAVY: Record<string, { seconds: number; peakMb: number }> = {
    'wiki/world/test/world.real.test.ts': { seconds: 60, peakMb: 2400 },
    'wiki/world/test/methods.real.test.ts': { seconds: 22, peakMb: 1100 },
    'wiki/world/test/distance.real.test.ts': { seconds: 60, peakMb: 1300 },
    'wiki/world/test/fishing-spots.real.test.ts': { seconds: 14, peakMb: 1100 },
    'conductor/test/routes-ironman-anywhere.test.ts': { seconds: 58, peakMb: 1100 },
    'conductor/test/routes-ironman.test.ts': { seconds: 22, peakMb: 1100 },
    'conductor/test/routes-ironman-go-on.test.ts': { seconds: 50, peakMb: 1100 },
    'conductor/test/lib/plan-escape.test.ts': { seconds: 9, peakMb: 1500 },
};
export const figuresOf = (figures: Figures, test: string): { seconds: number; peakMb: number } => {
    const { seconds, peakMb } = figures.get(test) ?? HEAVY[test] ?? UNKNOWN;
    return { seconds, peakMb };
};

export interface Shard {
    tests: string[];
    seconds: number;
    /** What it needs in the queue: that of its biggest file, as they run one after another, and of what runs them. */
    needMb: number;
}

/** What the runner takes beside the test itself. */
const RUNNER_MB = 100;

/**
 * The tests in shards that hold a place in the queue for about `seconds`: those of like size together, so that a small
 * shard fits where a big one does not. The biggest first.
 */
export function shardsOf(tests: readonly string[], figures: Figures, seconds = 25): Shard[] {
    const sized = tests
        .map(test => ({ test, ...figuresOf(figures, test) }))
        .sort((a, b) => b.peakMb - a.peakMb || (a.test < b.test ? -1 : 1));
    const shards: Shard[] = [];
    for (const t of sized) {
        // like sizes: a file of half the memory does not join
        const shard = shards.find(s => s.seconds + t.seconds <= seconds && t.peakMb + RUNNER_MB >= s.needMb * 0.6);
        if (shard) {
            shard.tests.push(t.test);
            shard.seconds += t.seconds;
        } else shards.push({ tests: [t.test], seconds: t.seconds, needMb: t.peakMb + RUNNER_MB });
    }
    return shards.sort((a, b) => b.needMb - a.needMb);
}
