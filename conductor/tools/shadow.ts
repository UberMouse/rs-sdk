// The shadow lookahead's driver (conductor/docs/route-runner-design.md, section B): a plain process, no LLM, that runs
// a route on a shadow worker ahead of the main bot, on an isolated faster instance (conductor/local/shadow.sh starts
// both), so a failing leg is found and fixed before main gets there.
//
//   bun conductor/tools/shadow.ts <main> <shadow> --route <file|name> --journal <abs path>
//       [--run-journal <abs path>] [--objective <title>] [--instance <n>] [--lead-legs <n>] [--lead-ticks <n>]
//       [--max-load <n>] [--poll-ms <n>]
//
// Each boundary it reads main's route status (conductor/runs/<main>/route-status.json) and decides (lib/shadow.ts):
// `load.ts <shadow> bot:<main> --instance <n> --client` to sync (at the start, when the shadow is level with or behind
// main, after a divergence, after a fix lands), then `run-task.ts <shadow> --route <file> --shadow`, which runs one leg
// and stops; or it waits (lead cap, a stop waiting on main or a fix, loadavg over --max-load). A load happens only
// between runs, so never mid-leg. A failing stop is kept as the library save `shadow-<route>-<leg>-<stamp>` (save.ts
// --library) and written to --journal (the conductor's) as a `shadow-finding` line; a boundary whose fingerprint
// differs from main's as a `shadow-divergence` line. The shadow's own leg lines go to --run-journal (default
// conductor/runs/<shadow>/shadow-journal.jsonl), never the conductor's. It never restarts the instance: an untrusted
// finding (trusted: false) is the conductor's to retry on a slower tick.
// Wall clock here is the poll between boundaries, the load pause and the stamps; every game decision is in ticks.
import { readFileSync } from 'node:fs';
import { loadavg } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from '../lib/env';
import { appendJournalLine, type JournalLine } from '../lib/journal';
import type { RouteDef, RouteResult } from '../lib/route';
import { type RouteStatusFile, routeStatusPath } from '../lib/route-status';
import { loadRoute, runsDir } from '../lib/run-cli';
import {
    applyRun,
    compareBoundaries,
    decide,
    divergenceLine,
    findingLine,
    initialShadowState,
    loadPaused,
    mainPosition,
    recordMain,
    SHADOW_DEFAULTS,
    type ShadowRun,
    type ShadowState,
    shadowSaveName,
    synced,
} from '../lib/shadow';
import { errMessage } from '../lib/util';

/** Everything the loop does to the world, injectable. */
export interface ShadowEffects {
    readMain(): RouteStatusFile | null;
    readShadow(): RouteStatusFile | null;
    /** Loads main's live save onto the shadow and starts its client; throws when it cannot. */
    load(): Promise<void>;
    /** Snapshots the shadow's save into the library as `name`; throws when it cannot. */
    save(name: string, purpose: string): Promise<void>;
    /** Runs the route on the shadow (`--shadow`: one leg) and returns its RESULT, or why there is none. */
    runRoute(): Promise<Omit<ShadowRun, 'status'>>;
    journal(line: JournalLine): void;
    /** The checkout's commit: another one after a finding is a fix landing. */
    head(): string | null;
    /** The 1-minute loadavg. */
    loadavg(): number;
    sleep(ms: number): Promise<void>;
    now(): Date;
    log(msg: string): void;
    /** Whether the driver has been told to stop; checked at each boundary. */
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

/** The stamp a library save name carries: the wall-clock time of the stop, filename-safe. */
const stampOf = (d: Date) => d.toISOString().replace(/[:.]/g, '-');

/** Runs until main completes the route or the driver is told to stop; returns why it stopped. */
export async function shadowLoop(o: ShadowOptions, fx: ShadowEffects): Promise<string> {
    const legs = o.route.legs.map(l => l.name);
    let state: ShadowState = initialShadowState();
    let said = '';
    const say = (msg: string) => {
        if (msg !== said) fx.log(msg);
        said = msg;
    };
    /** Reads main, keeps its boundary fingerprint, and journals any boundary that now diverges. */
    const observe = () => {
        const status = fx.readMain();
        state = recordMain(state, status, legs);
        compare();
        return mainPosition(status, o.route.name, legs);
    };
    const compare = () => {
        const c = compareBoundaries(state, legs);
        state = c.state;
        for (const d of c.divergences)
            fx.journal(divergenceLine({ objective: o.objective, leg: legs[d.leg]!, diffs: d.diffs, now: fx.now() }));
    };

    for (;;) {
        if (fx.stopping()) return 'told to stop';
        const load = fx.loadavg();
        if (loadPaused(load, o.maxLoad)) {
            say(`paused: loadavg ${load.toFixed(1)} > ${o.maxLoad}`);
            await fx.sleep(o.pollMs);
            continue;
        }
        const main = observe();
        const action = decide(state, main, {
            legs,
            head: fx.head(),
            leadLegs: o.leadLegs,
            leadTicks: o.leadTicks,
        });
        if (action.kind === 'stop') return action.reason;
        if (action.kind === 'wait') {
            say(`waiting: ${action.reason}`);
            await fx.sleep(o.pollMs);
            continue;
        }
        say(`${action.kind}: ${action.reason}`);
        if (action.kind !== 'continue') {
            await fx.load();
            state = synced(state, main!);
        }
        // main goes on while the shadow's leg runs: keep up with its boundaries meanwhile
        const running = fx.runRoute();
        const settled = running.then(
            () => true,
            () => true,
        );
        while (!(await Promise.race([settled, fx.sleep(o.pollMs).then(() => false)]))) observe();
        const run: ShadowRun = { ...(await running), status: fx.readShadow() };
        const mainAt = observe()?.leg ?? 0;
        const applied = applyRun(state, run, { legs, mainAt, head: fx.head() });
        state = applied.state;
        compare();
        if (applied.finding) await keepFinding(run, legs[state.stopped!.leg] ?? `#${state.stopped!.leg}`);
    }

    async function keepFinding(run: ShadowRun, leg: string): Promise<void> {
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
        const line = findingLine(run, { objective: o.objective, leg, save, ...(saveError && { saveError }), now });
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

function readStatus(bot: string): RouteStatusFile | null {
    try {
        return JSON.parse(readFileSync(routeStatusPath(bot), 'utf8')) as RouteStatusFile;
    } catch {
        // none yet, or one mid-replace on a file system without atomic rename: the next look reads it
        return null;
    }
}

/** A non-negative number flag, `dflt` when absent. */
function num(v: string | undefined, dflt: number, flag: string): number {
    const n = v === undefined ? dflt : Number(v);
    if (!(n >= 0)) throw new Error(`bad ${flag} "${v}"`);
    return n;
}

/** Runs a tool from the checkout to its end; its stdout, or a throw naming its exit and last line. */
async function spawnTool(cmd: string[], what: string): Promise<string> {
    const p = Bun.spawn(cmd, { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'inherit' });
    const out = await new Response(p.stdout).text();
    const code = await p.exited;
    if (code !== 0) throw new Error(`${what} exited ${code}: ${out.trimEnd().split('\n').at(-1) ?? ''}`);
    return out;
}

const USAGE = `usage: bun conductor/tools/shadow.ts <main> <shadow> --route <file|name> --journal <abs path>
    [--run-journal <abs path>] [--objective <title>] [--instance <n>] [--lead-legs <n>] [--lead-ticks <n>]
    [--max-load <n>] [--poll-ms <n>]`;

if (import.meta.main) {
    let child: ReturnType<typeof Bun.spawn> | null = null;
    let stop = false;
    for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const)
        process.on(sig, () => {
            // the shadow's leg prints its route RESULT on a kill; the loop then ends at the boundary
            stop = true;
            child?.kill('SIGTERM');
        });
    try {
        const { values, positionals } = parseArgs({
            args: process.argv.slice(2),
            allowPositionals: true,
            options: {
                route: { type: 'string' },
                journal: { type: 'string' },
                'run-journal': { type: 'string' },
                objective: { type: 'string' },
                instance: { type: 'string', default: '5' },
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
        if (!journal || !isAbsolute(journal))
            throw new Error('--journal <abs path> is required (the findings go there)');
        const runJournal = values['run-journal'] ?? join(runsDir(shadow), 'shadow-journal.jsonl');
        if (!isAbsolute(runJournal)) throw new Error('--run-journal needs an absolute path');
        if (runJournal === journal) throw new Error("--run-journal must not be the conductor's journal");
        const { def, path: routeFile } = await loadRoute(values.route);
        const objective = values.objective ?? `shadow:${def.name}`;
        const instance = values.instance!;

        const why = await shadowLoop(
            {
                route: def,
                objective,
                leadLegs: num(values['lead-legs'], SHADOW_DEFAULTS.leadLegs, '--lead-legs'),
                leadTicks: num(values['lead-ticks'], SHADOW_DEFAULTS.leadTicks, '--lead-ticks'),
                maxLoad: num(values['max-load'], SHADOW_DEFAULTS.maxLoad, '--max-load'),
                pollMs: num(values['poll-ms'], 5000, '--poll-ms'),
            },
            {
                readMain: () => readStatus(main),
                readShadow: () => readStatus(shadow),
                load: async () => {
                    await spawnTool(
                        ['bun', 'conductor/tools/load.ts', shadow, `bot:${main}`, '--instance', instance, '--client'],
                        'load.ts',
                    );
                },
                save: async (name, purpose) => {
                    await spawnTool(
                        ['bun', 'conductor/tools/save.ts', 'snapshot', shadow, name, '--library', '--purpose', purpose],
                        'save.ts',
                    );
                },
                runRoute: async () => {
                    const p = Bun.spawn(
                        [
                            'bun',
                            'conductor/run-task.ts',
                            shadow,
                            '--route',
                            routeFile,
                            '--shadow',
                            '--objective',
                            objective,
                            '--journal',
                            runJournal,
                        ],
                        { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'inherit' },
                    );
                    child = p;
                    // the leg's own lines (LEG, DIGEST, RESULT) pass through, for shadow.sh's log
                    let out = '';
                    const decoder = new TextDecoder();
                    const reader = p.stdout.getReader();
                    for (let r = await reader.read(); !r.done; r = await reader.read()) {
                        const text = decoder.decode(r.value, { stream: true });
                        out += text;
                        process.stdout.write(text);
                    }
                    const code = await p.exited;
                    child = null;
                    const result = lastResult(out);
                    return result ? { result } : { result: null, error: `run-task exited ${code} with no RESULT` };
                },
                journal: line => void appendJournalLine(journal, line),
                head: () => {
                    const p = Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: REPO_ROOT });
                    return p.exitCode === 0 ? p.stdout.toString().trim() : null;
                },
                loadavg: () => loadavg()[0]!,
                sleep: ms => new Promise(r => setTimeout(r, ms)),
                now: () => new Date(),
                log: msg => console.error(`shadow: ${msg}`),
                stopping: () => stop,
            },
        );
        console.error(`shadow: stopped: ${why}`);
    } catch (e) {
        console.error(`shadow: ${errMessage(e)}\n${USAGE}`);
        process.exitCode = 1;
    }
}
