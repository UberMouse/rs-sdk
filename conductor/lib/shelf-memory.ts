// The shelves of the shops as last seen open, for a plan's `v.shelf`: how many units, how long ago, and how fast they came
// back between two visits, which other players decide as much as the shop's own rate. Kept between processes in
// conductor/runs/<bot>/shelves.json, by server. A count says what a shelf held, never what it holds: a plan sizes its coins
// and picks its shop by it, the shop task reads the shelf itself.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from './env';
import { errMessage, TICK_MS } from './util';

export const shelfRecordPath = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot, 'shelves.json');

/** One line of a shop as last seen. */
interface Look {
    count: number;
    /** The client's tick, and the wall clock in ms: a new client counts its ticks from 0 again. */
    tick: number;
    at: number;
    /** What came back between the visit before and this one. */
    back?: { units: number; ticks: number };
}
/** Shop title -> item name in lower case -> look. */
export type Looks = Map<string, Map<string, Look>>;

/** What `PlanView.shelf` tells of a line. */
export interface ShelfSeen {
    count: number;
    /** Ticks since. */
    ago: number;
    /** Ticks a unit took to come back between the last two visits, net of what others bought; Infinity where none did. */
    each?: number;
}

export interface ShelfMemory {
    observe(s: BotWorldState): void;
    seen(title: string, item: string, tick: number): ShelfSeen | undefined;
}

/** Visits closer together than this say nothing of the rate. */
const FAR_ENOUGH_TICKS = 30;

export function shelfMemory(
    looks: Looks = new Map(),
    now: () => number = Date.now,
    onClose: (looks: Looks) => void = () => {},
): ShelfMemory {
    let open = '';
    let last: BotWorldState | null = null;
    const since = (l: Look, tick: number) =>
        tick >= l.tick ? tick - l.tick : Math.max(0, Math.round((now() - l.at) / TICK_MS));
    return {
        observe(s) {
            if (s === last) return;
            last = s;
            const { isOpen, title, shopItems } = s.shop;
            if (!isOpen) {
                if (open) onClose(looks);
                open = '';
                return;
            }
            // the list may come a tick after the shop
            if (!shopItems.length) return;
            const first = open !== title;
            open = title;
            const lines = looks.get(title) ?? new Map<string, Look>();
            looks.set(title, lines);
            for (const i of shopItems) {
                const name = i.name.toLowerCase();
                const was = lines.get(name);
                const ticks = was && first ? since(was, s.tick) : 0;
                const back =
                    was && ticks >= FAR_ENOUGH_TICKS ? { units: Math.max(0, i.count - was.count), ticks } : was?.back;
                lines.set(name, { count: i.count, tick: s.tick, at: now(), ...(back && { back }) });
            }
        },
        seen(title, item, tick) {
            const l = looks.get(title)?.get(item.trim().toLowerCase());
            if (!l) return undefined;
            return {
                count: l.count,
                ago: since(l, tick),
                ...(l.back && { each: l.back.units ? l.back.ticks / l.back.units : Infinity }),
            };
        },
    };
}

type ShelfFile = Record<string, Record<string, Record<string, Look>>>;

function readFile(path: string): ShelfFile {
    try {
        const file: unknown = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
        return file && typeof file === 'object' ? (file as ShelfFile) : {};
    } catch {
        return {};
    }
}

const memories = new WeakMap<object, ShelfMemory>();
/** The shelves the live run on `sdk` has seen (`recordShelves`). */
export const shelvesOf = (sdk: object): ShelfMemory | undefined => memories.get(sdk);

/** What the shelves are read from. */
interface States {
    onStateUpdate(listener: (s: BotWorldState) => void): () => void;
}

/**
 * Follows the shelves on `sdk` for the life of the process, from what earlier ones saw, and writes them as a shop shuts.
 * `states`: the same states in the ticks of the runs that ask (live.ts pinnedStates).
 */
export function recordShelves(
    sdk: object,
    states: States,
    o: { path: string; server: string; warn(msg: string): void },
): void {
    const looks: Looks = new Map(
        Object.entries(readFile(o.path)[o.server] ?? {}).map(([title, lines]) => [
            title,
            new Map(Object.entries(lines)),
        ]),
    );
    const memory = shelfMemory(looks, Date.now, seen => {
        try {
            const here = Object.fromEntries([...seen].map(([title, lines]) => [title, Object.fromEntries(lines)]));
            mkdirSync(dirname(o.path), { recursive: true });
            writeFileSync(`${o.path}.tmp`, JSON.stringify({ ...readFile(o.path), [o.server]: here }));
            renameSync(`${o.path}.tmp`, o.path);
        } catch (e) {
            o.warn(`shelves not kept: ${errMessage(e)}`);
        }
    });
    states.onStateUpdate(s => memory.observe(s));
    memories.set(sdk, memory);
}
