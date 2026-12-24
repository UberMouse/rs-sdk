// The end of Magic for an account the Guild sold too few Nature runes: Camelot and Falador Teleport by turns, a Law rune and
// some 1,294 XP a cast, with the Staff of air worn. The Laws are the ones body-runecraft makes at its altar (2.8 ticks each).
import { exact } from '@conductor/lib/intents';
import { definePlan, levelAtLeast, phase, type PlanView } from '@conductor/lib/plan';
import { MAX_XP } from '@conductor/lib/xp';
import { owned, xpOf } from '@conductor/plans/lib/ironman';
import { upTo, wear } from '@conductor/plans/lib/phases';
import bank from '@conductor/tasks/bank';
import teleport from '@conductor/tasks/teleport';

/** The mean of Camelot Teleport's 1,387.5 and Falador Teleport's 1,200. */
const XP_PER_CAST = 1_293;
/** Magic XP of a body trip's two casts, for each of its 4,500 Runecraft XP. */
const MAGIC_PER_RUNECRAFT = 2_725 / 4_500;
const STAFF = exact('Staff of air', 'it stands in for 8 Air runes a pair of casts');
const castsLeft = (v: PlanView, xp = xpOf(v, 'Magic')) =>
    v.level('Magic') >= 99 ? 0 : Math.max(0, Math.ceil((MAX_XP - xp) / XP_PER_CAST));
/** Over the casts counted, as no Law is made after Runecraft 99. */
const SPARE = 5;
/** Law runes for the casts still missing once Runecraft's own trips have paid theirs. */
export function castLaws(v: PlanView): number {
    const casts = castsLeft(v, xpOf(v, 'Magic') + Math.max(0, MAX_XP - xpOf(v, 'Runecraft')) * MAGIC_PER_RUNECRAFT);
    return casts && casts + SPARE;
}

/** Camelot Teleport's. */
const AIR = 5;
/**
 * The runes of either cast. Asked for both alike, though Camelot Teleport takes no Water rune: the last Law may stay uncast, which
 * SPARE covers.
 */
const pays = (count: (item: string) => number, staff: boolean) =>
    count('Law rune') >= 1 && count('Water rune') >= 1 && (staff || count('Air rune') >= AIR);
const canCast = (v: PlanView) => pays(v.inv, v.worn(STAFF) > 0);
const atCamelot = (v: PlanView) => v.within({ x: 2757, z: 3478, radius: 12 });
export default definePlan({
    name: 'magic-casts',
    description: 'Magic to 99 by Camelot and Falador Teleport in turn, for want of Nature runes',
    requires: levelAtLeast('Magic', 45),
    bankNeeds: [{ item: STAFF, optional: true }],
    until: v => v.level('Magic') >= 99,
    progress: v => xpOf(v, 'Magic'),
    deadEnds: {
        'no-runes': v => v.bank('Law rune') !== undefined && !pays(item => owned(v, item), owned(v, STAFF) > 0),
    },
    phases: [
        phase(
            bank,
            v => ({
                depositAllExcept: ['Law rune', 'Water rune', 'Air rune', STAFF],
                kit: v.worn(STAFF) > 0 ? [] : [{ item: STAFF, optional: true }],
                withdraw: [
                    upTo('Law rune', castsLeft(v) + 1),
                    upTo('Water rune', castsLeft(v) + 1),
                    upTo('Air rune', AIR * (castsLeft(v) + 1)),
                ],
            }),
            { name: 'runes', when: v => !canCast(v) && v.runs('runes') === 0 },
        ),
        wear('staff', [STAFF], v => v.inv(STAFF) > 0 && v.worn(STAFF) === 0),
        phase(teleport, { spell: 'falador' }, { name: 'to-falador', when: v => canCast(v) && atCamelot(v) }),
        phase(teleport, { spell: 'camelot' }, { name: 'to-camelot', when: canCast }),
    ],
});
