// The engine's tick length, which the local stack may run faster than upstream's 400 ms
// (conductor/local/up.sh, NODE_TICKRATE). Every rate and threshold the tools report is in
// 400 ms game time, so runs at different tick lengths compare; a log with no `tickMs` is a
// 400 ms run (all logs before 2026-12-20 ~05:15Z).

/** The upstream tick length: the unit of "game time" in every figure the tools print. */
export const BASE_TICK_MS = 400;

/** How long `measureTickMs` watches the tick counter: ~12 ticks at 200 ms, ~6 at 400 ms. */
export const MEASURE_MS = 2500;

const MEASURE_STEP_MS = 10;

/** A log's tick length: its `tickMs`, else 400 (a log written before the field existed). */
export function tickMsOf(v: { tickMs?: unknown } | null | undefined): number {
    const n = v?.tickMs;
    return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : BASE_TICK_MS;
}

/** Wall-clock milliseconds of a run at `tickMs`, as 400 ms game milliseconds. */
export const gameMs = (wallMs: number, tickMs: number = BASE_TICK_MS): number => (wallMs * BASE_TICK_MS) / tickMs;

/** Game hours (400 ms ticks) a run lasted: its tick count when known, else its wall duration at `tickMs`. */
export function gameHours(run: { durationMs: number; tickMs?: number; ticks?: number }): number {
    const ms = run.ticks !== undefined ? run.ticks * BASE_TICK_MS : gameMs(run.durationMs, tickMsOf(run));
    return ms / 3_600_000;
}

/** Wall-clock milliseconds `gameMsSpan` of 400 ms game time takes at `tickMs` (a watchdog threshold on a log). */
export const wallMs = (gameMsSpan: number, tickMs: number = BASE_TICK_MS): number =>
    (gameMsSpan * tickMs) / BASE_TICK_MS;

/** The tick length from two samples of one bot's tick counter, rounded to 10 ms; null when it did not advance. */
export function tickMsFromSamples(a: { tick: number; at: number }, b: { tick: number; at: number }): number | null {
    const ticks = b.tick - a.tick;
    if (ticks <= 0 || b.at <= a.at) return null;
    return Math.round((b.at - a.at) / ticks / MEASURE_STEP_MS) * MEASURE_STEP_MS;
}

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

async function sampleTicks(webOrigin: string, fetcher: Fetch, now: () => number) {
    const res = await fetcher(`${webOrigin}/status`, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) return null;
    const at = now();
    const bots = ((await res.json()) as { bots?: Record<string, { inGame?: boolean; tick?: number }> }).bots ?? {};
    const out = new Map<string, number>();
    for (const [name, b] of Object.entries(bots)) {
        if (b.inGame && typeof b.tick === 'number') out.set(name, b.tick);
    }
    return { at, ticks: out };
}

/** How often `measureTickMs` reads the counter: fine against a tick, so the moments it changes are caught. */
export const MEASURE_POLL_MS = 50;

/**
 * The live engine's tick length in ms, measured from the gateway's `/status` tick counters: polled every
 * `MEASURE_POLL_MS` for `MEASURE_MS`, the tick length being the time between the first and the last change of
 * one in-game bot's counter over the ticks between them (a two-sample reading is off by a whole tick of 12).
 * Returns null when no bot is in game, the counter never advanced twice or the gateway is unreachable, so a
 * caller can fall back (`?? BASE_TICK_MS`) rather than fail a run on a measurement. This is the one source: the
 * engine has no endpoint for it, and a file up.sh wrote would be stale when the engine is started by hand.
 */
export async function measureTickMs(
    webOrigin: string,
    opts: { waitMs?: number; fetch?: Fetch; now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<number | null> {
    const fetcher = opts.fetch ?? (fetch as unknown as Fetch);
    const now = opts.now ?? (() => performance.now());
    const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
    const waitMs = opts.waitMs ?? MEASURE_MS;
    try {
        const start = await sampleTicks(webOrigin, fetcher, now);
        if (!start || start.ticks.size === 0) return null;
        // Per bot: where its counter was first seen to change, and where it last changed.
        const last = new Map<string, { tick: number; at: number }>();
        const first = new Map<string, { tick: number; at: number }>();
        for (const [name, tick] of start.ticks) last.set(name, { tick, at: start.at });
        for (let waited = 0; waited < waitMs; waited += MEASURE_POLL_MS) {
            await sleep(MEASURE_POLL_MS);
            const sample = await sampleTicks(webOrigin, fetcher, now);
            if (!sample) return null;
            for (const [name, tick] of sample.ticks) {
                const prev = last.get(name);
                if (!prev || tick === prev.tick) continue;
                if (!first.has(name)) first.set(name, { tick, at: sample.at });
                last.set(name, { tick, at: sample.at });
            }
        }
        for (const [name, from] of first) {
            const ms = tickMsFromSamples(from, last.get(name)!);
            if (ms !== null) return ms;
        }
        return null;
    } catch {
        return null;
    }
}
