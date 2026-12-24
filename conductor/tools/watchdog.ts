// Checks live plan runs for ones that are busy but going nowhere.
//
//   bun conductor/tools/watchdog.ts <bot>... [--watch [--interval <s>]] [--json] [--root <checkout>]
//
// Prints one line per finding, nothing when every run is healthy:
//   WATCHDOG <bot> <loop|stall|idle|overrun|short-trip|detour|resting|lowrate|unmeasured|crowded|visible-not-taken|danger> <plan> <evidence>
// `--watch` checks every --interval seconds (default 60; the `danger` signal alone every 5 s besides) and prints only
// findings it has not printed yet, so a
// `Monitor` on it wakes the conductor on each new one. `--json` prints the findings with their detail as one JSON
// object per check (and has no 5 s `danger` pass). `--exit-on-finding` (with --watch) prints the first findings with an evidence block (the logs'
// paths, the last phase runs, the progress signatures) and exits 2; it exits 0 when the bots' plan runs have ended, so
// a plain background command wakes its agent either way. `--ignore <signal>` (repeatable) drops a signal judged a
// false alarm. `--since-last` keeps a seen-file per bot so two watchers on one bot do not both report a finding the
// other reported in the last REPORT_AGAIN_MS. `--digest-every <game-minutes>` (with --exit-on-finding) is the
// check-in for a Claude: after that much game time (400 ms ticks, scaled by the log's tick length, lib/tick-rate.ts) with no finding it
// prints a compact digest of each live run (last phase runs, pack, time split, XP rate) and exits 3, to be judged for
// inefficiency no heuristic names, and the watcher restarted. (`run-task.ts --plan` prints the same digest on its own
// stdout every 10 game-minutes, so a runner needs no second process for it.) The signals and thresholds are in lib/run-watchdog.ts.
//
// A `--watch` run keeps a pidfile per bot and invoker (`--as <name>`, default "default"):
// conductor/runs/<bot>/.watchdog-<name>.pid. `--stop <bot>... [--as <name>]` signals only the pid that file names (and
// only while it is still a watchdog.ts of that bot), never a command-line match: do not `pkill -f` a watchdog. A second
// `--watch` with the same bot and name while the first lives refuses to start.
//
// A bot's run is its newest plan log. It is live when the log has no `result` event and its `run-task.ts <bot>`
// process (the pid in the log's `source` event) still runs, or, for a log with no pid, was written to in the last
// LIVE_LOG_MS. With no `result` and a dead process (and a log written in the last CRASH_REPORT_MS) the run crashed:
// that is reported as an `idle` line ("process <pid> died without a result") and exits 2 under --exit-on-finding. Exit
// 0 comes only when the bots' runs have all ended with a result, or none appeared within NO_RUN_GRACE_MS. A
// `run-task.ts --route` leg's log is a plan log (the newest is the leg in progress) whose `source` event names the leg:
// its DIGEST reads `DIGEST <bot> leg <name>`, and a finished leg whose process still runs is a route between legs,
// live, so --exit-on-finding waits for the next leg's log rather than exiting 0; a gap past BETWEEN_LEGS_MS (wall time
// since the finished leg's last event) is an `idle` line. A plain task
// run (no plan) is not checked: the engine's own watchdog covers one task. `run-task.ts --plan` runs the same
// checks in its own process (lib/live-watchdog.ts: WATCHDOG lines in its output and log, `watchdog` in its RESULT),
// so this tool is for what needs another process: the digest and exit-3 check-in, and a crash of the run itself. `--json` cannot be combined with
// --exit-on-finding or --since-last. It never connects to the bot and writes only the seen-file.

import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { BASE_TICK_MS, logTickMs, wallMs } from '../lib/tick-rate';
import {
    type Finding,
    type HistoryEntry,
    type LogEvent,
    type RunStatus,
    SIGNALS,
    check,
    crashFinding,
    evidenceBlock,
    isRunTaskOf,
    lastPhaseEvent,
    mayExitClean,
    runStatus,
} from '../lib/run-watchdog';
import { digestHead, loadHistory as loadRunHistory, readEvents } from '../lib/live-watchdog';
import { accountOfPack, legEstimator, type LegEstimator } from '../lib/detour';
import { DANGER_INTERVAL_MS, dangerFinding, dangerLogFile, loadDangerSamples } from '../lib/danger-watch';
import { bankedMeals } from '../lib/rest-watch';
import type { PaceInput } from '../lib/leg-pace';
import { loadPace } from '../lib/leg-pace-logs';
import { loadLootSamples } from '../lib/loot-watch';
import { digest } from '../lib/run-efficiency';
import { startRateOf as rateOf } from '../lib/method-rate';
import { PLAN_LOG, readCmdline } from '../lib/run-logs';
import { claimPidfile, DEFAULT_INVOKER, pidPath, releasePidfile, stopWatchdog } from './lib/watchdog-pid';
import { claimSeen } from './lib/watchdog-seen';
import { SLEEP_GAP_MS, startAwakeClock } from '../lib/awake-clock';
import { errMessage, fail, parseCli } from '../lib/util';

const usage =
    'usage: bun conductor/tools/watchdog.ts <bot>... [--watch [--interval <s>] [--exit-on-finding [--digest-every <game-minutes>]]] [--ignore <signal>]... [--since-last] [--json] [--as <name>] [--root <checkout>]\n       bun conductor/tools/watchdog.ts --stop <bot>... [--as <name>] [--root <checkout>]';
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
        stop: { type: 'boolean' },
        as: { type: 'string' },
    },
    usage,
);
if (bots.length === 0) fail(usage, 2);
const root = values.root ?? REPO_ROOT;
const invoker = values.as ?? DEFAULT_INVOKER;
if (values.stop) {
    for (const bot of bots) {
        const r = stopWatchdog(pidPath(root, bot, invoker), bot);
        console.log(
            'stopped' in r
                ? `watchdog ${bot} (${invoker}): stopped pid ${r.stopped}`
                : 'stale' in r
                  ? `watchdog ${bot} (${invoker}): pidfile named ${r.stale ?? 'no pid'}, not a running watchdog; removed it`
                  : `watchdog ${bot} (${invoker}): no pidfile, nothing to stop`,
        );
    }
    process.exit(0);
}
const intervalS = values.interval === undefined ? DEFAULT_INTERVAL_S : Number(values.interval);
if (!(intervalS > 0)) fail(`bad --interval "${values.interval}"\n${usage}`, 2);
if (values.json && (values['exit-on-finding'] || values['since-last']))
    fail(`--json prints every finding and cannot be combined with --exit-on-finding or --since-last\n${usage}`, 2);

const digestEveryMin = values['digest-every'] === undefined ? null : Number(values['digest-every']);
if (digestEveryMin !== null && !(digestEveryMin > 0))
    fail(`bad --digest-every "${values['digest-every']}"\n${usage}`, 2);
if (digestEveryMin !== null && !values['exit-on-finding']) fail(`--digest-every needs --exit-on-finding\n${usage}`, 2);

const read = readEvents;

/** Whether the process `pid` is a run-task.ts run of `bot`. */
function processAlive(pid: unknown, bot: string): boolean {
    if (typeof pid !== 'number') return false;
    const cmdline = readCmdline(pid);
    return cmdline !== null && isRunTaskOf(cmdline, bot);
}

/** Finished phase runs of every plan log of every bot, for the overrun baseline; each file read once. */
const historyCache = new Map<string, HistoryEntry[]>();
const loadHistory = (): HistoryEntry[] => loadRunHistory(join(root, 'conductor/runs'), historyCache);

/** Bots seen with a live (or crashed) plan run, so the end of one can be told from none ever starting. */
const seenLive = new Set<string>();
const startedAt = Date.now();

interface Run {
    file: string;
    events: LogEvent[];
    status: RunStatus;
    pid: unknown;
    /** The route leg the log is a plan run of (its `source` event's `route`, lib/plan-leg.ts); none for `--plan`. */
    leg?: string;
    /** A finished route leg whose run-task.ts still runs: the route is between legs, its next leg's log to come. */
    between: boolean;
}

/** The bot's newest plan log with its status: older logs are history, not the bot's current run. */
function newestRun(bot: string): Run | null {
    const dir = join(root, 'conductor/runs', bot);
    if (!existsSync(dir)) return null;
    const newest = readdirSync(dir)
        .filter(f => PLAN_LOG.test(f))
        .sort()
        .at(-1);
    if (!newest) return null;
    const file = join(dir, newest);
    const events = read(file);
    const source = events.find(e => e.type === 'source');
    const pid = source?.pid;
    const leg = (source?.route as { leg?: unknown } | undefined)?.leg;
    const mtimeMs = statSync(file).mtimeMs;
    const alive = processAlive(pid, bot);
    // a crash counts only when this watcher saw it: the bot was live to it, or the log was written since it started
    const witnessed = seenLive.has(bot) || mtimeMs >= startedAt;
    const status = runStatus(events, pid, alive, Date.now() - mtimeMs, witnessed);
    return {
        file,
        events,
        status,
        pid,
        ...(typeof leg === 'string' && { leg }),
        between: status === 'finished' && typeof leg === 'string' && alive,
    };
}

/**
 * Wall time a route may sit between legs (the leg's epilogue and floor check, the next leg's selection and prep checks)
 * before the gap is reported: generous, as the gap holds no game work to judge and a long epilogue walk is legitimate,
 * but bounded, so a route hung after a leg's result is reported rather than watched forever.
 */
const BETWEEN_LEGS_MS = 600_000;

/** A route that sat between legs past BETWEEN_LEGS_MS: an `idle` finding, as the line format has no other for it. */
function betweenFinding(run: Run, quietMs: number): Finding {
    const plan = String(run.events.find(e => e.type === 'start')?.plan ?? '?');
    return {
        signal: 'idle',
        plan,
        key: `between:${basename(run.file)}`,
        evidence: `route between legs for ${Math.round(quietMs / 1000)}s after leg ${run.leg}'s result (process ${String(run.pid)} still runs)`,
        detail: { leg: run.leg, quietMs, pid: run.pid },
    };
}

interface Checked {
    findings: Finding[];
    /** The route leg the run is (Run.leg). */
    leg?: string;
    /** The route is between legs (Run.between): live, with no leg log to check, only the gap's length. */
    between?: true;
    events: LogEvent[];
    planFile: string;
    phaseFile?: string;
    /** The run's process died without a result. */
    crashed: boolean;
}

/** The detour signal's route estimator (lib/detour.ts), over the pack of the plan's latest selection. */
let pack: Record<string, number> = {};
const estimate = legEstimator(() => accountOfPack(pack));
const estimateFor = (events: LogEvent[]): LegEstimator => {
    pack = (events.findLast(e => e.type === 'select' && e.inventory)?.inventory as Record<string, number>) ?? {};
    return estimate;
};

/** What each plan log is held to, read once it can be (lib/leg-pace-logs.ts). */
const paces = new Map<string, PaceInput>();
function paceFor(file: string, events: LogEvent[]): PaceInput {
    const known = paces.get(file);
    if (known && !known.guessed) return known;
    const pace = loadPace(file, events);
    paces.set(file, pace);
    return pace;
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
    if (planRun.between) {
        const quietMs = Date.now() - (planRun.events.at(-1)?.t ?? 0);
        const findings = quietMs > BETWEEN_LEGS_MS ? [betweenFinding(planRun, quietMs)] : [];
        return { findings, events: planRun.events, planFile: planRun.file, crashed: false, between: true };
    }
    if (planRun.status !== 'live') return null;
    const last = lastPhaseEvent(planRun.events);
    const phaseFile = last?.type === 'phase-start' ? String(last.logFile) : undefined;
    const dangerFile = dangerLogFile(planRun.events);
    const findings = check({
        events: planRun.events,
        estimate: estimateFor(planRun.events),
        ...rateOf(planRun.events),
        pace: paceFor(planRun.file, planRun.events),
        ...(phaseFile && { phaseEvents: read(phaseFile), loot: loadLootSamples(phaseFile) }),
        ...(dangerFile && { danger: loadDangerSamples(dangerFile) }),
        bankFood: bankedMeals(join(dirname(planRun.file), 'bank.json')),
        planFile: planRun.file,
        history: history(),
        now: Date.now(),
    });
    return {
        findings,
        events: planRun.events,
        planFile: planRun.file,
        crashed: false,
        ...(planRun.leg !== undefined && { leg: planRun.leg }),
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
const lastDigestAt = startedAt;

/** The findings not reported yet, printed; under --exit-on-finding they end the process. */
function report(all: { bot: string; f: Finding; c: Pick<Checked, 'events' | 'planFile' | 'phaseFile'> }[]): void {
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
}

/** The `danger` signal alone, between the checks: a fight with nothing to eat is over long before the next one. */
function dangerPass(): void {
    // under --json stdout holds one object per check, and each check's findings include `danger`
    if (values.json || ignored.has('danger')) return;
    for (const bot of bots) {
        try {
            const run = newestRun(bot);
            if (run?.status !== 'live') continue;
            const file = dangerLogFile(run.events);
            const f = file && dangerFinding(run.events, loadDangerSamples(file), Date.now());
            if (f) report([{ bot, f, c: { events: run.events, planFile: run.file, phaseFile: file } }]);
        } catch (e) {
            console.error(`watchdog ${bot}: ${errMessage(e)}`);
        }
    }
}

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
                // between legs there is nothing to digest yet; the next leg's log is the newest once it opens
                if (!c.between) liveRuns.push({ bot, c });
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
    report(all);
    if (digestEveryMin !== null && liveRuns.length > 0) {
        const now = Date.now();
        // game minutes to wall time by each log's own tick length; every live run must have had its share
        const wall = (c: Checked) => wallMs(digestEveryMin * 60_000, logTickMs(c.events) ?? BASE_TICK_MS);
        if (liveRuns.every(r => now - lastDigestAt >= wall(r.c))) {
            for (const { bot, c } of liveRuns) {
                console.log(digestHead(bot, c.leg));
                for (const line of digest(c.events, now, now - lastDigestAt, logTickMs(c.events))) console.log(line);
            }
            process.exit(3);
        }
    }
    if (exitOnFinding && mayExitClean({ bots, live, seenLive, startedAt, now: Date.now() })) {
        console.log(`watchdog: no live plan run left on ${bots.join(', ')}`);
        process.exit(0);
    }
}

// This process sleeps with the host too. The first round of each timer after a wake is skipped: the run's own
// `sleep` event (lib/awake-clock.ts), which keeps the sleep out of the checks, may not be in its log yet.
const every = (periodMs: number, round: () => void) => {
    const clock = startAwakeClock({
        timer: false,
        beatMs: periodMs,
        gapMs: Math.max(2 * periodMs, SLEEP_GAP_MS),
    });
    setInterval(() => {
        const before = clock.sleeps().length;
        clock.beat();
        if (clock.sleeps().length === before) round();
    }, periodMs);
};

if (values.watch) {
    // one pidfile per bot: the first bot's names the process, the rest are written alike
    const files = bots.map(bot => ({ bot, file: pidPath(root, bot, invoker) }));
    for (const { bot, file } of files) {
        if (!existsSync(join(root, 'conductor/runs', bot))) continue;
        const held = claimPidfile(file, bot, process.pid);
        if (held !== null) fail(`watchdog ${bot} (${invoker}) already runs as pid ${held}; --stop ${bot} first`, 2);
    }
    const release = () => {
        for (const { file } of files) releasePidfile(file, process.pid);
    };
    process.on('exit', release);
    for (const sig of ['SIGTERM', 'SIGINT'] as const)
        process.on(sig, () => process.exit(sig === 'SIGTERM' ? 143 : 130));
}
once();
if (values.watch) {
    // Test use: a test names its own pid, so a watcher it spawned ends with it even when the test process is killed
    // and can stop nothing. No other watcher has an owner: it outlives the shell that started it.
    const owner = Number(process.env.WATCHDOG_EXIT_WITH);
    if (owner)
        setInterval(() => {
            try {
                process.kill(owner, 0);
            } catch {
                process.exit(0);
            }
        }, 500);
    every(intervalS * 1000, once);
    every(DANGER_INTERVAL_MS, dangerPass);
}
