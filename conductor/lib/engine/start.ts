// Whether a run may start: what refuses it before its first step, in the order it is asked. Each gives the run's End, or
// null to go on.
import { declineTrade, tradeClosed } from '../../actions/decline-trade';
import { interpret } from '../../core/interpret';
import { GUARDS, isAttacked } from '../interrupts';
import { unknownParamsReason } from '../param-keys';
import { inventoryCounts } from '../run-ledger';
import { describeStop, validateStops } from '../stop';
import { errMessage } from '../util';
import { type End, engineEnd, OLD_TRADE_CODE, PREFLIGHT_REASON, strayPromise } from './end';
import type { TaskRun } from './run';

const badDeclaration = (reason: string) => engineEnd('error', 'bad-declaration', reason);

/** What is wrong with the call or the task's declaration. A run that passes is announced, and `ctx.allowed` set. */
export function badCall(run: TaskRun): End | null {
    const { def, opts, ctx, parsed } = run;
    if (!parsed.success) {
        const issues = parsed.error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`);
        return engineEnd('error', 'invalid-params', `invalid params: ${issues.join('; ')}`);
    }
    if (run.badDeclaration) return badDeclaration(run.badDeclaration);
    try {
        validateStops(opts.stops, run.initial);
    } catch (e) {
        return engineEnd('error', 'bad-stop', errMessage(e));
    }
    // A task built without defineTask (a cast, JSON) bypasses the AllowableGuard type.
    // `allowGuards` counts too: it must not be a way round the refusal.
    const allowed: readonly string[] = [...(def.allow ?? []), ...(def.allowGuards?.(ctx.params) ?? [])];
    ctx.allowed = allowed;
    const critical = GUARDS.filter(g => g.critical && allowed.includes(g.name)).map(g => g.name);
    if (critical.length) return badDeclaration(`task allows critical guard(s): ${critical.join(', ')}`);
    // Guards share episodes, step counts and the suspend bookkeeping by name.
    const names = run.allGuards.map(g => g.name);
    const clashes = names.filter((n, i) => names.indexOf(n) !== i);
    if (clashes.length) return badDeclaration(`task guard name(s) taken: ${[...new Set(clashes)].join(', ')}`);
    // A plain `z.object` drops a key it does not have, so a misspelt or stale param would run on its default.
    const unknown = unknownParamsReason(def, opts.rawParams ?? {});
    if (unknown) return engineEnd('failed', 'invalid-params', `${PREFLIGHT_REASON}${unknown}`);
    const until = opts.stops.length ? ` until ${opts.stops.map(describeStop).join(' | ')}` : '';
    run.say(`start ${JSON.stringify(ctx.params)}${until}`);
    return null;
}

/**
 * Declines the trade the run starts in. Nothing owns one there: a run that was killed left it, and the server holds what
 * it had offered. Before the preflight, which counts the pack.
 */
export async function declineOldTrade(run: TaskRun): Promise<End | null> {
    run.say('a trade was left open before the run: declining it');
    run.ran.add('old trade declined');
    try {
        const r = await interpret(declineTrade(run.ctx), { driver: run.view });
        if (r.kind !== 'returned') return engineEnd('error', 'unexpected', 'the old trade was not declined');
        if (!r.value.ok)
            return engineEnd('failed', OLD_TRADE_CODE, `a trade was left open before the run: ${r.value.message}`);
    } catch (e) {
        return engineEnd('error', 'threw', `declining the old trade threw: ${errMessage(e)}`);
    }
    run.ledger.invBefore = inventoryCounts(run.driver.state());
    return null;
}

/** What the world and the task's own preflight have against a start. */
export function unfitWorld(run: TaskRun): End | null {
    const { def, ctx, initial } = run;
    // Read again only where the old trade took ticks to see off: nothing else since the first read waits, and a replay of a
    // recording has one read for it.
    const started = tradeClosed(initial) ? initial : run.driver.state();
    const at = started.player;
    // The client's inCombat flag outlasts a fight: only an attacker or a recent hit refuses the start.
    if (at && isAttacked(started) && !def.startInCombat?.(ctx.params, started))
        return engineEnd(
            'failed',
            'under-attack',
            `in combat at (${at.worldX},${at.worldZ}); handle the attacker first`,
        );
    try {
        const refused: unknown = def.preflight?.(ctx);
        if (strayPromise(refused))
            return engineEnd('error', 'async', 'preflight returned a promise: async preflights are not supported');
        return refused ? engineEnd('failed', 'preflight', `${PREFLIGHT_REASON}${String(refused)}`) : null;
    } catch (e) {
        run.emit({ type: 'exception', message: errMessage(e), stack: e instanceof Error ? e.stack : undefined });
        return engineEnd('error', 'threw', `preflight threw: ${errMessage(e)}`);
    }
}
