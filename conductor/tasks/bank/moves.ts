// The moves of a visit, with the bank open: a round of deposits and withdrawals at a time, then the kit.
import type { BotAction, BotWorldState } from '../../../sdk/types';
import {
    BANK_TRANSFER_WAIT_TICKS,
    deposit,
    type Move,
    type MoveResult,
    OPEN_BANK_WAIT_TICKS,
    transfer,
    withdraw,
} from '../../actions/bank';
import { walkTo } from '../../actions/walk';
import { log, type Op } from '../../core/op';
import type { BankSite } from '../../lib/banks';
import { isIntent, pattern as itemPattern } from '../../lib/intents';
import { matcher } from '../../lib/spot';
import type { TaskContext } from '../../lib/task';
import { exactName, INVENTORY_SLOTS } from '../../lib/util';
import { type BankParams, type Operation, operationsOf, WALK_OUT_MAX_TILES } from './params';
import { inventoryRoom, kitShort, packCount, planRound, type Visit, wearable } from './plan';

export interface BankMemory {
    /** How many of the task's operations (see `operationsOf`) have gone through, in order. */
    opsMade: number;
    /**
     * The deposits and withdrawals under way, by operation index: how many of its item the inventory held before
     * the first send. An abort can land after the transfer did, so a resumed step counts what moved
     * since then and sends only the rest.
     *
     * The baseline is the inventory count, so it is approximate when a guard's eat consumes the very
     * item being banked between the abort and the resume: a deposit then looks that much further along
     * than it is and under-delivers by the eaten amount, and a withdrawal looks that much less along and
     * over-pulls by it (the inventory still ends at the requested count). Neither exceeds the op's
     * amount. Comparing against the bank-side count would not see the eat, but it is only published
     * while the bank is open and noted withdrawals change it by name, so the inventory count is kept.
     */
    inFlight: Record<number, number>;
    /** Without `area`: the bank picked at the first walk, kept so the choice cannot flip mid-walk. */
    chosen: BankSite | null;
    /** `upTo` entries that came up short or were skipped, for the done reason. Pushed when an entry ends, so an abort never records one twice. */
    upToShort: string[];
    /** Equips went behind the last bank click: they get a moment to show before any is sent again. */
    wornBehind: boolean;
}
export type Ctx = TaskContext<BankParams, BankMemory>;

/** The next operation to make, or undefined when all are made. */
export const nextOp = (ctx: Ctx): Operation | undefined => operationsOf(ctx.params)[ctx.memory.opsMade];

const visitOf = (ctx: Ctx): Visit => ({
    state: ctx.state(),
    ops: operationsOf(ctx.params),
    asNotes: ctx.params.asNotes,
    made: ctx.memory.opsMade,
    inFlight: ctx.memory.inFlight,
});

/**
 * The kit: each entry held short is withdrawn, an intent's best (lib/intents.ts) or the banked row with the most in
 * stock, making room by depositing one non-kit item at a time. Stateless, so an aborted step that runs it again finds what already landed in the
 * state and sends only what is still missing.
 */
function* performKit(ctx: Ctx, op: Extract<Operation, { kind: 'kit' }>): Op<string | null> {
    const kept = [...op.kit.map(k => k.item), ...op.keep].map(k => (isIntent(k) ? itemPattern(k) : matcher(k)));
    for (const entry of op.kit) {
        const { takes, why, none } = kitShort(visitOf(ctx), entry);
        if (why && !(none && entry.optional)) return why;
        if (why) yield* log(`${why}: optional, skipped`);
        for (const take of takes) {
            const failed = yield* takeForKit(ctx, take, kept);
            if (failed) return failed;
        }
    }
    return null;
}
/** Withdraws it, one other item at a time deposited until there is room for all of it; the failure, or null. */
function* takeForKit(
    ctx: Ctx,
    { item, count }: { item: string; count: number },
    kept: readonly RegExp[],
): Op<string | null> {
    const exact = exactName(item);
    let lastMessage = 'nothing deposited';
    for (
        let made = 0;
        inventoryRoom({ inventory: ctx.state().inventory, bank: ctx.state().bank.items }, exact) < count;
        made++
    ) {
        if (made >= INVENTORY_SLOTS)
            return `kit: no room for ${item} x${count} after ${made} deposits (last: ${lastMessage})`;
        const extra = ctx.state().inventory.findLast(i => !kept.some(p => p.test(i.name)));
        if (!extra) return `kit: no room for ${item} x${count} and nothing to deposit`;
        const r = yield* deposit(ctx, exactName(extra.name));
        lastMessage = r.message;
        yield* log(`kit: deposit ${extra.name} for room: ${r.message}`);
        if (!r.ok) return `deposit ${extra.name} failed (${r.reason}): ${r.message}`;
    }
    const r = yield* withdraw(ctx, exact, count);
    yield* log(`kit: withdraw ${item} x${count}: ${r.message}`);
    return r.ok ? null : `withdraw ${item} x${count} failed (${r.reason}, got ${r.amountWithdrawn}): ${r.message}`;
}

/**
 * What goes behind the last click of the trip: the walk out, then the equips of held `wear` items. An equip changes
 * the pack count of its item and of what it replaces, which would misread a move of either, so an item the send
 * moves is left to the `wear` step, and so is everything when a worn id is moved: the state does not tell which worn
 * item an equip replaces.
 */
function behindBank(
    ctx: Ctx,
    moves: readonly Move[],
    walkOut: BankParams['walkOut'],
): (s: BotWorldState) => BotAction[] {
    const moving = new Set(moves.map(m => ('deposit' in m ? m.deposit.id : m.withdraw.id)));
    return s => {
        // A close shuts the bank only at the end of the tick, and the server refuses an equip under an open one:
        // with no walk to shut it at once, the `wear` step equips.
        if (!walkOut) return [];
        const swaps = s.equipment.some(e => moving.has(e.id));
        const equips = swaps ? [] : wearable(ctx.params.wear, s, moving).map(w => w.action);
        return [{ type: 'walkTo', ...walkOut, running: true, reason: 'walk out of the bank' }, ...equips];
    };
}

/** Sends a round's moves at once; `last` shuts the bank behind them, with the walk out and the equips when asked for. */
function* sendRound(ctx: Ctx, moves: readonly Move[], last: boolean): Op<MoveResult[]> {
    let { walkOut } = ctx.params;
    // With `area` preflight bounds it.
    if (last && walkOut && !ctx.params.area && ctx.distanceTo(walkOut.x, walkOut.z) > WALK_OUT_MAX_TILES) {
        yield* log(`walkOut (${walkOut.x},${walkOut.z}) is over ${WALK_OUT_MAX_TILES} tiles away: not sent`);
        walkOut = undefined;
    }
    if (!moves.length) return [];
    return yield* transfer(ctx, moves, {
        close: last,
        asNote: ctx.params.asNotes,
        behind: last ? behindBank(ctx, moves, walkOut) : undefined,
        sentBehind: sent => {
            if (sent.some(a => a.type === 'useInventoryItem')) ctx.memory.wornBehind = true;
        },
        walkBack: from =>
            walkTo(ctx, from.x, from.z, 1, {
                level: from.level,
                reserveTicks: OPEN_BANK_WAIT_TICKS + BANK_TRANSFER_WAIT_TICKS,
            }),
    });
}

/**
 * The operations still to make, in order, with the bank open, a round (`planRound`) at a time; the first failure
 * message ends them.
 */
export function* performRemaining(ctx: Ctx): Op<string | null> {
    for (let op = nextOp(ctx); op; op = nextOp(ctx)) {
        if (op.kind === 'kit') {
            const failure = yield* performKit(ctx, op);
            if (failure) return failure;
            ctx.memory.opsMade++;
            continue;
        }
        const visit = visitOf(ctx);
        const { round, failure } = planRound(visit);
        if (failure) return failure;
        // The baselines are kept before the sends: an abort can land after they did.
        for (const [n, planned] of round.entries()) {
            const index = visit.made + n;
            const sent = visit.ops[index]!;
            if (planned.moves.length > 0 && (sent.kind === 'deposit' || sent.kind === 'withdraw'))
                ctx.memory.inFlight[index] ??= packCount(visit, sent);
        }
        const last = visit.made + round.length === visit.ops.length;
        const results = yield* sendRound(
            ctx,
            round.flatMap(p => p.moves),
            last,
        );
        let at = 0;
        for (const planned of round) {
            const { said, short, failure: failed } = planned.outcome(results.slice(at, (at += planned.moves.length)));
            for (const line of said) yield* log(line);
            if (failed) return failed;
            if (short) ctx.memory.upToShort.push(short);
            delete ctx.memory.inFlight[ctx.memory.opsMade];
            ctx.memory.opsMade++;
        }
    }
    return null;
}
