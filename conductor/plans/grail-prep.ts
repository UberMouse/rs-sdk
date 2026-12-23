// Holy Grail prep (fresh-account variant): the plan assumes Excalibur and the armour are banked, the pack holds 290-300
// coins (fares are counted by the coin total) and nothing is worn (Entrana's boat refuses gear). Strip, bank all but the teleport runes, take those and 300 coins.
import { isTeleportRune, TELEPORT_KIT } from '@conductor/lib/teleport-kit';
import { definePlan, phase } from '@conductor/lib/plan';
import { unequipAll } from '@conductor/plans/lib/phases';
import { takeRunes } from '@conductor/plans/lib/rune-kit';
import bank from '@conductor/tasks/bank';

const worn = (v: { state: { equipment: unknown[] } }) => v.state.equipment.length;
/** Slots held by anything but the teleport runes, which stay in the pack. */
const packed = (v: { state: { inventory: { name: string }[] } }) =>
    v.state.inventory.filter(i => !isTeleportRune(i.name)).length;
export default definePlan({
    name: 'grail-prep',
    description: 'Holy Grail prep: unequip, bank everything but the teleport runes, hold 300 coins.',
    until: v => worn(v) === 0 && v.inv('Coins') >= 290 && v.inv('Coins') <= 300 && packed(v) === 1,
    progress: v => [worn(v), v.inv('Coins'), packed(v)].join('|'),
    phases: [
        // Merlin's Crystal ends with a pack too full for the worn gear to come off into (1 free slot for 4 pieces).
        phase(
            bank,
            { depositAllExcept: ['Coins', ...TELEPORT_KIT] },
            { name: 'make-room', when: v => worn(v) > v.free },
        ),
        unequipAll('strip', v => worn(v) > 0),
        phase(
            bank,
            { depositAllExcept: TELEPORT_KIT, withdraw: [...takeRunes, { item: 'Coins', count: 300 }] },
            { name: 'bank-all', when: v => worn(v) === 0 && !(v.inv('Coins') <= 300 && packed(v) === 1) },
        ),
    ],
});
