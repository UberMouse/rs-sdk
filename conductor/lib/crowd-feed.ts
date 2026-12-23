// How many players stand in an area, before the bot goes there: read from a file that conductor/tools/world-feed.ts keeps beside a
// run on a server elsewhere, from the player positions its public map page shows. Counts and times only, never a name. A plan reads it
// as `PlanView.crowdAt`. No file, an old one, or one of another server says nothing, and a plan decides as it would without it.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Area } from './area';
import { inArea } from './area';
import { REPO_ROOT } from './env';
import { errMessage } from './util';

export const worldFeedPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'world-feed.json');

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
/** How often a reader looks at the file again. */
const REREAD_MS = 5_000;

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
    samples: { at: number; counts: Record<string, number> }[];
}

/** An area's name in the file. One without a level is on the ground floor, as a dungeon's one floor is. */
export const crowdKey = (a: Area): string => `${a.x},${a.z},${a.level ?? 0},${a.radius}`;

function readFeed(path: string, server: string): WorldFeed | undefined {
    if (!existsSync(path)) return undefined;
    try {
        const f = JSON.parse(readFileSync(path, 'utf8')) as Partial<WorldFeed> | null;
        return f?.server === server && Array.isArray(f.samples) ? (f as WorldFeed) : undefined;
    } catch {
        return undefined;
    }
}

export interface CrowdFeed {
    /** The other players in an area the feed counts, or undefined: not counted, too old, or no feed. */
    at(area: Area): CrowdSeen | undefined;
}

export function crowdFeed(o: { path: string; server: string; now?: () => number }): CrowdFeed {
    const now = o.now ?? Date.now;
    let feed: WorldFeed | undefined;
    let readAt = -Infinity;
    return {
        at(area) {
            const t = now();
            if (t - readAt >= REREAD_MS || t < readAt) {
                feed = readFeed(o.path, o.server);
                readAt = t;
            }
            const newest = feed?.samples.at(-1);
            if (!feed || !newest || t < newest.at || t - newest.at > CROWD_STALE_MS) return undefined;
            const key = crowdKey(area);
            const counts = feed.samples
                .filter(s => newest.at - s.at < CROWD_MEAN_MS)
                .map(s => s.counts[key])
                .filter(n => n !== undefined);
            if (newest.counts[key] === undefined || counts.length < CROWD_LEAST_COUNTS) return undefined;
            return { players: counts.reduce((a, b) => a + b, 0) / counts.length, age: t - newest.at };
        },
    };
}

/** A name as the login takes it: the map page shows `My Bot` for `my_bot`. */
const plainName = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The players in each area of a `/playerpositions` answer, `self` left out. Throws on an answer that is not one. */
export function countPlayers(answer: unknown, areas: readonly Area[], self: string): Record<string, number> {
    if (!Array.isArray(answer)) throw new Error('the answer is not a list of players');
    const others = (answer as { x?: unknown; z?: unknown; level?: unknown; name?: unknown }[]).flatMap(p => {
        if (typeof p?.x !== 'number' || typeof p.z !== 'number' || typeof p.level !== 'number')
            throw new Error('the answer has a player with no position');
        const own = typeof p.name === 'string' && plainName(p.name) === plainName(self);
        return own ? [] : [{ x: p.x, z: p.z, level: p.level }];
    });
    return Object.fromEntries(
        areas.map(a => [crowdKey(a), others.filter(p => p.level === (a.level ?? 0) && inArea(a, p)).length]),
    );
}

export interface FeedOptions {
    /** The server's web origin; only its `/playerpositions` is asked. */
    origin: string;
    server: string;
    path: string;
    /** The bot's own name: not a rival to itself. */
    self: string;
    areas: readonly Area[];
    log(msg: string): void;
    /** Stops the feed. */
    signal: AbortSignal;
    now?: () => number;
    /** Waits; returns early once `signal` aborts. */
    sleep(ms: number): Promise<void>;
}

/**
 * Asks for the positions until `signal` aborts: every ASK_EVERY_MS at most, BACK_OFF_MS after anything but a good answer. When the next
 * request may go is on file before the present one leaves, so a run restarted at once does not ask again at once.
 */
export async function runWorldFeed(o: FeedOptions): Promise<void> {
    const now = o.now ?? Date.now;
    const feed: WorldFeed = readFeed(o.path, o.server) ?? { server: o.server, notBefore: 0, samples: [] };
    const write = () => {
        mkdirSync(dirname(o.path), { recursive: true });
        writeFileSync(`${o.path}.tmp`, JSON.stringify(feed));
        renameSync(`${o.path}.tmp`, o.path);
    };
    while (!o.signal.aborted) {
        // A clock set back must not hold the feed up for longer than it ever waits.
        const wait = Math.min(feed.notBefore - now(), BACK_OFF_MS);
        if (wait > 0) {
            await o.sleep(wait);
            continue;
        }
        const at = now();
        feed.notBefore = at + ASK_EVERY_MS;
        write();
        try {
            const res = await fetch(new URL('/playerpositions', o.origin), {
                headers: { 'User-Agent': 'world-feed/1.0' },
                redirect: 'error',
                signal: AbortSignal.any([o.signal, AbortSignal.timeout(ANSWER_MS)]),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const counts = countPlayers(await res.json(), o.areas, o.self);
            feed.samples = [...feed.samples.filter(s => s.at <= at && at - s.at < CROWD_MEAN_MS), { at, counts }];
            if (feed.failing) o.log('world feed: answers again');
            delete feed.failing;
        } catch (e) {
            if (o.signal.aborted) return;
            feed.notBefore = at + BACK_OFF_MS;
            if (!feed.failing)
                o.log(
                    `world feed: ${errMessage(e)}; asked again every ${BACK_OFF_MS / 60_000} minutes until it answers`,
                );
            feed.failing = true;
        }
        write();
    }
}
