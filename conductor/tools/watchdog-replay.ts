// Re-runs the run watchdog (lib/run-watchdog.ts) over finished plan logs with the current code, as the live watchdog
// would have checked them (every minute), and scores each signal by the `alarm` verdicts in the journal. Use it before
// changing a threshold or a signal: how many past runs it fires in, how soon, and how many of those were real.
//
//   bun conductor/tools/watchdog-replay.ts <bot>... [--since <date>] [--until <date>] [--json] [--root <checkout>] [--dir <runs folder>] [--reference <file>] [--no-recordings] [--journal <file>]
//
// Prints each run with a finding (`<bot> <run id> <status> <minutes>`, then `  +<min> <signal> <evidence> [<verdict>]`)
// and a score per signal: runs fired in, judged real, judged false, not judged. `--json` prints the runs and scores as
// one object. A run's overrun baseline is the plan logs of the named bots that began before it. Logs live in the
// checkout that runs the local stack (`--root`, default this one); the journal defaults to its
// `.durable-state/journal.jsonl`. `--dir` names the one bot's folder itself, for logs kept elsewhere. `--reference` is
// another lib/leg-pace.json (tools/leg-pace.ts --out): a run that is in the reference is judged by the others. `--no-recordings`
// leaves out `danger` and `visible-not-taken`: a phase run of 38,000 ticks takes 2.4 GB to read for them. Reads only.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { accountOfPack, legEstimator } from '../lib/detour';
import { REPO_ROOT } from '../lib/env';
import { loadDangerSamples } from '../lib/danger-watch';
import type { PaceReference } from '../lib/leg-pace';
import { besidePlan, loadPace } from '../lib/leg-pace-logs';
import { startRateOf } from '../lib/method-rate';
import { loadLootSamples } from '../lib/loot-watch';
import { readEvents } from '../lib/live-watchdog';
import { historyOf, type LogEvent } from '../lib/run-watchdog';
import { PLAN_LOG } from '../lib/run-logs';
import { fail, parseCli } from '../lib/util';
import { alarmVerdicts, historyBefore, replayRun, type ReplayedRun, scoreSignals } from './lib/watchdog-replay';

const usage =
    'usage: bun conductor/tools/watchdog-replay.ts <bot>... [--since <date>] [--until <date>] [--json] [--root <checkout>] [--dir <runs folder>] [--reference <file>] [--no-recordings] [--journal <file>]';
const { values, positionals: bots } = parseCli(
    {
        since: { type: 'string' },
        until: { type: 'string' },
        json: { type: 'boolean' },
        root: { type: 'string' },
        dir: { type: 'string' },
        reference: { type: 'string' },
        'no-recordings': { type: 'boolean' },
        journal: { type: 'string' },
    },
    usage,
);
if (bots.length === 0) fail(usage, 2);
const root = values.root ?? REPO_ROOT;
const dateArg = (s: string | undefined, fallback: number) => {
    if (s === undefined) return fallback;
    const t = Date.parse(s);
    if (Number.isNaN(t)) fail(`bad date "${s}"\n${usage}`, 2);
    return t;
};
const since = dateArg(values.since, 0);
const until = dateArg(values.until, Infinity);

/** `2026-12-20T20-54-57-456Z-plan-x.ndjson` -> its start time. */
const stampOf = (f: string) => Date.parse(f.slice(0, 24).replace(/T(\d\d)-(\d\d)-(\d\d)-(\d+)Z/, 'T$1:$2:$3.$4Z'));

const logs: { bot: string; file: string; startedAt: number }[] = [];
for (const bot of bots) {
    const dir = values.dir ? resolve(values.dir) : join(root, 'conductor/runs', bot);
    if (!existsSync(dir)) fail(`no runs for ${bot} in ${dir}`, 2);
    for (const f of readdirSync(dir))
        if (PLAN_LOG.test(f) && !Number.isNaN(stampOf(f)))
            logs.push({ bot, file: join(dir, f), startedAt: stampOf(f) });
}
logs.sort((a, b) => a.startedAt - b.startedAt);

const read = logs.map(l => {
    const events = readEvents(l.file);
    return { ...l, events, history: historyOf(l.file, events) };
});

// One estimator for every run, so its route cache carries over; it reads the pack of the check being run.
let pack: Record<string, number> = {};
const estimator = legEstimator(() => accountOfPack(pack));
const reference = values.reference ? (JSON.parse(readFileSync(values.reference, 'utf8')) as PaceReference) : undefined;
const saidOf = new Map<string, Set<string>>();
const runs: (ReplayedRun & { bot: string })[] = [];
for (const l of read) {
    if (l.startedAt < since || l.startedAt > until) continue;
    const phaseLogs = new Map<string, LogEvent[] | undefined>();
    const pace = loadPace(l.file, l.events);
    // what this code says of a try is what it has said when the next one begins
    const said = pace?.before ? saidOf.get(pace.leg!) : undefined;
    const beside = (file: string) => besidePlan(l.file, file);
    const r = replayRun({
        events: l.events,
        phaseLog: name => {
            const file = beside(name);
            if (!phaseLogs.has(file)) phaseLogs.set(file, existsSync(file) ? readEvents(file) : undefined);
            return phaseLogs.get(file);
        },
        planFile: l.file,
        ...(!values['no-recordings'] && {
            lootOf: (file: string) => loadLootSamples(beside(file)),
            dangerOf: (file: string) => loadDangerSamples(beside(file)),
        }),
        ...(pace && { pace: { ...pace, said, ...(reference && { reference }) } }),
        ...startRateOf(l.events),
        history: historyBefore(read, l.startedAt),
        estimate: p => {
            pack = p;
            return estimator;
        },
    });
    if (r) runs.push({ ...r, bot: l.bot });
    if (r && pace?.leg !== undefined) saidOf.set(pace.leg, new Set([...(said ?? []), ...r.findings.map(f => f.key)]));
}

const journalFile = values.journal ?? join(root, '.durable-state/journal.jsonl');
const verdicts = alarmVerdicts(existsSync(journalFile) ? readFileSync(journalFile, 'utf8') : '');
const scores = scoreSignals(runs, verdicts);

if (values.json) {
    console.log(JSON.stringify({ runs: runs.filter(r => r.findings.length > 0), scores, replayed: runs.length }));
    process.exit(0);
}
const min = (ms: number) => Math.round(ms / 60_000);
for (const r of runs) {
    if (r.findings.length === 0) continue;
    console.log(`${r.bot} ${r.runId} ${r.status} ${min(r.durationMs)}m`);
    for (const f of r.findings) {
        const v = verdicts.get(`${r.runId}|${f.signal}`);
        console.log(
            `  +${min(f.afterMs)}m${f.tick === undefined ? '' : ` t${f.tick}`} ${f.signal} ${f.evidence}${v ? ` [${v}]` : ''}`,
        );
    }
}
console.log(`${runs.length} plan runs replayed, ${runs.filter(r => r.findings.length > 0).length} with a finding`);
for (const s of scores)
    console.log(`  ${s.signal}: fired in ${s.fired} runs; real ${s.real}, false ${s.false}, not judged ${s.unjudged}`);
