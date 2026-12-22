// What the player reads when a step of the quest facts is made: the texts of the script block that writes the stage.
// Plans read their stage from such lines (`saidLine`), so a rehearsal that says nothing fails them wrongly.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONTENT } from '../../wiki/world/paths';
import { journalText } from '../../wiki/world/quest-facts/match';

const files = new Map<string, string[] | null>();
function linesOf(file: string): string[] | null {
    let lines = files.get(file);
    if (lines === undefined) {
        const path = join(CONTENT, 'scripts', file);
        files.set(file, (lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n') : null));
    }
    return lines;
}

/** A call that shows its text: `~chatnpc("<p,happy>Well met.")`, `~mesbox("...")`. */
const SAYS = /~(?:chat\w*|mesbox|objbox\w*|doubleobjbox)\((?:[^"]*?)"((?:[^"\\]|\\.)*)"/g;

/** A line that begins a script or a `case` of one. */
const starts = (l: string) => l.startsWith('[') || /^\s*case /.test(l);

/** The script text of the label a way jumps to at its end (`@label;`), or none. */
const jumped = (lines: string[], way: string): string => {
    const label = /^\s*@(\w+);\s*$/m.exec(way)?.[1];
    const at = label === undefined ? -1 : lines.findIndex(l => l.startsWith(`[label,${label}]`));
    if (at < 0) return '';
    const end = lines.findIndex((l, i) => i > at && l.startsWith('['));
    return lines.slice(at + 1, end < 0 ? undefined : end).join('\n');
};

/**
 * The dialog texts around `src` (`file:line`): of its script, and of its `case` only when it stands in one, then of the
 * label it goes on to. `before`: only those read before the line runs, which is all that a talk cut short there shows.
 */
export function heardAt(src: string, before = false): string[] {
    const m = /^(.+):(\d+)$/.exec(src);
    const lines = m && linesOf(m[1]!);
    if (!m || !lines) return [];
    let [from, to] = [Number(m[2]) - 1, Number(m[2])];
    // A `return` before the line ends a way that is not this one (a refusal).
    while (from > 0 && !starts(lines[from]!) && !/\breturn;/.test(lines[from - 1]!)) from--;
    if (before) to--;
    else while (to < lines.length && !starts(lines[to]!) && !/\breturn;/.test(lines[to - 1]!)) to++;
    const own = lines.slice(from, to).join('\n');
    const after = before ? '' : jumped(lines, lines.slice(Number(m[2]), to).join('\n'));
    return [...`${own}\n${after}`.matchAll(SAYS)].map(t => journalText(t[1]!.replace(/<[^>]*>/g, '')));
}

/** Whether the script file that makes the step takes its npc away (`npc_del`). */
export const npcLeaves = (src: string): boolean =>
    linesOf(src.replace(/:\d+$/, ''))?.some(l => /^\s*npc_del\b/.test(l)) ?? false;
