// A leg of a `--go-on` route that ends for want of what a shelf has run out of: the route ends with it (RESTOCK_CODE), and
// its supervisor sits the refill out with the bot logged out, where no playtime runs, then starts the route again at the
// same leg. How often in a row is kept in conductor/runs/<bot>/restocks.json, so that a restart keeps the count; after
// RESTOCK_TRIES the leg ends as it would without (its dead end, put off, another shop).
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { REPO_ROOT } from './env';
import { errMessage } from './util';

/** The stop code of a route that waits for a shelf. */
export const RESTOCK_CODE = 'restock';
/** Logins are few: no wait is shorter. */
export const RESTOCK_MIN_MS = 5 * 60_000;
export const RESTOCK_MAX_MS = 15 * 60_000;
/** The waits in a row for one leg or prep. */
export const RESTOCK_TRIES = 6;
/** A wait this long after the last one is the first of a new row. */
const IN_A_ROW_MS = 60 * 60_000;

/** A line a purchase found empty. */
export interface ShelfLack {
    /** The shopkeeper. */
    shop: string;
    item: string;
    /** What is still wanted of it. */
    short: number;
    /** Ticks in which the shop puts one back. */
    each: number;
}

/** The lacks a task run reports in its `diagnostics.soldOut`. */
export const lacksIn = (diagnostics: Record<string, unknown> | undefined): ShelfLack[] =>
    (diagnostics?.soldOut as ShelfLack[] | undefined) ?? [];

/** How long the longest of `lacks` takes to come back, within what is waited. */
export const refillMs = (lacks: readonly ShelfLack[], tickMs: number): number =>
    Math.min(RESTOCK_MAX_MS, Math.max(RESTOCK_MIN_MS, ...lacks.map(l => l.short * l.each * tickMs)));

export const lacksText = (lacks: readonly ShelfLack[]): string =>
    lacks.map(l => `${l.short} ${l.item} at ${l.shop}`).join(', ');

export interface RestockBook {
    /** Counts one more wait for `row` (a leg's or prep's), and which it is; null once they are used up. */
    wait(row: string): number | null;
    /** It is done: its next wait is a first one. */
    done(row: string): void;
}

type Waits = Record<string, { tries: number; at: number }>;

export const restocksPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'restocks.json');
/** A loaded save is another account's past. */
export const dropRestocks = (path: string): void => rmSync(path, { force: true });

export function restockBook(o: { path: string; warn(msg: string): void; now?(): number }): RestockBook {
    const now = o.now ?? Date.now;
    let waits: Waits = {};
    try {
        const file: unknown = existsSync(o.path) ? JSON.parse(readFileSync(o.path, 'utf8')) : {};
        if (file && typeof file === 'object') waits = file as Waits;
    } catch (e) {
        o.warn(`restocks not read: ${errMessage(e)}`);
    }
    /** False where it could not be written: a wait that is not counted could go on for ever. */
    const keep = (): boolean => {
        try {
            mkdirSync(dirname(o.path), { recursive: true });
            writeFileSync(`${o.path}.tmp`, JSON.stringify(waits));
            renameSync(`${o.path}.tmp`, o.path);
            return true;
        } catch (e) {
            o.warn(`restocks not kept: ${errMessage(e)}`);
            return false;
        }
    };
    return {
        wait(row) {
            const was = waits[row];
            const tries = was && now() - was.at < IN_A_ROW_MS ? was.tries : 0;
            if (tries >= RESTOCK_TRIES) return null;
            waits[row] = { tries: tries + 1, at: now() };
            return keep() ? tries + 1 : null;
        },
        done(row) {
            if (!waits[row]) return;
            delete waits[row];
            keep();
        },
    };
}
