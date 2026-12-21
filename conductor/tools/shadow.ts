// The shadow lookahead's driver (conductor/docs/route-runner-design.md, section B): a plain process, no LLM, that runs
// a route on a shadow worker ahead of the main bot, on an isolated faster instance (conductor/local/shadow.sh starts
// both), so a failing leg is found and fixed before main gets there.
//
//   bun conductor/tools/shadow.ts <main> <shadow> --route <file|name> --journal <abs path>
//       [--run-journal <abs path>] [--objective <title>] [--instance 5 [--allow-instance]] [--lead-legs <n>]
//       [--lead-ticks <n>] [--max-load <n>] [--poll-ms <n>]
//
// Each boundary it reads main's route status (conductor/runs/<main>/route-status.json) and decides (lib/shadow.ts):
// `load.ts <shadow> bot:<main> --instance <n> --client` to sync (at the start, when the shadow is level with or behind
// main, after a divergence, after a code commit following a finding), then `run-task.ts <shadow> --route <file>
// --shadow`, which runs one leg and stops; or it waits (lead cap, a stop waiting on main or a fix, loadavg over
// --max-load). A load happens only between runs, so never mid-leg; a failed load is retried at a later boundary,
// backing off. A failing stop is kept as the library save `shadow-<route>-<leg>-<stamp>` (save.ts --library) and
// written to --journal (the conductor's) as a `shadow-finding` line, unless it repeats the previous finding; a
// boundary whose fingerprint differs from main's as a `shadow-divergence` line. The shadow's own leg lines go to
// --run-journal (default conductor/runs/<shadow>/shadow-journal.jsonl), never the conductor's. Main's status is
// ignored while its leg's process is gone, and a `complete` written before the driver started is a leftover
// (lib/shadow.ts currentMain). Instance 5 is the shadow's; another needs --allow-instance. Main may play on any
// stack but that one (load.ts reads main's save through main's bot.env SERVER; checkAccounts). It never restarts the
// instance: an untrusted finding (trusted: false) is the conductor's to retry on a slower tick. SIGTERM ends it at
// the next boundary, cutting short any wait and killing the tool it is waiting on (load.ts, save.ts; run-task.ts
// prints its RESULT first).
// Wall clock here is the poll between boundaries, the load pause, backoff and the stamps; every game decision is in
// ticks.
import { existsSync, readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from '../lib/env';
import { instanceOfServer } from '../lib/instance';
import { appendJournalLine, type JournalLine } from '../lib/journal';
import type { RouteDef, RouteResult } from '../lib/route';
import { type RouteStatusFile, routeStatusPath } from '../lib/route-status';
import { loadRoute, runsDir } from '../lib/run-cli';
import {
    applyRun,
    compareBoundaries,
    currentMain,
    decide,
    divergenceLine,
    dropReached,
    findingKey,
    findingLine,
    findingRow,
    fixLanded,
    initialShadowState,
    loadPaused,
    mainPosition,
    recordMain,
    SHADOW_DEFAULTS,
    SHADOW_INSTANCE,
    type ShadowRun,
    type ShadowState,
    shadowSaveName,
    type StartState,
    startedAt as startedAtLeg,
    synced,
} from '../lib/shadow';
import { legLootLines } from '../lib/stall-digest';
import { latestBeforeSave } from './lib/leg-saves';
import { errMessage } from '../lib/util';

/** Everything the loop does to the world, injectable. */
export interface ShadowEffects {
    readMain(): RouteStatusFile | null;
    readShadow(): RouteStatusFile | null;
    /** Whether a process is alive: main's route status is current only while its leg's process is. */
    alive(pid: number): boolean;
    /** Loads main's live save onto the shadow (or the save file at `path`) and starts its client; throws when it cannot. */
    load(path?: string): Promise<void>;
    /** The newest `before-<leg>` save of the shadow or of main (tools/lib/leg-saves.ts), as a path, or null. */
    beforeSave(who: 'shadow' | 'main', leg: string): string | null;
    /** Whether `leg`'s requires and needs hold on the shadow's own state now (`run-task --route --from <leg> --check`). */
    check(leg: string): Promise<boolean>;
    /** The loot and pickup lines of a leg's logs (lib/stall-digest.ts legLootLines), for a stall's digest. */
    lootLines(logFile: string | null): string[];
    /** Snapshots the shadow's save into the library as `name`; throws when it cannot. */
    save(name: string, purpose: string): Promise<void>;
    /**
     * Runs the route on the shadow (`--shadow`: one leg), starting at leg `from` when given (`--from`), and returns its
     * RESULT, or why there is none.
     */
    runRoute(from?: string): Promise<Omit<ShadowRun, 'status'>>;
    journal(line: JournalLine): void;
    /** The checkout's commit. */
    head(): string | null;
    /** The files changed from `commit` to HEAD; null when the diff cannot be taken. */
    changedSince(commit: string): string[] | null;
    /** The 1-minute loadavg. */
    loadavg(): number;
    /** Resolves after `ms`, or as soon as `signal` aborts. */
    sleep(ms: number, signal?: AbortSignal): Promise<void>;
    now(): Date;
    log(msg: string): void;
    /** Whether the driver has been told to stop; checked at each boundary and after a load. */
    stopping(): boolean;
}

export interface ShadowOptions {
    route: Pick<RouteDef, 'name' | 'legs'>;
    objective: string;
    leadLegs: number;
    leadTicks: number;
    maxLoad: number;
    /** Wall-clock ms between looks at main while waiting or while a shadow leg runs. */
    pollMs: number;
}

/** The polls a parked finding with no start waits before it looks for one again (resolveSkip). */
export const RESOLVE_RETRY_POLLS = 6;

/** The most polls a failed load waits before the next try: 2, 4, 8, 8, ... */
export const LOAD_BACKOFF_POLLS = 8;

/** The stamp a library save name carries: the wall-clock time of the stop, filename-safe. */
const stampOf = (d: Date) => d.toISOString().replace(/[:.]/g, '-');

const STOPPED = 'told to stop';

/** Runs until main completes the route or the driver is told to stop; returns why it stopped. */
export async function shadowLoop(o: ShadowOptions, fx: ShadowEffects): Promise<string> {
    const legs = o.route.legs.map(l => l.name);
    const startedAt = fx.now().getTime();
    let state: ShadowState = initialShadowState();
    let loadFailures = 0;
    /** The findingKey last filed per leg index: a retry failing the same way is not filed twice. */
    const filed = new Map<number, string>();
    /** The state a parked finding's next leg starts from, once resolved (null: none), by the finding it is for. */
    let resolved: { key: string; start: StartState | null; polls: number } | null = null;
    let said = '';
    const say = (msg: string) => {
        if (msg !== said) fx.log(msg);
        said = msg;
    };
    /** Why main's status file was dropped, for the wait log: '' unless its leg's process is gone. */
    let dropped = '';
    /** Reads main, keeps its boundary fingerprint, and journals any boundary that now diverges. */
    const observe = () => {
        const file = fx.readMain();
        const status = currentMain(file, { alive: pid => fx.alive(pid), startedAt });
        dropped =
            file && !status && !('routeEnded' in file) ? ` (its status names pid ${file.pid}, which is gone)` : '';
        state = recordMain(state, status, legs);
        compare();
        const at = mainPosition(status, o.route.name, legs);
        state = dropReached(state, at);
        return at;
    };
    /** Whether a code commit has landed since the finding was made. */
    const fixedSince = (head: string | null) => head !== null && fixLanded(fx.changedSince(head));
    /**
     * Where the leg after the parked finding can start from: the shadow's own `before-<leg>` save (an earlier pass
     * ended the failing leg there), else main's, else the shadow's own state when that leg's requires and needs hold
     * on it; null when none (the shadow parks). A start is resolved once per finding; a null (a --check that failed or
     * returned false, a main save not written yet) is asked again every RESOLVE_RETRY_POLLS polls.
     */
    const resolveSkip = async (s: NonNullable<ShadowState['stopped']>): Promise<StartState | null> => {
        const key = `${s.leg}|${s.head}|${s.mainAt}`;
        if (resolved?.key === key) {
            if (resolved.start !== null) return resolved.start;
            if (++resolved.polls < RESOLVE_RETRY_POLLS) return null;
        }
        const next = legs[s.leg + 1];
        let start: StartState | null = null;
        if (next !== undefined) {
            const own = fx.beforeSave('shadow', next);
            const theirs = own ? null : fx.beforeSave('main', next);
            if (own) start = { kind: 'save', path: own, source: 'shadow' };
            else if (theirs) start = { kind: 'save', path: theirs, source: 'main' };
            else if (await fx.check(next)) start = { kind: 'own' };
        }
        resolved = { key, start, polls: 0 };
        return start;
    };
    const compare = () => {
        const c = compareBoundaries(state, legs);
        state = c.state;
        for (const d of c.divergences)
            fx.journal(divergenceLine({ objective: o.objective, leg: legs[d.leg]!, diffs: d.diffs, now: fx.now() }));
    };

    for (;;) {
        if (fx.stopping()) return STOPPED;
        const load = fx.loadavg();
        if (loadPaused(load, o.maxLoad)) {
            say(`paused: loadavg ${load.toFixed(1)} > ${o.maxLoad}`);
            await fx.sleep(o.pollMs);
            continue;
        }
        const main = observe();
        const s = state.stopped;
        const stoppedFixed = s?.kind === 'finding' && fixedSince(s.head);
        const fixedOpen = state.open.flatMap(f => {
            if (!fixedSince(f.head)) return [];
            const path = fx.beforeSave('shadow', legs[f.leg]!);
            return path ? [{ leg: f.leg, start: { kind: 'save', path, source: 'shadow' } as const }] : [];
        });
        const skipStart =
            main && s?.kind === 'finding' && !stoppedFixed && main.leg < s.leg ? await resolveSkip(s) : null;
        const action = decide(state, main, {
            legs,
            fixLanded: stoppedFixed,
            leadLegs: o.leadLegs,
            leadTicks: o.leadTicks,
            skipStart,
            fixedOpen,
        });
        if (action.kind === 'stop') return action.reason;
        if (action.kind === 'wait') {
            say(`waiting: ${action.reason}${dropped}`);
            await fx.sleep(o.pollMs);
            continue;
        }
        say(`${action.kind}: ${action.reason}`);
        const startsAt = action.kind === 'skip-ahead' || action.kind === 'reverify' ? action : null;
        if (action.kind !== 'continue' && !(startsAt?.start.kind === 'own')) {
            try {
                await fx.load(startsAt?.start.kind === 'save' ? startsAt.start.path : undefined);
                loadFailures = 0;
            } catch (e) {
                if (fx.stopping()) return STOPPED;
                loadFailures++;
                const wait = o.pollMs * Math.min(2 ** loadFailures, LOAD_BACKOFF_POLLS);
                say(`load failed (${loadFailures} in a row): ${errMessage(e)}; next try in ${wait} ms`);
                await fx.sleep(wait);
                continue;
            }
            // a stop asked for during the load: the leg is not started
            if (fx.stopping()) return STOPPED;
            if (!startsAt) state = synced(state, main!);
        }
        if (startsAt) state = startedAtLeg(state, startsAt.leg, startsAt.start);
        // a state that is not main's save (derived) names its leg: the resume rule would pick the failed one again
        const from = state.derived ? legs[state.next] : undefined;
        // main goes on while the shadow's leg runs: keep up with its boundaries meanwhile
        const running = fx.runRoute(from);
        const settled = running.then(
            () => true,
            () => true,
        );
        for (;;) {
            const poll = new AbortController();
            const done = await Promise.race([settled, fx.sleep(o.pollMs, poll.signal).then(() => false)]);
            poll.abort();
            // once told to stop a sleep ends at once: the leg's end is awaited below instead of polled
            if (done || fx.stopping()) break;
            observe();
        }
        const run: ShadowRun = { ...(await running), status: fx.readShadow() };
        // a stop killed the leg before its RESULT: no evidence of a failure, so nothing is saved or filed
        if (!run.result && fx.stopping()) return STOPPED;
        const mainAt = observe()?.leg ?? 0;
        const applied = applyRun(state, run, { legs, mainAt, head: fx.head() });
        state = applied.state;
        compare();
        if (applied.finding) await keepFinding(run, legs[state.stopped!.leg] ?? `#${state.stopped!.leg}`);
        // a leg that passes again is a finding no more: a later failure of it is filed afresh
        for (const leg of filed.keys()) if (!state.open.some(f => f.leg === leg)) filed.delete(leg);
    }

    async function keepFinding(run: ShadowRun, leg: string): Promise<void> {
        const key = findingKey(run, leg);
        const at = legs.indexOf(leg);
        if (filed.get(at) === key) {
            say(`the same finding again on leg ${leg}: not filed twice`);
            return;
        }
        filed.set(at, key);
        const now = fx.now();
        const name = shadowSaveName(o.route.name, leg, stampOf(now));
        const kind = run.result?.stop.kind ?? 'infra';
        let save: string | null = name;
        let saveError: string | undefined;
        try {
            await fx.save(name, `shadow finding: route ${o.route.name} leg ${leg} stopped ${kind}`);
        } catch (e) {
            save = null;
            saveError = errMessage(e);
        }
        const loot = run.result?.digest ? fx.lootLines(findingRow(run, leg)?.logFile ?? null) : [];
        const line = findingLine(run, {
            objective: o.objective,
            leg,
            save,
            ...(saveError && { saveError }),
            now,
            startedFrom: state.startedFrom,
            loot,
        });
        fx.journal(line);
        say(`finding: ${line.verdict}`);
    }
}

/** The RESULT a run printed last, or null. */
export function lastResult(stdout: string): RouteResult | null {
    const line = stdout
        .trimEnd()
        .split('\n')
        .findLast(l => l.startsWith('RESULT '));
    if (!line) return null;
    try {
        return JSON.parse(line.slice('RESULT '.length)) as RouteResult;
    } catch {
        return null;
    }
}

/**
 * A bot's route status in this checkout's conductor/runs/<bot>/, whatever instance it plays on (run-task writes it
 * there on every stack), or null.
 */
export function readStatus(bot: string): RouteStatusFile | null {
    try {
        return JSON.parse(readFileSync(routeStatusPath(bot), 'utf8')) as RouteStatusFile;
    } catch {
        // none yet, or one mid-replace on a file system without atomic rename: the next look reads it
        return null;
    }
}

/**
 * The key=value pairs of bots/<bot>/bot.env in `root`, or null when it has none. Unlike sdk/runner's loadEnvFile it
 * leaves process.env alone: the tools the driver spawns inherit it.
 */
export function readBotEnvValues(bot: string, root: string = REPO_ROOT): Record<string, string> | null {
    const path = join(root, 'bots', bot, 'bot.env');
    if (!existsSync(path)) return null;
    const values: Record<string, string> = {};
    for (const line of readFileSync(path, 'utf8').split('\n')) {
        const t = line.trim();
        const eq = t.indexOf('=');
        if (t && !t.startsWith('#') && eq > 0) values[t.slice(0, eq).trim()] = t.slice(eq + 1).trim();
    }
    return values;
}

/**
 * Throws unless the accounts can shadow: main has a bot.env here (load.ts reads main's save through its SERVER, on
 * whatever instance that is), main does not play on the shadow's instance (a load there would land the shadow in
 * main's own world), and the shadow, if it has a bot.env yet, is a worker (load.ts --create makes one that is).
 */
export function checkAccounts(
    o: { main: string; shadow: string; instance: number },
    readEnv: (bot: string) => Record<string, string> | null = readBotEnvValues,
): void {
    const main = readEnv(o.main);
    if (!main) throw new Error(`no bots/${o.main}/bot.env in this checkout: load.ts reads main's save through it`);
    if (instanceOfServer(main.SERVER) === o.instance)
        throw new Error(
            `${o.main} plays on instance ${o.instance} (SERVER=${main.SERVER ?? ''}), the shadow's: run the shadow on another instance`,
        );
    const shadow = readEnv(o.shadow);
    if (shadow && shadow.WORKER !== 'true')
        throw new Error(
            `${o.shadow} is not a worker account (no WORKER=true in its bot.env); load.ts never loads into it`,
        );
}

/** The tools the driver runs: main's live save onto the shadow, a library snapshot, and one route leg. */
export function shadowCommands(o: {
    main: string;
    shadow: string;
    instance: number;
    /** The route file, absolute (loadRoute's path), so run-task finds a draft route wherever it is. */
    routeFile: string;
    objective: string;
    runJournal: string;
}) {
    return {
        load: [
            'bun',
            'conductor/tools/load.ts',
            o.shadow,
            `bot:${o.main}`,
            '--instance',
            String(o.instance),
            '--client',
        ],
        /** Loads a save file (a `before-<leg>` save) instead of main's live one. */
        loadFrom: (path: string) => [
            'bun',
            'conductor/tools/load.ts',
            o.shadow,
            path,
            '--instance',
            String(o.instance),
            '--client',
        ],
        /** The route's `--check` from a leg, on the shadow's own state (observe mode, no action). */
        check: (leg: string) => [
            'bun',
            'conductor/run-task.ts',
            o.shadow,
            '--route',
            o.routeFile,
            '--from',
            leg,
            '--check',
        ],
        /** The route run for one leg, starting at `leg` instead of the first unmet one. */
        routeFrom: (leg: string) => [
            'bun',
            'conductor/run-task.ts',
            o.shadow,
            '--route',
            o.routeFile,
            '--from',
            leg,
            '--shadow',
            '--objective',
            o.objective,
            '--journal',
            o.runJournal,
        ],
        save: (name: string, purpose: string) => [
            'bun',
            'conductor/tools/save.ts',
            'snapshot',
            o.shadow,
            name,
            '--library',
            '--purpose',
            purpose,
        ],
        route: [
            'bun',
            'conductor/run-task.ts',
            o.shadow,
            '--route',
            o.routeFile,
            '--shadow',
            '--objective',
            o.objective,
            '--journal',
            o.runJournal,
        ],
    };
}

/** What a stop kills: a spawned tool. */
export interface Killable {
    kill(signal?: number | NodeJS.Signals): void;
}

/**
 * The driver's stop: once `stop()` is called, `stopping()` holds, every tracked tool is sent SIGTERM (one tracked after
 * the stop too, as its spawn raced the signal), and every `sleep` ends at once, so a stop during a poll or a load
 * backoff is not waited out.
 */
export function stopControl() {
    const stopped = new AbortController();
    const children = new Set<Killable>();
    return {
        stop(): void {
            stopped.abort();
            for (const c of children) c.kill('SIGTERM');
        },
        stopping: (): boolean => stopped.signal.aborted,
        /** Tracks a tool until the returned untrack is called. */
        track(c: Killable): () => void {
            children.add(c);
            if (stopped.signal.aborted) c.kill('SIGTERM');
            return () => children.delete(c);
        },
        /** Resolves after `ms`, when `signal` aborts, or on a stop. */
        sleep(ms: number, signal?: AbortSignal): Promise<void> {
            const signals = signal ? [stopped.signal, signal] : [stopped.signal];
            return new Promise(resolve => {
                if (signals.some(s => s.aborted)) return resolve();
                const done = () => {
                    clearTimeout(timer);
                    for (const s of signals) s.removeEventListener('abort', done);
                    resolve();
                };
                const timer = setTimeout(done, ms);
                for (const s of signals) s.addEventListener('abort', done);
            });
        },
    };
}

/** A non-negative number flag, `dflt` when absent. */
function num(v: string | undefined, dflt: number, flag: string): number {
    const n = v === undefined ? dflt : Number(v);
    if (!(n >= 0)) throw new Error(`bad ${flag} "${v}"`);
    return n;
}

const USAGE = `usage: bun conductor/tools/shadow.ts <main> <shadow> --route <file|name> --journal <abs path>
    [--run-journal <abs path>] [--objective <title>] [--instance 5 [--allow-instance]] [--lead-legs <n>]
    [--lead-ticks <n>] [--max-load <n>] [--poll-ms <n>]`;

/** The command line, checked; a throw is a usage error. */
export function parseShadowArgs(argv: string[]) {
    const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
            route: { type: 'string' },
            journal: { type: 'string' },
            'run-journal': { type: 'string' },
            objective: { type: 'string' },
            instance: { type: 'string', default: String(SHADOW_INSTANCE) },
            'allow-instance': { type: 'boolean' },
            'lead-legs': { type: 'string' },
            'lead-ticks': { type: 'string' },
            'max-load': { type: 'string' },
            'poll-ms': { type: 'string', default: '5000' },
        },
    });
    const [main, shadow] = positionals;
    if (!main || !shadow || positionals.length > 2) throw new Error('expected <main> <shadow>');
    if (main === shadow) throw new Error('the shadow must be another account than main');
    if (!values.route) throw new Error('--route is required');
    const journal = values.journal;
    if (!journal || !isAbsolute(journal)) throw new Error('--journal <abs path> is required (the findings go there)');
    const runJournal = values['run-journal'] ?? join(runsDir(shadow), 'shadow-journal.jsonl');
    if (!isAbsolute(runJournal)) throw new Error('--run-journal needs an absolute path');
    if (runJournal === journal) throw new Error("--run-journal must not be the conductor's journal");
    const instance = Number(values.instance);
    if (!Number.isInteger(instance) || instance < 1 || instance > 5)
        throw new Error(`--instance must be an isolated instance 1..5, got "${values.instance}"`);
    // instances 1..4 are the task-authors' workers' (conductor/docs/parallel-bots.md): only on purpose
    if (instance !== SHADOW_INSTANCE && !values['allow-instance'])
        throw new Error(
            `--instance ${instance} is not the shadow's (${SHADOW_INSTANCE}); pass --allow-instance to use it`,
        );
    return {
        main,
        shadow,
        route: values.route,
        journal,
        runJournal,
        objective: values.objective,
        instance,
        leadLegs: num(values['lead-legs'], SHADOW_DEFAULTS.leadLegs, '--lead-legs'),
        leadTicks: num(values['lead-ticks'], SHADOW_DEFAULTS.leadTicks, '--lead-ticks'),
        maxLoad: num(values['max-load'], SHADOW_DEFAULTS.maxLoad, '--max-load'),
        pollMs: num(values['poll-ms'], 5000, '--poll-ms'),
    };
}

if (import.meta.main) {
    /** A stop kills the tools running now (load.ts, save.ts, run-task.ts) and ends any sleep. */
    const control = stopControl();
    // run-task prints its route RESULT on a kill; the loop then ends at the boundary
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) process.on(sig, () => control.stop());
    /** Spawns a tool from the checkout, tracked for a stop; its stdout (passed through when `echo`) and exit code. */
    const spawnTool = async (cmd: string[], echo = false): Promise<{ out: string; code: number }> => {
        const p = Bun.spawn(cmd, { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'inherit' });
        const untrack = control.track(p);
        try {
            let out = '';
            const decoder = new TextDecoder();
            const reader = p.stdout.getReader();
            for (let r = await reader.read(); !r.done; r = await reader.read()) {
                const text = decoder.decode(r.value, { stream: true });
                out += text;
                if (echo) process.stdout.write(text);
            }
            return { out, code: await p.exited };
        } finally {
            untrack();
        }
    };
    const runTool = async (cmd: string[], what: string): Promise<void> => {
        const { out, code } = await spawnTool(cmd);
        if (code !== 0) throw new Error(`${what} exited ${code}: ${out.trimEnd().split('\n').at(-1) ?? ''}`);
    };

    let args: ReturnType<typeof parseShadowArgs>;
    let def: RouteDef;
    let routeFile: string;
    try {
        args = parseShadowArgs(process.argv.slice(2));
        checkAccounts(args);
        ({ def, path: routeFile } = await loadRoute(args.route));
    } catch (e) {
        console.error(`shadow: ${errMessage(e)}\n${USAGE}`);
        process.exit(2);
    }
    const { main, shadow, journal, runJournal, instance } = args;
    const objective = args.objective ?? `shadow:${def.name}`;
    const cmd = shadowCommands({ main, shadow, instance, routeFile, objective, runJournal });
    try {
        const why = await shadowLoop(
            {
                route: def,
                objective,
                leadLegs: args.leadLegs,
                leadTicks: args.leadTicks,
                maxLoad: args.maxLoad,
                pollMs: args.pollMs,
            },
            {
                readMain: () => readStatus(main),
                readShadow: () => readStatus(shadow),
                alive: pid => {
                    try {
                        process.kill(pid, 0);
                        return true;
                    } catch (e) {
                        // EPERM: alive, another user's
                        return (e as NodeJS.ErrnoException).code === 'EPERM';
                    }
                },
                load: path => runTool(path ? cmd.loadFrom(path) : cmd.load, 'load.ts'),
                beforeSave: (who, leg) => latestBeforeSave(who === 'shadow' ? shadow : main, leg),
                check: async leg => {
                    const { out } = await spawnTool(cmd.check(leg));
                    return (lastResult(out) as { status?: string } | null)?.status === 'done';
                },
                lootLines: logFile => legLootLines(logFile),
                save: (name, purpose) => runTool(cmd.save(name, purpose), 'save.ts'),
                runRoute: async from => {
                    // the leg's own lines (LEG, DIGEST, RESULT) pass through, for shadow.sh's log
                    const { out, code } = await spawnTool(from ? cmd.routeFrom(from) : cmd.route, true);
                    const result = lastResult(out);
                    return result ? { result } : { result: null, error: `run-task exited ${code} with no RESULT` };
                },
                journal: line => {
                    try {
                        appendJournalLine(journal, line);
                    } catch (e) {
                        // a line lost is logged; the driver goes on (the save, when one was taken, is in the library)
                        console.error(`shadow: journal line not written (${errMessage(e)}): ${JSON.stringify(line)}`);
                    }
                },
                head: () => {
                    const p = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: REPO_ROOT });
                    return p.exitCode === 0 ? p.stdout.toString().trim() : null;
                },
                changedSince: commit => {
                    const p = Bun.spawnSync(['git', 'diff', '--name-only', commit, 'HEAD'], { cwd: REPO_ROOT });
                    return p.exitCode === 0 ? p.stdout.toString().split('\n').filter(Boolean) : null;
                },
                loadavg: () => loadavg()[0]!,
                sleep: control.sleep,
                now: () => new Date(),
                log: msg => console.error(`shadow: ${msg}`),
                stopping: control.stopping,
            },
        );
        console.error(`shadow: stopped: ${why}`);
    } catch (e) {
        console.error(`shadow: ${errMessage(e)}`);
        process.exitCode = 1;
    }
}
