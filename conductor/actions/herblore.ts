// Not ported: sdk/actions.ts has no herblore method; closest upstream is useItemOnItem @ df3d8888a.
// Two ops, each one use with one effect, both of which the server does in the tick it handles the
// click (skill_herblore/scripts/herblore.rs2 `identify_herb` and `brew_potion`: no delay, no make menu,
// no Make-X). `cleanHerb` clicks the grimy herb's first option (Clean/Identify) and waits for that herb
// to leave the inventory. `brewPotion` uses one item on another and waits for the product to arrive.
// Unlike useItemOnItem, whose wait ends on any inventory change, they wait for the item they expect
// (the clean herb, the potion), and read the game's refusals: a Herblore level too low (a message,
// or the message box `mesbox` opens), a members-world refusal, and "Nothing interesting happens."
// for a pair that makes nothing. The items are told apart by obj id: every grimy herb is called "Herb"
// and every unfinished potion "Unfinished potion" in the server's obj configs.
import type { BotWorldState, InventoryItem } from '../../sdk/types';
import { type Op, wait } from '../core/op';
import { countItemId, findSkill, TICK_MS } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { messageCursor, NOTHING, refusalSince } from './messages';
import { trySend } from './send';
import { useOnItemAction } from './use';

/** The most one use takes to show: the server answers in the tick it handles the click, so this is only a ceiling (5 s). */
export const HERB_WAIT_TICKS = Math.ceil(5000 / TICK_MS);

const CLEAN_OPTION = /^(clean|identify)$/i;
/** identify.rs2: "You cannot identify this herb." / "You need a higher Herblore level." */
const CLEAN_TOO_LOW = /cannot identify this herb|need a higher herblore level/i;
/** brew_potion.rs2: "You need a Herblore level of at least N to make this potion." */
const BREW_TOO_LOW = /need (a )?herblore level|need level \d+ herblore/i;
const MEMBERS = /members'? (world|server)/i;
const NOT_SURE = /not sure what|shouldn't mix/i;

export type CleanResult =
    | { ok: true; xpGained: number }
    | Failure<'no-option' | 'level-too-low' | 'members' | 'send-failed' | 'timeout'>;

export type BrewResult =
    | { ok: true; xpGained: number }
    | Failure<'level-too-low' | 'members' | 'nothing-happened' | 'send-failed' | 'timeout'>;

const xpOf = (s: BotWorldState) => findSkill(s, 'Herblore')?.experience ?? 0;

/**
 * Cleans the grimy herb `herb` (its first Clean / Identify option) and waits until one of its kind has left the
 * inventory. `level-too-low` is the game's own refusal; the herb is still there then.
 */
export function* cleanHerb(ctx: ActionContext, herb: InventoryItem): Op<CleanResult> {
    const option = herb.optionsWithIndex.find(o => CLEAN_OPTION.test(o.text));
    if (!option) return { ok: false, reason: 'no-option', message: `No Clean option on ${herb.name}` };
    const before = ctx.state();
    const held = countItemId(before, herb.id);
    const xpBefore = xpOf(before);
    const cursor = messageCursor(before);
    const refusal = (s: BotWorldState) =>
        refusalSince(s, cursor, [
            { reason: 'level-too-low', pattern: CLEAN_TOO_LOW, dialogs: true },
            { reason: 'members', pattern: MEMBERS, dialogs: true },
        ]);
    const sent = yield* trySend({
        type: 'useInventoryItem',
        slot: herb.slot,
        optionIndex: option.opIndex,
        reason: `${option.text} ${herb.name}`,
    });
    if (!sent.ok) return sent;
    const w = yield* wait(`clean ${herb.name}`, s => countItemId(s, herb.id) < held || !!refusal(s), HERB_WAIT_TICKS);
    if (countItemId(w.state, herb.id) < held) return { ok: true, xpGained: xpOf(w.state) - xpBefore };
    return refusal(w.state) ?? { ok: false, reason: 'timeout', message: `Timed out cleaning ${herb.name}` };
}

/**
 * Uses `item` on `target` (a herb on a vial of water, a secondary on an unfinished potion) and waits until the
 * potion `productId` is one more than it was. `xpGained` is 0 for an unfinished potion, which pays none.
 */
export function* brewPotion(
    ctx: ActionContext,
    item: InventoryItem,
    target: InventoryItem,
    productId: number,
): Op<BrewResult> {
    const before = ctx.state();
    const made = countItemId(before, productId);
    const xpBefore = xpOf(before);
    const cursor = messageCursor(before);
    const refusal = (s: BotWorldState) =>
        refusalSince(s, cursor, [
            { reason: 'level-too-low', pattern: BREW_TOO_LOW, dialogs: true },
            { reason: 'members', pattern: MEMBERS, dialogs: true },
            { reason: 'nothing-happened', pattern: NOTHING },
            { reason: 'nothing-happened', pattern: NOT_SURE, dialogs: true },
        ]);
    const sent = yield* trySend(useOnItemAction(item, target));
    if (!sent.ok) return sent;
    const w = yield* wait(
        `brew ${item.name} + ${target.name}`,
        s => countItemId(s, productId) > made || !!refusal(s),
        HERB_WAIT_TICKS,
    );
    if (countItemId(w.state, productId) > made) return { ok: true, xpGained: xpOf(w.state) - xpBefore };
    return (
        refusal(w.state) ?? {
            ok: false,
            reason: 'timeout',
            message: `Timed out using ${item.name} on ${target.name}`,
        }
    );
}
