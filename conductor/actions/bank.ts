// Ported from sdk/actions.ts openBank, closeBank, depositItem, withdrawItem @ 4c2069cc0
// Differences from the bot.* methods:
// - openBank does not walk to the booth or retry through a door (withDoorRetry): the client's own
//   pathing covers the last tiles, and a task walks first when it must. It does not click through a
//   dialog a booth or banker interaction opens either: their Bank option opens the interface directly, so
//   a dialog there is a level-up, which the dialog guard clears. The Shantay chest (no upstream support:
//   its name is not "bank chest" and its option is Open) shows a message box first. Under a task run the
//   dialog guard normally clears it; openBank's own click covers runs where that guard is off.
// - "Open" means the bank state (bank.isOpen: the component link that gates item sends and fills
//   bank.items), not any open interface, so a leftover book is not "already open".
// - A send the client refuses is `send-failed` (upstream ignores it and waits out the timeout), and
//   "I can't reach that!" from the client or the server is `cant-reach`.
// - deposit and withdraw take an item or a pattern (and withdraw a bank slot); amounts are a positive
//   integer or 'all', not -1. Each decides from the state its wait ended on.
// - Upstream sends one transfer and waits for it. Both ops are `transfer`, which sends the packets of any number of
//   moves together, at most BATCH_PACKETS a send (the server reads five a tick), makes up an amount from 10s, 5s,
//   1s and All rather than X (whose count dialog costs ticks), confirms each send from the inventory and sends
//   again only what is missing. It can close the bank with the last send, or send a caller's walk click and equips
//   there in the close's place (both shut the bank server-side). A resend after a walk walks back first
//   (`walkBack`).
// - closeBank takes its per-attempt wait as a parameter (upstream: a fixed 5s), so withBank's close on
//   an abort fits the interpreter's cleanup cap.
// withBank has no upstream method: it is withModal (modal.ts) over openBank and closeBank, so an abort
// closes the bank before the guard's work runs.
import {
    classifyQuantity,
    MAX_BANK_ACTION_QUANTITY,
    shortestNameMatch,
    validateActionQuantity,
} from '../../sdk/action-quantity';
import type { BankItem, BotAction, BotWorldState, InventoryItem, NearbyLoc, NearbyNpc } from '../../sdk/types';
import { BATCH_PACKETS, log, type Op, PACKETS_A_TICK, send, sendAll, ticks, wait } from '../core/op';
import type { Tile } from '../lib/connectors';
import { stacks } from '../lib/packs';
import { countItemId, INVENTORY_SLOTS, TICK_MS } from '../lib/util';
import { confirmBatch } from './confirm';
import type { ActionContext, Failure } from './context';
import { CANT_REACH, messageCursor, messageSince } from './messages';
import { type CloseModalResult, type ModalOps, type WithModalResult, withModal } from './modal';
import { bankName } from '../lib/items';

/** bot.openBank's 10s timeout, in ticks. */
export const OPEN_BANK_WAIT_TICKS = Math.ceil(10_000 / TICK_MS);
/** bot.closeBank's 5s wait for each close attempt, in ticks. */
export const CLOSE_BANK_WAIT_TICKS = Math.ceil(5000 / TICK_MS);
/** depositItem's and withdrawItem's 5s wait for the items to move, in ticks. */
export const BANK_TRANSFER_WAIT_TICKS = Math.ceil(5000 / TICK_MS);
/** A click shows after 1 tick here and often 2 on the public server. */
const LOST_SEND_TICKS = 3;
/** withdrawItem's 3s wait for the note/item toggle to register, in ticks. */
export const NOTE_TOGGLE_WAIT_TICKS = Math.ceil(3000 / TICK_MS);

/** bank_main:com_93 (withdraw as notes) and bank_main:com_94 (withdraw as items). */
export const NOTE_COMPONENT = 5386;
export const ITEM_COMPONENT = 5387;

export type OpenBankResult =
    | { ok: true; message: string }
    | Failure<'no-bank-found' | 'cant-reach' | 'send-failed' | 'timeout'>;
type CloseBankResult = CloseModalResult;

type TransferFailure =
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

/** The Shantay Pass's bank: opened by `Open`, through a message box. */
const SHANTAY_CHEST = /^shantay chest$/i;
const isBankLoc = (name: string) => /bank booth|bank chest/i.test(name) || SHANTAY_CHEST.test(name);

/**
 * The nearest booth or chest that can open the bank: not a 'Closed bank booth' (Fishing Guild), which
 * matches the name and may publish options but no bank op, nor a Shantay chest with no route to it (seen over
 * the Shantay Pass gate from the south: the walk has to go round to it).
 */
function findUsableBooth(s: BotWorldState): NearbyLoc | null {
    const booths = s.nearbyLocs
        .filter(l => isBankLoc(l.name) && !/^closed/i.test(l.name) && l.optionsWithIndex.length > 0)
        .filter(l => !(SHANTAY_CHEST.test(l.name) && l.reachable === false))
        .sort((a, b) => Number(a.reachable === false) - Number(b.reachable === false) || a.distance - b.distance);
    return booths.find(l => boothOption(l)) ?? booths[0] ?? null;
}

/** The option that opens the bank, in upstream's order: Bank, Use-quickly, then any Use; the Shantay chest's is `Open`. */
const boothOption = (booth: NearbyLoc) =>
    booth.optionsWithIndex.find(o => /^bank$/i.test(o.text)) ??
    booth.optionsWithIndex.find(o => /use.quickly/i.test(o.text)) ??
    booth.optionsWithIndex.find(o => /use/i.test(o.text)) ??
    (SHANTAY_CHEST.test(booth.name) ? booth.optionsWithIndex.find(o => /^open$/i.test(o.text)) : undefined);

/**
 * Ticks the bot stands still after an open was sent before it is sent again: the server drops one that arrives while a
 * script still holds the player (the smithing just done), and a banker out of reach ends the walk with no answer.
 */
const OPEN_STILL_TICKS = 4;

/** Whether the bot has stood on one tile for `n` ticks, asked once a state. */
function stillFor(n: number): (s: BotWorldState) => boolean {
    let tile = '';
    let since = 0;
    return s => {
        const now = `${s.player?.worldX},${s.player?.worldZ}`;
        if (now !== tile) {
            tile = now;
            since = s.tick;
        }
        return s.tick - since >= n;
    };
}

/** What openBank can use: the booth or chest and the banker in view, each with its option that opens the bank. */
function bankTargets(s: BotWorldState) {
    const booth = findUsableBooth(s);
    const banker: NearbyNpc | null = shortestNameMatch(s.nearbyNpcs, /banker/i);
    return {
        booth,
        boothOp: booth && boothOption(booth),
        banker,
        bankerOp: banker?.optionsWithIndex.find(o => /^bank$/i.test(o.text)),
    };
}

/**
 * A booth, chest or banker is in view that openBank would use, with a route to it: one seen from a house whose doors
 * are shut answers "I can't reach that!" to every click, where a walk opens the doors.
 */
export function bankInView(s: BotWorldState): boolean {
    const t = bankTargets(s);
    return (!!t.boothOp && t.booth?.reachable !== false) || (!!t.bankerOp && t.banker?.reachable !== false);
}

/** One of them is within `tiles`: opening the bank is no walk. */
export function bankBeside(s: BotWorldState, tiles: number): boolean {
    const { booth, boothOp, banker, bankerOp } = bankTargets(s);
    const near = (t: { distance: number; reachable?: boolean }) => t.distance <= tiles && t.reachable !== false;
    return (!!boothOp && !!booth && near(booth)) || (!!bankerOp && !!banker && near(banker));
}

/** A bank is in view, and none of it has a route. */
export function bankShutOff(s: BotWorldState): boolean {
    const t = bankTargets(s);
    return (!!t.boothOp || !!t.bankerOp) && !bankInView(s);
}

/**
 * Opens the bank by its booth (preferred: stationary) or a banker, and waits for the bank to open.
 * `no-bank-found` is no booth or banker in view with a usable option (bank booths only publish within
 * a few tiles: walk to the bank first); `cant-reach` the client finding no route or the server's "I
 * can't reach that!". Already open is success without sending anything. An open that comes to nothing with the bot
 * standing still (OPEN_STILL_TICKS) is sent again, by what is then in view, all within OPEN_BANK_WAIT_TICKS.
 */
export function* openBank(ctx: ActionContext): Op<OpenBankResult> {
    const start = ctx.state();
    if (start.bank.isOpen) return { ok: true, message: 'Bank already open' };
    const deadline = start.tick + OPEN_BANK_WAIT_TICKS;
    while (true) {
        const r = yield* sendOpen(ctx, deadline);
        if (r !== 'stalled') return r;
    }
}

/** One send of openBank; `stalled` when the bot then stood still with nothing opening, and `deadline` is yet to come. */
function* sendOpen(ctx: ActionContext, deadline: number): Op<OpenBankResult | 'stalled'> {
    const before = ctx.state();
    const { booth, boothOp, banker, bankerOp } = bankTargets(before);
    /** A banker the bot can get to goes before a booth it cannot. */
    const byBanker = booth?.reachable === false && !!bankerOp && banker?.reachable !== false;
    const cursor = messageCursor(before);

    let action: BotAction;
    /** The Shantay chest, when it is what is operated, says a message box before the bank. */
    let messageBox = false;
    if (booth && boothOp && !byBanker) {
        messageBox = SHANTAY_CHEST.test(booth.name);
        action = {
            type: 'interactLoc',
            x: booth.x,
            z: booth.z,
            locId: booth.id,
            optionIndex: boothOp.opIndex,
            reason: `${boothOp.text} ${booth.name}`,
        };
    } else if (banker && bankerOp) {
        action = {
            type: 'interactNpc',
            npcIndex: banker.index,
            optionIndex: bankerOp.opIndex,
            reason: `${bankerOp.text} ${banker.name}`,
        };
    } else {
        return { ok: false, reason: 'no-bank-found', message: 'No banker NPC or bank booth found nearby' };
    }
    const sent = yield* send(action);
    if (!sent.success) {
        const cant = sent.reason === 'cant_reach';
        return { ok: false, reason: cant ? 'cant-reach' : 'send-failed', message: sent.message };
    }

    const cantReach = (s: BotWorldState) => messageSince(s, cursor, CANT_REACH) !== null;
    const stood = stillFor(OPEN_STILL_TICKS);
    const answered = (s: BotWorldState) => s.bank.isOpen || cantReach(s) || (messageBox && s.dialog.isOpen);
    let w = yield* wait('bank open', s => answered(s) || stood(s), Math.max(1, deadline - before.tick));
    if (!answered(w.state) && w.state.tick < deadline) return 'stalled';
    if (messageBox && !w.state.bank.isOpen && w.state.dialog.isOpen) {
        const clicked = yield* send({
            type: 'clickDialogOption',
            optionIndex: 0,
            reason: 'continue the chest message',
        });
        if (!clicked.success) return { ok: false, reason: 'send-failed', message: clicked.message };
        w = yield* wait('bank open', s => s.bank.isOpen || cantReach(s), OPEN_BANK_WAIT_TICKS);
    }
    // The interface may have opened on a retry even after a can't-reach message, so it is checked first.
    if (w.state.bank.isOpen)
        return { ok: true, message: `Bank opened (interfaceId: ${w.state.interface.interfaceId})` };
    if (cantReach(w.state)) return { ok: false, reason: 'cant-reach', message: "Can't reach bank" };
    return { ok: false, reason: 'timeout', message: 'Timeout waiting for bank interface to open' };
}

/** bank.isOpen can read true for a frame after interface.isOpen drops, so both must be clear. */
const bankClosed = (s: BotWorldState) => !s.interface.isOpen && !s.bank.isOpen;

/**
 * Closes the bank, with a second try if the first shows no effect within `waitTicks`; already closed
 * is success. The second try gets one tick, so the whole close takes at most `waitTicks + 1` ticks.
 */
export function* closeBank(ctx: ActionContext, waitTicks = CLOSE_BANK_WAIT_TICKS): Op<CloseBankResult> {
    if (bankClosed(ctx.state())) return { ok: true, message: 'Bank already closed' };
    const sent = yield* send({ type: 'closeModal', reason: 'close bank' });
    if (!sent.success) return { ok: false, reason: 'send-failed', message: sent.message };
    const w = yield* wait('bank closed', bankClosed, waitTicks);
    if (w.kind === 'met') return { ok: true, message: 'Bank closed' };
    const again = yield* send({ type: 'closeModal', reason: 'close bank (second attempt)' });
    if (!again.success) return { ok: false, reason: 'send-failed', message: again.message };
    const last = yield* ticks(1);
    if (bankClosed(last)) return { ok: true, message: 'Bank closed (second attempt)' };
    return {
        ok: false,
        reason: 'timeout',
        message: `Bank close timeout - interface.isOpen=${last.interface.isOpen}, bank.isOpen=${last.bank.isOpen}`,
    };
}

type WithBankResult<T> = WithModalResult<T, Extract<OpenBankResult, { ok: false }>>;

/** The bank as withModal opens and closes it. */
const bankModal = (ctx: ActionContext): ModalOps<Extract<OpenBankResult, { ok: false }>> => ({
    name: 'bank',
    open: () => openBank(ctx),
    close: waitTicks => closeBank(ctx, waitTicks),
    isOpen: s => s.bank.isOpen,
    isClosed: bankClosed,
    closeAction: reason => ({ type: 'closeModal', reason }),
});

/**
 * Runs `body` with the bank open and closes it afterwards, however `body` ends (withModal: an abort
 * closes the bank before the guard's work runs, as an open bank hides the inventory the low-HP guard
 * would eat from). `closed` is the normal path's closeBank result; a failed open is returned as is.
 */
export function* withBank<T>(ctx: ActionContext, body: Op<T>): Op<WithBankResult<T>> {
    return yield* withModal(ctx, bankModal(ctx), body);
}

const asDispatch = (amount: number | 'all') => (amount === 'all' ? -1 : amount);

/**
 * The most packets an amount is split into before it is asked for with X instead: two ticks of them, which is what
 * X costs (its count dialog is answered a tick after it opens).
 */
export const MIX_PACKET_LIMIT = 2 * PACKETS_A_TICK;
/** Times a transfer sends a move's packets: the first, and once more if some of it is missing. */
export const TRANSFER_ATTEMPTS = 2;
/** bank.rs2 and bank_deposit.rs2: why a transfer moved less than asked. Sending it again would get the same answer. */
const REFUSED =
    /enough inventory space|carry all that|enough space in your bank|full stack of that item|banking this item|more urgent things|can't bank|members account/i;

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

export type MoveResult = DepositResult | WithdrawResult;

export interface TransferOptions {
    /** Close the bank behind the last packet, in the same tick; the result is then confirmed with it shut. */
    close?: boolean;
    /**
     * With `close`: actions of which the first shuts the bank at once (a walk click, not a close), sent behind the
     * last packet in place of the close, so they land in the same tick. None, or every one refused by the client,
     * and the close is sent as usual. Asked again for each send that closes, with the state it goes on.
     */
    behind?: (s: BotWorldState) => BotAction[];
    /** Called after a send with those of `behind`'s actions that left the client, when any did. */
    sentBehind?: (actions: readonly BotAction[]) => void;
    /**
     * Walks back to `from`, where the transfer started, before a resend opens the bank again after a walk click went
     * out behind it: a booth is seen only from nearby and openBank does not walk. The caller's, as the walk op
     * imports this one.
     */
    walkBack?: (from: Tile) => Op<{ ok: boolean; message?: string }>;
    /** Withdraw as banknotes (the note/item toggle, which is sticky server-side, is synced first). */
    asNote?: boolean;
}

/** One move being made: what it started from, what it should come to, and how its packets went. */
interface Pending {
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

const heldFor = (s: BotWorldState, p: Pick<Pending, 'id' | 'name' | 'deposit'>, asNote: boolean) =>
    !p.deposit && asNote
        ? s.inventory.filter(i => i.name === p.name).reduce((n, i) => n + i.count, 0)
        : countItemId(s, p.id);

const movedIn = (s: BotWorldState, p: Pending, asNote: boolean) => {
    const held = heldFor(s, p, asNote);
    return Math.max(0, p.deposit ? p.before - held : held - p.before);
};

/**
 * Whether no more of `p` will arrive: all of it has; its one packet has moved what it could (the server moves what
 * fits); or a withdrawal has filled the inventory.
 */
function landed(s: BotWorldState, p: Pending, asNote: boolean): boolean {
    const moved = movedIn(s, p, asNote);
    if (moved >= p.want) return true;
    return moved > p.movedAtSend && (p.packets === 1 || (!p.deposit && s.inventory.length >= INVENTORY_SLOTS));
}

/**
 * Whether no packet of `p` can still move anything, for the bank record: all of it moved, its one packet did, or the
 * pack is full of an item that does not stack. (`landed` ends a wait sooner: more may still join a stack in a full pack.)
 */
function over(s: BotWorldState, p: Pending, asNote: boolean): boolean {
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

/** What a move came to, in deposit's and withdraw's results. */
function moveResult(s: BotWorldState, p: Pending, asNote: boolean): MoveResult {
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
function bankAfter(before: readonly BankItem[], s: BotWorldState, pending: readonly Pending[], asNote: boolean) {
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

/**
 * Makes every move with the bank open, sending their packets together, at most BATCH_PACKETS at a time (the server
 * reads PACKETS_A_TICK a tick, in order, so deposits make room for the withdrawals behind them), and confirming each
 * send from the inventory. What is missing once every move has been sent is sent once more, unless the game said why
 * not. Amounts go as 10s, 5s, 1s and All (packetAmounts). Each move must name a different item: they are confirmed by
 * inventory count. The results are deposit's and withdraw's, in the order of `moves`. With `close` the bank is shut by a packet behind
 * the last move's, or by `behind`'s actions (and opened again for a resend).
 */
export function* transfer(ctx: ActionContext, moves: readonly Move[], opts: TransferOptions = {}): Op<MoveResult[]> {
    let s = ctx.state();
    const asNote = opts.asNote ?? false;
    const all = (failure: Failure<TransferFailure>): MoveResult[] =>
        moves.map(m => ({ ...failure, ...('deposit' in m ? { amountDeposited: 0 } : { amountWithdrawn: 0 }) }));
    if (!s.bank.isOpen) return all({ ok: false, reason: 'bank-not-open', message: 'Bank is not open' });

    if (moves.some(m => 'withdraw' in m) && s.bank.noteMode !== asNote) {
        const toggled = yield* send({
            type: 'clickComponent',
            componentId: asNote ? NOTE_COMPONENT : ITEM_COMPONENT,
            reason: `withdraw as ${asNote ? 'note' : 'item'}`,
        });
        if (!toggled.success) return all({ ok: false, reason: 'send-failed', message: toggled.message });
        const t = yield* wait('bank note mode', st => st.bank.noteMode === asNote, NOTE_TOGGLE_WAIT_TICKS);
        if (t.kind === 'timeout') {
            const message = `Bank ${asNote ? 'note' : 'item'} withdrawal toggle did not register`;
            return all({ ok: false, reason: 'timeout', message });
        }
        s = t.state;
    }

    const listed = s.bank.items;
    const pending = moves.map((move): Pending => {
        const depositing = 'deposit' in move;
        const { id, name } = depositing ? move.deposit : move.withdraw;
        const before = heldFor(s, { id, name, deposit: depositing }, asNote);
        const available = depositing ? before : (listed.find(i => i.id === id)?.count ?? 0);
        const requested = move.amount === 'all' ? available : move.amount;
        const want = Math.min(requested, available);
        const fresh = { packets: 0, movedAtSend: 0, refusedSend: null, unsent: false };
        return { move, id, name, deposit: depositing, before, requested, want, ...fresh };
    });
    let stop = false;
    // What goes behind the last packet takes its place among the packets of a send.
    const limit = BATCH_PACKETS - ((opts.close && opts.behind?.(s).length) || 0);
    let sent = false;
    /** The moves sent that may still have packets on the way. */
    let unanswered: Pending[] = [];
    const me = s.player;
    const from = me ? { level: me.level, x: me.worldX, z: me.worldZ } : undefined;
    let walkedOff = false;
    try {
        for (let attempt = 0; attempt < TRANSFER_ATTEMPTS && !stop; attempt++) {
            // The moves this attempt has not sent yet. A send takes whole moves (none is over MIX_PACKET_LIMIT).
            let unsent = pending.filter(p => !landed(s, p, asNote));
            while (unsent.length > 0) {
                if (!s.bank.isOpen) {
                    // Shut behind the last send (or by someone else, when it is left open): only our own is opened again.
                    if (walkedOff && from && opts.walkBack) {
                        const back = yield* opts.walkBack(from);
                        if (!back.ok) yield* log(`walk back to the bank failed: ${back.message}`);
                        walkedOff = false;
                    }
                    const again = opts.close ? yield* openBank(ctx) : undefined;
                    if (!again?.ok) {
                        stop = true;
                        break;
                    }
                    s = ctx.state();
                }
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
                if (actions.length === 0) break;
                const closing = !!opts.close && later.length === 0;
                const close: BotAction = { type: 'closeModal', reason: 'close bank' };
                const behind = closing ? (opts.behind?.(s) ?? []) : [];
                const tail = behind.length > 0 || !closing ? behind : [close];
                const cursor = messageCursor(s);
                const refused = (st: BotWorldState) => messageSince(st, cursor, REFUSED) !== null;
                if (!sent) ctx.noteBank('moving');
                sent = true;
                unanswered = [...unanswered.filter(p => !sending.includes(p)), ...sending];
                const results = yield* sendAll([...actions, ...tail]);
                for (const p of sending) p.unsent = true;
                for (const [i, owner] of owners.entries()) {
                    const r = results[i]!;
                    if (r.success) owner.unsent = false;
                    else owner.refusedSend = r.message;
                }
                // Nothing left the client: waiting would only time out.
                if (owners.every((_, i) => !results[i]!.success)) {
                    // Lost with the line or the game client: what is still to go goes to the next one, once a click
                    // whose answer alone was lost has had time to show.
                    if (owners.some((_, i) => results[i]!.reason !== 'disconnected')) stop = true;
                    if (!stop) yield* ticks(LOST_SEND_TICKS);
                    s = ctx.state();
                    break;
                }
                const wentBehind: BotAction[] = [];
                for (const [i, action] of behind.entries()) {
                    const r = results[actions.length + i]!;
                    if (r.success) wentBehind.push(action);
                    else yield* log(`${action.reason}, sent behind the last bank click, refused: ${r.message}`);
                }
                if (wentBehind.length > 0) {
                    walkedOff ||= wentBehind.some(x => x.type === 'walkTo');
                    opts.sentBehind?.(wentBehind);
                }
                // None of what was to shut the bank left the client: the close does it.
                if (behind.length > 0 && wentBehind.length === 0) yield* send(close);
                const w = yield* confirmBatch(ctx, {
                    label: `bank transfer of ${sending.map(p => p.name).join(', ')}`,
                    packets: actions.length + behind.length,
                    before: s,
                    progress: st => sending.map(p => movedIn(st, p, asNote)).join(),
                    done: st => sending.every(p => landed(st, p, asNote)) && (!closing || bankClosed(st)),
                    refused,
                    ...(!closing && { shut: st => !st.bank.isOpen }),
                    packetWait: BANK_TRANSFER_WAIT_TICKS,
                });
                s = w.state;
                // A refusal ends the resends; the moves not sent yet still go.
                if (refused(s)) stop = true;
                unanswered = unanswered.filter(p => !over(s, p, asNote));
                unsent = later;
            }
        }
    } finally {
        // The record is worked out from the pack: after a close in the same tick the server sends no bank update,
        // and a stop (a plan's `until`) can cancel the op on the very state that first shows the pack changed.
        // Moves the pack does not show yet are not guessed: the counts are then not sure.
        if (sent) {
            const now = ctx.state();
            const counts = bankAfter(listed, now, pending, asNote);
            ctx.noteBank({ counts, sure: unanswered.every(p => over(now, p, asNote)) });
        }
    }
    return pending.map(p => moveResult(s, p, asNote));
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
