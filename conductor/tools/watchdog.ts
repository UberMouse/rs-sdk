// Checks live plan runs for ones that are busy but going nowhere.
//
//   bun conductor/tools/watchdog.ts <bot>... [--watch [--interval <s>]] [--json] [--root <checkout>]
//
// Prints one line per finding, nothing when every run is healthy:
//   WATCHDOG <bot> <loop|stall|idle|overrun> <plan> <evidence>
// `--watch` checks every --interval seconds (default 60) and prints only findings it has not printed yet, so a
// `Monitor` on it wakes the conductor on each new one. `--json` prints the findings with their detail as one JSON
// object per check. `--exit-on-finding` (with --watch) prints the first findings with an evidence block (the logs'
// paths, the last phase runs, the progress signatures) and exits 2; it exits 0 when the bots' plan runs have ended, so
// a plain background command wakes its agent either way. `--ignore <signal>` (repeatable) drops a signal judged a
// false alarm. `--since-last` keeps a seen-file per bot so two watchers on one bot do not both report a finding the
// other reported in the last REPORT_AGAIN_MS. The signals and thresholds are in lib/run-watchdog.ts.
//
// A live run is one of the bot's newest plan logs with no `result` event whose `run-task.ts` process (the pid in the
// log's `source` event) is still running, or, for a log with no pid, one written to in the last LIVE_LOG_MS. A plain
// task run (no plan) is not checked: the engine's own watchdog covers one task. It never connects to the bot and writes only the seen-file.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import {
    type Finding,
    type HistoryEntry,
    type LogEvent,
    check,
    evidenceBlock,
    historyOf,
    parseNdjson,
} from '../lib/run-watchdog';
import { errMessage, fail, parseCli } from '../lib/util';

const usage =
    'usage: bun conductor/tools/watchdog.ts <bot>... [--watch [--interval <s>] [--exit-on-finding]] [--ignore <signal>]... [--since-last] [--json] [--root <checkout>]';
const LIVE_LOG_MS = 10 * 60_000;
const DEFAULT_INTERVAL_S = 60;
/** A finding another watcher reported (--since-last) is reported again after this, if the run still shows it. */
const REPORT_AGAIN_MS = 10 * 60_000;
/** With --exit-on-finding: how long to wait for a bot's plan run to appear before exiting 0. */
const NO_RUN_GRACE_MS = 2 * 60_000;

const { values, positionals: bots } = parseCli(
    {
        watch: { type: 'boolean' },
        interval: { type: 'string' },
        json: { type: 'boolean' },
        root: { type: 'string' },
        'exit-on-finding': { type: 'boolean' },
        ignore: { type: 'string', multiple: true },
        'since-last': { type: 'boolean' },
    },
    usage,
);
if (bots.length === 0) fail(usage, 2);
const root = values.root ?? REPO_ROOT;
const intervalS = values.interval === undefined ? DEFAULT_INTERVAL_S : Number(values.interval);
if (!(intervalS > 0)) fail(`bad --interval "${values.interval}"\n${usage}`, 2);

const read = (file: string): LogEvent[] => {
    try {
        return parseNdjson(readFileSync(file, 'utf8'));
    } catch {
        return [];
    }
};

/** Whether the run-task.ts process that wrote a log (its `source` event's pid) is still running. */
function processAlive(pid: unknown): boolean {
    if (typeof pid !== 'number') return false;
    try {
        return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('run-task.ts');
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
            // a log still being written is read again next time, once it has a result
            const events = read(file);
            historyCache.set(file, historyOf(file, events));
        }
    }
    return [...historyCache.values()].flat();
}

interface Run {
    file: string;
    events: LogEvent[];
}

/** The bot's newest plan log, when it has no result and its process runs (or, with no pid, it was written lately). */
function liveRun(bot: string): Run | null {
    const dir = join(root, 'conductor/runs', bot);
    if (!existsSync(dir)) return null;
    const files = readdirSync(dir)
        .filter(f => /-plan-.*\.ndjson$/.test(f))
        .sort()
        .toReversed();
    for (const f of files.slice(0, 3)) {
        const file = join(dir, f);
        const events = read(file);
        if (events.some(e => e.type === 'result')) continue;
        const pid = events.find(e => e.type === 'source')?.pid;
        if (pid === undefined ? Date.now() - statSync(file).mtimeMs < LIVE_LOG_MS : processAlive(pid))
            return { file, events };
    }
    return null;
}

interface Checked {
    findings: Finding[];
    events: LogEvent[];
    planFile: string;
    phaseFile?: string;
}

/** The bot's live plan run checked, or null when it has none. */
function checkBot(bot: string, history: () => HistoryEntry[]): Checked | null {
    const planRun = liveRun(bot);
    if (!planRun) return null;
    const last = [...planRun.events].toReversed().find(e => e.type === 'phase-start' || e.type === 'phase-end');
    const phaseFile = last?.type === 'phase-start' ? String(last.logFile) : undefined;
    const findings = check({
        events: planRun.events,
        ...(phaseFile && { phaseEvents: read(phaseFile) }),
        planFile: planRun.file,
        history: history(),
        now: Date.now(),
    });
    return { findings, events: planRun.events, planFile: planRun.file, ...(phaseFile && { phaseFile }) };
}

/** Findings already reported, per bot, in conductor/runs/<bot>/.watchdog-seen.json: id -> when first reported. */
const seenPath = (bot: string) => join(root, 'conductor/runs', bot, '.watchdog-seen.json');
function readSeen(bot: string): Record<string, number> {
    try {
        return JSON.parse(readFileSync(seenPath(bot), 'utf8')) as Record<string, number>;
    } catch {
        return {};
    }
}
function writeSeen(bot: string, seen: Record<string, number>): void {
    try {
        writeFileSync(seenPath(bot), JSON.stringify(seen));
    } catch {
        // no runs dir: nothing to remember
    }
}

const ignored = new Set(values.ignore ?? []);
for (const sig of ignored)
    if (!['loop', 'stall', 'idle', 'overrun'].includes(sig)) fail(`bad --ignore "${sig}"\n${usage}`, 2);
const exitOnFinding = values['exit-on-finding'] === true;
if (exitOnFinding && !values.watch) fail(`--exit-on-finding needs --watch\n${usage}`, 2);

const printed = new Set<string>();
/** Bots seen with a live run, and the ticks a bot has had none while never seen live. */
const wasLive = new Set<string>();
const startedAt = Date.now();

function once(): void {
    let history: HistoryEntry[] | null = null;
    const lazy = () => (history ??= loadHistory());
    const all: { bot: string; f: Finding; c: Checked }[] = [];
    const ended: string[] = [];
    for (const bot of bots) {
        try {
            const c = checkBot(bot, lazy);
            if (!c) {
                if (wasLive.delete(bot)) ended.push(bot);
                continue;
            }
            wasLive.add(bot);
            for (const f of c.findings) if (!ignored.has(f.signal)) all.push({ bot, f, c });
        } catch (e) {
            console.error(`watchdog ${bot}: ${errMessage(e)}`);
        }
    }
    if (values.json) {
        console.log(JSON.stringify({ at: new Date().toISOString(), findings: all.map(x => ({ bot: x.bot, ...x.f })) }));
        return;
    }
    const fresh: typeof all = [];
    const seenByBot = new Map<string, Record<string, number>>();
    for (const x of all) {
        const id = `${x.bot}|${basename(x.c.planFile)}|${x.f.key}`;
        if (values.watch && printed.has(id)) continue;
        if (values['since-last']) {
            const seen = seenByBot.get(x.bot) ?? readSeen(x.bot);
            seenByBot.set(x.bot, seen);
            // reported by another watcher lately: left to whoever it woke, until REPORT_AGAIN_MS passed
            if (seen[id] !== undefined && Date.now() - seen[id]! < REPORT_AGAIN_MS) continue;
            seen[id] = Date.now();
        }
        printed.add(id);
        fresh.push(x);
    }
    for (const [bot, seen] of seenByBot) writeSeen(bot, seen);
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
    if (exitOnFinding) {
        if (wasLive.size === 0 && (ended.length > 0 || Date.now() - startedAt > NO_RUN_GRACE_MS)) {
            console.log(`watchdog: no live plan run left on ${bots.join(', ')}`);
            process.exit(0);
        }
    }
}

once();
if (values.watch) setInterval(once, intervalS * 1000);
