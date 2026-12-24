// Checks that plans are unchanged in behaviour against a git ref: the equivalence proof of a plan refactor.
//
//   bun conductor/tools/plan-equiv.ts --base <ref> [<plan file>...] [--decisions] [--seed N] [--cases N]
//
// No file: every plan in conductor/plans/. The versions at <ref> are loaded from a copy of that whole commit (kept in
// ~/.cache/rs-sdk/plan-equiv), so a change in a helper, a shared file, a task's params or a wiki fact shows too.
// lib/plan-equiv.ts compares the two: structure, then every function over a seeded corpus (the plan's recordings from
// conductor/runs in this checkout and the main one, with varied context and states built from the sources' literals).
// `--cases` sets the random cases per plan (default DEFAULT_RANDOM_CASES), `--seed` the corpus seed (default
// DEFAULT_SEED). `--decisions` compares only what the runner would do on each case (the phase chosen, its params and
// fail rules), for a plan whose phases were reordered or re-expressed.
// Not compared: what a task does once a phase runs, and the plan runner itself. Replay recordings for those.
// Prints `<plan>: <difference>` per difference and a final `plan-equiv: ...` summary line; exits 1 on any difference
// or a plan that won't load, 2 on usage.
import { join, resolve } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { DEFAULT_RANDOM_CASES, DEFAULT_SEED } from '../lib/plan-equiv';
import { fail } from '../lib/util';
import { commitOf, comparePlanFiles, mainCheckout } from './lib/plan-equiv';

const USAGE =
    'usage: bun conductor/tools/plan-equiv.ts --base <ref> [<plan file>...] [--decisions] [--seed N] [--cases N]';

let baseRef: string | undefined;
let seed = DEFAULT_SEED;
let randomCases = DEFAULT_RANDOM_CASES;
let decisions = false;
const files: string[] = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const num = () => {
        const n = Number(argv[++i]);
        if (!Number.isInteger(n) || n < 0) fail(`${a} takes a whole number\n${USAGE}`, 2);
        return n;
    };
    if (a === '--base') baseRef = argv[++i];
    else if (a === '--decisions') decisions = true;
    else if (a === '--seed') seed = num();
    else if (a === '--cases') randomCases = num();
    else if (a.startsWith('--')) fail(`unknown option ${a}\n${USAGE}`, 2);
    else files.push(resolve(a));
}
if (!baseRef) fail(USAGE, 2);
const base = commitOf(REPO_ROOT, baseRef);
if (!base) fail(`not a commit: ${baseRef}`, 2);

// Recordings live in the checkout that ran the bot: this one and the main checkout (runs/ is git-ignored, so a
// worktree starts without them).
const runsDirs = [...new Set([join(REPO_ROOT, 'conductor/runs'), join(mainCheckout(REPO_ROOT), 'conductor/runs')])];

const started = performance.now();
const say = (line: string) => console.log(line);
const t = await comparePlanFiles({ repo: REPO_ROOT, base, files, runsDirs, seed, randomCases, decisions, say });
if (!t) fail(`no recordings under ${runsDirs.join(', ')}: the corpus needs real states`);
const secs = ((performance.now() - started) / 1000).toFixed(1);
console.log(
    `plan-equiv: ${t.differences} difference(s), ${t.failedLoads} unloadable, ${t.compared} plan(s) compared against ${baseRef} (${base.slice(0, 9)}); ` +
        `${t.cases} cases, ${t.withRecordings} plan(s) with recordings (${t.realStates} recorded states + ${t.sharedStates} shared); ${secs}s`,
);
process.exit(t.differences || t.failedLoads ? 1 : 0);
