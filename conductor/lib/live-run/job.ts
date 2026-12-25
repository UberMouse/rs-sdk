// The job of a connected run of run-task.ts: a task, a plan or a route, played to its end and the bot looked after.
import { join } from 'node:path';
import type { BotSDK } from '../../../sdk/index';
import { isLocalServer } from '../../../sdk/runner';
import { pinnedStates } from '../../core/drivers/live';
import { processAwakeClock } from '../awake-clock';
import { type ClientMode, clientWarning } from '../client-settings';
import { ASK_EVERY_MS, type CrowdFeed, crowdFeed, feedIsKept, worldFeedPath } from '../crowd-feed';
import { REPO_ROOT } from '../env';
import { trackSafeSpot } from '../epilogue/safe-spot';
import { routeEndLeaves } from '../leaving';
import { runPlanLeg } from '../plan-leg';
import { clock } from '../run-logs';
import { startTickRate } from '../tick-rate';
import { errMessage } from '../util';
import type { Epilogues } from './epilogue';
import type { Job } from './load';
import { playRoute, type TakeBeforeSave } from './route';
import { type RunSession, warn } from './session';
import { playTask } from './task';

/** What the run asks of the tools' side (tools/lib/client.ts, tools/lib/leg-saves.ts). */
export interface JobTools {
    /** Whether the bot's client pairs its prayer clicks; undefined where nobody can say. */
    clientPairsPrayers(bot: string): boolean | undefined;
    takeBeforeSave: TakeBeforeSave;
}

/** A host sleep (a suspended VM): the run's clock leaves it out of `minutes:` stops and durations (lib/awake-clock.ts); the logs
 * mark it, so the watchdog leaves it out too. */
function markSleeps(session: RunSession): void {
    processAwakeClock().onSleep(s => {
        session.print(
            `run-task: the host slept ${Math.round(s.ms / 60_000)}m (${clock(s.from)} to ${clock(s.to)} UTC); the run's clock leaves it out`,
        );
        const event = { type: 'sleep', from: s.from, to: s.to, ms: s.ms };
        session.legHandles()?.log?.append(event);
        session.running()?.append(event);
    });
}

/**
 * The players at the spots far off, on a server elsewhere: conductor/tools/world-feed.ts counts them beside this process and ends when
 * it does, whose exit closes the pipe. RS_WORLD_FEED=off runs without; RS_WORLD_FEED=<file> reads that file instead, on any server.
 */
function startWorldFeed({ bot, env }: RunSession): CrowdFeed | undefined {
    const given = process.env.RS_WORLD_FEED;
    if (given === 'off') return undefined;
    if (given) return crowdFeed({ path: given, server: env.server ?? '', withSelf: false });
    if (isLocalServer(env.server)) return undefined;
    const { server } = env;
    const path = worldFeedPath(server);
    let feed: Bun.Subprocess | undefined;
    /** One feed does for all the bots here: this run starts its own only while no other's is at work. */
    const keep = () => {
        if ((feed && feed.exitCode === null && feed.signalCode === null) || feedIsKept(path, server)) return;
        try {
            feed = Bun.spawn([process.execPath, join(REPO_ROOT, 'conductor/tools/world-feed.ts'), bot], {
                stdin: 'pipe',
                // stdout ends with the RESULT line
                stdout: 'ignore',
                stderr: 'inherit',
            });
            feed.unref();
        } catch (e) {
            warn(`world feed not started: ${errMessage(e)}`);
        }
    };
    keep();
    setInterval(keep, ASK_EVERY_MS).unref();
    return crowdFeed({ path, server, withSelf: true });
}

export async function playJob(
    session: RunSession,
    epilogues: Epilogues,
    sdk: BotSDK,
    job: Job,
    tools: JobTools,
): Promise<void> {
    const { args, bot, env } = session;
    const { stops } = args;
    markSleeps(session);
    const state = sdk.getState();
    const mode: ClientMode = {
        ...(state && { tickEnd: state.tickEnd === true }),
        prayersPaired: tools.clientPairsPrayers(bot),
    };
    session.mode = mode;
    // Measured while the run goes (it takes seconds); a run reads it at its end. `tickMsUnknown` when the gateway can't say.
    const rate = startTickRate(env.gatewayOrigin, bot, warn, mode);
    session.tickRate = rate;
    const unlike = clientWarning(mode);
    if (unlike) warn(unlike);
    if (!('task' in job)) {
        session.crowds = startWorldFeed(session);
        sdk.onStateUpdate(s => session.crowds?.observe(s));
    }
    const safe = trackSafeSpot(pinnedStates(sdk));
    session.safe = safe;
    try {
        if ('task' in job) {
            await playTask(session, sdk, job.task, {
                params: args.params,
                stops,
                ended: async (result, live) => {
                    // the run's own result is held first: a signal during the epilogue prints that
                    session.ranResult = result;
                    session.ranResult = await epilogues.after(result, safe, live.append);
                    return session.ranResult;
                },
            });
        } else if ('route' in job) {
            const { route } = job;
            await playRoute({ session, epilogues, sdk, route, rate, safe, takeBeforeSave: tools.takeBeforeSave });
            // However the route ended (a refusal too), the bot is left now.
            if (route.result && routeEndLeaves(route.result.stop.kind, session.stopping()))
                route.result = await epilogues.leaveRoute(route.result, safe, e => session.lastLegLog?.append(e));
        } else
            await runPlanLeg(sdk, job.plan.def, {
                ...session.planSettings(sdk, rate, safe),
                file: job.plan.path,
                stops,
                handles: session.planHandles,
                onResult: r => {
                    session.ranResult = r;
                },
                epilogue: (r, append) => epilogues.after(r, safe, append),
            });
    } finally {
        safe.stop();
    }
}
