// Keeps a bot's client and its route running with nobody there: the record run's one command.
//
//   bun conductor/tools/supervise.ts <bot> --route <file|name> [--hang <seconds>] [-- <more run-task.ts arguments>]
//
// Starts the bot's lite client (tools/lib/client.ts) and
// `run-task.ts <bot> --route <r> --go-on`, and starts either again when it dies, or both when the client publishes no
// state for `--hang` seconds (default 20) or loses the game. The route resumes at its first unmet leg, with the bank as
// the last process saw it (lib/bank-record.ts). It ends when the route is complete or reaches its own `--until`.
//
// It never takes the bot from another controller: it waits until that one has left. A client someone else started is
// used and never stopped; one that hangs is waited for until it leaves the game. One supervisor per bot.
//
// Playtime runs while the bot stands logged in, so it is logged out (tools/lib/logout.ts; the client then exits)
// before every wait longer than lib/supervise.ts LOGOUT_WAIT_MS, when the route is over and when the supervisor is
// stopped. A wait that ends logs it in again.
//
// A finding of the leg's watchdog wakes the agent session that started the supervisor, by a message (lib/wake.ts,
// tools/lib/wake.ts); tools/wake.ts hands the run to another session. Each leg that ends far over its figure, or short of its
// goal, is a LEG-REPORT line (lib/leg-report.ts), sent with the next finding or once an hour. Nothing of the run waits for a message or fails with it.
//
// Every stop is one line on stdout, for an agent to look at while the bot goes on (`tail -f`, a Monitor); those lines and
// each start are in conductor/runs/<bot>/supervise.log, the route's whole output in supervise-route.log beside it. To
// load a fix in task or library code: `touch conductor/runs/<bot>/route-reload`. To stop: SIGTERM (or Ctrl-C) to the
// supervisor, which stops the route and logs the bot out. The loop itself: lib/supervise.ts.
import { type ChildProcess, spawn } from 'node:child_process';
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { deathsPath, markLooked } from '../lib/deaths';
import { gatewayStatus, loadBotEnvOrFail, REPO_ROOT, sleep } from '../lib/env';
import { giveLoginBack, ROUTE_CODE_DIRS, routeFailuresPath } from '../lib/route-failures';
import { reloadFile, runsDir } from '../lib/run-cli';
import { pidAlive, readCmdline } from '../lib/run-logs';
import { reportOf } from '../lib/leg-report-logs';
import { type BotStatus, HANG_MS, routeOutput, type Run, supervise, withoutLooked } from '../lib/supervise';
import { errMessage, fail, parseCli } from '../lib/util';
import { WakeQueue } from '../lib/wake';
import { whileTimePasses } from '../local/clock/stack';
import { liteClientState, startLiteClient, stopLiteClient } from './lib/client';
import { logOutBot } from './lib/logout';
import { ownSession, readOwed, setWakeTarget, wake, wakeTarget, writeOwed } from './lib/wake';

const usage =
    'usage: bun conductor/tools/supervise.ts <bot> --route <file|name> [--hang <seconds>] [-- <more run-task.ts arguments>]';
const { values: flags, positionals } = parseCli({ route: { type: 'string' }, hang: { type: 'string' } }, usage);
const [bot, ...given] = positionals;
const { more, ...first } = withoutLooked(given);
/** `--looked`, until the first start has seen to it. */
let { looked } = first;
const hang = Number(flags.hang ?? HANG_MS / 1000);
if (!bot || !flags.route || !(hang > 0)) fail(usage, 2);
if (more.includes('--takeover')) fail('supervise never takes a bot from another controller: leave out --takeover', 2);
const env = loadBotEnvOrFail(bot);
const dir = runsDir(bot);
mkdirSync(dir, { recursive: true });

const pidFile = join(dir, 'supervise.pid');
const other = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0;
if (other > 0 && pidAlive(other) && readCmdline(other)?.includes('supervise.ts'))
    fail(`${bot} already has a supervisor (pid ${other})`, 2);
writeFileSync(pidFile, `${process.pid}\n`);

const log = (line: string) => appendFileSync(join(dir, 'supervise.log'), `${new Date().toISOString()} ${line}\n`);
try {
    const session = ownSession();
    if (session) setWakeTarget(dir, session);
} catch (e) {
    console.error(`whom to wake is not written down: ${errMessage(e)}`);
}
const queue = new WakeQueue(bot, dir, Date.now(), readOwed(dir));
/** Logs without ever throwing: nothing about a message may end the run. */
const note = (line: string) => {
    try {
        log(line);
    } catch {
        // a full disk
    }
};
const keepOwed = () => {
    try {
        writeOwed(dir, queue.owed);
    } catch (e) {
        note(`what is not sent yet is not kept: ${errMessage(e)}`);
    }
};
/** What went wrong with the last message, said once. */
let unheard = '';
let waking = false;
const wakeDue = async (last = false) => {
    const text = waking ? null : queue.due(Date.now(), last);
    if (text === null) return;
    waking = true;
    const to = wakeTarget(dir);
    const why = to
        ? await wake(to, bot, text).catch(errMessage)
        : `no agent session is named: conductor/tools/wake.ts ${bot}`;
    waking = false;
    queue.sent(!why, Date.now());
    keepOwed();
    if (why && why !== unheard) note(`nobody could be woken, it is tried again: ${why}`);
    unheard = why ?? '';
};
setInterval(() => void wakeDue(), 5_000).unref();
const ping = (line: string) => {
    log(line);
    if (queue.add(line)) keepOwed();
    console.log(`${new Date().toISOString().slice(11, 19)} ${bot}: ${line}`);
};
/** A leg is over: its report (lib/leg-report.ts) is in the log now and with the conductor later. */
const legEnded: Parameters<typeof routeOutput>[1] = l => {
    try {
        const line = l.logFile
            ? reportOf(l.logFile)
            : l.status === 'done'
              ? null
              : `${l.leg} ENDED SHORT before it began: ${l.reason.slice(0, 160)}`;
        if (line === null) return;
        log(`LEG-REPORT ${line}`);
        queue.addReport(line);
        keepOwed();
    } catch (e) {
        note(`no report of ${l.leg}: ${errMessage(e)}`);
    }
};

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => (stopping = true));

const status = (): Promise<BotStatus | null> => gatewayStatus(env).catch(() => null);

function startRun(): Run {
    // a new process loads the code as it is now: a reload asked for before is done with this
    if (existsSync(reloadFile(bot!))) {
        rmSync(reloadFile(bot!), { force: true });
        // whoever asked for it has seen to the gear
        markLooked(deathsPath(bot!));
    }
    // here, where the bot is free: a route that still ran would write its own deaths over it
    if (looked) markLooked(deathsPath(bot!));
    // for the first start alone: a route started again after a death has not been looked at
    looked = false;
    const args = ['conductor/run-task.ts', bot!, '--route', flags.route!, '--go-on', ...more];
    // a session of its own: a Ctrl-C at the supervisor reaches the route through `stop` alone
    const child: ChildProcess = spawn(process.execPath, args, {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
    });
    const out = join(dir, 'supervise-route.log');
    const read = routeOutput(ping, legEnded);
    createInterface({ input: child.stdout! }).on('line', l => {
        appendFileSync(out, `${l}\n`);
        read.line(l);
    });
    createInterface({ input: child.stderr! }).on('line', l => appendFileSync(out, `${l}\n`));
    const done = new Promise<{ code: number | null }>(resolve => {
        child.once('error', e => {
            log(`route not started: ${errMessage(e)}`);
            resolve({ code: null });
        });
        // `close`, not `exit`: the output is all read by then
        child.once('close', code => resolve({ code }));
    }).then(({ code }) => ({ code, result: read.result(), legsMet: read.legsMet(), onlyShort: read.onlyShort() }));
    return {
        done,
        stop(graceMs) {
            child.kill('SIGTERM');
            const kill = setTimeout(() => child.kill('SIGKILL'), graceMs);
            void done.then(() => clearTimeout(kill));
        },
    };
}

/** Whether a file under the folders a route loads was written after `at`. */
const codeChanged = (at: number): boolean =>
    existsSync(reloadFile(bot!)) ||
    ROUTE_CODE_DIRS.some(d =>
        readdirSync(d, { recursive: true, encoding: 'utf8' }).some(f => {
            try {
                return f.endsWith('.ts') && statSync(join(d, f)).mtimeMs > at;
            } catch {
                return false;
            }
        }),
    );

ping(`supervising route ${flags.route}`);
const how = await supervise(
    {
        now: Date.now,
        sleep,
        status,
        client: () => liteClientState(bot!),
        startClient: async () => {
            await stopLiteClient(bot!);
            await startLiteClient(bot!);
        },
        // a fast stack stands still while no run is on
        logOut: () => whileTimePasses(env.server, () => logOutBot(env, log)),
        keepLogin: (route, leg) => {
            try {
                giveLoginBack(routeFailuresPath(bot!), route, leg);
            } catch (e) {
                log(`the login of ${leg} stays spent: ${errMessage(e)}`);
            }
        },
        startRun,
        codeChanged,
        ping,
        log,
        stopped: () => stopping,
    },
    { hangMs: hang * 1000 },
);
if (how === 'stopped') ping('stopped');
// a supervisor that was stopped has one after it, which finds the reports kept: only findings are for now
if (how !== 'stopped' || queue.owed.findings.length > 0) await Promise.race([wakeDue(true), sleep(10_000)]);
rmSync(pidFile, { force: true });
process.exit(how === 'complete' ? 0 : 1);
