// Ported from sdk/actions.ts castSpell @ 4c2069cc0
// NPC targets only (sendSpellOnNpc); the player path is not ported. Differences that change behaviour:
// the caller passes the NPC and the spell's component id; it does not walk first (the server's approach
// trigger closes to casting range itself); death and level-up dialogs are left to the guards; and the
// decision is made on the state the wait ended on. Evidence is Magic XP only: the engine gives a cast's
// XP before it rolls the hit (player_magic.rs2 pvm_spell_cast), so a splash still pays and upstream's
// "runes consumed" fallback is not needed (a staff-fed cast uses no runes but still pays XP).
import type { BotWorldState, NearbyNpc } from '../../sdk/types';
import { type Op, wait } from '../core/op';
import { findSkill, TICK_MS } from '../lib/util';
import { fightRefusal } from './attack';
import type { ActionContext, Failure } from './context';
import { cantReach, LOW_LEVEL, messageCursor, NO_RUNES, refusalSince } from './messages';
import { trySendTo } from './send';

/** bot.castSpell's default 3s wait for the cast's XP or the server's refusal, in ticks. */
export const CAST_WAIT_TICKS = Math.ceil(3000 / TICK_MS);
/** Ticks the server holds the next cast back after one (%action_delay = map_clock + 5). */
const CAST_DELAY_TICKS = 5;
/**
 * Ticks after the cast's XP shows before the next is sent: it then reaches the server on the first tick that may cast.
 * One sent earlier is queued by the server (player_magic.rs2 pvm_combat_spell_checks) and gains nothing, while the
 * loop's other sends (a bury, a pickup) or a prayer click (p_clearpendingaction) would drop it.
 */
export const CAST_RESEND_TICKS = CAST_DELAY_TICKS - 1;

type CastResult =
    | { ok: true; xpGained: number }
    | Failure<
          | 'no-runes'
          | 'level'
          | 'cant-reach'
          | 'under-attack'
          | 'others-fight'
          | 'target-gone'
          | 'send-failed'
          | 'timeout'
      >;

const magicXp = (s: BotWorldState) => findSkill(s, 'Magic')?.experience ?? 0;

/**
 * Casts the combat spell with component id `spell` on `npc` and waits until Magic XP is gained.
 * `no-runes` and `level` are the server's refusals ("You do not have enough Air Runes to cast this
 * spell.", "Your Magic level is not high enough for this spell."); `cant-reach` is the client finding no
 * route (nothing sent) or "I can't reach that!"; `under-attack` and `others-fight` are single-way combat's
 * refusals (actions/attack.ts); `target-gone` is the NPC leaving view first.
 */
export function* cast(
    ctx: ActionContext,
    npc: NearbyNpc,
    spell: number,
    spellName: string,
    waitTicks = CAST_WAIT_TICKS,
): Op<CastResult> {
    const before = ctx.state();
    const cursor = messageCursor(before);
    const xp0 = magicXp(before);

    const sent = yield* trySendTo({
        type: 'spellOnNpc',
        npcIndex: npc.index,
        spellComponent: spell,
        reason: `cast ${spellName} on ${npc.name}`,
    });
    if (!sent.ok) return sent;

    const visible = (s: BotWorldState) => s.nearbyNpcs.some(n => n.index === npc.index);
    const refusal = (s: BotWorldState) =>
        refusalSince(s, cursor, [
            { reason: 'no-runes', pattern: NO_RUNES },
            { reason: 'level', pattern: LOW_LEVEL },
            cantReach(npc.name),
        ]);
    const w = yield* wait(
        `cast ${spellName} on ${npc.name}`,
        s => magicXp(s) > xp0 || !!refusal(s) || !!fightRefusal(s, cursor) || !visible(s),
        waitTicks,
    );
    const gained = magicXp(w.state) - xp0;
    if (gained > 0) return { ok: true, xpGained: gained };
    const no = refusal(w.state);
    if (no) return no;
    const fought = fightRefusal(w.state, cursor);
    if (fought) return { ok: false, ...fought };
    if (!visible(w.state))
        return { ok: false, reason: 'target-gone', message: `${npc.name} disappeared before the cast landed` };
    return { ok: false, reason: 'timeout', message: `Timeout waiting for ${spellName} on ${npc.name}` };
}
