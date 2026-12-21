// The digest a shadow finding of a stalled leg carries (a `cap`, a `stuck`, a `leg-incomplete` stop): what was on the
// ground in view at the end, the pack, and the last loot or pickup lines of the leg's logs. It reads at once what a
// stall's reason does not say: the imp-catcher leg capped with a Yellow bead on the ground at distance 0 in view for 61
// samples, never picked up (retro #12), which this line names.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { INVENTORY_SLOTS } from './util';

/** The stop kinds a digest is taken for. */
export const DIGEST_STOP_KINDS = ['cap', 'stuck', 'leg-incomplete'] as const;

/** At most this many ground items are listed (the nearest first), the rest counted. */
export const DIGEST_GROUND_ITEMS = 8;
/** At most this many loot or pickup log lines are kept (the last ones). */
export const DIGEST_LOG_LINES = 5;

export interface DigestGroundItem {
    name: string;
    count: number;
    distance: number;
    /** The client's `reachable`; undefined when it did not say. */
    reachable?: boolean;
}

/** The state half of the digest, taken from the last state the route read. */
export interface StallDigest {
    /** The nearest ground items in view, by distance. */
    ground: DigestGroundItem[];
    /** Ground items in view beyond `ground`. */
    groundMore: number;
    /** Occupied pack slots and free ones. */
    packUsed: number;
    packFree: number;
    /** The pack's contents, as `name xcount`. */
    pack: string[];
}

export function stallDigest(state: BotWorldState): StallDigest {
    const items = [...state.groundItems].sort((a, b) => a.distance - b.distance);
    const inv = state.inventory;
    return {
        ground: items.slice(0, DIGEST_GROUND_ITEMS).map(g => ({
            name: g.name,
            count: g.count,
            distance: g.distance,
            ...(g.reachable !== undefined && { reachable: g.reachable }),
        })),
        groundMore: Math.max(0, items.length - DIGEST_GROUND_ITEMS),
        packUsed: inv.length,
        packFree: Math.max(0, INVENTORY_SLOTS - inv.length),
        pack: inv.map(i => (i.count > 1 ? `${i.name} x${i.count}` : i.name)),
    };
}

/** Whether a log message is about taking something off the ground or looting. */
const LOOT_LINE = /\b(loot|pick(ed)?\s?up|pickup|take|taking|ground|can't reach|cannot reach)\b/i;

/** The last `n` messages of an ndjson task log's `log` lines that are about loot or pickups. */
export function lootLines(ndjson: string, n: number = DIGEST_LOG_LINES): string[] {
    const out: string[] = [];
    for (const line of ndjson.split('\n')) {
        if (!line.includes('"type":"log"')) continue;
        try {
            const row = JSON.parse(line) as { type?: string; msg?: unknown };
            if (row.type === 'log' && typeof row.msg === 'string' && LOOT_LINE.test(row.msg)) out.push(row.msg);
        } catch {
            // a torn last line: skipped
        }
    }
    return out.slice(-n);
}

/** The runIds of a plan log's `phase-end` lines, last first: the task runs whose own logs hold the loot lines. */
export function phaseRunIds(ndjson: string): string[] {
    const ids: string[] = [];
    for (const line of ndjson.split('\n')) {
        if (!line.includes('"type":"phase-end"')) continue;
        try {
            const row = JSON.parse(line) as { runId?: unknown };
            if (typeof row.runId === 'string') ids.push(row.runId);
        } catch {
            // skipped
        }
    }
    return ids.toReversed();
}

/**
 * The last loot or pickup lines of a leg: its log file's own, else those of the task runs its last phases ran (the
 * `<runId>.ndjson` beside it), newest first until `n` are found. Never throws: a log that cannot be read is no lines.
 */
export function legLootLines(
    logFile: string | null,
    n: number = DIGEST_LOG_LINES,
    read: (path: string) => string | null = path => (existsSync(path) ? readFileSync(path, 'utf8') : null),
): string[] {
    if (!logFile) return [];
    try {
        const plan = read(logFile);
        if (plan === null) return [];
        const found = lootLines(plan, n);
        for (const id of phaseRunIds(plan)) {
            if (found.length >= n) break;
            const text = read(join(dirname(logFile), `${id}.ndjson`));
            if (text !== null) found.unshift(...lootLines(text, n - found.length));
        }
        return found.slice(-n);
    } catch {
        return [];
    }
}

/** The digest as the one line a journal field holds. */
export function formatDigest(d: StallDigest, loot: readonly string[] = []): string {
    const ground = d.ground.length
        ? d.ground
              .map(
                  g =>
                      `${g.name}${g.count > 1 ? ` x${g.count}` : ''} d${g.distance}${g.reachable === undefined ? '' : g.reachable ? ' reachable' : ' unreachable'}`,
              )
              .join(', ') + (d.groundMore ? `, +${d.groundMore} more` : '')
        : 'none';
    const parts = [
        `ground in view: ${ground}`,
        `pack ${d.packUsed}/${INVENTORY_SLOTS}, ${d.packFree} free: ${d.pack.join(', ') || 'empty'}`,
    ];
    parts.push(loot.length ? `recent loot/pickup: ${loot.join(' | ')}` : 'recent loot/pickup: none logged');
    return parts.join('; ');
}
