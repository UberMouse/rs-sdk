// How a task run ends: a value (`End`) that a step, a guard, a stop or the engine itself makes, and that finish.ts turns
// into the run's TaskResult. Whatever ends a run returns one; nothing else does.
import type { Interpretation } from '../../core/interpret';
import type { Op } from '../../core/op';
import type { Outcome, TaskStatus } from '../task';

/** `by` is the step or guard that ended the run (TaskResult.endedBy), `code` its outcome's (TaskResult.code). */
export interface End {
    status: TaskStatus;
    reason: string;
    by?: string;
    code?: string;
}

/** An external stop for a run that got nowhere: it ends `stuck`, so no fight is waited out. */
export interface ExternalEnd {
    reason: string;
    code: string;
}

/** How a refusal by a task's preflight (or its params) starts the result's reason; the plan runner matches on it. */
export const PREFLIGHT_REASON = 'preflight: ';
/** TaskResult.code of a run refused because a trade found open would not close, or its goods did not come back. */
export const OLD_TRADE_CODE = 'old-trade';

/**
 * TaskResult.code for the engine's own refusals and ends, which no task declares: a reader (tools/failure-patterns.ts)
 * classes a run by it where the reason may be reworded.
 */
export type EngineCode =
    | 'invalid-params'
    | 'bad-declaration'
    | 'bad-stop'
    | 'under-attack'
    | typeof OLD_TRADE_CODE
    | 'preflight'
    | 'threw'
    | 'async'
    | 'no-step'
    | 'no-effect-loop'
    | 'no-change'
    | 'tick-stall'
    | 'step-timeout'
    | 'command-cap'
    | 'refused'
    | 'unexpected';

/** An End the engine makes itself. */
export const engineEnd = (status: TaskStatus, code: EngineCode, reason: string): End => ({ status, reason, code });

/**
 * The end `outcome` makes of the run, from the step or guard `name` that may end it with the codes in `declared`.
 * A code it does not declare ends the run `error`: a plan could not look it up.
 */
export function ended(
    name: string,
    outcome: Outcome,
    declared: ReadonlySet<string>,
    who: 'step' | 'guard',
): End | null {
    if (!outcome || !('fail' in outcome || 'done' in outcome)) return null;
    const { code } = outcome;
    if (code !== undefined && !declared.has(code)) {
        return engineEnd(
            'error',
            'bad-declaration',
            `${who} "${name}" ended with outcome code "${code}", which it does not declare`,
        );
    }
    const end: End =
        'fail' in outcome
            ? { status: 'failed', reason: `${name}: ${outcome.fail}`, by: name }
            : { status: 'done', reason: `${name}: ${outcome.done}`, by: name };
    return code === undefined ? end : { ...end, code };
}

export const unexpected = (name: string, r: Interpretation<Outcome>): End =>
    engineEnd('error', 'unexpected', `step "${name}" ended unexpectedly: ${JSON.stringify(r)}`);

export const isOp = (x: unknown): x is Op<Outcome> => typeof x === 'object' && x !== null && 'next' in x;

/**
 * An `async` step, guard or preflight (from a cast or plain JS, as the types allow none) returns a
 * promise that would run on unobserved, out of reach of the guards and stops. True for one, whose
 * rejection is then handled.
 */
export function strayPromise(x: unknown): boolean {
    if (!(x instanceof Promise)) return false;
    x.catch(() => {});
    return true;
}

/**
 * A guard's `run` returned a promise. Thrown from the guard wrapper, so it ends the run whether the
 * guard fired between steps or inside an interpreted wait; its message is the run's reason.
 */
export class AsyncGuard extends Error {
    override name = 'AsyncGuard';
}
