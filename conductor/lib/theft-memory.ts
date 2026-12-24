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
/** login.rs2 says it at each login, which starts every owner's time anew; a line that only dropped brings none. */
const LOGIN = 'Welcome to RuneScape.';
/** How often the record is brought up to date while somebody is robbed: the client keeps its last 50 messages. */
const WRITE_EVERY = 10;

/** What a process leaves the next one. */
export interface Thefts {
    /** Owner -> the tick of the client's clock his time runs from. */
    robbed: Partial<Record<StallOwner, number>>;
    /** The last message seen: a client that still shows it is the same one, its clock too, and shows any login since. */
    last: { tick: number; text: string } | null;
}

export interface TheftMemory {
    observe(s: BotWorldState): void;
    /** By the owner's name, in any case; false for anyone who minds no stall. */
    robbed(owner: string): boolean;
}

const systemMessages = (s: BotWorldState) => s.gameMessages.filter(m => m.type === 0 && m.tick <= s.tick);

export function theftMemory(
    before: Thefts = { robbed: {}, last: null },
    onChange: (kept: Thefts) => void = () => {},
): TheftMemory {
    const since = new Map(NAMES.flatMap(o => (before.robbed[o] === undefined ? [] : [[o, before.robbed[o]] as const])));
    let seen: BotWorldState | null = null;
    let writtenAt = 0;
    return {
        observe(s) {
            if (s === seen || !s.inGame) return;
            const said = systemMessages(s);
            const known = [...since].join();
            const login = said.filter(m => m.text === LOGIN).reduce((t, m) => Math.max(t, m.tick), -1);
            const sameClient = seen
                ? s.tick >= seen.tick
                : said.some(m => m.tick === before.last?.tick && m.text === before.last.text);
            // another client: when it logged in, or now if that is not to be seen any more
            for (const [o, from] of since)
                since.set(o, sameClient ? Math.max(from, login) : login < 0 ? s.tick : login);
            for (const o of NAMES) {
                const { loot, ticks } = OWNERS[o];
                for (const m of said) if (loot.test(m.text)) since.set(o, Math.max(since.get(o) ?? 0, m.tick, login));
                // the server forgets only with no window open, and starts anew at a login while it has not
                if (!s.modalOpen && s.tick - (since.get(o) ?? s.tick) > ticks + SLACK) since.delete(o);
            }
            seen = s;
            const changed = [...since].join() !== known;
            if (!changed && (!since.size || Math.abs(s.tick - writtenAt) < WRITE_EVERY)) return;
            writtenAt = s.tick;
            const last = said.reduce<Thefts['last']>((a, m) => (a && a.tick >= m.tick ? a : m), null);
            onChange({
                robbed: Object.fromEntries(since),
                last: last && { tick: last.tick, text: last.text },
            });
        },
        robbed: owner => [...since.keys()].some(o => o.toLowerCase() === owner.trim().toLowerCase()),
    };
}

type TheftFile = Record<string, Thefts | StallOwner[]>;

function readFile(path: string): TheftFile {
    try {
        const file: unknown = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
        return file && typeof file === 'object' ? (file as TheftFile) : {};
    } catch {
        return {};
    }
}
/** What `path` says of `server`; the first records were lists of names, whose time then starts anew. */
function readThefts(path: string, server: string): Thefts | undefined {
    const kept = readFile(path)[server];
    return Array.isArray(kept) ? { robbed: Object.fromEntries(kept.map(o => [o, 0])), last: null } : kept;
}

const memories = new WeakMap<object, TheftMemory>();
/** The thefts the live run on `sdk` knows of (`recordThefts`). */
export const theftsOf = (sdk: object): TheftMemory | undefined => memories.get(sdk);

/**
 * Follows the thefts on `sdk` for the life of the process, from what earlier ones left, and writes each change at once.
 * `states`: the same states in the ticks of the runs that observe them too (live.ts pinnedStates).
 */
export function recordThefts(
    sdk: object,
    states: { onStateUpdate(listener: (s: BotWorldState) => void): () => void },
    o: { path: string; server: string; warn(msg: string): void },
): void {
    const memory = theftMemory(readThefts(o.path, o.server), kept => {
        try {
            mkdirSync(dirname(o.path), { recursive: true });
            writeFileSync(`${o.path}.tmp`, JSON.stringify({ ...readFile(o.path), [o.server]: kept }));
            renameSync(`${o.path}.tmp`, o.path);
        } catch (e) {
            o.warn(`thefts not kept: ${errMessage(e)}`);
        }
    });
    states.onStateUpdate(s => memory.observe(s));
    memories.set(sdk, memory);
}
