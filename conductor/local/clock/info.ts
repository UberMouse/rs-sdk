// What a process says about its clock, and the real time behind it. No imports: a browser bundle reads this file too (lib/tick-rate.ts).

/** Set on globalThis by a process on a virtual clock. */
const CLOCK_KEY = Symbol.for('conductor.clock');

export interface ClockInfo {
    /** Most virtual ms per real ms; null for no limit. */
    speed: number | null;
    /**
     * How many times this process alone took over 200 ms of real time over one step of the clock, and the
     * longest. A real server does not wait like that: it would have cost a tick or more.
     */
    slow: { steps: number; longestMs: number };
}

/** The virtual clock this process runs on, for a run's RESULT; undefined in real time. */
export function processClock(): ClockInfo | undefined {
    return (globalThis as unknown as Record<symbol, ClockInfo | undefined>)[CLOCK_KEY];
}

export function setProcessClock(info: ClockInfo): void {
    (globalThis as unknown as Record<symbol, ClockInfo>)[CLOCK_KEY] = info;
}

const WALL_KEY = Symbol.for('conductor.wallNow');
type Wall = Record<symbol, (() => number) | undefined>;

/** Real ms since the epoch, also in a process on a virtual clock: what run ids and save names are stamped with. */
export const wallNow = (): number => (globalThis as unknown as Wall)[WALL_KEY]?.() ?? Date.now();

export function setWallClock(now: (() => number) | undefined): void {
    (globalThis as unknown as Wall)[WALL_KEY] = now;
}
