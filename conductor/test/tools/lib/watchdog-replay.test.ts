import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parseNdjson } from '../../../lib/run-watchdog';
import { alarmVerdicts, historyBefore, replayRun, scoreSignals } from '../../../tools/lib/watchdog-replay';

const DIR = join(import.meta.dir, '../../fixtures/watchdog');
const load = (name: string) => parseNdjson(readFileSync(join(DIR, name), 'utf8'));
const phaseLog = (file: string) => {
    const f = join(DIR, basename(file));
    return existsSync(f) ? load(basename(file)) : undefined;
};
const replay = (name: string) => replayRun({ events: load(name), phaseLog, planFile: name, history: [] })!;

const sample = (i: number) => ({
    t: 1000 + i * 400,
    tick: i,
    hp: 20,
    maxHp: 99,
    inCombat: true,
    noFood: true,
    poisoned: false,
    x: 1,
    z: 2,
});

describe('replayRun', () => {
    test('finds the waterfall fish/bank loop at the check it first shows, and the stall after it', () => {
        const r = replay('2026-12-20T03-34-22-087Z-plan-waterfall-quest.ndjson');
        expect(r.runId).toBe('2026-12-20T03-34-22-087Z-plan-waterfall-quest');
        expect(r.status).toBe('error');
        const loop = r.findings.find(f => f.signal === 'loop')!;
        expect(loop.evidence).toMatch(/^fish > bank-start repeated 3 times/);
        expect(r.findings.map(f => f.signal)).toEqual(['loop', 'stall']);
        // checked once a minute: the first check past the loop's third round
        expect(loop.afterMs % 60_000).toBe(0);
    });

    test('a drop hunt that ends done raises nothing (qs2-law-rune)', () => {
        const r = replay('2026-12-20T20-54-57-456Z-plan-qs2-law-rune.ndjson');
        expect(r.status).toBe('done');
        expect(r.findings).toEqual([]);
    });

    test("passes each phase's danger samples, by its log file, to the checks", () => {
        const asked: string[] = [];
        const r = replayRun({
            events: [
                { t: 0, type: 'start', plan: 'p', phases: [{ phase: 'fight', task: 'combat' }] },
                { t: 500, type: 'phase-start', phase: 'fight', runId: 'r1', logFile: 'fight.ndjson' },
                { t: 130_000, type: 'result', status: 'done' },
            ],
            phaseLog: () => undefined,
            dangerOf: file => {
                asked.push(file);
                return Array.from({ length: 30 }, (_, i) => sample(i));
            },
            planFile: 'p.ndjson',
            history: [],
        })!;
        expect(new Set(asked)).toEqual(new Set(['fight.ndjson']));
        const found = r.findings.filter(f => f.signal === 'danger');
        expect(found).toMatchObject([{ key: 'danger:r1:0', afterMs: 60_000 }]);
    });

    test('a log with no result, of a run that was killed, is replayed to its last event', () => {
        const events = load('2026-12-20T20-54-57-456Z-plan-qs2-law-rune.ndjson').filter(e => e.type !== 'result');
        expect(replayRun({ events, phaseLog, planFile: '/r/x.ndjson', history: [] })).toMatchObject({
            runId: 'x',
            status: 'open',
            durationMs: events.at(-1)!.t - events[0]!.t,
        });
    });
});

const h = (key: string) => [{ file: key, key, ms: 1 }];

test('historyBefore takes only the logs that began earlier', () => {
    const logs = [
        { startedAt: 1, history: h('a') },
        { startedAt: 5, history: h('b') },
    ];
    expect(historyBefore(logs, 5).map(e => e.key)).toEqual(['a']);
});

const finding = (signal: 'stall' | 'loop', key: string) => ({ signal, key, afterMs: 0, evidence: '' });

describe('scoring by the alarm verdicts', () => {
    const journal = [
        JSON.stringify({ kind: 'run', verdict: 'done', run: 'r1' }),
        JSON.stringify({ kind: 'alarm', verdict: 'false', run: 'r1', signal: 'stall' }),
        JSON.stringify({ kind: 'alarm', verdict: 'real', run: 'r2', signal: 'loop' }),
        JSON.stringify({ kind: 'alarm', verdict: 'maybe', run: 'r3', signal: 'loop' }),
        '{"kind":"alarm", torn',
    ].join('\n');

    test('reads real and false verdicts by run and signal, nothing else', () => {
        expect([...alarmVerdicts(journal)]).toEqual([
            ['r1|stall', 'false'],
            ['r2|loop', 'real'],
        ]);
    });

    test('counts a signal once per run it fired in', () => {
        const runs = [
            { runId: 'r1', status: 'done', durationMs: 1, findings: [finding('stall', 'stall')] },
            {
                runId: 'r2',
                status: 'error',
                durationMs: 1,
                findings: [finding('loop', 'loop:a'), finding('loop', 'loop:b')],
            },
            { runId: 'r3', status: 'error', durationMs: 1, findings: [finding('loop', 'loop:a')] },
        ];
        expect(scoreSignals(runs, alarmVerdicts(journal))).toEqual([
            { signal: 'loop', fired: 2, real: 1, false: 0, unjudged: 1 },
            { signal: 'stall', fired: 1, real: 0, false: 1, unjudged: 0 },
        ]);
    });
});
