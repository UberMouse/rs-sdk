// The refused-action rail: a run whose clicks the server keeps refusing ends by itself. The engine feeds it every
// state (lib/engine/watch.ts) and ends the run `failed`, code `refused`, once one refusal has arrived REFUSED_LIMIT times
// with no XP and no inventory change in between. Only messages that say "no" count, so a method's ordinary repeats
// (a failed pickpocket, a fishing cast, a depleted rock, "I'm already under attack!", which clears by itself) never do.
import type { BotWorldState } from '../../sdk/types';
import { messageCursor, systemMessagesSince, systemOnly } from '../actions/messages';
import { LOST_GIVE_UP_TICKS } from './lost';
import { totalXp } from './util';

/** Arrivals of one refusal, with nothing gained or spent between them, that end the run. */
export const REFUSED_LIMIT = 20;

/** The server's wordings for "that action did nothing": no route, not allowed, someone else's, locked, missing a need. */
const REFUSAL =
    /\bcan'?t\b|\bcannot\b|no reason to|haven't any reason|you don't need to|someone else is|another player is|\blocked\b|doesn't seem to open|won't open|you need (a|an|to|level)\b|you have not earned|too full|nothing interesting happens/i;
/** Somebody else has it: no fault of the bot's until it has lasted LOST_GIVE_UP_TICKS (lib/lost.ts). */
const TAKEN = /someone else is|another player is/i;
/** A refusal by its words that clears by itself: a click during a stun. */
const PASSING = /stunned/i;

/** The reason of a run ended `refused` says it was over something another player had. */
export const isTaken = (reason: string): boolean => TAKEN.test(reason);

export const isRefusal = (text: string): boolean => REFUSAL.test(text) && !PASSING.test(text);

export interface Refused {
    message: string;
    times: number;
}

const gained = (s: BotWorldState): string => `${totalXp(s)}|${s.inventory.map(i => `${i.id}x${i.count}`).join(',')}`;

/**
 * Counts each refusal's system messages from the states of one run; `initial` is the state it starts on, whose
 * messages are not the run's. Returns the refusal that reached the limit, or null.
 */
export function refusedRail(initial: BotWorldState, limit = REFUSED_LIMIT) {
    let cursor = messageCursor(initial);
    let tick = initial.tick;
    let mark = gained(initial);
    const counts = new Map<string, { times: number; since: number }>();
    return (s: BotWorldState): Refused | null => {
        // A client restart counts ticks and message revisions afresh.
        if (s.tick < tick) {
            cursor = messageCursor(s);
            counts.clear();
        }
        tick = s.tick;
        const now = gained(s);
        if (now !== mark) {
            mark = now;
            counts.clear();
        }
        // A player's chat is never a refusal.
        const fresh = systemMessagesSince(s, cursor);
        cursor = Math.max(cursor, messageCursor(systemOnly(s)));
        for (const { text } of fresh) {
            if (!isRefusal(text)) continue;
            const c = counts.get(text) ?? { times: 0, since: s.tick };
            c.times++;
            counts.set(text, c);
            if (c.times >= limit && (!TAKEN.test(text) || s.tick - c.since >= LOST_GIVE_UP_TICKS))
                return { message: text, times: c.times };
        }
        return null;
    };
}
