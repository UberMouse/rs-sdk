// Not ported: sdk/actions.ts has no spinning method; closest upstream is fletchLogs @ 4c2069cc0 (the make
// menu). The spinning wheel's Spin option (oploc2 in skill_crafting/scripts/spinning/spinning.rs2) opens a
// skill_multi2 menu, Wool and Flax with four buttons each (Make X, Make 10, Make 5 and the product's own
// Make 1), run by skill-menu.ts as `fletch`'s is. Unlike fletch it asks for a quantity: "Make X" and then the count dialog (the client waits for it, as it
// does for a bank's Withdraw-X), so one call spins a whole inventory of flax in the engine's queue
// (3 ticks to the first, 2 per item after). It then waits on Crafting XP until `amount` are spun or the
// queue stalls (a level-up dialog or an interruption ends it early; the XP so far is still `ok`).
// Flax is a members-only material (spinning.rs2 ^mes_members_feature).
import type { NearbyLoc } from '../../sdk/types';
import type { Op } from '../core/op';
import { countItems, TICK_MS } from '../lib/util';
import type { ActionContext, Failure, ReasonOf } from './context';
import { interactLoc } from './interact';
import { CANT_REACH } from './messages';
import { MENU_CLOSE_TICKS, skillMenu } from './skill-menu';

/** Ticks to wait for the menu: fletch's 5 s doubled, as the wait includes the walk up to the wheel. */
export const SPIN_MENU_TICKS = Math.ceil(10_000 / TICK_MS);
export const SPIN_CLOSE_TICKS = MENU_CLOSE_TICKS;
/** The first item's wait after the click: the 3-tick queue and the count dialog, with room for lag. */
export const SPIN_START_TICKS = 12;
/** Ticks a running batch may go without Crafting XP before it counts as ended early (the queue spins every 2 ticks). */
export const SPIN_STALL_TICKS = 6;
/** The option that opens the menu. */
export const SPIN_OPTION = /^spin/i;

/** What a wheel spins, by the menu's label: the material and the exact names of what goes in and comes out. */
export const SPINNABLES = {
    flax: { level: 10, input: /^flax$/i, output: 'Bow string' },
    wool: { level: 1, input: /^wool$/i, output: 'Ball of wool' },
} as const;
export type Spinnable = keyof typeof SPINNABLES;

/** Game messages the wheel answers with (spinning.rs2): too low a Crafting level, a free world, not a Fremennik. */
const TOO_LOW = /need (a )?(level|crafting level)/i;
const MEMBERS = /members/i;
const NOT_ALLOWED = /only fremenniks/i;
/** The skill menu's Make X button. */
const MAKE_X = /^make\s+x$/i;

export type SpinResult =
    | { ok: true; spun: number; xpGained: number }
    | Failure<
          | 'no-material'
          | 'cant-reach'
          | 'not-allowed'
          | 'members'
          | 'no-menu'
          | 'no-product'
          | 'level-too-low'
          | 'send-failed'
          | 'timeout'
      >;

/**
 * Takes the wheel's Spin option, picks `material` in the menu, asks for `amount` (default: every one held;
 * at most what is held) and waits until that many are spun or the queue stalls. `spun` counts what left
 * the inventory.
 */
export function* spin(ctx: ActionContext, wheel: NearbyLoc, material: Spinnable, amount?: number): Op<SpinResult> {
    const { input } = SPINNABLES[material];
    const s = ctx.state();
    const held = countItems(s, input);
    if (held === 0) return { ok: false, reason: 'no-material', message: `No ${material} in inventory` };
    const want = Math.min(amount ?? held, held);
    const r = yield* skillMenu<ReasonOf<SpinResult>>(ctx, s, {
        skill: 'Crafting',
        name: 'spinning',
        closeName: 'spinning menu',
        *open() {
            const sent = yield* interactLoc(wheel, SPIN_OPTION);
            if (sent.ok) return null;
            return {
                ok: false,
                reason: sent.reason === 'no-option' ? 'no-menu' : 'send-failed',
                message: sent.message,
            };
        },
        menuTicks: SPIN_MENU_TICKS,
        refusals: [
            { reason: 'cant-reach', pattern: CANT_REACH, message: `Cannot reach ${wheel.name}` },
            { reason: 'not-allowed', pattern: NOT_ALLOWED, dialogs: true },
            { reason: 'members', pattern: MEMBERS, dialogs: true },
        ],
        noMenu: 'Spinning menu did not open',
        product: material,
        button: want > 1 ? { name: 'Make X', pattern: MAKE_X } : undefined,
        clickReason: () => `spin ${material}${want > 1 ? ' (Make X)' : ''}`,
        count: want > 1 ? { value: want, reason: `spin ${want} ${material}` } : undefined,
        makeLabel: () => `spin ${material}`,
        makeTicks: SPIN_START_TICKS,
        makeRefusals: [
            { reason: 'level-too-low', pattern: TOO_LOW, dialogs: true },
            // spinning.rs2 opens the menu first and refuses flax on a free world only after the click.
            { reason: 'members', pattern: MEMBERS, dialogs: true },
        ],
        timeout: 'Spinning timed out',
        batch: { input, target: want, label: 'spin progress', stallTicks: SPIN_STALL_TICKS },
    });
    return r.ok ? { ok: true, spun: held - countItems(r.state, input), xpGained: r.xpGained } : r;
}
