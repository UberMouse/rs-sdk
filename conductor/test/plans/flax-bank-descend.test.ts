// The upstairs Stronghold bank shares its floor with the spinning wheel: `descend` is for the wheel floor alone, and
// from the bank the walk to the field takes its own stairs.
import { describe, expect, test } from 'bun:test';
import type { PlanDef } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import { place } from '../../lib/places';
import crafting80 from '../../plans/crafting80';
import flaxGnomeSpin from '../../plans/flax-gnome-spin';
import { world } from '../world';

const BANK = place('bank:gnome-stronghold-bank').area(4);
const WHEEL = { x: 2475, z: 3399 };

/** The phase chosen for an empty pack at Crafting 20 on level 1 at `at`. */
function chosen(plan: PlanDef, at: { x: number; z: number }) {
    const s = world()
        .skill('Crafting', 20)
        .player({ at: { x: at.x, z: at.z, level: 1 } })
        .build();
    const v = planView(s, {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
        last: null,
        bank: null,
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
    });
    return plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
}

for (const plan of [flaxGnomeSpin, crafting80]) {
    describe(`${plan.name} on level 1`, () => {
        test('picks from the bank, not by the wheel’s stairs', () => expect(chosen(plan, BANK)).toBe('pick'));
        test('descends from the wheel', () => expect(chosen(plan, WHEEL)).toBe('descend'));
    });
}
