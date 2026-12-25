// When the server lets a bot log out, and the button that does it.
import type { BotWorldState } from '../../../sdk/types';

/** The logout tab's button (server/content/pack/interface.pack `logout:try_logout`). */
export const LOGOUT_COMPONENT = 2458;
/**
 * Ticks after a hit from which the server takes a logout (`p_preventlogout(.., 16)`, set on the tick of the damage). A press
 * is handled the tick after the state it is made on, so this leaves one to spare: a refused one is waited out all over again.
 */
export const LOGOUT_COMBAT_TICKS = 16;
/** Ticks a pressed logout button is given to take the bot out before it is pressed again. */
export const LOGOUT_WAIT_TICKS = 5;
/** Ticks past the budget a bot to be left is waited on to log out: the last hit's refusal, then the press. */
export const LOGOUT_OVERTIME_TICKS = LOGOUT_COMBAT_TICKS + LOGOUT_WAIT_TICKS;

/** The server's refusal of the logout button (server/content login_logout/logout.rs2). */
const LOGOUT_REFUSED = /can't log out until 10 seconds after the end of combat/i;

/**
 * The tick of the last blow the server holds a logout for, -1 for none seen: the last hit, or the last refused press (a
 * splashed spell refuses it and leaves no hit).
 */
export const lastBlow = (s: BotWorldState): number =>
    Math.max(
        s.player?.combat.lastDamageTick ?? -1,
        ...s.gameMessages.filter(m => m.type === 0 && m.tick <= s.tick && LOGOUT_REFUSED.test(m.text)).map(m => m.tick),
    );

/** Whether the server would take a logout: no blow lately, whatever the client's combat flag still says. */
export const quiet = (s: BotWorldState): boolean => {
    const at = lastBlow(s);
    return at < 0 || s.tick - at >= LOGOUT_COMBAT_TICKS;
};
