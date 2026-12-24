// What a leg takes with the current code: replays each leg an account played from its `before-<leg>` save.
//
//   bun conductor/tools/leg-replay.ts <account> --worker <worker> --instance <n> [--legs a,b] [--changed]
//       [--runs-dir <abs path>] [--dry-run] [--json]
//
// The account's run dir (`<runs-dir>/<account>`, default conductor/runs) is only read: its leg saves (the newest per
// leg; `--legs <leg>@<stamp>` picks an older one) and its plan logs, for what each leg took then. Each leg is loaded
// onto the worker (load.ts --instance <n> --client) and run as a route of that one leg (run-task.ts --route, its preps
// and maxTicks included). `--changed` keeps the legs with a commit on main, since they were played, to a plan, task or
// library file they reach by import. A save whose leg no route under conductor/routes/ has is listed and skipped.
// A difference across client publish modes (LITE_PUBLISH, LITE_PAIR_PRAYERS: on, unless the worker's bot.env says otherwise) is marked and
// left out of the same-mode sum. `--legs` also sets the order. A failed leg does not stop the pass; SIGINT or SIGTERM ends it after stopping the leg in progress.
// `--dry-run` needs no server and no worker.
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { decodeRecordingVitals } from './lib/leg-vitals';
import { stopLiteClient } from './lib/client';
import {
    changesSince,
    formatTable,
    legEntries,
    legIndex,
    legSaves,
    type LegPlanned,
    listed,
    LOG_FORMAT,
    type Now,
    nowOf,
    oneLegRoute,
    parseLog,
    planRuns,
    reachedFiles,
    replayPass,
    type RouteLeg,
    routeFileOrder,
    selectLegs,
    thenOf,
    totals,
} from './lib/leg-replay';
import { REPO_ROOT } from '../lib/env';
import type { RouteResult } from '../lib/route-result';
import { loadRoute, ROUTES_DIR, runsDir } from '../lib/run-cli';
import { errMessage, fail, parseCli } from '../lib/util';
import { outputOf } from './lib/output';

const usage =
    'usage: bun conductor/tools/leg-replay.ts <account> --worker <worker> --instance <n> [--legs a,b] [--changed] ' +
    '[--runs-dir <abs path>] [--dry-run] [--json]';
const { values: flags, positionals } = parseCli(
    {
        worker: { type: 'string' },
        instance: { type: 'string' },
        legs: { type: 'string' },
        changed: { type: 'boolean' },
        'runs-dir': { type: 'string' },
        'dry-run': { type: 'boolean' },
        json: { type: 'boolean' },
    },
    usage,
);
const [account] = positionals;
const { worker, instance } = flags;
const dryRun = flags['dry-run'] === true;
if (!account || positionals.length > 1) fail(usage, 2);
if (!dryRun && (!worker || !instance)) fail(`--worker and --instance are needed to replay\n${usage}`, 2);
if (worker === account) fail('the worker must not be the account replayed', 2);

const git = (...args: string[]): string => {
    const proc = Bun.spawnSync(['git', ...args], { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'pipe' });
    if (proc.exitCode !== 0) fail(`git ${args[0]}: ${proc.stderr.toString().trim()}`);
    return proc.stdout.toString();
};

const runDir = join(flags['runs-dir'] ?? join(REPO_ROOT, 'conductor/runs'), account);
const wanted = (flags.legs?.split(',') ?? []).filter(Boolean).map(l => l.split('@') as [string, string?]);
const saves = legSaves(runDir, new Map(wanted.flatMap(([leg, stamp]) => (stamp ? [[leg, stamp] as const] : []))));
if (!saves.length) fail(`no before-<leg> saves in ${join(runDir, 'saves')}`);
const unknown = wanted.map(([leg]) => leg).filter(leg => !saves.some(s => s.label === leg));
if (unknown.length) fail(`no save for ${unknown.join(', ')}; saved legs: ${saves.map(s => s.label).join(', ')}`);

const routes = [];
for (const file of routeFileOrder(readdirSync(ROUTES_DIR))) {
    const { def, path } = await loadRoute(file);
    routes.push({ file: path, legs: def.legs });
}
const index = legIndex(routes);
const runs = planRuns(runDir);
// `--legs` names the order too
const picked = wanted.length ? wanted.map(([leg]) => saves.find(s => s.label === leg)!) : saves;

const since = new Date(Math.min(...picked.map(s => s.mtimeMs))).toISOString();
const commits = parseLog(git('log', 'main', `--since=${since}`, LOG_FORMAT, '--name-only'));
const imports = new Map<string, string[]>();
const planned: LegPlanned[] = picked.map(save => {
    const found = index.get(save.label);
    const entries = found ? legEntries(found, REPO_ROOT) : [];
    const reached = reachedFiles(entries, REPO_ROOT, imports);
    return {
        save,
        was: thenOf(save, runs),
        ...(found && { found }),
        changes: changesSince(
            commits,
            reached,
            entries.map(f => relative(REPO_ROOT, f)),
            save.mtimeMs,
        ),
    };
});
const selected = selectLegs(planned, flags.changed === true);
const notes = [...selected.notes];
const behind = Number(git('rev-list', '--count', 'HEAD..main').trim());
if (behind > 0) notes.push(`this checkout is ${behind} commits behind main: the replay runs its own code`);

let stopped = false;
let child: ReturnType<typeof Bun.spawn> | null = null;
for (const sig of ['SIGINT', 'SIGTERM'] as const)
    process.on(sig, () => {
        stopped = true;
        // a terminal's Ctrl-C reaches the child by itself, and a second signal would cut its RESULT short
        if (sig === 'SIGTERM' || !process.stdin.isTTY) child?.kill(sig);
    });

/** Runs a conductor tool to its end; its stderr is passed through, its stdout returned. */
async function tool(script: string, args: string[]): Promise<{ code: number; out: string }> {
    const proc = Bun.spawn([process.execPath, script, ...args], { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'inherit' });
    child = proc;
    const out = await outputOf(proc.stdout);
    const code = await proc.exited;
    child = null;
    return { code, out };
}

/** Writes the one-leg route of `found` into the worker's run dir and returns its path. */
function legRoute(found: RouteLeg): string {
    const dir = join(runsDir(worker!), 'routes');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `leg-replay-${found.leg.name}.ts`);
    writeFileSync(file, oneLegRoute(found, REPO_ROOT));
    return file;
}

async function replay(l: LegPlanned & { found: RouteLeg }): Promise<Now> {
    const load = await tool('conductor/tools/load.ts', [worker!, l.save.path, '--instance', instance!, '--client']);
    if (load.code !== 0) throw new Error(`load.ts exited ${load.code}`);
    if (stopped) throw new Error('stopped');
    const run = await tool('conductor/run-task.ts', [worker!, '--route', legRoute(l.found), '--retry', '--any-client']);
    const line = run.out.split('\n').findLast(s => s.startsWith('RESULT '));
    if (!line) throw new Error(`run-task.ts exited ${run.code} with no RESULT`);
    const now = nowOf(JSON.parse(line.slice('RESULT '.length)) as RouteResult);
    try {
        return { ...now, ...decodeRecordingVitals(now.logFiles) };
    } catch (e) {
        console.error(`leg-replay: ${l.save.label}: deaths and HP not read: ${errMessage(e)}`);
        return now;
    }
}

const rows = dryRun
    ? selected.legs.map(l => ({ ...l }))
    : await replayPass(selected.legs, {
          replay,
          stopped: () => stopped,
          onRow: r => console.error(`leg-replay: ${r.save.label}: ${r.now!.status}, ${r.now!.ticks ?? '?'} ticks`),
      });
if (!dryRun) await stopLiteClient(worker!);

if (flags.json) {
    console.log(
        JSON.stringify({
            account,
            notes,
            totals: { sameMode: totals(rows, true), all: totals(rows) },
            legs: listed(rows).map(({ save, found, was, now, changes }) => ({
                leg: save.label,
                save: save.path,
                route: found?.routeFile ?? null,
                was,
                now: now ?? null,
                commits: changes,
            })),
        }),
    );
} else console.log(formatTable(rows, notes));
process.exit(stopped ? 130 : 0);
