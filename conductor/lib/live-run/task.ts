// One task on the live client, as run-task.ts plays it outside a plan: the task it was asked for, and a route's bank opens.
import type { BotSDK } from '../../../sdk/index';
import type { BotWorldState } from '../../../sdk/types';
import { executeTask } from '../engine';
import { type LiveRun, openLiveRun, sourceEvent } from '../run-cli';
import type { StopCondition } from '../stop';
import type { TaskDef, TaskResult } from '../task';
import { type RunSession, warn } from './session';

export interface PlayTask {
    params: unknown;
    stops: StopCondition[];
    /** Told of every state while the task runs. */
    observe?: (s: BotWorldState) => void;
    /** ExecuteOptions.unsafeEnd */
    unsafeEnd?: (s: BotWorldState) => boolean;
    /** The run is open: its log takes events from here on. */
    opened?: (live: LiveRun) => void;
    /** Before the run is closed; its result is what counts. */
    ended?: (result: TaskResult, live: LiveRun) => Promise<TaskResult>;
}

/** Plays `task` as a run with its own log and recording, the session's `current` until it is closed. */
export async function playTask(session: RunSession, sdk: BotSDK, task: TaskDef, o: PlayTask): Promise<TaskResult> {
    const { bot, print, runStart, tickRate } = session;
    // A signal may have come while the caller waited for something: its epilogue has the bot now.
    if (session.stopping()) throw new Error('the run is being ended');
    const live = openLiveRun(sdk, {
        dir: session.dir,
        task: task.name,
        bot,
        params: o.params,
        stops: o.stops,
        tickRate,
        runStart: runStart.pending,
        ...(o.unsafeEnd && { unsafeEnd: true }),
        print,
        warn,
    });
    session.current = live;
    o.opened?.(live);
    const unwatch = o.observe && sdk.onStateUpdate(o.observe);
    try {
        live.append(sourceEvent(null));
        const result = await executeTask(task, {
            driver: live.driver,
            sinks: live.sinks,
            botName: bot,
            runId: live.runId,
            logFile: live.logFile,
            ran: live.ran,
            rawParams: o.params,
            stops: o.stops,
            tickRate,
            runStart,
            ...(o.unsafeEnd && { unsafeEnd: o.unsafeEnd }),
        });
        return o.ended ? await o.ended(result, live) : result;
    } finally {
        unwatch?.();
        try {
            live.close();
        } finally {
            session.current = null;
        }
    }
}
