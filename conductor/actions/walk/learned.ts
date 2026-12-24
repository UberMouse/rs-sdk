// What a walk learns on its way, and what the run gave up on: the moves, spells and bank objs it plans without.
import type { BotWorldState } from '../../../sdk/types';
import { actName } from '../../../wiki/world/reach';
import { questProgress } from '../../lib/quests';
import { countItems, findSkill } from '../../lib/util';
import { sameTile, type Tile } from '../../lib/connectors';
import { log, type Op } from '../../core/op';
import type { Hop, Move } from '../../lib/walk-graph';
import type { ActionContext, CastRule, WalkSpells } from '../context';
import { type TeleportName, TELEPORTS } from '../teleport';
import { runMemory, type SpellRefusal } from './run-memory';

/**
 * What a walk knows on its way. Per walk: what it came in by (`met`), the moves it passed up for now (`skipped`:
 * a target out of sight, an item missing, a send that failed, the gnome gate), the bank objs not there (`absent`)
 * and the rolls fallen. Per run: `avoid`, the moves given up on for good, with the reason.
 */
export interface Learned {
    met: Set<string>;
    /** The run's hard give-ups (by moveKey) and why; shared by all the walks of the run. */
    avoid: Map<string, string>;
    /** Moves given up on for this walk only, by moveKey: a transient failure that a later walk may not meet. */
    skipped: Set<string>;
    absent: Set<string>;
    /** The failed rolls of each move (by moveKey) that cross() did not try again. */
    falls: Map<string, number>;
    /** Whether the walk may cast: its own WalkOptions.spells, else the route's leave (ActionContext.walkSpells). */
    spells: CastRule | WalkSpells | undefined;
    /** The teleport the way just planned leaves out for want of its runes: the spell and the run ticks it would save. */
    dry?: { spell: TeleportName; saves: number };
    /** `dry` was logged: once a walk. */
    saidDry?: boolean;
    /** A bank's runes for a cast were not taken, or not spent: this walk goes for none again (later ones: RunMemory.shunned). */
    noFetch?: boolean;
    /** The last hop that failed, for the message when no way is left. */
    failed?: string;
    /** A hop's stand the walk could not walk to: with no way left on the plane, the walk falls back to walkOnPlane. */
    unreached?: boolean;
}

/** What a walk has learned as it starts: the caller's tokens and the moves the run gave up on. */
export const newLearned = (ctx: ActionContext, met: Iterable<string>, spells: Learned['spells']): Learned => ({
    met: new Set(met),
    spells,
    avoid: avoidedFor(ctx),
    skipped: new Set(),
    absent: new Set(),
    falls: new Map(),
});

/** A move's key: its act on its tile, and its source line. */
export const moveKey = (m: Move) => `${actName(m)} ${m.at.level},${m.at.x},${m.at.z} ${m.source}`;

export const spellKey = (name: string) => `spell ${name}`;

/** What a hop is, for logs and messages. */
export function hopName(h: Exclude<Hop, { kind: 'door' }>): string {
    if (h.kind === 'climb') return `${h.connector.name} at (${h.connector.stand.x}, ${h.connector.stand.z})`;
    if (h.kind === 'bank') return `the bank at (${h.stand.x}, ${h.stand.z})`;
    if (h.kind === 'spell') return TELEPORTS[h.spell].name;
    return `${actName(h.move)} at (${h.move.at.x}, ${h.move.at.z})`;
}

/**
 * Gives up on a move for the rest of the run (`why` kept for the walks that find no way without it) or a bank detour
 * for the rest of the walk: the move avoided, the detour's objs absent.
 */
export function giveUp(h: Extract<Hop, { kind: 'cross' | 'bank' | 'spell' }>, rec: Learned, why: string): void {
    if (h.kind === 'cross') rec.avoid.set(moveKey(h.move), why);
    else if (h.kind === 'spell') rec.avoid.set(spellKey(h.spell), why);
    else for (const w of h.withdraw) rec.absent.add(w.obj);
}

/** Notes a way given up on because the bot stuck on the walk to it, for `retryStuck`. */
export function noteStuck(ctx: ActionContext, h: Extract<Hop, { kind: 'cross' }>): void {
    const { stuck } = runMemory(ctx);
    const p = ctx.state().player;
    const key = moveKey(h.move);
    if (p && !stuck.has(key))
        stuck.set(key, { name: hopName(h), at: { level: p.level, x: p.worldX, z: p.worldZ }, again: false });
}

/** Lets the walk plan again, once a run, by each way it stuck on the walk to, now that the bot stands elsewhere. */
export function* retryStuck(ctx: ActionContext, rec: Learned, here: Tile): Op<void> {
    for (const [key, stuck] of runMemory(ctx).stuck) {
        if (stuck.again || sameTile(stuck.at, here)) continue;
        stuck.again = true;
        rec.avoid.delete(key);
        yield* log(`walk: planning by the ${stuck.name} again, from (${here.x}, ${here.z})`);
    }
}

/** The run's give-ups, which every walk of it plans without; a refused spell is back once what it lacked reads differently. */
function avoidedFor(ctx: ActionContext): Map<string, string> {
    const { avoid, lacking } = runMemory(ctx);
    for (const [name, then] of lacking)
        if (spellStanding(ctx.state(), name, then.why) !== then.read) {
            lacking.delete(name);
            avoid.delete(spellKey(name));
        }
    return avoid;
}

/** The quests a spell asks of the account beyond its level (teleport.rs2), by their ids in lib/quests.ts. */
// Ardougne and Watchtower also need the read-scroll stage in teleport.rs2 (30 and 14), one past the quest tab's complete
// (29 and 13): an account between them is planned a cast the game refuses, which spellHop gives up on at no runes lost.
export const SPELL_QUESTS: Partial<Record<TeleportName, string>> = {
    ardougne: 'elena',
    watchtower: 'itwatchtower',
    trollheim: 'eadgar',
};

/** The scrolls that teach the Ardougne and Watchtower teleports, used up as they are read. */
const TELEPORT_SCROLLS = /^(A magic scroll|Spell scroll)$/i;

/**
 * What a refused spell waits for, as the state shows it: its runes; for a refusal of the place (a random event's room, a
 * minigame) another map square; else the Magic level, the quest in the quest tab and its scroll in the pack. Any change is
 * worth another look: a cast refused again costs a tick or two.
 */
export function spellStanding(s: BotWorldState, name: TeleportName, why: SpellRefusal): string {
    if (why === 'no-runes') return TELEPORTS[name].runes.map(r => countItems(s, r.rune)).join(' ');
    if (why === 'refused') {
        const p = s.player;
        return p ? `${p.level} ${p.worldX >> 6} ${p.worldZ >> 6}` : '';
    }
    const quest = SPELL_QUESTS[name];
    return [
        findSkill(s, 'Magic')?.level,
        quest && questProgress(s, quest),
        quest && countItems(s, TELEPORT_SCROLLS),
    ].join(' ');
}
