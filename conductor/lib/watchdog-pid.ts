// The standalone watchdog's pidfile, one per (bot, invoker): `tools/watchdog.ts --watch` writes it, `--stop <bot>`
// stops only the process it names. A runner that restarts its watchdog never needs `pkill -f` on a command line (which
// matches other agents' processes: the conductor's own Monitor watchdog died of one, exit 144).
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** The invoker name when `--as` is not given. */
export const DEFAULT_INVOKER = 'default';

export const pidPath = (root: string, bot: string, invoker: string): string =>
    join(root, 'conductor/runs', bot, `.watchdog-${invoker.replace(/[^\w-]/g, '_')}.pid`);

/** Whether the process `pid` is a `tools/watchdog.ts` that watches `bot` (not a recycled pid). */
export function isWatchdogOf(pid: number, bot: string): boolean {
    try {
        const parts = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
        return parts.some(p => p.endsWith('watchdog.ts')) && parts.includes(bot);
    } catch {
        return false;
    }
}

/** The pid in a pidfile, or null when it is missing or unreadable. */
export function readPid(file: string): number | null {
    try {
        const n = Number(readFileSync(file, 'utf8').trim());
        return Number.isInteger(n) && n > 0 ? n : null;
    } catch {
        return null;
    }
}

/** What `--stop` did: it only ever signals the pid its own pidfile names, and only while that pid is still the watchdog. */
export type StopResult = { stopped: number } | { stale: number | null } | { none: true };

export function stopWatchdog(
    file: string,
    bot: string,
    kill: (pid: number) => void = pid => process.kill(pid, 'SIGTERM'),
    isOurs: (pid: number, bot: string) => boolean = isWatchdogOf,
): StopResult {
    if (!existsSync(file)) return { none: true };
    const pid = readPid(file);
    const alive = pid !== null && isOurs(pid, bot);
    if (alive) kill(pid);
    try {
        unlinkSync(file);
    } catch {
        // gone already
    }
    return alive ? { stopped: pid } : { stale: pid };
}

/** Claims the pidfile for `pid`; returns the pid of a live watchdog already holding it, else null (file written). */
export function claimPidfile(
    file: string,
    bot: string,
    pid: number,
    isOurs: (pid: number, bot: string) => boolean = isWatchdogOf,
): number | null {
    const held = readPid(file);
    if (held !== null && held !== pid && isOurs(held, bot)) return held;
    writeFileSync(file, `${pid}\n`);
    return null;
}

/** Removes the pidfile when it still names `pid` (a replacement's file is left alone). */
export function releasePidfile(file: string, pid: number): void {
    if (readPid(file) !== pid) return;
    try {
        unlinkSync(file);
    } catch {
        // gone already
    }
}
