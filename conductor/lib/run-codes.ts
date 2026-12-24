// The ends of a route that its supervisor acts on (lib/supervise.ts). Apart from route-result.ts for the reason in run-dirs.ts.
import type { RouteStopKind } from './route-result';

/** The ends no leg caused and no new start mends (a gateway: only an edit of bot.env does): nothing is played on. */
export const ENDS_FOR_GOOD: readonly string[] = [
    'ironman-lost',
    'ironman-at-risk',
    'xp-rate',
    'gateway',
] satisfies RouteStopKind[];
/**
 * The stop code of a `--go-on` route that deaths ended: ROUTE_DEATHS of them since somebody looked, or fewer and no leg
 * left that they do not hold back.
 */
export const DEATHS_CODE = 'deaths';
/** The stop code of a `--go-on` route ended by FAILED_IN_A_ROW with legs still to play. */
export const FAILED_IN_A_ROW_CODE = 'failed-in-a-row';
/** The stop code of a leg that could not buy as the server did not say what earlier purchases saved: no fault of the leg. */
export const STATUS_IN_DOUBT_CODE = 'status-in-doubt';
/** The stops only the server can end, by an answer it does not give now: a new start is worth little for a while. */
export const NO_ANSWER_CODES: readonly string[] = [STATUS_IN_DOUBT_CODE, 'ironman-not-live' satisfies RouteStopKind];
