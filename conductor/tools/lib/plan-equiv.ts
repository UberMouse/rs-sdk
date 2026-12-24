// Loads two versions of the plans for tools/plan-equiv.ts and has lib/plan-equiv.ts compare them. The base version is
// a whole copy of its commit, so an old plan runs on the helpers, tasks, places and wiki facts it was written with: a
// change in any of those shows as well as one in the plan file.
import { execFileSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    renameSync,
    rmSync,
    statSync,
    symlinkSync,
    utimesSync,
} from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { passCache } from '../../../wiki/world/check-cached';
import { isPlan, type PlanDef } from '../../lib/plan';
import { compareDecisions, comparePlans } from '../../lib/plan-equiv';
import { type CorpusState } from '../../lib/plan-equiv-cases';
import { planRecordingIndex, recordingStates } from '../../lib/plan-equiv-recordings';
import { seededRng } from '../../lib/plan-literals';
import type { planView } from '../../lib/plan/view';
import { errMessage } from '../../lib/util';

const PLANS = 'conductor/plans';
const git = (repo: string, ...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** The checkout `repo` is a worktree of, or `repo` itself. */
export const mainCheckout = (repo: string): string =>
    dirname(git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir'));

/** The commit `ref` names; undefined when it names none. */
export function commitOf(repo: string, ref: string): string | undefined {
    try {
        return git(repo, 'rev-parse', '--verify', `${ref}^{commit}`);
    } catch {
        return undefined;
    }
}

/** Where the copies are: outside every checkout, as `bun test <file>` in one would run its namesake in the copy too. */
const TREES = passCache('plan-equiv');
/** A copy (250 MB) nobody has used for this long goes when the next one is made. */
const UNUSED_DAYS = 2;

function dropUnused(trees: string): void {
    const oldest = Date.now() - UNUSED_DAYS * 24 * 3600 * 1000;
    for (const name of readdirSync(trees)) {
        const at = join(trees, name);
        if (statSync(at).mtimeMs < oldest) rmSync(at, { recursive: true, force: true });
    }
}

/**
 * The code of commit `sha` as a checkout of its own in `trees`, made once for all worktrees. A clone of everything, not
 * some folders of it: the world model reads the engine's sources and asks git which commit they are of. It shares the
 * repo's objects, so it is no second copy of them, and it leaves no entry in the repo's list of worktrees.
 */
export function treeOf(repo: string, sha: string, trees = TREES): string {
    const at = join(trees, sha);
    if (existsSync(at)) {
        const now = new Date();
        utimesSync(at, now, now);
        return at;
    }
    mkdirSync(trees, { recursive: true });
    dropUnused(trees);
    // Made aside and renamed: a run cut off, or another one beside it, leaves no half a tree.
    const making = mkdtempSync(`${at}-`);
    git(repo, 'clone', '--quiet', '--shared', '--no-checkout', repo, making);
    git(making, 'checkout', '--quiet', '--detach', sha);
    // The main checkout's packages: a worktree, and its own, may be gone while the copy is still in use.
    const packages = join(mainCheckout(repo), 'node_modules');
    if (existsSync(packages)) symlinkSync(packages, join(making, 'node_modules'));
    try {
        renameSync(making, at);
    } catch (e) {
        if (!existsSync(at)) throw e;
        rmSync(making, { recursive: true });
    }
    return at;
}

async function load(root: string, rel: string): Promise<{ def: PlanDef; view: typeof planView; file: string }> {
    const file = join(root, rel);
    const def = ((await import(file)) as { default?: unknown }).default;
    if (!isPlan(def)) throw new Error('does not default-export a plan');
    const { planView: view } = (await import(join(root, 'conductor/lib/plan/view.ts'))) as {
        planView?: typeof planView;
    };
    if (!view) throw new Error(`no planView in ${root}/conductor/lib/plan/view.ts`);
    return { def, view, file };
}

export interface EquivRun {
    repo: string;
    /** A commit, as `commitOf` gives it. */
    base: string;
    /** Plan files; every plan of the repo when empty. */
    files: string[];
    /** The `conductor/runs` folders whose recordings give the real states. */
    runsDirs: string[];
    seed: number;
    randomCases: number;
    decisions: boolean;
    /** Where the copies of commits are kept; default the machine's cache. */
    trees?: string;
    say: (line: string) => void;
}

export interface EquivTotals {
    differences: number;
    failedLoads: number;
    compared: number;
    cases: number;
    withRecordings: number;
    realStates: number;
    sharedStates: number;
}

/** Compares each plan with its version at `base`, saying every difference as `<plan>: <difference>`; null without a recording to build states on. */
export async function comparePlanFiles(run: EquivRun): Promise<EquivTotals | null> {
    const { repo, base, seed, randomCases, say } = run;
    const index = planRecordingIndex(run.runsDirs);
    // States for a plan with no recordings: a few from across all plans' recordings.
    const shared = recordingStates([...index.values()].flat(), seededRng(seed), { maxRecordings: 12, perRecording: 4 });
    if (!shared.length) return null;
    const files = run.files.length
        ? run.files.map(f => relative(repo, f))
        : readdirSync(join(repo, PLANS))
              .filter(f => f.endsWith('.ts'))
              .sort()
              .map(f => join(PLANS, f));
    const tree = treeOf(repo, base, run.trees);
    const totals: EquivTotals = {
        differences: 0,
        failedLoads: 0,
        compared: 0,
        cases: 0,
        withRecordings: 0,
        realStates: 0,
        sharedStates: shared.length,
    };
    for (const rel of files) {
        const report = (msg: string) => say(`${basename(rel, '.ts')}: ${msg}`);
        if (!existsSync(join(tree, rel))) {
            report('absent at the base');
            totals.differences++;
            continue;
        }
        let was: Awaited<ReturnType<typeof load>>;
        let is: typeof was;
        try {
            [was, is] = [await load(tree, rel), await load(repo, rel)];
        } catch (e) {
            report(`can't load: ${errMessage(e)}`);
            totals.failedLoads++;
            continue;
        }
        const recordings = [...new Set([was.def.name, is.def.name])].flatMap(n => index.get(n) ?? []);
        const own: CorpusState[] = recordingStates(recordings, seededRng(seed));
        const result = (run.decisions ? compareDecisions : comparePlans)(was.def, is.def, {
            states: [...own, ...shared],
            sources: [{ file: was.file }, { file: is.file }],
            views: { base: was.view, head: is.view },
            seed,
            randomCases,
        });
        if (own.length) totals.withRecordings++;
        totals.realStates += own.length;
        totals.compared++;
        totals.cases += result.cases;
        totals.differences += result.differences.length;
        if (result.unchosen?.length) report(`never chosen in any case (unproven): ${result.unchosen.join(', ')}`);
        for (const d of result.differences) report(d);
    }
    return totals;
}
