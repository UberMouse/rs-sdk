// Start a bot's headless lite client (server/webclient/src/lite/runner.ts) and wait until it is ready.
// Only clients started here are tracked (pid file in conductor/runs/<bot>/); a client started by
// hand or by tools/client.ts is not, and stopLiteClient leaves it alone.
import { type ChildProcess, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clientEnv, pairsPrayers } from '../../lib/client-settings';
import { loadBotEnv, REPO_ROOT, sleep } from '../../lib/env';
import { isLocalServer } from '../../../sdk/runner';
import { readCmdline } from '../../lib/run-logs';
import { LoginRefused } from '../../lib/supervise';
import { clockOfServer, whileTimePasses } from '../../local/clock/stack';

/** Printed by the lite runner once it is logged in and attached to the gateway. */
const READY = 'Gateway connected';
const POLL_MS = 250;
const STOP_GRACE_MS = 5_000;
/** In conductor/runs/<bot>/: the pid of the lite client startLiteClient last spawned. */
const PID_FILE = 'lite-client.pid';
/** In conductor/runs/<bot>/: what the client says of its line to the game (LineFile, lite/runner.ts); none while it never broke. */
const LINE_FILE = 'lite-client.line.json';
/** A line file older than this is of a client that no longer writes it: it does so every second while the line is gone. */
const LINE_FRESH_MS = 5_000;
/** In conductor/runs/<bot>/: the process that watches over the bot, see keepClient. */
const KEEPER_FILE = 'lite-client.keeper';
/** In conductor/runs/<bot>/: its output. */
const LOG_FILE = 'lite-client.log';
/** What earlier clients of the bot wrote, the last OLD_LOGS of them: a lost line or a refused login says why only there. */
export const OLD_LOG_FILE = 'lite-client.old.log';
/** An hour of a server that is down is some 60 starts (lib/supervise.ts). */
export const OLD_LOGS = 100;
/** The end of one client's output that is kept: what it said last says why it went. */
export const OLD_LOG_CHARS = 20_000;
/** Printed by the runner right before the first byte of a login. */
const LOGGING_IN = 'sending the login';
/**
 * What the start of a client that failed was: a LoginRefused with the server's code where the runner printed one (its exit 3 is
 * login code 6, an outdated client), or without one where the login was sent. An Error where it was not: the line or the server is
 * down, and the server saw no login.
 */
export function startFailure(message: string, exitCode: number | null, clientLog: string): Error {
    const code = /login refused \((-?\d+)\)/.exec(clientLog)?.[1];
    if (code !== undefined) return new LoginRefused(`${message}: login refused (${code})`, Number(code));
    if (exitCode === 3) return new LoginRefused(message, 6);
    return clientLog.includes(LOGGING_IN) ? new LoginRefused(message) : new Error(message);
}

/** Is `pid` still this bot's lite runner? Checks the command line, so a recycled pid is never signalled. */
function isRunner(pid: number, botName: string): boolean {
    const argv = readCmdline(pid)?.split('\0');
    return argv !== undefined && argv.some(a => a.endsWith('lite/runner.ts')) && argv.includes(botName);
}

/** Send a signal; false when the process is already gone. */
function signal(target: { kill(signal: NodeJS.Signals): unknown } | number, sig: NodeJS.Signals): boolean {
    try {
        if (typeof target === 'number') process.kill(target, sig);
        else target.kill(sig);
        return true;
    } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ESRCH') return false;
        throw e;
    }
}

/** SIGINT (the runner's clean shutdown), wait while `alive`, then SIGKILL. False if it was already gone. */
async function terminate(
    target: { kill(signal: NodeJS.Signals): unknown } | number,
    alive: () => boolean,
): Promise<boolean> {
    if (!alive() || !signal(target, 'SIGINT')) return false;
    const deadline = Date.now() + STOP_GRACE_MS;
    while (alive() && Date.now() < deadline) await sleep(POLL_MS);
    if (alive()) signal(target, 'SIGKILL');
    return true;
}

/** The client startLiteClient last spawned for this bot: running, gone, or `none` where it never spawned one. */
export function liteClientState(botName: string): 'running' | 'gone' | 'none' {
    const pidFile = join(REPO_ROOT, 'conductor/runs', botName, PID_FILE);
    if (!existsSync(pidFile)) return 'none';
    return isRunner(Number(readFileSync(pidFile, 'utf8').trim()), botName) ? 'running' : 'gone';
}

/**
 * Whether the bots on `server` share its login limits (lib/login-turn.ts): any server elsewhere. RS_LOGIN_TURNS=1 makes them do so on one
 * of ours too, to try it.
 */
export const sharesLogins = (server?: string): server is string =>
    server !== undefined && (!isLocalServer(server) || process.env.RS_LOGIN_TURNS === '1');

/** What a lite client writes of its line to the game (`LineFile`, server/webclient/src/lite/line.ts). */
interface ClientLine {
    away: boolean;
    logins: number;
    refused?: number;
    /** When it wrote that. */
    at: number;
}
/** That of the client startLiteClient last spawned; `away` holds only while it writes on. */
export function clientLine(botName: string, now = Date.now()): ClientLine {
    try {
        const line = JSON.parse(
            readFileSync(join(REPO_ROOT, 'conductor/runs', botName, LINE_FILE), 'utf8'),
        ) as ClientLine;
        return { ...line, away: line.away && now - line.at < LINE_FRESH_MS };
    } catch {
        return { away: false, logins: 0, at: 0 };
    }
}

/** The refusal the client's own login after a broken line ended on, until `forgetRefusal`. */
export function clientRefusal(botName: string): { code: number; at: number } | null {
    const { refused, at } = clientLine(botName);
    return refused === undefined ? null : { code: refused, at };
}
export const forgetRefusal = (botName: string): void =>
    rmSync(join(REPO_ROOT, 'conductor/runs', botName, LINE_FILE), { force: true });

/** Whether the bot's client pairs prayer clicks, which no state says: known only of one started here that still runs. */
export function clientPairsPrayers(botName: string): boolean | undefined {
    const log = join(REPO_ROOT, 'conductor/runs', botName, LOG_FILE);
    if (liteClientState(botName) !== 'running' || !existsSync(log)) return undefined;
    return pairsPrayers(readFileSync(log, 'utf8'));
}

/** Stop the lite client startLiteClient last spawned for this bot, if it is still running. Returns whether one was. */
export async function stopLiteClient(botName: string): Promise<boolean> {
    const pidFile = join(REPO_ROOT, 'conductor/runs', botName, PID_FILE);
    if (!existsSync(pidFile)) return false;
    const pid = Number(readFileSync(pidFile, 'utf8').trim());
    rmSync(pidFile);
    if (!Number.isInteger(pid) || pid <= 0) return false;
    return terminate(pid, () => isRunner(pid, botName));
}

/**
 * This process watches over the bot from now on, until it ends or calls what this returns. Only then, or while a controller drives the
 * bot, does a client take a broken line up again (lite/runner.ts isKept): with nobody there the player is safer without a line, as the
 * server then logs him out.
 */
export function keepClient(runDir: string): () => void {
    const file = join(runDir, KEEPER_FILE);
    const start = readFileSync('/proc/self/stat', 'utf8').split(') ').at(-1)!.split(' ')[19];
    writeFileSync(file, `${process.pid} ${start}`);
    return () => rmSync(file, { force: true });
}

const OLD_LOG_HEAD = '--- until ';
/** Move the last client's output to the end of OLD_LOG_FILE, before the next client starts LOG_FILE afresh. */
export function keepLastLog(runDir: string): void {
    const log = join(runDir, LOG_FILE);
    if (!existsSync(log)) return;
    const text = readFileSync(log, 'utf8').trimEnd();
    if (!text) return;
    const old = join(runDir, OLD_LOG_FILE);
    const before = existsSync(old) ? readFileSync(old, 'utf8').split(new RegExp(`^(?=${OLD_LOG_HEAD})`, 'm')) : [];
    const last = `${OLD_LOG_HEAD}${statSync(log).mtime.toISOString()}\n${text.slice(-OLD_LOG_CHARS)}\n`;
    writeFileSync(old, [...before, last].slice(-OLD_LOGS).join(''));
}

export interface LiteClient {
    pid: number;
    log: string;
    /** SIGINT (the runner's clean shutdown), then SIGKILL after a grace period. */
    stop(): Promise<void>;
}

/** A child has exited once it has an exit code or was killed by a signal. */
const exited = (proc: ChildProcess) => proc.exitCode !== null || proc.signalCode !== null;

/**
 * Spawn the lite client for bots/<botName>/bot.env, with its output in
 * conductor/runs/<botName>/lite-client.log, with CLIENT_DEFAULTS (lib/client-settings.ts). By default it is detached and outlives this process;
 * `attached: true` ties it to this process instead (killed when this process exits), for tests.
 * Resolves once it reports the gateway connection; rejects (and kills it) if it exits first or
 * `timeoutMs` passes.
 */
export async function startLiteClient(
    botName: string,
    { timeoutMs = 60_000, attached = false } = {},
): Promise<LiteClient> {
    const runDir = join(REPO_ROOT, 'conductor/runs', botName);
    mkdirSync(runDir, { recursive: true });
    const log = join(runDir, LOG_FILE);
    keepLastLog(runDir);
    const fd = openSync(log, 'w');
    const lineFile = join(runDir, LINE_FILE);
    rmSync(lineFile, { force: true });
    // On a fast stack (`up.sh --fast`) the same client runs on the stack's clock.
    const { server, raw } = loadBotEnv(botName);
    const clock = clockOfServer(server);
    const preload = [
        ...(clock ? ['conductor/local/clock/preload.ts'] : []),
        // after the clock's, whose socket and timers it is to use
        ...(process.env.LATE_CLICKS ? ['conductor/local/late-clicks.ts'] : []),
    ].flatMap(file => ['--preload', join(REPO_ROOT, file)]);
    const proc = spawn(process.execPath, [...preload, 'src/lite/runner.ts', botName], {
        cwd: join(REPO_ROOT, 'server/webclient'),
        env: {
            ...clientEnv(process.env, raw),
            LITE_LINE_FILE: lineFile,
            LITE_KEEPER: join(runDir, KEEPER_FILE),
            ...(sharesLogins(server) && { LITE_LOGIN_TURN: join(REPO_ROOT, 'conductor/lib/login-turn.ts') }),
            ...(clock && { FAST_CLOCK: clock, CLOCK_ROLE: 'client' }),
        },
        stdio: ['ignore', fd, fd],
        detached: !attached,
    });
    closeSync(fd);
    // An async spawn failure (missing bun, bad cwd) arrives as an 'error' event; unhandled, it would crash.
    let spawnError: Error | undefined;
    proc.once('error', e => (spawnError = e));
    const pid = proc.pid;
    if (pid === undefined) throw new Error(`could not start the lite client for ${botName}`);
    if (attached) {
        process.once('exit', () => exited(proc) || signal(proc, 'SIGKILL'));
    } else {
        proc.unref();
    }
    writeFileSync(join(runDir, PID_FILE), `${pid}\n`);

    const stop = async () => {
        await terminate(proc, () => !exited(proc));
    };

    // The login takes game time.
    const ready = await whileTimePasses(server, async () => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
            if (readFileSync(log, 'utf8').includes(READY)) return true;
            if (spawnError) throw new Error(`could not start the lite client for ${botName}: ${spawnError.message}`);
            if (exited(proc)) {
                throw startFailure(
                    `lite client for ${botName} exited (${proc.exitCode ?? proc.signalCode}) before connecting; see ${log}`,
                    proc.exitCode,
                    readFileSync(log, 'utf8'),
                );
            }
            await sleep(POLL_MS);
        }
        return false;
    });
    if (ready) return { pid, log, stop };
    await stop();
    throw startFailure(
        `lite client for ${botName} did not connect within ${timeoutMs / 1000}s; see ${log}`,
        proc.exitCode,
        readFileSync(log, 'utf8'),
    );
}
