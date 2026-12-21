// Dusty-key prep (the fresh Iron Man route, before dusty-key): take the Dramen staff off, bank it, hold the Dragon
// longsword and food.
import { definePlan, phase, type PlanView } from '@conductor/lib/plan';
import { orShark, unequipAll, walk } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';

/** Fewer food than this held sends the prep to the bank. */
const DK_MIN_FOOD = 8;
/** What the bank trip takes. */
const DK_FOOD = 12;

const staffWorn = (v: PlanView) => v.worn('Dramen staff') > 0;
const foodN = (v: PlanView) => v.inv('Swordfish') + v.inv('Shark');
const hasSword = (v: PlanView) => v.held('Dragon longsword') > 0;
/** Zanaris (wiki/world/areas.ts): other places underground, Taverley Dungeon among them, cannot walk to its bank. */
const inZanaris = (v: PlanView) => v.x >= 3136 && v.x <= 3263 && v.z >= 9472 && v.z <= 9599;

/**
 * The plan's end, and the route's `until` for this prep: set up for the Jailer, or past needing to be (with the Jail key
 * or the Dusty key held no fight is left, and a bank trip would deposit the Jail key).
 */
export const dkReady = (v: PlanView): boolean =>
    v.inv('Dusty key') > 0 || v.inv('Jail key') > 0 || (!staffWorn(v) && foodN(v) >= DK_MIN_FOOD && hasSword(v));

export default definePlan({
    name: 'dk-prep',
    description: `Dusty key prep: staff banked, Dragon longsword and at least ${DK_MIN_FOOD} Swordfish or Shark held (${DK_FOOD} taken); done at once with the Jail or Dusty key held.`,
    until: dkReady,
    progress: v => [staffWorn(v), foodN(v), v.inv('Dramen staff'), hasSword(v)].join('|'),
    phases: [
        // Inside the Zanaris market no bank is reachable: step out through the (free) door first.
        walk('leave-market', { x: 3212, z: 9551 }, v => inZanaris(v) && v.x > 3238, { maxFails: 3 }, { tolerance: 3 }),
        unequipAll('strip-staff', v => staffWorn(v), { maxFails: 2 }),
        phase(
            bank,
            v => ({
                // the Zanaris bank in Zanaris; elsewhere the nearest (the staff is off, Zanaris may be out of reach)
                area: inZanaris(v) ? { x: 3153, z: 9578, radius: 4 } : undefined,
                depositAllExcept: ['Dragon longsword', 'Mithril platebody', 'Mithril platelegs'],
                withdraw: [
                    {
                        item: 'Dragon longsword',
                        count: 1,
                        upTo: true,
                        fillTo: { items: ['Dragon longsword'], count: 1 },
                    },
                    ...orShark('Swordfish', DK_FOOD),
                ],
            }),
            { name: 'bank-staff', when: v => !staffWorn(v) && (foodN(v) < DK_MIN_FOOD || !hasSword(v)) },
        ),
    ],
});
