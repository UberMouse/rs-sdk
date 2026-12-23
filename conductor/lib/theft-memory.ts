// The market owners who still remember the bot as a thief, for a plan's `v.robbed`: one who is talked to or traded with then
// sets every guard within 5 tiles on it (stall_owner_alert_guards, stealing.rs2). The client is not told of it, so the
// thefts are read from their messages, and kept between processes in conductor/runs/<bot>/thefts.json, by server.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from './env';
import { errMessage } from './util';

export const theftRecordPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'thefts.json');

/** The owners of the East Ardougne market: how long each remembers (stealing.constant), and what a theft of his says. */
const OWNERS = {
    Baker: { ticks: 1500, loot: /^You steal (a cake|some bread|a chocolate slice)\./ },
    'Silver merchant': { ticks: 1000, loot: /^You steal some silver\./ },
    'Silk merchant': { ticks: 1000, loot: /^You steal a piece of silk\./ },
    'Fur trader': { ticks: 1000, loot: /^You steal a piece of fur\./ },
    'Spice seller': { ticks: 600, loot: /^You steal some spice\./ },
    'Gem merchant': { ticks: 1000, loot: /^You steal an Uncut \w+\./i },
} as const;
export type StallOwner = keyof typeof OWNERS;
const NAMES = Object.keys(OWNERS) as StallOwner[];
/** The queue that forgets a theft runs a few ticks late behind a delay. */
const SLACK = 20;

export interface TheftMemory {
    observe(s: BotWorldState): void;
    /** By the owner's name, in any case; false for anyone who minds no stall. */
    robbed(owner: string): boolean;
}

/**
 * `before`: whom an earlier process left robbed. The server starts the time anew at each login, and a process cannot tell
 * whether there was one since: theirs runs in full from its first state.
 */
export function theftMemory(
    before: readonly StallOwner[] = [],
    onChange: (robbed: StallOwner[]) => void = () => {},
): TheftMemory {
    /** Owner -> the tick his time runs from; null until the first state. */
    const since = new Map<StallOwner, number | null>(before.map(o => [o, null]));
    let last: BotWorldState | null = null;
    let away = true;
    return {
        observe(s) {
            if (s === last) return;
            if (!s.inGame) {
                away = true;
                return;
            }
            const login = away || (last !== null && s.tick < last.tick);
            last = s;
            away = false;
            const known = [...since.keys()].join();
            if (login) for (const o of since.keys()) since.set(o, s.tick);
            for (const o of NAMES) {
                const { loot, ticks } = OWNERS[o];
                for (const m of s.gameMessages)
                    if (m.type === 0 && m.tick <= s.tick && loot.test(m.text))
                        since.set(o, Math.max(since.get(o) ?? m.tick, m.tick));
                const from = since.get(o);
                if (typeof from === 'number' && s.tick - from > ticks + SLACK) since.delete(o);
            }
            if ([...since.keys()].join() !== known) onChange([...since.keys()]);
        },
        robbed: owner => [...since.keys()].some(o => o.toLowerCase() === owner.trim().toLowerCase()),
    };
}

function readFile(path: string): Record<string, StallOwner[]> {
    try {
        const file: unknown = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
        return file && typeof file === 'object' ? (file as Record<string, StallOwner[]>) : {};
    } catch {
        return {};
    }
}

const memories = new WeakMap<object, TheftMemory>();
/** The thefts the live run on `sdk` knows of (`recordThefts`). */
export const theftsOf = (sdk: object): TheftMemory | undefined => memories.get(sdk);

/** Follows the thefts on `sdk` for the life of the process, from what earlier ones left, and writes each change at once. */
export function recordThefts(
    sdk: { onStateUpdate(listener: (s: BotWorldState) => void): () => void },
    o: { path: string; server: string; warn(msg: string): void },
): void {
    const before = readFile(o.path)[o.server] ?? [];
    const memory = theftMemory(
        NAMES.filter(n => before.includes(n)),
        robbed => {
            try {
                mkdirSync(dirname(o.path), { recursive: true });
                writeFileSync(`${o.path}.tmp`, JSON.stringify({ ...readFile(o.path), [o.server]: robbed }));
                renameSync(`${o.path}.tmp`, o.path);
            } catch (e) {
                o.warn(`thefts not kept: ${errMessage(e)}`);
            }
        },
    );
    sdk.onStateUpdate(s => memory.observe(s));
    memories.set(sdk, memory);
}
