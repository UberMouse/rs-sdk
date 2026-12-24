// How the page words the pace. The verdict is the run watchdog's own (lib/leg-pace.ts `paceVerdict`): from the same log, the same tries
// before and the same figures, so the page says Slow exactly when the alarm goes.
import { paceVerdict } from '../leg-pace';
import type { LogEvent } from '../run-watchdog';
import { TURAEL_KINDS } from '../slayer/spots';
import { KIND_YIELD, REFERENCE_XP_PER_TICK } from '../slayer/yield';
import { count, type NowInput, type NowPace, rate } from './now';

/** Null before the run has been read, and for a plan that is no leg. */
export function paceNow({ plan, events, phase, pace, about }: NowInput): NowPace | null {
    if (!pace) return null;
    const v = paceVerdict({
        plan,
        events: events as readonly LogEvent[],
        phaseEvents: (phase?.open ? phase.events : []) as readonly LogEvent[],
        pace,
        ...(about?.methodRate && { methodRate: about.methodRate }),
    });
    if (v === null || v.ticks <= 0) return null;
    const { real, expected, slow, behind, early } = v;
    return {
        unit:
            v.skill === null
                ? `ticks on ${v.piece.startsWith('the way') ? v.piece : 'this part'} so far`
                : `${v.skill} XP a tick`,
        real,
        expected,
        ...(expected !== null && { basis: `expected: ${v.source}` }),
        slow,
        behind,
        early,
        ...(v.skill === null && { lessIsBetter: true as const }),
    };
}

/** The alarm of a pace that is slow. */
export const slowLine = (p: NowPace): string => {
    const figure = p.lessIsBetter ? count : rate;
    return `Slow: ${figure(p.real)} ${p.unit}, ${figure(p.expected!)} ${p.basis}`;
};

/** A kind whose own plan is under this share of the average over all tasks is poor, however well the bot keeps to it. */
export const POOR_SHARE = 0.6;
/** What a poor kind is planned at, and the average, in Slayer XP a tick; null for one that is not, and for Turael's, which no plan can swap. */
export function poorKind(key: string, kills: number, prayerDone: boolean): { planned: number; average: number } | null {
    const row = KIND_YIELD[key];
    if (!row || TURAEL_KINDS.includes(key)) return null;
    const average = REFERENCE_XP_PER_TICK[prayerDone ? 'prayerDone' : 'bones'];
    const planned = (kills * row.xp) / (row.overhead + kills * row.ticks);
    return planned < POOR_SHARE * average ? { planned, average } : null;
}
