// What a run's walks remember from one to the next. A run is one ctx: every walk of a task's steps, a bank or travel loop.
import type { ActionContext } from '../context';
import type { TeleportName } from '../teleport';
import type { Tile } from '../../lib/connectors';

export type SpellRefusal = 'level' | 'not-learnt' | 'no-runes' | 'refused';

/** Runes a fetched cast (fetchHop) took from a bank: what the pack held of each before, until they are spent or put back. */
export interface Unspent {
    stand: Tile;
    runes: { id: number; name: string; count: number; before: number }[];
}

/** How near a run's walks to one target have come (progress.ts noProgress). */
export interface Progress {
    key: string;
    /** The plane the best distance was taken on, and the best chebyshev distance to the target on it. */
    plane: string;
    best: number;
    bestTick: number;
    lastTick: number;
    tried: string[];
}

export interface RunMemory {
    /**
     * The moves given up on (by moveKey, with the reason): the game refused them, the bot fell off them MAX_FALLS times,
     * nothing moved the bot, or their stand cannot be walked to. The next walk step does not plan through them again.
     */
    avoid: Map<string, string>;
    /**
     * Those of `avoid` whose stand the bot stuck on the walk to: where it stood then, and whether they were planned again.
     * What it stuck at may be behind it, or gone, once it stands elsewhere.
     */
    stuck: Map<string, { name: string; at: Tile; again: boolean }>;
    /** The moves whose loc stayed in place while every click on it was discarded, on one walk: a second is enough. */
    stayed: Set<string>;
    /** The walks in a row each teleport did nothing on, without a word. */
    silent: Map<TeleportName, number>;
    /** The teleports the server refused, why, and how what it refused them for read then (learned.ts spellStanding). */
    lacking: Map<TeleportName, { why: SpellRefusal; read: string }>;
    /** The banks at which a fetched cast failed, by stand tile, and the tick until which they are left out. */
    shunned: Map<string, number>;
    /** The hops made since a walk last arrived, as `name from -> to` (or `name failed: reason`), newest last. */
    hops: string[];
    progress?: Progress;
    /** Kept so that a walk cut off between the bank and the cast leaves the next one its runes to see to. */
    unspent?: Unspent;
    /** The target of the walks that name no level, with the level they settled on (walk.ts settledLevel). */
    settled?: Tile;
}

const memories = new WeakMap<object, RunMemory>();

export function runMemory(ctx: ActionContext): RunMemory {
    let m = memories.get(ctx);
    if (!m) {
        m = {
            avoid: new Map(),
            stuck: new Map(),
            stayed: new Set(),
            silent: new Map(),
            lacking: new Map(),
            shunned: new Map(),
            hops: [],
        };
        memories.set(ctx, m);
    }
    return m;
}
