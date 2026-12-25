// The end of a run as its caller sees it: run-task.ts as a process of its own, on a stand-in for the gateway that plays a small
// world, ended by a signal, by its task or by a dropped line. What counts is what others read: the RESULT line (last, and one),
// the exit code, the journal, and that the control connection is given up. No game server.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ServerWebSocket } from 'bun';
import type { BotAction, BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from '../lib/env';
import { routeFailuresPath } from '../lib/run-dirs';
import { routeOutput } from '../lib/supervise';
import { MAX_WAIT_TICKS } from '../tasks/wait';
import { attackedFrom, world, type World } from './world';

const TICK_MS = 10;
// handOver: a stop reached under attack ends the run there, not up to 100 ticks later.
const LONG = ['wait', '--params', JSON.stringify({ ticks: MAX_WAIT_TICKS, handOver: true })];
const PLAN = ['--plan', 'conductor/test/fixtures/wait-plan.ts'];
/** A leg that is met, one that waits longer than any test, and one that must not start. */
const ROUTE = ['--route', 'conductor/test/fixtures/routes/smoke-kill.ts', '--any-client'];

/** The same with a leg that keeps sending: it attacks a goblin. */
const FIGHT_ROUTE = ['--route', 'conductor/test/fixtures/routes/fight-kill.ts', '--any-client'];

/** One whose fight an error that nobody catches ends. */
const STRAY_ROUTE = ['--route', 'conductor/test/fixtures/routes/stray.ts', '--any-client', '--go-on'];

type Signal = 'SIGINT' | 'SIGTERM' | 'SIGHUP';
interface Case {
    args: string[];
    /** The world by the tick since the run connected and by what the bot has been sent. */
    play?: (w: World, tick: number, sends: readonly string[]) => World;
    /**
     * Signals in turn, each once what it waits for is so: so many ticks played, anything sent since the one before, or the
     * process heard to load, before it is connected.
     */
    signals?: { on: Signal; after: 'ticks' | 'send' | 'start' }[];
    /** The line is cut once at this tick. */
    dropAt?: number;
    /** From the first signal on, what is appended to the run's logs fails, as on a full disk. */
    diskFull?: boolean;
    /** The run's folder cannot be made: opening its log throws. */
    noLogs?: boolean;
    /** The error of fixtures/routes/stray.ts. */
    stray?: 'timer' | 'promise' | 'again and again';
    /** Somebody else drives the bot already. */
    driven?: boolean;
}
interface Ended {
    code: number;
    lines: string[];
    result: Record<string, any>;
    stderr: string;
    /** What the bot was sent, in order. */
    sends: string[];
    connects: { takeover: boolean }[];
    /** Control connections left open at the end. */
    open: number;
    journal: Record<string, any>[];
    /** The route has a failure on file, which counts against its leg at the next start. */
    failures: boolean;
}

/** The bot by its name, while its process runs. */
interface Live {
    c: Case;
    tick: number;
    sends: string[];
    connects: { takeover: boolean }[];
    sockets: Set<ServerWebSocket<{ bot: string }>>;
    /** The process has yet to take the last state: the world waits, or a load of the walk map would cost it a hundred ticks. */
    behind: boolean;
    signal(on: Signal): void;
}
const live = new Map<string, Live>();
const SIGNAL_AT = 12;

let base: World;
let gateway: ReturnType<typeof Bun.serve>;
let clock: ReturnType<typeof setInterval>;
let tmp: string;

function stateOf(l: Live): BotWorldState {
    const w = world(base.build());
    const s = (l.c.play?.(w, l.tick, l.sends) ?? w).build();
    return { ...s, tick: 1000 + l.tick };
}

beforeAll(() => {
    tmp = mkdtempSync(join(tmpdir(), 'run-task-'));
    base = world().levels({ Woodcutting: 2, Firemaking: 2, Hitpoints: 10 }, 1).loc('Tree', 3224, 3220);
    gateway = Bun.serve<{ bot: string }, never>({
        port: 0,
        hostname: '127.0.0.1',
        fetch(req, server) {
            const path = new URL(req.url).pathname;
            const bot = path.split('/').at(-1)!;
            if (path.startsWith('/status/'))
                return Response.json({ inGame: true, stateAge: 1, controllers: live.get(bot)?.c.driven ? ['x'] : [] });
            if (req.headers.get('upgrade') && server.upgrade(req, { data: { bot: '' } })) return undefined as never;
            return new Response('none', { status: 404 });
        },
        websocket: {
            message(ws, text) {
                const m = JSON.parse(String(text)) as { type: string; username: string; takeover?: boolean } & {
                    actionId?: string;
                    action: BotAction;
                };
                if (m.type === 'sdk_connect') {
                    ws.data.bot = m.username;
                    const l = live.get(m.username)!;
                    l.connects.push({ takeover: m.takeover === true });
                    l.sockets.add(ws);
                    ws.send(JSON.stringify({ type: 'sdk_connected' }));
                } else if (m.type === 'sdk_action') {
                    live.get(ws.data.bot)?.sends.push(m.action.type);
                    const result = { success: true, message: 'ok' };
                    ws.send(JSON.stringify({ type: 'sdk_action_result', actionId: m.actionId, result }));
                }
            },
            pong(ws) {
                const l = live.get(ws.data.bot);
                if (l) l.behind = false;
            },
            close(ws) {
                const l = live.get(ws.data.bot);
                if (!l) return;
                l.sockets.delete(ws);
                l.behind = false;
            },
        },
    });
    clock = setInterval(() => {
        for (const l of live.values()) {
            if (l.sockets.size === 0 || l.behind) continue;
            l.tick++;
            if (l.tick === l.c.dropAt) for (const ws of l.sockets) ws.close();
            const text = JSON.stringify({ type: 'sdk_state', state: stateOf(l) });
            for (const ws of l.sockets) {
                ws.send(text);
                ws.ping();
                l.behind = true;
            }
        }
    }, TICK_MS);
});
afterAll(() => {
    clearInterval(clock);
    void gateway.stop(true);
    rmSync(tmp, { recursive: true, force: true });
});

let made = 0;
async function play(c: Case): Promise<Ended> {
    const bot = `rt${process.pid % 100_000}x${made++}`;
    const dirs = [join(REPO_ROOT, 'bots', bot), join(REPO_ROOT, 'conductor/runs', bot)];
    mkdirSync(dirs[0]!, { recursive: true });
    if (c.noLogs) writeFileSync(dirs[1]!, '');
    const at = `127.0.0.1:${gateway.port}`;
    writeFileSync(
        join(dirs[0]!, 'bot.env'),
        `BOT_USERNAME=${bot}\nPASSWORD=none\nSERVER=${at}\nGATEWAY_URL=ws://${at}\n`,
    );
    const journal = join(tmp, `${bot}.jsonl`);
    const l: Live = {
        c,
        tick: 0,
        sends: [],
        connects: [],
        sockets: new Set(),
        behind: false,
        signal: on => proc.kill(on),
    };
    live.set(bot, l);
    const env: Record<string, string | undefined> = {
        ...process.env,
        RS_MANAGEMENT_ORIGIN: `http://${at}`,
        STRAY: c.stray,
    };
    for (const name of ['BOT_USERNAME', 'PASSWORD', 'SERVER', 'GATEWAY_URL', 'RS_TAKEOVER', 'FAST_CLOCK'])
        delete env[name];
    const proc = Bun.spawn(
        [process.execPath, 'conductor/run-task.ts', bot, ...c.args, '--objective', 'x', '--journal', journal],
        { cwd: REPO_ROOT, env, stdout: 'pipe', stderr: 'pipe' },
    );
    const stderr = new Response(proc.stderr).text();
    let out = '';
    const reading = (async () => {
        const decoder = new TextDecoder();
        for await (const chunk of proc.stdout) out += decoder.decode(chunk, { stream: true });
    })();
    try {
        for (const { on, after } of c.signals ?? []) {
            const sent = l.sends.length;
            const from = l.tick;
            while (proc.exitCode === null) {
                if (
                    after === 'start'
                        ? hears(proc.pid)
                        : after === 'send'
                          ? l.sends.length > sent
                          : started(out) && l.tick >= from + SIGNAL_AT
                )
                    break;
                await Bun.sleep(5);
            }
            if (c.diskFull)
                for (const f of readdirSync(dirs[1]!).filter(x => x.endsWith('.ndjson')))
                    chmodSync(join(dirs[1]!, f), 0o444);
            l.signal(on);
        }
        const code = await proc.exited;
        await reading;
        const lines = out.trimEnd().split('\n');
        const results = lines.filter(x => x.startsWith('RESULT '));
        expect(results, `${out}\n${await stderr}`).toHaveLength(1);
        expect(lines.at(-1), out).toBe(results[0]!);
        return {
            code,
            lines,
            result: JSON.parse(results[0]!.slice('RESULT '.length)),
            stderr: await stderr,
            sends: l.sends,
            connects: l.connects,
            open: l.sockets.size,
            failures: existsSync(routeFailuresPath(bot)),
            journal: existsSync(journal)
                ? readFileSync(journal, 'utf8')
                      .trim()
                      .split('\n')
                      .map(x => JSON.parse(x))
                : [],
        };
    } finally {
        proc.kill('SIGKILL');
        live.delete(bot);
        for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    }
}
/** The process has its first import (lib/live-run/signals.ts): it catches SIGTERM. */
const hears = (pid: number) => {
    try {
        const caught = /^SigCgt:\s*(\w+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1];
        return caught !== undefined && ((BigInt(`0x${caught}`) >> 14n) & 1n) === 1n;
    } catch {
        return false;
    }
};
/** The task has begun: a signal before that is another case. */
const started = (out: string) => /^\[task:\S+\] start /m.test(out);

const wait = (ticks: number) => ['wait', '--params', JSON.stringify({ ticks })];
/** Something hits the bot from the tenth tick on, until it has been told to walk away three times. */
const attacked = (w: World, tick: number, sends: readonly string[]) =>
    tick >= 10 && sends.length < 3 ? attackedFrom(w, 3) : w;
/** The goblin the bot attacks, which hits back from the tenth tick on, until the bot has walked away three times. */
const fought = (w: World, tick: number, sends: readonly string[]) =>
    tick >= 10 && sends.filter(x => x === 'walkTo').length < 3
        ? attackedFrom(w, 3)
        : w.npcBeside('Goblin', { options: ['Attack'], combatLevel: 2 });
/** The same, until the client no longer says where the player is. */
const playerGone = (w: World, tick: number, sends: readonly string[]) =>
    tick < 15 ? fought(w, tick, sends) : ({ build: () => ({ ...w.build(), player: null }) } as unknown as World);
const TERM = { on: 'SIGTERM', after: 'ticks' } as const;
/** Something hits the bot already when the run connects. */
const hitAtOnce = (w: World, _tick: number, sends: readonly string[]) => (sends.length < 3 ? attackedFrom(w, 3) : w);

const CASES = {
    'a plan, SIGHUP': { args: PLAN, signals: [{ on: 'SIGHUP', after: 'ticks' }] },
    'a route, SIGINT': { args: ROUTE, signals: [{ on: 'SIGINT', after: 'ticks' }] },
    'a task under attack': { args: LONG, play: attacked, signals: [TERM] },
    'a route in a fight': { args: FIGHT_ROUTE, play: fought, signals: [TERM] },
    "a task's epilogue": {
        args: [...LONG, '--until', 'ticks:12'],
        play: attacked,
        signals: [{ on: 'SIGTERM', after: 'send' }],
    },
    "a route's epilogue": {
        args: [...ROUTE, '--until', 'ticks:12'],
        play: attacked,
        signals: [{ on: 'SIGTERM', after: 'send' }],
    },
    'SIGTERM twice': { args: LONG, play: attacked, signals: [TERM, { on: 'SIGTERM', after: 'send' }] },
    'SIGTERM, then SIGINT': { args: ROUTE, play: attacked, signals: [TERM, { on: 'SIGINT', after: 'send' }] },
    'a full disk': { args: LONG, play: attacked, signals: [TERM], diskFull: true },
    'a full disk on a route': { args: ROUTE, play: attacked, signals: [TERM], diskFull: true },
    'SIGTERM, then SIGINT, while it loads': {
        args: LONG,
        play: hitAtOnce,
        signals: [
            { on: 'SIGTERM', after: 'start' },
            { on: 'SIGINT', after: 'start' },
        ],
    },
    'SIGTERM while it loads': { args: LONG, play: hitAtOnce, signals: [{ on: 'SIGTERM', after: 'start' }] },
    'a route, SIGTERM while it loads': { args: ROUTE, play: hitAtOnce, signals: [{ on: 'SIGTERM', after: 'start' }] },
    'SIGINT while it loads': { args: LONG, play: hitAtOnce, signals: [{ on: 'SIGINT', after: 'start' }] },
    'a throw under attack': { args: LONG, play: hitAtOnce, noLogs: true },
    'an error in a timer': { args: STRAY_ROUTE, play: fought, stray: 'timer' },
    'a promise nobody waits for': { args: STRAY_ROUTE, play: fought, stray: 'promise' },
    'one error after another': { args: STRAY_ROUTE, play: fought, stray: 'again and again' },
    'an error with no player in the state': {
        args: STRAY_ROUTE,
        play: playerGone,
        stray: 'again and again',
    },
    'driven by another': { args: wait(3), driven: true },
    'taken over, then a dropped line': { args: [...wait(60), '--takeover'], driven: true, dropAt: 20 },
    'unknown flag': { args: [...wait(3), '--bogus'] },
} satisfies Record<string, Case>;

/** How many are played at a time: each is a process with the walk map in it, some 550 MB, and a big job waits long for its place. */
const AT_ONCE = 2;
/** A test may wait for the cases before its own. */
setDefaultTimeout(120_000);
const runs = new Map<string, Promise<Ended | Error>>();
beforeAll(() => {
    const lanes: Promise<unknown>[] = Array.from({ length: AT_ONCE }, () => Promise.resolve());
    Object.entries(CASES).forEach(([name, c], i) => {
        const run = lanes[i % AT_ONCE]!.then(() => play(c)).catch(e => e as Error);
        runs.set(name, run);
        lanes[i % AT_ONCE] = run;
    });
});
async function ended(name: keyof typeof CASES): Promise<Ended> {
    const r = await runs.get(name)!;
    if (r instanceof Error) throw r;
    // whatever the end, nothing holds the bot after it
    expect(r.open).toBe(0);
    return r;
}
const legs = (r: Ended) => r.result.legs.map((l: { leg: string; status: string }) => [l.leg, l.status]);
const CUT = [
    ['chop', 'skipped'],
    ['wait', 'error'],
];

describe('a signal in the middle of a run', () => {
    test('a plan: the RESULT says so and it is journaled', async () => {
        const r = await ended('a plan, SIGHUP');
        expect(r.code).toBe(129);
        expect(r.result).toMatchObject({ status: 'error', reason: 'killed by SIGHUP' });
        expect(r.result.epilogue).toBeUndefined();
        expect(r.sends).toEqual([]);
        expect(r.journal.map(j => [j.verdict, j.command.includes('--plan')])).toEqual([
            ['error: killed by SIGHUP', true],
        ]);
    });

    test('a route: the leg is the last row and journaled, and the next never starts', async () => {
        const r = await ended('a route, SIGINT');
        expect(r.code).toBe(130);
        expect(r.result).toMatchObject({
            status: 'stopped',
            stop: { kind: 'killed', leg: 'wait', reason: 'killed by SIGINT' },
        });
        expect(legs(r)).toEqual(CUT);
        expect(r.lines.filter(x => x.startsWith('LEG ') || x.includes('[plan:after]'))).toEqual([]);
        expect(r.journal.map(j => [j.verdict, j.command.endsWith('(leg wait)')])).toEqual([
            ['error: killed by SIGINT', true],
        ]);
    });

    test('a bot under attack is seen to first, and the RESULT is still the kill', async () => {
        const r = await ended('a task under attack');
        expect(r.code).toBe(143);
        expect(r.result).toMatchObject({ status: 'error', reason: 'killed by SIGTERM', epilogue: { ended: 'safe' } });
        expect(r.sends.length).toBeGreaterThan(0);
    });

    test.each(['a full disk', 'a full disk on a route'] as const)(
        '%s: its log cannot be written, the bot is seen to',
        async name => {
            const r = await ended(name);
            expect(r.code).toBe(143);
            expect(r.result).toMatchObject({ epilogue: { ended: 'safe' } });
            expect(r.result.reason ?? r.result.stop.reason).toBe('killed by SIGTERM');
            expect(r.stderr).toContain('not written: EACCES');
        },
    );

    test('so is one on a route, for the route, and the fight it was in sends nothing more', async () => {
        const r = await ended('a route in a fight');
        expect(r.code).toBe(143);
        expect(r.result).toMatchObject({ status: 'stopped', stop: { kind: 'killed' }, epilogue: { ended: 'safe' } });
        expect(legs(r)).toEqual([
            ['chop', 'skipped'],
            ['fight', 'error'],
        ]);
        expect(r.journal).toHaveLength(1);
        const away = r.sends.indexOf('walkTo');
        expect(r.sends.slice(0, away)).toContain('interactNpc');
        expect(r.sends.slice(away)).not.toContain('interactNpc');
    });
});

describe('a signal while the bot is seen to after its run', () => {
    test("a task's RESULT stays its own; the epilogue is cut and the kill's runs in its place", async () => {
        const r = await ended("a task's epilogue");
        expect(r.code).toBe(143);
        expect(r.result).toMatchObject({ status: 'done', epilogue: { ended: 'safe' } });
        expect(r.result.reason).toStartWith('reached 12 ticks');
        expect(r.lines.filter(x => x.startsWith('epilogue: bot under attack'))).toHaveLength(2);
        expect(r.journal).toHaveLength(1);
    });

    test("a route's leg keeps its result, and the route is the one killed", async () => {
        const r = await ended("a route's epilogue");
        expect(r.code).toBe(143);
        expect(r.result).toMatchObject({ status: 'stopped', stop: { kind: 'killed', leg: 'wait' } });
        expect(legs(r)).toEqual([
            ['chop', 'skipped'],
            ['wait', 'done'],
        ]);
        expect(r.journal.map(j => j.verdict)).toEqual([expect.stringMatching(/^done: reached \d+ ticks/)]);
    });
});

test.each([
    ['SIGTERM twice', 143],
    ['SIGTERM, then SIGINT', 130],
] as const)('%s: exit %d at once, with the killed RESULT as it stands', async (name, code) => {
    const r = await ended(name);
    expect(r.code).toBe(code);
    expect(r.result.reason ?? r.result.stop.reason).toBe('killed by SIGTERM');
    expect(r.result.epilogue).toBeUndefined();
});

describe('an end before the run has begun, or outside it', () => {
    test.each(['SIGTERM while it loads', 'a route, SIGTERM while it loads'] as const)(
        '%s: the bot under attack is seen to once connected, and the job never starts',
        async name => {
            const r = await ended(name);
            expect(r.code).toBe(143);
            expect(r.result).toMatchObject({ epilogue: { ended: 'safe' } });
            expect(r.result.reason ?? r.result.stop.reason).toBe('killed by SIGTERM');
            expect(r.sends.length).toBeGreaterThan(0);
            expect(r.lines.filter(started)).toEqual([]);
        },
    );

    test('SIGINT is out at once, with the RESULT and no connection', async () => {
        const r = await ended('SIGINT while it loads');
        expect([r.code, r.result.reason, r.connects]).toEqual([130, 'killed by SIGINT', []]);
    });

    test('a second signal while it loads is out at once too', async () => {
        const r = await ended('SIGTERM, then SIGINT, while it loads');
        expect([r.code, r.result.reason, r.connects]).toEqual([130, 'killed by SIGINT', []]);
    });

    test('a run that throws: the bot is seen to, and the RESULT says what broke', async () => {
        const r = await ended('a throw under attack');
        expect(r.code).toBe(1);
        expect(r.result).toMatchObject({ status: 'error', epilogue: { ended: 'safe' } });
        expect(r.result.reason).toMatch(/bank\.json/);
        expect(r.sends.length).toBeGreaterThan(0);
    });
});

describe('an error that nobody catches, in a fight', () => {
    test.each(['an error in a timer', 'a promise nobody waits for', 'one error after another'] as const)(
        '%s: the bot is seen to, and the route is started again at the same leg',
        async name => {
            const r = await ended(name);
            const reason = `nobody caught: stray ${CASES[name].stray}`;
            expect(r.code).toBe(1);
            expect(r.result).toMatchObject({
                status: 'error',
                stop: { kind: 'failed', leg: 'fight', reason },
                epilogue: { ended: 'safe' },
            });
            expect(r.sends.filter(x => x === 'walkTo').length).toBeGreaterThan(0);
            expect(r.failures).toBe(false);
            const said: string[] = [];
            const out = routeOutput(l => said.push(l));
            for (const l of r.lines) out.line(l);
            expect(said).toEqual([expect.stringContaining(`crashed: ${reason} | Error: stray`)]);
            expect(said[0]).toContain('stray.ts:');
        },
    );

    test('with no player in the state there is nothing to see to: it ends all the same', async () => {
        const r = await ended('an error with no player in the state');
        expect(r.code).toBe(1);
        expect(r.result).toMatchObject({ status: 'error', stop: { kind: 'failed' } });
    });
});

describe('the control of a bot', () => {
    test('a bot somebody drives is left alone: exit 1, no connection', async () => {
        const r = await ended('driven by another');
        expect(r.code).toBe(1);
        expect(r.result.reason).toContain('already has 1 controller(s) attached');
        expect(r.connects).toEqual([]);
        expect(r.journal).toEqual([]);
    });

    test('--takeover asks for it once: a dropped line is sat out and taken up again without it', async () => {
        const r = await ended('taken over, then a dropped line');
        expect([r.code, r.result.reason]).toEqual([0, 'wait: waited 60 ticks']);
        expect(r.connects).toEqual([{ takeover: true }, { takeover: false }]);
    });
});

test('a flag that is none: exit 2, with a RESULT all the same', async () => {
    const r = await ended('unknown flag');
    expect([r.code, r.result.reason, r.connects]).toEqual([2, 'usage: unknown flag --bogus', []]);
});
