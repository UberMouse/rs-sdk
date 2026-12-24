// The drop rows the npc pages list, read from the `if ($random < n)` ladders of `drop tables/scripts/*.rs2` as text.
// It is a reading for people: what the combat model rates kills by is sources/droptables.ts, which runs the scripts.
import { cmp } from './world/util';

const DIR = 'drop tables/scripts/';
/** Their tables are shared ones other tables call by name. */
const SHARED: ReadonlySet<string> = new Set(['shared_droptables.rs2', 'drop_table.rs2']);
/** What a ladder rolls against when no `random(<n>)` before it says. */
const DEFAULT_DENOMINATOR = 128;
/** The most lines of a ladder's branch that are read. */
const BRANCH_LINES = 15;

export interface DropRow {
    /** The obj's config name, or `~<proc>` for a shared table. */
    obj: string;
    /** `1`, `2-12`, or the script's expression. */
    quantity: string;
    numerator: number;
    denominator: number;
    membersOnly: boolean;
}

export interface DropTable {
    rows: DropRow[];
    /** What every kill drops beside the npc's `death_drop`. */
    always: { obj: string; quantity: number }[];
    clue: 'easy' | 'medium' | 'hard' | undefined;
}

/**
 * The table each `[ai_queue3,<npc or _category>]` trigger rolls: its own body's, or the label's it jumps to. Of two
 * tables for one trigger the first counts.
 */
export function readDropRows(scripts: readonly [file: string, text: string][]): Map<string, DropTable> {
    // By label, which the tables of several files share: the first file's stands.
    const tables = new Map<string, { table: DropTable; triggers: string[] }>();
    for (const [file, text] of [...scripts].sort(([a], [b]) => cmp(a, b))) {
        if (!file.startsWith(DIR) || SHARED.has(file.slice(DIR.length))) continue;
        const { triggers, labels } = parseDropFile(text);
        for (const [trigger, label] of triggers) {
            const table = labels.get(label);
            if (!table) continue;
            if (!tables.has(label)) tables.set(label, { table, triggers: [] });
            tables.get(label)!.triggers.push(trigger);
        }
    }
    const byTrigger = new Map<string, DropTable>();
    for (const { table, triggers } of tables.values())
        for (const t of triggers) if (!byTrigger.has(t)) byTrigger.set(t, table);
    return byTrigger;
}

function parseDropFile(text: string): { triggers: Map<string, string>; labels: Map<string, DropTable> } {
    const triggers = new Map<string, string>();
    const labels = new Map<string, DropTable>();
    const lines = text.split('\n').map(line => line.trim());
    let table: DropTable | undefined;
    let denominator = DEFAULT_DENOMINATOR;
    let reached = 0;
    const open = (label: string) => {
        table = { rows: [], always: [], clue: undefined };
        labels.set(label, table);
        denominator = DEFAULT_DENOMINATOR;
        reached = 0;
    };

    for (const [i, line] of lines.entries()) {
        if (!line || line.startsWith('//')) continue;
        const trigger = line.match(/^\[ai_queue3,([^\]]+)\]\s*(?:@(\w+)\s*;)?/);
        if (trigger) {
            const [, name, jump] = trigger;
            const label = jump ?? `own body of ${name}`;
            triggers.set(name!, label);
            if (!jump) open(label);
            continue;
        }
        const label = line.match(/^\[label,(\w+)\]/);
        if (label) {
            open(label[1]!);
            continue;
        }
        if (!table || line.includes('npc_param(death_drop)')) continue;

        // An easy clue wins over the others, else the first one named.
        const clue = line.match(/trail_(easy|medium|hard)cluedrop/)?.[1] as DropTable['clue'];
        if (clue && (clue === 'easy' || !table.clue)) table.clue = clue;

        const random = line.includes('def_int') && line.match(/random\((\d+)\)/);
        if (random) {
            denominator = Number(random[1]);
            reached = 0;
            continue;
        }

        // Before the ladder, and under no condition on the three lines above it.
        const always = !table.rows.length && line.match(/obj_add\(npc_coord,\s*([^,]+),\s*(\d+)/);
        if (always && !/\$(random|drop|rng)/.test(line)) {
            const above = lines.slice(Math.max(0, i - 3), i).join(' ');
            if (!/if \(|else if|random\(/.test(above)) {
                table.always.push({ obj: always[1]!.trim(), quantity: Number(always[2]) });
                continue;
            }
        }

        const threshold = line.match(/if\s*\(\s*\$\w+\s*<\s*(\d+)\s*\)/);
        if (!threshold) continue;
        const rest = lines.slice(i + 1, i + BRANCH_LINES);
        const end = rest.findIndex(l => l.startsWith('} else if') || l === '}');
        const branch = [line, ...(end < 0 ? rest : rest.slice(0, end))].join('\n');
        const odds = { numerator: Number(threshold[1]) - reached, denominator };
        reached = Number(threshold[1]);
        table.rows.push(...branchRows(branch).map(row => ({ ...row, ...odds })));
    }
    return { triggers, labels };
}

/** What one branch of a ladder adds; a `map_members` test in it splits members' drops from the free world's. */
function branchRows(branch: string): Pick<DropRow, 'obj' | 'quantity' | 'membersOnly'>[] {
    const test = branch.indexOf('map_members = ^true');
    if (test < 0) return [...objs(branch, false), ...sharedTables(branch, false)];
    const free = branch.indexOf('} else {', test);
    if (free < 0) return [...objs(branch, true), ...sharedTables(branch, true)];
    const members = branch.slice(test, free);
    return [...objs(members, true), ...sharedTables(members, true), ...objs(branch.slice(free), false)];
}

const objs = (code: string, membersOnly: boolean) =>
    [...code.matchAll(/obj_add\(npc_coord,\s*([^,)]+),\s*(.+?),\s*\^lootdrop_duration\)/g)]
        .map(m => ({ obj: m[1]!.trim(), quantity: quantityOf(m[2]!.trim()), membersOnly }))
        .filter(row => !row.obj.startsWith('~'));

const sharedTables = (code: string, membersOnly: boolean) =>
    [...code.matchAll(/obj_add\(npc_coord,\s*(~\w+),\s*\^lootdrop_duration\)/g)].map(m => ({
        obj: m[1]!,
        quantity: '1',
        membersOnly,
    }));

function quantityOf(code: string): string {
    const range = code.match(/~random_range\((\d+)\s*,\s*(\d+)\)/);
    if (range) return `${range[1]}-${range[2]}`;
    return code.match(/^\d+/)?.[0] ?? code;
}
