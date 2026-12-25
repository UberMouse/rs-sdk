// What ends a run of run-task.ts from outside it: a signal, an error the job threw, or one that nobody caught. The account
// is the run's to keep safe from the moment it is connected: from there every such end but SIGINT (a person at a terminal
// wants out now, and a plan's interruptible stop is the way to end a fight cleanly) first sees to the bot, under one wall.
import type { BotSDK } from '../../../sdk/index';
import { native } from '../../local/clock/native';
import { signalEpilogue } from '../leaving';
import type { PlanResult } from '../plan';
import type { RouteResult } from '../route-result';
import type { Printable } from '../run-cli';
import type { TaskResult } from '../task';
import { errMessage } from '../util';
import type { Epilogues } from './epilogue';
import { type RunSession, warn } from './session';
import { onSignals, SIGNAL_CODE } from './signals';

const SIGNAL_EXIT_GRACE_MS = 6000;
export const DISCONNECT_GRACE_MS = 5000;
/** How long after the signal a run may take to connect: the client's next state alone is waited for as long. */
const CONNECT_GRACE_MS = 10_000;

/**
 * Until the process exits, the engine winds down and runScript reports the disconnect (its `── Error ──` and a stack, when
 * the disconnect rejects the script), on stdout: send that to stderr, so the RESULT stays the last stdout line and the
 * diagnostics survive.
 */
function silenceStdout(): void {
    console.log = console.error;
    console.info = console.error;
}

/**
 * `hear` gets what nobody catches: an error thrown in a timer or a socket event, and a promise refused with nobody waiting
 * for it. Without it such a one ends the process on the spot.
 */
function onStray(hear: (reason: string, stack: string) => void): void {
    for (const event of ['uncaughtException', 'unhandledRejection'] as const) {
        process.removeAllListeners(event);
        process.on(event, (e: unknown) => {
            const reason = `nobody caught: ${errMessage(e)}`;
            const stack = (e instanceof Error && e.stack) || errMessage(e);
            warn(`${reason}\n${stack}`);
            hear(reason, stack);
        });
    }
}

/**
 * From the first moment (signals.ts) until the bot is connected. SIGINT prints the RESULT and exits. SIGTERM and SIGHUP are
 * kept: the bot may stand in a fight an earlier process left, so the run still connects, and `endsAnywhere` sees to it first
 * thing. Without a connection within CONNECT_GRACE_MS, on a second signal, or for a route's `--check`, which acts on nothing,
 * they end it as SIGINT does. Once connected only SIGINT comes here, and the exit is runScript's, which disconnects first.
 * An error nobody caught ends it at once, with a RESULT.
 */
export function printOnSignal(session: RunSession): void {
    onStray(reason => session.bail(reason));
    onSignals((signal, agoMs) => {
        // A repeated signal, or one after the RESULT line, adds nothing.
        if (session.resultLine.printed) return;
        session.routeBook?.said();
        // The kill path owns the RESULT: a SIGINT during its epilogue prints what it holds, and builds no new killed result.
        if (session.ending) {
            session.emitHeld();
            process.exit(SIGNAL_CODE.SIGINT);
        }
        const reason = `killed by ${signal}`;
        const print = () => {
            // A run that has its result (runScript is disconnecting) was not cut short: that is its RESULT.
            if (session.args.route !== undefined) session.emit(session.routeKilled(reason));
            else session.emit(session.ranResult ?? session.killedResult(reason));
        };
        if (session.connected) {
            print();
            silenceStdout();
            setTimeout(() => process.exit(session.exitCode()), SIGNAL_EXIT_GRACE_MS);
            return;
        }
        const leave = () => {
            print();
            process.exit(SIGNAL_CODE[signal]);
        };
        if (signal === 'SIGINT' || session.signalled || session.args.check) leave();
        session.signalled = signal;
        // in real time, as what waits for this process does
        native.setTimeout(
            () => {
                if (!session.connected) leave();
            },
            Math.max(0, CONNECT_GRACE_MS - agoMs),
        );
    });
}

/** Ends the run where it is. `killed` is false for one that broke. */
export type EndRun = (reason: string, code: number, killed?: boolean) => void;

/**
 * Every end of a connected run that is not its own goes one way: SIGTERM, SIGHUP, one of them kept from before the
 * connection, what the job threw (its caller's to say, with the function returned), and an error nobody caught, which
 * prints a `CRASH` line too: the supervisor passes it on. The first stops the run, runs the signal path's epilogue (which
 * may log the bot out) under one wall (Epilogues.killWallMs), prints the RESULT (its own, with the `epilogue`), then
 * disconnects and exits 143, 129 or 1. A run's own epilogue in flight is cut and the signal path's runs in its place; the
 * RESULT is then the run's own. A run that has its result and no epilogue in flight is not cut short: that is its RESULT.
 * A second signal prints the RESULT as held (a no-op once printed) and exits at once; a second error is only written down.
 * For a route the RESULT is the route's so far, the leg in progress (killed as a plan run is, and journaled) its last
 * row; a leg's epilogue in flight is cut the same way, and the route's end is the one that runs.
 */
export function endsAnywhere(session: RunSession, epilogues: Epilogues, sdk: BotSDK): EndRun {
    session.connected = true;
    const end: EndRun = (reason, code, killed = true) => {
        const finish = () => {
            silenceStdout();
            setTimeout(() => process.exit(code), DISCONNECT_GRACE_MS);
            sdk.disconnect().finally(() => process.exit(code));
        };
        session.ending = true;
        session.routeBook?.said();
        const last = lastWords(session, epilogues, reason, killed);
        session.signalResult = last.held;
        const { seeOff } = last;
        if (!seeOff) {
            session.emit(last.held);
            finish();
            return;
        }
        session.signalFlow = (async () => {
            let out = last.held;
            try {
                out = await seeOff();
            } catch (e) {
                warn(`epilogue after "${reason}" failed: ${errMessage(e)}`);
            }
            try {
                session.emit(out);
            } finally {
                finish();
            }
        })();
    };
    onStray((reason, stack) => {
        if (session.ending) return;
        session.print(`CRASH ${JSON.stringify({ error: reason, stack })}`);
        try {
            end(reason, 1, false);
        } catch (e) {
            // Nothing is under way then that would end the process.
            warn(`the bot could not be seen to: ${errMessage(e)}`);
            session.bail(reason);
        }
    });
    for (const signal of ['SIGTERM', 'SIGHUP'] as const) {
        // runScript's own disconnects and exits within 5 s: nothing could run after it
        process.removeAllListeners(signal);
        process.on(signal, () => {
            if (session.ending) {
                session.emitHeld();
                process.exit(SIGNAL_CODE[signal]);
            }
            end(`killed by ${signal}`, SIGNAL_CODE[signal]);
        });
    }
    if (session.signalled) end(`killed by ${session.signalled}`, SIGNAL_CODE[session.signalled]);
    return end;
}

/** What `make` makes, or null where it breaks: whatever a result lacks, the bot is seen to. */
function made<T>(make: () => T): T | null {
    try {
        return make();
    } catch (e) {
        warn(`the result of the ended run is not whole: ${errMessage(e)}`);
        return null;
    }
}

/** The run stopped where it is: its RESULT as it stands, and what is still to be done for the bot; nothing where the run was over. */
function lastWords(
    session: RunSession,
    epilogues: Epilogues,
    reason: string,
    killed: boolean,
): { held: Printable; seeOff?: () => Promise<Printable> } {
    const { ranResult: ran } = session;
    const { inFlight } = epilogues;
    const running = session.running();
    const append = session.append();
    const under = { wallMs: epilogues.killWallMs(), close: epilogues.close };

    if (session.args.route !== undefined) {
        const soFar = made(() => session.routeKilled(reason, killed)) ?? session.routeEnd(reason, killed);
        // Stop the run's steps: they must not send while the epilogue acts.
        running?.driver.close();
        const seeOff = () =>
            signalEpilogue<TaskResult, RouteResult>({
                ...under,
                inFlight,
                // The route stops here: the bot is left.
                run: async cut => {
                    const out = await epilogues.leaveRoute(soFar, append, true);
                    const before = cut && epilogues.settled(cut).epilogue;
                    return out.epilogue || !before ? out : { ...out, epilogue: before };
                },
                fallback: soFar,
            });
        return { held: soFar, seeOff };
    }
    if (inFlight && ran) {
        const seeOff = () =>
            signalEpilogue({
                ...under,
                inFlight,
                run: async cut => {
                    const after = await epilogues.after(ran, append, { signalPath: true });
                    // nothing left to do: what the cut one did stands
                    return after.epilogue ? after : cut ? epilogues.settled(cut) : ran;
                },
                fallback: ran,
            });
        return { held: ran, seeOff };
    }
    if (ran || session.resultLine.printed) return { held: ran ?? session.killedResult(reason) };
    const cut = made(() => session.killedResult(reason)) ?? session.runFailure(reason);
    running?.driver.close();
    const seeOff = () =>
        signalEpilogue<never, TaskResult | PlanResult>({
            ...under,
            inFlight: null,
            run: () => epilogues.after(cut, append, { signalPath: true }),
            fallback: cut,
        });
    return { held: cut, seeOff };
}
