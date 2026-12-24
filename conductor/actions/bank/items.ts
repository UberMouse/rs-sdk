// Depositing and withdrawing an item or a pattern (and withdrawing a bank slot): transfers of one item's moves. Amounts
// are a positive integer or 'all', not upstream's -1.
import { MAX_BANK_ACTION_QUANTITY, shortestNameMatch, validateActionQuantity } from '../../../sdk/action-quantity';
import type { BankItem, InventoryItem } from '../../../sdk/types';
import { type Op } from '../../core/op';
import type { ActionContext } from '../context';
import { type Move, type DepositResult, type WithdrawResult } from './moves';
import { transfer } from './transfer';

const asDispatch = (amount: number | 'all') => (amount === 'all' ? -1 : amount);

/** The first of `items` of each id: a deposit of all of one moves every slot, and a name can cover several ids. */
export const onePerId = <T extends { id: number }>(items: readonly T[]): T[] =>
    items.filter((i, n) => items.findIndex(j => j.id === i.id) === n);

/** What each of `rows` gives toward `amount`, in order, or all of every one. */
export function rowShares(rows: readonly BankItem[], amount: number | 'all'): Extract<Move, { withdraw: BankItem }>[] {
    if (amount === 'all') return rows.map(row => ({ withdraw: row, amount }));
    const moves: Extract<Move, { withdraw: BankItem }>[] = [];
    let remaining: number = amount;
    for (const row of rows) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, row.count);
        moves.push({ withdraw: row, amount: take });
        remaining -= take;
    }
    return moves;
}

/** One deposit result for the moves of several item ids: the total, with each failure named. */
export function combineDeposits(items: readonly InventoryItem[], results: readonly DepositResult[]): DepositResult {
    if (results.length === 1) return results[0]!;
    const total = results.reduce((n, r) => n + r.amountDeposited, 0);
    const names = items.map(i => i.name).join(', ');
    const failures: string[] = [];
    let lastFailure: Extract<DepositResult, { ok: false }> | null = null;
    for (const [i, one] of results.entries()) {
        if (one.ok) continue;
        failures.push(`${items[i]!.name}: ${one.message}`);
        lastFailure = one;
    }
    if (lastFailure)
        return {
            ok: false,
            reason: lastFailure.reason,
            amountDeposited: total,
            message: `Deposited ${total} across ${names}; failed: ${failures.join('; ')}`,
        };
    return { ok: true, amountDeposited: total, message: `Deposited ${total} across ${names}` };
}

/**
 * Deposits `amount` of `item` (an inventory item, or the shortest-named match of a pattern), or all
 * of it. `'all'` with a pattern deposits every distinct matching item id, so an alternation like
 * /^(shark|burnt shark)$/ covers both; one failing does not stop the rest, and the result reports the
 * total and the last failure. Success needs the full amount: a short fill is `partial-fill`.
 */
export function* deposit(
    ctx: ActionContext,
    item: RegExp | InventoryItem,
    amount: number | 'all' = 'all',
): Op<DepositResult> {
    const dispatch = asDispatch(amount);
    const valid = validateActionQuantity(dispatch, { allowAll: true, max: MAX_BANK_ACTION_QUANTITY });
    if (!valid.valid) return { ok: false, reason: 'invalid-amount', amountDeposited: 0, message: valid.message };
    const s = ctx.state();
    if (!s.bank.isOpen) return { ok: false, reason: 'bank-not-open', amountDeposited: 0, message: 'Bank is not open' };

    if (dispatch === -1 && item instanceof RegExp) {
        const firstOfEach = onePerId(s.inventory.filter(i => item.test(i.name)));
        if (firstOfEach.length > 1) {
            const moves = firstOfEach.map((i): Move => ({ deposit: i, amount: 'all' }));
            return combineDeposits(firstOfEach, (yield* transfer(ctx, moves)) as DepositResult[]);
        }
    }

    const slotItem = item instanceof RegExp ? shortestNameMatch(s.inventory, item) : item;
    if (!slotItem)
        return {
            ok: false,
            reason: 'item-not-found',
            amountDeposited: 0,
            message: `Item not found in inventory: ${item}`,
        };
    const [result] = yield* transfer(ctx, [{ deposit: slotItem, amount }]);
    return result as DepositResult;
}

/** A withdraw target as a message names it: a bank item by name, a pattern or slot as written. */
const targetLabel = (item: RegExp | BankItem | number) =>
    typeof item === 'number' || item instanceof RegExp ? String(item) : item.name;

/**
 * Withdraws `amount` of a bank item (a bank item, a bank slot, or the shortest-named match of a
 * pattern), or all of it. `asNote` withdraws banknotes: the note/item toggle is synced first, as it
 * is sticky server-side, and the arrival is counted by name since a note has its own item id. Success
 * needs the full amount: a short fill is `partial-fill`.
 *
 * A pattern whose name is held in several bank slots (items of different ids sharing a display name,
 * e.g. every grimy herb is "Herb" in this revision) is withdrawn across all of them, in slot order,
 * until `amount` is met or they are exhausted; a short total is `partial-fill` with the sum. A bank
 * item or slot number stays on its own id. Across several slots `item` is left undefined (no one
 * arrived item stands for the total); read `amountWithdrawn`.
 */
export function* withdraw(
    ctx: ActionContext,
    item: RegExp | BankItem | number,
    amount: number | 'all' = 1,
    opts: { asNote?: boolean } = {},
): Op<WithdrawResult> {
    const dispatch = asDispatch(amount);
    const valid = validateActionQuantity(dispatch, { allowAll: true, max: MAX_BANK_ACTION_QUANTITY });
    if (!valid.valid) return { ok: false, reason: 'invalid-amount', amountWithdrawn: 0, message: valid.message };
    const s = ctx.state();
    if (!s.bank.isOpen) return { ok: false, reason: 'bank-not-open', amountWithdrawn: 0, message: 'Bank is not open' };

    let bankItem: BankItem | null | undefined;
    if (typeof item === 'number') bankItem = s.bank.items.find(i => i.slot === item);
    else if (item instanceof RegExp) bankItem = shortestNameMatch(s.bank.items, item);
    else
        bankItem =
            s.bank.items.find(i => i.slot === item.slot && i.id === item.id) ??
            s.bank.items.find(i => i.id === item.id);
    if (!bankItem)
        return {
            ok: false,
            reason: 'item-not-found',
            amountWithdrawn: 0,
            message: `Bank item not found: ${targetLabel(item)}`,
        };
    const asNote = opts.asNote ?? false;
    // Only a pattern widens to every bank row of that name, one per item id; a slot number or a
    // BankItem names its own id and keeps to it.
    const name = bankItem.name;
    const rows = item instanceof RegExp ? onePerId(s.bank.items.filter(i => i.name === name)) : [bankItem];
    if (rows.length <= 1) {
        const [result] = yield* transfer(ctx, [{ withdraw: bankItem, amount }], { asNote });
        return result as WithdrawResult;
    }

    const moves: Move[] = rowShares(rows, amount);
    // Notes of every id share the name the inventory counts them by, so noted rows go one at a time.
    const results: WithdrawResult[] = [];
    for (const batch of asNote ? moves.map(m => [m]) : [moves]) {
        results.push(...((yield* transfer(ctx, batch, { asNote })) as WithdrawResult[]));
        if (results.some(r => !r.ok)) break;
    }
    const total = results.reduce((n, r) => n + r.amountWithdrawn, 0);
    const failed = results.find(r => !r.ok);
    if (failed) return { ...failed, amountWithdrawn: total, message: `Withdrew ${name} x${total}; ${failed.message}` };
    if (dispatch !== -1 && total < dispatch)
        return {
            ok: false,
            reason: 'partial-fill',
            amountWithdrawn: total,
            message: `Withdrew ${name} x${total} of ${dispatch} requested across ${rows.length} bank slots`,
        };
    return {
        ok: true,
        amountWithdrawn: total,
        item: undefined,
        message: `Withdrew ${name} x${total} across ${rows.length} bank slots`,
    };
}
