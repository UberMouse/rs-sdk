// Puts a reviewed and checked commit into `next`: the merge, the journal line and the note of what `next` holds.
//
//   bun conductor/tools/land.ts <commit> --objective <name> --verdict "<what the review said>" [--line "<what goes in>"]
//       [--task <name> --field rounds=N --field found=N --field fixed=N --field deferred=N --field dropped=N]
//       [--check | --unchecked "<why>"]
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
// very merge when both passed. It prints one line. Had `next` moved by then, the commit is merged into what it is now, and
// the line says that this was not checked. A conflict shows before anything is run.
//
// Exit code: 0 landed, 1 conflict (nothing changed), 2 refused, a red check too.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { appendJournalLine, journalStamp } from '../lib/journal';
import { type CheckRecord, verdictOf } from './lib/check';
import { checksDir, commitOf, type Git, GitError, gitIn, mainCheckout, readRecord, stateOf } from './lib/check-store';
import { writeNextNote } from './lib/next-note';
import { journalLine, type Landing, mergeMessage, refusal, reviewFields } from './lib/land';

const BRANCH = 'next';

class Refusal extends Error {}

/** The worktree `next` is checked out in. */
function nextWorktree(git: Git): string {
    const entries = git('worktree', 'list', '--porcelain').split('\n\n');
    const entry = entries.find(e => e.split('\n').includes(`branch refs/heads/${BRANCH}`));
    const path = entry && /^worktree (.+)$/m.exec(entry)?.[1];
    if (!path || !existsSync(path)) throw new Refusal(`no worktree has the branch ${BRANCH}`);
    return path;
}

/** Merges, or takes a failed merge back whole and says why. */
function merge(git: Git, landing: Landing): string | null {
    try {
        git('-c', 'core.hooksPath=/dev/null', 'merge', '--no-ff', '-m', mergeMessage(landing), landing.commit);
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

/** The merge of the landing into `next` as a commit of its own that no branch has yet, or the files in conflict. */
function trialMerge(git: Git, landing: Landing): Trial | { conflicts: string } {
    const next = git('rev-parse', BRANCH);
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

/** Has check.ts answer for `commit`, which runs nothing when it is on record; the record. */
function checkOf(git: Git, commit: string, ...args: string[]): CheckRecord | undefined {
    const run = Bun.spawnSync([process.execPath, join(import.meta.dir, 'check.ts'), commit, '--apart', ...args], {
        cwd: git('rev-parse', '--show-toplevel'),
        stdout: 'pipe',
        stderr: 'pipe',
    });
    if (run.exitCode !== 0 && run.exitCode !== 1)
        throw new Refusal(`check.ts ${commit.slice(0, 9)} did not run: ${run.stderr.toString().trim()}`);
    return readRecord(checksDir(git), stateOf(git, commit).key);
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
        },
    });
    const here = gitIn(process.cwd());
    const git = gitIn(nextWorktree(here));
    const home = mainCheckout(git);
    if (values.note) {
        console.log(writeNextNote(git));
        return 0;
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
    const refuse = (no: string | null): void => {
        if (no) throw new Refusal(no);
    };
    const conflict = (what: string): number => {
        console.error(`land: not merged, ${BRANCH} is as it was: ${what}`);
        return 1;
    };
    const requireRoom = (): void => {
        if (git('merge-base', commit, BRANCH) === commit) throw new Refusal(`${ref} is in ${BRANCH} already`);
        if (git('status', '--porcelain', '--untracked-files=no'))
            throw new Refusal(`uncommitted changes in the worktree of ${BRANCH}`);
    };
    let record: CheckRecord | undefined;
    let checkedMerge: Trial | undefined;
    if (values.check) {
        // what no check can mend is told before one is run
        refuse(refusal({ ...landing, unchecked: 'not yet' }, undefined));
        requireRoom();
        const first = trialMerge(git, landing);
        if ('conflicts' in first) return conflict(first.conflicts);
        record = checkOf(git, commit);
        refuse(refusal(landing, record));
        // a check can take long enough for `next` to have moved
        const trial = trialMerge(git, landing);
        if ('conflicts' in trial) return conflict(trial.conflicts);
        const no = refusal({ ...landing, commit: trial.commit }, checkOf(git, trial.commit, '--first'));
        if (no) throw new Refusal(`${commit.slice(0, 9)} passed, its merge with ${BRANCH} did not: ${no}`);
        checkedMerge = trial;
    } else {
        record = readRecord(checksDir(git), stateOf(git, commit).key);
        refuse(refusal(landing, record));
    }
    requireRoom();

    const asChecked = checkedMerge !== undefined && git('rev-parse', BRANCH) === checkedMerge.next;
    if (asChecked) git('-c', 'core.hooksPath=/dev/null', 'merge', '--quiet', '--ff-only', checkedMerge!.commit);
    else {
        const failed = merge(git, landing);
        if (failed) return conflict(failed);
    }
    const at = journalStamp();
    const head = git('rev-parse', 'HEAD');
    const journal = appendJournalLine(join(home, '.durable-state', 'journal.jsonl'), journalLine(landing, at));
    if (!values.check) console.log(journal);
    const file = writeNextNote(git, {
        at,
        commit,
        merge: head,
        objective: landing.objective,
        line: landing.line,
        verdict: landing.verdict,
        check: landing.unchecked === undefined ? `${verdictOf(record!)} ${record!.at}` : `none: ${landing.unchecked}`,
    });
    const { checked } = JSON.parse(readFileSync(file, 'utf8')) as { checked: unknown };
    const landed = `landed ${commit.slice(0, 9)} as ${head.slice(0, 9)} on ${BRANCH}`;
    const again = `cd ${git('rev-parse', '--show-toplevel')} && bun conductor/tools/check.ts HEAD`;
    if (values.check) {
        const merged = asChecked
            ? checked
                ? 'checked as merged, passed'
                : `checked as merged, passed, but ${BRANCH} had no whole check before it: ${again}`
            : `NOT checked as merged, ${BRANCH} moved meanwhile: ${again}`;
        console.log(`${landed}; ${merged}`);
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
