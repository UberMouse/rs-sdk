// Not ported: sdk/actions.ts has no cooking method; closest upstream is useItemOnLoc @ 4c2069cc0.
// The animation starts a tick before the raw item is swapped for a cooked or burnt one, which is why
// useItemOnLoc's own evidence (an animation, a changed inventory) is not enough. This revision (289)
// has no cook-all menu: the engine's attempt_cook_item cooks exactly one item per use.
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { type Op, wait } from '../core/op';
import { countItems, findSkill, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { cantReach, messageCursor, refusalSince } from './messages';
import { trySend } from './send';
import { useOnLocAction } from './use';

/** Wait for one cook: a walk up to the source (the client's own pathing), the arrival delay and the cook's delay. */
const COOK_WAIT_MS = 12_000;
export const COOK_WAIT_TICKS = Math.ceil(COOK_WAIT_MS / TICK_MS);

/** The game's level box ("You need a Cooking level of 15 to cook trout.") */
const TOO_LOW = /need a cooking level/i;
const MEMBERS = /members'? (world|server)/i;
const CANT_COOK = /can't cook that|cannot cook that|already cooked|already marinated/i;
/** The refusals of a source this account may not use: the Cook's quest-gated range, the Fremennik fires. */
const NOT_ALLOWED = /who said you could use that|only members of the fremennik/i;

type CookResult =
    | { ok: true; burnt: boolean; xpGained: number }
    | Failure<
          | 'no-raw'
          | 'level-too-low'
          | 'members'
          | 'cant-cook'
          | 'not-allowed'
          | 'cant-reach'
          | 'send-failed'
          | 'timeout'
      >;

const xpOf = (s: BotWorldState) => findSkill(s, 'Cooking')?.experience ?? 0;

/**
 * Uses the first inventory item matching `raw` on `source` and waits for the result: `ok` with `burnt`
 * false and the XP when it cooked, `burnt` true when the item burnt (it is gone and no XP came; a burn
 * is a normal result at low levels, not a failure). The other reasons mean the item was not cooked.
 * `level-too-low` is the game's own refusal, so it covers a food the task's tables do not know.
 */
export function* cook(ctx: ActionContext, raw: RegExp, source: NearbyLoc): Op<CookResult> {
    const s = ctx.state();
    const item = s.inventory.find(i => raw.test(i.name));
    if (!item) return { ok: false, reason: 'no-raw', message: 'No raw food in inventory' };
    const rawBefore = countItems(s, raw);
    const xpBefore = xpOf(s);
    const cursor = messageCursor(s);

    const sent = yield* trySend({
        ...useOnLocAction(item, source),
        reason: `cook ${item.name} on ${source.name}`,
    });
    if (!sent.ok) return sent;
    const refusal = (st: BotWorldState) =>
        refusalSince(st, cursor, [
            { reason: 'level-too-low', pattern: TOO_LOW, dialogs: true },
            { reason: 'members', pattern: MEMBERS, dialogs: true },
            { reason: 'cant-cook', pattern: CANT_COOK, dialogs: true },
            { reason: 'not-allowed', pattern: NOT_ALLOWED, dialogs: true },
            cantReach(source.name),
        ]);
    const w = yield* wait(`cook ${item.name}`, st => countItems(st, raw) < rawBefore || !!refusal(st), COOK_WAIT_TICKS);
    if (countItems(w.state, raw) < rawBefore) {
        const xpGained = xpOf(w.state) - xpBefore;
        return { ok: true, burnt: xpGained <= 0, xpGained: Math.max(0, xpGained) };
    }
    return (
        refusal(w.state) ?? {
            ok: false,
            reason: 'timeout',
            message: `Timed out cooking ${item.name} on ${source.name}`,
        }
    );
}
