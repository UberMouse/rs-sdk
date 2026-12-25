// What looks after the bot when a run of run-task.ts ends (lib/epilogue.ts), once for all who end it: the run itself, a route's
// leg, the route, and a signal, whose own epilogue takes the place of one in flight (kill.ts).
import type { BotSDK } from '../../../sdk/index';
import { LiveDriver, pinnedStates } from '../../core/drivers/live';
import { bankUnnoted } from '../bank-record';
import { TICK_STALL_MS } from '../engine/watch';
import { botInGame } from '../env';
import {
    type Epilogue,
    type Leave,
    epilogueSummary,
    KILL_EPILOGUE_TICKS,
    needsEpilogue,
    runEpilogue,
    troubleOf,
    SIGNAL_EPILOGUE_TICKS,
    withEpilogueResult,
} from '../epilogue';
import { type SafeTracker, trackSafeSpot } from '../epilogue/safe-spot';
import { exposedBy } from '../exposure';
import { arrivals, closeWhenSilent, freshState, settleCut } from '../leaving';
import type { RouteResult } from '../route-result';
import { runScreenshot } from '../screenshot';
import { eatLineOf, type TaskResult } from '../task';
import { BASE_TICK_MS } from '../tick-rate';
import { readPinned, type RunSession } from './session';

/** How often the gateway is asked whether a bot pressing the logout button has left. */
const LOGOUT_POLL_MS = 500;
/** Slack on the kill epilogue's wall backstop, over the ticks it may take. */
const KILL_EPILOGUE_SLACK_MS = 5000;
/** No more than this, however slow the ticks: with WALL_SETTLE_MS and the disconnect it stays under supervise.ts STOP_GRACE_MS. */
const KILL_WALL_MAX_MS = 48_000;

export type Append = (event: Record<string, unknown>) => void;

export class Epilogues {
    /** The driver of the epilogue running now: the wall backstop closes it so it stops sending before the disconnect. */
    private driver: LiveDriver | null = null;
    /** The run's own epilogue while it is in flight: a signal cuts it and runs the signal path's in its place. */
    inFlight: Promise<TaskResult> | null = null;
    /** The epilogue of this process that logged the bot out, once one did. */
    private loggedOut: Epilogue | null = null;
    /** The protections the runs of this process left on for an epilogue (TaskResult.prayersKept). */
    private readonly kept = new Set<string>();
    /** Where the bot last stood out of combat, and what else its states say, from the connection on. */
    readonly safe: SafeTracker;
    private readonly cameAt: () => number;

    constructor(
        private readonly session: RunSession,
        private readonly sdk: BotSDK,
    ) {
        this.safe = trackSafeSpot(pinnedStates(sdk));
        this.cameAt = arrivals(sdk);
    }

    /** `result`, whose protections left on are an epilogue's to switch off from here: its own, or the route's at its end. */
    keeps<R extends TaskResult>(result: R): R {
        for (const name of result.prayersKept ?? []) this.kept.add(name);
        return result;
    }

    /**
     * A run that ends with the bot under attack or poisoned, `done` included, gets lib/epilogue.ts before the process
     * exits and the guards with it: eat, run, teleport, hold the bot's own fight, cure or restock a poisoned bot. `leaving`
     * (nothing takes the bot over: every end but a route leg with a next one) also covers a bot standing where it may be
     * attacked, and logs it out there (`ended: 'logged out'`): its client has exited and must be started again. Up to
     * EPILOGUE_TICKS (60 s, as long again while still hit with food held); SIGNAL_EPILOGUE_TICKS (20 s) for the signal
     * path's (`signalPath`), to which the run's own yields, and for a done leg of a route. When leaving, plus the
     * logout wait past it (EPILOGUE_GRACE_TICKS), and for the signal path HOLD_OUT_TICKS beside a foe. The result keeps its
     * status and reason and gains an `epilogue`. Skipped when the client is gone or another controller took the bot over
     * (no connection to act through).
     */
    after(result: TaskResult, append: Append, { signalPath = false, leaving = true } = {}): Promise<TaskResult> {
        const { session, sdk, safe, cameAt } = this;
        const asked = Date.now();
        this.keeps(result);
        const runStartTick = session.startTick;
        // Once out there is nothing to act on, though the last state the SDK holds still says in game.
        if (this.loggedOut || (session.ending && !signalPath)) return Promise.resolve(result);
        if (!needsEpilogue(result, leaving) || sdk.getConnectionState() !== 'connected' || session.resultLine.printed) {
            if (result.holdsDialog && sdk.getConnectionState() === 'connected' && !session.resultLine.printed)
                session.print('epilogue: skipped: the run holds its dialog open for the next phase');
            return Promise.resolve(result);
        }
        // Its own driver, unrecorded: a recording replays the run's decisions, which end where the run did.
        const driver = new LiveDriver(
            sdk,
            { event: append, print: session.print, screenshot: label => runScreenshot(sdk, session.bot, label) },
            TICK_STALL_MS,
        );
        this.driver = driver;
        const bankNotedAgain = bankUnnoted(sdk);
        // A logged-out lite client publishes nothing more: the gateway says it has left, and the driver is closed.
        let gone = false;
        let watch: ReturnType<typeof setInterval> | undefined;
        const loggingOut = () => {
            watch ??= setInterval(async () => {
                if ((await botInGame(session.env)) !== false) return;
                gone = true;
                driver.close();
            }, LOGOUT_POLL_MS);
        };
        let flow: Promise<TaskResult> | null = null;
        flow = (async (): Promise<TaskResult> => {
            let unwatch: (() => void) | undefined;
            try {
                const leave: Leave | undefined = leaving
                    ? {
                          exposed: s => exposedBy(s, safe.attacks?.()),
                          loggingOut,
                          gone: () => gone,
                          holdsDialog: result.holdsDialog,
                      }
                    : undefined;
                if (leave)
                    await freshState({
                        asked,
                        cameAt,
                        trouble: () => {
                            const s = readPinned(sdk);
                            return !!s && !!troubleOf(s, leave, safe.poisonedAt?.() ?? null);
                        },
                        nextTick: () => driver.nextTick(),
                    });
                // A kill is often the client's end (supervise.ts): with nothing to act with, the RESULT must not wait for ticks.
                unwatch = signalPath
                    ? closeWhenSilent({
                          stateAge: () => Date.now() - cameAt(),
                          loggingOut: () => watch !== undefined,
                          close: silentMs => {
                              session.print(
                                  `epilogue: no state from the client for ${Math.round(silentMs / 1000)}s: giving up`,
                              );
                              driver.close();
                          },
                      })
                    : undefined;
                const epilogue = await runEpilogue(driver, {
                    safe: safe.spot(),
                    poisonedAt: safe.poisonedAt?.(),
                    eatBelow: eatLineOf(result),
                    // Open: a plan's result has no `prayersOwed`, so a click of its last phase still landing is not known here.
                    ...(result.prayersOwed && { landing: result.prayersOwed }),
                    prayed: result.prayersKept,
                    ...(runStartTick !== null && { runStartTick }),
                    ...((signalPath || (result.status === 'done' && !leaving)) && {
                        budgetTicks: SIGNAL_EPILOGUE_TICKS,
                    }),
                    ...(leave && { leave }),
                });
                if (!epilogue) return result;
                if (epilogue.ended === 'logged out') this.loggedOut = epilogue;
                append({ type: 'epilogue', ...epilogue });
                session.print(epilogueSummary(epilogue));
                // The final position, HP and combat state are the bot's now.
                return withEpilogueResult(result, epilogue, readPinned(sdk));
            } finally {
                unwatch?.();
                clearInterval(watch);
                driver.close();
                bankNotedAgain();
                if (this.driver === driver) this.driver = null;
                if (this.inFlight === flow) this.inFlight = null;
            }
        })();
        if (!signalPath) this.inFlight = flow;
        return flow;
    }

    /**
     * The route's end, after its last leg's own epilogue (which lets the bot stay in the game): the route stops here, so
     * the bot is looked after as one to be left. Returns the route's result, with the epilogue when it did anything.
     */
    async leaveRoute(result: RouteResult, append: Append, signalPath = false): Promise<RouteResult> {
        // A leg's epilogue logged it out already: the route's result says so too.
        if (this.loggedOut) return { ...result, epilogue: this.loggedOut };
        const prayersKept = [...this.kept];
        const end = { status: result.status, reason: result.stop.reason, prayersKept } as TaskResult;
        const { epilogue } = await this.after(end, append, { signalPath });
        return epilogue ? { ...result, epilogue: epilogue as Epilogue } : result;
    }

    /**
     * The one wall for all a killed run does for the bot (lib/leaving.ts signalEpilogue): KILL_EPILOGUE_TICKS at the
     * engine's tick length (400 ms until measured) and slack: 47.8 s at 400 ms, 26.4 s at 200 ms. With WALL_SETTLE_MS, the
     * RESULT prints within that of the signal.
     */
    killWallMs(): number {
        const tickMs = this.session.tickRate?.get()?.tickMs ?? BASE_TICK_MS;
        return Math.min(KILL_EPILOGUE_TICKS * tickMs + KILL_EPILOGUE_SLACK_MS, KILL_WALL_MAX_MS);
    }

    /** Closes the driver of the epilogue running now, if any: it sends nothing more and returns what it holds. */
    readonly close = (): void => this.driver?.close();

    /** A cut epilogue's result as the bot stands now (lib/leaving.ts settleCut). */
    settled(cut: TaskResult): TaskResult {
        const state = this.sdk.getConnectionState() === 'connected' ? readPinned(this.sdk) : null;
        return settleCut(cut, state, this.safe);
    }
}
