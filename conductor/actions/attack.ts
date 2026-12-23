// Ported from sdk/actions.ts attack @ 4c2069cc0
// NPC targets only (attackNpcEntity); the PvP path is not ported.
import type { BotWorldState, NearbyNpc } from '../../sdk/types';
import { type Op, send, wait } from '../core/op';
import { TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { CANT_REACH, messageCursor, messageSince } from './messages';

/** bot.attack's default 5s wait for the fight to start or the server's refusal, in ticks. */
export const ATTACK_WAIT_TICKS = Math.ceil(5000 / TICK_MS);
/** The option that attacks an NPC. */
export const ATTACK_OPTION = /attack/i;

/**
 * The two refusals of single-way combat (player_combat.rs2). `under-attack` is the bot's own case: something else hit it
 * within the last 8 ticks, and until that is dead or gone the server takes no other target. `others-fight` is another
 * player's: he hit the NPC, or it him, within the last 8 ticks.
 */
export const UNDER_ATTACK = /already under attack/i;
export const OTHERS_FIGHT = /someone else is (already )?fighting/i;
/** Ticks after a hit that its fight locks the server's single-way combat. */
export const COMBAT_LOCK_TICKS = 8;

/** The single-way refusal since `cursor`, or null. */
export function fightRefusal(
    s: BotWorldState,
    cursor: number,
): { reason: 'under-attack' | 'others-fight'; message: string } | null {
    const mine = messageSince(s, cursor, UNDER_ATTACK);
    if (mine) return { reason: 'under-attack', message: mine };
    const theirs = messageSince(s, cursor, OTHERS_FIGHT);
    return theirs ? { reason: 'others-fight', message: theirs } : null;
}

export type AttackResult =
    | { ok: true }
    | Failure<'no-option' | 'cant-reach' | 'under-attack' | 'others-fight' | 'target-gone' | 'send-failed' | 'timeout'>;

/**
 * Attacks `npc` and waits until the fight with it has started: the bot targets it in combat (it
 * survives the tick the NPC dies, so a one-hit kill counts). A refusal beats that evidence, unlike upstream: the server
 * turns the bot to its target before it handles the attack (World.ts processPlayers), so a refused one shows both on one
 * tick (in the recordings nearly every refused attack did). A target still to be walked to counts as started by the facing alone, and
 * its refusal comes later: the caller reads that one. `cant-reach` is the client finding no route (nothing sent) or
 * the server's "I can't reach that!"; `under-attack` and `others-fight` are fightRefusal's; `target-gone` is the NPC
 * leaving view (killed by someone else, despawned) before the fight started.
 */
export function* attack(ctx: ActionContext, npc: NearbyNpc): Op<AttackResult> {
    const option = npc.optionsWithIndex.find(o => ATTACK_OPTION.test(o.text));
    if (!option) return { ok: false, reason: 'no-option', message: `No attack option on ${npc.name}` };
    const before = ctx.state();
    const cursor = messageCursor(before);

    const sent = yield* send({
        type: 'interactNpc',
        npcIndex: npc.index,
        optionIndex: option.opIndex,
        reason: `${option.text} ${npc.name}`,
    });
    if (!sent.success)
        return {
            ok: false,
            reason: sent.reason === 'cant_reach' ? 'cant-reach' : 'send-failed',
            message: sent.message,
        };

    // Facing is the evidence: the collector's inCombat is true whenever the bot targets something, and a
    // landing hit keeps the facing alive through the tick the NPC dies. Another player's hit on the NPC
    // does not make the bot face it.
    const engaged = (s: BotWorldState) => {
        const combat = s.player?.combat;
        return combat?.targetType === 'npc' && combat.targetIndex === npc.index;
    };
    const visible = (s: BotWorldState) => s.nearbyNpcs.some(n => n.index === npc.index);
    const cantReach = (s: BotWorldState) => messageSince(s, cursor, CANT_REACH);
    const refused = (s: BotWorldState) => fightRefusal(s, cursor);

    const w = yield* wait(
        `attack ${npc.name}`,
        s => engaged(s) || !visible(s) || !!cantReach(s) || !!refused(s),
        ATTACK_WAIT_TICKS,
    );
    if (cantReach(w.state)) return { ok: false, reason: 'cant-reach', message: `Cannot reach ${npc.name}` };
    const no = refused(w.state);
    if (no) return { ok: false, ...no };
    if (engaged(w.state)) return { ok: true };
    if (!visible(w.state))
        return {
            ok: false,
            reason: 'target-gone',
            message: `${npc.name} disappeared before combat was observed`,
        };
    return { ok: false, reason: 'timeout', message: `Timeout waiting to attack ${npc.name}` };
}
