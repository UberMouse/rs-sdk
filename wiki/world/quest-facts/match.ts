// Reads a quest's stage back from its journal's text: which stages could have printed it. No file access, so the bot
// (conductor/lib/quest-stage.ts) and the generator share it.
import type { JournalLine, JournalPage } from './types';

/** A journal text as it compares: colour tags out, lines joined, spaces collapsed. */
export const journalText = (s: string): string =>
    s
        .replace(/@[a-z0-9]{3}@/g, '')
        .replace(/\|/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

export interface StageReading {
    /** Every stage that can print the text, ascending; empty when none can (a text the facts do not know). */
    stages: number[];
    /** What else the text gives away on every reading of it (JournalLine.shown and hidden). */
    flags: string[];
}

const patterns = new Map<string, RegExp | null>();
/** A proc's text in front of fixed text (`{~ds_map_pieces()}The Duke ...`): none, or several lines of it. */
const LEADING_PROC = /^\{~[^{}]*\}(?=.)/;
/** Where readPage took a line with a proc's text in front, and what that text may be. */
const PREFIXED = '\u0001';
// oxlint-disable-next-line no-control-regex
const PROC_TEXT = /[^\u0000\u0001]{0,600}\u0001/g;

/**
 * What stands for one `{...}`: digits for a number, else any text. It never holds the `\u0000` readPage puts where
 * it took a line.
 */
function any(placeholder: string, first: boolean, last: boolean): string {
    if (placeholder.startsWith('{tostring(')) return '-?\\d+';
    // Nothing follows to stop a lazy match, so it takes all it may; never the mere space between two lines.
    if (last) return '[^\\u0000\\s][^\\u0000]{0,39}';
    if (first && placeholder.startsWith('{~')) return '[^\\u0000]{0,600}?';
    return '[^\\u0000]{1,40}?';
}

/** A line with `{...}` parts as a pattern; null for a line that is all fixed text. */
function pattern(line: string): RegExp | null {
    let re = patterns.get(line);
    if (re === undefined) {
        // Fixed text at the even places, placeholders at the odd ones.
        const parts = line.split(/(\{[^{}]*\})/);
        const source = parts.map((s, i) =>
            i % 2 ? any(s, i === 1 && !parts[0], i === parts.length - 2 && !parts.at(-1)) : escaped(s),
        );
        patterns.set(line, (re = parts.length > 1 ? new RegExp(source.join('')) : null));
    }
    return re;
}

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Where a script's line stands in a text, or null. */
function find(line: string, text: string): { at: number; length: number } | null {
    const re = pattern(line);
    if (re) {
        const m = text.match(re);
        return m && { at: m.index!, length: m[0].length };
    }
    const at = text.indexOf(line);
    return at < 0 ? null : { at, length: line.length };
}

/** Whether a text the game shows is the one a script line has (`{...}` standing for anything). */
export const sameText = (line: string, shown: string): boolean => {
    const text = journalText(shown);
    return find(journalText(line), text)?.length === text.length;
};

/** A line as readPage looks for it. */
interface Sought {
    line: string;
    extra: JournalLine | null;
    /** A proc's text stands in front of it: whatever is left there once every line is taken. */
    prefixed: boolean;
}

/** Whether a line ends in a value that takes all that follows, so the lines there must be taken first. */
const greedy = (line: string): boolean => /\{(?!tostring\()[^{}]*\}$/.test(line);

/**
 * Each page's lines, the longest first, so that one is never taken for a part of a longer one; the greedy ones after
 * all the others.
 */
const ordered = new WeakMap<JournalPage, Sought[]>();
function linesOf(page: JournalPage): Sought[] {
    let lines = ordered.get(page);
    if (!lines) {
        lines = [
            ...page.lines.map(line => ({ line, extra: null })),
            ...(page.sometimes ?? []).map(extra => ({ line: extra.line, extra })),
        ]
            .map(x => {
                const line = x.line.replace(LEADING_PROC, '');
                return { ...x, line, prefixed: line !== x.line };
            })
            .sort((a, b) => Number(greedy(a.line)) - Number(greedy(b.line)) || b.line.length - a.line.length);
        ordered.set(page, lines);
    }
    return lines;
}

/** Retries of one page: more optional lines share their words with others than any journal has. */
const RETRIES = 64;

/** `lines` with the `late` ones after the others, though before the greedy ones. */
const postponed = (lines: readonly Sought[], late: ReadonlySet<Sought>): readonly Sought[] =>
    late.size === 0
        ? lines
        : [...lines].sort(
              (a, b) => Number(greedy(a.line)) - Number(greedy(b.line)) || Number(late.has(a)) - Number(late.has(b)),
          );

/**
 * The page's flags if it can print `text`, else null: every fixed line is in it, and nothing is left over.
 *
 * The longest line first can be wrong where lines share words: of an optional one that ends "to the King to collect my
 * reward" and two that print "take it to the King" and "to collect my reward", the first is found in the text of the
 * others. So a page that does not fit is read again with an optional line that took another's words after the others.
 */
function readPage(page: JournalPage, text: string): string[] | null {
    const lines = linesOf(page);
    const tried = new Set<string>();
    const read = (late: ReadonlySet<Sought>): string[] | null => {
        const key = lines.map((l, i) => (late.has(l) ? i : '')).join(' ');
        if (tried.has(key) || tried.size > RETRIES) return null;
        tried.add(key);
        const { flags, thieves } = readOnce(postponed(lines, late), text);
        if (flags) return flags;
        for (const t of thieves) {
            const again = late.has(t) ? null : read(new Set([...late, t]));
            if (again) return again;
        }
        return null;
    };
    return read(new Set());
}

/** One reading of the lines in this order; `thieves`: the optional ones that took the words of a line not found after them. */
function readOnce(lines: readonly Sought[], text: string): { flags: string[] | null; thieves: Set<Sought> } {
    let left = text;
    const flags = new Set<string>();
    const thieves = new Set<Sought>();
    /** Each line taken, with the text as it was before. */
    const taken: { by: Sought; before: string }[] = [];
    for (const sought of lines) {
        const { line, extra, prefixed } = sought;
        const m = find(line, left);
        if (m) {
            taken.push({ by: sought, before: left });
            // A separator that no line holds, so two pieces never read as one line across the gap.
            left = `${left.slice(0, m.at)}${prefixed ? PREFIXED : ''}\u0000${left.slice(m.at + m.length)}`;
        } else {
            const by = taken.findLast(t => find(line, t.before))?.by;
            if (by?.extra) thieves.add(by);
            if (!extra) return { flags: null, thieves };
        }
        for (const f of (m ? extra?.shown : extra?.hidden) ?? []) flags.add(f);
    }
    const over = left.replace(PROC_TEXT, '').replaceAll('\u0000', '');
    return { flags: over.trim() ? null : [...flags], thieves };
}

/**
 * The stages of a quest whose journal shows `shown`; none when no page can print it. A stage the facts have no text
 * for (`unread`) is among them whenever some page can.
 */
export function readStage(
    { pages, unread = [] }: { pages: readonly JournalPage[]; unread?: readonly number[] },
    shown: string,
): StageReading {
    const text = journalText(shown);
    const stages = new Set<number>();
    let flags: string[] | null = null;
    for (const page of pages) {
        const read = readPage(page, text);
        if (!read) continue;
        for (const s of page.stages) stages.add(s);
        flags = flags === null ? read : flags.filter(f => read.includes(f));
    }
    if (flags === null) return { stages: [], flags: [] };
    return { stages: [...new Set([...stages, ...unread])].sort((a, b) => a - b), flags: flags.sort() };
}
