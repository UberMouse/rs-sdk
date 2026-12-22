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
/** A line with `{...}` parts as a pattern, any text in place of each; null for a line that is all fixed text. */
function pattern(line: string): RegExp | null {
    let re = patterns.get(line);
    if (re === undefined) {
        const source = line.split(/\{[^{}]*\}/).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        patterns.set(line, (re = source.length > 1 ? new RegExp(source.join('.{1,40}?')) : null));
    }
    return re;
}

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

/** Each page's lines, the longest first, so that one is never taken for a part of a longer one. */
const ordered = new WeakMap<JournalPage, { line: string; extra: JournalLine | null }[]>();
function linesOf(page: JournalPage): { line: string; extra: JournalLine | null }[] {
    let lines = ordered.get(page);
    if (!lines) {
        lines = [
            ...page.lines.map(line => ({ line, extra: null })),
            ...(page.sometimes ?? []).map(extra => ({ line: extra.line, extra })),
        ].sort((a, b) => b.line.length - a.line.length);
        ordered.set(page, lines);
    }
    return lines;
}

/** The page's flags if it can print `text`, else null: every fixed line is in it, and nothing is left over. */
function readPage(page: JournalPage, text: string): string[] | null {
    let left = text;
    const flags = new Set<string>();
    for (const { line, extra } of linesOf(page)) {
        const m = find(line, left);
        if (!m && !extra) return null;
        // A separator that no line holds, so two pieces never read as one line across the gap.
        if (m) left = `${left.slice(0, m.at)}\u0000${left.slice(m.at + m.length)}`;
        for (const f of (m ? extra?.shown : extra?.hidden) ?? []) flags.add(f);
    }
    return left.replaceAll('\u0000', '').trim() ? null : [...flags];
}

/** The stages of a quest whose journal shows `shown`. A stage the facts have no text for is always among them. */
export function readStage(
    { pages, unread = [] }: { pages: readonly JournalPage[]; unread?: readonly number[] },
    shown: string,
): StageReading {
    const text = journalText(shown);
    const stages = new Set<number>(unread);
    let flags: string[] | null = null;
    for (const page of pages) {
        const read = readPage(page, text);
        if (!read) continue;
        for (const s of page.stages) stages.add(s);
        flags = flags === null ? read : flags.filter(f => read.includes(f));
    }
    return { stages: [...stages].sort((a, b) => a - b), flags: (flags ?? []).sort() };
}
