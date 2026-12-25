// What the end of one plan run means for the leg it was played for. Pure: over the result and the world after it.
import type { BotWorldState } from '../../sdk/types';
import type { PlanResult, PlanView } from './plan';
import { rowName } from './leg-failures';
import { lacksText, refillMs, RESTOCK_TRIES, type RestockBook } from './restock';
import type { Leg } from './route';
import { midQuest } from './route-needs';
import { noWay } from './route-result';
import type { LegRun } from './route-run';
import { known } from './route-view';
import { describeStop } from './stop';
import { chebyshev } from './util';
import { standsInWilderness } from './wilderness';

/** How far a run that found none may have moved the bot: one that got further away than that found a way, and failed on it. */
const SAME_PLACE = 16;
/**
 * How long such a run may have taken, preps apart. Of the recorded ones with no phase done, those that found none at once took 1 to 61
 * ticks, on Entrana 1 to 5; from 103 on they had walked or waited. A long one that costs no failure is asked again in every
 * process, and passes for work done in the supervisor's eyes, which then never pauses.
 */
const NO_WAY_TICKS = 100;

/** Whether the run ended on one of the stops it was given (a cap), not on its own end. */
export const capped = (lr: LegRun, r: PlanResult) => lr.stops.some(c => r.reason === `reached ${describeStop(c)}`);

/** The plan ended in a dead end the leg goes on after. */
export const passes = (leg: Leg, r: PlanResult) => r.deadEnd !== undefined && !!leg.deadEnds?.includes(r.deadEnd);

/** The plan ended for want of what one of the leg's preps brings (PrepLeg.brings), and that prep is due on `v`. */
export const isShortOf = (leg: Leg, r: PlanResult, v: PlanView) =>
    r.deadEnd !== undefined && !!leg.prep?.some(p => p.brings === r.deadEnd && known(p.until, v) === false);

/** The short ends in a row without XP that cost no try (isShortOf): one more is a leg that gets nowhere however much is fetched. */
export const FLAT_REFILLS = 1;
/** Whether a run made the XP its plan is there for: any, of a plan that names no skill. */
export const madeXp = ({ def }: LegRun, r: PlanResult): boolean =>
    (def.rateSkill ? (r.xpGained[def.rateSkill] ?? 0) : Object.values(r.xpGained).reduce((a, b) => a + b, 0)) > 0;

/** A plan's ran-out end as the route takes it when the leg goes on, for `why`: done, under no code. */
export function legDone(r: PlanResult, why: string): PlanResult {
    const done: PlanResult = { ...r, status: 'done', reason: `${r.reason}; ${why}` };
    delete done.code;
    delete done.ranOut;
    return done;
}

/**
 * The wait a run is to have for a shelf others emptied, counted; `used up` where it has had them all
 * (LegFailure.waitsUsed), null where none is due. One is when it ended short of its goal by the plan's own end, with
 * something sold out and not `enough` for the leg. Not in the Wilderness, nor in the middle of a quest but at the counter itself: nothing is played out there.
 */
export function restockWait(
    book: RestockBook,
    {
        lr,
        r,
        v,
        leg,
        tickMs,
        killed,
    }: { lr: LegRun; r: PlanResult; v: PlanView; leg: Leg; tickMs: number; killed: boolean },
): { ms: number; why: string } | 'used up' | null {
    const row = rowName(lr);
    if (known(lr.leg.until, v) === true) {
        book.done(row);
        return null;
    }
    const { enough, waitFor, waits: limit } = lr.leg as Leg;
    const lacks = r.soldOut ?? [];
    book.looked(row, lacks);
    if (!lacks.length || capped(lr, r)) return null;
    // An `until` that hangs on a bank not read counts as unmet for a run that failed: behind a paid door no process
    // reads it, and the waits must end. One that ended done has the bank read next.
    if (r.status === 'done' && known(lr.leg.until, v) !== false) return null;
    const settled = enough && known(enough, v) === true && (!waitFor || known(waitFor, v) !== false);
    if (settled || (midQuest(leg, v) && !r.atCounter)) return null;
    if (standsInWilderness(v.state) || killed) return null;
    const nth = book.wait(row, { leg: leg.name, lacks, ...(r.bought && { bought: r.bought }) }, limit);
    // a lack from an earlier phase is not what it ended at; a wait that could not be written down is not used up
    if (nth === null) return r.atCounter && !book.left(row, limit) ? 'used up' : null;
    return {
        ms: refillMs(lacks, tickMs),
        why: `sold out: ${lacksText(lacks)}; wait ${nth} of ${limit ?? RESTOCK_TRIES} logged out`,
    };
}

/** Whether a run that took `ticks` did nothing for want of a way, and left the bot where it stood: the place is at fault, and the leg may be sound. */
export const foundNoWay = (
    r: PlanResult,
    ticks: number,
    from: BotWorldState['player'],
    to: BotWorldState['player'],
): boolean =>
    r.status !== 'done' &&
    noWay(r.reason) &&
    ticks <= NO_WAY_TICKS &&
    !r.phases.some(p => p.statuses.done) &&
    !!from &&
    !!to &&
    from.level === to.level &&
    chebyshev({ x: from.worldX, z: from.worldZ }, { x: to.worldX, z: to.worldZ }) <= SAME_PLACE;
