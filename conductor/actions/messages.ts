// What an op reads to tell how the server answered: game messages and dialog pages that arrived
// after it acted. A cursor taken before the send separates them from what was already on screen.
import type { BotWorldState } from '../../sdk/types';
import type { Failure } from './context';

/** GameMessage.type for system/game messages (sdk/types.ts): a player's chat is never taken as one. */
export const GAME_MESSAGE_SYSTEM = 0;

interface Observed {
    tick: number;
    /** The client's publication revision; newer than any cursor taken before it arrived. */
    observationId?: number;
}

const position = (m: Observed) => m.observationId ?? m.tick;

/** A cursor past every game message and dialog page `state` holds. */
export function messageCursor(state: BotWorldState): number {
    let max = 0;
    for (const m of [...state.gameMessages, ...state.recentDialogs]) max = Math.max(max, position(m));
    return max;
}

/** The first game message after `cursor` that matches `pattern`, or null. */
export function messageSince(state: BotWorldState, cursor: number, pattern: RegExp): string | null {
    return state.gameMessages.find(m => position(m) > cursor && pattern.test(m.text))?.text ?? null;
}

/** The game messages after `cursor`, oldest first, with the tick each arrived on. */
export function messagesSince(state: BotWorldState, cursor: number): { text: string; tick: number }[] {
    return state.gameMessages.filter(m => position(m) > cursor).map(m => ({ text: m.text, tick: m.tick }));
}

/** `state` without the game messages that are not the server's own (a player's chat). */
export const systemOnly = (state: BotWorldState): BotWorldState => ({
    ...state,
    gameMessages: state.gameMessages.filter(m => m.type === GAME_MESSAGE_SYSTEM),
});

/** messagesSince over the system messages only. */
export const systemMessagesSince = (state: BotWorldState, cursor: number) => messagesSince(systemOnly(state), cursor);

/** The first dialog page after `cursor` that `keep` accepts, as one line, or null. */
function pageSince(state: BotWorldState, cursor: number, keep: (lines: string[]) => boolean): string | null {
    const page = state.recentDialogs.find(d => position(d) > cursor && keep(d.text));
    return page ? page.text.join(' ') : null;
}

/** The first dialog page after `cursor` with a line matching `pattern` (any page without one), as one line, or null. */
export function dialogSince(state: BotWorldState, cursor: number, pattern?: RegExp): string | null {
    return pageSince(state, cursor, lines => !pattern || lines.some(line => pattern.test(line)));
}

/** What the game said after `cursor` matching `pattern`: a game message, else a dialog page. */
export const saidSince = (state: BotWorldState, cursor: number, pattern: RegExp): string | null =>
    messageSince(state, cursor, pattern) ?? dialogSince(state, cursor, pattern);

/** A level-up page ("Congratulations, you just advanced a Woodcutting level."), colour tags allowed in front. */
const LEVEL_UP_PAGE = /^(@[a-z0-9]+@)*\s*congratulations, you /i;

/**
 * The first dialog page after `cursor` that is not a level-up (a message box, an NPC line), as one line, or
 * null: a skill level gained during the wait says nothing about the interaction.
 */
export function dialogPageSince(state: BotWorldState, cursor: number): string | null {
    return pageSince(state, cursor, lines => !LEVEL_UP_PAGE.test(lines.join(' ')));
}

/** The server's refusal when a target cannot be walked to. */
export const CANT_REACH = /can't reach|cannot reach/i;

/**
 * One way the game turns an op down: a game message matching `pattern` (`dialogs`: a dialog page too, or `only` one) is
 * failure `reason`, with `message` or else the game's words.
 */
export type Refusal<R extends string> = { reason: R; pattern: RegExp; dialogs?: boolean | 'only'; message?: string };

/** The first of `refusals` the game gave after `cursor`, in their order, as the op's failure. */
export function refusalSince<R extends string>(
    state: BotWorldState,
    cursor: number,
    refusals: readonly Refusal<R>[],
): Failure<R> | null {
    for (const r of refusals) {
        const text =
            (r.dialogs === 'only' ? null : messageSince(state, cursor, r.pattern)) ??
            (r.dialogs ? dialogSince(state, cursor, r.pattern) : null);
        if (text) return { ok: false, reason: r.reason, message: r.message ?? text };
    }
    return null;
}

/** The refusal of `name` out of reach, for a table of them. */
export const cantReach = (name: string) =>
    ({ reason: 'cant-reach', pattern: CANT_REACH, message: `Cannot reach ${name}` }) as const;

/** A use the game has no script for. */
export const NOTHING = /nothing interesting happens/i;
/** The pack is full. */
export const NO_SPACE = /inventory space|inventory.*full/i;

/** A spell's refusals, whatever it is cast on. */
export const NO_RUNES = /do not have enough|don't have enough/i;
export const LOW_LEVEL = /magic level is not high enough/i;
