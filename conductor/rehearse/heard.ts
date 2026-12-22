// What the player reads when a step of the quest facts is made: the texts of the script block that writes the stage.
// Plans read their stage from such lines (`saidLine`), so a rehearsal that says nothing fails them wrongly.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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
const SAYS = /~\.?(?:chat\w*|mesbox|objbox\w*|doubleobjbox)\((?:[^"]*?)"((?:[^"\\]|\\.)*)"/g;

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

/** The lines of a block without the ways of each `if (test) { ... } else { ... }` that are not taken. */
function taken(lines: string[], untaken: (test: string) => boolean): string[] {
    const out: string[] = [];
    // Per open brace: whether its lines are read, and whether that `if` was the way taken.
    const open: { read: boolean; done: boolean }[] = [];
    for (const l of lines) {
        const closes = /^\s*\}/.test(l) ? open.pop() : undefined;
        const outer = open.every(o => o.read);
        const test = /\bif ?\((.*)\) ?\{\s*$/.exec(l)?.[1];
        const other = /\} ?else/.test(l);
        if (/\{\s*$/.test(l)) {
            const skip = test !== undefined ? untaken(test) : false;
            const sure = test !== undefined && untaken(`${test} = false`);
            open.push({ read: !(other && closes?.done) && !skip, done: (other && closes?.done) || sure });
        } else if (outer) out.push(l);
    }
    return out;
}

/** `[proc,x](int $stage)`: a proc that only writes the stage it is given. */
const SETTER = /^\[proc,(\w+)\]\(int \$\w+\)/;
/**
 * Where a step is made: `src`, or, when that is a proc many steps share, the line of the trigger's file that calls it
 * with the step's stage (a constant's name).
 */
export function madeAt(src: string, trigger: string | undefined, stage: string | undefined): string {
    const m = /^(.+):(\d+)$/.exec(src);
    const lines = m && linesOf(m[1]!);
    const proc = lines && SETTER.exec(lines.slice(0, Number(m[2])).findLast(l => l.startsWith('[')) ?? '')?.[1];
    const file = /\] (\S+):\d+$/.exec(trigger ?? '')?.[1];
    if (!proc || !file || !stage) return src;
    const all = linesOf(file) ?? [];
    const at = all.findIndex(l => l.includes(`~${proc}(^${stage})`));
    if (at >= 0) return `${file}:${at + 1}`;
    // A label that is handed the stage: `@soften($slot, ^mud_patch4)`.
    const label = all.flatMap(l => new RegExp(`@(\\w+)\\([^)]*\\^${stage}\\)`).exec(l)?.[1] ?? [])[0];
    const from = label === undefined ? -1 : all.findIndex(l => l.startsWith(`[label,${label}]`));
    const there = from < 0 ? -1 : all.findIndex((l, i) => i > from && l.includes(`~${proc}(`));
    return there < 0 ? src : `${file}:${there + 1}`;
}

/**
 * The dialog texts around `src` (`file:line`): of its script, and of its `case` only when it stands in one, then of the
 * label it goes on to.
 */
export function heardAt(src: string, untaken: (test: string) => boolean = () => false): string[] {
    const m = /^(.+):(\d+)$/.exec(src);
    const lines = m && linesOf(m[1]!);
    if (!m || !lines) return [];
    let [from, to] = [Number(m[2]) - 1, Number(m[2])];
    // A `return` before the line ends a way that is not this one (a refusal).
    while (from > 0 && !starts(lines[from]!) && !/\breturn;/.test(lines[from - 1]!)) from--;
    while (to < lines.length && !starts(lines[to]!) && !/\breturn;/.test(lines[to - 1]!)) to++;
    const own = [
        ...lines.slice(from, Number(m[2])),
        // Only what comes after the write can go two ways: the bot has just come past the rest.
        ...taken(lines.slice(Number(m[2]), to), untaken),
    ].join('\n');
    const after = jumped(lines, lines.slice(Number(m[2]), to).join('\n'));
    return [...`${own}\n${after}`.matchAll(SAYS)].map(t => journalText(t[1]!.replace(/<[^>]*>/g, '')));
}

/** Whether the script file that makes the step takes its npc away (`npc_del`). */
export const npcLeaves = (src: string): boolean =>
    linesOf(src.replace(/:\d+$/, ''))?.some(l => /^\s*npc_del\b/.test(l)) ?? false;

let talks: Map<string, string[]> | undefined;
/** Where the npc's own talk begins (`file:line`), in whatever file of the scripts. */
export function scriptOf(npc: string): string[] {
    if (!talks) {
        talks = new Map();
        const root = join(CONTENT, 'scripts');
        for (const f of new Bun.Glob('**/*.rs2').scanSync(root))
            for (const [i, l] of linesOf(f)!.entries()) {
                const who = /^\[opnpc1,(\w+)\]/.exec(l)?.[1];
                if (who) talks.set(who, [...(talks.get(who) ?? []), `${f}:${i + 2}`]);
            }
    }
    return talks.get(npc) ?? [];
}

/** Whether the script files of `srcs` hold a quoted text that matches each of `say`: answers the game asks for somewhere. */
export const asksFor = (srcs: readonly string[], say: readonly RegExp[]): boolean => {
    const scripts = new Set(srcs.map(s => s.replace(/:\d+$/, '')));
    const texts = [...scripts].flatMap(f =>
        (linesOf(f) ?? []).flatMap(l => [...l.matchAll(/"([^"]*)"/g)].map(m => m[1]!)),
    );
    return say.every(r => texts.some(t => r.test(t)));
};

/** The items an npc's death script puts on the ground, whatever its drop table says (a key only the quest wants). */
const deathDrops = new Map<string, string[]>();
export function dropsAtDeath(npc: string, srcs: readonly string[]): string[] {
    let drops = deathDrops.get(npc);
    if (drops) return drops;
    drops = [];
    const dirs = new Set(srcs.map(s => s.replace(/\/[^/]*$/, '')));
    for (const dir of dirs) {
        // Those are the tables themselves, a roll and no certain drop.
        if (dir.startsWith('drop tables')) continue;
        const path = join(CONTENT, 'scripts', dir);
        for (const f of existsSync(path) ? readdirSync(path) : []) {
            const lines = f.endsWith('.rs2') ? (linesOf(`${dir}/${f}`) ?? []) : [];
            const at = lines.findIndex(l => l.startsWith(`[ai_queue3,${npc}]`));
            if (at < 0) continue;
            const end = lines.findIndex((l, i) => i > at && l.startsWith('['));
            const body = lines.slice(at + 1, end < 0 ? undefined : end).join('\n');
            drops.push(...[...body.matchAll(/obj_add\(npc_coord, (\w+)[,)]/g)].map(m => m[1]!));
        }
    }
    deathDrops.set(npc, drops);
    return drops;
}
