// Combat's own memory of the NPCs whose attacks were refused: one refused several times over is passed over for another
// while there is one. The engine's rail (lib/refused.ts) ends the run when none of them will be fought.
import type { BotWorldState } from '../../../sdk/types';
import { COMBAT_LOCK_TICKS, fightRefusal } from '../../actions/attack';
import { messageCursor, systemMessagesSince } from '../../actions/messages';
import { attackers } from '../../lib/interrupts';
import { isRefusal } from '../../lib/refused';
import { totalXp } from '../../lib/util';

/** Refused attacks in a row on one NPC that make the pick pass it over. */
export const TARGET_REFUSALS = 3;
/** Ticks it is then passed over for. */
export const REFUSED_AVOID_TICKS = 100;

/** Ticks after an attack over a fence with no arrow gone: something stands in the shot's way, and the server only waits. */
export const SHOT_BLOCKED_TICKS = 8;
/** Ticks the NPC is then passed over for: it wanders, and the next look may be clear. */
export const BLOCKED_AVOID_TICKS = 15;

/** A quest's monster that came for another player (viking_thorvald.rs2): it will not be the bot's while it lasts. */
const NOT_YOURS = /that is not your (opponent|enemy)/i;

export interface Refusals {
    /** The attack not yet judged: whom, and the messages and XP it went out on. */
    sent: { index: number; name: string; cursor: number; xp: number; tick: number; ammo: number; gone?: true } | null;
    /** The NPC single-way combat refused last, until the next attack: the client may go on showing it as the target. */
    refusedFight: { index: number; xp: number } | null;
    /**
     * "I'm already under attack!" in a row, and the last one's tick. One alone is mostly the last kill, whose death the
     * server has not run yet; from the second on something else is hitting the bot (`lockedOut`).
     */
    underAttack: { times: number; tick: number };
    /** Total XP at the last attack that came to nothing. XP since, auto-retaliate's too, starts the counts again. */
    missXp: number | null;
    /** NPC index -> refusals in a row, and the tick it is passed over until. */
    targets: Map<number, { times: number; until: number }>;
}

export const noRefusals = (): Refusals => ({
    sent: null,
    refusedFight: null,
    underAttack: { times: 0, tick: -Infinity },
    missXp: null,
    targets: new Map(),
});

export function noteAttack(m: Refusals, s: BotWorldState, npc: { index: number; name: string }, ammo = 0) {
    m.refusedFight = null;
    m.sent = { index: npc.index, name: npc.name, cursor: messageCursor(s), xp: totalXp(s), tick: s.tick, ammo };
}

/** The attack noted last has fired nothing for SHOT_BLOCKED_TICKS (`ammo`: the arrows left now). XP says nothing: the last kill's lands after the next attack. */
export const shotBlocked = (m: Refusals, s: BotWorldState, ammo: number): boolean =>
    m.sent !== null && s.tick - m.sent.tick >= SHOT_BLOCKED_TICKS && ammo >= m.sent.ammo;

/**
 * Passes over the NPC of a blocked shot for a while. The attack stays noted: with no other target yet the shot goes on
 * reading as blocked, so the one that respawns next is taken at once.
 */
export function passOverBlocked(m: Refusals, s: BotWorldState) {
    if (m.sent) m.targets.set(m.sent.index, { times: 0, until: s.tick + BLOCKED_AVOID_TICKS });
}

/**
 * What became of the attack noted last: `gained` (XP since), `lost` (another player's fight, or his kill: the NPC is gone
 * or dead with no XP for the bot), `under-attack` (the bot's own fight with something else) or `refused` (any other no).
 */
export interface Verdict {
    kind: 'gained' | 'lost' | 'under-attack' | 'refused';
    message: string;
    /** The NPC this refusal makes the pick pass over: the one that first reaches TARGET_REFUSALS. */
    passedOver?: string;
}

/** The attack noted last was paid, and NPC `index` has refused none since. */
export const paidLast = (m: Refusals, index: number): boolean => !m.sent && !m.refusedFight && !m.targets.has(index);

/**
 * Judges the attack noted last, once; null while nothing is known of it. XP since clears its NPC; a refusal (the
 * server's message, or `failed`, the op's own word for it) counts against it, but for `under-attack`, which says nothing
 * of the NPC.
 */
export function judgeAttack(m: Refusals, s: BotWorldState, failed = false): Verdict | null {
    const sent = m.sent;
    if (!sent) return null;
    if (totalXp(s) > sent.xp) {
        m.targets.delete(sent.index);
        m.underAttack.times = 0;
        m.sent = null;
        return { kind: 'gained', message: '' };
    }
    const fight = fightRefusal(s, sent.cursor);
    if (fight) m.refusedFight = { index: sent.index, xp: sent.xp };
    if (fight?.reason === 'under-attack') {
        m.underAttack = { times: lockFresh(m, s) ? m.underAttack.times + 1 : 1, tick: s.tick };
        m.sent = null;
        return { kind: 'under-attack', message: fight.message };
    }
    const said = systemMessagesSince(s, sent.cursor).find(g => isRefusal(g.text) || NOT_YOURS.test(g.text))?.text;
    if (!failed && !said) {
        const npc = s.nearbyNpcs.find(n => n.index === sent.index);
        if (sent.gone || (npc && npc.hp !== 0)) return null;
        // Still noted: a blocked shot goes on reading as one (passOverBlocked).
        sent.gone = true;
        return { kind: 'lost', message: `${sent.name} was gone before the bot hit it` };
    }
    const times = (m.targets.get(sent.index)?.times ?? 0) + 1;
    const until = said && NOT_YOURS.test(said) ? Infinity : times >= TARGET_REFUSALS ? s.tick + REFUSED_AVOID_TICKS : 0;
    m.targets.set(sent.index, { times, until });
    m.sent = null;
    return {
        kind: fight ? 'lost' : 'refused',
        message: said ?? `Cannot reach ${sent.name}`,
        ...(times === TARGET_REFUSALS && { passedOver: sent.name }),
    };
}

/** The last "already under attack" is no older than the lock it speaks of. */
const lockFresh = (m: Refusals, s: BotWorldState) => s.tick - m.underAttack.tick <= COMBAT_LOCK_TICKS;

/** Something else is hitting the bot, and the server refuses it every other target. */
export const lockedOut = (m: Refusals, s: BotWorldState): boolean => m.underAttack.times > 1 && lockFresh(m, s);

/** The log line for an NPC judgeAttack has just passed over. */
export const passedOverLine = (name: string) =>
    `${name} refused ${TARGET_REFUSALS} attacks: passing it over for ${REFUSED_AVOID_TICKS} ticks while there is another`;

/** `s` without the NPCs that are another player's alone: not attacked again, even with no other about. */
export const withoutTheirs = (m: Refusals, s: BotWorldState): BotWorldState => ({
    ...s,
    nearbyNpcs: s.nearbyNpcs.filter(n => !theirs(m, n)),
});
export const theirs = (m: Refusals, { index }: { index: number }): boolean => m.targets.get(index)?.until === Infinity;

/** `s` without the NPCs now passed over; one attacking the bot stays, as the server takes no other target then. */
export function withoutRefused(m: Refusals, s: BotWorldState): BotWorldState {
    const onMe = new Set(attackers(s).map(n => n.index));
    const nearbyNpcs = s.nearbyNpcs.filter(n => onMe.has(n.index) || (m.targets.get(n.index)?.until ?? 0) <= s.tick);
    return { ...s, nearbyNpcs };
}
