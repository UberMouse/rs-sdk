// The first import of run-task.ts, and it imports nothing: a signal that comes while the rest still loads (a second, several on
// a busy machine) is heard and kept, where it would have ended the process with no RESULT.
export type Signal = 'SIGINT' | 'SIGTERM' | 'SIGHUP';

/** What the shell calls the exit of a process a signal ended. */
export const SIGNAL_CODE: Record<Signal, number> = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

/** Real time on a fast stack too, whose clock is not in place yet. */
const now = performance.now.bind(performance);
/** Those heard before there was a listener, in order. */
const kept: { signal: Signal; at: number }[] = [];
let hear = (signal: Signal): void => void kept.push({ signal, at: now() });

// --list plays nothing: a signal just ends it.
if (!process.argv.includes('--list'))
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => hear(signal));

/** From here on `listener` hears the signals, those that came before first, each with how long ago it came in real ms. */
export function onSignals(listener: (signal: Signal, agoMs: number) => void): void {
    hear = signal => listener(signal, 0);
    for (const { signal, at } of kept.splice(0)) listener(signal, now() - at);
}
