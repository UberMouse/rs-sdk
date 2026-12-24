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
}

export type Figures = ReadonlyMap<string, TestFigures>;

export const figuresDir = (git: Git): string =>
    process.env.RS_TEST_FIGURES_DIR ?? join(mainCheckout(git), '.durable-state', 'test-figures');

const fileOf = (dir: string, test: string): string => join(dir, `${test.replaceAll('/', '__')}.json`);

export const writeFigures = (dir: string, one: TestFigures): void => writeWhole(fileOf(dir, one.test), one, 0);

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

/** For a test that never ran: a middling one. */
const UNKNOWN = { seconds: 3, peakMb: 900 };
export const figuresOf = (figures: Figures, test: string): { seconds: number; peakMb: number } => {
    const { seconds, peakMb } = figures.get(test) ?? UNKNOWN;
    return { seconds, peakMb };
};

export interface Shard {
    tests: string[];
    seconds: number;
    /** What it needs in the queue: that of its biggest file, as they run one after another, and of what runs them. */
    needMb: number;
}

/** What the runner and the marks take beside the test itself. */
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
