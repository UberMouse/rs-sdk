// The small JSON files that outlive a run, in conductor/runs/<bot>/. A run that starts again goes on from them, so what an older
// version wrote has to stay readable. Each is written and read by one file of this folder:
//   bank.json, bank-tick.json  bank-record.ts     what the bank held (rest-watch.ts counts its food), and the last tick a process saw
//   pace.json                  pace-record.ts     how the spots of the job under way paid, and the crowds found
//   shelves.json               shelf-memory.ts    the shops' shelves as last seen open
//   thefts.json                theft-memory.ts    the market owners who still remember a theft
//   grid.json                  grid-memory.ts     what is known of the grid of the Underground Pass, the account's own
//   shop-advantage.json        shop-ledger.ts     what an Iron Man has saved at overfull shelves, in its life
//   restocks.json              restock.ts         a `--go-on` route: waits for shelves, the leg under way, those left behind, errands made
//   deaths.json                deaths.ts          a `--go-on` route: its deaths, and what they took
//   route-failures.json        route-failures.ts  how legs failed
//   route-status.json          route-status.ts    where the route is; nothing goes on from it, other processes read it
// tools/lib/saves.ts removes those a replaced save makes another life's: all but shelves.json, as a shelf is the server's, and
// route-status.json. Of the server, not of a bot: crowd-feed.ts, under ~/.cache, and login-turn.ts, under ~/.local/state.
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Where a write goes before its rename: the same directory, as a rename across file systems is not atomic. One name,
 * as one controller runs a bot: a temp file a crashed process left is overwritten by the next write, not piled up.
 */
export const tempOf = (path: string): string => `${path}.tmp`;

/** Replaces the file whole: a reader sees the one before or this one, never part of one. Throws when it cannot. */
export function replaceFile(path: string, text: string): void {
    const tmp = tempOf(path);
    mkdirSync(dirname(path), { recursive: true });
    try {
        writeFileSync(tmp, text);
        renameSync(tmp, path);
    } catch (e) {
        try {
            rmSync(tmp, { force: true });
        } catch {
            // the write's own error is the one to report
        }
        throw e;
    }
}

/** A server's name as a file of its own, however its bot.env spells it. */
export const serverFileName = (server: string): string => `${server.toLowerCase().replace(/[^a-z0-9.-]/g, '_')}.json`;

/** The file all bots of this computer share for a server, whatever their checkout: `$XDG_CACHE_HOME/rs-sdk/<folder>/<server>.json`, else under ~/.cache. */
export const serverCacheFile = (
    folder: string,
    server: string,
    env: Readonly<Record<string, string | undefined>> = process.env,
): string => join(env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'rs-sdk', folder, serverFileName(server));

/**
 * Runs `change` while no other process does so for the same `path`. The lock is SQLite's on a file beside it, which the system lets go of
 * when its holder dies, so none is ever left behind. Throws when it is not free within `waitMs`.
 */
export function whileLocked<T>(path: string, waitMs: number, change: () => T): T {
    mkdirSync(dirname(path), { recursive: true });
    const lock = new Database(`${path}.lock`, { create: true });
    try {
        lock.exec(`PRAGMA busy_timeout = ${waitMs}; BEGIN EXCLUSIVE`);
        return change();
    } finally {
        lock.close();
    }
}

/** A file of one `T` for each server: a bot moved to another is another account in another world. One that cannot be read is empty. */
export function serverRecord<T>(path: string, server: string): { read(): T | undefined; write(value: T): void } {
    const readAll = (): Record<string, T> => {
        try {
            const file: unknown = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
            return file && typeof file === 'object' ? (file as Record<string, T>) : {};
        } catch {
            return {};
        }
    };
    return {
        read: () => readAll()[server],
        write: value => replaceFile(path, JSON.stringify({ ...readAll(), [server]: value })),
    };
}
