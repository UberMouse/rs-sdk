// Holy Grail prep (fresh-account variant): the plan assumes Excalibur and the armour are banked, the pack holds 290-300
// coins (fares are counted by the coin total) and nothing is worn (Entrana's boat refuses gear). Strip, bank all, take 300 coins.
import { definePlan, phase } from '@conductor/lib/plan';
import { unequipAll } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';

const worn = (v: { state: { equipment: unknown[] } }) => v.state.equipment.length;
const packed = (v: { state: { inventory: unknown[] } }) => v.state.inventory.length;
export default definePlan({
    name: 'grail-prep',
    description: 'Holy Grail prep: unequip, bank everything, hold 300 coins.',
    until: v => worn(v) === 0 && v.inv('Coins') >= 290 && v.inv('Coins') <= 300 && packed(v) === 1,
    progress: v => [worn(v), v.inv('Coins'), packed(v)].join('|'),
    phases: [
        unequipAll('strip', v => worn(v) > 0),
        phase(
            bank,
            { depositAllExcept: [], withdraw: [{ item: 'Coins', count: 300 }] },
            { name: 'bank-all', when: v => worn(v) === 0 && !(v.inv('Coins') <= 300 && packed(v) === 1) },
        ),
    ],
});
