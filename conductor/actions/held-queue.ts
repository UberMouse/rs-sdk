// Not ported: sdk/actions.ts has no held-item queue method; closest upstream is useItemOnLoc @ d898a7f39.
// Item actions the server does in the tick it handles the click, with no delay and no menu (identifying a herb, a herb
// into water, a secondary into an unfinished potion, a string on a bow, feathers on shafts), sent a few together
// instead of one op waiting for each: about one use a tick. A HeldQueue is worked in two places: while the bot runs
// (walk/doors.ts `awaitLeg` steps the run's `ActionContext.carry` on every tick of a leg, where they cost no
// ticks: learnings/walking.md) and standing still (`workQueue`).
//
// What to do next is read from the inventory each time, never from a list of what is left, so a missed send is only
// sent again, and a guard's eat or a level-up between two sends changes nothing. No item can be lost: the server
// checks both slots before it runs the script, and a use that no longer fits its slots does nothing.
//
// The server drops the bot's pending loc or NPC interaction on every one of these sends (OpHeldUHandler's
// clearPendingAction) but keeps its walk, so a queue is stepped only on a walk's own legs, never while a door, a bank
// booth or an NPC is being reached, and never under an open dialog or modal, which the send would close or be refused by.
import type { BotAction, BotWorldState, InventoryItem } from '../../sdk/types';
import { log, type Op, send, wait } from '../core/op';
import { findSkill } from '../lib/util';
import type { ActionContext } from './context';

/**
 * One kind of action: `use` on `on`, or with no `on` the first Clean or Identify option of `use`. Plain data, by obj id
 * (a strung and an unstrung bow share a name, as all grimy herbs do), so a run's recording holds it.
 */
export interface HeldRecipe {
    /** What it makes, for the logs. */
    label: string;
    use: number;
    on?: number;
    skill: string;
    /** The level (as boosted or drained now, which is what the scripts read) it needs; below it the recipe waits. */
    level: number;
    /** How many of each input one use takes from a stack (15 feathers and shafts); default 1. */
    per?: number;
    /** `use` is a tool the action does not consume (a pestle and mortar): one serves every use of a round. */
    tool?: boolean;
}

/**
 * Uses sent a round, all on one tick. The next round waits for the inventory to change, usually 2 ticks after the sends,
 * so the queue gets about one use a tick, standing or walking (200 ms ticks; 400 ms untested). The server itself took
 * two a tick for every kind measured; five is its cap on a player's packets a tick, which the walk's own sends share
 * (learnings/walking.md).
 */
export const HELD_PER_ROUND = 2;
/**
 * Ticks the inventory gets to show the last sends before they count as missed: the server handles them on its next
 * tick, and the state usually shows that a tick later.
 */
export const HELD_LAND_TICKS = 3;
/** Rounds of sends in a row that changed nothing after which the queue stops: the game is refusing them. */
export const HELD_MISS_LIMIT = 3;
/**
 * Ticks `workQueue` stands with the inventory unchanged (a screen that stays open) before it stops the queue. Not a
 * cap on the whole work: a stack of thousands of arrow parts takes hundreds of ticks. Under every user's watchdog window.
 */
export const HELD_STALL_TICKS = 100;
/**
 * Ticks of the caller's step budget `workQueue` leaves unused: it returns with the queue still going, and the caller's
 * step runs again with a fresh budget rather than ending the run `stuck`.
 */
export const HELD_BUDGET_RESERVE_TICKS = 10;

const CLEAN_OPTION = /^(clean|identify)$/i;

const signature = (s: BotWorldState) => s.inventory.map(i => `${i.slot}:${i.id}:${i.count}`).join(',');
/** Something open that the send would close, or that hides the inventory so the server refuses it. */
const covered = (s: BotWorldState) => s.dialog.isOpen || s.interface.isOpen || s.bank.isOpen || s.shop.isOpen;

/**
 * Up to `max` uses the pack allows now, in recipe order. Each takes the lowest slots still unused by the ones before
 * it: the brewing and stringing scripts delete the first item of the kind, not the one clicked (identify rewrites the
 * clicked slot), so any other order would leave a later send of the same tick pointing at a slot already emptied. What
 * a use makes is not used until the inventory shows it.
 */
export function nextUses(s: BotWorldState, recipes: readonly HeldRecipe[], max: number): BotAction[] {
    const left = s.inventory.map(item => ({ item, count: item.count })).sort((a, b) => a.item.slot - b.item.slot);
    const first = (id: number) => left.find(l => l.item.id === id && l.count > 0);
    const out: BotAction[] = [];
    for (const r of recipes) {
        if ((findSkill(s, r.skill)?.level ?? 0) < r.level) continue;
        while (out.length < max) {
            const use = first(r.use);
            const on = r.on === undefined ? undefined : first(r.on);
            if (!use || (r.on !== undefined && !on)) break;
            const action = on ? useOn(use.item, on.item) : clean(use.item);
            if (!action) break;
            out.push(action);
            for (const l of [r.tool ? undefined : use, on]) if (l) l.count -= r.per ?? 1;
        }
    }
    return out;
}

const useOn = (item: InventoryItem, target: InventoryItem): BotAction => ({
    type: 'useItemOnItem',
    sourceSlot: item.slot,
    targetSlot: target.slot,
    reason: `use ${item.name} on ${target.name}`,
});

function clean(herb: InventoryItem): BotAction | undefined {
    const option = herb.optionsWithIndex.find(o => CLEAN_OPTION.test(o.text));
    return (
        option && {
            type: 'useInventoryItem',
            slot: herb.slot,
            optionIndex: option.opIndex,
            reason: `${option.text} ${herb.name}`,
        }
    );
}

/** The recipes one run works, and whether the game still takes them. */
export class HeldQueue {
    /** The last sends not yet seen to change the inventory. */
    private sent: { tick: number; signature: string } | null = null;
    private misses = 0;
    /** The last send the client refused since the inventory last changed, for the stop log. */
    private refused: string | null = null;
    private stopped = false;

    constructor(readonly recipes: readonly HeldRecipe[]) {}

    /** The pack holds something to do, and the queue has not stopped. */
    hasWork(s: BotWorldState): boolean {
        return !this.stopped && nextUses(s, this.recipes, 1).length > 0;
    }

    /**
     * Sends the next round and returns without waiting, so the caller's own wait lets it land. Sends nothing
     * while the last sends are still to show, or under anything open. After HELD_MISS_LIMIT rounds that changed nothing
     * the queue stops for good, with a log line: whoever has the items next deals with them.
     */
    *step(ctx: ActionContext): Op<void> {
        const s = ctx.state();
        if (this.stopped || covered(s)) return;
        const now = signature(s);
        if (this.sent) {
            // Any change counts as the round landed. A state can show only its first use: the second is then sent
            // again, and the client or the server refuses it (each slot is checked by obj id). Harmless: no item moves.
            if (now !== this.sent.signature) {
                this.misses = 0;
                this.refused = null;
            } else if (s.tick - this.sent.tick < HELD_LAND_TICKS) return;
            else if (++this.misses >= HELD_MISS_LIMIT)
                return yield* this.stop(s, 'the game took none of the last uses');
            this.sent = null;
        }
        const uses = nextUses(s, this.recipes, HELD_PER_ROUND);
        if (uses.length === 0) return;
        // Noted before the sends, so a run cancelled between them does not send the same uses again at once.
        this.sent = { tick: s.tick, signature: now };
        for (const use of uses) {
            const r = yield* send(use);
            if (!r.success) this.refused = r.message;
        }
    }

    /** Stops the queue for the rest of the run: `hasWork` is false from here on. */
    *stop(s: BotWorldState, why: string): Op<void> {
        this.stopped = true;
        const said = s.gameMessages.at(-1)?.text ?? 'none';
        const refused = this.refused === null ? '' : `; last send refused: ${this.refused}`;
        yield* log(`held items: stopped (${why})${refused}; last game message: ${said}`);
    }
}

/**
 * Works `queue` standing still until the pack holds nothing for it, or it stops (at the latest after HELD_STALL_TICKS
 * without a change to the inventory). Returns early, the queue still going, when the step's budget runs low.
 */
export function* workQueue(ctx: ActionContext, queue: HeldQueue): Op<void> {
    let seen = signature(ctx.state());
    let changedAt = ctx.state().tick;
    while (queue.hasWork(ctx.state())) {
        const s = ctx.state();
        const now = signature(s);
        if (now !== seen) {
            seen = now;
            changedAt = s.tick;
        } else if (s.tick - changedAt >= HELD_STALL_TICKS) {
            return yield* queue.stop(s, `the inventory did not change in ${HELD_STALL_TICKS} ticks`);
        }
        if ((ctx.stepTicksLeft?.() ?? Infinity) <= HELD_BUDGET_RESERVE_TICKS) return;
        yield* queue.step(ctx);
        yield* wait('held items', () => false, 1);
    }
}
