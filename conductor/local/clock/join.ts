// Puts this process on a stack's clock.
import { existsSync, readFileSync } from 'node:fs';
import { realNow } from './native';
import { setProcessClock, setWallClock } from './info';
import { installClock } from './install';
import { CLOCK_BYTES, LockstepClock, type Host, type Role } from './lockstep';
import { LockstepSource } from './lockstep-source';
import { trackNetwork } from './net';
import { TimerQueue } from './timers';

/**
 * Whether a process can still do anything. A killed one its parent has not collected yet still takes signals, and that
 * parent may be the one waiting here for the lock it died with: such a zombie counts as dead.
 */
export function processAlive(pid: number): boolean {
    try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'latin1');
        const state = stat[stat.lastIndexOf(')') + 2];
        return state !== 'Z' && state !== 'X';
    } catch {
        return false;
    }
}

/** The clock file's bytes, shared with every process that maps it. */
export function mapClock(file: string): Uint8Array<ArrayBufferLike> {
    const bytes = Bun.mmap(file, { shared: true });
    if (bytes.byteLength < CLOCK_BYTES) throw new Error(`${file} is no clock`);
    return bytes;
}

const sleeper = new Int32Array(new SharedArrayBuffer(4));
const nap = () => void Atomics.wait(sleeper, 0, 0, 0.05);

/**
 * Lets a stack's time pass while this process, itself in real time, waits for something in the game (a logout, a
 * login); returns the end of it. The clock starts within lockstep-source.ts CHECK_MS, and stops too if this process dies.
 */
export function letTimePass(file: string): () => void {
    const bytes = mapClock(file);
    const host: Host = { alive: processAlive, wake: () => {}, realNow, yield: nap };
    const clock = new LockstepClock(bytes.buffer, { pid: process.pid, port: 0, role: 'tool' }, host, bytes.byteOffset);
    return () => clock.leave();
}

/** Puts this process on the clock: from here its time is virtual, and the clock waits for its work. */
export async function join(file: string, role: Role): Promise<void> {
    if (!existsSync(file)) throw new Error(`no clock at ${file}`);
    const bytes = mapClock(file);
    let source: LockstepSource | null = null;
    const socket = await Bun.udpSocket({
        hostname: '127.0.0.1',
        socket: {
            data: () => source?.wake(),
            // A wake-up sent to a process that was just killed comes back as ECONNREFUSED, which without a handler
            // ends this process too. checkUp() takes the dead one off the clock.
            error: () => {},
        },
    });
    socket.unref();
    const host: Host = {
        alive: processAlive,
        wake: port => void socket.send('', port, '127.0.0.1'),
        realNow,
        yield: nap,
    };
    const clock = new LockstepClock(
        bytes.buffer,
        { pid: process.pid, port: socket.port, role },
        host,
        bytes.byteOffset,
    );
    const queue = new TimerQueue();
    source = new LockstepSource(clock, queue, msg => console.error(`[clock] ${msg}`));
    installClock(source, queue);
    setWallClock(realNow);
    globalThis.setImmediate = source.setImmediate as unknown as typeof setImmediate;
    globalThis.clearImmediate = source.clearImmediate as typeof clearImmediate;
    trackNetwork(source);
    process.on('exit', () => clock.leave());
    const speed = clock.speed();
    setProcessClock({ speed: Number.isFinite(speed) ? speed : null, slow: source.slow });
    if (role !== 'run') console.log(`[clock] ${role} on ${file}`);
}
