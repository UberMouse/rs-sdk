// How many players stand in an area, before the bot goes there: read from a file that conductor/tools/world-feed.ts keeps beside a
// run on a server elsewhere, from the player positions its public map page shows. Counts and times only, never a name. A plan reads it
// as `PlanView.crowdAt`. No file, an old one, or one of another server says nothing, and a plan decides as it would without it.
// The bots of this computer, whatever their checkout, share one file for each server: one feed asks in a minute, the rest read it.
import { Database } from 'bun:sqlite';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import type { Area } from './area';
import { inArea } from './area';
import { errMessage } from './util';

/** The server's file: `$XDG_CACHE_HOME/rs-sdk/world-feed/<server>.json`, else under ~/.cache. */
export const worldFeedPath = (
    server: string,
    env: Readonly<Record<string, string | undefined>> = process.env,
): string =>
    join(
        env.XDG_CACHE_HOME || join(homedir(), '.cache'),
        'rs-sdk/world-feed',
        `${server.replace(/[^a-z0-9.-]/gi, '_')}.json`,
    );

/** A count older than this says nothing of who is there now. */
export const CROWD_STALE_MS = 5 * 60_000;
/**
 * What `crowdAt` says is the mean over this long before the newest count, of at least CROWD_LEAST_COUNTS: players come and go by the
 * minute. Over the 400 minutes of counts recorded 2026-12-23 the last count alone, or the mean of five, took one or two players passing
 * some minutes with the adult blue dragons for a crowd; the mean of 30 did not, and chose as well elsewhere.
 */
export const CROWD_MEAN_MS = 30 * 60_000;
export const CROWD_LEAST_COUNTS = 5;
/** The least time between two requests, whichever process made the first. */
export const ASK_EVERY_MS = 60_000;
/** The wait after a refusal or an error. */
export const BACK_OFF_MS = 10 * 60_000;
/** How long the feed waits for an answer. */
const ANSWER_MS = 20_000;
/** How often a reader looks at the file again, and notes where its own bot stands. */
const REREAD_MS = 5_000;
/** A count is taken as made with the bot where it was noted this near to it in time. */
const NOTED_MS = 15_000;
/** How long a feed waits for another that has the file. */
const LOCK_WAIT_MS = 5_000;

export interface CrowdSeen {
    /** Other players in the area, the mean of the last half hour's counts. */
    players: number;
    /** Age of the newest count, ms. */
    age: number;
}

/** The file: the counts of the last CROWD_MEAN_MS, newest last, by `crowdKey`. */
interface WorldFeed {
    server: string;
    /** Wall clock (ms) before which nothing is asked, by this process or the next. */
    notBefore: number;
    /** The last request failed, and that has been said. */
    failing?: true;
    samples: { at: number; counts?: Record<string, number> }[];
}

/** An area's name in the file. One without a level is on the ground floor, as a dungeon's one floor is. */
export const crowdKey = (a: Area): string => `${a.x},${a.z},${a.level ?? 0},${a.radius}`;

/** A file of another shape (another build's, one edited by hand) is no feed: one without a time to wait for must not be asked by. */
function readFeed(path: string, server: string): WorldFeed | undefined {
    if (!existsSync(path)) return undefined;
    try {
        const f = JSON.parse(readFileSync(path, 'utf8')) as Partial<WorldFeed> | null;
        if (f?.server !== server || !Array.isArray(f.samples) || !Number.isFinite(f.notBefore)) return undefined;
        const samples = f.samples.filter(
            s => s && Number.isFinite(s.at) && (!s.counts || typeof s.counts === 'object'),
        );
        return { ...(f as WorldFeed), samples };
    } catch {
        return undefined;
    }
}

export interface CrowdFeed {
    /** Where the bot itself stands: it is in the counts, and is taken off them. */
    observe(s: BotWorldState): void;
    /** The other players in an area the feed counts, or undefined: not counted, too old, or no feed. */
    at(area: Area): CrowdSeen | undefined;
}

export interface CrowdFeedOptions {
    path: string;
    server: string;
    /** The file counts everybody, the bot too (a feed's own file); a count made while it was not `observe`d is left out. */
    withSelf: boolean;
    now?: () => number;
}

export function crowdFeed(o: CrowdFeedOptions): CrowdFeed {
    const now = o.now ?? Date.now;
    let readAt = -Infinity;
    /** The usable counts, oldest first, each with where the bot stood then. */
    let samples: { at: number; counts: Record<string, number>; self?: { x: number; z: number; level: number } }[] = [];
    let stood: { at: number; x: number; z: number; level: number }[] = [];
    const reread = () => {
        samples = (readFeed(o.path, o.server)?.samples ?? []).flatMap(({ at, counts }) => {
            if (!counts) return [];
            if (!o.withSelf) return [{ at, counts }];
            const self = stood.find(p => Math.abs(p.at - at) <= NOTED_MS);
            return self ? [{ at, counts, self }] : [];
        });
    };
    return {
        observe({ player }) {
            const t = now();
            const last = stood.at(-1);
            if (!player || (last && t >= last.at && t - last.at < REREAD_MS)) return;
            stood = stood.filter(p => p.at <= t && t - p.at < CROWD_MEAN_MS + CROWD_STALE_MS);
            stood.push({ at: t, x: player.worldX, z: player.worldZ, level: player.level });
        },
        at(area) {
            const t = now();
            if (t - readAt >= REREAD_MS || t < readAt) {
                reread();
                readAt = t;
            }
            const newest = samples.at(-1);
            if (!newest || t < newest.at || t - newest.at > CROWD_STALE_MS) return undefined;
            const key = crowdKey(area);
            const counts = samples
                .filter(s => newest.at - s.at < CROWD_MEAN_MS)
                .flatMap(({ counts: c, self }) => {
                    const n = c[key];
                    const own = self && self.level === (area.level ?? 0) && inArea(area, self) ? 1 : 0;
                    return n === undefined ? [] : [Math.max(0, n - own)];
                });
            if (newest.counts[key] === undefined || counts.length < CROWD_LEAST_COUNTS) return undefined;
            return { players: counts.reduce((a, b) => a + b, 0) / counts.length, age: t - newest.at };
        },
    };
}

/** The players in each area of a `/playerpositions` answer. Throws on an answer that is not one. */
export function countPlayers(answer: unknown, areas: readonly Area[]): Record<string, number> {
    if (!Array.isArray(answer)) throw new Error('the answer is not a list of players');
    const players = (answer as { x?: unknown; z?: unknown; level?: unknown }[]).map(p => {
        if (typeof p?.x !== 'number' || typeof p.z !== 'number' || typeof p.level !== 'number')
            throw new Error('the answer has a player with no position');
        return { x: p.x, z: p.z, level: p.level };
    });
    return Object.fromEntries(
        areas.map(a => [crowdKey(a), players.filter(p => p.level === (a.level ?? 0) && inArea(a, p)).length]),
    );
}

/**
 * Changes the file while no other process does. The lock is SQLite's on a file beside it, which the system lets go of when its holder
 * dies, so none is ever left behind.
 */
function changeFeed<T>(path: string, server: string, lockWaitMs: number, change: (feed: WorldFeed) => T): T {
    mkdirSync(dirname(path), { recursive: true });
    const lock = new Database(`${path}.lock`, { create: true });
    try {
        lock.exec(`PRAGMA busy_timeout = ${lockWaitMs}; BEGIN EXCLUSIVE`);
        const feed = readFeed(path, server) ?? { server, notBefore: 0, samples: [] };
        const before = JSON.stringify(feed);
        const result = change(feed);
        const after = JSON.stringify(feed);
        if (after !== before) {
            writeFileSync(`${path}.tmp`, after);
            renameSync(`${path}.tmp`, path);
        }
        return result;
    } finally {
        lock.close();
    }
}

export interface FeedOptions {
    /** The server's web origin; only its `/playerpositions` is asked. */
    origin: string;
    server: string;
    path: string;
    areas: readonly Area[];
    log(msg: string): void;
    /** Stops the feed. */
    signal: AbortSignal;
    now?: () => number;
    /** Waits; returns early once `signal` aborts. */
    sleep(ms: number): Promise<void>;
    /** How long it waits for another that has the file. */
    lockWaitMs?: number;
}

/**
 * Asks for the positions until `signal` aborts: every ASK_EVERY_MS at most, BACK_OFF_MS after anything but a good answer, all the feeds
 * on the file together. When the next request may go is on file before the present one leaves, so neither another feed nor a run
 * restarted at once asks too.
 */
export async function runWorldFeed(o: FeedOptions): Promise<void> {
    const now = o.now ?? Date.now;
    const change = <T>(edit: (feed: WorldFeed) => T): T =>
        changeFeed(o.path, o.server, o.lockWaitMs ?? LOCK_WAIT_MS, edit);
    /** Takes the next request for this feed, or says how long to wait first. */
    const claim = (at: number) =>
        change(feed => {
            // A clock set back must not hold the feed up for longer than it ever waits.
            const wait = Math.min(feed.notBefore - at, BACK_OFF_MS);
            if (!(wait > 0)) feed.notBefore = at + ASK_EVERY_MS;
            return wait;
        });
    let fileLost = false;
    /** The file cannot be had (another process holds it, a folder that takes no writes): nothing is asked, and it is tried again. */
    const lost = async (e: unknown, ms: number) => {
        if (!fileLost)
            o.log(`world feed: its file cannot be changed (${errMessage(e)}); nothing is asked until it can`);
        fileLost = true;
        await o.sleep(ms);
    };
    while (!o.signal.aborted) {
        const at = now();
        let wait: number;
        try {
            wait = claim(at);
        } catch (e) {
            await lost(e, ASK_EVERY_MS);
            continue;
        }
        fileLost = false;
        if (wait > 0) {
            await o.sleep(wait);
            continue;
        }
        try {
            const res = await fetch(new URL('/playerpositions', o.origin), {
                headers: { 'User-Agent': 'world-feed/1.0' },
                redirect: 'error',
                signal: AbortSignal.any([o.signal, AbortSignal.timeout(ANSWER_MS)]),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const counts = countPlayers(await res.json(), o.areas);
            const answersAgain = change(feed => {
                feed.samples = [...feed.samples.filter(s => s.at <= at && at - s.at < CROWD_MEAN_MS), { at, counts }];
                const failed = feed.failing;
                delete feed.failing;
                return failed;
            });
            if (answersAgain) o.log('world feed: answers again');
        } catch (e) {
            if (o.signal.aborted) return;
            let known: boolean | undefined;
            try {
                known = change(feed => {
                    feed.notBefore = at + BACK_OFF_MS;
                    const failed = feed.failing;
                    feed.failing = true;
                    return failed;
                });
            } catch (unwritten) {
                await lost(unwritten, BACK_OFF_MS);
                continue;
            }
            if (!known)
                o.log(
                    `world feed: ${errMessage(e)}; asked again every ${BACK_OFF_MS / 60_000} minutes until it answers`,
                );
        }
    }
}
