// A Magic shortbow (Ranged 50, the best bow the Ranged block can shoot) from one Magic log: chop it at Seers, cut it, string it from the banked Bow strings.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import fletching from '@conductor/tasks/fletching';
import woodcutting from '@conductor/tasks/woodcutting';

const UNSTRUNG_MAGIC_SHORTBOW = 72;
const SEERS_BANK = { x: 2726, z: 3495, radius: 3, level: 0 };
const unstrung = (v: PlanView) =>
    v.state.inventory.filter(i => i.id === UNSTRUNG_MAGIC_SHORTBOW).reduce((n, i) => n + i.count, 0);
/** The bow is made once it is held strung: the strung and the unstrung bow share a name, the unstrung one has its own id. */
const strungBow = (v: PlanView) =>
    v.state.inventory.filter(i => /^magic shortbow$/i.test(i.name) && i.id !== UNSTRUNG_MAGIC_SHORTBOW).length +
    v.state.equipment.filter(i => /^magic shortbow$/i.test(i.name)).length;

export default definePlan({
    name: 'ranged-bow',
    description: 'One Magic shortbow: Magic log from the Seers trees, cut and strung with a banked Bow string',
    requires: {
        'fletching 80+': v => v.level('fletching') >= 80,
        'woodcutting 75+': v => v.level('woodcutting') >= 75,
    },
    until: v => strungBow(v) > 0,
    phases: [
        phase(
            fletching,
            { product: 'short bow', logs: 'Magic logs', string: true, batch: 1 },
            {
                name: 'cut-and-string',
                when: v => (v.inv('Magic logs') > 0 || unstrung(v) > 0) && v.inv('Bow string') > 0,
            },
        ),
        phase(
            bank,
            {
                area: SEERS_BANK,
                depositAllExcept: ['Knife', 'Bow string', 'Steel axe'],
                withdraw: [
                    { item: 'Knife', count: 1, upTo: true },
                    { item: 'Bow string', count: 1, upTo: true },
                    { item: 'Steel axe', count: 1, upTo: true },
                ],
            },
            {
                name: 'kit',
                when: v =>
                    v.held('Magic logs') === 0 &&
                    unstrung(v) === 0 &&
                    (v.inv('Knife') === 0 || v.inv('Bow string') === 0),
            },
        ),
        phase(
            woodcutting,
            { tree: 'magic', onFull: 'stop', area: { x: 2700, z: 3397, radius: 8, level: 0 } },
            { name: 'chop', until: v => v.inv('Magic logs') >= 1 },
        ),
    ],
});
