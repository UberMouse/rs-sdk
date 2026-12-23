// The teleport runes a leg's walks cast, taken from a bank the bot already stands in: a leg's prep where the leg before
// banked them.
import { BANK_STAND_RADIUS, BANKS } from '@conductor/lib/banks';
import { chebyshev } from '@conductor/lib/connectors';
import type { PlanView } from '@conductor/lib/plan';
import type { PrepLeg } from '@conductor/lib/route';
import { TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { upTo } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';

/** Every teleport rune the bank has, as a bank stop's withdrawals. */
export const takeRunes = TELEPORT_KIT.map(rune => upTo(rune, 100_000));

const atBank = (v: PlanView) =>
    BANKS.some(b => b.auto && b.stand.level === v.floor && chebyshev(b.stand, v) <= BANK_STAND_RADIUS + 4);

/** Skipped away from a bank and with none banked: the runes are worth no detour. */
export const runeKit: PrepLeg = {
    name: 'rune-kit',
    task: bank,
    params: { depositAllExcept: ['Coins', ...TELEPORT_KIT], withdraw: takeRunes },
    until: v => !atBank(v) || TELEPORT_KIT.every(rune => !v.bank(rune)),
    maxTicks: 200,
};
