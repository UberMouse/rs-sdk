// Finds the clock of a stack started with `conductor/local/up.sh --fast` (conductor/docs/fast-clock.md). For the hosted
// server and an ordinary local stack there is none, and everything runs in real time.
import { existsSync, readFileSync } from 'node:fs';
import { instanceOfServer } from '../../lib/instance';
import { processClock } from './info';
import { letTimePass, processAlive } from './join';
import { CLOCK_BYTES, readClock } from './lockstep';

/** An instance's clock file. By instance and not by checkout: the machine has one stack per set of ports. */
export const clockFile = (instance: number): string => `/dev/shm/rs-sdk-clock-${instance}`;

/** Is an engine running on this clock? A file left by a stopped stack says nothing about the one on its ports now. */
export function engineOnClock(file: string): boolean {
    if (!existsSync(file)) return false;
    const bytes = new Uint8Array(readFileSync(file));
    if (bytes.byteLength < CLOCK_BYTES) return false;
    return readClock(bytes.buffer)?.procs.some(p => p.role === 'engine' && processAlive(p.pid)) ?? false;
}

/** The clock of the stack a bot.env SERVER points at; null for real time. */
export function clockOfServer(server: string | undefined): string | null {
    const instance = instanceOfServer(server);
    if (!instance) return null;
    const file = clockFile(instance);
    return engineOnClock(file) ? file : null;
}

/**
 * Runs `wait`, something a tool waits for in the game (a login, a logout), with time passing on the server's stack: a
 * fast stack stands still while no run is on. Any other server's time passes anyway.
 */
export async function whileTimePasses<T>(server: string | undefined, wait: () => Promise<T>): Promise<T> {
    const file = processClock() ? null : clockOfServer(server);
    if (!file) return wait();
    const done = letTimePass(file);
    try {
        return await wait();
    } finally {
        done();
    }
}
