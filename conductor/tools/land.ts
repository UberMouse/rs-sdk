// Puts a reviewed and checked commit into `next`: the merge, the journal line and the note of what `next` holds.
//
//   bun conductor/tools/land.ts <commit> --objective <name> --verdict "<what the review said>" [--line "<what goes in>"]
//       [--task <name> --field rounds=N --field found=N --field fixed=N --field deferred=N --field dropped=N]
//       [--check | --unchecked "<why>"]
//   bun conductor/tools/land.ts --batch <file>   many at once: a line for each, {"commit", "objective", "verdict", "line"}
//   bun conductor/tools/land.ts --main <commit> [--with-docs "<what the person agreed to>"]   the one way to move main
//   bun conductor/tools/land.ts --note       write the note again (after next was changed by hand)
//
// It works in the worktree that has the branch `next`, from wherever it is called. Refused: no verdict, no passed whole
// check of the commit (tools/check.ts) unless --unchecked says why, a commit that is in already, or uncommitted changes
// there. A conflict is taken back whole and its files are named. `--line` is the commit's own subject if left out.
// With the review's numbers the journal gets a review line, without them an author line. The note is
// .durable-state/next.json of the main checkout: the hash, what went in, what is checked. Never touches another
// branch, never pushes and deletes nothing.
//
// `--check` makes the check itself (check.ts --apart), of the commit and then of its merge with `next`, and lands that
// very merge when both passed. It prints one line, and what a new `main` still needs. A conflict shows before anything is run. One landing is on at a time and
// a second waits for it; had `next` moved all the same, by hand, it is refused and wants to be called again.
//
// `--batch` merges them one on the other, makes one whole check of the last merge and lands them all. What fails is run
// once more; still red, the commit it came with is found by halves, with the red files alone, and left out, and the rest
// is checked again. One in conflict with those before it is left out too. If `next` itself is red nothing lands.
//
// `--main` moves `main`, and `staging` where there is one, forward to a commit, and nothing else does. The commit needs on
// record, for itself and not a neighbour: a green check with --full-routes --again (red files that passed when run again
// there count), and every quest leg at its goal with no death (quest-legs.ts, lib/legs-record.ts). A change to a CLAUDE.md
// or AGENTS.md also needs --with-docs, which goes into the journal. It names all that is missing at once, and moves both
// branches or, refused, neither.
//
// Exit code: 0 landed, 1 conflict (nothing changed) or some of a batch left out, 2 refused, a red check too.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { appendJournalLine, journalStamp } from '../lib/journal';
import { type CheckRecord, hasFailed, verdictOf } from './lib/check';
import {
    checksDir,
    commitOf,
    type Git,
    GitError,
    gitIn,
    locked,
    mainCheckout,
    readRecord,
    stateOf,
} from './lib/check-store';
import { readLegs } from './lib/legs-record';
import { writeNextNote } from './lib/next-note';
import {
    batchOf,
    firstRed,
    journalLine,
    lackingForMain,
    type Landing,
    mergeMessage,
    type NextNote,
    refusal,
    reviewFields,
} from './lib/land';

const BRANCH = 'next';

const NOT_FOR_MAIN = `; before ${BRANCH} becomes main: check.ts ${BRANCH} --full-routes --again`;

/** How long a landing waits for the one before it, whose checks may wait for the queue: a day. */
const TURN_MS = 24 * 60 * 60_000;

class Refusal extends Error {}

/** The worktree `branch` is checked out in, if any. */
function worktreeOf(git: Git, branch: string): string | undefined {
    const entries = git('worktree', 'list', '--porcelain').split('\n\n');
    const entry = entries.find(e => e.split('\n').includes(`branch refs/heads/${branch}`));
    const path = entry && /^worktree (.+)$/m.exec(entry)?.[1];
    return path && existsSync(path) ? path : undefined;
}

function nextWorktree(git: Git): string {
    const path = worktreeOf(git, BRANCH);
    if (!path) throw new Refusal(`no worktree has the branch ${BRANCH}`);
    return path;
}

/** Merges, by the very commit that was `checked` if there is one, or takes a failed merge back whole and says why. */
function merge(git: Git, landing: Landing, checked?: Trial): string | null {
    try {
        const how = checked ? ['--ff-only', checked.commit] : ['--no-ff', '-m', mergeMessage(landing), landing.commit];
        git('-c', 'core.hooksPath=/dev/null', 'merge', '--quiet', ...how);
        return null;
    } catch (e) {
        if (!(e instanceof GitError)) throw e;
        const files = git('diff', '--name-only', '--diff-filter=U').split('\n').filter(Boolean);
        if (commitOf(git, 'MERGE_HEAD')) git('merge', '--abort');
        return files.length ? `conflicts in ${files.join(', ')}` : e.message;
    }
}

interface Trial {
    /** What `next` was. */
    next: string;
    commit: string;
}

/** The merge of the landing into `next`, or onto `onto`, as a commit no branch has yet, or the files in conflict. */
function trialMerge(git: Git, landing: Landing, onto: string = BRANCH): Trial | { conflicts: string } {
    const next = git('rev-parse', onto);
    const run = Bun.spawnSync(
        ['git', 'merge-tree', '--write-tree', '--name-only', '--no-messages', next, landing.commit],
        { cwd: git('rev-parse', '--show-toplevel'), stdout: 'pipe', stderr: 'pipe' },
    );
    const [tree, ...files] = run.stdout.toString().split('\n').filter(Boolean);
    if (run.exitCode === 1) return { conflicts: `conflicts in ${files.join(', ')}` };
    if (run.exitCode !== 0 || !tree) throw new GitError(`git merge-tree: ${run.stderr.toString().trim()}`);
    const commit = git('commit-tree', tree, '-p', next, '-p', landing.commit, '-m', mergeMessage(landing));
    return { next, commit };
}

const recordOf = (git: Git, commit: string): CheckRecord | undefined =>
    readRecord(checksDir(git), stateOf(git, commit).key);

/** Has check.ts answer for `commit`, which runs nothing when it is on record; the record. */
function checkOf(git: Git, commit: string, ...args: string[]): CheckRecord | undefined {
    const run = Bun.spawnSync([process.execPath, join(import.meta.dir, 'check.ts'), commit, '--apart', ...args], {
        cwd: git('rev-parse', '--show-toplevel'),
        stdout: 'pipe',
        stderr: 'pipe',
    });
    if (run.exitCode !== 0 && run.exitCode !== 1)
        throw new Refusal(`check.ts ${commit.slice(0, 9)} did not run: ${run.stderr.toString().trim()}`);
    return recordOf(git, commit);
}

function main(): number {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            objective: { type: 'string' },
            verdict: { type: 'string' },
            line: { type: 'string' },
            task: { type: 'string' },
            field: { type: 'string', multiple: true },
            unchecked: { type: 'string' },
            check: { type: 'boolean' },
            note: { type: 'boolean' },
            batch: { type: 'string' },
            main: { type: 'string' },
            'with-docs': { type: 'string' },
        },
    });
    const here = gitIn(process.cwd());
    const { main: forMain, 'with-docs': withDocs, ...others } = values;
    if (forMain !== undefined) {
        if (positionals.length || Object.keys(others).length)
            throw new Refusal('usage: land.ts --main <commit> [--with-docs "<what the person agreed to>"]');
        return locked(checksDir(here), () => landMain(here, forMain, withDocs), 'land', TURN_MS);
    }
    if (withDocs !== undefined) throw new Refusal('--with-docs goes with --main');
    const git = gitIn(nextWorktree(here));
    if (values.note) {
        console.log(writeNextNote(git));
        return 0;
    }
    if (values.batch !== undefined) {
        const given = batchOf(readFileSync(values.batch, 'utf8'));
        if (typeof given === 'string') throw new Refusal(`${values.batch}: ${given}`);
        const batch = given.map(l => {
            const commit = commitOf(here, l.commit);
            if (!commit) throw new Refusal(`${l.commit} is no commit here`);
            return { ...l, commit };
        });
        return locked(checksDir(git), () => landBatch(git, batch), 'land', TURN_MS);
    }
    const [ref, ...extra] = positionals;
    if (!ref || extra.length) throw new Refusal('usage: land.ts <commit> --objective <name> --verdict "<text>"');
    const commit = commitOf(here, ref);
    if (!commit) throw new Refusal(`${ref} is no commit here`);
    const review = reviewFields(values.field ?? []);
    if (typeof review === 'string') throw new Refusal(review);
    const landing: Landing = {
        commit,
        objective: values.objective ?? '',
        verdict: values.verdict ?? '',
        line: values.line ?? git('log', '-1', '--format=%s', commit).replace(/^\w+(\([^)]*\))?!?: /, ''),
        ...(values.task !== undefined && { task: values.task }),
        ...(review && { review }),
        ...(values.unchecked !== undefined && { unchecked: values.unchecked }),
    };
    if (values.check && values.unchecked !== undefined) throw new Refusal('--check or --unchecked, not both');
    // what no check can mend is told before the wait for another landing
    if (values.check) refuse(refusal({ ...landing, unchecked: 'not yet' }, undefined));
    return locked(checksDir(git), () => land(git, landing, values.check === true), 'land', TURN_MS);
}

/** The branches `--main` moves. */
const MAIN = 'main';
const FOR_MAIN = [MAIN, 'staging'];

function landMain(git: Git, ref: string, withDocs: string | undefined): number {
    const commit = commitOf(git, ref);
    if (!commit) throw new Refusal(`${ref} is no commit here`);
    const short = commit.slice(0, 9);
    const at = (branch: string) => commitOf(git, `refs/heads/${branch}`);
    const from = at(MAIN);
    if (!from) throw new Refusal(`there is no branch ${MAIN} here`);
    const behind = FOR_MAIN.filter(b => at(b) !== undefined && at(b) !== commit);
    if (!behind.length) throw new Refusal(`${FOR_MAIN.filter(at).join(' and ')} is at ${short} already`);
    const docs = git('diff', '--name-only', from, commit, '--', ':(glob)**/CLAUDE.md', ':(glob)**/AGENTS.md');
    const stuck = behind.flatMap(branch => {
        const tree = worktreeOf(git, branch);
        const isDirty = tree && gitIn(tree)('status', '--porcelain', '--untracked-files=no');
        return [
            ...(git('merge-base', commit, at(branch)!) === at(branch)
                ? []
                : [`${branch} has commits that ${short} has not: it cannot go forward to it`]),
            ...(isDirty ? [`uncommitted changes in ${tree}, the worktree of ${branch}`] : []),
        ];
    });
    const lacks = [
        ...stuck,
        ...lackingForMain({
            commit,
            check: recordOf(git, commit),
            legs: readLegs(git, commit),
            docs: docs.split('\n').filter(Boolean),
            ...(withDocs !== undefined && { withDocs }),
        }),
    ];
    if (lacks.length)
        throw new Refusal(`${MAIN} is as it was, ${short} lacks:\n${lacks.map(l => `  - ${l}`).join('\n')}`);
    // main last: should the other one fail, main has not moved
    for (const branch of behind.toReversed()) {
        const tree = worktreeOf(git, branch);
        if (tree) gitIn(tree)('-c', 'core.hooksPath=/dev/null', 'merge', '--quiet', '--ff-only', commit);
        else git('update-ref', '-m', `land.ts --main ${short}`, `refs/heads/${branch}`, commit, at(branch)!);
    }
    appendJournalLine(join(mainCheckout(git), '.durable-state', 'journal.jsonl'), {
        at: journalStamp(),
        kind: 'author',
        objective: MAIN,
        verdict: `${behind.join(' and ')} moved from ${from.slice(0, 9)}: full check and quest legs on record`,
        commit: short,
        ...(docs && { withDocs: withDocs! }),
    });
    console.log(`${behind.join(' and ')} moved to ${short}, from ${from.slice(0, 9)}; nothing is pushed`);
    return 0;
}

function refuse(no: string | null): void {
    if (no) throw new Refusal(no);
}

/** The worktree is on `next`, with nothing uncommitted. */
function requireClean(git: Git): void {
    // told by its name: a worktree on no branch has none
    if (git('rev-parse', '--symbolic-full-name', 'HEAD') !== `refs/heads/${BRANCH}`)
        throw new Refusal(`${git('rev-parse', '--show-toplevel')} is no longer on the branch ${BRANCH}`);
    if (git('status', '--porcelain', '--untracked-files=no'))
        throw new Refusal(`uncommitted changes in the worktree of ${BRANCH}`);
}

/** Lands what of `batch` passes together, in its order; 1 if any was left out. */
function landBatch(git: Git, batch: readonly Landing[]): number {
    requireClean(git);
    const next = git('rev-parse', BRANCH);
    let left = 0;
    const leaveOut = (l: Landing, why: string): void => {
        left++;
        console.log(`left out ${l.commit.slice(0, 9)} (${l.objective}): ${why}`);
    };
    let rest = [...batch];
    for (;;) {
        // each merged onto the one before; what cannot be is left out
        const chain: { landing: Landing; merge: string }[] = [];
        for (const landing of rest) {
            const onto = chain.at(-1)?.merge ?? next;
            if (git('merge-base', landing.commit, onto) === landing.commit) {
                leaveOut(landing, 'it is in already');
                continue;
            }
            const trial = trialMerge(git, landing, onto);
            if ('conflicts' in trial) leaveOut(landing, trial.conflicts);
            else chain.push({ landing, merge: trial.commit });
        }
        const tip = chain.at(-1);
        if (!tip) throw new Refusal(`nothing of the batch is left, ${BRANCH} is as it was`);
        let again = '';
        let record = checkOf(git, tip.merge, '--first');
        if (record && redFiles(record).length) {
            const files = redFiles(record);
            // what failed runs again: a test that ran out of time on a busy machine blames nobody
            record = checkOf(git, tip.merge, '--first', '--again', '--files', ...files);
            if (record && !hasFailed(record)) {
                again = `, only when run again: ${files.join(', ')}`;
                // a red rule had ended the check: the tests it left out run now
                if (record.base === undefined) record = checkOf(git, tip.merge, '--first');
            }
        }
        if (record && hasFailed(record)) {
            const files = redFiles(record);
            const early = !files.length;
            const red = (commit: string): boolean => {
                const there = filesAt(git, commit, files);
                if (!early && !there.length) return false;
                const found = checkOf(git, commit, '--first', ...(early ? [] : ['--files', ...there]));
                return found !== undefined && hasFailed(found);
            };
            const at = firstRed(chain.length, i => red(chain[i - 1]!.merge));
            const what = early ? 'types, format or lint' : files.join(', ');
            if (at === 1 && red(next)) throw new Refusal(`${BRANCH} itself is red, nothing is landed: ${what}`);
            const { landing } = chain[at - 1]!;
            leaveOut(landing, `red with it: ${what}`);
            rest = chain.map(c => c.landing).filter(l => l !== landing);
            continue;
        }
        const no = refusal({ ...tip.landing, commit: tip.merge }, record);
        if (no) throw new Refusal(`the batch was not checked to its end: ${no}`);
        requireClean(git);
        if (git('rev-parse', BRANCH) !== next)
            throw new Refusal(`${BRANCH} moved while the batch was checked, nothing is landed: call this again`);
        git('-c', 'core.hooksPath=/dev/null', 'merge', '--quiet', '--ff-only', tip.merge);
        const at = journalStamp();
        let file = '';
        for (const { landing, merge: head } of chain) {
            appendJournalLine(join(mainCheckout(git), '.durable-state', 'journal.jsonl'), journalLine(landing, at));
            const { commit, objective, line, verdict } = landing;
            const check = `${verdictOf(record!)} in a batch${again} ${record!.at}`;
            file = writeNextNote(git, { at, commit, merge: head, objective, line, verdict, check });
        }
        const { checked } = JSON.parse(readFileSync(file, 'utf8')) as NextNote;
        const more = checked?.forMain ? '' : NOT_FOR_MAIN;
        const lacks = checked ? '' : `, but ${BRANCH} had no whole check before it: check.ts ${BRANCH}`;
        console.log(
            `landed ${chain.length} of ${batch.length} as ${tip.merge.slice(0, 9)} on ${BRANCH}; checked together, passed${again}${lacks}${more}`,
        );
        return left ? 1 : 0;
    }
}

const redFiles = (record: CheckRecord): string[] =>
    Object.keys(record.tests)
        .filter(f => record.tests[f] === 'fail' || record.tests[f] === 'died')
        .sort();

/** Those of `files` that `commit` has: a test that came later cannot be red in it. */
const filesAt = (git: Git, commit: string, files: readonly string[]): string[] =>
    git('ls-tree', '-r', '--name-only', commit, '--', ...files)
        .split('\n')
        .filter(Boolean);

/** The landing itself, while no other is on: from the first look at `next` to the note. */
function land(git: Git, landing: Landing, check: boolean): number {
    const { commit } = landing;
    const short = commit.slice(0, 9);
    const home = mainCheckout(git);
    const conflict = (what: string): number => {
        console.error(`land: not merged, ${BRANCH} is as it was: ${what}`);
        return 1;
    };
    const requireRoom = (): void => {
        if (git('merge-base', commit, BRANCH) === commit) throw new Refusal(`${short} is in ${BRANCH} already`);
        requireClean(git);
    };
    let trial: Trial | undefined;
    if (check) {
        requireRoom();
        const first = trialMerge(git, landing);
        if ('conflicts' in first) return conflict(first.conflicts);
        refuse(refusal(landing, checkOf(git, commit)));
        // that check can take long enough for `next` to have been moved by hand
        const merged = trialMerge(git, landing);
        if ('conflicts' in merged) return conflict(merged.conflicts);
        checkOf(git, merged.commit, '--first');
        trial = merged;
    }
    // read just before the merge, as another check may have written since
    const record = recordOf(git, commit);
    refuse(refusal(landing, record));
    if (trial) {
        const no = refusal({ ...landing, commit: trial.commit }, recordOf(git, trial.commit));
        if (no) throw new Refusal(`${short} passed, its merge with ${BRANCH} did not: ${no}`);
        if (git('rev-parse', BRANCH) !== trial.next)
            throw new Refusal(`${BRANCH} moved while the merge was checked, nothing is landed: call this again`);
    }
    requireRoom();
    const failed = merge(git, landing, trial);
    if (failed) return conflict(failed);
    const at = journalStamp();
    const head = git('rev-parse', 'HEAD');
    const journal = appendJournalLine(join(home, '.durable-state', 'journal.jsonl'), journalLine(landing, at));
    if (!check) console.log(journal);
    const file = writeNextNote(git, {
        at,
        commit,
        merge: head,
        objective: landing.objective,
        line: landing.line,
        verdict: landing.verdict,
        check: landing.unchecked === undefined ? `${verdictOf(record!)} ${record!.at}` : `none: ${landing.unchecked}`,
    });
    const { checked } = JSON.parse(readFileSync(file, 'utf8')) as NextNote;
    const more = checked?.forMain ? '' : NOT_FOR_MAIN;
    const landed = `landed ${short} as ${head.slice(0, 9)} on ${BRANCH}`;
    const again = `cd ${git('rev-parse', '--show-toplevel')} && bun conductor/tools/check.ts HEAD`;
    if (check) {
        const lacks = checked ? '' : `, but ${BRANCH} had no whole check before it: ${again}`;
        console.log(`${landed}; checked as merged, passed${lacks}${more}`);
    } else console.log(`${landed}; ${file}${checked ? '' : `\nnot checked as merged: ${again}`}`);
    return 0;
}

try {
    process.exitCode = main();
} catch (e) {
    if (!(e instanceof Refusal)) throw e;
    console.error(`land: refused: ${e.message}`);
    process.exitCode = 2;
}
