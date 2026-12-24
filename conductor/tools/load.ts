// Load a save into a worker account, for testing in parallel without touching the main account.
//
//   bun conductor/tools/load.ts <worker> <source> [--client] [--create] [--takeover] [--instance <n>]
//   bun conductor/tools/load.ts <worker> --leg <leg> [the same flags]
//   bun conductor/tools/load.ts <source> --leg-diff <leg>
//   bun conductor/tools/load.ts --legs
//
//   <source>  lib:<name>      a library save (conductor/saves/<name>.sav)
//             bot:<bot>       a live copy of another bot's save, taken without logging it out
//             path/to/x.sav   a save file
//
// --died loads the save as a death there would leave the account (tools/lib/death.ts: three items kept, the rest gone, in
// Lumbridge), and prints what the death took.
//
// --leg <leg> loads the library's route-before-<leg>: the account as a fresh Iron Man brings it to that leg of
// conductor/routes/ironman.ts, and prints where it differs from what today's route would bring there. A leg with none is
// said so, with the nearest earlier leg that has one; --legs lists them all (library.ts legs adds a run's). --leg-diff <leg> loads
// nothing: it prints what <source> has more than that save (levels, quest stages, coins, items). A figure measured on a
// richer account must say so: with its errands banked a quest took 4,662 ticks, and the fresh account 9,107.
//
// Only loads into accounts whose bots/<worker>/bot.env has WORKER=true. --create makes the account
// (create-bot.ts --local) and marks it, refusing a name the server already has a save for.
// Refused while a script or task is attached to the worker, in the world or not, unless
// --takeover; a worker in the world is then logged out first, and the save it had is kept in
// conductor/runs/<worker>/saves/. --client then starts the worker's lite client (tools/lib/client.ts;
// only clients started this way are stopped on the next load) and waits for it to connect. Keeps
// a copy of what it loaded as conductor/runs/<worker>/saves/<stamp>-loaded.sav (`replay`: pass
// that path to load.ts to retest from the same state, even for a bot: source), writes
// conductor/runs/<worker>/loaded.json and prints one `LOADED <json>` line. Local server only,
// with the Grand Exchange off.
//
// --instance <n> (0..9) points the worker's bot.env at the isolated stack `conductor/local/up.sh
// --instance <n>` runs (0: back to the shared stack), so the worker, its client and every later tool
// (run-task.ts, save.ts, screenshot.ts, sdk/cli.ts) follow it there. The save is written into that
// instance's own saves, whatever stack the source came from. Without the flag the worker stays where
// its bot.env says. See conductor/docs/parallel-bots.md.
import { appendFileSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isLocalServer } from '../../sdk/runner';
import ironman from '../routes/ironman';
import { startLiteClient, stopLiteClient } from './lib/client';
import { loadBotEnvOrFail, REPO_ROOT } from '../lib/env';
import { instanceOfServer, parseInstance, pointBotEnvFileAt } from '../lib/instance';
import { sha1, verifySave } from './lib/save-file';
import { listLibrary, readLibrarySave } from './lib/save-library';
import { atomicWrite, exportSave, prepareForWrite, saveStatus, writeSave } from './lib/saves';
import { deathLine, deathSave } from './lib/death';
import { fitLine, legDiff, legDiffLines, legSaveName, noLegSave, routeFit, savedLegs } from './lib/route-saves';
import { errMessage, fail, fileStamp, parseCli } from '../lib/util';

const usage =
    'usage: bun conductor/tools/load.ts <worker> <lib:<name>|bot:<bot>|file.sav> [--client] [--create] [--takeover] [--instance <n>] [--died]\n' +
    '       bun conductor/tools/load.ts <worker> --leg <leg> [the same flags]\n' +
    '       bun conductor/tools/load.ts <source> --leg-diff <leg>\n' +
    '       bun conductor/tools/load.ts --legs';
const { values: flags, positionals } = parseCli(
    {
        client: { type: 'boolean' },
        create: { type: 'boolean' },
        takeover: { type: 'boolean' },
        instance: { type: 'string' },
        leg: { type: 'string' },
        died: { type: 'boolean' },
        'leg-diff': { type: 'string' },
        legs: { type: 'boolean' },
    },
    usage,
);
const library = () => new Set(listLibrary().entries.map(e => e.name));
if (flags.legs) {
    const { legs, gone } = savedLegs(ironman, library());
    for (const { leg, saved } of legs) {
        const fit = saved ? fitLine(leg, routeFit(ironman, leg, readLibrarySave(legSaveName(leg)).bytes)) : '';
        console.log(`${leg}: ${saved ? fit || 'as the route brings it' : 'NO SAVE'}`);
    }
    if (gone.length) console.log(`saves of legs the route no longer has: ${gone.join(', ')}`);
    process.exit(0);
}
const diffLeg = flags['leg-diff'];
const named = diffLeg ?? flags.leg;
if (named !== undefined && !library().has(legSaveName(named))) fail(noLegSave(ironman, named, library()));
// A comparison names no worker, a leg names the source.
const [worker, source] =
    diffLeg !== undefined
        ? ['', positionals[0]]
        : [positionals[0], flags.leg === undefined ? positionals[1] : `lib:${legSaveName(flags.leg)}`];
const wanted = diffLeg === undefined && flags.leg === undefined ? 2 : 1;
if (
    worker === undefined ||
    !source ||
    positionals.length !== wanted ||
    (diffLeg !== undefined && flags.leg !== undefined)
)
    fail(usage, 2);
// Checked up front, so a typo never gets as far as --create making an account.
if (!/^(lib|bot):./.test(source) && !source.endsWith('.sav')) {
    fail(`unknown source "${source}": use lib:<name>, bot:<bot> or a path ending .sav`, 2);
}
let instance: number | undefined;
try {
    instance = parseInstance(flags.instance);
} catch (e) {
    fail(errMessage(e), 2);
}
const sourceBot = source.startsWith('bot:') ? loadBotEnvOrFail(source.slice(4)) : undefined;

/** Create bots/<name>/ for the local server and mark it as a worker. */
function createWorker(name: string): void {
    const proc = Bun.spawnSync([process.execPath, 'bots/create-bot.ts', name, '--local', '--no-chat'], {
        cwd: REPO_ROOT,
        stdout: 'ignore',
        stderr: 'pipe',
    });
    if (proc.exitCode !== 0) fail(`create-bot.ts ${name} failed: ${proc.stderr.toString().trim()}`);
    appendFileSync(
        join(REPO_ROOT, 'bots', name, 'bot.env'),
        '\n# A disposable worker account: conductor/tools/load.ts may overwrite its save.\nWORKER=true\n',
    );
}

/** The save bytes for `spec`, and a description of where they came from. */
async function resolveSource(spec: string): Promise<{ bytes: Uint8Array; from: string }> {
    if (sourceBot) {
        const save = await exportSave(sourceBot);
        return { bytes: save.bytes, from: `${spec} (${save.source})` };
    }
    if (spec.startsWith('lib:')) {
        const { bytes, entry } = readLibrarySave(spec.slice(4));
        return { bytes, from: `lib:${entry.name}` };
    }
    const path = resolve(spec);
    if (!existsSync(path) || !statSync(path).isFile()) fail(`no save file at ${path}`);
    const bytes = new Uint8Array(readFileSync(path));
    verifySave(bytes);
    return { bytes, from: path };
}

if (diffLeg !== undefined) {
    try {
        const { bytes } = await resolveSource(source);
        const { bytes: base, entry } = readLibrarySave(legSaveName(diffLeg));
        console.log(`${source}: ${legDiffLines(legDiff(bytes, base), diffLeg).join('\n')}`);
        console.log(`${entry.name}: ${entry.purpose}`);
        process.exit(0);
    } catch (e) {
        fail(`load.ts: ${errMessage(e)}`);
    }
}

const botDir = join(REPO_ROOT, 'bots', worker);
/** Set once the write may have reached the server: from then on the account is real, so it is kept. */
let wroteSave = false;
try {
    const created = !existsSync(join(botDir, 'bot.env'));
    if (created) {
        if (!flags.create) fail(`no bot ${worker} in this checkout; pass --create to make it a worker account`);
        createWorker(worker);
        // Any exit before the save is written (a refusal, an error, Ctrl-C) removes the account it made.
        process.on('exit', () => wroteSave || rmSync(botDir, { recursive: true, force: true }));
        for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => process.exit(130));
        if (instance !== undefined) pointBotEnvFileAt(join(botDir, 'bot.env'), instance);
    }
    if (!created && instance !== undefined) {
        const current = loadBotEnvOrFail(worker);
        if (instanceOfServer(current.server) !== instance) {
            if (!isLocalServer(current.server)) fail(`${worker} points at ${current.server}, not a local stack`, 2);
            if (current.raw.WORKER !== 'true')
                fail(`${worker} is not a worker account; load.ts never edits other bots`);
            // The client of the stack it is leaving would otherwise keep running with nothing to stop it.
            await stopLiteClient(worker);
            pointBotEnvFileAt(join(botDir, 'bot.env'), instance);
        }
    }
    const env = loadBotEnvOrFail(worker);
    if (!isLocalServer(env.server))
        fail(`load.ts only works against the local server; ${worker} points at ${env.server}`, 2);
    if (env.raw.WORKER !== 'true') {
        fail(`${worker} is not a worker account (no WORKER=true in its bot.env); load.ts never overwrites other bots`);
    }

    const status = await saveStatus(env);
    if (created && status.source !== 'none') {
        // bots/ is per checkout: the name may be another checkout's bot, even the main account.
        fail(`the server already has an account named ${worker} (${status.source}); pick another worker name`);
    }
    const found = await resolveSource(source);
    const died = flags.died ? deathSave(found.bytes) : undefined;
    if (died) console.log(deathLine(died.death, died.at));
    const bytes = died?.bytes ?? found.bytes;
    const from = died ? `${found.from}, after a death there` : found.from;

    // Log out before stopping the client: a failed logout (combat) then leaves the worker attended.
    // Every refusal comes before the worker is touched.
    if (flags.leg !== undefined) {
        const fit = ironman.legs.some(l => l.name === flags.leg)
            ? fitLine(flags.leg, routeFit(ironman, flags.leg, found.bytes))
            : 'leg gone';
        if (fit) console.log(`${legSaveName(flags.leg)}: ${fit}`);
    }

    await prepareForWrite(env, status, 'loading', flags.takeover);
    await stopLiteClient(worker);
    const runDir = join(REPO_ROOT, 'conductor/runs', worker);
    const { path, backup } = await writeSave(env, bytes, {
        backupDir: join(runDir, 'saves'),
        label: 'load',
        onWrite: () => (wroteSave = true),
    });
    const replay = join(runDir, 'saves', `${fileStamp()}-loaded.sav`);
    atomicWrite(replay, bytes);
    const loaded = {
        worker,
        source: from,
        replay,
        sha1: sha1(bytes),
        loadedAt: new Date().toISOString(),
        path,
        backup,
        instance: instanceOfServer(env.server),
    };
    writeFileSync(join(runDir, 'loaded.json'), `${JSON.stringify(loaded, null, 4)}\n`);

    let client: { pid: number; log: string } | undefined;
    if (flags.client) {
        const started = await startLiteClient(worker);
        client = { pid: started.pid, log: started.log };
    }
    console.log(`LOADED ${JSON.stringify({ ...loaded, client })}`);
    // A started client is detached and keeps running; exit without waiting on it.
    process.exit(0);
} catch (e) {
    fail(`load.ts: ${errMessage(e)}`);
}
