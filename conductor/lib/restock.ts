// A leg of a `--go-on` route that ends for want of what a shelf has run out of: the route ends with it (RESTOCK_CODE), and
// its supervisor sits the refill out with the bot logged out, where no playtime runs, then starts the route again at the
// same leg. The count and the leg are kept in conductor/runs/<bot>/restocks.json, for the processes that follow; once they
// are used up the leg ends as it would without (its dead end, put off, another shop).
// The same file holds what else of a route outlives its process: the leg it was playing, the legs it left behind, the errands made.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './env';
import type { GainWatch } from './gain-watch';
import { replaceFile } from './kept-file';
import type { TaskResult } from './task';
import { errMessage } from './util';

/** The stop code of a route that waits for a shelf. */
export const RESTOCK_CODE = 'restock';
/** Logins are few: no wait is shorter. */
export const RESTOCK_MIN_MS = 5 * 60_000;
export const RESTOCK_MAX_MS = 15 * 60_000;
/** The waits in a row for one leg or prep. A row begins anew once one brought that share of all that was short together: at that pace it gets there. */
export const RESTOCK_TRIES = 6;
/** The waits in a row that brought nothing: somebody buys all that comes. Later runs of the leg only look, till one buys some. */
const RESTOCK_BARE = 2;
/** All waits for one leg until it is done, whatever they brought. */
export const RESTOCK_ALL = 24;
/**
 * How long a leg stays left behind while nothing gets done. Shorter, it would take turns with a leg blocked for good, and
 * the supervisor, which sees a leg done each time, would never pause nor say that nothing is left to play.
 */
export const LEFT_MS = 60 * 60_000;
/** While a leg may wait logged out, its plan waits this long at a counter at most (RunPlanOptions.waitsOut). */
export const COUNTER_TICKS = 100;

/** A line a purchase found empty. */
export interface ShelfLack {
    /** The shopkeeper. */
    shop: string;
    item: string;
    /** What is still wanted of it: past its `minCount`, up to all that was asked for. */
    short: number;
    /** Ticks in which the shop puts one back. */
    each: number;
    /** The purchase counts as made without it: its `minCount` arrived, or was 0. */
    optional?: true;
}

/** The lacks a task run reports in its `diagnostics.soldOut`. */
export const lacksIn = (diagnostics: Record<string, unknown> | undefined): ShelfLack[] =>
    (diagnostics?.soldOut as ShelfLack[] | undefined) ?? [];

/**
 * What else ended a purchase, in its `diagnostics.ended`: `dear` a price limit, which more on the shelf brings down, `other` a
 * reason no wait helps. Told however the run itself ended.
 */
export type PurchaseEnd = 'dear' | 'other';

/**
 * Whether others spoiled the purchase a shop run failed for, neither of which is told as sold out: they filled the shelf past
 * its own stock, which an Iron Man may not buy (`overstocked`), or took the last one off the open counter
 * (`diagnostics.timedOut`: nothing more of it came, though the shelf had shown some).
 */
export const othersSpoiled = ({ code, diagnostics }: Pick<TaskResult, 'code' | 'diagnostics'>): boolean =>
    code === 'overstocked' || diagnostics?.timedOut === true;

/** The items a shop run was refused as players had filled the shelf past its own stock. */
export const overstockedIn = (diagnostics: Record<string, unknown> | undefined): string[] =>
    (diagnostics?.overstocked as string[] | undefined) ?? [];

/** The lacks of a run a wait may help: none of one that ended for another reason, whatever else its shop was out of. */
export function lacksToWaitFor({
    status,
    code,
    diagnostics,
}: Pick<TaskResult, 'status' | 'code' | 'diagnostics'>): ShelfLack[] {
    const ended = diagnostics?.ended as PurchaseEnd | undefined;
    if (ended === 'other') return [];
    return status === 'done' || code === 'sold-out' || ended === 'dear' ? lacksIn(diagnostics) : [];
}

/** How long the longest of `lacks` takes to come back, within what is waited. */
export const refillMs = (lacks: readonly ShelfLack[], tickMs: number): number =>
    Math.min(RESTOCK_MAX_MS, Math.max(RESTOCK_MIN_MS, ...lacks.map(l => l.short * l.each * tickMs)));

export const lacksText = (lacks: readonly ShelfLack[]): string =>
    lacks.map(l => `${l.short} ${l.item} at ${l.shop}`).join(', ');

/** What one more run of a leg or prep found, and what it bought before it ended (PlanResult.bought). */
export interface Look {
    /** The leg that waits: the row's own, or the one a prep is for. */
    leg: string;
    lacks: readonly ShelfLack[];
    bought?: Readonly<Record<string, number>>;
}

export interface RestockBook {
    /** Counts one more wait for `row` (a leg's or prep's), and which it is; null once they are used up. `limit`: Leg.waits. */
    wait(row: string, look: Look, limit?: number): number | null;
    /** What `row`'s last run found sold out: another line is no longer known to be bare. */
    looked(row: string, lacks: readonly ShelfLack[]): void;
    /** `row`'s waits are used up, and `item` was still sold out: neither its price nor a way not found kept it from being bought. */
    isBare(row: string, item: string): boolean;
    /** Whether `row` may still wait: its plan then waits next to nothing at the counter itself. */
    left(row: string, limit?: number): boolean;
    /** `row` has waited logged out since it was last done: a shelf still bare is worth no more waiting in the game. */
    satOut(row: string): boolean;
    /** It is done: its next wait is a first one. */
    done(row: string): void;
    /** The leg the last wait was for: a new process plays it first. */
    waiting(): string | null;
    /** It was played, and ended otherwise. */
    played(leg: string): void;
    /** `leg`, `as` its fingerprint, is being played from now on, the game at `tick`; `upTo`: only to earn that much for another. */
    playing(leg: string, as: string, tick: number, upTo?: number): void;
    /** `leg` has ended by itself, however; nothing to a leg passed without being played. */
    ended(leg: string): void;
    /** The game is at `tick`: tells a leg that got well under way (UNDER_WAY_TICKS, and a gain after them). */
    seen(tick: number): void;
    /** The process ends for a reason of its own (a kill, a new login, the route's end): not one that took it or its client away. */
    said(): void;
    /** Whether `leg`, as it is now, took CRASHES processes or more in a row down: it is played after all the others. */
    isLast(leg: string, as: string): boolean;
    /** How many `leg` took down: of several that are last, the one with the fewest has its turn. */
    crashes(leg: string): number;
    /** The leg the process before was cut off in (a lost line, a kill, a crash): a new one goes on with it. `upTo` as `playing` had it. */
    cutOff(): { leg: string; upTo?: number } | null;
    /**
     * It was left behind with its goal unmet, at a dead end or with enough. `as` is the fingerprint of what it ran, `standIn` the
     * leg that does the rest of it (Leg.standIn).
     */
    leave(leg: string, as: string, standIn?: string): void;
    /** Whether `leg` was left behind as it is now, and stays so: with a stand-in whatever is done since, else till a leg is. */
    isLeft(leg: string, as: string): boolean;
    /** An errand of the kind made once (Leg.once) was made: for good. */
    made(errand: string): void;
    isMade(errand: string): boolean;
    /** A leg reached its goal: what the others lacked may be there now, but for those another leg stands in for. */
    reached(): void;
    /** A whole process did nothing: what was left behind over LEFT_MS ago may be what is missing. */
    idle(): void;
}

interface Row {
    /** The waits of the row under way. */
    tries: number;
    /** The last of them that brought nothing. */
    bare: number;
    /** Every wait since the leg was last done. */
    all: number;
    /** The lines the last one was for. */
    items: string[];
}
interface Behind {
    as: string;
    at: number;
    standIn?: string;
}
interface Playing {
    leg: string;
    as: string;
    /** Its process has not said how it ended, nor has the leg got well under way: gone now, it went down in the leg. */
    silent: boolean;
    upTo?: number;
}
interface Kept {
    waiting: string | null;
    playing: Playing | null;
    /** The processes in a row that went down in a leg before it was well under way, by leg. */
    crashes: Record<string, { as: string; count: number }>;
    rows: Record<string, Row>;
    /** The items each row found sold out with its waits used up. */
    bare: Record<string, string[]>;
    /** The legs left behind, each with its fingerprint and when. */
    behind: Record<string, Behind>;
    /** The errands made once. */
    made: string[];
}

/** So many processes in a row down in one leg, themselves or their client, and it goes last. */
export const CRASHES = 3;
/**
 * A leg played for this long that gains something after it (lib/gain-watch.ts), or is at a task that waits on purpose
 * (TaskDef.waits), is well under way: a crash after it is not one of those that keep the route on one spot. The way to the bank and
 * to the work takes up to some 660 ticks (lib/bank-record.ts), so a gain before that may be a teleport's XP, which each process
 * makes again; and three crashes this soon cost under 3,000 ticks, not 1% of a run. Without a gain it is not, however long it took.
 */
export const UNDER_WAY_TICKS = 1_000;

const NO_WAITS: Row = { tries: 0, bare: 0, all: 0, items: [] };
const mayWait = (r: Row, limit?: number) =>
    r.bare < RESTOCK_BARE && r.tries < (limit ?? RESTOCK_TRIES) && r.all < (limit ?? RESTOCK_ALL);

/**
 * `was` with what the look after its last wait shows. The share is of all its lines together: by the best one alone three Eyes of
 * newt kept a row going that lacked its Vials; by the worst, a line another stands in for (Vial, Vial of water) would end it.
 */
function after(was: Row, { lacks, bought = {} }: Look): Row {
    // once each: an order in parts, or one line at two shops, lists its item twice, and `bought` holds all of it
    const items = new Set(was.items);
    if (!items.size) return was;
    const got = [...items].reduce((n, item) => n + (bought[item] ?? 0), 0);
    if (got === 0) return { ...was, bare: was.bare + 1 };
    const short = lacks.filter(l => items.has(l.item.toLowerCase())).reduce((n, l) => n + l.short, 0);
    return { ...was, bare: 0, ...(got / (got + short) >= 1 / RESTOCK_TRIES && { tries: 0 }) };
}

export const restocksPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'restocks.json');
/** A loaded save is another account's past. */
export const dropRestocks = (path: string): void => rmSync(path, { force: true });

export function restockBook(o: {
    path: string;
    warn(msg: string): void;
    now?(): number;
    /** The process's watch on what is gained; without it no leg gains anything. */
    gains?: Pick<GainWatch, 'last' | 'waiting'>;
}): RestockBook {
    const now = o.now ?? Date.now;
    let kept: Kept = { waiting: null, playing: null, crashes: {}, rows: {}, bare: {}, behind: {}, made: [] };
    try {
        const file = existsSync(o.path) ? (JSON.parse(readFileSync(o.path, 'utf8')) as Partial<Kept> | null) : null;
        if (file?.rows) {
            kept = {
                waiting: file.waiting ?? null,
                playing: file.playing ?? null,
                crashes: file.crashes ?? {},
                rows: file.rows,
                bare: file.bare ?? {},
                behind: file.behind ?? {},
                made: file.made ?? [],
            };
        }
    } catch (e) {
        o.warn(`restocks not read: ${errMessage(e)}`);
    }
    /** False where it could not be written: a wait that is not counted could go on for ever. */
    const keep = (): boolean => {
        try {
            replaceFile(o.path, JSON.stringify(kept));
            return true;
        } catch (e) {
            o.warn(`restocks not kept: ${errMessage(e)}`);
            return false;
        }
    };
    /** The tick the leg being played was begun at. */
    let begun = 0;
    /** The last gain when it had been played for UNDER_WAY_TICKS; undefined before. */
    let had: GainWatch['last'] | undefined;
    if (kept.playing?.silent) {
        const { leg, as } = kept.playing;
        const was = kept.crashes[leg];
        kept.crashes[leg] = { as, count: was?.as === as ? was.count + 1 : 1 };
        // counted once, however many processes end before they play a leg
        kept.playing.silent = false;
        keep();
    }
    /** Drops the legs left behind that `which` holds for. */
    const forget = (which: (left: Behind) => boolean) => {
        const legs = Object.entries(kept.behind);
        const still = legs.filter(([, l]) => !which(l));
        if (still.length === legs.length) return;
        kept.behind = Object.fromEntries(still);
        keep();
    };
    return {
        wait(row, look, limit) {
            const seen = after(kept.rows[row] ?? NO_WAITS, look);
            const waits = mayWait(seen, limit);
            kept.rows[row] = waits
                ? {
                      ...seen,
                      tries: seen.tries + 1,
                      all: seen.all + 1,
                      items: look.lacks.map(l => l.item.toLowerCase()),
                  }
                : seen;
            if (waits) kept.waiting = look.leg;
            else kept.bare[row] = look.lacks.map(l => l.item.toLowerCase());
            return keep() && waits ? seen.tries + 1 : null;
        },
        looked(row, lacks) {
            const was = kept.bare[row];
            const still = was?.filter(item => lacks.some(l => l.item.toLowerCase() === item));
            if (!was || still?.length === was.length) return;
            kept.bare[row] = still!;
            keep();
        },
        isBare: (row, item) => !!kept.bare[row]?.includes(item.toLowerCase()),
        left: (row, limit) => mayWait(kept.rows[row] ?? NO_WAITS, limit),
        satOut: row => (kept.rows[row]?.all ?? 0) > 0,
        done(row) {
            if (!kept.rows[row] && !kept.bare[row]) return;
            delete kept.rows[row];
            delete kept.bare[row];
            keep();
        },
        waiting: () => kept.waiting,
        played(leg) {
            if (kept.waiting !== leg) return;
            kept.waiting = null;
            keep();
        },
        playing(leg, as, tick, upTo) {
            kept.playing = { leg, as, silent: true, ...(upTo !== undefined && { upTo }) };
            begun = tick;
            had = undefined;
            keep();
        },
        ended(leg) {
            if (kept.playing?.leg !== leg) return;
            delete kept.crashes[leg];
            kept.playing = null;
            keep();
        },
        seen(tick) {
            if (!kept.playing?.silent || !o.gains || tick - begun < UNDER_WAY_TICKS) return;
            if (had === undefined) had = o.gains.last;
            if (o.gains.last === had && !o.gains.waiting) return;
            delete kept.crashes[kept.playing.leg];
            kept.playing.silent = false;
            keep();
        },
        said() {
            if (!kept.playing?.silent) return;
            kept.playing.silent = false;
            keep();
        },
        isLast: (leg, as) => kept.crashes[leg]?.as === as && kept.crashes[leg].count >= CRASHES,
        crashes: leg => kept.crashes[leg]?.count ?? 0,
        cutOff: () => kept.playing,
        leave(leg, as, standIn) {
            kept.behind[leg] = { as, at: now(), ...(standIn !== undefined && { standIn }) };
            keep();
        },
        isLeft: (leg, as) => kept.behind[leg]?.as === as,
        made(errand) {
            if (kept.made.includes(errand)) return;
            kept.made.push(errand);
            keep();
        },
        isMade: errand => kept.made.includes(errand),
        reached: () => forget(l => l.standIn === undefined),
        idle: () => forget(l => now() - l.at >= LEFT_MS),
    };
}
