// A trade a killed run left open, seen off before the plan's first choice: the server holds what the bot had offered in it,
// so a plan that counts its pack would choose by goods that are not there (actions/decline-trade.ts).
import { tradeClosed } from '../../actions/decline-trade';
import waitTask from '../../tasks/wait';
import { OLD_TRADE_CODE } from '../engine/end';
import { phase } from '../plan';
import { inventoryCounts } from '../run-ledger';
import { endApart, runPhase } from './phase-run';
import { observe, type PlanEnd, type PlanRun } from './run';

/** Its run's name in the plan's log; no summary, as the kit's has none. */
export const OLD_TRADE_PHASE = 'old-trade';

/**
 * Declines it, and starts the plan from the pack after it; the plan's end when it would not close. The engine declines it
 * at the start of any task run, so a wait of one tick is all the run needs.
 */
export async function declineOldTrade(run: PlanRun): Promise<PlanEnd | null> {
    if (tradeClosed(run.first)) return null;
    const params = { ticks: 1, inFight: true };
    const ended = await runPhase(
        run,
        phase(waitTask, params, { name: OLD_TRADE_PHASE }),
        { params: () => params, state: run.first },
        { now: run.now },
    );
    endApart(run, OLD_TRADE_PHASE, ended);
    const { result } = ended;
    if (result.code === OLD_TRADE_CODE || result.status === 'error')
        return { status: result.status, reason: result.reason, code: OLD_TRADE_CODE };
    run.first = observe(run, run.opts.state());
    run.ledger.invBefore = inventoryCounts(run.first);
    return null;
}
