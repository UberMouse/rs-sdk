// When the server lets a bot log out, and the button that does it.
import type { BotWorldState } from '../../../sdk/types';
import { POISON_MAX_HIT } from '../poison';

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

/** Ticks from a press the server did not take to the next, once it has refused one for a blow nobody saw. */
export const LOGOUT_RETRY_TICKS = 4;
/** Ticks a press is given where more is to be done: a refused one's next, or a bite that is due. */
export const RETRY_WAIT_TICKS = 2;

/**
 * The blows the server holds a logout for, and the presses it did not take, from the states of one epilogue. Refused, a press costs
 * nothing: the server only forgets it (World.ts processLogouts), and the button stops no walk and no bite. It says so once for each
 * blow; the presses after that go unanswered until it takes one.
 */
export class LogoutWatch {
    private before: BotWorldState | null = null;
    private fellAt = -1;
    private pressedAt = -Infinity;

    /** `poisoned`: a small fall in HP may be the poison's, which holds no logout. */
    constructor(private readonly poisoned: (s: BotWorldState) => boolean) {}

    /** Shown every state, each as often as one likes. */
    observe(s: BotWorldState): void {
        const { before } = this;
        if (before && s.tick <= before.tick) return;
        this.before = s;
        if (!before?.player || !s.player) return;
        const fall = before.player.hp - s.player.hp;
        // Hitpoints lifted over the full ones wear off one at a time.
        const wearsOff = before.player.hp > before.player.maxHp ? 1 : 0;
        if (fall > (this.poisoned(s) ? POISON_MAX_HIT : wearsOff)) this.fellAt = s.tick;
    }

    /** The tick of the last blow seen, -1 for none: a hit the client recorded, or a fall in HP, as it misses one while its four splats are up. */
    blow(s: BotWorldState): number {
        this.observe(s);
        return Math.max(s.player?.combat.lastDamageTick ?? -1, this.fellAt);
    }

    /** The tick of the last sign that the server holds a logout: a blow or a refusal. -1 for none. */
    held(s: BotWorldState): number {
        return Math.max(this.blow(s), refusedAt(s));
    }

    /** The tick from which a press is worth it. After a refusal the blow is one nobody saw, at any time since: tried every few ticks. */
    nextPress(s: BotWorldState): number {
        const blow = this.blow(s);
        const free = blow < 0 ? -1 : blow + LOGOUT_COMBAT_TICKS;
        return this.refusedLately(s) ? Math.max(free, this.pressedAt + LOGOUT_RETRY_TICKS) : free;
    }

    /** Whether the server would take a logout, as far as is known: whatever the client's combat flag still says. */
    quiet(s: BotWorldState): boolean {
        return s.tick >= this.nextPress(s);
    }

    /** A press is made in `s`; returns the ticks to wait for it. */
    press(s: BotWorldState): number {
        const again = this.refusedLately(s);
        this.pressedAt = s.tick;
        return again ? RETRY_WAIT_TICKS : LOGOUT_WAIT_TICKS;
    }

    /** The last press came to nothing, and no blow or refusal says why. */
    unanswered(s: BotWorldState): boolean {
        return this.held(s) < this.pressedAt && !this.refusedLately(s);
    }

    /** The server may still hold the logout for the blow it last refused one for. */
    private refusedLately(s: BotWorldState): boolean {
        const at = refusedAt(s);
        return at >= 0 && s.tick - at < LOGOUT_COMBAT_TICKS;
    }
}

const refusedAt = (s: BotWorldState): number =>
    Math.max(
        -1,
        ...s.gameMessages.filter(m => m.type === 0 && m.tick <= s.tick && LOGOUT_REFUSED.test(m.text)).map(m => m.tick),
    );
