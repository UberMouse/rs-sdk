// Weapon poison on the Dragon dagger before Slayer: the poisoned one lasts for good and is worth about 2% of the block's fight
// ticks (conductor/tools/damage.ts). The Herblore part brews Weapon poison for its XP and banks it.
import { definePlan, type PlanView } from '@conductor/lib/plan';
import { bankAt, combine, unequipAll, upTo } from '@conductor/plans/lib/phases';
import { MELEE_WEAPON, owned } from '@conductor/plans/lib/ironman';
import { exact } from '@conductor/lib/intents';

const PLAIN = MELEE_WEAPON.name;
const POISONED = exact('Dragon dagger(p)', 'what the leg makes');
const POISON = 'Weapon poison';

/** A plain dagger is owned, no poisoned one, and a poison for it (a bank not seen yet counts as having one). */
export const poisonWanted = (v: PlanView) =>
    v.worn(POISONED) + owned(v, POISONED) === 0 &&
    v.worn(PLAIN) + owned(v, PLAIN) > 0 &&
    (v.bank('Coins') === undefined || owned(v, POISON) > 0);

export default definePlan({
    name: 'poison-dagger',
    description: 'Use a banked Weapon poison on the Dragon dagger.',
    bankNeeds: [{ item: PLAIN }, { item: POISON }],
    needsUnless: v => v.held(POISONED) > 0,
    until: v => v.inv(POISONED) > 0,
    phases: [
        combine('poison', { use: `^${POISON}$`, on: `^${PLAIN}$` }, v => v.inv(POISON) > 0 && v.inv(PLAIN) > 0, {
            onFail: 'retry',
            maxFails: 2,
        }),
        bankAt(
            'bank',
            undefined,
            { keep: ['Coins', PLAIN], take: [upTo(PLAIN, 1), upTo(POISON, 1)] },
            v => v.worn(PLAIN) === 0 && (v.inv(POISON) === 0 || v.inv(PLAIN) === 0),
            { onFail: 'retry', maxFails: 2 },
        ),
        unequipAll('unwield', v => v.worn(PLAIN) > 0, { onFail: 'retry', maxFails: 2 }),
    ],
});
