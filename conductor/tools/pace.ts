// How fast a bot is getting to max: its work and idle in 400 ms game hours, and the wall hours they took.
//
//   bun conductor/tools/pace.ts <bot> [--since <iso>] [--top <n>] [--json] [--root <checkout>] [--journal <file>]
//
// Reads the conductor's journal (<root>/.durable-state/journal.jsonl, or --journal) for the bot's `run` lines and each
// run's result event in <root>/conductor/runs/<bot>/ for its duration and tick length. Work is the runs' durations;
// idle is the wall time between one run's end and the next one's start, when no run-task drove the bot. Both are
// converted to 400 ms game hours (lib/tick-rate.ts), so the figures of runs at different tick lengths add up; wall
// hours are reported beside them with the tick lengths they mix (route-runner-design.md, "Measuring the 2x").
// A run line with no result event (another bot's, or a run cut off before its result), or whose result's tick length
// was not measured, is reported as unresolved; such a run of this bot then counts as idle, which the output says.
// The run times here are wall-clock stamps (run ids and durations): bookkeeping of the gaps, never a game decision.
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { REPO_ROOT } from '../lib/env';
import type { JournalLine } from '../lib/journal';
import { readResultEvent } from '../lib/runs';
import { gameMs, tickMsOf, tickRateOf } from '../lib/tick-rate';
import { errMessage } from '../lib/util';

/** What a run's result event says of its time: how long it ran, at which tick length (none: 400 ms, unless it was not measured). */
export interface RunFacts {
    durationMs: number;
    tickMs?: number;
    tickMsUnknown?: true;
}

export interface PaceRun {
    runId: string;
    task: string;
    /** Wall ms since the epoch, from the run id's stamp. */
    start: number;
    end: number;
    tickMs: number;
}

export interface IdleGap {
    /** The task of the run before the gap and of the run after it. */
    from: string;
    to: string;
    /** When the gap began (the earlier run's end), as an ISO stamp. */
    at: string;
    wallMs: number;
    gameHours: number;
    /** This gap's part of all idle game hours (0 when there is none). */
    share: number;
}

export interface TickMix {
    tickMs: number;
    runs: number;
    wallHours: number;
    gameHours: number;
}

export interface PaceReport {
    runs: number;
    workGameHours: number;
    idleGameHours: number;
    /** First run's start to last run's end. */
    wallHours: number;
    /** Largest first. */
    idle: IdleGap[];
    /** Per tick length, shortest first. */
    tickMix: TickMix[];
    /**
     * `run` lines left out: no run id in their result, no result event for the id (another bot's run, or one cut off
     * before its result), or a result whose tick length was not measured. A left-out run of this bot still took wall
     * time, which then counts in the idle gap around it.
     */
    unresolved: number;
}

const HOUR_MS = 3_600_000;
const RUN_ID = /^(\d{4}-\d\d-\d\dT\d\d)-(\d\d)-(\d\d)-(\d{3})Z-/;

/** The wall time a run started, from its id (`2026-12-20T01-50-02-971Z-plan-x`), or undefined for another shape. */
export function runIdStart(runId: string): number | undefined {
    const m = RUN_ID.exec(runId);
    if (!m) return undefined;
    const t = Date.parse(`${m[1]}:${m[2]}:${m[3]}.${m[4]}Z`);
    return Number.isNaN(t) ? undefined : t;
}

/**
 * The run id a `run` line's result starts with (`<runId> <status>: ...`) and the start it stamps, or undefined (also
 * for a hand-written line whose `result` is not a string).
 */
export const lineRunId = (line: JournalLine): { id: string; start: number } | undefined => {
    if (typeof line.result !== 'string') return undefined;
    const id = line.result.split(' ')[0] ?? '';
    const start = runIdStart(id);
    return start === undefined ? undefined : { id, start };
};

/**
 * The pace figures of a journal's `run` lines, each resolved to its result through `results` (run id -> facts). A run
 * journaled twice (a runner's own line beside run-task's) counts once; other kinds are ignored; with `since`, only
 * runs that started then or later count. A gap is converted half at each bracketing run's tick length (when the
 * engine's rate changed within it is unknown); runs that overlap leave no gap.
 */
export function paceReport(
    lines: readonly JournalLine[],
    results: ReadonlyMap<string, RunFacts>,
    o: { since?: number } = {},
): PaceReport {
    const byId = new Map<string, PaceRun>();
    let unresolved = 0;
    for (const line of lines) {
        if (line.kind !== 'run') continue;
        const run = lineRunId(line);
        const facts = run && results.get(run.id);
        const tickMs = facts && tickMsOf(facts);
        if (!run || !facts || tickMs === undefined) {
            unresolved++;
            continue;
        }
        const { id: runId, start } = run;
        if (byId.has(runId) || (o.since !== undefined && start < o.since)) continue;
        byId.set(runId, {
            runId,
            task: line.task ?? runId,
            start,
            end: start + facts.durationMs,
            tickMs,
        });
    }
    const runs = [...byId.values()].sort((a, b) => a.start - b.start);

    let workGameMs = 0;
    const mix = new Map<number, TickMix>();
    for (const r of runs) {
        const wall = r.end - r.start;
        workGameMs += gameMs(wall, r.tickMs);
        const m = mix.get(r.tickMs) ?? { tickMs: r.tickMs, runs: 0, wallHours: 0, gameHours: 0 };
        m.runs++;
        m.wallHours += wall / HOUR_MS;
        m.gameHours += gameMs(wall, r.tickMs) / HOUR_MS;
        mix.set(r.tickMs, m);
    }

    const gaps: Omit<IdleGap, 'share'>[] = [];
    // The latest end so far, not just the previous run's: a run inside a longer one leaves no gap after it.
    let last: PaceRun | undefined;
    for (const r of runs) {
        if (last && r.start > last.end) {
            const wallMs = r.start - last.end;
            const game = (gameMs(wallMs, last.tickMs) + gameMs(wallMs, r.tickMs)) / 2;
            gaps.push({
                from: last.task,
                to: r.task,
                at: new Date(last.end).toISOString(),
                wallMs,
                gameHours: game / HOUR_MS,
            });
        }
        if (!last || r.end > last.end) last = r;
    }
    const idleGameHours = gaps.reduce((s, g) => s + g.gameHours, 0);
    const idle = gaps
        .map(g => ({ ...g, share: idleGameHours > 0 ? g.gameHours / idleGameHours : 0 }))
        .sort((a, b) => b.gameHours - a.gameHours);

    const first = runs[0];
    return {
        runs: runs.length,
        workGameHours: workGameMs / HOUR_MS,
        idleGameHours,
        wallHours: first && last ? (last.end - first.start) / HOUR_MS : 0,
        idle,
        tickMix: [...mix.values()].sort((a, b) => a.tickMs - b.tickMs),
        unresolved,
    };
}

const h = (n: number) => `${n.toFixed(2)} h`;

/** The report as the CLI prints it: the three figures, the tick mix, then the `top` largest idle gaps. */
export function formatPace(r: PaceReport, top: number): string {
    const out = [
        `runs: ${r.runs}${r.unresolved ? ` (${r.unresolved} run lines unresolved (no result or tick length): idle may include these runs)` : ''}`,
        `work: ${h(r.workGameHours)} game (400 ms)`,
        `idle: ${h(r.idleGameHours)} game (400 ms) over ${r.idle.length} gaps`,
        `wall: ${h(r.wallHours)} first run start to last run end`,
        'tickMs mix:',
        ...r.tickMix.map(m => `  ${m.tickMs} ms: ${m.runs} runs, ${h(m.wallHours)} wall, ${h(m.gameHours)} game`),
    ];
    if (r.idle.length) out.push('idle per boundary (largest first):');
    for (const g of r.idle.slice(0, top)) {
        const mins = (g.gameHours * 60).toFixed(1);
        const share = (g.share * 100).toFixed(1);
        out.push(`  ${mins} game min (${share}%) at ${g.at}: ${g.from} -> ${g.to}`);
    }
    const rest = r.idle.slice(top);
    if (rest.length) {
        const sum = rest.reduce((s, g) => s + g.gameHours, 0);
        out.push(`  ... ${rest.length} more gaps, ${h(sum)} game`);
    }
    return out.join('\n');
}

/** The journal's lines that parse as objects; a torn or hand-broken line is skipped. */
function readJournal(file: string): JournalLine[] {
    const lines: JournalLine[] = [];
    for (const text of readFileSync(file, 'utf8').split('\n')) {
        if (!text.trim()) continue;
        try {
            const v: unknown = JSON.parse(text);
            if (v && typeof v === 'object') lines.push(v as JournalLine);
        } catch {
            // skipped
        }
    }
    return lines;
}

if (import.meta.main) {
    const usage =
        'usage: bun conductor/tools/pace.ts <bot> [--since <iso>] [--top <n>] [--json] [--root <checkout>] [--journal <file>]';
    try {
        const { values, positionals } = parseArgs({
            args: process.argv.slice(2),
            allowPositionals: true,
            options: {
                since: { type: 'string' },
                top: { type: 'string' },
                json: { type: 'boolean' },
                root: { type: 'string' },
                journal: { type: 'string' },
            },
        });
        const [bot] = positionals;
        if (!bot || positionals.length > 1) throw new Error('expected one bot');
        const since = values.since === undefined ? undefined : Date.parse(values.since);
        if (Number.isNaN(since)) throw new Error(`bad --since "${values.since}": expected an ISO time`);
        const top = values.top === undefined ? 20 : Number(values.top);
        if (!Number.isInteger(top) || top < 0) throw new Error(`bad --top "${values.top}"`);
        const root = values.root ?? REPO_ROOT;
        const journal = values.journal ?? join(root, '.durable-state/journal.jsonl');
        if (!existsSync(journal)) console.error(`pace: no journal at ${journal}; reporting no runs`);
        const lines = existsSync(journal) ? readJournal(journal) : [];
        const dir = join(root, 'conductor/runs', bot);
        const results = new Map<string, RunFacts>();
        for (const line of lines) {
            const id = line.kind === 'run' ? lineRunId(line)?.id : undefined;
            const file = id && join(dir, `${id}.ndjson`);
            if (!id || !file || results.has(id) || !existsSync(file)) continue;
            const e = readResultEvent(file);
            if (e && typeof e.durationMs === 'number') {
                const tickMs = tickMsOf(e);
                results.set(id, {
                    durationMs: e.durationMs,
                    ...tickRateOf(tickMs),
                });
            }
        }
        const report = paceReport(lines, results, { since });
        console.log(values.json ? JSON.stringify(report) : formatPace(report, top));
    } catch (e) {
        console.error(`pace: ${errMessage(e)}\n${usage}`);
        process.exit(2);
    }
}
