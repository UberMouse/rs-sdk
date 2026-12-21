// The engine's tick length, which the local stack may run faster than upstream's 400 ms
// (conductor/local/up.sh, NODE_TICKRATE). Every rate and threshold the tools report is in
// 400 ms game time, so runs at different tick lengths compare; a log with no `tickMs` is a
// 400 ms run.

/** The upstream tick length: the unit of "game time" in every figure the tools print. */
export const BASE_TICK_MS = 400;

/** How long `measureTickMs` watches the tick counter: ~12 ticks at 200 ms, ~6 at 400 ms. */
export const MEASURE_MS = 2500;
/**
 * How often `measureTickMs` reads the counter before it has an estimate, and at most after: a quarter of the tick
 * it sees, so the moments the counter changes are caught to within a fraction of a tick even on a fast engine.
 */
export const MEASURE_POLL_MS = 50;
/** The shortest poll: a quarter of a 50 ms tick would be 12 ms, a `/status` request every few ms. */
export const MEASURE_MIN_POLL_MS = 25;
/** One `/status` request's limit: a hung gateway ends the measurement (null) instead of the run waiting on it. */
export const STATUS_TIMEOUT_MS = 2000;
/** Measured tick lengths are rounded to this. */
const MEASURE_STEP_MS = 10;

/** A log's tick length: its `tickMs`, else 400 (a log written before the field existed). */
export function tickMsOf(v: object | null | undefined): number {
    const n = (v as { tickMs?: unknown } | null | undefined)?.tickMs;
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : BASE_TICK_MS;
}

/**
 * The tick length a log records: the `tickMs` of its `start` event, or of the `tick-rate` event a run logs when it
 * measured it after starting; 400 for a log with neither (written before the field existed).
 */
export function logTickMs(events: readonly { type: string; tickMs?: unknown }[]): number {
    const e = events.find(x => (x.type === 'start' || x.type === 'tick-rate') && x.tickMs !== undefined);
    return tickMsOf(e);
}

/** Wall-clock milliseconds of a run at `tickMs`, as 400 ms game milliseconds. */
export const gameMs = (wallMs: number, tickMs: number = BASE_TICK_MS): number => (wallMs * BASE_TICK_MS) / tickMs;

/** Game hours (400 ms ticks) a run lasted: its wall duration at its `tickMs`. */
export function gameHours(run: { durationMs: number; tickMs?: number }): number {
    return gameMs(run.durationMs, tickMsOf(run)) / 3_600_000;
}

/** Wall-clock milliseconds `gameMsSpan` of 400 ms game time takes at `tickMs` (a watchdog threshold on a log). */
export const wallMs = (gameMsSpan: number, tickMs: number = BASE_TICK_MS): number =>
    (gameMsSpan * tickMs) / BASE_TICK_MS;

/**
 * What a run records of the engine's tick length: `tickMs`, and `tickMsAssumed` when the gateway could not say and
 * 400 stands in, so stats can flag the run instead of trusting it.
 */
export interface TickRate {
    tickMs: number;
    tickMsAssumed?: true;
}

/** The record's fields as they sit in an event or a result (nothing when it is unknown). */
export const tickRateFields = (r: TickRate | undefined): TickRate | Record<string, never> =>
    r ? { tickMs: r.tickMs, ...(r.tickMsAssumed && { tickMsAssumed: true as const }) } : {};

/**
 * A run's tick rate, which is measured while the run already goes: `get()` is undefined until it is known, `done`
 * resolves (never rejects) with it, so a run reads it where it can wait, at its end.
 */
export interface TickRateSource {
    get(): TickRate | undefined;
    done: Promise<TickRate>;
}

/** A source already known (a test, a caller that measured). */
export function knownTickRate(rate: TickRate | number): TickRateSource {
    const r = typeof rate === 'number' ? { tickMs: rate } : rate;
    return { get: () => r, done: Promise.resolve(r) };
}

/**
 * Starts measuring and returns at once. A failed measurement is `warn`ed and recorded as 400 with
 * `tickMsAssumed`: a measurement never fails a run.
 */
export function startTickRate(
    webOrigin: string,
    bot: string,
    warn: (msg: string) => void,
    opts: MeasureOptions = {},
): TickRateSource {
    let rate: TickRate | undefined;
    const done = measureTickMs(webOrigin, bot, opts).then(ms => {
        if (ms === null) {
            warn(`could not measure the engine's tick length from the gateway; assuming ${BASE_TICK_MS} ms`);
            rate = { tickMs: BASE_TICK_MS, tickMsAssumed: true };
        } else rate = { tickMs: ms };
        return rate;
    });
    return { get: () => rate, done };
}

/** The tick length from two samples of one bot's tick counter, rounded to 10 ms; null when it did not advance. */
export function tickMsFromSamples(a: { tick: number; at: number }, b: { tick: number; at: number }): number | null {
    const ticks = b.tick - a.tick;
    if (ticks <= 0 || b.at <= a.at) return null;
    return Math.round((b.at - a.at) / ticks / MEASURE_STEP_MS) * MEASURE_STEP_MS;
}

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

export interface MeasureOptions {
    waitMs?: number;
    fetch?: Fetch;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
}

async function sampleTicks(webOrigin: string, fetcher: Fetch, now: () => number) {
    const res = await fetcher(`${webOrigin}/status`, { signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) });
    if (!res.ok) return null;
    const at = now();
    const bots = ((await res.json()) as { bots?: Record<string, { inGame?: boolean; tick?: number }> }).bots ?? {};
    const out = new Map<string, number>();
    for (const [name, b] of Object.entries(bots)) {
        if (b.inGame && typeof b.tick === 'number') out.set(name, b.tick);
    }
    return { at, ticks: out };
}

/**
 * The live engine's tick length in ms, measured from the gateway's `/status` tick counters: polled until
 * `MEASURE_MS` have passed, every `MEASURE_POLL_MS` and then every quarter of the tick seen so far (no less than
 * `MEASURE_MIN_POLL_MS`), the tick length being the time between the first and the last change of a counter over the
 * ticks between them (the counter delta over the window from sample to sample would be off by up to a tick in
 * the delta: 1 in 6 at 400 ms). Timing changes rather than samples also keeps a poll in step with the tick
 * (every read sees one change) exact. `bot`'s own
 * counter is preferred (the client the run drives); failing that, any other in-game bot's that moved. Every client
 * of the one engine counts the same ticks. Returns null when no bot is in game, no counter advanced twice or the
 * gateway is unreachable, so a caller can fall back rather than fail a run on a measurement. This is the one
 * source: the engine has no endpoint for it, and a file up.sh wrote would be stale when the engine is started by hand.
 */
export async function measureTickMs(webOrigin: string, bot: string, opts: MeasureOptions = {}): Promise<number | null> {
    const fetcher = opts.fetch ?? ((url, init) => fetch(url, init));
    const now = opts.now ?? (() => performance.now());
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
    const waitMs = opts.waitMs ?? MEASURE_MS;
    try {
        const begun = now();
        const start = await sampleTicks(webOrigin, fetcher, now);
        if (!start || start.ticks.size === 0) return null;
        // Per bot: where its counter was first seen to change, and where it last changed.
        const last = new Map<string, { tick: number; at: number }>();
        const first = new Map<string, { tick: number; at: number }>();
        for (const [name, tick] of start.ticks) last.set(name, { tick, at: start.at });
        let pollMs = MEASURE_POLL_MS;
        while (now() - begun < waitMs) {
            await sleep(pollMs);
            const sample = await sampleTicks(webOrigin, fetcher, now);
            if (!sample) return null;
            for (const [name, tick] of sample.ticks) {
                const prev = last.get(name);
                if (!prev || tick === prev.tick) continue;
                const from = first.get(name) ?? { tick, at: sample.at };
                first.set(name, from);
                last.set(name, { tick, at: sample.at });
                // The running estimate sets the next poll: a quarter of it, between the floor and the first poll.
                const est = tickMsFromSamples(from, { tick, at: sample.at });
                if (est !== null) pollMs = Math.min(MEASURE_POLL_MS, Math.max(MEASURE_MIN_POLL_MS, est / 4));
            }
        }
        const seen = [...first].sort(([a], [b]) => Number(b === bot) - Number(a === bot));
        for (const [name, from] of seen) {
            const to = last.get(name);
            const ms = to ? tickMsFromSamples(from, to) : null;
            if (ms !== null) return ms;
        }
        return null;
    } catch {
        return null;
    }
}
