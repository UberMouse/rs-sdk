// Runs a bot's gateway and supervisor (tools/supervise.ts) in a systemd unit of the user's own, apart from the shell and
// from everything else on the machine, starts them again when they die, and tells a person when the run needs one.
//
//   bun conductor/tools/run-host.ts start <bot> [--route <r>] [--thread <msg id>] [--notify <command>] [--looked] [-- <supervise.ts arguments>]
//   bun conductor/tools/run-host.ts stop | status <bot>
//
// Behind `--` stand supervise.ts's own arguments, and behind a second one those for run-task.ts: `-- --hang 30 -- --until ticks:9`.
//
// `start` keeps its settings in conductor/runs/<bot>/host.json: after a reboot `start <bot>` is the whole command. The
// gateway's port is bot.env's GATEWAY_URL. `--thread` is the Inbox thread the messages go to; `--notify` another command
// to send them with: it is given the message as JSON on stdin and says by its exit code whether it took it.
//
// Two units: the scope `rs-run-<bot>` holds every process of the run (tools/run-host.sh is its first), and a timer
// `rs-run-<bot>-check` runs `check` each minute, outside it: that sends the messages (lib/run-alarm.ts) and starts the
// scope again when it is gone. A scope and not a service, though a service has a Restart=: the user's service manager runs
// at an OOM score of 100, no child of it can go lower, and so the kernel would kill the run before a job of 6 GB started
// from a shell. A scope keeps the score of the shell that starts it, which is 0.
import { spawn, spawnSync } from 'node:child_process';
import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    readlinkSync,
    realpathSync,
    renameSync,
    rmSync,
    statfsSync,
    writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { isLocalServer } from '../../sdk/runner';
import { type AlarmState, freshAlarm, type Look, look, type Message, overLine } from '../lib/run-alarm';
import { connectSdk, disconnectQuietly, gatewayStatus, loadBotEnvOrFail, REPO_ROOT, sleep } from '../lib/env';
import { runsDir } from '../lib/run-cli';
import { botOf, otherOn, type Playing, runArgs } from '../lib/run-host';
import { pidAlive, readCmdline, TASK_LOG } from '../lib/run-logs';
import { errMessage, fail, parseCli, totalXp } from '../lib/util';

const usage =
    'usage: bun conductor/tools/run-host.ts start|stop|status <bot> [--route <r>] [--thread <msg id>] [--notify <command>] [--looked] [-- <supervise.ts arguments>]';
const { values: flags, positionals } = parseCli(
    {
        route: { type: 'string' },
        thread: { type: 'string' },
        notify: { type: 'string' },
        looked: { type: 'boolean' },
    },
    usage,
);
const [command, bot, ...more] = positionals;
if (!bot || !/^\w+$/.test(bot)) fail(usage, 2);
const env = loadBotEnvOrFail(bot);
const dir = runsDir(bot);
const file = (name: string) => join(dir, name);
const SCOPE = `rs-run-${bot}.scope`;
const CHECK = `rs-run-${bot}-check`;

/** What a run needs of the shell it was started from, and all it gets: the rest would be gone after a reboot. */
const KEPT_ENV = ['HOME', 'USER', 'PATH', 'LANG', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'] as const;

interface Host {
    /** supervise.ts's arguments after the bot. */
    args: string[];
    thread: string | null;
    notify: string | null;
    /** When it was last started by hand: the log before that is another run's. */
    startedAt: number;
}

const log = (line: string) => appendFileSync(file('supervise.log'), `${new Date().toISOString()} host: ${line}\n`);
/** Whole or not at all: a full disk or a kill leaves the one before. */
const save = (name: string, value: unknown) => {
    writeFileSync(file(`${name}.new`), `${JSON.stringify(value, null, 2)}\n`);
    renameSync(file(`${name}.new`), file(name));
};
const lastLine = (): string =>
    existsSync(file('supervise.log')) ? readFileSync(file('supervise.log'), 'utf8').trimEnd().split('\n').at(-1)! : '';
const load = <T>(name: string): T | null => {
    try {
        return JSON.parse(readFileSync(file(name), 'utf8')) as T;
    } catch {
        return null;
    }
};

const systemctl = (...args: string[]) => spawnSync('systemctl', ['--user', ...args], { encoding: 'utf8' });
const isActive = (unit: string): boolean => systemctl('is-active', unit).stdout.trim() === 'active';
const supervisorPid = (): number | null => {
    const pid = existsSync(file('supervise.pid')) ? Number(readFileSync(file('supervise.pid'), 'utf8')) : 0;
    return pid > 0 && pidAlive(pid) && readCmdline(pid)?.includes('supervise.ts') ? pid : null;
};
/** Whether run-host.sh's loop runs: it starts a supervisor again by itself, if after a wait. */
const keeperAlive = (): boolean => {
    const pid = existsSync(file('host.pid')) ? Number(readFileSync(file('host.pid'), 'utf8')) : 0;
    return pid > 0 && (readCmdline(pid)?.includes(`run-host.sh\0${bot}\0`) ?? false);
};
const until = async (done: () => boolean, ms: number): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) if (done()) return true;
    return done();
};
/** Ends the check and one that is running, and waits for it: it may be about to start the unit, or to stop it. */
const stopCheck = () => systemctl('stop', `${CHECK}.timer`, `${CHECK}.service`);
/** Ends the unit; false when it is still there. A frozen one takes no stop. */
const stopScope = (): boolean => {
    systemctl('thaw', SCOPE);
    systemctl('stop', SCOPE);
    return /^(inactive|failed)$/.test(systemctl('show', SCOPE, '-p', 'ActiveState', '--value').stdout.trim());
};
/** The routes of this bot in the unit. */
const routePids = (): number[] => {
    const group = systemctl('show', SCOPE, '-p', 'ControlGroup', '--value').stdout.trim();
    const procs = `/sys/fs/cgroup${group}/cgroup.procs`;
    if (!group || !existsSync(procs)) return [];
    return readFileSync(procs, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(Number)
        .filter(pid => {
            const argv = readCmdline(pid)?.split('\0') ?? [];
            return argv.some(a => a.endsWith('run-task.ts')) && argv.includes(bot!);
        });
};

/** Every bot that plays from this machine, from whatever checkout; one whose bot.env cannot be found is said and left out. */
function botsPlaying(): Playing[] {
    const found: Playing[] = [];
    for (const pid of readdirSync('/proc').filter(d => /^\d+$/.test(d))) {
        const other = botOf(readCmdline(Number(pid))?.split('\0') ?? []);
        if (!other) continue;
        try {
            // the client works in <root>/server/webclient, the supervisor in the root as a rule
            let root = readlinkSync(`/proc/${pid}/cwd`);
            while (!existsSync(join(root, 'bots', other, 'bot.env'))) {
                if (root === '/') throw new Error('no bot.env');
                root = dirname(root);
            }
            // read, and not put into this process's environment
            const server = /^SERVER=(.*)$/m.exec(readFileSync(join(root, 'bots', other, 'bot.env'), 'utf8'))?.[1];
            found.push({ bot: other, pid: Number(pid), root, server: server?.trim() ?? '' });
        } catch (e) {
            if (existsSync(`/proc/${pid}`))
                console.log(`WARNING: cannot tell which server ${other} (pid ${pid}) plays on: ${errMessage(e)}`);
        }
    }
    return found;
}
/** Why this bot may not log in now; null when it may. A server of our own takes any number. */
function crowded(): string | null {
    if (isLocalServer(env.server)) return null;
    const other = otherOn(env.server, { bot: bot!, root: realpathSync(REPO_ROOT) }, botsPlaying());
    return other
        ? `${other.bot} already plays on ${env.server} from this machine (pid ${other.pid}, ${other.root}): only one at a time`
        : null;
}

/** Starts the unit; false when it does not come up. Its supervisor may still be on its way. */
async function startScope(host: Host, looked: boolean): Promise<boolean> {
    const port = new URL(env.gatewayOrigin).port;
    const properties = [
        // the pages of the run are never swapped out, which is as much protection as a user can give (docs/real-run.md)
        'MemorySwapMax=0',
        // three times its peak: a leak ends the run's biggest process, which is started again, and not the machine
        'MemoryMax=3G',
        // one of its processes killed for memory does not take the others along
        'OOMPolicy=continue',
        'CPUWeight=300',
    ];
    const args = ['--user', '--scope', '--collect', '--quiet', `--unit=${SCOPE}`, '--slice=-.slice'];
    args.push(...properties.flatMap(p => ['-p', p]), join(REPO_ROOT, 'conductor/tools/run-host.sh'));
    args.push(bot!, process.execPath, port, looked ? '--looked' : '', bot!, ...host.args);
    const kept = Object.fromEntries(KEPT_ENV.flatMap(k => (process.env[k] ? [[k, process.env[k]]] : [])));
    spawn('systemd-run', args, { cwd: REPO_ROOT, env: kept, stdio: 'ignore', detached: true }).unref();
    return until(() => isActive(SCOPE), 30_000);
}

function startTimer(): void {
    const args = ['--user', '--quiet', '--collect', `--unit=${CHECK}`, '--on-calendar=*:0/1'];
    args.push('--timer-property=AccuracySec=1s', `--working-directory=${REPO_ROOT}`);
    // 100 is the least it can have; a run the check starts has the same
    args.push('-p', 'OOMScoreAdjust=100', '-p', 'Type=oneshot', '-p', 'TimeoutStartSec=600');
    args.push(...KEPT_ENV.flatMap(k => (process.env[k] ? [`--setenv=${k}=${process.env[k]}`] : [])));
    args.push(process.execPath, 'conductor/tools/run-host.ts', 'check', bot!);
    const r = spawnSync('systemd-run', args, { encoding: 'utf8' });
    if (r.status !== 0) fail(`the check does not start, so nobody would be told: ${r.stderr.trim()}`);
}

/** How long a supervisor may take to its first line, on a machine that is short of memory. */
const SUPERVISOR_START_MS = 90_000;

async function start(): Promise<void> {
    mkdirSync(dir, { recursive: true });
    const old = load<Host>('host.json');
    const given = flags.route ? runArgs(flags.route, more) : null;
    // the run's own arguments are kept with its route: alone they would change nothing
    if (!given && more.some(a => a !== '--looked')) fail(`arguments behind -- need --route with them\n${usage}`, 2);
    if (!given && !old) fail(`--route is needed at the first start\n${usage}`, 2);
    const refuseRunning = () => {
        if (isActive(SCOPE)) fail(`${bot} already runs in ${SCOPE}: stop it first`, 2);
        if (supervisorPid()) fail(`${bot} already has a supervisor (pid ${supervisorPid()}): stop it first`, 2);
    };
    if (isActive(SCOPE) && supervisorPid() && !isActive(`${CHECK}.timer`) && !existsSync(file('host.stop'))) {
        startTimer();
        return console.log(`${bot} already runs and nothing watched it: its check is started again, and nothing else`);
    }
    refuseRunning();
    stopCheck();
    // the check may have started the unit in the meantime
    refuseRunning();
    if (!env.raw.GATEWAY_URL) fail(`bots/${bot}/bot.env has no GATEWAY_URL: docs/real-run.md`, 2);
    const crowd = crowded();
    if (crowd) fail(crowd, 2);
    const answers = await fetch(`${env.gatewayOrigin}/status`, { signal: AbortSignal.timeout(2_000) }).catch(
        () => null,
    );
    if (answers) fail(`something already answers at ${env.gatewayOrigin}, the port for this run's own gateway`, 2);
    const host: Host = {
        args: given?.args ?? old!.args,
        thread: flags.thread ?? old?.thread ?? null,
        notify: flags.notify ?? old?.notify ?? null,
        startedAt: Date.now(),
    };
    if (!host.thread && !host.notify) fail('nobody would be told of a stop: give --thread or --notify', 2);
    if (Number(readFileSync('/proc/self/oom_score_adj', 'utf8')) > 0)
        console.log('WARNING: this shell has an OOM score above 0 and so will the run: start it from a terminal');
    if (/\/\.claude\/worktrees\/|^\/tmp\//.test(REPO_ROOT))
        console.log(
            'WARNING: this checkout is in a folder that is cleaned up: a run of days belongs in a clone elsewhere',
        );
    const hello = `The run of ${bot} is being started. Messages about it come here`;
    if (!send(host, { key: `${bot}-start-${host.startedAt}`, text: hello }))
        fail('not started: its messages do not arrive (the reason is above), so nobody would be told of a stop');
    rmSync(file('host.stop'), { force: true });
    save('host.json', host);
    // messages that never got out are still owed
    save('alarm.json', { ...freshAlarm(Date.now()), outbox: load<AlarmState>('alarm.json')?.outbox ?? [] });
    const up = await startScope(host, given?.looked || more.includes('--looked') || (flags.looked ?? false));
    if (up) {
        // before the supervisor is waited for: however slow that is, the run is watched
        startTimer();
        if (await until(() => supervisorPid() !== null, SUPERVISOR_START_MS))
            return console.log(`${bot} runs in ${SCOPE}. Watch: tail -F ${file('supervise.log')}`);
    }
    await stop();
    fail(`the supervisor does not start, so all of it is stopped: see ${file('supervisor.out')}`);
}

async function stop(): Promise<void> {
    if (!existsSync(dir)) fail(`${bot} has never run here`, 2);
    // first, so that neither the unit nor a check starts anything again
    writeFileSync(file('host.stop'), '');
    stopCheck();
    systemctl('thaw', SCOPE);
    // a route whose supervisor is dead logs the bot out at its own end
    const pids = supervisorPid() ? [supervisorPid()!] : routePids();
    for (const pid of pids) if (pidAlive(pid)) process.kill(pid, 'SIGTERM');
    // the route's end and the logout: lib/supervise.ts STOP_GRACE_MS and LOGOUT_TRIES
    await until(() => !pids.some(pidAlive), 180_000);
    const inGame = await gatewayStatus(env).then(
        s => s.inGame,
        () => null,
    );
    if (!stopScope()) fail(`${bot} is NOT stopped: ${SCOPE} is still up (systemctl --user status ${SCOPE})`);
    console.log(
        inGame === false
            ? `${bot} is stopped and out of the world`
            : `${bot} is stopped, but nothing says it is logged out: ${file('supervise.log')}`,
    );
}

/** XP, tile and phase of a bot its route drives; null when none does. Throws when that cannot be seen. */
async function playing(): Promise<Look['playing']> {
    const s = await gatewayStatus(env).catch(() => null);
    if (!s?.inGame || s.controllers === 0) return null;
    const sdk = await connectSdk(env, 'observe');
    try {
        const state = await sdk.waitForCondition(x => x.player !== null, 10_000);
        const phase = readdirSync(dir)
            .filter(f => TASK_LOG.test(f) && !f.includes('-plan-'))
            .toSorted()
            .at(-1);
        return {
            xp: totalXp(state),
            x: state.player!.worldX,
            z: state.player!.worldZ,
            phase: (phase ?? 'nothing yet').replace(/\.ndjson$/, ''),
        };
    } finally {
        await disconnectQuietly(sdk);
    }
}

/** Whether the command took the message. The Inbox may be down: the message then waits for the next look. */
function send(host: Host, m: Message): boolean {
    const body = m.text.replaceAll(env.password, '***').replace(/\s+/g, ' ');
    const input = JSON.stringify({ reply_to: host.thread ?? undefined, body, idempotency_key: m.key });
    const [cmd, args] = host.notify
        ? ['sh', ['-c', host.notify]]
        : ['plannotator', ['inbox', 'call', 'send_message', '-']];
    const r = spawnSync(cmd!, args as string[], { input, encoding: 'utf8', timeout: 20_000 });
    if (r.status !== 0)
        console.error(`not sent (${r.error?.message ?? (r.stderr.trim() || `exit ${r.status}`)}): ${body}`);
    return r.status === 0;
}

/** The starts of the whole unit by the check in an hour: each is a login that no supervisor's count knows of. */
const REVIVALS_AN_HOUR = 5;

/**
 * A route whose supervisor was killed plays on alone, and the next supervisor waits for it as for any controller. Once its
 * client is dead too, nobody starts another: the route is told to end. Only one of our own unit, so ours to stop.
 */
async function endOrphan(): Promise<void> {
    if (!lastLine().endsWith('another controller drives the bot: waiting for it to leave')) return;
    const s = await gatewayStatus(env).catch(() => null);
    if (!s || s.inGame || s.controllers === 0) return;
    for (const pid of routePids()) {
        log(`the route (pid ${pid}) has no client and no supervisor: ending it`);
        process.kill(pid, 'SIGTERM');
    }
}

async function check(): Promise<void> {
    const host = load<Host>('host.json');
    if (!host || existsSync(file('host.stop'))) return void systemctl('stop', `${CHECK}.timer`);
    const lines = () =>
        (existsSync(file('supervise.log')) ? readFileSync(file('supervise.log'), 'utf8') : '')
            .split('\n')
            .filter(l => l && Date.parse(l.slice(0, l.indexOf(' '))) >= host.startedAt);
    const before = load<AlarmState>('alarm.json') ?? freshAlarm(Date.now());
    const isOver = () => overLine(lines()) !== undefined;
    /** Nothing of the run is left that would start its supervisor again. */
    const lost = () => !supervisorPid() && !(isActive(SCOPE) && keeperAlive());
    let revived: Look['revived'] = null;
    const revivals = (before.revivals ?? []).filter(t => Date.now() - t < 60 * 60_000);
    // twice: a unit that has only just come up has no loop for a moment
    if (!isOver() && lost() && (await sleep(5_000), lost()) && !isOver()) {
        log(`no supervisor runs, the unit is ${isActive(SCOPE) ? 'up' : 'gone'}: starting all of it again`);
        stopScope();
        const crowd = crowded();
        // read again: ending the unit can take a minute and a half, and a person may have stopped the run in it
        if (existsSync(file('host.stop'))) return;
        if (crowd) revived = { up: false, why: crowd };
        else if (revivals.length >= REVIVALS_AN_HOUR)
            revived = { up: false, why: `it was started again ${revivals.length} times in the last hour` };
        else {
            revivals.push(Date.now());
            const up = await startScope(host, false);
            revived = { up: up && (await until(() => supervisorPid() !== null, SUPERVISOR_START_MS)) };
        }
        if (!revived.up) log(`not started again: ${revived.why ?? 'it does not come up'}`);
    }
    await endOrphan();
    const over = isOver();
    const disk = statfsSync(dir);
    const now: Look = {
        now: Date.now(),
        log: lines(),
        playing: over ? null : await playing().catch(e => void console.error(errMessage(e))),
        revived,
        diskFreeGb: (disk.bavail * disk.bsize) / 2 ** 30,
    };
    const state = { ...look(before, now, bot!), revivals };
    // written before sending too: a message found is not lost with a check that is killed at it
    save('alarm.json', state);
    // each by itself: one that is never taken does not hold up the others
    const owed = state.outbox;
    for (const m of owed) {
        if (!send(host, m)) continue;
        state.outbox = state.outbox.filter(o => o !== m);
        save('alarm.json', state);
    }
    // the supervisor says that it is over before it logs the bot out: it is left to finish
    if (!over || state.outbox.length > 0 || supervisorPid()) return;
    // started anew by hand while the messages went out: that run is not over
    if (load<Host>('host.json')?.startedAt !== host.startedAt) return;
    stopScope();
    systemctl('stop', `${CHECK}.timer`);
}

async function status(): Promise<void> {
    const s = await gatewayStatus(env).catch(() => null);
    const bytes = systemctl('show', SCOPE, '-p', 'MemoryCurrent,MemoryPeak').stdout.trim().replaceAll('\n', ' ');
    const alarm = load<AlarmState>('alarm.json');
    console.log(`unit ${isActive(SCOPE) ? 'up' : 'down'} ${bytes}`);
    console.log(
        `check ${isActive(`${CHECK}.timer`) ? 'up' : 'down'}, last ${alarm ? new Date(alarm.at).toISOString() : 'never'}`,
    );
    console.log(
        `supervisor ${supervisorPid() ?? 'down'}, bot ${s ? (s.inGame ? 'in the game' : 'out of the game') : 'unknown: no gateway'}`,
    );
    console.log(`messages not sent yet: ${alarm?.outbox.length ?? 0}`);
    const pid = supervisorPid();
    if (pid) console.log(`OOM score ${readFileSync(`/proc/${pid}/oom_score_adj`, 'utf8').trim()} (0 is best)`);
}

if (command === 'start') await start();
else if (command === 'stop') await stop();
else if (command === 'status') await status();
else if (command === 'check') await check();
else fail(usage, 2);
process.exit(0);
