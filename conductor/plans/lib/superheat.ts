// The phases the superheat smithing plans share: iron ore superheated (worn Staff of fire, Nature runes, never coal), its
// bars forged into platebodies at an anvil, five each.
import { type Phase, phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import { bankAt, upTo, walk } from '@conductor/plans/lib/phases';
import { nearSpot } from '@conductor/plans/lib/view';
import mining from '@conductor/tasks/mining';
import smithing from '@conductor/tasks/smithing';
import spellItems from '@conductor/tasks/spell-items';

type Spot = { x: number; z: number };
type Area = Spot & { radius: number };

export const PICK = 'Adamant pickaxe';
export const magic43 = { 'Magic 43+': (v: PlanView) => v.level('Magic') >= 43 };
/** Bars for a platebody. */
export const barsHeld = (v: PlanView) => v.inv('Iron bar') >= 5;
const far = (v: PlanView, c: Spot, r: number) => !nearSpot(v, c, r);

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

/** What the banked-ore plans want in the bank. */
export const BANKED = [
    { item: 'Nature rune', count: 30 },
    { item: 'Iron ore', count: 25 },
];
/** More natures than a leg holds, so `upTo` takes the whole banked stack. */
const NATURES = 2000;
/** Banks the platebodies and takes the next 25 ore, unless `forges` still holds. */
export const fetchOre = (area: Area, forges: Predicate = barsHeld): Phase =>
    bankAt(
        'bank',
        area,
        {
            // The natures stay in the pack (one stack slot): the first visit takes the whole banked stack and later ones
            // skip the entry (an `upTo` with none banked), so a cycle is one deposit and one withdraw.
            keep: ['Hammer', 'Nature rune'],
            take: [upTo('Nature rune', NATURES), { item: 'Iron ore', count: 25 }],
        },
        // Also with ore held and the natures banked (the state an ore leg can leave): deposit it, take both.
        v => (v.inv('Iron ore') === 0 || (v.inv('Nature rune') === 0 && v.bank('Nature rune') !== 0)) && !forges(v),
    );

const wants = (v: PlanView) => v.inv(PICK) > 0 && v.inv('Iron ore') === 0;
/** Walks to `stand` in the iron `mine` and mines a pack of ore there. */
export const mineIron = (mine: Area, stand: Spot, reach: number, walkExtra: { waypoints?: Spot[] } = {}): Phase[] => [
    walk('to-mine', stand, v => wants(v) && far(v, mine, reach), undefined, { tolerance: 4, ...walkExtra }),
    phase(
        mining,
        { rock: 'iron', onFull: 'stop', area: mine },
        { name: 'mine', when: v => wants(v) && !far(v, mine, reach) },
    ),
];
