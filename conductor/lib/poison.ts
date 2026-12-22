// Poison as the game messages show it: the client publishes no poison state (server skill_combat/scripts/poison.rs2).
// "You have been poisoned!" is printed only when the player was not poisoned already, a stronger or repeated poison
// says nothing, and nothing says when it wears off. A death (death.rs2 `clear_poison`) and an antipoison drink end it.
import type { BotWorldState } from '../../sdk/types';
import { facingPlayer } from './threat';

/** GameMessage.type for system/game messages (sdk/types.ts): a player's chat is never taken as one. */
export const GAME_MESSAGE_SYSTEM = 0;
export const POISONED_MESSAGE = /you have been poisoned/i;
export const ANTIPOISON_MESSAGE = /you drink some of your antipoison/i;
export const DEATH_MESSAGE = /oh dear,? you are dead/i;
/**
 * How long a poison counts after its last evidence: a severity of 36 (cave crawlers, the strongest the slayer spots
 * hold) hits every 30 ticks and loses one severity each time (poison.rs2).
 */
export const POISON_LASTS_TICKS = 36 * 30;
/** Ticks between a poison's hits (poison.rs2 `set_poison_timer`), and the slack on what the states show of it. */
export const POISON_HIT_TICKS = 30;
export const POISON_HIT_SLACK_TICKS = 2;
/** A hit at most this old is fresh: who faces the bot now is who did when it landed. */
export const FRESH_HIT_TICKS = 2;

/** The tick of the newest system message matching `re`, or -1. */
export const lastSystemMessage = (messages: BotWorldState['gameMessages'], re: RegExp): number =>
    Math.max(-1, ...messages.filter(m => m.type === GAME_MESSAGE_SYSTEM && re.test(m.text)).map(m => m.tick));

/**
 * The tick of the last evidence of a poison no death or antipoison has ended, or null: the newest poisoning message,
 * or `seen` from earlier states (safeSpotTracker, which also renews it from the poison's hits).
 */
export function poisonedAt(s: BotWorldState, seen: number | null = null): number | null {
    const at = Math.max(seen ?? -1, lastSystemMessage(s.gameMessages, POISONED_MESSAGE));
    if (at < 0) return null;
    const ended = Math.max(
        lastSystemMessage(s.gameMessages, ANTIPOISON_MESSAGE),
        lastSystemMessage(s.gameMessages, DEATH_MESSAGE),
    );
    return ended >= at ? null : at;
}

/** Poisoned: evidence of it within POISON_LASTS_TICKS. */
export function isPoisoned(s: BotWorldState, seen: number | null = null): boolean {
    const at = poisonedAt(s, seen);
    return at !== null && s.tick - at <= POISON_LASTS_TICKS;
}

/**
 * No NPC faces a player and a poisoning is still in the messages: a recent hit, and the combat flag with it, is the
 * poison's and no fight. However old the message is: the poison may still tick and is not announced again, and with
 * nothing facing the bot there is nothing to fight anyway.
 */
export const poisonOnly = (s: BotWorldState): boolean => facingPlayer(s).length === 0 && poisonedAt(s) !== null;

/**
 * Keeps the poisoning message in the states of one bot after the client's buffer has scrolled past it: the buffer
 * holds 50 messages, a fight fills it with refusals, and without the message a poison's hits read as an attack (a
 * walk or bank refused until the bot dies). Feed it every state in order. The message goes back in front of the
 * others with its own tick, so readers need no memory of their own. Dropped on an antipoison, a death, or
 * POISON_LASTS_TICKS with no hit at all.
 */
export function poisonPin(): (s: BotWorldState) => BotWorldState {
    let pinned: BotWorldState['gameMessages'][number] | null = null;
    let evidence = -1;
    return s => {
        for (const m of s.gameMessages)
            if (m.type === GAME_MESSAGE_SYSTEM && POISONED_MESSAGE.test(m.text) && (!pinned || m.tick > pinned.tick))
                pinned = m;
        if (!pinned) return s;
        const ended = Math.max(
            lastSystemMessage(s.gameMessages, ANTIPOISON_MESSAGE),
            lastSystemMessage(s.gameMessages, DEATH_MESSAGE),
        );
        evidence = Math.max(evidence, pinned.tick, s.player?.combat.lastDamageTick ?? -1);
        // A tick behind the pin is another login's clock.
        if (ended >= pinned.tick || s.tick < pinned.tick || s.tick - evidence > POISON_LASTS_TICKS) {
            pinned = null;
            evidence = -1;
            return s;
        }
        const held = s.gameMessages.some(m => m.tick === pinned!.tick && POISONED_MESSAGE.test(m.text));
        return held ? s : { ...s, gameMessages: [pinned, ...s.gameMessages] };
    };
}
