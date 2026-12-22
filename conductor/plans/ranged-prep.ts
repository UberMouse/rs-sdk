// Ranged 1 -> 40 on Lumbridge chickens (Shortbow, Iron arrows from Lowe's); ranged-dragons takes over from there.
import { definePlan, phase } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import combat from '@conductor/tasks/combat';
import shop from '@conductor/tasks/shop';
import type { PlanView } from '@conductor/lib/plan';

const chickens = { x: 3231, z: 3295, radius: 8 };
const food = ['Swordfish', 'Tuna', 'Shark'];
const MIN_ARROWS = 30;

const arrows = (v: PlanView): number => v.held('Iron arrow');
const hasBow = (v: PlanView): boolean => v.held('Shortbow') > 0;

export default definePlan({
    name: 'ranged-prep',
    description: "Ranged 1 -> 40 on Lumbridge chickens with a Shortbow and Iron arrows from Lowe's",
    requires: { 'combat level 5+': v => (v.state.player?.combatLevel ?? 0) >= 5 },
    // Lowe's sells the Shortbow (50 gp) and two lots of 500 Iron arrows (1,500 each): 3,050 gp, from pack or bank.
    bankNeeds: [{ item: 'Coins', count: 3050 }],
    needsUnless: v => hasBow(v) && arrows(v) >= MIN_ARROWS,
    until: v => v.level('Ranged') >= 40,
    phases: [
        phase(
            combat,
            {
                target: 'Chicken',
                skill: 'Ranged',
                weapon: 'Shortbow',
                ammo: 'Iron arrow',
                area: chickens,
                food,
                loot: ['Iron arrow'],
            },
            {
                name: 'ranged',
                when: v => v.level('Ranged') < 40 && hasBow(v) && arrows(v) >= MIN_ARROWS,
                until: v => v.level('Ranged') >= 40,
            },
        ),
        phase(
            shop,
            { npc: 'Lowe', at: { x: 3232, z: 3423 }, buy: [{ item: 'Iron arrow', count: 500, maxUnitPrice: 40 }] },
            {
                name: 'more-arrows',
                when: v => v.level('Ranged') < 40 && hasBow(v) && arrows(v) < MIN_ARROWS && v.free >= 3,
            },
        ),
        phase(
            shop,
            {
                npc: 'Lowe',
                at: { x: 3232, z: 3423 },
                buy: [
                    { item: 'Shortbow', count: 1, maxUnitPrice: 150 },
                    { item: 'Iron arrow', count: 500, maxUnitPrice: 40 },
                ],
            },
            {
                name: 'starter',
                obtains: ['Shortbow', 'Iron arrow'],
                when: v => v.level('Ranged') < 40 && !hasBow(v) && v.inv('Coins') >= 3100 && v.free >= 3,
            },
        ),
        phase(
            bank,
            {
                area: { x: 3254, z: 3420, radius: 3 },
                depositAllExcept: [
                    'Dusty key',
                    'Coins',
                    'Swordfish',
                    'Tuna',
                    'Salmon',
                    'Shark',
                    'Shortbow',
                    'Iron arrow',
                ],
            },
            {
                name: 'tidy',
                when: v => v.level('Ranged') < 40 && v.free < 3 && arrows(v) < MIN_ARROWS && v.inv('Coins') >= 3100,
            },
        ),
        phase(
            bank,
            { area: { x: 3254, z: 3420, radius: 3 }, withdraw: [{ item: 'Coins', count: 22000 }] },
            {
                name: 'coins',
                when: v => v.level('Ranged') < 40 && !hasBow(v) && v.inv('Coins') < 3100,
                onFail: 'continue',
                maxFails: 2,
            },
        ),
    ],
});
