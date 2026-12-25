// New Dramen staffs after Lost City, for an account that has none left (a death drops the one carried): the quest's own
// trip (plans/lost-city.ts) from Draynor's bank to the shed, where the Tree Spirit does not come again.
import { boatOut, caveSteps, inWild, mainland, outOfWild, STAFF } from '@conductor/plans/lost-city';
import { fishLeft, healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import { finished, questSteps, raw } from '@conductor/plans/lib/quest-steps';

/** Food to board with, of any kind: only the zombies that drop the axe are fought, and the Slayer block leaves no better. */
const LEAST_FOOD = 5;
/** Of the weakest kind, a Trout. */
const LEAST_HP = 7 * LEAST_FOOD;
const HEALS = 0;

export default questSteps('zanaris', {
    name: 'recut-dramen',
    description: 'New Dramen staffs from the Entrana dungeon after Lost City, brought back to the mainland.',
    requires: { 'Lost City done': v => v.questDone('zanaris') },
    fails: { retry: 3 },
    healAtBank: healsAfterDeath([fishLeft(HEALS, LEAST_FOOD)]),
    kit: [{ item: /^knife$/i, label: 'Knife' }],
    until: v => v.held(STAFF) > 0 && mainland(v) && !inWild(v),
    progress: v => [v.inv(STAFF), v.inv('Dramen branch'), v.inv(/ axe$/i), mainland(v), inWild(v)].join('|'),
    steps: [...outOfWild, raw(toHeal), ...caveSteps, boatOut([finished('zanaris'), mainland], LEAST_HP, HEALS)],
});
