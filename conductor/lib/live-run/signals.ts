// The first import of run-task.ts, and it imports nothing: a signal that comes while the rest still loads (a second, several on
// a busy machine) is heard and kept, where it would have ended the process with no RESULT.
export type Signal = 'SIGINT' | 'SIGTERM' | 'SIGHUP';

/** What the shell calls the exit of a process a signal ended. */
export const SIGNAL_CODE: Record<Signal, number> = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };

let kept: Signal | null = null;
let hear = (signal: Signal): void => {
    kept ??= signal;
};

// --list plays nothing: a signal just ends it.
if (!process.argv.includes('--list'))
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => hear(signal));

/** From here on `listener` hears the signals, one that came before included. */
export function onSignals(listener: (signal: Signal) => void): void {
    hear = listener;
    if (kept) listener(kept);
}
