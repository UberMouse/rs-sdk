// `--route <r> --check`: what each leg would be stopped by where the bot stands now. It acts on nothing: an observe connection (never a
// controller, so no lease to refuse) and one state read.
import type { BotSDK } from '../../../sdk/index';
import { waitForLiveClient } from '../../../sdk/runner';
import { connectSdk, disconnectQuietly } from '../env';
import { shortNeeds } from '../plan/kit';
import { routeCheck } from '../route-check';
import { legFingerprint, routeFailureLedger, routeFailuresPath } from '../route-failures';
import { errMessage } from '../util';
import { readPinned, type RouteRun, type RunSession, warn } from './session';

/** Prints a CHECK line a leg and the report as the RESULT, and exits. */
export async function checkRoute(session: RunSession, { def, plans }: RouteRun): Promise<never> {
    const { args, bot, env } = session;
    let sdk: BotSDK | undefined;
    try {
        sdk = await connectSdk(env, 'observe');
        if (!(await waitForLiveClient(sdk))) throw new Error('no live game client is attached');
        const state = readPinned(sdk);
        if (!state) throw new Error('no world state from client');
        const failures = routeFailureLedger(routeFailuresPath(bot), def.name);
        if (failures.readWarning) warn(`route failures not read: ${failures.readWarning}`);
        const report = routeCheck(def, {
            bot,
            state,
            plan: spec => plans.get(spec)!.def,
            shortOf: shortNeeds,
            ...(args.from !== undefined && { from: args.from }),
            failures: failures.records,
            fingerprintOf: spec => legFingerprint(spec, plans.get(spec)?.source),
        });
        for (const row of report.legs) session.print(`CHECK ${JSON.stringify(row)}`);
        await disconnectQuietly(sdk);
        session.emit(report);
        process.exit(session.exitCode());
    } catch (e) {
        if (sdk) await disconnectQuietly(sdk); // process.exit skips the finally
        return session.bail(`check: ${errMessage(e)}`);
    }
}
