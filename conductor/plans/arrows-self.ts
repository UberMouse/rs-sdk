// Self-made arrows from banked supplies: Mithril bars -> arrowtips at the Varrock West anvil (15 a bar), Feathers on Arrow shafts -> Headless
// arrows, tips on those -> Mithril arrows, banked. Needs the bars, shafts and feathers banked (mining and smelting the bars is not here:
// adamantite has only 3 rocks at an 800-tick respawn and mithril ~5 at 400; feathers are 2 gp at the fishing shops, shafts are cut from logs).
// 24 bars a trip is 360 arrows; with the arrows picked up again in combat (20% of shots are lost) ~600 arrows are the whole Ranged 78 -> 99 bill.
import { definePlan, phase } from '@conductor/lib/plan';
import type { PlanView } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import fletching from '@conductor/tasks/fletching';
import smithing from '@conductor/tasks/smithing';

/** The metal this plan makes arrows of; Fletching and Smithing need 45 and 55 for mithril (adamant 60 and 75). */
const METAL = 'Mithril';
const BAR = 'mithril' as const;
const BARS_PER_TRIP = 24;
const TARGET_ARROWS = 1800;
const ANVIL = { x: 3188, z: 3421, radius: 5 };
const BANK = { x: 3185, z: 3436, radius: 4 };
const bar = `${METAL} bar`;
const tips = `${METAL} arrowtips`;
const arrow = `${METAL} arrow`;

const arrowsBanked = (v: PlanView) => (v.bank(arrow) ?? 0) + v.held(arrow);

export default definePlan({
    name: 'arrows-self',
    description: `${METAL} arrows from banked bars, Feathers and Arrow shafts: smith the tips, make Headless arrows, put the tips on`,
    requires: { 'Smithing 55+': v => v.level('Smithing') >= 55, 'Fletching 45+': v => v.level('Fletching') >= 45 },
    until: v => arrowsBanked(v) >= TARGET_ARROWS,
    phases: [
        phase(
            fletching,
            { product: arrow.toLowerCase() },
            { name: 'arrows', when: v => v.inv(tips) > 0 && v.inv('Headless arrow') > 0 },
        ),
        phase(
            fletching,
            { product: 'headless arrow' },
            { name: 'headless', when: v => v.inv('Feather') > 0 && v.inv('Arrow shaft') > 0 && v.inv(bar) === 0 },
        ),
        phase(
            smithing,
            { mode: 'smith', bar: BAR, product: 'arrowtips', area: ANVIL },
            { name: 'tips', when: v => v.inv(bar) > 0 && v.inv('Hammer') > 0 },
        ),
        phase(
            bank,
            {
                area: BANK,
                depositAllExcept: ['Hammer', 'Coins', 'Dusty key'],
                withdraw: [
                    { item: 'Hammer', count: 1, upTo: true },
                    { item: bar, count: BARS_PER_TRIP, upTo: true },
                    { item: 'Feather', count: BARS_PER_TRIP * 15, upTo: true },
                    { item: 'Arrow shaft', count: BARS_PER_TRIP * 15, upTo: true },
                ],
            },
            { name: 'bank', when: v => v.inv(bar) === 0 && (v.inv(tips) === 0 || v.inv('Headless arrow') === 0) },
        ),
    ],
});
