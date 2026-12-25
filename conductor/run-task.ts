// Run one catalog task, or a plan of them, on one bot and print a single machine-readable result.
//
//   bun conductor/run-task.ts --list [<task>... | --all]
//   bun conductor/run-task.ts <bot> <task> [--params '<json>'] [--until <stop>]... [--takeover]
//   bun conductor/run-task.ts <bot> --plan <file> [--until <stop>]... [--takeover]
//   bun conductor/run-task.ts <bot> --route <file|name> [--until ticks:<n>]... [--from <leg>] [--check] [--any-client] [--any-gateway] [--any-xp-rate] [--takeover]
//   any form also takes --objective <title> --journal <abs path> (together): when the run ends, run-task
//   appends its journal line itself (kind run; nothing for a run that never opened a log)
//
//   <stop>: level:<skill>:<n> | xp:<skill>:<n> | minutes:<n> | ticks:<n>   (any one ends the run; for a plan,
//   counted from the plan's start). `minutes` is wall clock; `ticks` is game ticks (400 ms upstream, 200 ms on
//   the local stack: see lib/tick-rate.ts), so use it when a run's game time matters
//
// The last stdout line is always `RESULT <json>` (a TaskResult; a PlanResult for a plan). Exit 0 for
// status "done", 1 otherwise, 2 for a usage error (an error RESULT is printed first). A plain task run
// that follows another plain task run carries a "hint" in its RESULT: repeated work belongs in a plan.
//
// Refuses to start when another controller already drives the bot, unless --takeover. A game
// client must already be attached (conductor/tools/client.ts or the lite runner).
//
// Every run is recorded next to its log, as <runId>.ticks.ndjson.gz, for conductor/tools/replay.ts:
// about 47 KiB a minute of play, 2.8 MB an hour, so always on (sizes in conductor/docs/interruptible-tasks.md).
// A plan (conductor/docs/plans.md) runs in one controller connection. It logs to
// <fileStamp>-plan-<name>.ndjson with a copy of its source beside it (<runId>.plan.ts), and each
// phase is a task run with its own log and recording, as above.
// A route (lib/route.ts, conductor/docs/route-runner-design.md) runs its legs as plans, one after the
// other, in one controller connection: each leg ends with a `LEG <json>` line (and its journal line),
// the last line is the route's RESULT (lib/route-result.ts RouteResult). Exit 0 only when every leg ended done
// or was skipped. `--check` reads the state in observe mode and reports what each leg's plan gates on.
// First, so a signal is heard from the start; then the clock of a fast stack, before anything reads the time.
// oxlint-disable-next-line import/no-unassigned-import -- run for its effect
import './lib/live-run/signals';
// oxlint-disable-next-line import/no-unassigned-import -- run for its effect
import './local/clock/run';
import type { BotSDK } from '../sdk/index';
import { runScript } from '../sdk/runner';
import { pinnedStates, startPoisoned } from './core/drivers/live';
import { poisonRecorder, poisonRecordPath, wasPoisoned } from './lib/poison-record';
import { ticksFromBank } from './lib/bank-away';
import { bankRecordPath, mayBlameBank, recordBank } from './lib/bank-record';
import { listCatalog } from './lib/catalog';
import { gatewayStatus, loadBotEnv } from './lib/env';
import { gridRecordPath, keepGrid } from './lib/grid-memory';
import { readIronmanStatus } from './lib/ironman-status';
import { serverRecord } from './lib/kept-file';
import { checkRoute } from './lib/live-run/check';
import { Epilogues } from './lib/live-run/epilogue';
import { playJob } from './lib/live-run/job';
import { endsAnywhere, printOnSignal } from './lib/live-run/kill';
import { loadJob } from './lib/live-run/load';
import { readPinned, RunSession, warn } from './lib/live-run/session';
import { outageLimit } from './lib/outage';
import { parseRunArgs, USAGE } from './lib/run-cli';
import { screenshotsPending, settleScreenshots } from './lib/screenshot';
import { recordShelves, shelfRecordPath } from './lib/shelf-memory';
import { auditPurchases } from './lib/shop-audit';
import { openShopLedger, shopLedgerPath } from './lib/shop-ledger';
import { GATEWAY_RETRY_MS, GATEWAY_WAIT_MS } from './lib/supervise';
import { recordThefts, theftRecordPath } from './lib/theft-memory';
import { errMessage } from './lib/util';
import { clientPairsPrayers } from './tools/lib/client';
import { takeBeforeSave } from './tools/lib/leg-saves';

const argv = process.argv.slice(2);

if (argv.includes('--list')) {
    try {
        console.log(await listCatalog(argv.filter(a => a !== '--list')));
    } catch (e) {
        console.error(errMessage(e));
        process.exit(1);
    }
    process.exit(0);
}

const { args, error: usageError } = parseRunArgs(argv);
const session = new RunSession(args);
const { bot } = session;
if (usageError !== undefined) {
    warn(`${usageError}\n${USAGE}`);
    session.bail(`usage: ${usageError}`, 2);
}
printOnSignal(session);
const job = await loadJob(session);
try {
    session.env = loadBotEnv(bot);
} catch (e) {
    session.bail(errMessage(e), 2); // a usage error, as in the other tools
}
const { env } = session;
if (args.check && 'route' in job) await checkRoute(session, job.route);

// The gateway's controller lease refuses a second controller by itself; this pre-check fails
// sooner, with a message naming the flag. It is also the only guard on a gateway that predates
// the lease, where a new control connection silently pre-empts the existing one.
if (!args.takeover) {
    let controllers = 0;
    try {
        ({ controllers } = await gatewayStatus(env));
    } catch {
        // Gateway unreachable: runScript reports the connection failure itself.
    }
    if (controllers > 0)
        session.bail(
            `${bot} already has ${controllers} controller(s) attached (another task or script is driving it); wait for it to finish or report back. --takeover pre-empts it: only for a run that is yours`,
        );
}

/** The RESULT was printed before the run's screenshots settled. */
let printedEarly = false;
/** What the job came to: a route's own result, else the task's or plan's. */
const ownResult = () => ('route' in job ? job.route.result : null) ?? session.ranResult;

/** Plays the job, with what the run keeps of the bank, shops and spots at work beside it. */
async function play(sdk: BotSDK, epilogues: Epilogues): Promise<void> {
    const server = env.server ?? '';
    const recorder = recordBank(sdk, { path: bankRecordPath(bot), server, warn, ticksFromBank });
    recordShelves(sdk, pinnedStates(sdk), { path: shelfRecordPath(bot), server, warn });
    keepGrid(serverRecord(gridRecordPath(bot), server), e => warn(`grid.json: ${errMessage(e)}`));
    recordThefts(sdk, pinnedStates(sdk), { path: theftRecordPath(bot), server, warn });
    openShopLedger({ path: shopLedgerPath(bot), server, noStatus: args.notIronman, warn });
    auditPurchases(sdk, { read: () => readIronmanStatus(env.webOrigin, env.username), warn });
    session.keptBank = recorder.kept;
    session.oldBank = recorder.old;
    session.seenBank = () => recorder.seen();
    // every end but SIGKILL, the signal paths' included
    process.on('exit', () => {
        const end = session.resultLine.printed;
        recorder.save(!!end && 'status' in end && mayBlameBank(end));
    });
    // A dropped gateway line leaves the bot in the game: the run goes on once it is back, up to a limit. The control
    // lease comes back only if it is free, and nothing chosen before the drop is sent (lib/outage.ts).
    const outage = outageLimit(sdk, GATEWAY_WAIT_MS);
    try {
        const tools = { clientPairsPrayers, takeBeforeSave };
        await Promise.race([playJob(session, epilogues, sdk, job, tools), outage.reached]);
    } finally {
        outage.stop();
    }
}

const run = await runScript(
    async ({ sdk }) => {
        const poisonPath = poisonRecordPath(bot);
        if (wasPoisoned(poisonPath)) startPoisoned(sdk);
        pinnedStates(sdk).onStateUpdate(poisonRecorder(poisonPath, warn));
        const epilogues = new Epilogues(session, sdk);
        session.startTick = readPinned(sdk)?.tick ?? null;
        const endRun = endsAnywhere(session, epilogues, sdk);
        if (session.signalFlow) return await session.signalFlow;
        try {
            await play(sdk, epilogues);
        } catch (e) {
            // a run that has its result, or is ending already, breaks here without changing that
            if (session.stopping() || ownResult()) throw e;
            warn((e instanceof Error && e.stack) || errMessage(e));
            endRun(errMessage(e), 1, false);
        } finally {
            // A kill is being finished (epilogue, RESULT, exit): the process must not wind down under it.
            if (session.signalFlow) await session.signalFlow;
        }
        // A screenshot still in flight needs the connection: the RESULT goes first, then it is waited for.
        if (screenshotsPending()) {
            const done = ownResult();
            if (done) printedEarly = session.emit(done);
            await settleScreenshots();
        }
    },
    {
        printState: false,
        takeover: args.takeover,
        onDisconnect: 'ignore', // `outageLimit` ends the run
        reconnectMaxDelay: GATEWAY_RETRY_MS,
    },
);

// Connection failure or an exception outside the engine still honours the RESULT contract.
const what = args.route !== undefined ? 'route' : session.plan ? 'plan' : 'task';
const printed = session.emit(
    ownResult() ?? session.failure(run.error?.message ?? `${what} did not produce a result`, run.duration),
);
// Exit explicitly, with the status's code, so nothing the run left pending keeps the process alive.
// After a signal (which printed the RESULT) the exits armed on the signal path end the process.
if (printed || printedEarly) process.exit(session.exitCode());
