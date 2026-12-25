// Runs a bot's gateway and supervisor (tools/supervise.ts) in a systemd unit of the user's own, apart from the shell and
// from everything else on the machine, starts them again when they die, and tells a person when the run needs one.
//
//   bun conductor/tools/run-host.ts start <bot> [--route <r> | --script <file>] [--owner <agent>] [--thread <msg id>] [--notify <command>] [--looked] [--waive <file>] [-- <supervise.ts arguments>]
//   bun conductor/tools/run-host.ts stop | status <bot>
//
// tools/bots.ts makes the accounts named UberBot<n> and lists them all.
//
// Behind `--` stand supervise.ts's own arguments, and behind a second one those for run-task.ts: `-- --hang 30 -- --until ticks:9`.
// With `--script` all of them are the script's.
//
// `start` keeps its settings in conductor/runs/<bot>/host.json: after a reboot `start <bot>` is the whole command. The
// gateway's port is bot.env's GATEWAY_URL. `--thread` is the Inbox thread the messages go to; `--notify` another command
// to send them with: it is given the message as JSON on stdin and says by its exit code whether it took it. `--owner` is the agent of the
// swarm that has the bot: the findings and, where neither of the other two is given, these messages go to it.
//
// On a public server `start` is refused while a local branch has a commit that changes a file the run loads and is neither in the hash
// checked out nor waived in `--waive`'s file (tools/start-check.ts shows the list before). The waivers with their reasons go into
// conductor/runs/<bot>/start-checks.ndjson and hold for this bot's later starts. The check's own starts of a run that died ask nothing.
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
import { dirname, join, resolve } from 'node:path';
import { isLocalServer } from '../../sdk/runner';
import { type AlarmState, freshAlarm, type Look, look, type Message, overLine } from '../lib/run-alarm';
import { connectSdk, disconnectQuietly, gatewayStatus, loadBotEnvOrFail, REPO_ROOT, sleep } from '../lib/env';
import { isUberBot, loginFiles, whatHolds } from '../lib/login-turn';
import { runsDir } from '../lib/run-dirs';
import { botOf, nobodyTold, noRoom, otherOn, type Playing, runArgs } from '../lib/run-host';
import { pidAlive, readCmdline, TASK_LOG } from '../lib/run-logs';
import { errMessage, fail, parseCli, totalXp } from '../lib/util';
import { listed, START_RECORDS, startCheck, type StartRecord } from './lib/start-check';
import { claimWakeTarget, inbox, keepWakeTarget, ownSession, setWakeTarget, wake, wakeTarget } from './lib/wake';

const usage =
    'usage: bun conductor/tools/run-host.ts start|stop|status <bot>\n  start: [--route <r> | --script <file>] [--owner <agent>] [--thread <msg id>] [--notify <command>] [--looked] [--waive <file>] [-- <supervise.ts arguments>]';
const { values: flags, positionals } = parseCli(
    {
        route: { type: 'string' },
        script: { type: 'string' },
        owner: { type: 'string' },
        thread: { type: 'string' },
        notify: { type: 'string' },
        looked: { type: 'boolean' },
        waive: { type: 'string' },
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
    /** The agent of the swarm that has the bot. */
    owner?: string | null;
    /** When it was last started by hand: the log before that is another run's. */
    startedAt: number;
}

/** Runs `write`; false, and said on stderr, where that fails: a full disk must not keep a check from telling of it. */
const tryWrite = (write: () => void): boolean => {
    try {
        write();
        return true;
    } catch (e) {
        console.error(`not written: ${errMessage(e)}`);
        return false;
    }
};
const log = (line: string) => appendFileSync(file('supervise.log'), `${new Date().toISOString()} host: ${line}\n`);
/** Whole or not at all: a full disk or a kill leaves the one before. */
const save = (name: string, value: unknown) => {
    writeFileSync(file(`${name}.new`), `${JSON.stringify(value, null, 2)}\n`);
    renameSync(file(`${name}.new`), file(name));
};
const lastLine = (): string =>
    existsSync(file('supervise.log')) ? readFileSync(file('supervise.log'), 'utf8').trimEnd().split('\n').at(-1)! : '';
/** What a JSON file holds; null where it is not there, or damaged. */
const parseFile = <T>(path: string): T | null => {
    try {
        return JSON.parse(readFileSync(path, 'utf8')) as T;
    } catch {
        return null;
    }
};
const load = <T>(name: string): T | null => parseFile<T>(file(name));

/** Where the alarm's state goes when the disk takes nothing: without it each check would say the same again. */
const RUNTIME = process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid!()}`;
const ALARM_IN_MEMORY = join(RUNTIME, `rs-run-${bot}-alarm.json`);
const saveAlarm = (state: AlarmState): void => {
    if (tryWrite(() => save('alarm.json', state))) rmSync(ALARM_IN_MEMORY, { force: true });
    else
        tryWrite(() => {
            writeFileSync(`${ALARM_IN_MEMORY}.new`, JSON.stringify(state));
            renameSync(`${ALARM_IN_MEMORY}.new`, ALARM_IN_MEMORY);
        });
};
const loadAlarm = (): AlarmState | null => {
    const [disk, kept] = [load<AlarmState>('alarm.json'), parseFile<AlarmState>(ALARM_IN_MEMORY)];
    return kept && kept.at > (disk?.at ?? 0) ? kept : disk;
};
/** What tells of a check that fails: a unit of this login only, written anew by each start. */
const RUNTIME_UNITS = join(RUNTIME, 'systemd/user');
const FAILED_DIR = join(RUNTIME, `rs-run-${bot}`);
const FAILED_MARK = join(FAILED_DIR, 'told');
const CHECK_FAILED = `${CHECK}-failed.service`;
const removeRuntimeFiles = (): void => {
    rmSync(join(RUNTIME_UNITS, CHECK_FAILED), { force: true });
    rmSync(FAILED_DIR, { recursive: true, force: true });
    rmSync(ALARM_IN_MEMORY, { force: true });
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
const stopCheck = () => {
    // systemd takes a check ended by SIGTERM for one that failed: this one is not told of
    if (existsSync(FAILED_DIR)) tryWrite(() => writeFileSync(FAILED_MARK, ''));
    systemctl('stop', `${CHECK}.timer`, `${CHECK}.service`);
};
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
    const held = isUberBot(bot!) ? whatHolds(loginFiles(env.server)) : null;
    if (held) return held;
    const other = otherOn(env.server, { bot: bot!, root: realpathSync(REPO_ROOT) }, botsPlaying());
    return other
        ? `${other.bot} already plays on ${env.server} from this machine (pid ${other.pid}, ${other.root}): only one at a time`
        : null;
}

const meminfo = () => readFileSync('/proc/meminfo', 'utf8');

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

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;
/** Sent with no part of ours but a shell, as what fails may be this file or its imports. */
function writeCheckFailed(host: Host): void {
    const text = `The run of ${bot}: its check fails, so no other message can come. Look at: systemctl --user status ${CHECK}`;
    const input = { reply_to: host.thread ?? undefined, body: text, idempotency_key: `${bot}-check-HOUR` };
    const session = wakeTarget(dir);
    const tell = host.notify
        ? `sh -c ${quote(host.notify)}`
        : host.owner && !host.thread && session
          ? `plannotator inbox swarm say ${quote(text)} --to ${quote(host.owner)} --as ${quote(`Run of ${bot}`)} --session ${quote(session)}`
          : 'plannotator inbox call send_message -';
    mkdirSync(FAILED_DIR, { recursive: true, mode: 0o700 });
    rmSync(FAILED_MARK, { force: true });
    writeFileSync(
        join(FAILED_DIR, 'tell.sh'),
        // once an hour while it is broken: a check that ends well removes the mark
        `[ -n "$(find ${quote(FAILED_MARK)} -mmin -60 2> /dev/null)" ] && exit 0\nprintf %s ${quote(JSON.stringify(input))} | sed "s/-check-HOUR/-check-$(date +%Y%m%d%H)/" | ${tell} && : > ${quote(FAILED_MARK)}\n`,
        { mode: 0o700 },
    );
    const kept = KEPT_ENV.flatMap(k =>
        process.env[k] ? [`Environment="${k}=${process.env[k]!.replaceAll('%', '%%')}"`] : [],
    );
    mkdirSync(RUNTIME_UNITS, { recursive: true });
    writeFileSync(
        join(RUNTIME_UNITS, CHECK_FAILED),
        `[Service]\nType=oneshot\nTimeoutStartSec=60\n${kept.join('\n')}\nExecStart=/bin/sh ${join(FAILED_DIR, 'tell.sh')}\n`,
    );
    systemctl('daemon-reload');
}

function startTimer(host: Host): void {
    writeCheckFailed(host);
    const args = ['--user', '--quiet', '--collect', `--unit=${CHECK}`, '--on-calendar=*:0/1'];
    args.push('--timer-property=AccuracySec=1s', `--working-directory=${REPO_ROOT}`);
    // 100 is the least it can have; a run the check starts has the same
    args.push(
        '-p',
        `OnFailure=${CHECK_FAILED}`,
        '-p',
        'OOMScoreAdjust=100',
        '-p',
        'Type=oneshot',
        '-p',
        'TimeoutStartSec=600',
    );
    args.push(...KEPT_ENV.flatMap(k => (process.env[k] ? [`--setenv=${k}=${process.env[k]}`] : [])));
    args.push(process.execPath, 'conductor/tools/run-host.ts', 'check', bot!);
    const r = spawnSync('systemd-run', args, { encoding: 'utf8' });
    if (r.status !== 0) fail(`the check does not start, so nobody would be told: ${r.stderr.trim()}`);
}

/** What this start is to leave on record; null on a server of our own. Ends the program where the run lacks a commit nobody waived. */
function checkedStart(args: readonly string[]): StartRecord | null {
    if (isLocalServer(env.server)) return null;
    try {
        const waivers = flags.waive && readFileSync(flags.waive, 'utf8');
        const { open, record } = startCheck(REPO_ROOT, isScript(args) ? '--script' : '--route', args[1]!, {
            waivers,
            dir,
        });
        if (!open.length) return record;
        console.error(listed(open));
        fail(
            'not started: these commits change files the run loads. Take each in, or waive it in a file for --waive',
            2,
        );
    } catch (e) {
        fail(`not started, the start check fails: ${errMessage(e)}`, 2);
    }
}

/** How long a supervisor may take to its first line, on a machine that is short of memory. */
const SUPERVISOR_START_MS = 90_000;

async function start(): Promise<void> {
    mkdirSync(dir, { recursive: true });
    const old = load<Host>('host.json');
    if (flags.route && flags.script) fail(`a route or a script, not both\n${usage}`, 2);
    const script = flags.script ? resolve(flags.script) : null;
    if (script && !existsSync(script)) fail(`no script at ${script}`, 2);
    const given = script ? runArgs(script, more, '--script') : flags.route ? runArgs(flags.route, more) : null;
    // the run's own arguments are kept with its route: alone they would change nothing
    if (!given && more.some(a => a !== '--looked'))
        fail(`arguments behind -- need --route or --script with them\n${usage}`, 2);
    if (!given && !old) fail(`--route or --script is needed at the first start\n${usage}`, 2);
    const refuseRunning = () => {
        if (isActive(SCOPE)) fail(`${bot} already runs in ${SCOPE}: stop it first`, 2);
        if (supervisorPid()) fail(`${bot} already has a supervisor (pid ${supervisorPid()}): stop it first`, 2);
    };
    /** A run that is up and has no check gets its check back; one whose supervisor is gone too is then for the check. */
    const watchAgain = (): boolean => {
        if (!old || !isActive(SCOPE) || isActive(`${CHECK}.timer`) || existsSync(file('host.stop'))) return false;
        startTimer(old);
        console.log(`${bot} already runs and nothing watched it: its check is started again, and nothing else`);
        return true;
    };
    if (watchAgain()) return;
    refuseRunning();
    if (!env.raw.GATEWAY_URL) fail(`bots/${bot}/bot.env has no GATEWAY_URL: docs/real-run.md`, 2);
    const crowd = crowded();
    if (crowd) fail(crowd, 2);
    const short = noRoom(bot!, given?.args ?? old!.args, meminfo());
    if (short) fail(`not started: ${short}`, 2);
    const answers = await fetch(`${env.gatewayOrigin}/status`, { signal: AbortSignal.timeout(2_000) }).catch(
        () => null,
    );
    if (answers) fail(`something already answers at ${env.gatewayOrigin}, the port for this run's own gateway`, 2);
    const host: Host = {
        args: given?.args ?? old!.args,
        thread: flags.thread ?? old?.thread ?? null,
        notify: flags.notify ?? old?.notify ?? null,
        owner: flags.owner ?? old?.owner ?? null,
        startedAt: Date.now(),
    };
    const session = ownSession();
    const untold = nobodyTold(host, session);
    if (untold) fail(untold, 2);
    if (host.owner && !session)
        console.log(`WARNING: no agent session started this shell: ${host.owner} hears nothing of this run`);
    if (Number(readFileSync('/proc/self/oom_score_adj', 'utf8')) > 0)
        console.log('WARNING: this shell has an OOM score above 0 and so will the run: start it from a terminal');
    if (/\/\.claude\/worktrees\/|^\/tmp\//.test(REPO_ROOT))
        console.log(
            'WARNING: this checkout is in a folder that is cleaned up: a run of days belongs in a clone elsewhere',
        );
    const checked = checkedStart(host.args);
    const hello = `The run of ${bot} is being started. Messages about it come here`;
    // the unit gets nothing of this shell, its session neither: the supervisor reads whom to wake there
    const putBack = keepWakeTarget(dir);
    claimWakeTarget(dir);
    if (host.owner && session) setWakeTarget(dir, session, host.owner);
    if (!(await send(host, { key: `${bot}-start-${host.startedAt}`, text: hello }, true))) {
        putBack();
        fail('not started: its messages do not arrive (the reason is above), so nobody would be told of a stop');
    }
    // nothing refuses the start from here on: until then the check of a run that is down keeps looking after it
    stopCheck();
    // it may have started the unit in the meantime
    if (watchAgain()) return;
    if (isActive(SCOPE) || supervisorPid()) {
        if (old && !existsSync(file('host.stop'))) startTimer(old);
        refuseRunning();
    }
    rmSync(file('host.stop'), { force: true });
    save('host.json', host);
    if (checked) appendFileSync(file(START_RECORDS), `${JSON.stringify(checked)}\n`);
    // messages that never got out are still owed
    save('alarm.json', { ...freshAlarm(Date.now()), outbox: loadAlarm()?.outbox ?? [] });
    rmSync(ALARM_IN_MEMORY, { force: true });
    const up = await startScope(host, given?.looked || more.includes('--looked') || (flags.looked ?? false));
    if (up) {
        // before the supervisor is waited for: however slow that is, the run is watched
        startTimer(host);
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
    const down = stopScope();
    removeRuntimeFiles();
    if (!down) fail(`${bot} is NOT stopped: ${SCOPE} is still up (systemctl --user status ${SCOPE})`);
    console.log(
        inGame === false
            ? `${bot} is stopped and out of the world`
            : `${bot} is stopped, but nothing says it is logged out: ${file('supervise.log')}`,
    );
}

/** The legs done, by the lines its route printed. */
const legsDone = (): number =>
    existsSync(file('supervise-route.log'))
        ? (readFileSync(file('supervise-route.log'), 'utf8').match(/^LEG \{.*"status":"done"/gm)?.length ?? 0)
        : 0;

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
            .at(-1)
            // without its time: a task tried again and again is no progress
            ?.replace(/^\d{4}-\d\d-\d\dT[\d-]*Z-/, '');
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
async function send(host: Host, m: Message, quiet = false): Promise<boolean> {
    const body = m.text.replaceAll(env.password, '***').replace(/\s+/g, ' ');
    if (host.owner && !host.thread && !host.notify) {
        const session = wakeTarget(dir);
        const why = session
            ? await wake(session, bot!, body, inbox, { name: host.owner, quiet })
            : 'no agent session is named';
        if (why) console.error(`not sent (${why}): ${body}`);
        return !why;
    }
    const input = JSON.stringify({ reply_to: host.thread ?? undefined, body, idempotency_key: m.key });
    const [cmd, args] = host.notify
        ? ['sh', ['-c', host.notify]]
        : ['plannotator', ['inbox', 'call', 'send_message', '-']];
    const r = spawnSync(cmd!, args as string[], { input, encoding: 'utf8', timeout: 20_000 });
    if (r.status !== 0)
        console.error(`not sent (${r.error?.message ?? (r.stderr.trim() || `exit ${r.status}`)}): ${body}`);
    return r.status === 0;
}

/** The starts of the whole unit by the check in an hour, each a login that no supervisor's count knows of, before they get rare. */
const REVIVALS_AN_HOUR = 5;
const REVIVAL_REST_MS = 10 * 60_000;

/**
 * A route whose supervisor was killed plays on alone, and the next supervisor waits for it as for any controller. Once its
 * client is dead too, nobody starts another: the route is told to end. Only one of our own unit, so ours to stop.
 */
async function endOrphan(): Promise<void> {
    if (!lastLine().endsWith('another controller drives the bot: waiting for it to leave')) return;
    const s = await gatewayStatus(env).catch(() => null);
    if (!s || s.inGame || s.controllers === 0) return;
    for (const pid of routePids()) {
        tryWrite(() => log(`the route (pid ${pid}) has no client and no supervisor: ending it`));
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
    const before = loadAlarm() ?? freshAlarm(Date.now());
    const isOver = () => overLine(lines()) !== undefined;
    /** Nothing of the run is left that would start its supervisor again. */
    const lost = () => !supervisorPid() && !(isActive(SCOPE) && keeperAlive());
    let revived: Look['revived'] = null;
    const revivals = (before.revivals ?? []).filter(t => Date.now() - t < 60 * 60_000);
    // twice: a unit that has only just come up has no loop for a moment
    if (!isOver() && lost() && (await sleep(5_000), lost()) && !isOver()) {
        tryWrite(() =>
            log(`no supervisor runs, the unit is ${isActive(SCOPE) ? 'up' : 'gone'}: starting all of it again`),
        );
        stopScope();
        // no memory now: the next look tries again
        const crowd = crowded() ?? noRoom(bot!, host.args, meminfo());
        // read again: ending the unit can take a minute and a half, and a person may have stopped the run in it
        if (existsSync(file('host.stop'))) return;
        if (crowd) revived = { up: false, why: crowd };
        else if (revivals.length >= REVIVALS_AN_HOUR && Date.now() - revivals.at(-1)! < REVIVAL_REST_MS)
            revived = {
                up: false,
                why: `it was started again ${revivals.length} times in the last hour, and is now every ten minutes`,
            };
        else {
            revivals.push(Date.now());
            const up = await startScope(host, false);
            revived = { up: up && (await until(() => supervisorPid() !== null, SUPERVISOR_START_MS)) };
        }
        const { up, why } = revived;
        if (!up) tryWrite(() => log(`not started again: ${why ?? 'it does not come up'}`));
    }
    await endOrphan();
    const over = isOver();
    const disk = statfsSync(dir);
    const now: Look = {
        now: Date.now(),
        log: lines(),
        legs: legsDone(),
        mayStand: isScript(host.args),
        playing: over ? null : await playing().catch(e => void console.error(errMessage(e))),
        revived,
        diskFreeGb: (disk.bavail * disk.bsize) / 2 ** 30,
    };
    const state = { ...look(before, now, bot!), revivals };
    // written before sending too: a message found is not lost with a check that is killed at it
    saveAlarm(state);
    // each by itself: one that is never taken does not hold up the others
    const owed = state.outbox;
    for (const m of owed) {
        if (!(await send(host, m))) continue;
        state.outbox = state.outbox.filter(o => o !== m);
        saveAlarm(state);
    }
    // the supervisor says that it is over before it logs the bot out: it is left to finish
    if (!over || state.outbox.length > 0 || supervisorPid()) return;
    // started anew by hand while the messages went out: that run is not over
    if (load<Host>('host.json')?.startedAt !== host.startedAt) return;
    stopScope();
    removeRuntimeFiles();
    systemctl('stop', `${CHECK}.timer`);
}

const isScript = (args: readonly string[]): boolean => args[0] === '--script';

async function status(): Promise<void> {
    const s = await gatewayStatus(env).catch(() => null);
    const bytes = systemctl('show', SCOPE, '-p', 'MemoryCurrent,MemoryPeak').stdout.trim().replaceAll('\n', ' ');
    const alarm = loadAlarm();
    const age = alarm ? `${Math.round((Date.now() - alarm.at) / 1000)}s ago (one a minute is right)` : 'never';
    console.log(`unit ${isActive(SCOPE) ? 'up' : 'down'} ${bytes}`);
    console.log(`check ${isActive(`${CHECK}.timer`) ? 'up' : 'down'}, last ${age}`);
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
else if (command === 'check') {
    await check();
    rmSync(FAILED_MARK, { force: true });
} else fail(usage, 2);
process.exit(0);
