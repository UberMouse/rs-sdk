// Combat's own memory of the NPCs whose attacks were refused: one refused several times over is passed over for another
// while there is one. The engine's rail (lib/refused.ts) ends the run when none of them will be fought.
import type { BotWorldState } from '../../../sdk/types';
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

export interface Refusals {
    /** The attack not yet judged: whom, and the messages and XP it went out on. */
    sent: { index: number; name: string; cursor: number; xp: number; tick: number; ammo: number } | null;
    /** NPC index -> refusals in a row, and the tick it is passed over until. */
    targets: Map<number, { times: number; until: number }>;
}

export const noRefusals = (): Refusals => ({ sent: null, targets: new Map() });

export function noteAttack(m: Refusals, s: BotWorldState, npc: { index: number; name: string }, ammo = 0) {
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
 * Judges the attack noted last: XP since clears its NPC, a refusal (the server's message, or `failed`, the op's own
 * word for it) counts against it. Returns the NPC's name when this refusal is the one that first reaches
 * TARGET_REFUSALS, else null.
 */
export function judgeAttack(m: Refusals, s: BotWorldState, failed = false): string | null {
    const sent = m.sent;
    if (!sent) return null;
    let passedOver: string | null = null;
    if (totalXp(s) > sent.xp) m.targets.delete(sent.index);
    else {
        const said = systemMessagesSince(s, sent.cursor).some(g => isRefusal(g.text));
        if (!failed && !said) return null;
        const times = (m.targets.get(sent.index)?.times ?? 0) + 1;
        m.targets.set(sent.index, { times, until: times >= TARGET_REFUSALS ? s.tick + REFUSED_AVOID_TICKS : 0 });
        if (times === TARGET_REFUSALS) passedOver = sent.name;
    }
    m.sent = null;
    return passedOver;
}

/** The log line for an NPC judgeAttack has just passed over. */
export const passedOverLine = (name: string) =>
    `${name} refused ${TARGET_REFUSALS} attacks: passing it over for ${REFUSED_AVOID_TICKS} ticks while there is another`;

/** `s` without the NPCs now passed over; one attacking the bot stays, as the server takes no other target then. */
export function withoutRefused(m: Refusals, s: BotWorldState): BotWorldState {
    const onMe = new Set(attackers(s).map(n => n.index));
    const nearbyNpcs = s.nearbyNpcs.filter(n => onMe.has(n.index) || (m.targets.get(n.index)?.until ?? 0) <= s.tick);
    return { ...s, nearbyNpcs };
}
