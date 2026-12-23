// The engine's tick length, which the local stack may run faster than upstream's 400 ms
// (conductor/local/up.sh, NODE_TICKRATE). Every rate and threshold the tools report is in
// 400 ms game time, so runs at different tick lengths compare; a log with no `tickMs` is a
// 400 ms run, unless it says the length was not measured (`tickMsUnknown`, `tickMsAssumed`).
import { type ClockInfo, processClock } from '../local/clock/info';

/** The upstream tick length: the unit of "game time" in every figure the tools print. */
export const BASE_TICK_MS = 400;

/**
 * The longest sleep between two of `measureTickMs`'s reads of the counter, and the one used until it has an
 * estimate; after that it sleeps a quarter of the estimated tick.
 */
export const MEASURE_POLL_MS = 50;
/** The shortest poll: a quarter of a 50 ms tick would be 12 ms, a `/status` request every few ms. */
export const MEASURE_MIN_POLL_MS = 25;
/** The most polls of a measurement: counted, so a run that blocks the process between polls uses none up. */
export const MEASURE_MAX_POLLS = 400;
/**
 * The most time a measurement spends in `/status` requests, so a slow gateway cannot hold a run's result for long.
 * One request counts STATUS_TIMEOUT_MS at most, so one long block of the process cannot use it up.
 */
export const MEASURE_MAX_REQUEST_MS = 10_000;
/** The sleep after a failed poll, so that a brief gap does not end the measurement. */
export const MEASURE_FAILURE_SLEEP_MS = 500;
/** The most a measurement may be off by, as a share of the tick length, from how late it may have seen the counter change. */
export const MEASURE_MAX_ERROR = 0.025;
/** Polls failing in a row (no answer, or no bot in game) that end a measurement. */
export const MEASURE_MAX_FAILURES = 5;
/** One `/status` request's limit: a hung gateway fails the poll instead of the run waiting on it. */
export const STATUS_TIMEOUT_MS = 2000;
/** Measured tick lengths are rounded to this. */
const MEASURE_STEP_MS = 10;
/** The fewest ticks a finished run's own phase runs give a tick length from (ownTickMs). */
const OWN_MIN_TICKS = 50;

/** The tick length phase runs show themselves, their wall time over their game ticks; undefined for too few ticks. */
function ownTickMs(spans: readonly unknown[]): number | undefined {
    let ms = 0;
    let ticks = 0;
    for (const s of spans as { durationMs?: unknown; ticks?: unknown }[]) {
        if (typeof s?.durationMs !== 'number' || typeof s.ticks !== 'number' || s.ticks <= 0) continue;
        ms += s.durationMs;
        ticks += s.ticks;
    }
    return ticks >= OWN_MIN_TICKS && ms > 0 ? roundTickMs(ms / ticks) : undefined;
}

const roundTickMs = (ms: number) => Math.round(ms / MEASURE_STEP_MS) * MEASURE_STEP_MS;

/** A record that says its tick length was not measured. Logs from before 22 Dec 2026 say `tickMsAssumed`, with a `tickMs` of 400 that was a guess. */
const unmeasured = (v: object | null | undefined): boolean => {
    const r = v as { tickMsUnknown?: unknown; tickMsAssumed?: unknown } | null | undefined;
    return r?.tickMsUnknown === true || r?.tickMsAssumed === true;
};

/**
 * A result's or event's tick length: its `tickMs`; 400 for a record with none (written before the field existed); for
 * one that says it was not measured, what its phase runs show (a plan's result), else undefined. No rate can be
 * computed from an undefined one.
 */
export function tickMsOf(v: object | null | undefined): number | undefined {
    if (unmeasured(v)) {
        const { phases } = v as { phases?: unknown };
        return Array.isArray(phases) ? ownTickMs(phases) : undefined;
    }
    const n = (v as { tickMs?: unknown } | null | undefined)?.tickMs;
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : BASE_TICK_MS;
}

/**
 * The tick length a log records: the `tickMs` of its `start` event, or of the `tick-rate` event a run logs when it
 * measured it after starting; 400 for a log with neither (written before the field existed); for one that says it was
 * not measured, what its finished phase runs show, else undefined.
 */
export function logTickMs(events: readonly { type: string; tickMs?: unknown }[]): number | undefined {
    const e = events.find(
        x => (x.type === 'start' || x.type === 'tick-rate') && (x.tickMs !== undefined || unmeasured(x)),
    );
    return unmeasured(e) ? ownTickMs(events.filter(x => x.type === 'phase-end')) : tickMsOf(e);
}

/** Wall-clock milliseconds of a run at `tickMs`, as 400 ms game milliseconds. */
export const gameMs = (wallMs: number, tickMs: number): number => (wallMs * BASE_TICK_MS) / tickMs;

/** Game hours (400 ms ticks) a run lasted: its wall duration at its tick length; undefined when that is not known. */
export function gameHours(run: TickRate & { durationMs: number; tickMsAssumed?: true }): number | undefined {
    const tickMs = tickMsOf(run);
    return tickMs === undefined ? undefined : gameMs(run.durationMs, tickMs) / 3_600_000;
}

/** Wall-clock milliseconds `gameMsSpan` of 400 ms game time takes at `tickMs` (a watchdog threshold on a log). */
export const wallMs = (gameMsSpan: number, tickMs: number): number => (gameMsSpan * tickMs) / BASE_TICK_MS;

/**
 * What a run records of the engine's tick length: `tickMs`, or `tickMsUnknown` when it could not be measured, never a
 * guess. `clock` is set for a run on a rehearsal stack's virtual clock (`up.sh --fast`): its times are virtual, so
 * `tickMs` is the real server's 400 and every rate reads as one on it.
 */
export interface TickRate {
    tickMs?: number;
    tickMsUnknown?: true;
    /**
     * The client published each state at the end of its tick (BotWorldState.tickEnd). False or absent: on PLAYER_INFO, a tick
     * late for most of it. The same work takes fewer ticks with it, so compare ticks only between runs of one kind.
     */
    tickEnd?: boolean;
    /** The client sent opposite prayer clicks in one packet (LITE_PAIR_PRAYERS=1). Absent: not known (lib/client-settings.ts). */
    prayersPaired?: boolean;
    clock?: ClockInfo;
}

/** The record's fields as they sit in an event or a result (nothing when it is not known yet). */
export const tickRateFields = (r: TickRate | undefined): TickRate => ({
    ...(r?.tickMs !== undefined && { tickMs: r.tickMs }),
    ...(r?.tickMsUnknown && { tickMsUnknown: true as const }),
    ...(r?.tickEnd !== undefined && { tickEnd: r.tickEnd }),
    ...(r?.prayersPaired !== undefined && { prayersPaired: r.prayersPaired }),
    ...(r?.clock && { clock: r.clock }),
});

/** The record of a tick length that is either measured or not known. */
export const tickRateOf = (tickMs: number | undefined): TickRate =>
    tickMs === undefined ? { tickMsUnknown: true } : { tickMs };

/**
 * A run's tick rate, which is measured while the run already goes: `get()` is undefined until it is known, `done`
 * resolves (never rejects) with it, so a run reads it where it can wait, at its end.
 */
export interface TickRateSource {
    get(): TickRate | undefined;
    done: Promise<TickRate>;
    /** The fields of the rate known before the measurement. */
    known?: Pick<TickRate, 'tickEnd' | 'prayersPaired' | 'clock'>;
}

/**
 * The tick rate a run's result records. `urgent` (the bot is left in danger) does not wait for the measurement, which
 * takes seconds: a rate not yet known is recorded as unknown.
 */
export async function rateForResult(
    source: TickRateSource | undefined,
    urgent: boolean,
): Promise<TickRate | undefined> {
    if (!source) return undefined;
    return urgent ? (source.get() ?? { ...source.known, tickMsUnknown: true }) : source.done;
}

/** A source already known (a test, a caller that measured). */
export function knownTickRate(rate: TickRate | number): TickRateSource {
    const r = typeof rate === 'number' ? { tickMs: rate } : rate;
    return { get: () => r, done: Promise.resolve(r) };
}

/**
 * Starts measuring and returns at once. A failed measurement is `warn`ed and recorded as
 * `tickMsUnknown`: it never fails a run. `tickEnd` and `prayersPaired`: the client's, recorded with it.
 */
export function startTickRate(
    gatewayOrigin: string,
    bot: string,
    warn: (msg: string) => void,
    { tickEnd, prayersPaired, ...opts }: MeasureOptions & Pick<TickRate, 'tickEnd' | 'prayersPaired'> = {},
): TickRateSource {
    let rate: TickRate | undefined;
    const clock = processClock();
    const known = tickRateFields({ tickEnd, prayersPaired, clock });
    const done = measureTickMs(gatewayOrigin, bot, opts).then(ms => {
        if (ms === null) {
            warn("could not measure the engine's tick length from the gateway; recorded as unknown");
            rate = { tickMsUnknown: true, ...known };
        } else rate = { tickMs: ms, ...known };
        return rate;
    });
    return { get: () => rate, done, known };
}

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export interface MeasureOptions {
    fetch?: Fetch;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
}

/** The in-game bots' tick counters and when the gateway was asked for them and answered; null for no answer or none in game. */
async function sampleTicks(gatewayOrigin: string, fetcher: Fetch, now: () => number) {
    try {
        const asked = now();
        const res = await fetcher(`${gatewayOrigin}/status`, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
        if (!res.ok) return null;
        const answered = now();
        const bots = ((await res.json()) as { bots?: Record<string, { inGame?: boolean; tick?: number }> }).bots ?? {};
        const ticks = new Map<string, number>();
        for (const [name, b] of Object.entries(bots)) {
            if (b.inGame && typeof b.tick === 'number') ticks.set(name, b.tick);
        }
        return ticks.size ? { asked, answered, ticks } : null;
    } catch {
        return null;
    }
}

/** A counter seen to have reached `tick` at some moment from `from` to `to`. */
interface Change {
    tick: number;
    from: number;
    to: number;
}

/** The tick length the changes up to the newest show, and how far off it may be as a share of it: the best pair with the newest. */
function estimate(changes: readonly Change[]): { ms: number; error: number } | null {
    const b = changes.at(-1);
    let best: { ms: number; error: number } | null = null;
    for (const a of changes.slice(0, -1)) {
        const span = (b!.from + b!.to - a.from - a.to) / 2;
        if (span <= 0) continue;
        const error = (a.to - a.from + b!.to - b!.from) / 2 / span;
        if (!best || error < best.error) best = { ms: span / (b!.tick - a.tick), error };
    }
    return best;
}

/**
 * The live engine's tick length in ms, measured from the gateway's `/status` tick counters: the time between two
 * changes of a counter over the ticks between them. A change happened some time between the poll before it and the
 * answer that shows it; the measurement goes on until that leaves it at most MEASURE_MAX_ERROR off (2 to 3 s at
 * 400 ms). So a change first seen after the run blocked the process (a plan loading, a route planned: seconds) counts
 * for little. Polls run every `MEASURE_POLL_MS`, then every quarter of the tick seen so far (at least
 * `MEASURE_MIN_POLL_MS`), and `MEASURE_FAILURE_SLEEP_MS` after a failed one. `bot`'s own counter
 * is used (the client the run drives); one that gave nothing leaves it to any other in-game bot's, as every client of
 * the one engine counts the same ticks. Returns null when no counter gave a measurement within MEASURE_MAX_POLLS or
 * MEASURE_MAX_REQUEST_MS, or before MEASURE_MAX_FAILURES polls failed in a row. This is the one source: the engine has no endpoint for it, and a file
 * up.sh wrote would be stale when the engine is started by hand.
 */
export async function measureTickMs(
    gatewayOrigin: string,
    bot: string,
    opts: MeasureOptions = {},
): Promise<number | null> {
    const fetcher = opts.fetch ?? ((url, init) => fetch(url, init));
    const now = opts.now ?? (() => performance.now());
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
    const seen = new Map<string, { tick: number; asked: number; changes: Change[] }>();
    let other: number | null = null;
    let pollMs = MEASURE_POLL_MS;
    let failures = 0;
    let requestMs = 0;
    for (
        let poll = 0;
        poll < MEASURE_MAX_POLLS && requestMs < MEASURE_MAX_REQUEST_MS && failures < MEASURE_MAX_FAILURES;
        poll++
    ) {
        if (poll > 0) await sleep(failures ? MEASURE_FAILURE_SLEEP_MS : pollMs);
        const asked = now();
        const sample = await sampleTicks(gatewayOrigin, fetcher, now);
        requestMs += Math.min(now() - asked, STATUS_TIMEOUT_MS);
        if (!sample) {
            failures++;
            continue;
        }
        failures = 0;
        for (const [name, tick] of sample.ticks) {
            const prev = seen.get(name);
            // First seen, or its client restarted and counts from 0 again.
            if (!prev || tick < prev.tick) {
                seen.set(name, { tick, asked: sample.asked, changes: [] });
                continue;
            }
            if (tick > prev.tick) {
                prev.changes.push({ tick, from: prev.asked, to: sample.answered });
                const e = estimate(prev.changes);
                if (e) pollMs = Math.min(MEASURE_POLL_MS, Math.max(MEASURE_MIN_POLL_MS, e.ms / 4));
                if (e && e.error <= MEASURE_MAX_ERROR) {
                    if (name === bot) return roundTickMs(e.ms);
                    other ??= roundTickMs(e.ms);
                }
            }
            prev.tick = tick;
            prev.asked = sample.asked;
        }
        // Not in game: its counter will not come.
        if (other !== null && !sample.ticks.has(bot)) return other;
    }
    return other;
}
