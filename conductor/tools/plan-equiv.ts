// Checks that plans are unchanged in behaviour against a git ref: the equivalence proof of a plan refactor.
//
//   bun conductor/tools/plan-equiv.ts --base <ref> [<plan file>...] [--decisions] [--seed N] [--cases N]
//
// No file: every plan in conductor/plans/. Each file's version at <ref> (`git show <ref>:<path>`) is written to the
// git-ignored conductor/runs/plan-equiv/<sha>/ and loaded beside the working-tree version; lib/plan-equiv.ts compares
// the two (structure, then every predicate over a seeded corpus: the plan's recordings from conductor/runs in this
// checkout and the main one, with varied context and states built from the sources' literals). `--cases` sets the
// random cases per plan (default DEFAULT_RANDOM_CASES), `--seed` the corpus seed (default DEFAULT_SEED).
// `--decisions` compares only what the runner would do on each case (the phase chosen, its params and fail rules), for a
// plan whose phases were reordered or re-expressed.
// Prints `<plan>: <difference>` per difference and a final `plan-equiv: ...` summary line; exits 1 on any difference
// or a plan that won't load, 2 on usage.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { isPlan, type PlanDef } from '../lib/plan';
import {
    compareDecisions,
    comparePlans,
    type CorpusState,
    DEFAULT_RANDOM_CASES,
    DEFAULT_SEED,
    planRecordingIndex,
    recordingStates,
    seededRng,
} from '../lib/plan-equiv';
import { errMessage, fail } from '../lib/util';

const USAGE =
    'usage: bun conductor/tools/plan-equiv.ts --base <ref> [<plan file>...] [--decisions] [--seed N] [--cases N]';
const PLANS_DIR = join(REPO_ROOT, 'conductor/plans');

let baseRef: string | undefined;
let seed = DEFAULT_SEED;
let randomCases = DEFAULT_RANDOM_CASES;
let decisions = false;
const given: string[] = [];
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
    else given.push(a);
}
if (!baseRef) fail(USAGE, 2);

const git = (...args: string[]) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
let sha: string;
try {
    sha = git('rev-parse', '--verify', `${baseRef}^{commit}`);
} catch {
    fail(`not a commit: ${baseRef}`, 2);
}
const files = given.length
    ? given.map(f => resolve(f))
    : readdirSync(PLANS_DIR)
          .filter(f => f.endsWith('.ts'))
          .sort()
          .map(f => join(PLANS_DIR, f));

// Recordings live in the checkout that ran the bot: this one and the main checkout (runs/ is git-ignored, so a
// worktree starts without them).
const mainCheckout = dirname(git('rev-parse', '--path-format=absolute', '--git-common-dir'));
const runsDirs = [...new Set([join(REPO_ROOT, 'conductor/runs'), join(mainCheckout, 'conductor/runs')])];
const started = performance.now();
const index = planRecordingIndex(runsDirs);
// States for a plan with no recordings: a few from across all plans' recordings.
const shared = recordingStates([...index.values()].flat(), seededRng(seed), { maxRecordings: 12, perRecording: 4 });
if (!shared.length) fail(`no recordings under ${runsDirs.join(', ')}: the corpus needs real states`);

const baseDir = join(REPO_ROOT, 'conductor/runs/plan-equiv', sha);
mkdirSync(baseDir, { recursive: true });

const load = async (file: string): Promise<PlanDef> => {
    const def = ((await import(file)) as { default?: unknown }).default;
    if (!isPlan(def)) throw new Error('does not default-export a plan');
    return def;
};

let differences = 0;
let failedLoads = 0;
let compared = 0;
let cases = 0;
let withRecordings = 0;
let realStates = 0;
for (const file of files) {
    const name = basename(file, '.ts');
    const rel = relative(REPO_ROOT, file);
    const report = (msg: string) => console.log(`${name}: ${msg}`);
    let baseSource: string;
    try {
        baseSource = git('show', `${sha}:${rel}`);
    } catch {
        report(`absent at ${baseRef}`);
        differences++;
        continue;
    }
    const baseFile = join(baseDir, basename(file));
    writeFileSync(baseFile, `${baseSource}\n`);
    let base: PlanDef;
    let head: PlanDef;
    try {
        [base, head] = [await load(baseFile), await load(file)];
    } catch (e) {
        report(`can't load: ${errMessage(e)}`);
        failedLoads++;
        continue;
    }
    const recs = [...new Set([base.name, head.name])].flatMap(n => index.get(n) ?? []);
    const own: CorpusState[] = recordingStates(recs, seededRng(seed));
    if (own.length) withRecordings++;
    realStates += own.length;
    const result = (decisions ? compareDecisions : comparePlans)(base, head, {
        states: [...own, ...shared],
        sources: [baseSource, readFileSync(file, 'utf8')],
        seed,
        randomCases,
    });
    compared++;
    cases += result.cases;
    if (result.unchosen?.length) report(`never chosen in any case (unproven): ${result.unchosen.join(', ')}`);
    for (const d of result.differences) report(d);
    differences += result.differences.length;
}
const secs = ((performance.now() - started) / 1000).toFixed(1);
console.log(
    `plan-equiv: ${differences} difference(s), ${failedLoads} unloadable, ${compared} plan(s) compared against ${baseRef} (${sha.slice(0, 9)}); ` +
        `${cases} cases, ${withRecordings} plan(s) with recordings (${realStates} recorded states + ${shared.length} shared); ${secs}s`,
);
process.exit(differences || failedLoads ? 1 : 0);
