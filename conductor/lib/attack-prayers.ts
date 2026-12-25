// The prayers of a melee fight in which no protection prayer works: nothing stops what hits the bot (an aberrant specter's goo), or
// its Prayer level is too low for the one that would. A flick has room for two (lib/prayer-flick.ts), so both go in.
import { PRAYER_LEVELS } from '../../sdk/types';
import { prayerIndex } from '../actions/prayer';
import type { PlanView } from './plan';
import { ATTACK_FLICKS } from './prayer-flick';

/**
 * Combat's `prayers` of those named that the bot can pray now, with `flick` if that is one of them. The task refuses a
 * prayer the level or the last point is missing for, and a plan ends at its second refusal, wherever the bot stands.
 */
export function prayersNow<F extends string>(
    v: PlanView,
    names: readonly string[],
    flick?: F,
): { flick?: F; prayers: string[] } {
    const { prayerPoints = 0 } = v.state.prayers ?? {};
    const prayers = names.filter(p => prayerPoints > 0 && v.level('Prayer') >= PRAYER_LEVELS[prayerIndex(p)!]!);
    return { prayers, ...(flick && prayers.includes(flick) && { flick }) };
}

/** Combat's `flick` and `prayers` for the attack prayers the bot can pray now; `{}` with none, or with no point to turn one on. */
export function attackPrayers(v: PlanView): { flick?: (typeof ATTACK_FLICKS)[number]; prayers?: string[] } {
    if ((v.state.prayers?.prayerPoints ?? 0) <= 0) return {};
    const prayers = ATTACK_FLICKS.filter(p => v.level('Prayer') >= PRAYER_LEVELS[prayerIndex(p)!]!);
    return prayers.length > 0 ? { flick: prayers[0]!, prayers } : {};
}
