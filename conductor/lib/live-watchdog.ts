// The run watchdog inside `run-task.ts --plan`: the same checks as `tools/watchdog.ts --watch` (lib/run-watchdog.ts),
// run on the plan's own log while it is written. A finding prints its WATCHDOG line once, goes to the plan log as a
// `watchdog` event and into the RESULT's `watchdog` array. The check-in digest for a runner Claude (`DIGEST <bot>` and
// its lines, as `tools/watchdog.ts --digest-every` prints it) prints here too, every `digestEveryMin` game minutes, so
// a runner reads it from its own run's output. The external tool stays for what needs another process: a crash of this
// process itself.
import { DANGER_INTERVAL_MS } from './danger-watch';
import type { LegEstimator } from './detour';
import { digest } from './run-efficiency';
import { readEvents } from './run-logs';
import type { MethodRate } from './run-rate';
import { check, type Finding } from './run-watchdog';
import { BASE_TICK_MS, logTickMs, wallMs } from './tick-rate';
import { errMessage } from './util';
import { dangerNow, watchLogs } from './watch-logs';

/** How often the live watchdog checks the plan's log (wall clock, as the external tool's --interval). */
const LIVE_WATCHDOG_INTERVAL_MS = 60_000;
/** Game minutes between digests unless `--digest-every` says otherwise. */
export const DEFAULT_DIGEST_EVERY_MIN = 10;

/** A digest block's first line: `DIGEST <bot>`, with ` leg <name>` for a route leg's plan. */
export const digestHead = (bot: string, leg?: string): string =>
    leg === undefined ? `DIGEST ${bot}` : `DIGEST ${bot} leg ${leg}`;

interface LiveWatchdogOptions {
    bot: string;
    /** The plan's log file, written as the run goes. */
    planFile: string;
    /** `conductor/runs`: the other runs' logs, for the overrun baseline. */
    runsRoot: string;
    /** Prints a finding's WATCHDOG line. */
    print(line: string): void;
    /** Writes a finding to the plan's log. */
    log(event: Record<string, unknown>): void;
    /** Game minutes (400 ms ticks, scaled by the log's tick length) between digests; 0 or none: no digest. */
    digestEveryMin?: number;
    /** The route leg this plan runs as (its RouteLegRow name), named on each DIGEST line; none for `--plan`. */
    leg?: string;
    /** The shortest-route estimator of the `detour` signal (lib/detour.ts); without one only its length rule applies. */
    estimate?: LegEstimator;
    /** The measured rate of the plan's method, for the `lowrate` and `crowded` signals (lib/run-rate.ts). */
    methodRate?: MethodRate;
    intervalMs?: number;
    /** How often the `danger` signal is checked alone; default DANGER_INTERVAL_MS. */
    dangerIntervalMs?: number;
    now?: () => number;
    /**
     * Runs before each check: run-task's awake-clock heartbeat (lib/awake-clock.ts), so a host sleep is in the log as
     * a `sleep` event before the first check after the wake reads it, whichever timer fires first.
     */
    beforeCheck?: () => void;
}

export interface LiveWatchdog {
    /** Checks now; returns the findings new since the last check. */
    tick(): string[];
    /** Checks the `danger` signal alone; returns it if new. */
    danger(): string[];
    /** The digest if one is due now (and prints it); `[]` when not due or the run has a result. */
    digest(): string[];
    /** One last check, stops the timer, and returns every WATCHDOG line of the run. */
    finish(): string[];
    lines(): readonly string[];
}

/** Starts the watchdog on a plan's log. A failed check is reported once as a stderr line and never ends the run. */
export function startLiveWatchdog(o: LiveWatchdogOptions): LiveWatchdog {
    const now = o.now ?? Date.now;
    const seen = new Set<string>();
    const lines: string[] = [];
    const look = watchLogs(o.runsRoot);
    let broken = false;
    const startedAt = now();
    let lastDigestAt = startedAt;
    let unread = false;

    const report = (findings: Finding[]): string[] => {
        const fresh: string[] = [];
        for (const f of findings) {
            if (seen.has(f.key)) continue;
            const line = `WATCHDOG ${o.bot} ${f.signal} ${f.plan} ${f.evidence}`;
            o.print(line);
            // said only once it is out: one that fails is found again
            seen.add(f.key);
            lines.push(line);
            fresh.push(line);
            o.log({ type: 'watchdog', signal: f.signal, key: f.key, line });
        }
        return fresh;
    };
    const failed = (e: unknown): string[] => {
        if (!broken) console.error(`run-task: watchdog check failed: ${errMessage(e)}`);
        broken = true;
        return [];
    };

    const tick = (): string[] => {
        try {
            o.beforeCheck?.();
            const events = readEvents(o.planFile);
            const logs = look()(o.planFile, events);
            if (logs.pace?.guessed && !unread && events.some(e => e.type === 'phase-end')) {
                unread = true;
                console.error("run-task: the account's XP is not recorded, its pace is counted from what it gains");
            }
            return report(
                check({
                    ...logs,
                    ...(o.estimate && { estimate: o.estimate }),
                    ...(o.methodRate && { methodRate: o.methodRate }),
                    now: now(),
                }),
            );
        } catch (e) {
            return failed(e);
        }
    };

    const danger = (): string[] => {
        try {
            const finding = dangerNow(readEvents(o.planFile), now);
            return finding ? report([finding]) : [];
        } catch (e) {
            return failed(e);
        }
    };

    const emitDigest = (): string[] => {
        const out: string[] = [];
        const every = o.digestEveryMin ?? 0;
        if (!(every > 0)) return out;
        try {
            const events = readEvents(o.planFile);
            const at = now();
            if (events.some(e => e.type === 'result')) return out;
            const tickMs = logTickMs(events);
            if (at - lastDigestAt < wallMs(every * 60_000, tickMs ?? BASE_TICK_MS)) return out;
            out.push(digestHead(o.bot, o.leg), ...digest(events, at, at - lastDigestAt, tickMs));
            lastDigestAt = at;
            for (const line of out) o.print(line);
            o.log({ type: 'digest', lines: out });
        } catch (e) {
            if (!broken) console.error(`run-task: watchdog digest failed: ${errMessage(e)}`);
            broken = true;
        }
        return out;
    };

    const timer = setInterval(() => {
        tick();
        emitDigest();
    }, o.intervalMs ?? LIVE_WATCHDOG_INTERVAL_MS);
    timer.unref();
    const dangerTimer = setInterval(danger, o.dangerIntervalMs ?? DANGER_INTERVAL_MS);
    dangerTimer.unref();
    return {
        tick,
        danger,
        digest: emitDigest,
        lines: () => lines,
        finish: () => {
            clearInterval(timer);
            clearInterval(dangerTimer);
            tick();
            return [...lines];
        },
    };
}
