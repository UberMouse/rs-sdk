// Ported from sdk/actions.ts fletchLogs @ 4c2069cc0
// Unlike bot.fletchLogs it takes the logs as an exact-name pattern (upstream cuts the first item
// named like logs), needs an item named exactly Knife (upstream's /knife/i also matches throwing
// knives), and answers its own make menu as an explicit step: wait for the menu, click the product,
// wait for the XP. Other dialogs (a level-up, the "you need a Fletching level" box) are the dialog
// guard's, so a level-up mid-fletch is cleared while the op still gets its menu (the flow, and why the
// op owns the menu: skill-menu.ts). It has no branch for a make-X interface as upstream does: this
// game's fletching menus are dialogs (skill_multi), never an interface. A shop or bank hiding the
// inventory is the SDK's refusal of the send (`send-failed`), not a separate check.
// Unlike upstream it can also click the Make 5 / Make 10 button in the product's button group, and
// then waits on observed Fletching XP until the batch is cut or stalls (FLETCH_STALL_TICKS without XP).
import type { Op } from '../core/op';
import { countItems, TICK_MS } from '../lib/util';
import type { ActionContext, Failure, ReasonOf } from './context';
import { MENU_CLOSE_TICKS, skillMenu } from './skill-menu';

/** bot.fletchLogs's 5s wait for the make menu to open, in ticks. */
export const FLETCH_MENU_TICKS = Math.ceil(5000 / TICK_MS);
export const FLETCH_CLOSE_TICKS = MENU_CLOSE_TICKS;
/** bot.fletchLogs's 30 one-tick attempts for the XP after the product is clicked. */
export const FLETCH_MAKE_TICKS = 30;
/**
 * Ticks a running batch may go without Fletching XP before it counts as ended early. The server cuts
 * one log every 2 ticks (`process_fletch_logs` sets `%action_delay` to map_clock + 2); a level-up
 * dialog or an interruption stops the queue, and this is how long the op waits to be sure of it.
 */
export const FLETCH_STALL_TICKS = 6;
/** Logs per click the make menu offers: its Make 1 (the product's own button), Make 5 and Make 10. */
export type FletchBatch = 1 | 5 | 10;

const KNIFE = /^knife$/i;
/** Upstream's game-message check, and this game's level box ("You need a Fletching level of at least 5 ..."). */
const TOO_LOW = /need a higher|level to|need a fletching level/i;
/**
 * Fletching is members-only. The server's refusal (^mes_members_fletching in skill_fletching/scripts:
 * "You need to be on a members' world to gain experience in Fletching.") and the client's own ("To use
 * this item please login to a members' server.") both name the members world or server.
 */
const MEMBERS = /members'? (world|server)/i;

export type FletchResult =
    | { ok: true; xpGained: number; product: string }
    | Failure<
          'no-knife' | 'no-logs' | 'members' | 'no-menu' | 'no-product' | 'level-too-low' | 'send-failed' | 'timeout'
      >;

const BATCH_BUTTON: Record<5 | 10, RegExp> = { 5: /^make 5$/i, 10: /^make 10$/i };

/**
 * Uses a knife on the first inventory item matching `logs`, picks `product` in the make menu by its
 * label ("arrow shaft", "short bow", "oak long"; omitted, the first product), and waits for Fletching
 * XP. One call makes one batch: `batch` logs' worth (default 1: 15 shafts, or one bow). A batch of 5 or
 * 10 clicks the menu's "Make 5" / "Make 10" button in the product's group and waits, on Fletching XP,
 * until that many logs (or all there are) are cut, or no XP comes for FLETCH_STALL_TICKS (a level-up
 * or interruption ended it early; the XP so far is still `ok`). `xpGained` is the whole batch's.
 * `members` is the free-world refusal.
 */
export function* fletch(ctx: ActionContext, logs: RegExp, product?: string, batch: FletchBatch = 1): Op<FletchResult> {
    const s = ctx.state();
    const knife = s.inventory.find(i => KNIFE.test(i.name));
    if (!knife) return { ok: false, reason: 'no-knife', message: 'No knife in inventory' };
    const item = s.inventory.find(i => logs.test(i.name));
    if (!item) return { ok: false, reason: 'no-logs', message: 'No logs in inventory' };
    const r = yield* skillMenu<ReasonOf<FletchResult>>(ctx, s, {
        skill: 'Fletching',
        name: 'fletching',
        open: {
            type: 'useItemOnItem',
            sourceSlot: knife.slot,
            targetSlot: item.slot,
            reason: `use ${knife.name} on ${item.name}`,
        },
        menuTicks: FLETCH_MENU_TICKS,
        refusals: [{ reason: 'members', pattern: MEMBERS }],
        overMenu: true,
        noMenu: 'Fletching dialog did not open',
        product,
        button: batch === 1 ? undefined : { name: `Make ${batch}`, pattern: BATCH_BUTTON[batch] },
        clickReason: chosen => (batch === 1 ? `fletch ${chosen}` : `fletch ${chosen} x${batch}`),
        makeLabel: chosen => `fletch ${chosen}`,
        makeTicks: FLETCH_MAKE_TICKS,
        makeRefusals: [
            { reason: 'level-too-low', pattern: TOO_LOW, dialogs: true, message: 'Fletching level too low' },
        ],
        timeout: 'Fletching timed out',
        batch: {
            input: logs,
            target: Math.min(batch, countItems(s, logs)),
            label: 'fletch batch progress',
            stallTicks: FLETCH_STALL_TICKS,
        },
    });
    return r.ok ? { ok: true, xpGained: r.xpGained, product: r.chosen } : r;
}
