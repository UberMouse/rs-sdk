// The wall clock with the host's sleeps left out. A suspended VM stops every timer, the game server and the client,
// but Date.now() jumps on by the time slept: a `minutes:` stop counts it, and the run watchdog sees hours of silence (a
// slayer plan ended `done: reached 170 min` after a 5-hour sleep with 96 game ticks played, 21 Dec 2026). A heartbeat
// every BEAT_MS takes a gap over SLEEP_GAP_MS as a sleep; `now()` subtracts the sleeps so far, and an open one too:
// asked right after a wake, before the heartbeat has run, it already leaves the sleep out. An event loop blocked for
// over SLEEP_GAP_MS reads as a sleep as well; no run blocks that long.

/** How often the heartbeat runs. */
export const BEAT_MS = 5_000;
/** A heartbeat gap over this is a sleep. */
export const SLEEP_GAP_MS = 60_000;

/** One sleep, in wall-clock ms: the last heartbeat before it, the first after it, and the time lost (`to - from - BEAT_MS`). */
export interface Sleep {
    from: number;
    to: number;
    ms: number;
}

export interface AwakeClock {
    /** Wall-clock ms minus every sleep so far: a clock that stood still while the host slept. */
    now(): number;
    /** Runs the heartbeat now (the timer does it every BEAT_MS). */
    beat(): void;
    sleeps(): readonly Sleep[];
    /** Called on each sleep, at the first heartbeat after it. */
    onSleep(listener: (s: Sleep) => void): void;
    stop(): void;
}

export interface AwakeClockOptions {
    wall?: () => number;
    beatMs?: number;
    gapMs?: number;
    /** Run the heartbeat on a timer (default true); a test calls `beat()` itself. */
    timer?: boolean;
}

export function startAwakeClock(o: AwakeClockOptions = {}): AwakeClock {
    const wall = o.wall ?? Date.now;
    const beatMs = o.beatMs ?? BEAT_MS;
    const gapMs = o.gapMs ?? SLEEP_GAP_MS;
    const sleeps: Sleep[] = [];
    const listeners: ((s: Sleep) => void)[] = [];
    let last = wall();
    let slept = 0;
    // A gap that passes SLEEP_GAP_MS with no wall jump (an event loop blocked that long) would step the open-sleep
    // term in mid-gap: the clock never goes back.
    let shown = -Infinity;
    const open = (t: number) => (t - last > gapMs ? t - last - beatMs : 0);
    const beat = () => {
        const t = wall();
        const lost = open(t);
        if (lost > 0) {
            const s = { from: last, to: t, ms: lost };
            sleeps.push(s);
            slept += lost;
            for (const l of listeners) l(s);
        }
        last = t;
    };
    const timer = o.timer === false ? null : setInterval(beat, beatMs);
    timer?.unref();
    return {
        now: () => {
            const t = wall();
            shown = Math.max(shown, t - slept - open(t));
            return shown;
        },
        beat,
        sleeps: () => sleeps,
        onSleep: l => void listeners.push(l),
        stop: () => {
            if (timer) clearInterval(timer);
        },
    };
}

let shared: AwakeClock | null = null;

/** The process's awake clock, started on first use: the one a live run's driver and plan read. */
export function processAwakeClock(): AwakeClock {
    shared ??= startAwakeClock();
    return shared;
}

/** The wall-clock time inside [from, to] that `sleeps` cover. */
export function sleptBetween(sleeps: readonly Sleep[], from: number, to: number): number {
    let ms = 0;
    for (const s of sleeps) {
        // the lost time is the end of the gap: the heartbeat was due BEAT_MS after `from`
        const lostFrom = s.to - s.ms;
        ms += Math.max(0, Math.min(to, s.to) - Math.max(from, lostFrom));
    }
    return ms;
}
