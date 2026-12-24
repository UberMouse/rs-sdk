// What run-task.ts shares between a task run and a plan's phase runs (the NDJSON log, the recording,
// the live driver, the result of a run that never produced one) and its argument parsing, kept out of
// the CLI's process handling so tests can reach them.
import { BUILD } from './build';
import { Ran } from './ran';
import type { OwedPrayer } from './owed-prayers';
import type { Way } from './way';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { BotSDK } from '../../sdk/index';
import type { WalkSpells } from '../actions/context';
import type { HeldRecipe } from '../actions/held-queue';
import { LiveDriver } from '../core/drivers/live';
import { Recorder, recordingFile } from '../core/drivers/recording';
import { noteBank } from './bank-record';
import { theftsOf } from './theft-memory';
import { chainedPlainHint } from './chain-hint';
import { TICK_STALL_MS } from './engine';
import { readDurableState, REPO_ROOT } from './env';
import { appendRunLine, type JournalLine } from './journal';
import { isPlan, type PlanDef } from './plan';
import {
    defineRoute,
    legTarget,
    type LegSpec,
    type RouteCheckResult,
    type RouteDef,
    type RouteResult,
    routeWarnings,
} from './route';
import { runScreenshot } from './screenshot';
import { DEFAULT_DIGEST_EVERY_MIN } from './live-watchdog';
import { tickRateFields, type TickRateSource } from './tick-rate';
import { parseStop, type StopCondition } from './stop';
import type { Sinks, TaskResult } from './task';
import { errMessage, fileStamp } from './util';

export const USAGE = `usage: bun conductor/run-task.ts <bot> <task> [--params '<json>'] [--until level:<skill>:<n>|xp:<skill>:<n>|minutes:<n>|ticks:<n>]... [--takeover]
       bun conductor/run-task.ts <bot> --plan <file> [--until ...]... [--takeover]
       bun conductor/run-task.ts <bot> --route <file|name> [--until ticks:<n>]... [--from <leg>] [--check] [--retry] [--go-on [--looked]] [--not-ironman] [--any-client] [--any-gateway] [--any-xp-rate] [--shadow --journal <abs path>] [--takeover]
       bun conductor/run-task.ts --list [<task>... | --all]
  --digest-every <game-minutes>: a plan prints a "DIGEST <bot>" check-in (last phase runs, pack, time split, XP rate)
  that often on its own output (default 10; 0 turns it off)
  --objective <title> --journal <abs path> (given together): when the run ends, append its journal line
  (kind run: task, command, result, a verdict from status and reason) to that file; nothing if it never ran.
  A route appends one per leg, as each leg ends; its --objective defaults to the route's name
  --route: legs run back to back from the first unmet one (each ends with a LEG line); --from starts at a leg;
  --check only reports, per leg, whether its requires, needs and kit hold now (observe mode, no game action);
  --retry runs a leg refused for failing the same way twice in a row (repeat-failure), its count reset;
  --go-on puts a leg that fails off and plays on with the later legs that need nothing it gives, trying it again once
  nothing else can be played; the route then ends naming what is still not done (stop kind put-off), or reload when a put-off leg's file has
  changed and a rerun would load it;
  --looked says that somebody has seen to the bot since its deaths: a --go-on route that they ended goes on;
  a route stops (ironman-lost) once the server says the account is no Iron Man any more, and (ironman-at-risk) before a
  purchase that could cost the status; it does not start (ironman-not-live) where the server only answers from its database;
  --not-ironman does none of these;
  a route does not start (client-settings) with a game client without LITE_PUBLISH=tick-end or LITE_PAIR_PRAYERS=1; --any-client
  starts it all the same, and a task or plan only warns;
  nor (gateway) on a server elsewhere through a gateway that is not on this machine; --any-gateway starts it all the same;
  a route stops (xp-rate) when its first XP drops show the server pays another rate than the plans count on; --any-xp-rate does not look;
  --shadow runs it as the shadow lookahead's (tools/shadow.ts): one leg, then a shadow-leg stop; each leg's shadow
  field applies; needs an explicit --journal, so a shadow never writes the main journal by default`;

export interface RunArgs {
    bot: string;
    /** The task to run; '' with `--plan`. */
    task: string;
    /** The plan file as given, or null for a task run. */
    plan: string | null;
    /** `--route`: the route file or name as given; absent for a task or plan run. */
    route?: string;
    /** `--from`: the leg a route starts at. */
    from?: string;
    /** `--check`: report the route's legs against the current state, act on nothing. */
    check?: true;
    /** `--go-on`: a leg that fails is put off and the route plays on (RouteDeps.goOn). */
    goOn?: true;
    /** `--looked`: somebody has seen to the bot since its deaths (lib/deaths.ts markLooked). */
    looked?: true;
    /** `--retry`: run a leg the route's repeat-failure ledger refuses. */
    retry?: true;
    /** `--not-ironman`: the route plays an account that need not be an Iron Man (a rehearsal's save that lost it). */
    notIronman?: true;
    /** `--any-client`: the route starts whatever its game client's settings (lib/client-settings.ts). */
    anyClient?: true;
    /** `--any-gateway`: the route starts wherever its gateway is (routeGatewayRefusal). */
    anyGateway?: true;
    /** `--any-xp-rate`: the route plays on whatever the server multiplies XP by (lib/xp-rate.ts). */
    anyXpRate?: true;
    /** `--shadow`: the route runs as the shadow lookahead's (RouteDeps.shadow); needs `--journal`. */
    shadow?: true;
    params: unknown;
    stops: StopCondition[];
    takeover: boolean;
    /** `--digest-every`: game minutes between a plan's digests; 0 for none. */
    digestEvery: number;
    /** `--objective` and `--journal`, both or neither: the run journals itself when it ends. */
    journal: { objective: string; file: string } | null;
}

/** The arguments after `--list` is ruled out; `error` is a usage error, with what was parsed before it. */
export function parseRunArgs(argv: string[]): { args: RunArgs; error?: string } {
    const positional: string[] = [];
    const args: RunArgs = {
        bot: '',
        task: '',
        plan: null,
        params: {},
        stops: [],
        takeover: false,
        digestEvery: DEFAULT_DIGEST_EVERY_MIN,
        journal: null,
    };
    let objective: string | undefined;
    let journalFile: string | undefined;
    let paramsGiven = false;
    let error: string | undefined;
    try {
        for (let i = 0; i < argv.length; i++) {
            const a = argv[i]!;
            if (a === '--params') {
                args.params = JSON.parse(argv[++i] ?? '');
                paramsGiven = true;
            } else if (a === '--until') args.stops.push(parseStop(argv[++i] ?? ''));
            else if (a === '--takeover') args.takeover = true;
            else if (a === '--digest-every') {
                const n = Number(argv[++i]);
                if (!(n >= 0)) throw new Error('--digest-every needs game minutes (0 for none)');
                args.digestEvery = n;
            } else if (a === '--objective') objective = argv[++i];
            else if (a === '--journal') journalFile = argv[++i];
            else if (a === '--route') {
                if (args.route !== undefined) throw new Error('--route given twice');
                const file = argv[++i];
                if (!file) throw new Error('--route needs a file or a route name');
                args.route = file;
            } else if (a === '--from') {
                const leg = argv[++i];
                if (!leg) throw new Error('--from needs a leg name');
                args.from = leg;
            } else if (a === '--check') args.check = true;
            else if (a === '--retry') args.retry = true;
            else if (a === '--go-on') args.goOn = true;
            else if (a === '--looked') args.looked = true;
            else if (a === '--not-ironman') args.notIronman = true;
            else if (a === '--any-client') args.anyClient = true;
            else if (a === '--any-gateway') args.anyGateway = true;
            else if (a === '--any-xp-rate') args.anyXpRate = true;
            else if (a === '--shadow') args.shadow = true;
            else if (a === '--plan') {
                if (args.plan !== null) throw new Error('--plan given twice');
                const file = argv[++i];
                if (!file) throw new Error('--plan needs a file');
                args.plan = file;
            } else if (a.startsWith('-')) throw new Error(`unknown flag ${a}`);
            else positional.push(a);
        }
    } catch (e) {
        error = errMessage(e);
    }
    if (error === undefined && (objective !== undefined || journalFile !== undefined)) {
        // a route's objective defaults to its name ('' here, filled in once the route has loaded)
        const routeDefault = args.route !== undefined && objective === undefined;
        if ((!objective && !routeDefault) || !journalFile)
            error = '--objective and --journal go together (--objective <title> --journal <abs path>)';
        else if (!isAbsolute(journalFile)) error = '--journal needs an absolute path';
        else args.journal = { objective: objective ?? '', file: journalFile };
    }
    args.bot = positional[0] ?? '';
    if (args.plan === null && args.route === undefined) args.task = positional[1] ?? '';
    if (error === undefined) {
        if (args.route !== undefined) {
            // a route's legs name what they run: anything else here would silently run something other than the route
            if (args.plan !== null) error = '--route and --plan are mutually exclusive';
            else if (positional.length > 1) error = '--route and a <task> are mutually exclusive';
            else if (positional.length === 0) error = 'expected <bot> --route <file>';
            else if (paramsGiven) error = "--params is for a task; a route's params are in its legs";
            // runRoute refuses a wall-clock stop; refused here, before the bot is touched
            else if (args.stops.some(c => c.kind === 'minutes'))
                error = '--route stops are game time: ticks:<n>, not minutes';
            // a check reads the ledger, it never resets it
            else if (args.retry && args.check) error = '--retry runs a leg; --check acts on nothing';
            // a shadow runs one leg and a check none: there is nothing to go on to
            else if (args.goOn && (args.check || args.shadow)) error = '--go-on does not go with --check or --shadow';
            else if (args.looked && !args.goOn) error = '--looked goes with --go-on';
            // a shadow's legs must not land in the conductor's journal unless asked for by name
            else if (args.shadow && !args.journal) error = '--shadow needs --journal <abs path>';
        } else if (
            args.from !== undefined ||
            args.check ||
            args.retry ||
            args.shadow ||
            args.goOn ||
            args.looked ||
            args.notIronman ||
            args.anyClient ||
            args.anyGateway ||
            args.anyXpRate
        )
            error =
                '--from, --check, --retry, --go-on, --looked, --not-ironman, --any-client, --any-gateway, --any-xp-rate and --shadow go with --route';
        else if (args.plan === null) {
            if (positional.length !== 2) error = 'expected <bot> <task>';
        } else if (positional.length > 1) error = '--plan and a <task> are mutually exclusive';
        else if (positional.length === 0) error = 'expected <bot> --plan <file>';
        // A plan's phases carry their own params; dropping these silently would run something else.
        else if (paramsGiven) error = "--params is for a task; a plan's params are in its file";
    }
    return error === undefined ? { args } : { args, error };
}

/** The plan a file default-exports; throws a message naming the file when it has none or won't load. */
export async function loadPlan(file: string, cwd = process.cwd()): Promise<{ def: PlanDef; path: string }> {
    const path = resolve(cwd, file);
    if (!existsSync(path)) throw new Error(`no plan file ${file}`);
    let mod: { default?: unknown };
    try {
        mod = await import(path);
    } catch (e) {
        throw new Error(`can't load plan ${file}: ${errMessage(e)}`, { cause: e });
    }
    if (!isPlan(mod.default))
        throw new Error(`${file} does not default-export a plan (export default definePlan(...))`);
    return { def: mod.default, path };
}

/** Where a route given by name lives. */
export const ROUTES_DIR = join(REPO_ROOT, 'conductor/routes');
/** Where a leg's promoted `plan` lives. */
export const PLANS_DIR = join(REPO_ROOT, 'conductor/plans');

/**
 * The route a file default-exports, checked by defineRoute: `file` is a path (relative to `cwd`) or the name of a route
 * under conductor/routes/. Throws a message naming the file when it has none or won't load.
 */
export async function loadRoute(file: string, cwd = process.cwd()): Promise<{ def: RouteDef; path: string }> {
    const given = resolve(cwd, file);
    const path = existsSync(given) ? given : join(ROUTES_DIR, file.endsWith('.ts') ? file : `${file}.ts`);
    if (!existsSync(path)) throw new Error(`no route file ${file} (a path, or a name under conductor/routes/)`);
    let mod: { default?: unknown };
    try {
        mod = await import(path);
    } catch (e) {
        throw new Error(`can't load route ${file}: ${errMessage(e)}`, { cause: e });
    }
    const def = mod.default as RouteDef | undefined;
    if (!def || typeof def !== 'object' || !Array.isArray(def.legs))
        throw new Error(`${file} does not default-export a route (export default defineRoute(...))`);
    try {
        return { def: defineRoute(def), path };
    } catch (e) {
        throw new Error(`${file}: ${errMessage(e)}`, { cause: e });
    }
}

/** A `plan` or `draft` leg's plan as loaded: the plan, its file and the file's text (for the plan lint). */
export interface LegPlan {
    def: PlanDef;
    path: string;
    source: string;
}

/**
 * Every plan the route's legs and preps name (a task leg needs none), keyed by the leg or prep: a promoted `plan` from
 * conductor/plans/<plan>.ts, a `draft` relative to `cwd`. One that won't load is left out with its message in `errors`
 * (the lint then calls it unknown-plan).
 */
export async function loadRoutePlans(
    route: RouteDef,
    cwd = process.cwd(),
): Promise<{ plans: Map<LegSpec, LegPlan>; errors: string[] }> {
    const plans = new Map<LegSpec, LegPlan>();
    const errors: string[] = [];
    for (const leg of route.legs) {
        if (leg.skip !== undefined) continue;
        for (const spec of [leg, ...(leg.prep ?? [])]) {
            const file = spec.plan !== undefined ? join(PLANS_DIR, `${spec.plan}.ts`) : spec.draft;
            if (file === undefined) continue;
            try {
                const { def, path } = await loadPlan(file, cwd);
                plans.set(spec, { def, path, source: readFileSync(path, 'utf8') });
            } catch (e) {
                errors.push(`${spec.name} (${legTarget(spec)}): ${errMessage(e)}`);
            }
        }
    }
    return { plans, errors };
}

/** The route lint findings that refuse the route before it touches the bot; the rest are warnings. */
const ROUTE_LINT_ERRORS = /^(unknown-plan|bad-params|requires-collision):/;

/**
 * routeWarnings over the loaded plans, split into what refuses the route and what is only said. `live` leaves out the
 * checks that read the plans' text: they only advise an author, and took a minute in which a restarted bot stood still
 * where the last run was killed.
 */
export function lintRoute(
    route: RouteDef,
    plans: Map<LegSpec, LegPlan>,
    { live = false }: { live?: boolean } = {},
): { errors: string[]; warnings: string[] } {
    const all = routeWarnings(route, spec => {
        const plan = plans.get(spec);
        return plan && live ? { def: plan.def } : plan;
    });
    return {
        errors: all.filter(w => ROUTE_LINT_ERRORS.test(w)),
        warnings: all.filter(w => !ROUTE_LINT_ERRORS.test(w)),
    };
}

/** What a result says about the run it is for, apart from its outcome. */
export interface ResultBase {
    task: string;
    bot: string;
    params: unknown;
    partOf?: string;
    /** The engine's tick length in ms (lib/tick-rate.ts), when known. */
    tickMs?: number;
    /** The tick length could not be measured; there is no `tickMs`. */
    tickMsUnknown?: true;
    /** The client publishes at the end of each tick (TickRate.tickEnd). */
    tickEnd?: boolean;
    /** The client pairs prayer clicks (TickRate.prayersPaired). */
    prayersPaired?: boolean;
}

/** The result of a run that never produced one (a usage error, a failed connection, a kill). */
export function errorResult(
    base: ResultBase,
    reason: string,
    durationMs: number,
    log: { runId: string; logFile: string } | null = null,
): TaskResult {
    return {
        task: base.task,
        bot: base.bot,
        runId: log?.runId ?? '',
        // Where the engine puts it, so a killed phase's result reads like a finished one's.
        ...(base.partOf !== undefined && { partOf: base.partOf }),
        ...tickRateFields(base),
        status: 'error',
        reason,
        params: base.params,
        durationMs,
        loops: 0,
        stepRuns: {},
        lastStep: null,
        xpGained: {},
        levelsGained: {},
        inventoryDelta: {},
        finalPos: null,
        hp: null,
        inCombat: null,
        screenshots: [],
        logFile: log?.logFile ?? '',
    };
}

/**
 * The Claude Code session a run belongs to, so a plan viewer can group a conductor's plans: the
 * session running the CLI (task-runners are subagents and share the conductor's), else the
 * `sessionId` of the worktree's durable state, else null (a plan run by hand outside a session).
 */
export function conductorSession(
    env: Record<string, string | undefined> = process.env,
    root: string = REPO_ROOT,
): string | null {
    return env.CLAUDE_CODE_SESSION_ID || readDurableState(root)?.sessionId || null;
}

/**
 * The `source` event a run's log opens with: who ran it, and for a plan, the plan file as given and
 * the copy that ran. A task run of its own logs one too; a plan's phase runs don't (the plan's has it).
 */
export function sourceEvent(
    plan: { file: string; copy: string } | null,
    env: Record<string, string | undefined> = process.env,
    root: string = REPO_ROOT,
): Record<string, unknown> {
    // The pid tells a viewer a run still going from one hard-killed without a result.
    return { type: 'source', ...plan, pid: process.pid, session: conductorSession(env, root) };
}

/** Where a bot's run logs, recordings and plan copies go. */
export const runsDir = (bot: string): string => join(REPO_ROOT, 'conductor/runs', bot);

/** Made (`touch`) by whoever has fixed code a `--go-on` route is to load: it ends `reload` before its next leg. */
export const reloadFile = (bot: string): string => join(runsDir(bot), 'route-reload');

export interface RunLog {
    runId: string;
    logFile: string;
    /**
     * Appends one event, stamped with the wall-clock time `t` that stats.ts orders results by. A log
     * takes one `result`, the first: a later one (the run's own after a kill wrote one) is dropped,
     * so stats never counts a run twice. The `start` and `result` events say which `build` ran (lib/build.ts).
     */
    append(event: Record<string, unknown>): void;
    /** It holds its result. */
    readonly ended: boolean;
}

export function openRunLog(dir: string, runId: string): RunLog {
    const logFile = join(dir, `${runId}.ndjson`);
    mkdirSync(dir, { recursive: true });
    let ended = false;
    return {
        runId,
        logFile,
        append: event => {
            if (event.type === 'result') {
                if (ended) return;
                ended = true;
            }
            const build = (event.type === 'start' || event.type === 'result') && { build: BUILD };
            appendFileSync(logFile, JSON.stringify({ t: Date.now(), ...event, ...build }) + '\n');
        },
        get ended() {
            return ended;
        },
    };
}

/** What a `RESULT` line can print: a task's or a plan's result, a route's result, or a route `--check` report. */
export type Printable = TaskResult | RouteResult | RouteCheckResult;

/**
 * The process's one `RESULT` line: whichever of the run's own and a kill's comes first. A later one
 * is dropped. Keeping it the last stdout line is the caller's part (run-task.ts).
 */
export class ResultLine {
    private shown: Printable | null = null;

    constructor(private readonly out: (line: string) => void = line => console.log(line)) {}

    /** The result printed, once one has been. */
    get printed(): Printable | null {
        return this.shown;
    }

    /** Prints `result` (a task's, a plan's or a route's) with the `build` it ran on, unless a result is already printed; true when it printed. */
    print(result: Printable): boolean {
        if (this.shown) return false;
        this.shown = result;
        this.out(`RESULT ${JSON.stringify({ ...result, build: BUILD })}`);
        return true;
    }
}

export interface EmitOptions {
    resultLine: ResultLine;
    /** The runs directory of the bot, where the hint looks for the previous run. */
    runsDir: string;
    /** A plan run never carries the chained-plain hint. */
    isPlan: boolean;
    /** `--objective`/`--journal`, with the `command` the journal line records. */
    journal: { objective: string; file: string; command: string } | null;
    /** Where the journal line goes; the CLI's is `appendJournalLine`. */
    appendJournal?: (file: string, line: JournalLine) => unknown;
    /** Where a failed hint or journal write is reported; the CLI's is stderr. */
    note?: (msg: string) => void;
}

/**
 * Prints the run's RESULT line (a plain run chained to another carries the hint) and, for a run that
 * opened a log, appends its journal line when asked to; true when it printed. Neither the hint nor
 * the journal can cost the RESULT line: a failure in either is noted and skipped.
 */
export function emitResult(result: TaskResult, o: EmitOptions): boolean {
    const note = o.note ?? (msg => console.error(msg));
    let hint: string | undefined;
    if (!o.isPlan && result.runId) {
        try {
            hint = chainedPlainHint(o.runsDir, result.runId);
        } catch (e) {
            note(`run-task: chained-run hint skipped: ${errMessage(e)}`);
        }
    }
    if (!o.resultLine.print(hint ? { ...result, hint } : result)) return false;
    if (o.journal) {
        try {
            appendRunLine(result, o.journal, o.appendJournal);
        } catch (e) {
            note(`run-task: journal not written: ${errMessage(e)}`);
        }
    }
    return true;
}

/**
 * `<fileStamp>-<task>`, at a millisecond no run of `task` in `dir` has used: two phase runs of one
 * task can open within a millisecond (the first refused at preflight), and would share a log. The
 * log appears on its first append, the recording when the run opens; either marks the stamp used.
 */
function freshRunId(dir: string, task: string): string {
    for (;;) {
        const runId = `${fileStamp()}-${task}`;
        const logFile = join(dir, `${runId}.ndjson`);
        if (!existsSync(logFile) && !existsSync(recordingFile(logFile))) return runId;
    }
}

/** One task run on the live client: its log, recording and driver. */
export interface LiveRun extends RunLog {
    driver: LiveDriver;
    sinks: Sinks;
    recorder: Recorder | null;
    /** What of the run acted: its executeTask is given it, so that `kill` reports it too (TaskResult.ran). */
    ran: Ran;
    /** Closes the driver, then the recording. */
    close(): void;
    /**
     * For a signal handler: closes the recording (synchronously, so it is whole before the process
     * exits) and returns an error result, written to the log unless the run's own result already is.
     * The log then takes no other result.
     */
    kill(reason: string, durationMs?: number): TaskResult;
}

export interface LiveRunOptions extends ResultBase {
    /** Where the log and recording go: `runsDir(bot)` in the CLI. */
    dir: string;
    /** The plan's bank record at the phase's start, recorded with the run's inputs (RunInputs.bank). */
    bank?: Record<string, number>;
    /** The phase's carried item actions, recorded with the run's inputs (RunInputs.carry). */
    carry?: readonly HeldRecipe[];
    stops: StopCondition[];
    /** The engine's tick length, possibly still measuring: the recording's header holds it when known by then. */
    tickRate?: TickRateSource;
    print(line: string): void;
    warn(msg: string): void;
    /** The leave the run's walks have to cast, recorded with its inputs (RunInputs.walkSpells). */
    walkSpells?: WalkSpells;
    /** The plan's `ways`, recorded with the run's inputs (RunInputs.ways). */
    ways?: readonly Way[];
    /** The prayers owed by the runs before it, and that its own are seen to after it, recorded with its inputs (RunInputs). */
    owedPrayers?: readonly OwedPrayer[];
    prayersGoOn?: boolean;
    /** The process's run start is still pending (ExecuteOptions.runStart), recorded with the run's inputs. */
    runStart?: boolean;
}

/**
 * Opens a run of `task` as run-task records every run: `<fileStamp>-<task>.ndjson` and its
 * `.ticks.ndjson.gz` beside it, with the inputs in the recording's header (partOf included) so
 * replay.ts re-runs it from the file alone.
 */
export function openLiveRun(sdk: BotSDK, o: LiveRunOptions): LiveRun {
    const startedAt = Date.now();
    const log = openRunLog(o.dir, freshRunId(o.dir, o.task));
    const { runId, logFile } = log;
    const ran = new Ran();
    const logSinks: Sinks = {
        event: event => log.append(event),
        print: o.print,
        screenshot: label => runScreenshot(sdk, o.bot, label),
    };
    /** The client's mode is known at once, the tick length seconds later. */
    const rateNow = () => {
        const state = sdk.getState();
        const tickEnd = state ? state.tickEnd === true : undefined;
        return tickRateFields({ ...o.tickRate?.known, ...o.tickRate?.get(), tickEnd });
    };
    const recorder = Recorder.toFile(
        recordingFile(logFile),
        {
            task: o.task,
            bot: o.bot,
            runId,
            logFile,
            build: BUILD,
            params: o.params,
            stops: o.stops,
            ...(o.partOf !== undefined && { partOf: o.partOf }),
            ...rateNow(),
            ...(o.bank && { bank: o.bank }),
            ...(o.carry && { carry: o.carry }),
            ...(o.walkSpells && { walkSpells: o.walkSpells }),
            ...(o.ways && { ways: o.ways }),
            ...(o.owedPrayers && { owedPrayers: o.owedPrayers }),
            ...(o.prayersGoOn && { prayersGoOn: true as const }),
            ...(o.runStart && { runStart: true as const }),
        },
        o.warn,
    );
    const sinks = recorder ? recorder.wrap(logSinks) : logSinks;
    const driver = new LiveDriver(
        sdk,
        sinks,
        TICK_STALL_MS,
        recorder ?? undefined,
        note => noteBank(sdk, note),
        owner => theftsOf(sdk)?.robbed(owner) ?? null,
    );
    return {
        runId,
        logFile,
        append: log.append,
        get ended() {
            return log.ended;
        },
        driver,
        sinks,
        recorder,
        ran,
        close() {
            try {
                driver.close();
            } finally {
                recorder?.close();
            }
        },
        kill(reason, durationMs = Date.now() - startedAt) {
            recorder?.close();
            const open = !log.ended;
            const result = {
                ...errorResult({ ...o, ...rateNow() }, reason, durationMs, open ? log : null),
                ran: ran.report(),
            };
            if (open) log.append({ type: 'result', ...result });
            return result;
        },
    };
}
