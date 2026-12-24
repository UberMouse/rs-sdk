// What a signal does to a run of run-task.ts. Before the bot is connected, and for SIGINT all along (a person at a terminal wants
// out now, and a plan's interruptible stop is the way to end a fight cleanly): the RESULT at once, then the exit. Once connected,
// SIGTERM and SIGHUP first see to the bot, under one wall.
import type { BotSDK } from '../../../sdk/index';
import { signalEpilogue } from '../leaving';
import type { PlanResult } from '../plan';
import type { RouteResult } from '../route-result';
import type { Printable } from '../run-cli';
import type { TaskResult } from '../task';
import { errMessage } from '../util';
import type { Epilogues } from './epilogue';
import { type RunSession, warn } from './session';

const SIGNAL_EXIT_GRACE_MS = 6000;
const DISCONNECT_GRACE_MS = 5000;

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
 * Registered before runScript's own handlers so a killed run still prints its RESULT line. The process's exit code on a
 * signal is runScript's: its handler (registered once connected) disconnects and exits 130/143/129
 * (SIGINT/SIGTERM/SIGHUP) within 5s, at once on a second signal. The timer here is only the backup, for a signal before
 * runScript's handler is in place, and exits with the printed result's code.
 */
export function printOnSignal(session: RunSession): void {
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
        process.on(signal, () => {
            // A repeated signal, or one after the RESULT line, adds nothing.
            if (session.resultLine.printed) return;
            session.routeBook?.said();
            // The kill path (SIGTERM, SIGHUP) owns the RESULT: a SIGINT during its epilogue prints what it holds, and
            // builds no new killed result.
            if (session.killSignalled) {
                session.emitHeld();
                process.exit(130);
            }
            // A run that has its result (runScript is disconnecting) was not cut short: that is its RESULT.
            const reason = `killed by ${signal}`;
            if (session.args.route !== undefined) session.emit(session.routeKilled(reason));
            else session.emit(session.ranResult ?? session.killedResult(reason));
            silenceStdout();
            setTimeout(() => process.exit(session.exitCode()), SIGNAL_EXIT_GRACE_MS);
        });
    }
}

/**
 * SIGTERM and SIGHUP, once connected, replace runScript's handlers (which disconnect and exit within 5 s, so
 * nothing could run after the kill): the first stops the run, runs the signal path's epilogue (which may log the bot
 * out) under one wall (Epilogues.killWallMs), prints the RESULT (the kill's own, with the `epilogue`), then disconnects
 * and exits 143/129 as runScript did. A run's own epilogue in flight is cut and the signal path's runs in its place;
 * the RESULT is then the run's own. A run that has its result and no epilogue in flight is not cut short: that is its
 * RESULT. A second signal prints the RESULT as held (a no-op once printed) and exits at once.
 * For a route the RESULT is the route's so far, the leg in progress (killed as a plan run is, and journaled) its last
 * row; a leg's epilogue in flight is cut the same way, and the route's end is the one that runs.
 */
export function seeOffOnKill(session: RunSession, epilogues: Epilogues, sdk: BotSDK): void {
    for (const [signal, code] of [
        ['SIGTERM', 143],
        ['SIGHUP', 129],
    ] as const) {
        const finish = () => {
            silenceStdout();
            setTimeout(() => process.exit(code), DISCONNECT_GRACE_MS);
            sdk.disconnect().finally(() => process.exit(code));
        };
        process.removeAllListeners(signal);
        process.on(signal, () => {
            if (session.killSignalled) {
                session.emitHeld();
                process.exit(code);
            }
            session.killSignalled = true;
            session.routeBook?.said();
            const last = lastWords(session, epilogues, `killed by ${signal}`);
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
                    warn(`epilogue on ${signal} failed: ${errMessage(e)}`);
                }
                session.emit(out);
                finish();
            })();
        });
    }
}

/** The run stopped where it is: its RESULT as it stands, and what is still to be done for the bot; nothing where the run was over. */
function lastWords(
    session: RunSession,
    epilogues: Epilogues,
    reason: string,
): { held: Printable; seeOff?: () => Promise<Printable> } {
    const { safe, ranResult: ran } = session;
    const { inFlight } = epilogues;
    const running = session.running();
    const append = session.append();
    const under = { wallMs: epilogues.killWallMs(), close: epilogues.close };

    if (session.args.route !== undefined) {
        const soFar = session.routeKilled(reason);
        // Stop the run's steps: they must not send while the epilogue acts.
        running?.driver.close();
        const seeOff = () =>
            signalEpilogue<TaskResult, RouteResult>({
                ...under,
                inFlight,
                // The route stops here: the bot is left.
                run: async cut => {
                    if (!safe) return soFar;
                    const out = await epilogues.leaveRoute(soFar, safe, append, true);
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
                    if (!safe) return cut ?? ran;
                    const after = await epilogues.after(ran, safe, append, { signalPath: true });
                    // nothing left to do: what the cut one did stands
                    return after.epilogue ? after : cut ? epilogues.settled(cut) : ran;
                },
                fallback: ran,
            });
        return { held: ran, seeOff };
    }
    if (ran || session.resultLine.printed) return { held: ran ?? session.killedResult(reason) };
    const killed = session.killedResult(reason);
    running?.driver.close();
    if (!safe) return { held: killed };
    const seeOff = () =>
        signalEpilogue<never, TaskResult | PlanResult>({
            ...under,
            inFlight: null,
            run: () => epilogues.after(killed, safe, append, { signalPath: true }),
            fallback: killed,
        });
    return { held: killed, seeOff };
}
