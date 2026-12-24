// Ported from sdk/actions.ts openBank, closeBank, depositItem, withdrawItem @ 4c2069cc0
// The bank ops, by subject in bank/: the counter (counter.ts), a transfer of any number of moves (transfer.ts, over the
// pure moves.ts), and depositing and withdrawing by item or pattern (items.ts).
export {
    CLOSE_BANK_WAIT_TICKS,
    OPEN_BANK_WAIT_TICKS,
    bankBeside,
    bankInView,
    bankShutOff,
    closeBank,
    openBank,
    withBank,
} from './bank/counter';
export { packetAmounts, type DepositResult, type Move, type MoveResult, type WithdrawResult } from './bank/moves';
export {
    BANK_TRANSFER_WAIT_TICKS,
    ITEM_COMPONENT,
    NOTE_COMPONENT,
    NOTE_TOGGLE_WAIT_TICKS,
    TRANSFER_ATTEMPTS,
    transfer,
} from './bank/transfer';
export { combineDeposits, deposit, onePerId, rowShares, withdraw } from './bank/items';
