// The engine lets the event loop turn after every step with a timer of 0 ms (lib/engine.ts), so that a loop of steps starves neither
// the watchdog nor the websocket. On a scripted world nothing comes from outside, and the timer's 1 to 2 ms a step were most of what
// a long simulation took.
let real = globalThis.setTimeout;
let running = 0;

const answered = ((f: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) =>
    ms === 0 ? setImmediate(f, ...args) : real(f, ms, ...args)) as unknown as typeof setTimeout;

/**
 * `simulation`, run with every timer of exactly 0 ms answered by the event loop's next turn (`setImmediate`, a macrotask as the timer
 * is); any longer one stays a real timer. Simulations may overlap: the last to end puts the timer back.
 */
export const withoutWaits =
    <A extends unknown[], R>(simulation: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
        if (running++ === 0) {
            real = globalThis.setTimeout;
            globalThis.setTimeout = answered;
        }
        try {
            return await simulation(...args);
        } finally {
            if (--running === 0) globalThis.setTimeout = real;
        }
    };
