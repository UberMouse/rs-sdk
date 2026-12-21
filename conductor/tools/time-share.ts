// Where a bot's game time went, and which legs were detours (L2 of conductor/docs/setup-quality.md), over its finished
// plan runs.
//
//   bun conductor/tools/time-share.ts <bot> [--since <ISO date or time>] [--top <n>] [--json] [--root <checkout>]
//
// For each plan log under conductor/runs/<bot>/ since the date: its game ticks split into work / travel / bank / idle
// (lib/time-share.ts), then over all of them the worst detours (a travel or bank phase run whose leg projects over
// DETOUR_RATIO times the shortest route, or LONG_LEG_TICKS by itself when the plan already ran that leg: lib/detour.ts) and the travel-bound phases.
// `--since` takes an ISO time; one without a `Z` is local time. Ticks come from the phase runs' recordings, never the wall clock. Read-only; never connects to a bot.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseRecording, type Recording } from '../core/drivers/recording';
import { accountOf, NO_ACCOUNT } from '../lib/account';
import { describeVerdict, legEstimator } from '../lib/detour';
import { REPO_ROOT } from '../lib/env';
import { PLAN_LOG } from '../lib/run-logs';
import { parseNdjson } from '../lib/run-watchdog';
import { fail, parseCli } from '../lib/util';
import { planReport, type PlanReport } from './lib/recorded-legs';

const usage =
    'usage: bun conductor/tools/time-share.ts <bot> [--since <ISO date or time>] [--top <n>] [--json] [--root <checkout>]';
const { values, positionals } = parseCli(
    { since: { type: 'string' }, top: { type: 'string' }, json: { type: 'boolean' }, root: { type: 'string' } },
    usage,
);
const [bot] = positionals;
if (!bot || positionals.length > 1) fail(usage, 2);
const root = values.root ?? REPO_ROOT;
const top = values.top === undefined ? 10 : Number(values.top);
if (!(top > 0)) fail(`bad --top "${values.top}"\n${usage}`, 2);
const since = values.since === undefined ? 0 : Date.parse(values.since);
if (Number.isNaN(since)) fail(`bad --since "${values.since}"\n${usage}`, 2);
const dir = join(root, 'conductor/runs', bot);
if (!existsSync(dir)) fail(`no runs for ${bot} in ${dir}`, 2);

/** A log file's name starts with its start time as `2026-12-21T06-04-23-911Z`. */
const stampOf = (name: string): number => {
    const m = /^(\d{4}-\d\d-\d\dT)(\d\d)-(\d\d)-(\d\d)-(\d{3}Z)/.exec(name);
    return m ? Date.parse(`${m[1]}${m[2]}:${m[3]}:${m[4]}.${m[5]}`) : NaN;
};
const recordingOf = (logFile: string): Recording | null => {
    try {
        return parseRecording(readFileSync(logFile.replace(/\.ndjson$/, '.ticks.ndjson.gz')));
    } catch {
        return null;
    }
};
const phaseParams = (logFile: string): unknown => {
    try {
        return parseNdjson(readFileSync(logFile, 'utf8')).find(e => e.type === 'start')?.params;
    } catch {
        return undefined;
    }
};

const reports: PlanReport[] = [];
for (const name of readdirSync(dir)
    .filter(f => PLAN_LOG.test(f) && stampOf(f) >= since)
    .sort()) {
    const events = parseNdjson(readFileSync(join(dir, name), 'utf8'));
    if (!events.some(e => e.type === 'phase-end')) continue;
    reports.push(
        planReport(name, events, {
            recording: recordingOf,
            phaseParams,
            estimate: first => legEstimator(() => (first ? accountOf(first) : NO_ACCOUNT)),
        }),
    );
}

if (values.json) {
    console.log(JSON.stringify(reports, null, 2));
    process.exit(0);
}
const m = (ticks: number) => `${(ticks / 150).toFixed(1)}m`;
for (const r of reports) {
    const { total } = r;
    console.log(
        `${r.file}: ${total.total} ticks (${m(total.total)}) work ${total.pct.work}% travel ${total.pct.travel}% bank ${total.pct.bank}% idle ${total.pct.idle}%${r.exact ? '' : ' [wall-clock estimate: some phase runs had no recording]'}`,
    );
}
const detours = reports
    .flatMap(r => r.legs.flatMap(l => (l.verdict ? [{ r, l, v: l.verdict }] : [])))
    .sort(
        (a, b) =>
            Number(b.v.kind === 'over-route') - Number(a.v.kind === 'over-route') || b.v.projected - a.v.projected,
    )
    .slice(0, top);
console.log(`\nworst detours (${detours.length}):`);
for (const { r, l, v } of detours) console.log(`  ${r.file} ${l.phase} (${l.task}): ${describeVerdict(v, m)}`);
const bound = reports
    .flatMap(r => r.phases.filter(p => p.travelBound).map(p => ({ r, p })))
    .sort((a, b) => b.p.ticks - a.p.ticks)
    .slice(0, top);
console.log(`\ntravel-bound phases (${bound.length}):`);
for (const { r, p } of bound)
    console.log(
        `  ${r.file} ${p.phase} (${p.task}): ${p.ticks} ticks over ${p.runs} runs, travel ${p.share.travel} bank ${p.share.bank} work ${p.share.work} idle ${p.share.idle}`,
    );
