// Ported from sdk/actions.ts pickpocketNpc @ 3b2be2bc2
import type { BotWorldState, NearbyNpc } from '../../sdk/types';
import { type Op, send, wait } from '../core/op';
import type { ActionContext, Failure } from './context';
import { CANT_REACH, messageCursor, messageSince } from './messages';

/** The option that picks an NPC's pocket. */
export const PICKPOCKET_OPTION = /^pickpocket$/i;
/**
 * How long the server gets to print "You attempt to pick ..." (2.4 s) while the bot stands still. The op is sent to an
 * NPC at any distance: the client routes to it and the server follows it (Player.processInteraction repaths to a
 * pathing target and tries the op again after the move), so the wait runs on while the bot is still moving.
 */
export const PICKPOCKET_ACK_TICKS = 6;
/** The most the wait for the attempt takes in all, however long the bot keeps moving after a fleeing NPC. */
export const PICKPOCKET_APPROACH_TICKS = 20;
/**
 * Standing still this long after a send with no attempt message, the op is sent once more. An op the server drops
 * gets no message, and one that took mostly answers on the next tick (3 ticks in one recording, just after a door
 * opened); a second send while the first is running is refused (the player is delayed), so an early one is harmless. An op the server holds (`%action_delay` ahead, after an eat) is silent too:
 * sending it again only replaces the same interaction.
 */
export const PICKPOCKET_RESEND_TICKS = 2;
/** After the attempt message, how long the result message gets to land (the script's p_delay is a tick or two). */
export const PICKPOCKET_RESOLVE_TICKS = 10;
/**
 * A caught attempt stuns the bot for this many ticks (`stun_ticks` in
 * skill_thieving/configs/pickpocking/pickpocket.dbrow, for every target but the Hero, whose is longer: the
 * thieving task's table has each); an op sent inside the stun is dropped without a message.
 */
export const STUN_TICKS = 8;
/**
 * Extra ticks a caller waits past the NPC's stun ticks, counted from the tick it saw the fail message: the
 * script sets the stun two ticks after that message, so it ends on fail+2+stun, and an op sent on tick
 * fail+stun+1 runs on that tick.
 */
export const STUN_MARGIN_TICKS = 1;
/**
 * How long a success waits for its XP. On the default publish the state shows it one tick after the message
 * (lib/state-lag.ts), so the wait costs a tick a success there; under LITE_PUBLISH=tick-end message and XP are one
 * state and it returns at once. A caller's `until` on the level or coins is then judged before the next send.
 */
export const PICKPOCKET_XP_TICKS = 1;

const ATTEMPT = /you attempt to pick/i;
const CAUGHT = /you've been stunned|you fail to pick/i;
const PICKED = /you pick the .+pocket/i;
const IN_COMBAT = /can't pickpocket during combat/i;
/** Somebody else killed it before the attempt ran. */
const DEAD = /too late, they're dead/i;

export type PickpocketResult =
    | { ok: true; outcome: 'success' }
    | { ok: true; outcome: 'caught' }
    | Failure<'no-option' | 'send-failed' | 'cant-reach' | 'in-combat' | 'target-gone' | 'not-started' | 'timeout'>;

/**
 * Picks `npc`'s pocket once and waits for the result: the "You pick ..." message is a success, the fail
 * message a caught attempt. Upstream decides success on XP, but the XP can reach the state a tick after the
 * message (lib/state-lag.ts), so a next attempt sent on the message would read the previous attempt's late XP as its
 * own success. A success is read on the message too, then waits up to PICKPOCKET_XP_TICKS for the XP, so that a stop
 * on the new level or coins cuts in before the caller sends again. `in-combat` is the server's refusal within 8 ticks
 * of any combat; `not-started` is no sign the
 * op ran within PICKPOCKET_ACK_TICKS of the bot standing still (stunned, mid-action, a modal open) or within
 * PICKPOCKET_APPROACH_TICKS in all (the NPC not caught up with).
 */
export function* pickpocket(ctx: ActionContext, npc: NearbyNpc): Op<PickpocketResult> {
    const option = npc.optionsWithIndex.find(o => PICKPOCKET_OPTION.test(o.text));
    if (!option) return { ok: false, reason: 'no-option', message: `No Pickpocket option on ${npc.name}` };
    const before = ctx.state();
    const xpBefore = thievingXp(before);
    const cursor = messageCursor(before);

    const click = {
        type: 'interactNpc' as const,
        npcIndex: npc.index,
        optionIndex: option.opIndex,
        reason: `${option.text} ${npc.name}`,
    };
    const sent = yield* send(click);
    if (!sent.success)
        return {
            ok: false,
            reason: sent.reason === 'cant_reach' ? 'cant-reach' : 'send-failed',
            message: sent.message,
        };

    const picked = (s: BotWorldState) => !!messageSince(s, cursor, PICKED);
    const caught = (s: BotWorldState) => !!messageSince(s, cursor, CAUGHT);
    const cantReach = (s: BotWorldState) => !!messageSince(s, cursor, CANT_REACH);
    const combat = (s: BotWorldState) => !!messageSince(s, cursor, IN_COMBAT);
    const dead = (s: BotWorldState) => !!messageSince(s, cursor, DEAD);
    const attempted = (s: BotWorldState) => !!messageSince(s, cursor, ATTEMPT);
    const visible = (s: BotWorldState) => s.nearbyNpcs.some(n => n.index === npc.index);

    const decided = (s: BotWorldState): PickpocketResult | null => {
        if (picked(s)) return { ok: true, outcome: 'success' };
        if (caught(s)) return { ok: true, outcome: 'caught' };
        if (cantReach(s)) return { ok: false, reason: 'cant-reach', message: `Cannot reach ${npc.name}` };
        if (combat(s))
            return { ok: false, reason: 'in-combat', message: `Cannot pickpocket ${npc.name} during combat` };
        if (dead(s)) return { ok: false, reason: 'target-gone', message: `${npc.name} died before the attempt` };
        return null;
    };
    let movedAt = before.tick;
    let at = before.player;
    /** Ticks the bot has stood where it is, as of `s`. */
    const stoodStill = (s: BotWorldState) => {
        if (s.player && (s.player.worldX !== at?.worldX || s.player.worldZ !== at?.worldZ)) {
            movedAt = s.tick;
            at = s.player;
        }
        return s.tick - movedAt;
    };
    let resent = false;
    const stop = (s: BotWorldState) =>
        !!decided(s) ||
        attempted(s) ||
        !visible(s) ||
        stoodStill(s) >= (resent ? PICKPOCKET_ACK_TICKS : PICKPOCKET_RESEND_TICKS);

    let acked = yield* wait(`pickpocket ${npc.name}`, stop, PICKPOCKET_APPROACH_TICKS);
    const left = before.tick + PICKPOCKET_APPROACH_TICKS - acked.state.tick;
    if (!decided(acked.state) && !attempted(acked.state) && visible(acked.state) && left > 0) {
        resent = true;
        yield* send(click);
        acked = yield* wait(`pickpocket ${npc.name}`, stop, left);
    }
    const early = decided(acked.state);
    if (early) return yield* withXp(early, xpBefore);
    if (!attempted(acked.state)) {
        if (!visible(acked.state))
            return { ok: false, reason: 'target-gone', message: `${npc.name} left view before the attempt` };
        return {
            ok: false,
            reason: 'not-started',
            message: `Pickpocket never started on ${npc.name} (no attempt message in ${acked.state.tick - before.tick} ticks)`,
        };
    }
    const resolved = yield* wait(`pickpocket result ${npc.name}`, s => !!decided(s), PICKPOCKET_RESOLVE_TICKS);
    const result = decided(resolved.state);
    if (result) return yield* withXp(result, xpBefore);
    return {
        ok: false,
        reason: 'timeout',
        message: `Pickpocket on ${npc.name} neither paid nor stunned within ${PICKPOCKET_RESOLVE_TICKS} ticks`,
    };
}

const thievingXp = (s: BotWorldState) => s.skills.find(k => k.name === 'Thieving')?.experience ?? 0;

/** `result`, after the XP of a success has been published. */
function* withXp(result: PickpocketResult, xpBefore: number): Op<PickpocketResult> {
    if (result.ok && result.outcome === 'success')
        yield* wait('pickpocket xp', s => thievingXp(s) > xpBefore, PICKPOCKET_XP_TICKS);
    return result;
}
