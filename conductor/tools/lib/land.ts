// The deciding half of tools/land.ts: whether a commit may go into `next`, the merge message, the journal line and the
// note of what `next` holds. Nothing here runs git or writes a file.
import type { JournalLine } from '../../lib/journal';
import { type CheckRecord, hasFailed, openFiles, stoppedEarly, verdictOf } from './check';
import { type LegsRecord, legsLacking } from './legs-record';

export const REVIEW_FIELDS = ['rounds', 'found', 'fixed', 'deferred', 'dropped'] as const;
export type ReviewFields = Record<(typeof REVIEW_FIELDS)[number], number>;

export interface Landing {
    commit: string;
    objective: string;
    verdict: string;
    /** What went in, in one line: the merge message and the note's line. */
    line: string;
    task?: string;
    review?: ReviewFields;
    /** Why it goes in without a passed check of its own. */
    unchecked?: string;
}

/** The review numbers of `--field` arguments; a string when they are not all there, each once and a number. */
export function reviewFields(given: readonly string[]): ReviewFields | undefined | string {
    if (!given.length) return undefined;
    const out: Partial<ReviewFields> = {};
    for (const field of given) {
        const [, key, value] = /^(\w+)=(\d+)$/.exec(field) ?? [];
        const name = REVIEW_FIELDS.find(f => f === key);
        if (!name) return `--field ${field}: want ${REVIEW_FIELDS.join(', ')}, each =<number>`;
        out[name] = Number(value);
    }
    const lacking = REVIEW_FIELDS.filter(f => out[f] === undefined);
    return lacking.length
        ? `a review line also needs ${lacking.map(f => `--field ${f}=<number>`).join(' ')}`
        : (out as ReviewFields);
}

/** Why `landing` may not go in, or null. */
export function refusal(landing: Landing, record: CheckRecord | undefined): string | null {
    const short = landing.commit.slice(0, 9);
    if (!landing.objective.trim()) return '--objective is missing';
    if (!landing.verdict.trim()) return `no review verdict for ${short}: --verdict "<text>"`;
    if (landing.review && !landing.task) return 'the numbers of a review need --task <name> beside them';
    if (landing.unchecked !== undefined) return landing.unchecked.trim() ? null : '--unchecked needs the reason';
    const run = `land it with --check, run check.ts ${short}, or --unchecked "<why>" for a batch that is checked together afterwards`;
    if (!record) return `no check on record for ${short}: ${run}`;
    if (hasFailed(record)) {
        const names = record.failures.slice(0, 3).map(f => `${f.file} > ${f.name}`);
        return `the check of ${short} failed${names.length ? ` (${names.join('; ')})` : ' (types or lint)'}: ${run}`;
    }
    const open = openFiles(record);
    if (open.length) return `no server answered for ${open.join(', ')} of ${short}: ${run}`;
    if (record.base === undefined) return `only single files of ${short} were run: ${run}`;
    return null;
}

export interface ForMain {
    commit: string;
    check: CheckRecord | undefined;
    legs: LegsRecord | undefined;
    /** The instruction files (CLAUDE.md, AGENTS.md) that differ from those of `main`. */
    docs: readonly string[];
    /** What the person agreed to of those (`--with-docs`). */
    withDocs?: string;
}

/** All that `commit` lacks to become `main`; nothing when it may. */
export function lackingForMain({ commit, check, legs, docs, withDocs }: ForMain): string[] {
    const short = commit.slice(0, 9);
    const out: string[] = [];
    const whole = `check.ts ${short} --full-routes --again`;
    // a record is of a state of the files, which another commit may share: only one that names this commit is its own
    if (!check?.commits.includes(commit)) out.push(`no check on record for ${short}: ${whole}`);
    else {
        // red files that ran again on this commit have their later answer in this same record
        const red = Object.keys(check.tests).filter(f => check.tests[f] === 'fail' || check.tests[f] === 'died');
        const again = red.length ? ` (${red.join(', ')}; once mended: check.ts ${short} --again --files <those>)` : '';
        if (hasFailed(check)) out.push(`the check of ${short} is red: ${verdictOf(check)}${again}`);
        const open = openFiles(check);
        if (open.length) out.push(`no server answered for ${open.join(', ')} of ${short}`);
        if (!check.full || check.base === undefined)
            out.push(`the check of ${short} is not one with full routes: ${whole}`);
    }
    out.push(...legsLacking(commit, legs));
    if (docs.length && withDocs === undefined)
        out.push(`${docs.join(', ')} changed against main: --with-docs "<what the person agreed to>"`);
    if (withDocs !== undefined && !withDocs.trim()) out.push('--with-docs needs what the person agreed to');
    return out;
}

/** The landings of a batch file, one JSON object a line; a string when a line is not one. */
export function batchOf(text: string): Landing[] | string {
    const out: Landing[] = [];
    for (const [i, row] of text.split('\n').entries()) {
        if (!row.trim()) continue;
        let given: Record<string, unknown>;
        try {
            given = JSON.parse(row) as Record<string, unknown>;
        } catch {
            return `line ${i + 1} is no JSON`;
        }
        const { commit, objective, verdict, line, ...more } = given;
        const known = [commit, objective, verdict, line].every(v => typeof v === 'string' && v.trim() !== '');
        if (!known || Object.keys(more).length)
            return `line ${i + 1}: want {"commit", "objective", "verdict", "line"}, each a text, and nothing else`;
        out.push({ commit, objective, verdict, line } as Landing);
    }
    return out.length ? out : 'no landing in it';
}

/** The first of 1..n that is red, when n is known to be: by halves, so `red` is asked some log2(n) times. */
export function firstRed(n: number, red: (i: number) => boolean): number {
    let [low, high] = [0, n];
    while (high - low > 1) {
        const mid = (low + high) >> 1;
        if (red(mid)) high = mid;
        else low = mid;
    }
    return high;
}

const TRAILER = 'Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>';

export const mergeMessage = (l: Landing): string => `merge: ${l.line} (${l.objective})\n\n${TRAILER}\n`;

/** The journal's line, as tools/journal.ts writes one: a review with its numbers, else the author's. */
export function journalLine(l: Landing, at: string): JournalLine {
    return {
        at,
        kind: l.review ? 'review' : 'author',
        objective: l.objective,
        verdict: `landed: ${l.verdict}`,
        ...(l.task !== undefined && { task: l.task }),
        commit: l.commit.slice(0, 9),
        ...l.review,
        ...(l.unchecked !== undefined && { unchecked: l.unchecked }),
    };
}

/** One landing, as the note has it. */
export interface Landed {
    at: string;
    commit: string;
    merge: string;
    objective: string;
    line: string;
    verdict: string;
    /** When its own check passed, or why there was none. */
    check: string;
}

/** `.durable-state/next.json`: what `next` is. */
export interface NextNote {
    next: string;
    at: string;
    /** The check of `next` itself, on these very files; null until one is made. */
    checked: {
        at: string;
        passed: boolean;
        failures: string[];
        /** Enough for a new `main`. */ forMain: boolean;
    } | null;
    /** The newest commit of `next` that passed a whole check, and the merges since. */
    lastGood: { commit: string; at: string } | null;
    uncheckedSince: string[];
    /** Newest first. */
    landed: Landed[];
}

const KEPT = 60;

export interface NextFacts {
    next: string;
    at: string;
    /** `next` and its first-parent ancestors, newest first. */
    line: readonly string[];
    records: readonly CheckRecord[];
}

/** The note for `next` as it stands: what `old` tells of landings, `now` put to them, and the checks on record. */
export function nextNote(old: NextNote | undefined, facts: NextFacts, now?: Landed): NextNote {
    const whole = facts.records.filter(r => r.base !== undefined && r.grounded);
    const of = (commit: string) => whole.find(r => r.commits.includes(commit));
    // types and lint are red whatever it was compared with
    const own = of(facts.next) ?? facts.records.find(r => r.commits.includes(facts.next) && stoppedEarly(r));
    const good = facts.line.findIndex(c => {
        const record = of(c);
        return record !== undefined && !hasFailed(record);
    });
    const landed = [...(now ? [now] : []), ...(old?.landed ?? [])].slice(0, KEPT);
    const since = good < 0 ? facts.line : facts.line.slice(0, good);
    return {
        next: facts.next,
        at: facts.at,
        checked: own
            ? {
                  at: own.at,
                  passed: !hasFailed(own),
                  failures: own.failures.map(f => `${f.file} > ${f.name}`),
                  forMain: own.full === true && !hasFailed(own),
              }
            : null,
        lastGood: good < 0 ? null : { commit: facts.line[good]!, at: of(facts.line[good]!)!.at },
        uncheckedSince: landed.filter(l => since.includes(l.merge)).map(l => `${l.merge.slice(0, 9)} ${l.line}`),
        landed,
    };
}
