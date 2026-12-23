// Puts a reviewed and checked commit into `next`: the merge, the journal line and the note of what `next` holds.
//
//   bun conductor/tools/land.ts <commit> --objective <name> --verdict "<what the review said>" [--line "<what goes in>"]
//       [--task <name> --field rounds=N --field found=N --field fixed=N --field deferred=N --field dropped=N]
//       [--unchecked "<why>"]
//   bun conductor/tools/land.ts --note       write the note again (after next was changed by hand)
//
// It works in the worktree that has the branch `next`, from wherever it is called. Refused: no verdict, no passed whole
// check of the commit (tools/check.ts) unless --unchecked says why, a commit that is in already, or uncommitted changes
// there. A conflict is taken back whole and its files are named. `--line` is the commit's own subject if left out.
// With the review's numbers the journal gets a review line, without them an author line. The note is
// .durable-state/next.json of the main checkout: the hash, what went in, what is checked. Never touches another
// branch, never pushes and deletes nothing.
//
// Exit code: 0 landed, 1 conflict (nothing changed), 2 refused.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { appendJournalLine, journalStamp } from '../lib/journal';
import { verdictOf } from './lib/check';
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
    const record = readRecord(checksDir(git), stateOf(git, commit).key);
    const no = refusal(landing, record);
    if (no) throw new Refusal(no);
    if (git('merge-base', commit, BRANCH) === commit) throw new Refusal(`${ref} is in ${BRANCH} already`);
    if (git('status', '--porcelain', '--untracked-files=no'))
        throw new Refusal(`uncommitted changes in the worktree of ${BRANCH}`);

    const failed = merge(git, landing);
    if (failed) {
        console.error(`land: not merged, ${BRANCH} is as it was: ${failed}`);
        return 1;
    }
    const at = journalStamp();
    const head = git('rev-parse', 'HEAD');
    console.log(appendJournalLine(join(home, '.durable-state', 'journal.jsonl'), journalLine(landing, at)));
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
    console.log(
        `landed ${commit.slice(0, 9)} as ${head.slice(0, 9)} on ${BRANCH}; ${file}` +
            (checked
                ? ''
                : `\nnot checked as merged: cd ${git('rev-parse', '--show-toplevel')} && bun conductor/tools/check.ts HEAD`),
    );
    return 0;
}

try {
    process.exitCode = main();
} catch (e) {
    if (!(e instanceof Refusal)) throw e;
    console.error(`land: refused: ${e.message}`);
    process.exitCode = 2;
}
