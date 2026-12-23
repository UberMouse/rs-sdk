// Bread for later quests from the Ardougne baker, bought while a leg stands beside him: one loaf for Merlin's Crystal's
// beggar and ten for Death Plateau's Tenzing. The stall holds 10, one back in 100 ticks, so the two are bought on two visits.
import { phase, type PlanView } from '@conductor/lib/plan';
import { owned } from '@conductor/plans/lib/ironman';
import shop from '@conductor/tasks/shop';
import { BREAD } from '@conductor/plans/lib/named';

/** The most one loaf costs of a visit's ten (12 at a full stall, more as it sells). */
export const LOAF_GP = 20;

/** A constant, as the plan lint reads a literal phase name against every plan importing this module. */
const ASK = 'bread';
/** The stall has been asked this run. */
export const bakerAsked = (v: PlanView) => v.runs(ASK) > 0;

/** Loaves short of `count`, held or banked. */
export const loavesShort = (v: PlanView, count: number) => count - owned(v, BREAD);

/**
 * One look at the stall for `count` loaves held or banked, while `when` holds. A short stall or a failed buy goes on
 * without: the quests' own plans still walk to the baker for what is missing.
 */
export const bakerStop = (count: number, when: (v: PlanView) => boolean) => {
    const short = (v: PlanView) => loavesShort(v, count);
    return phase(
        shop,
        (v: PlanView) => ({
            npc: 'Baker',
            at: { x: 2656, z: 3314 },
            buy: [{ item: BREAD, count: Math.max(1, short(v)), minCount: 0 }],
        }),
        {
            name: ASK,
            when: v =>
                !bakerAsked(v) &&
                // for 1,500 ticks after a theft he calls the guards instead (lib/theft-memory.ts)
                !v.robbed('Baker') &&
                v.bank(BREAD) !== undefined &&
                short(v) > 0 &&
                v.free >= short(v) &&
                v.coins >= short(v) * LOAF_GP &&
                when(v),
            onFail: 'continue',
            // never one: a single failed look would end the plan. `when` asks only once anyway.
            maxFails: 3,
        },
    );
};
