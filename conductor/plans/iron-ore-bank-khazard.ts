// Iron ore into the bank for the Smithing 87 -> 99 platebody run (about 588 ore) plus the Magic 99 superheat casts (about
// 811 in all): mine the 9 iron rocks at Port Khazard (2631,3142) with an adamant pickaxe until the pack is full, bank at
// Yanille, walk back. Stops with `until` at ORE banked, which feeds the banked-ore superheat loop.
import type { Intent } from '@conductor/lib/intents';
import { definePlan, phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { place } from '@conductor/lib/places';
import { bankAt } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import mining from '@conductor/tasks/mining';
import travel from '@conductor/tasks/travel';

// Level 0 named: the plan may start in the Magic Guild (floor 1), where a bank walk would otherwise stay on that floor.
const yanilleBank = { ...place('bank:yanille-bank').area(3), level: 0 };
const mine = { x: 2631, z: 3142, radius: 11 };
/** On the run from the Yanille bank to the mine, near enough for one click: the bank's last click walks off to it. */
const WAY_TO_MINE = { x: 2623, z: 3125 };
/** Iron ore banked: what the Smithing 87 -> 99 platebody run needs (about 588) and the casts to Magic 99 (about 811). */
const ORE = 811;
const far = (v: PlanView, c: { x: number; z: number }, r: number) => !nearSpot(v, c, r);

const PICK: Intent = { best: 'pickaxe', where: { tier: { min: 31 } } };

/** The plan to another end: `plans/iron-ore-ironman.ts`. */
export const ironOreKhazard = (name: string, description: string, enough: Predicate) =>
    definePlan({
        name,
        description,
        bankNeeds: [{ item: PICK, label: 'Adamant or Rune pickaxe' }],
        until: enough,
        phases: [
            // Not a `kit`: the kit fetch banks only from the surface with a bank in view, and the plan can start in the
            // Magic Guild (floor 1) right after the rune purchase.
            bankAt('fetch-pick', yanilleBank, { keep: ['Coins'], take: [PICK] }, v => v.held(PICK) === 0),
            phase(
                bank,
                { area: yanilleBank, depositAllExcept: [PICK, 'Coins'], walkOut: WAY_TO_MINE },
                { name: 'bank-ore', when: v => v.inv('Iron ore') > 0 && (v.full || far(v, mine, 14)) },
            ),
            phase(travel, { to: { x: 2631, z: 3141 }, tolerance: 3 }, { name: 'to-mine', when: v => far(v, mine, 10) }),
            phase(mining, { rock: 'iron', onFull: 'stop', area: mine }, { name: 'mine', when: () => true }),
        ],
    });

export default ironOreKhazard(
    'iron-ore-bank-khazard',
    `Mine iron at Port Khazard and bank it at Yanille until ${ORE} ore are banked`,
    v => (v.bank('Iron ore') ?? 0) >= ORE,
);
