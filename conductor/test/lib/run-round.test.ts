import { describe, expect, test } from 'bun:test';
import { taskNames, loadTask } from '../../lib/catalog';
import type { LogEvent } from '../../lib/run-logs';
import { factsOf, ROUND_LEAVES_OUT, ROUND_MIN_RUNS, ROUND_MIN_TICKS, roundFindings } from '../../lib/run-signals';
import { check } from '../../lib/run-watchdog';

const TASKS = { cross: 'interact', back: 'interact', hunt: 'combat', partner: 'hand-over', read: 'journal' };
type Name = keyof typeof TASKS;
interface Run {
    phase: Name;
    ticks: number;
    /** The pack the run left. */
    pack: Record<string, number>;
    progress?: string | null;
    xp?: number;
    /** The client's tick starts again at 0 before it: a new login. */
    login?: true;
}
const TICK_MS = 400;

/** The log of a quest plan that made these phase runs, one tick between two, and its clock at the end. */
function logOf(runs: readonly Run[], id = 'a'): { events: LogEvent[]; now: number } {
    let t = 1_000_000;
    let tick = 100;
    const select = (pack: Run['pack'], progress: string | null | undefined): LogEvent => ({
        t,
        type: 'select',
        inventory: pack,
        ...(progress !== undefined && { progress }),
    });
    const declared = runs[0]?.progress;
    const events: LogEvent[] = [
        {
            t,
            type: 'start',
            plan: 'some-quest',
            tickMs: TICK_MS,
            phases: Object.entries(TASKS).map(([phase, task]) => ({ phase, task })),
        },
        select({ Coins: 1000 }, declared),
    ];
    runs.forEach(({ phase, ticks, pack, progress, xp = 0, login }, i) => {
        const runId = `${id}${i}`;
        tick = login ? 0 : tick + 1;
        events.push({ t, type: 'phase-start', phase, runId, tick });
        tick += ticks;
        t += ticks * TICK_MS;
        const xpGained = xp > 0 ? { Woodcutting: xp } : {};
        events.push({ t, type: 'phase-end', phase, runId, status: 'done', reason: 'x', ticks, tick, xpGained });
        t += TICK_MS;
        events.push(select({ ...pack, Coins: 1000 - i }, progress));
    });
    return { events, now: t };
}

const said = (runs: readonly Run[], later = 0) => {
    const { events, now } = logOf(runs);
    return roundFindings(factsOf({ events, now: now + later })!);
};
const times = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));
/** Over and back, for XP and with a log more or less in the pack, as in the jungle of Legends' Quest. */
const trips = (n: number, ticks = 60): Run[] =>
    times(n, i => ({
        phase: i % 2 ? 'back' : 'cross',
        ticks,
        pack: { Axe: 1, Logs: 1 + (i % 3) },
        progress: 'p',
        xp: 2500,
    }));
/** One phase that leaves the same pack: the first run is new, each other is not. */
const hunts = (n: number, ticks: number): Run[] =>
    times(n, () => ({ phase: 'hunt', ticks, pack: { Axe: 1 }, progress: 'p', xp: 300 }));

describe('a quest plan that goes round', () => {
    test('speaks once, whatever XP comes in, and names plan, phases, runs and ticks', () => {
        // six ends are new (two phases, three packs), then nothing is
        const runs = trips(20);
        const [f, ...more] = said(runs);
        expect(more).toEqual([]);
        expect(f).toMatchObject({
            signal: 'loop',
            plan: 'some-quest',
            key: 'round:a6',
            detail: { phases: ['cross', 'back'], runs: 14, ticks: 14 * 60 + 13 },
        });
        expect(f!.evidence).toStartWith('cross, back: 14 phase runs in a row over 853 ticks ended in nothing new');
        expect(f!.evidence).toEndWith('with progress unchanged (p); xp meanwhile: Woodcutting +35000');
        // the same key as it goes on: a watcher prints it once
        expect(said(trips(16)).map(x => x.key)).toEqual(['round:a6']);
    });

    test('reaches the watch through check', () => {
        const { events, now } = logOf(trips(20));
        expect(check({ events, now }).map(f => f.key)).toContain('round:a6');
    });

    test('each round has its own line, and one that is over is told for two minutes more', () => {
        const runs = [
            ...hunts(10, 100),
            { ...trips(1)[0]!, progress: 'q' },
            ...hunts(10, 100).map(r => ({ ...r, progress: 'q' })),
        ];
        const over = runs.slice(0, 11);
        expect(said(over).map(f => f.key)).toEqual(['round:a1']);
        expect(said(over, 3 * 60_000)).toEqual([]);
        expect(said(runs).map(f => f.key)).toEqual(['round:a12']);
    });
});

describe('what is no round', () => {
    test('a long hunt just under, in runs or in ticks', () => {
        const least = Math.ceil((ROUND_MIN_TICKS - (ROUND_MIN_RUNS - 1)) / ROUND_MIN_RUNS);
        expect(said(hunts(1 + ROUND_MIN_RUNS, least))).toHaveLength(1);
        expect(said(hunts(ROUND_MIN_RUNS, 1000))).toEqual([]);
        expect(said(hunts(1 + ROUND_MIN_RUNS, least - 1))).toEqual([]);
        // as the shades of Mort'ton: 23 in a row, 489 ticks
        expect(said(hunts(24, 20))).toEqual([]);
    });

    test('a pack or a progress that changes', () => {
        expect(said(hunts(20, 100).map((r, i) => ({ ...r, pack: { Bones: i } })))).toEqual([]);
        expect(said(hunts(20, 100).map((r, i) => ({ ...r, progress: `p${i >> 2}` })))).toEqual([]);
    });

    test('a plan that declares no progress, or whose progress threw', () => {
        expect(said(hunts(20, 100).map(({ phase, ticks, pack }) => ({ phase, ticks, pack })))).toEqual([]);
        expect(said(hunts(20, 100).map(r => ({ ...r, progress: null })))).toEqual([]);
    });

    test('a wait, however long: neither its runs nor its ticks count', () => {
        const wait: Run = { phase: 'partner', ticks: 1500, pack: { Axe: 1 }, progress: 'p' };
        expect(said(times(12, () => wait))).toEqual([]);
        // between the runs of a hunt that is short of a round
        expect(said(hunts(9, 20).flatMap(r => [r, wait]))).toEqual([]);
        // nor does one, or a journal read, end a round
        const read: Run = { ...wait, phase: 'read', ticks: 2 };
        const [f] = said(hunts(9, 100).flatMap(r => [r, wait, read]));
        expect(f?.detail).toMatchObject({ phases: ['hunt'], runs: 8 });
        expect(f?.detail.ticks).toBeLessThan(8 * 100 + 8);
    });

    test('the tasks left out are those that declare themselves waits or looks', async () => {
        const tasks = await Promise.all(taskNames().map(name => loadTask(name)));
        expect(new Set(tasks.filter(t => t.waits || t.observes).map(t => t.name))).toEqual(new Set(ROUND_LEAVES_OUT));
    });
});

describe('a restart in the middle', () => {
    test('the plan started again counts anew in its own log', () => {
        const half = hunts(7, 100);
        for (const id of ['a', 'b']) {
            const { events, now } = logOf(half, id);
            expect(roundFindings(factsOf({ events, now })!)).toEqual([]);
        }
        const { events, now } = logOf(hunts(9, 100), 'b');
        expect(roundFindings(factsOf({ events, now })!).map(f => f.key)).toEqual(['round:b1']);
    });

    test('a new login within a run keeps the count, and its clock adds no ticks', () => {
        const runs = hunts(9, 100).map((r, i) => (i === 5 ? { ...r, login: true as const } : r));
        expect(said(runs).map(f => f.detail)).toMatchObject([{ runs: 8, ticks: 8 * 100 + 6 }]);
    });
});
