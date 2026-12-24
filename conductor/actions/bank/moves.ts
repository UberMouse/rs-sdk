// What a bank transfer sends and what came of it, read from the state: the packets of each move, whether they have
// landed, and the counts the bank then holds. An amount is made up from 10s, 5s, 1s and All rather than X, whose count
// dialog costs ticks.
import { classifyQuantity } from '../../../sdk/action-quantity';
import type { BankItem, BotAction, BotWorldState, InventoryItem } from '../../../sdk/types';
import { PACKETS_A_TICK } from '../../core/op';
import { stacks } from '../../lib/packs';
import { countItemId, INVENTORY_SLOTS } from '../../lib/util';
import type { Failure } from '../context';
import { bankName } from '../../lib/items';

/**
 * The most packets an amount is split into before it is asked for with X instead: two ticks of them, which is what
 * X costs (its count dialog is answered a tick after it opens).
 */
export const MIX_PACKET_LIMIT = 2 * PACKETS_A_TICK;

/**
 * The 10s, 5s and 1s that make up `amount`, or the amount itself (Withdraw-X) when that would take more than
 * MIX_PACKET_LIMIT packets; -1 (All) when it is everything there is.
 */
export function packetAmounts(amount: number, available: number): number[] {
    if (amount === 1 || amount === 5 || amount === 10) return [amount];
    if (amount >= available) return [-1];
    const tens = Math.floor(amount / 10);
    const fives = Math.floor((amount % 10) / 5);
    const ones = amount % 5;
    if (tens + fives + ones > MIX_PACKET_LIMIT) return [amount];
    return [...Array<number>(tens).fill(10), ...Array<number>(fives).fill(5), ...Array<number>(ones).fill(1)];
}

/** One item moved between the inventory and the open bank: an inventory item in, or a bank row out. */
export type Move = { deposit: InventoryItem; amount: number | 'all' } | { withdraw: BankItem; amount: number | 'all' };

export type TransferFailure =
    | 'invalid-amount'
    | 'bank-not-open'
    | 'item-not-found'
    | 'partial-fill'
    | 'send-failed'
    | 'timeout';

export type DepositResult =
    | { ok: true; amountDeposited: number; message: string }
    | (Failure<TransferFailure> & { amountDeposited: number });

export type WithdrawResult =
    | { ok: true; amountWithdrawn: number; item: InventoryItem | undefined; message: string }
    | (Failure<TransferFailure> & { amountWithdrawn: number });

export type MoveResult = DepositResult | WithdrawResult;

/** One move being made: what it started from, what it should come to, and how its packets went. */
export interface Pending {
    move: Move;
    id: number;
    name: string;
    deposit: boolean;
    /** How many the inventory held (of this id, or of this name for notes) before the first send. */
    before: number;
    /** What was asked for, and how much of it there is to move. */
    requested: number;
    want: number;
    /** Packets of the last send, and how many had moved before it; a single packet does all it will in one go. */
    packets: number;
    movedAtSend: number;
    refusedSend: string | null;
    /** None of the last send's packets left the client. */
    unsent: boolean;
}

/** A move of the open bank as it starts out. */
export function pendingOf(s: BotWorldState, move: Move, asNote: boolean): Pending {
    const depositing = 'deposit' in move;
    const { id, name } = depositing ? move.deposit : move.withdraw;
    const before = heldFor(s, { id, name, deposit: depositing }, asNote);
    const available = depositing ? before : (s.bank.items.find(i => i.id === id)?.count ?? 0);
    const requested = move.amount === 'all' ? available : move.amount;
    const want = Math.min(requested, available);
    const fresh = { packets: 0, movedAtSend: 0, refusedSend: null, unsent: false };
    return { move, id, name, deposit: depositing, before, requested, want, ...fresh };
}

const heldFor = (s: BotWorldState, p: Pick<Pending, 'id' | 'name' | 'deposit'>, asNote: boolean) =>
    !p.deposit && asNote
        ? s.inventory.filter(i => i.name === p.name).reduce((n, i) => n + i.count, 0)
        : countItemId(s, p.id);

export const movedIn = (s: BotWorldState, p: Pending, asNote: boolean) => {
    const held = heldFor(s, p, asNote);
    return Math.max(0, p.deposit ? p.before - held : held - p.before);
};

/**
 * Whether no more of `p` will arrive: all of it has; its one packet has moved what it could (the server moves what
 * fits); or a withdrawal has filled the inventory.
 */
export function landed(s: BotWorldState, p: Pending, asNote: boolean): boolean {
    const moved = movedIn(s, p, asNote);
    if (moved >= p.want) return true;
    return moved > p.movedAtSend && (p.packets === 1 || (!p.deposit && s.inventory.length >= INVENTORY_SLOTS));
}

/**
 * Whether no packet of `p` can still move anything, for the bank record: all of it moved, its one packet did, or the
 * pack is full of an item that does not stack. (`landed` ends a wait sooner: more may still join a stack in a full pack.)
 */
export function over(s: BotWorldState, p: Pending, asNote: boolean): boolean {
    const moved = movedIn(s, p, asNote);
    if (p.unsent || moved >= p.want) return true;
    if (moved <= p.movedAtSend) return false;
    return p.packets === 1 || (!p.deposit && !asNote && !stacks(p.id) && s.inventory.length >= INVENTORY_SLOTS);
}

/**
 * The packets for what is still missing of `p`, from the slots as `s` shows them; none when its item is gone. `free`
 * is the inventory slots free once the moves ahead of it in the send have gone through.
 */
function packetsFor(s: BotWorldState, p: Pending, asNote: boolean, free: number): BotAction[] {
    const missing = p.want - movedIn(s, p, asNote);
    if (p.deposit) {
        const amounts = p.move.amount === 'all' ? [-1] : packetAmounts(missing, countItemId(s, p.id));
        // Several packets go to the last slot of the id: the server takes from the first ones, so this one holds
        // it to the end. One packet goes to the slot the caller named.
        const own = 'deposit' in p.move ? p.move.deposit.slot : undefined;
        const item =
            (amounts.length === 1 ? s.inventory.find(i => i.slot === own && i.id === p.id) : undefined) ??
            s.inventory.findLast(i => i.id === p.id);
        if (!item) return [];
        return amounts.map(amount => ({
            type: 'bankDeposit',
            slot: item.slot,
            amount,
            reason: `deposit ${p.name}`,
        }));
    }
    const row = s.bank.items.find(i => i.id === p.id);
    if (!row) return [];
    // Filling the pack is one All: the server takes no more than fits, and a deposit that failed leaves less room.
    const fills = !asNote && missing >= free && !stacks(p.id) && ![1, 5, 10].includes(missing);
    const amounts = p.move.amount === 'all' || fills ? [-1] : packetAmounts(missing, row.count);
    return amounts.map(amount => ({
        type: 'bankWithdraw',
        slot: row.slot,
        amount,
        reason: `withdraw ${p.name}`,
    }));
}

/** The inventory slots the rest of `p` takes up (negative: frees) once it has gone through. */
function slotsTaken(s: BotWorldState, p: Pending, asNote: boolean): number {
    const missing = p.want - movedIn(s, p, asNote);
    if (missing <= 0) return 0;
    const slots = s.inventory.filter(i => i.id === p.id);
    if (p.deposit) {
        if (stacks(p.id)) return missing >= countItemId(s, p.id) ? -slots.length : 0;
        return -Math.min(missing, slots.length);
    }
    if (asNote || stacks(p.id)) return slots.length > 0 ? 0 : 1;
    return missing;
}

/**
 * The packets of the next send: what is missing of `unsent`'s moves, in order, up to `limit` packets, with the move each
 * packet is of (`owners`); the moves it takes (`sending`, noted as sent) and those left for another (`later`).
 */
export function nextSend(s: BotWorldState, unsent: readonly Pending[], asNote: boolean, limit: number) {
    const actions: BotAction[] = [];
    const owners: Pending[] = [];
    const sending: Pending[] = [];
    const later: Pending[] = [];
    let free = INVENTORY_SLOTS - s.inventory.length;
    for (const p of unsent) {
        const packets = packetsFor(s, p, asNote, free);
        free -= slotsTaken(s, p, asNote);
        if (packets.length === 0) continue;
        // A move is never split, and one alone always goes (none is over MIX_PACKET_LIMIT).
        if (later.length > 0 || (actions.length > 0 && actions.length + packets.length > limit)) {
            later.push(p);
            continue;
        }
        p.packets = packets.length;
        p.movedAtSend = movedIn(s, p, asNote);
        sending.push(p);
        for (const a of packets) {
            actions.push(a);
            owners.push(p);
        }
    }
    return { actions, owners, sending, later };
}

/** What a move came to, in deposit's and withdraw's results. */
export function moveResult(s: BotWorldState, p: Pending, asNote: boolean): MoveResult {
    const moved = movedIn(s, p, asNote);
    const verb = p.deposit ? 'Deposited' : 'Withdrew';
    const counts = p.deposit ? { amountDeposited: moved } : { amountWithdrawn: moved };
    if (moved === 0) {
        const failure =
            p.refusedSend === null
                ? {
                      reason: 'timeout' as const,
                      message: `Timeout waiting for ${p.name} to be ${p.deposit ? 'deposited' : 'withdrawn'}`,
                  }
                : { reason: 'send-failed' as const, message: p.refusedSend };
        return { ok: false, ...failure, ...counts } as MoveResult;
    }
    if (!classifyQuantity(p.requested, moved).complete) {
        const message = `${verb} ${p.name} x${moved} of ${p.requested} requested`;
        return { ok: false, reason: 'partial-fill', message, ...counts } as MoveResult;
    }
    const message = `${verb} ${p.name} x${moved}`;
    if (p.deposit) return { ok: true, amountDeposited: moved, message };
    const item = asNote
        ? (s.inventory.find(i => i.name === p.name && i.id !== p.id) ?? s.inventory.find(i => i.name === p.name))
        : s.inventory.find(i => i.id === p.id);
    return { ok: true, amountWithdrawn: moved, item, message };
}

/** The bank's counts by name once `pending` has moved, from what it listed before (`before`). */
export function bankAfter(before: readonly BankItem[], s: BotWorldState, pending: readonly Pending[], asNote: boolean) {
    const counts = new Map<string, number>();
    for (const i of before) counts.set(bankName(i), (counts.get(bankName(i)) ?? 0) + i.count);
    for (const p of pending) {
        const moved = movedIn(s, p, asNote);
        const name = bankName(p);
        const next = (counts.get(name) ?? 0) + (p.deposit ? moved : -moved);
        if (next > 0) counts.set(name, next);
        else counts.delete(name);
    }
    return counts;
}
