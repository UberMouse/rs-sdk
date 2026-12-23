// Keeps a bot's client and its route running with nobody there: the record run's one command.
//
//   bun conductor/tools/supervise.ts <bot> --route <file|name> [--hang <seconds>] [-- <more run-task.ts arguments>]
//
// Starts the bot's lite client (tools/lib/client.ts, publishing at tick-end unless LITE_PUBLISH or bot.env says otherwise) and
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
import { deathsPath, dropDeaths } from '../lib/deaths';
import { FETCH_TIMEOUT_MS, loadBotEnvOrFail, REPO_ROOT, sleep } from '../lib/env';
import { ROUTE_CODE_DIRS } from '../lib/route-failures';
import { reloadFile, runsDir } from '../lib/run-cli';
import { pidAlive, readCmdline } from '../lib/run-logs';
import { type BotStatus, routeOutput, type Run, supervise } from '../lib/supervise';
import { errMessage, fail, parseCli } from '../lib/util';
import { liteClientState, startLiteClient, stopLiteClient } from './lib/client';
import { logOutBot } from './lib/logout';

const usage =
    'usage: bun conductor/tools/supervise.ts <bot> --route <file|name> [--hang <seconds>] [-- <more run-task.ts arguments>]';
const { values: flags, positionals } = parseCli({ route: { type: 'string' }, hang: { type: 'string' } }, usage);
const [bot, ...more] = positionals;
const hang = Number(flags.hang ?? 20);
if (!bot || !flags.route || !(hang > 0)) fail(usage, 2);
if (more.includes('--takeover')) fail('supervise never takes a bot from another controller: leave out --takeover', 2);
// Else the client publishes a tick before it has read it, and each walk stands still for its first tick: 8% of a run.
process.env.LITE_PUBLISH ||= 'tick-end';
// and each pair of opposite prayer clicks goes in one packet (lite/prayer-pair.ts)
process.env.LITE_PAIR_PRAYERS ||= '1';
const env = loadBotEnvOrFail(bot);
const dir = runsDir(bot);
mkdirSync(dir, { recursive: true });

const pidFile = join(dir, 'supervise.pid');
const other = existsSync(pidFile) ? Number(readFileSync(pidFile, 'utf8')) : 0;
if (other > 0 && pidAlive(other) && readCmdline(other)?.includes('supervise.ts'))
    fail(`${bot} already has a supervisor (pid ${other})`, 2);
writeFileSync(pidFile, `${process.pid}\n`);

const log = (line: string) => appendFileSync(join(dir, 'supervise.log'), `${new Date().toISOString()} ${line}\n`);
const ping = (line: string) => {
    log(line);
    console.log(`${new Date().toISOString().slice(11, 19)} ${bot}: ${line}`);
};

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => (stopping = true));

async function status(): Promise<BotStatus | null> {
    try {
        const res = await fetch(`${env.webOrigin}/status/${encodeURIComponent(env.username)}`, {
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!res.ok) return null;
        const s = (await res.json()) as { inGame?: unknown; stateAge?: unknown; controllers?: unknown };
        if (typeof s.inGame !== 'boolean') return null;
        return {
            inGame: s.inGame,
            stateAge: typeof s.stateAge === 'number' ? s.stateAge : null,
            controllers: Array.isArray(s.controllers) ? s.controllers.length : 0,
        };
    } catch {
        return null;
    }
}

function startRun(): Run {
    // a new process loads the code as it is now: a reload asked for before is done with this
    if (existsSync(reloadFile(bot!))) {
        rmSync(reloadFile(bot!), { force: true });
        // whoever asked for it has seen to the gear
        dropDeaths(deathsPath(bot!));
    }
    const args = ['conductor/run-task.ts', bot!, '--route', flags.route!, '--go-on', ...more];
    // a session of its own: a Ctrl-C at the supervisor reaches the route through `stop` alone
    const child: ChildProcess = spawn(process.execPath, args, {
        cwd: REPO_ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
    });
    const out = join(dir, 'supervise-route.log');
    const read = routeOutput(ping);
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
    }).then(({ code }) => ({ code, result: read.result(), legsDone: read.legsDone() }));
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
        logOut: () => logOutBot(env, log),
        startRun,
        codeChanged,
        ping,
        log,
        stopped: () => stopping,
    },
    { hangMs: hang * 1000 },
);
if (how === 'stopped') ping('stopped');
rmSync(pidFile, { force: true });
process.exit(how === 'complete' ? 0 : 1);
