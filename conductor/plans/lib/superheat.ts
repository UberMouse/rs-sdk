// The phases the superheat smithing plans share: iron ore superheated (worn Staff of fire, Nature runes, never coal), its
// bars forged into platebodies at an anvil, five each.
import { type Phase, phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import smithing from '@conductor/tasks/smithing';
import spellItems from '@conductor/tasks/spell-items';

export type Spot = { x: number; z: number };
export type Area = Spot & { radius: number };

export const magic43 = { 'Magic 43+': (v: PlanView) => v.level('Magic') >= 43 };
/** Bars for a platebody. */
export const barsHeld = (v: PlanView) => v.inv('Iron bar') >= 5;
export const far = (v: PlanView, c: Spot, r: number) => !nearSpot(v, c, r);

/** Forges at `anvil` once `forges` holds, and walks to `stand` beside it first. */
export const forge = (
    anvil: Area,
    stand: Spot,
    how: { quantity?: 5; onDone?: 'drop' } = {},
    forges: Predicate = barsHeld,
    waypoints?: Spot[],
): Phase[] => [
    phase(
        smithing,
        { mode: 'smith', bar: 'iron', product: 'platebody', ...how, area: anvil },
        { name: 'smith', when: v => forges(v) && v.inv('Hammer') > 0 && !far(v, anvil, 8) },
    ),
    walk('to-anvil', stand, v => forges(v) && far(v, anvil, 8), undefined, {
        tolerance: 3,
        ...(waypoints && { waypoints }),
    }),
];

export const castIron = phase(
    spellItems,
    { spell: 'superheat', item: '^iron ore$' },
    { name: 'cast', when: v => v.inv('Iron ore') > 0 && v.inv('Nature rune') > 0 },
);
