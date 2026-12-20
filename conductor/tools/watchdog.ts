// Checks live plan runs for ones that are busy but going nowhere.
//
//   bun conductor/tools/watchdog.ts <bot>... [--watch [--interval <s>]] [--json] [--root <checkout>]
//
// Prints one line per finding, nothing when every run is healthy:
//   WATCHDOG <bot> <loop|stall|idle|overrun|starved> <plan> <evidence>
// `--watch` checks every --interval seconds (default 60) and prints only findings it has not printed yet, so a
// `Monitor` on it wakes the conductor on each new one. `--json` prints the findings with their detail as one JSON
// object per check. `--exit-on-finding` (with --watch) prints the first findings with an evidence block (the logs'
// paths, the last phase runs, the progress signatures) and exits 2; it exits 0 when the bots' plan runs have ended, so
// a plain background command wakes its agent either way. `--ignore <signal>` (repeatable) drops a signal judged a
// false alarm. `--since-last` keeps a seen-file per bot so two watchers on one bot do not both report a finding the
// other reported in the last REPORT_AGAIN_MS. `--digest-every <game-minutes>` (with --exit-on-finding) is the
// check-in for a Claude: after that much game time (400 ms ticks, scaled by the log's tickMs) with no finding it
// prints a compact digest of each live run (last phase runs, pack, time split, XP rate) and exits 3, to be judged for
// inefficiency no heuristic names, and the watcher restarted. The signals and thresholds are in lib/run-watchdog.ts.
//
// A bot's run is its newest plan log. It is live when the log has no `result` event and its `run-task.ts <bot>`
// process (the pid in the log's `source` event) still runs, or, for a log with no pid, was written to in the last
// LIVE_LOG_MS. With no `result` and a dead process (and a log written in the last CRASH_REPORT_MS) the run crashed:
// that is reported as an `idle` line ("process <pid> died without a result") and exits 2 under --exit-on-finding. Exit
// 0 comes only when the bots' runs have all ended with a result, or none appeared within NO_RUN_GRACE_MS. A plain task
// run (no plan) is not checked: the engine's own watchdog covers one task. `--json` cannot be combined with
// --exit-on-finding or --since-last. It never connects to the bot and writes only the seen-file.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import {
    type Finding,
    type HistoryEntry,
    type LogEvent,
    type RunStatus,
    SIGNALS,
    check,
    crashFinding,
    evidenceBlock,
    historyOf,
    isRunTaskOf,
    lastPhaseEvent,
    mayExitClean,
    parseNdjson,
    runStatus,
} from '../lib/run-watchdog';
import { digest } from '../lib/run-efficiency';
import { claimSeen } from '../lib/watchdog-seen';
import { errMessage, fail, parseCli } from '../lib/util';

const usage =
    'usage: bun conductor/tools/watchdog.ts <bot>... [--watch [--interval <s>] [--exit-on-finding [--digest-every <game-minutes>]]] [--ignore <signal>]... [--since-last] [--json] [--root <checkout>]';
const DEFAULT_INTERVAL_S = 60;

const { values, positionals: bots } = parseCli(
    {
        watch: { type: 'boolean' },
        interval: { type: 'string' },
        json: { type: 'boolean' },
        root: { type: 'string' },
        'exit-on-finding': { type: 'boolean' },
        ignore: { type: 'string', multiple: true },
        'since-last': { type: 'boolean' },
        'digest-every': { type: 'string' },
    },
    usage,
);
if (bots.length === 0) fail(usage, 2);
const root = values.root ?? REPO_ROOT;
const intervalS = values.interval === undefined ? DEFAULT_INTERVAL_S : Number(values.interval);
if (!(intervalS > 0)) fail(`bad --interval "${values.interval}"\n${usage}`, 2);
if (values.json && (values['exit-on-finding'] || values['since-last']))
    fail(`--json prints every finding and cannot be combined with --exit-on-finding or --since-last\n${usage}`, 2);

const digestEveryMin = values['digest-every'] === undefined ? null : Number(values['digest-every']);
if (digestEveryMin !== null && !(digestEveryMin > 0))
    fail(`bad --digest-every "${values['digest-every']}"\n${usage}`, 2);
if (digestEveryMin !== null && !values['exit-on-finding']) fail(`--digest-every needs --exit-on-finding\n${usage}`, 2);

const read = (file: string): LogEvent[] => {
    try {
        return parseNdjson(readFileSync(file, 'utf8'));
    } catch {
        return [];
    }
};

/** Whether the process `pid` is a run-task.ts run of `bot`. */
function processAlive(pid: unknown, bot: string): boolean {
    if (typeof pid !== 'number') return false;
    try {
        return isRunTaskOf(readFileSync(`/proc/${pid}/cmdline`, 'utf8'), bot);
    } catch {
        return false;
    }
}

/** Finished phase runs of every plan log of every bot, for the overrun baseline; each file read once. */
const historyCache = new Map<string, HistoryEntry[]>();
function loadHistory(): HistoryEntry[] {
    const runs = join(root, 'conductor/runs');
    if (!existsSync(runs)) return [];
    for (const bot of readdirSync(runs)) {
        const dir = join(runs, bot);
        let files: string[];
        try {
            files = readdirSync(dir).filter(f => /-plan-.*\.ndjson$/.test(f));
        } catch {
            continue;
        }
        for (const f of files) {
            const file = join(dir, f);
            if (historyCache.has(file)) continue;
            const events = read(file);
            // only a finished log is cached: one still being written is read again next time
            if (events.some(e => e.type === 'result')) historyCache.set(file, historyOf(file, events));
        }
    }
    return [...historyCache.values()].flat();
}

/** Bots seen with a live (or crashed) plan run, so the end of one can be told from none ever starting. */
const seenLive = new Set<string>();
const startedAt = Date.now();

interface Run {
    file: string;
    events: LogEvent[];
    status: RunStatus;
    pid: unknown;
}

/** The bot's newest plan log with its status: older logs are history, not the bot's current run. */
function newestRun(bot: string): Run | null {
    const dir = join(root, 'conductor/runs', bot);
    if (!existsSync(dir)) return null;
    const newest = readdirSync(dir)
        .filter(f => /-plan-.*\.ndjson$/.test(f))
        .sort()
        .at(-1);
    if (!newest) return null;
    const file = join(dir, newest);
    const events = read(file);
    const pid = events.find(e => e.type === 'source')?.pid;
    const mtimeMs = statSync(file).mtimeMs;
    // a crash counts only when this watcher saw it: the bot was live to it, or the log was written since it started
    const witnessed = seenLive.has(bot) || mtimeMs >= startedAt;
    const status = runStatus(events, pid, processAlive(pid, bot), Date.now() - mtimeMs, witnessed);
    return { file, events, status, pid };
}

interface Checked {
    findings: Finding[];
    events: LogEvent[];
    planFile: string;
    phaseFile?: string;
    /** The run's process died without a result. */
    crashed: boolean;
}

/** The bot's live or crashed plan run checked, or null when it has neither. */
function checkBot(bot: string, history: () => HistoryEntry[]): Checked | null {
    const planRun = newestRun(bot);
    if (!planRun) return null;
    if (planRun.status === 'crashed')
        return {
            findings: [crashFinding(planRun.events, planRun.pid as number)],
            events: planRun.events,
            planFile: planRun.file,
            crashed: true,
        };
    if (planRun.status !== 'live') return null;
    const last = lastPhaseEvent(planRun.events);
    const phaseFile = last?.type === 'phase-start' ? String(last.logFile) : undefined;
    const findings = check({
        events: planRun.events,
        ...(phaseFile && { phaseEvents: read(phaseFile) }),
        planFile: planRun.file,
        history: history(),
        now: Date.now(),
    });
    return {
        findings,
        events: planRun.events,
        planFile: planRun.file,
        crashed: false,
        ...(phaseFile && { phaseFile }),
    };
}

/** Findings already reported, per bot, in conductor/runs/<bot>/.watchdog-seen.json: id -> when first reported. */
const seenPath = (bot: string) => join(root, 'conductor/runs', bot, '.watchdog-seen.json');

const ignored = new Set(values.ignore ?? []);
for (const sig of ignored)
    if (!(SIGNALS as readonly string[]).includes(sig)) fail(`bad --ignore "${sig}"\n${usage}`, 2);
const exitOnFinding = values['exit-on-finding'] === true;
if (exitOnFinding && !values.watch) fail(`--exit-on-finding needs --watch\n${usage}`, 2);

const printed = new Set<string>();
/** Live runs of the latest check, for the digest. */
let liveRuns: { bot: string; c: Checked }[] = [];
let lastDigestAt = startedAt;

function once(): void {
    let history: HistoryEntry[] | null = null;
    const lazy = () => (history ??= loadHistory());
    const all: { bot: string; f: Finding; c: Checked }[] = [];
    const live = new Set<string>();
    liveRuns = [];
    for (const bot of bots) {
        try {
            const c = checkBot(bot, lazy);
            if (!c) continue;
            seenLive.add(bot);
            if (!c.crashed) {
                live.add(bot);
                liveRuns.push({ bot, c });
            }
            // a crash is never a false alarm to ignore
            for (const f of c.findings) if (c.crashed || !ignored.has(f.signal)) all.push({ bot, f, c });
        } catch (e) {
            console.error(`watchdog ${bot}: ${errMessage(e)}`);
        }
    }
    if (values.json) {
        console.log(JSON.stringify({ at: new Date().toISOString(), findings: all.map(x => ({ bot: x.bot, ...x.f })) }));
        return;
    }
    const idOf = (x: (typeof all)[number]) => `${x.bot}|${basename(x.c.planFile)}|${x.f.key}`;
    let fresh = all.filter(x => !(values.watch && printed.has(idOf(x))));
    if (values['since-last']) {
        // reported by another watcher lately: left to whoever it woke, until REPORT_AGAIN_MS passed
        const claimed = new Set<string>();
        for (const bot of new Set(fresh.map(x => x.bot))) {
            const ids = fresh.filter(x => x.bot === bot).map(idOf);
            for (const id of claimSeen(seenPath(bot), ids, Date.now())) claimed.add(id);
        }
        fresh = fresh.filter(x => claimed.has(idOf(x)));
    }
    for (const x of fresh) printed.add(idOf(x));
    for (const { bot, f } of fresh) console.log(`WATCHDOG ${bot} ${f.signal} ${f.plan} ${f.evidence}`);
    if (exitOnFinding && fresh.length > 0) {
        for (const bot of new Set(fresh.map(x => x.bot))) {
            const c = fresh.find(x => x.bot === bot)!.c;
            console.log(`evidence ${bot}:`);
            for (const line of evidenceBlock(c.events, {
                plan: c.planFile,
                ...(c.phaseFile && { phase: c.phaseFile }),
            }))
                console.log(line);
        }
        process.exit(2);
    }
    if (digestEveryMin !== null && liveRuns.length > 0) {
        const now = Date.now();
        // game minutes to wall time by each log's own tick length; every live run must have had its share
        const tickMsOf = (c: Checked) => Number(c.events.find(e => e.type === 'start')?.tickMs) || 400;
        const wall = (c: Checked) => (digestEveryMin * 60_000 * tickMsOf(c)) / 400;
        if (liveRuns.every(r => now - lastDigestAt >= wall(r.c))) {
            for (const { bot, c } of liveRuns) {
                console.log(`DIGEST ${bot}`);
                for (const line of digest(c.events, now, now - lastDigestAt, tickMsOf(c))) console.log(line);
            }
            process.exit(3);
        }
    }
    if (exitOnFinding && mayExitClean({ bots, live, seenLive, startedAt, now: Date.now() })) {
        console.log(`watchdog: no live plan run left on ${bots.join(', ')}`);
        process.exit(0);
    }
}

once();
if (values.watch) setInterval(once, intervalS * 1000);
