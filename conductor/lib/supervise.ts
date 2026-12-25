// The loop of tools/supervise.ts: keeps a bot's client and its route (`run-task.ts --route <r> --go-on`) running with
// nobody there. It decides nothing about the game: a route that ends is started again and resumes at its first unmet leg.
// All that touches a process or the gateway is given (SuperviseDeps), so the tests run it on a scripted one.
//
// A client that dies takes the route with it: both are started again, at once, as the bot stands in the world with nobody
// at the controls. A running route would go on with another client too (lib/client-clock.ts), but none is started under it.

import type { ParkedRings } from './parked';
import type { LegOutcome } from './leg-report';
import type { Death } from './deaths';
import type { QuietLine } from './gain-watch';
import { RESTOCK_CODE, RESTOCK_MAX_MS, RESTOCK_MIN_MS } from './restock';
import { DEATHS_CODE, ENDS_FOR_GOOD, FAILED_IN_A_ROW_CODE, NO_ANSWER_CODES } from './run-codes';
import { errMessage } from './util';

/** The last line a route printed (RouteResult), as far as this reads it. */
export interface RouteEnd {
    /** `route:<name>`. */
    task?: string;
    status: string;
    stop: { kind: string; leg: string | null; reason: string; code?: string; waitMs?: number };
}

export interface RunEnd {
    /** The process's exit code; null when a signal ended it. */
    code: number | null;
    /** Null when it ended without a RESULT (killed outright, a crash). */
    result: RouteEnd | null;
    /**
     * The legs that met their goal (RouteLegRow.goalMet). One that went on short of it (a shelf that gave too little) would do
     * so in every process, and so would a prep of a leg that then fails: neither says that the route got anywhere.
     */
    legsMet: number;
    /** At least one leg went on short of its goal, none met its own and none failed: a longer run of these got no further. */
    onlyShort: boolean;
}

export interface Run {
    done: Promise<RunEnd>;
    /** Asks it to stop (SIGTERM, then SIGKILL after `graceMs`); `done` settles once it has. */
    stop(graceMs: number): void;
}

/** What the gateway says of the bot; null when it can't be asked. */
export interface BotStatus {
    inGame: boolean;
    /** Milliseconds since the client's last state. */
    stateAge: number | null;
    controllers: number;
}

interface SuperviseDeps {
    now(): number;
    sleep(ms: number): Promise<void>;
    status(): Promise<BotStatus | null>;
    /** The client this machine started for the bot: running, not running, or none was ever started from here. */
    client(): 'running' | 'gone' | 'none';
    /** Its line to the game broke and it is logging in again by itself (server/webclient/src/lite/line.ts). */
    takingUp(): boolean;
    /**
     * Stops the bot's client, if one started from here runs, and starts another; throws when it does not connect,
     * LoginRefused unless the server could not even be asked.
     */
    startClient(): Promise<void>;
    /** Gets the bot safe and logs it out (tools/lib/logout.ts); false, or a throw, when it is still in the world. */
    logOut(): Promise<boolean>;
    /** Rings once that nothing is left to play (lib/parked.ts), and takes word that a leg met its goal. */
    parked?: Pick<ParkedRings, 'idle' | 'moved'>;
    /** The login that `leg` of `route` was to have did not come: the route may ask for it once more. */
    keepLogin(route: string, leg: string): void;
    startRun(): Run;
    /** Whether code a route loads has changed since `at`, or a reload was asked for. */
    codeChanged(at: number): boolean;
    /** The route waits because of deaths; `stillIn` is why the bot could not be logged out, null where it is out. */
    deathsWait(reason: string, stillIn: string | null): void;
    /** No login for NO_LOGIN_MS, and it goes on trying; `why` is what the last try came to. Once, until LOGGED_IN_AGAIN is in the log. */
    noLogin(why: string): void;
    /** One line, for the log and for whoever watches. */
    ping(line: string): void;
    /** One line, for the log alone. */
    log(line: string): void;
    /** Whether the supervisor itself was told to stop. */
    stopped(): boolean;
}

interface SuperviseOptions {
    /** No state from the client for this long: it hangs. */
    hangMs: number;
    pollMs?: number;
    /** The login codes it stops for good at. */
    refusedForGood?: readonly number[];
}

/** The waits between starts that got nowhere, the last one kept. */
export const BACKOFF_MS = [0, 5_000, 15_000, 30_000, 60_000] as const;
/**
 * The same after a route that could not go on as the server does not answer for the account (NO_ANSWER_CODES). By a count of its own:
 * legs done meanwhile, or a long run, do not bring the answer nearer, and each try costs the walk to the shop.
 */
export const UNANSWERED_BACKOFF_MS = [60_000, 2 * 60_000, 5 * 60_000, 10 * 60_000] as const;
/**
 * The wait between logins while nothing answers, by how long that has gone on: short for a dropped line, where the bot stands
 * in the world and a tick counts, and longer for a server that is down, which needs no knocking and costs no playtime.
 */
export const LINE_DOWN_WAIT_MS = 5_000;
const lineDownWait = (downMs: number): number =>
    downMs < 60_000 ? LINE_DOWN_WAIT_MS : downMs < 10 * 60_000 ? Math.min(30_000, downMs / 6) : 60_000;
/** A login the server was asked for and that did not hold: refused with `code`, or cut off (null). */
export class LoginRefused extends Error {
    constructor(
        message: string,
        readonly code: number | null = null,
    ) {
        super(message);
    }
}
/**
 * The login codes no new try mends (server/engine World.ts `onLoginMessage` and `onClientData`): 3, a wrong name or password;
 * 4, an account that is banned (`banned_until` lies ahead); 18, an account that is locked, which our engine never sends but the
 * client's table has.
 */
export const REFUSED_FOR_GOOD: readonly number[] = [3, 4, 18];
/** The longest wait between logins that do not hold. */
const LOGIN_REST_MS = 10 * 60_000;
/**
 * How long at least after the codes that ask for fewer logins: 9, a login limit, which our engine has a code for and never sends;
 * 16, too many tries from this address, counts that live on for a minute and for 15 s, but also the answer while a login of this
 * name is still being handled, where the bot may stand in a fight.
 *
 * Every other code waits by the count of LOGIN_WAIT_MS alone, as each can pass: 5, the last session is still logging out, or was
 * taken over a moment ago; 6, another revision; 7, the world is full; 8, no login server; 11, a login server that asks for another
 * try, but a ban of this address too; 13, a save that does not load.
 */
export const LEAST_WAIT_MS: Readonly<Record<number, number>> = { 9: LOGIN_REST_MS, 16: 75_000 };
/**
 * The wait before the next login, by the logins in a row that did not hold, the last one kept: a dropped line is picked up at
 * once, and logins that each fail or drop within a minute make ten in the first hour and six in each later one.
 */
export const LOGIN_WAIT_MS = [0, 0, 5_000, 60_000, 5 * 60_000, LOGIN_REST_MS] as const;
/** A login that lasted less than this did not hold. */
const LOGIN_SHORT_MS = 60_000;
/** One that lasted this long clears the count. One between the two counts too, but leaves no more than a wait of a minute. */
const LOGIN_HELD_MS = 10 * 60_000;
const LOGIN_MIDDLING = 3;
/** After a refusal nothing is tried at once. */
const REFUSED_WAIT_MS = 5_000;
/** A run this long got somewhere, though no leg ended in it; not one that ended by itself with nothing but short legs. */
const PRODUCTIVE_MS = 5 * 60_000;
/** A route with nothing left to play is started again after this long even with no code changed. */
export const IDLE_RETRY_MS = 10 * 60_000;
/** The unproductive starts that end `put-off`, with no productive one between, before the supervisor waits for changed code. */
export const PUT_OFF_TRIES = 3;
/** How often a client that still does not start is said again: it may stay down for hours. */
export const SAY_AGAIN_MS = 10 * 60_000;
/** A client that does not get in for this long is worth a look (`noLogin`). */
export const NO_LOGIN_MS = 10 * 60_000;
export const LOGGED_IN_AGAIN = 'in the game again after a time without a login';
/**
 * A wait longer than this is sat out logged out: playtime runs a tick for every tick the bot stands in the world, and
 * the relog costs 6 (server Playtime.ts RELOG_PENALTY_TICKS). About 20 ticks at 400 ms.
 */
export const LOGOUT_WAIT_MS = 8_000;
/** How often a logout that did not take is tried again while the wait goes on. */
export const LOGOUT_RETRY_MS = 60_000;
/** The tries, and the pause between them, at getting the bot out before the supervisor ends. */
export const LOGOUT_TRIES = 5;
export const LOGOUT_AGAIN_MS = 5_000;
/** How long our own running client that is not in the game is given to show up there: its login, or its way back to a gateway, is under way. */
export const IN_GAME_WAIT_MS = 10_000;
export const POLL_MS = 1_000;
/** No state from the client for this long: it hangs (unless the supervisor is told another length). */
export const HANG_MS = 20_000;
/** How long a route has to end by itself once its client is in trouble: one that logged out is printing its RESULT. */
export const END_WAIT_MS = 3_000;
/**
 * How long a run waits for new states after its gateway dropped it, before it ends as it would have at once (run-task.ts). The client plays
 * on without the gateway, but nobody acts, so waiting is only better while it is shorter than a new start of the route. Longer than
 * the look above takes to replace a client that is silent for HANG_MS, which ends the run itself; shorter than the engine's
 * stall (TICK_STALL_MS), which would blame the leg for it.
 */
export const GATEWAY_WAIT_MS = 25_000;
/**
 * How long a route waits for a client that is logging in again by itself. It says so after 3 s of silence (lite/line.ts), and
 * END_WAIT_MS more pass here before the route is stopped: together less than the engine's stall.
 */
export const TAKE_UP_WAIT_MS = 20_000;
/** The longest pause between two tries at it: doubled each time from 1 s on, the last try in that wait would be after 15 s. */
export const GATEWAY_RETRY_MS = 2_000;
/** A route told to stop with a client to act with: longer than run-task.ts's kill epilogue and its wall. */
export const STOP_GRACE_MS = 60_000;
/** One whose client is in trouble has nothing to act with. */
const TROUBLE_GRACE_MS = 15_000;
/** A client whose last state is younger than this is alive, whoever started it. */
const FRESH_MS = 3_000;

const stuck = (why: string): string => `could not log the bot out, its playtime may run: ${why}`;
const backoff = (tries: number): number => BACKOFF_MS[Math.min(tries, BACKOFF_MS.length - 1)]!;

/**
 * Runs the bot until its route is complete or has reached its own `--until`, it has ended for good (ENDS_FOR_GOOD,
 * REFUSED_FOR_GOOD), or the supervisor is stopped.
 */
export async function supervise(
    d: SuperviseDeps,
    o: SuperviseOptions,
): Promise<'complete' | 'until' | 'for-good' | 'stopped'> {
    const poll = o.pollMs ?? POLL_MS;
    /** Sleeps `ms`, cut short by a stop or `early`. */
    const pause = async (ms: number, early: () => boolean = () => false) => {
        const end = d.now() + ms;
        while (d.now() < end && !d.stopped() && !early()) await d.sleep(Math.min(poll, end - d.now()));
    };
    /** When the client was last seen well. */
    let wellAt = 0;
    let unansweredAt = Number.NEGATIVE_INFINITY;
    /** Our client still runs and the gateway only just answers again: it tries that every 3 s (server/webclient lite/runner.ts). */
    const comingBack = () => d.client() === 'running' && (d.takingUp() || d.now() - unansweredAt < IN_GAME_WAIT_MS);
    /** Why the client cannot be driven now, or null. A gateway that does not answer says nothing against it. */
    const lookAtClient = async (): Promise<string | null> => {
        const mine = d.client();
        const s = await d.status();
        if (!s) unansweredAt = d.now();
        // another client than the one that exited may have the bot: then its states are fresh
        if (mine === 'gone' && !(s?.inGame && s.stateAge !== null && s.stateAge < FRESH_MS))
            return 'the client has exited';
        if (mine === 'running' && d.takingUp()) return 'the line to the game is gone';
        if (!s) return null;
        if (!s.inGame) return mine === 'none' ? 'no client is in the game' : 'the client is not in the game';
        if (s.stateAge !== null && s.stateAge > o.hangMs)
            return `no state from the client for ${Math.round(s.stateAge / 1000)}s`;
        return null;
    };
    const clientTrouble = async (): Promise<string | null> => {
        const why = await lookAtClient();
        if (!why) wellAt = d.now();
        return why;
    };
    /** This supervisor has started a client: one that runs as ours has the settings any new one would. */
    let startedHere = false;
    // Every login goes through `logIn`, and none before `nextLogin`: whatever ended the last one.
    /** The logins in a row that did not hold. */
    let shortLogins = 0;
    let loginAt: number | null = null;
    let nextLogin = 0;
    const holdLogins = (atLeast: number) => {
        const wait = LOGIN_WAIT_MS[Math.min(shortLogins, LOGIN_WAIT_MS.length - 1)]!;
        nextLogin = Math.max(nextLogin, d.now() + Math.max(wait, atLeast));
    };
    /** The login that is on, if this supervisor made it, is over: the next one waits by how long it lasted. */
    const loginOver = () => {
        if (loginAt === null) return;
        const lasted = wellAt - loginAt;
        loginAt = null;
        if (lasted >= LOGIN_HELD_MS) shortLogins = 0;
        else if (lasted < LOGIN_SHORT_MS) shortLogins++;
        else shortLogins = Math.min(shortLogins + 1, LOGIN_MIDDLING);
        holdLogins(0);
    };
    /** `startClient`, counted. */
    const logIn = async () => {
        loginOver();
        try {
            await d.startClient();
            loginAt = wellAt = d.now();
        } catch (e) {
            if (e instanceof LoginRefused) {
                shortLogins++;
                holdLogins(LEAST_WAIT_MS[e.code ?? -1] ?? REFUSED_WAIT_MS);
            }
            throw e;
        }
    };
    /** The reason when the server refuses the account for good, else null once the client can be driven. */
    const ensureClient = async (): Promise<string | null> => {
        let said = false;
        let saidAt: number | null = null;
        const downAt = d.now();
        /** A route-reload ends the wait for a login, once: its file stays until a route starts. */
        let hurried = false;
        /** The tries at a server that could not be asked. */
        let unasked = 0;
        let lastTry = '';
        let noLoginSaid = false;
        const isIn = () => {
            if (noLoginSaid) d.log(LOGGED_IN_AGAIN);
            return null;
        };
        for (let tries = 0; !d.stopped();) {
            const why = await clientTrouble();
            if (!why) return isIn();
            if (comingBack()) {
                await pause(poll);
                continue;
            }
            // a second login would push off a client that is not ours to stop
            if (d.client() === 'none' && (await d.status())?.inGame) {
                if (!said) d.ping(`${why}, and it was not started here: waiting for it`);
                said = true;
                await pause(5 * poll);
                continue;
            }
            loginOver();
            const quietMs = downAt + NO_LOGIN_MS - d.now();
            if (quietMs <= 0 && !noLoginSaid) {
                noLoginSaid = true;
                d.noLogin(lastTry || why);
            }
            const rest = nextLogin - d.now();
            if (rest > 0) {
                if (shortLogins > 0 && rest > REFUSED_WAIT_MS)
                    d.log(`${shortLogins} logins in a row did not hold: the next in ${Math.round(rest / 1000)}s`);
                const asked = () => !hurried && d.codeChanged(Number.POSITIVE_INFINITY);
                await pause(noLoginSaid ? rest : Math.min(rest, quietMs), asked);
                if (d.now() < nextLogin && asked()) {
                    hurried = true;
                    nextLogin = d.now();
                }
                // looked at again: someone may have the bot by now
                continue;
            }
            d.log(`starting a client: ${why}`);
            tries++;
            try {
                await logIn();
                d.log('client connected');
                startedHere = true;
                return isIn();
            } catch (e) {
                const text = errMessage(e);
                if (e instanceof LoginRefused) {
                    if ((o.refusedForGood ?? REFUSED_FOR_GOOD).includes(e.code ?? -1)) return text;
                    unasked = 0;
                } else {
                    unasked++;
                    nextLogin = Math.max(
                        nextLogin,
                        d.now() + Math.min(backoff(unasked), lineDownWait(d.now() - downAt)),
                    );
                }
                lastTry = text;
                const line = `the client does not start (try ${tries}): ${text}`;
                if (saidAt === null || d.now() - saidAt >= SAY_AGAIN_MS) {
                    saidAt = d.now();
                    d.ping(line);
                } else d.log(line);
            }
        }
        return null;
    };
    /** Waits until no one else drives the bot: a controller is never pushed off. */
    const freeLease = async () => {
        let said = false;
        while (!d.stopped() && ((await d.status())?.controllers ?? 0) > 0) {
            if (!said) d.ping('another controller drives the bot: waiting for it to leave');
            said = true;
            await pause(5 * poll);
        }
        if (said && !d.stopped()) d.log('the bot is free again');
    };

    /**
     * One try at getting a bot nobody is about to play out of the world (killing its client is no logout, the player
     * stays for up to 500 ticks): null once something says it is out, else why not. A gateway that does not answer
     * says nothing, and a bot another controller drives is left alone.
     */
    const tryLogOut = async (): Promise<string | null> => {
        let s = await d.status();
        for (const end = d.now() + IN_GAME_WAIT_MS; d.client() === 'running' && s && !s.inGame && d.now() < end;) {
            await d.sleep(poll);
            s = await d.status();
        }
        if (!s) return 'the server does not say whether it is in the game';
        if (!s.inGame) return d.client() === 'running' ? 'the client runs but is not in the game' : null;
        if (s.controllers > 0) return 'another controller drives it';
        d.log('logging out');
        try {
            if (!(await d.logOut())) return 'it is still in the game';
        } catch (e) {
            return errMessage(e);
        }
        d.log('the bot is out of the world');
        loginOver();
        return null;
    };
    /** `tryLogOut`, and once more with a new client where ours hangs: a hung one cannot press the button. */
    const getOut = async (): Promise<string | null> => {
        const why = await tryLogOut();
        if (why === null || d.client() === 'none') return why;
        const s = await d.status();
        // hung: in the game by the server's word, and saying nothing
        if (!s?.inGame || s.controllers > 0 || (s.stateAge ?? 0) <= o.hangMs) return why;
        loginOver();
        if (d.now() < nextLogin) return why;
        d.log('the client hangs: starting another to log out with');
        try {
            await logIn();
        } catch (e) {
            d.log(`the client does not start: ${errMessage(e)}`);
            return why;
        }
        return tryLogOut();
    };
    /** `pause`, with the bot out of the world when it is long. The next `ensureClient` logs it in again. */
    const waitOut = async (ms: number, early: () => boolean, told?: (stillIn: string | null) => void) => {
        if (ms <= LOGOUT_WAIT_MS) return pause(ms, early);
        const end = d.now() + ms;
        /** Said once for each time it sticks. */
        let said = false;
        while (d.now() < end && !d.stopped() && !early()) {
            const why = await getOut();
            told?.(why);
            told = undefined;
            if (why !== null) (said ? d.log : d.ping)(stuck(why));
            said = why !== null;
            await pause(Math.min(LOGOUT_RETRY_MS, end - d.now()), early);
        }
    };
    /** Whether the bot is out of the world, after as many tries as that takes. */
    const surelyOut = async (): Promise<boolean> => {
        let why = await getOut();
        for (let tries = 1; why !== null && tries < LOGOUT_TRIES; tries++) {
            await d.sleep(LOGOUT_AGAIN_MS);
            why = await getOut();
        }
        if (why !== null) d.ping(stuck(why));
        return why === null;
    };
    /** The route is over, or the supervisor is told to stop: the bot is not left standing. */
    const over = async <T>(how: T): Promise<T> => {
        await surelyOut();
        return how;
    };

    /** Starts in a row that got nowhere. */
    let futile = 0;
    /** Those of them that ended `put-off` with nothing left to try: a reload or a crash between is no try of a leg. */
    let putOffs = 0;
    /** The ends for want of the server's answer (NO_ANSWER_CODES) with no other end between. */
    let unanswered = 0;
    let lastEnd = '';
    /** The legs whose new login could not be had and was not counted. */
    const keptLogin = new Set<string>();
    let repeats = 0;
    while (!d.stopped()) {
        const refused = await ensureClient();
        if (refused !== null) {
            d.ping(`stopped for good (${refused})`);
            return over('for-good');
        }
        await freeLease();
        if (d.stopped()) break;
        const startedAt = d.now();
        const run = d.startRun();
        d.log('route started');
        let end: RunEnd | null = null;
        void run.done.then(e => (end = e));
        const ended = () => end !== null;
        let trouble: string | null = null;
        while (!ended()) {
            await pause(poll, ended);
            if (ended()) break;
            trouble = d.stopped() ? 'told to stop' : await clientTrouble();
            // a client that logs in by itself is quicker than a new one, and the route goes on with it; it stops here before its
            // engine calls the silence a stall and blames the leg
            const itsOwn = d.takingUp() && d.now() - wellAt >= TAKE_UP_WAIT_MS;
            if (!trouble || (!d.stopped() && comingBack() && !itsOwn)) continue;
            if (!d.stopped()) {
                await pause(END_WAIT_MS, ended);
                // it ended by itself: its RESULT says why
                if (ended()) {
                    trouble = null;
                    break;
                }
                // over meanwhile: a login's first state can come after the first look
                trouble = await clientTrouble();
                if (!trouble) continue;
                d.ping(`${trouble}: starting ${d.takingUp() ? 'the route again once it is back' : 'both again'}`);
            }
            run.stop(d.stopped() ? STOP_GRACE_MS : TROUBLE_GRACE_MS);
            await run.done;
        }
        const { code, result, legsMet, onlyShort } = await run.done;
        if (d.stopped()) break;
        const kind = result?.stop.kind;
        const reason = result ? `${result.stop.leg ?? 'route'}: ${result.stop.reason}` : `exit ${code ?? 'by signal'}`;
        if (kind === 'complete') {
            d.ping('route complete');
            return over('complete');
        }
        // Nothing brings it back: starting again would only spend playtime. A client's settings are mended by a new client
        // when it was someone else's; one started here has what bot.env and the environment say, and so would the next.
        const ourSettings = kind === 'client-settings' && startedHere && d.client() === 'running';
        if (kind && (ENDS_FOR_GOOD.includes(kind) || ourSettings)) {
            d.ping(`stopped for good (${reason})`);
            return over('for-good');
        }
        // with --go-on a cap is the route's own --until: a leg's is put off
        if (kind === 'cap' && !trouble) {
            d.ping(`route stopped at its --until (${reason})`);
            return over('until');
        }
        // the leg gained nothing for too long: a new login is the one thing not tried yet, and the route grants one a leg
        if (kind === 'relog') {
            d.ping(`logging the bot out and in again (${reason})`);
            const { leg } = result!.stop;
            // once a leg: one that can never be logged out is put off in the end all the same
            if (!(await surelyOut()) && leg !== null && !keptLogin.has(leg)) {
                keptLogin.add(leg);
                d.keepLogin((result!.task ?? '').replace(/^route:/, ''), leg);
            }
            continue;
        }
        // no failure of any kind, and the route has counted it
        // though it took long to end: logged out by itself, its client looks like one in trouble
        if (result?.stop.code === RESTOCK_CODE) {
            const ms = Math.min(RESTOCK_MAX_MS, Math.max(RESTOCK_MIN_MS, result.stop.waitMs ?? 0));
            const from = d.now();
            d.ping(`waiting ${Math.round(ms / 60_000)} minutes for a shelf (${reason})`);
            // out on purpose, and for longer than any pause between logins: no short login, but a good one still counts
            if (loginAt !== null && wellAt - loginAt >= LOGIN_HELD_MS) shortLogins = 0;
            loginAt = null;
            // changed code does not bring the next login closer than any
            await waitOut(ms, () => d.now() - from >= RESTOCK_MIN_MS && d.codeChanged(startedAt));
            continue;
        }
        // one cut off in the middle of a leg (a reload, a dropped line, a kill) counts by its length whatever ended before
        const shortOnly = onlyShort && kind === 'put-off' && !trouble;
        const productive = legsMet > 0 || (!shortOnly && d.now() - startedAt >= PRODUCTIVE_MS);
        futile = productive ? 0 : futile + 1;
        if (legsMet > 0) d.parked?.moved();
        if (productive) putOffs = 0;
        if (kind === 'reload') {
            d.ping(`loading changed code (${reason})`);
            continue;
        }
        if (trouble) continue;
        if (NO_ANSWER_CODES.includes(result?.stop.code ?? '')) {
            const ms = UNANSWERED_BACKOFF_MS[Math.min(unanswered++, UNANSWERED_BACKOFF_MS.length - 1)]!;
            // each of the growing pauses is said, then about one an hour
            const say = unanswered <= UNANSWERED_BACKOFF_MS.length || unanswered % 6 === 0 ? d.ping : d.log;
            say(`the server gives no answer to go on with: starting it again in ${ms / 1000}s (${reason})`);
            await waitOut(ms, () => d.codeChanged(startedAt));
            continue;
        }
        unanswered = 0;
        // the route's own count, over however many processes (lib/deaths.ts): there were too many, or nothing is left they do not hold back
        if (result?.stop.code === DEATHS_CODE) {
            d.ping(`waiting for changed code or a route-reload: ${reason}`);
            await waitOut(
                Number.POSITIVE_INFINITY,
                () => d.codeChanged(startedAt),
                stillIn => d.deathsWait(reason, stillIn),
            );
            continue;
        }
        // a leg may have failed for want of a line or a client that is back since: tried again before it is given up on.
        // What the route's ledger refuses costs a rerun nothing.
        // Legs that failed one after another leave others to play: those are tried until the ledger refuses the bad ones.
        const nothingLeft = kind === 'put-off' && result?.stop.code !== FAILED_IN_A_ROW_CODE;
        if (nothingLeft && !productive) putOffs++;
        if (nothingLeft && putOffs >= PUT_OFF_TRIES) {
            d.ping(`nothing left to play until this is fixed: ${reason}`);
            d.parked?.idle(reason);
            await waitOut(IDLE_RETRY_MS, () => d.codeChanged(startedAt));
            continue;
        }
        const wait = backoff(futile);
        const line = `route ended ${kind ?? 'without a RESULT'} (${reason})`;
        // the same end over and over (a server down, code that does not load) is said once and every tenth time
        repeats = line === lastEnd ? repeats + 1 : 0;
        lastEnd = line;
        (repeats % 10 === 0 ? d.ping : d.log)(`${line}: starting it again${wait ? ` in ${wait / 1000}s` : ''}`);
        await waitOut(wait, () => d.codeChanged(startedAt));
    }
    return over('stopped');
}

/** A JSON object, or null for anything else. */
const parse = (json: string): Record<string, unknown> | null => {
    try {
        const v: unknown = JSON.parse(json);
        return v && typeof v === 'object' ? (v as Record<string, unknown>) : null;
    } catch {
        return null;
    }
};

const deathLine = ({ leg, tile, by, lost }: Death): string =>
    `died in ${leg ?? 'no leg'}${tile ? ` at (${tile.x},${tile.z},${tile.level})` : ''}, last hit by ${by ?? 'nothing seen'}: lost ${lost.join(', ') || 'nothing seen'}`;

const quietLine = ({ ticks, at, step, slow }: QuietLine): string =>
    slow !== undefined
        ? slow
            ? `hardly any gain for ${ticks} ticks at ${at}: ${slow}`
            : `back at its pace at ${at}`
        : ticks > 0
          ? `no gain for ${ticks} ticks at ${at}${step ? `: ${step}` : ''}`
          : `gaining again at ${at}`;

/** A run that lasted this long is over what the crashes before it were about. */
export const CRASH_AGAIN_MS = 10 * 60_000;

/**
 * Says a run's `crashed: ` line as a WATCHDOG line, which wakes whoever conducts (wake.ts): once an error until a run has
 * lasted CRASH_AGAIN_MS, as one that ends every start would wake at each. The others are only in the log.
 */
export function crashLines(bot: string, now: () => number, ping: (line: string) => void, log: (line: string) => void) {
    const said = new Set<string>();
    let startedAt = now();
    const over = (): void => {
        if (now() - startedAt >= CRASH_AGAIN_MS) said.clear();
    };
    return {
        started: (): void => void (startedAt = now()),
        over,
        /** For any line of routeOutput. */
        say(line: string): void {
            if (!line.startsWith('crashed: ')) return ping(line);
            over();
            const error = line.split(' | ')[0]!;
            if (said.has(error)) return log(line);
            ping(`WATCHDOG ${bot} ${line}`);
            said.add(error);
        },
    };
}

/**
 * Reads a route's output line by line: its RESULT, the legs that met their goal, and what is worth a ping. `ended` gets each
 * leg that is over, done or not; `putOff` is called at one that is put off, whose deaths are settled by then.
 */
export function routeOutput(
    ping: (line: string) => void,
    ended?: (outcome: LegOutcome, logFile: string | null) => void,
    putOff?: () => void,
): {
    line(l: string): void;
    result(): RouteEnd | null;
    legsMet(): number;
    onlyShort(): boolean;
} {
    let result: RouteEnd | null = null;
    let met = 0;
    let short = 0;
    /** Failed, stopped, or not to be judged. */
    let other = 0;
    return {
        line(l) {
            // a finding of the leg's own watchdog (lib/live-watchdog.ts)
            if (l.startsWith('WATCHDOG ')) return ping(l);
            const m = /^(LEG|PUT-OFF|DEATH|NO-GAIN|CRASH|RESULT) (\{.*)$/.exec(l);
            const v = m && parse(m[2]!);
            if (!m || !v) return;
            if (m[1] === 'RESULT') result = v.stop ? (v as unknown as RouteEnd) : null;
            else if (m[1] === 'LEG') {
                const done = v.status === 'done';
                ended?.(
                    {
                        leg: String(v.leg),
                        status: String(v.status),
                        ...(typeof v.goalMet === 'boolean' && { goalMet: v.goalMet }),
                        ...(typeof v.code === 'string' && { code: v.code }),
                    },
                    typeof v.logFile === 'string' ? v.logFile : null,
                );
                // a prep that is done says nothing of its leg
                if (done && String(v.leg).includes('/')) return;
                if (done && v.goalMet === true) met++;
                else if (done && v.goalMet === false) short++;
                else other++;
            } else if (m[1] === 'NO-GAIN') ping(quietLine(v as unknown as QuietLine));
            else if (m[1] === 'CRASH')
                ping(`crashed: ${String(v.error).split('\n')[0]} | ${String(v.stack).replace(/\s*\n\s*/g, ' | ')}`);
            else if (m[1] === 'DEATH') ping(deathLine(v as unknown as Death));
            else {
                putOff?.();
                ping(`put off ${String(v.leg)} (try ${String(v.tries)}): ${String(v.kind)}: ${String(v.reason)}`);
            }
        },
        result: () => result,
        legsMet: () => met,
        onlyShort: () => short > 0 && met === 0 && other === 0,
    };
}

/** The run-task.ts arguments of every start, and whether `--looked` was among those given: it holds for the first alone. */
export const withoutLooked = (given: readonly string[]): { more: string[]; looked: boolean } => ({
    more: given.filter(a => a !== '--looked'),
    looked: given.includes('--looked'),
});
