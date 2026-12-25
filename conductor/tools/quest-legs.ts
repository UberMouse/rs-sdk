// Plays the route's quest legs, each from its stored save, on an isolated stack, and compares them with a reference run.
//
//   bun conductor/tools/quest-legs.ts [<leg>...] --instance <n> [--worker <name>] [--reference <runs dir>] [--library]
//
// A leg's save is the reference run's saves/*-before-<leg>.sav, the account its ticks were measured on, or else
// conductor/saves/route-before-<leg> (--library: the library's first; another account, so another figure). The ticks are
// the save's playtime after less before. A leg that fails, loses a life or takes over 15% more than its reference is
// played a second time. Exit 1: a leg did not reach
// its goal, or the bot died. Start the stack first (conductor/local/up.sh --instance <n> --fast).
//
// Each play is kept in .durable-state/quest-legs/<commit>.json of the main checkout (lib/legs-record.ts), which
// tools/land.ts --main asks for: legs shared out among workers add up there. Nothing is kept with anything uncommitted
// here, or when the commit changed while a leg was played.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { loadBotEnvOrFail, REPO_ROOT } from '../lib/env';
import { fail, fileStamp, parseCli } from '../lib/util';
import { gitIn } from './lib/check-store';
import { commitPlayed, keepPlay } from './lib/legs-record';
import { line, type Play, reached, readPlanLog, readRun, REFERENCE, repeats, suspect } from './lib/quest-legs';
import { saveProgress } from './lib/save-file';
import { exportSave } from './lib/saves';

const usage =
    'usage: bun conductor/tools/quest-legs.ts [<leg>...] --instance <n> [--worker <name>] [--reference <dir>] [--library]';
const { values, positionals } = parseCli(
    {
        instance: { type: 'string' },
        worker: { type: 'string' },
        reference: { type: 'string' },
        library: { type: 'boolean' },
    },
    usage,
);
const { instance, worker = 'qlegs1' } = values;
if (instance === undefined) fail(usage, 2);
const legs = positionals.length ? positionals : Object.keys(REFERENCE);
// .durable-state lives in the main checkout, which a worktree's git directory points back to
const git = Bun.spawnSync(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: REPO_ROOT });
const referenceDir = resolve(
    values.reference ?? join(dirname(git.stdout.toString().trim()), '.durable-state/worktree-runs/c6fresh2-live'),
);
const runDir = join(REPO_ROOT, 'conductor/runs', worker);

const latest = (dir: string, suffix: string) =>
    existsSync(dir)
        ? readdirSync(dir)
              .filter(f => f.endsWith(suffix))
              .sort()
              .at(-1)
        : undefined;

function saveOf(leg: string): string {
    const path = join(REPO_ROOT, 'conductor/saves', `route-before-${leg}.sav`);
    const kept = latest(join(referenceDir, 'saves'), `-before-${leg}.sav`);
    const found = [kept && join(referenceDir, 'saves', kept), existsSync(path) ? path : undefined];
    const save = (values.library ? found.toReversed() : found).find(Boolean);
    if (!save) fail(`${leg}: no start save in ${referenceDir}/saves or in the library`);
    return save;
}

async function bun(args: string[], log?: string): Promise<string> {
    const proc = Bun.spawn([process.execPath, ...args], { cwd: REPO_ROOT, stdout: 'pipe', stderr: 'pipe' });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    const code = await proc.exited;
    if (log) writeFileSync(log, `${out}\n--- stderr ---\n${err}`);
    else if (code !== 0) fail(`${args.join(' ')}: ${err.trim() || out.trim()}`);
    return out;
}

async function play(leg: string): Promise<Play> {
    const source = saveOf(leg);
    await bun(['conductor/tools/load.ts', worker, source, '--create', '--client', '--instance', instance!]);
    const env = loadBotEnvOrFail(worker);
    const playtime = async () => saveProgress((await exportSave(env)).bytes).playtime;
    const route = join(runDir, `quest-leg-${leg}.ts`);
    writeFileSync(
        route,
        `import ironman from '@conductor/routes/ironman';\n\nexport default { ...ironman, legs: ironman.legs.filter(l => l.name === '${leg}') };\n`,
    );
    const log = join(runDir, `${fileStamp()}-quest-leg-${leg}.log`);
    const before = await playtime();
    const limit = `ticks:${3 * (REFERENCE[leg] ?? 3000)}`;
    const run = readRun(
        await bun(['conductor/run-task.ts', worker, '--route', route, '--retry', '--until', limit], log),
    );
    const ticks = (await playtime()) - before;
    const now: Record<string, number> = {};
    const ref: Record<string, number> = {};
    let deaths = 0;
    for (const row of run.rows) {
        if (!row.logFile || !existsSync(row.logFile)) continue;
        const read = readPlanLog(readFileSync(row.logFile, 'utf8'));
        deaths += read.deaths;
        // a plan's log is <stamp>-plan-<name>.ndjson, in the reference folder too
        const name = row.logFile.match(/-plan-[^/]+\.ndjson$/)?.[0];
        const kept = name && latest(referenceDir, name);
        if (!kept) continue;
        const was = readPlanLog(readFileSync(join(referenceDir, kept), 'utf8')).phases;
        for (const [p, n] of Object.entries(read.phases)) now[`${row.leg}/${p}`] = n;
        for (const [p, n] of Object.entries(was)) ref[`${row.leg}/${p}`] = n;
    }
    const goal = reached(run, leg);
    return {
        leg,
        ticks,
        deaths,
        goal,
        status: goal ? 'done' : `FAILED (${run.stop}: ${run.reason.slice(0, 200)})`,
        repeated: repeats(now, ref),
        log,
    };
}

mkdirSync(runDir, { recursive: true });
const here = gitIn(REPO_ROOT);

/** Plays a leg and keeps it for the commit played, if there is one. */
async function playAndKeep(leg: string): Promise<Play> {
    const commit = commitPlayed(here);
    const played = await play(leg);
    if (commit && commitPlayed(here) === commit) keepPlay(here, commit, Object.keys(REFERENCE), leg, played);
    else
        console.log(
            `${leg}: not kept for a new main: ${commit ? 'the files changed meanwhile' : 'uncommitted files here'}`,
        );
    return played;
}

let bad = false;
for (const leg of legs) {
    const first = await playAndKeep(leg);
    console.log(line(first));
    const plays = [first];
    if (suspect(first)) {
        const again = await playAndKeep(leg);
        plays.push(again);
        console.log(`${line(again)} (second play)`);
    }
    bad ||= plays.some(p => !p.goal || p.deaths > 0);
}
process.exit(bad ? 1 : 0);
