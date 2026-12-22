// Puts a process on a virtual clock: replaces every way its code reads time or waits (the list with what uses each is in
// conductor/docs/fast-clock.md). Main thread only: the engine's worker threads (login, logger, map cache) do file work
// and keep real time. Not replaced, on purpose: `AbortSignal.timeout` (every use guards a request against a dead
// server, a real-time matter) and Bun's own socket idle timeouts (they ping).
import { createRequire } from 'node:module';
import { native } from './native';
import { type TimerQueue, type TimeSource, virtualTimers } from './timers';

function virtualDate(now: () => number): DateConstructor {
    const Real = native.Date;
    const VirtualDate = function (this: unknown, ...args: unknown[]) {
        if (!new.target) return new Real(now()).toString();
        return Reflect.construct(Real, args.length ? args : [now()], new.target);
    } as unknown as DateConstructor;
    Object.defineProperty(VirtualDate, 'name', { value: 'Date' });
    Object.defineProperty(VirtualDate, 'length', { value: 7 });
    (VirtualDate as { prototype: Date }).prototype = Real.prototype;
    VirtualDate.now = () => Math.floor(now());
    VirtualDate.parse = Real.parse;
    VirtualDate.UTC = Real.UTC;
    Real.prototype.constructor = VirtualDate;
    return VirtualDate;
}

export function installClock(source: TimeSource, queue: TimerQueue): void {
    const started = source.now();
    const sinceStart = () => source.now() - started;
    const nanos = () => BigInt(Math.round(source.now() * 1e6));
    const timers = virtualTimers(queue, source);
    const g = globalThis as unknown as Record<string, unknown>;
    const require = createRequire(import.meta.url);

    g.Date = virtualDate(() => source.now());
    for (const p of [performance, require('node:perf_hooks').performance]) {
        p.now = sinceStart;
        Object.defineProperty(p, 'timeOrigin', { value: started, configurable: true });
    }
    process.hrtime = Object.assign(
        (since?: [number, number]): [number, number] => {
            const t = nanos() - (since ? BigInt(since[0]) * 1_000_000_000n + BigInt(since[1]) : 0n);
            return [Number(t / 1_000_000_000n), Number(t % 1_000_000_000n)];
        },
        { bigint: nanos },
    );
    const bun = Bun as unknown as Record<string, unknown>;
    bun.nanoseconds = () => Math.round(sinceStart() * 1e6);
    bun.sleep = timers.sleep;

    const fns = {
        setTimeout: timers.setTimeout,
        setInterval: timers.setInterval,
        clearTimeout: timers.clear,
        clearInterval: timers.clear,
    };
    Object.assign(g, fns);
    Object.assign(require('node:timers'), fns);
    Object.assign(require('node:timers/promises'), {
        setTimeout: async (ms?: number, value?: unknown) => {
            await timers.sleep(ms);
            return value;
        },
    });
}
