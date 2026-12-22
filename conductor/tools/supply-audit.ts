// What an account stocked and did not use: for every item over a bot's saves and recordings, what was got and by which
// run, what used it, what is still held, and the XP past level 99.
//
//   bun conductor/tools/supply-audit.ts <bot> [--root <checkout>] [--skip <regex of save file names>]
//
// The saves (<root>/conductor/runs/<bot>/saves/, in the order of the playtime stored in them) say how much: the change
// in bank + pack + worn from one save to the next. The recordings say who: each task run's inventory and XP change,
// banking and equipping left out. Where a window between saves holds a change no run recorded (ammunition fired from
// the quiver), it goes to the plan that ran longest there, marked `~`. An item's got is at least what the runs gained,
// so a stock bought and used between two saves is still counted. Runs after the last save are not counted.
// A run is placed between saves by its log file's modification time against the saves' own: run ids and event stamps
// follow the host's clock, which may run fast or jump. A copy of runs/<bot> must keep the times (`cp -a`).
//
// Lines are sorted by the ticks the unused rest took to get, where gathering or processing runs made the item (a
// product carries its inputs' ticks); the rest follow by the value of what is left.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { objInfo } from '../lib/packs';
import { loadResults } from '../lib/runs';
import { tickMsOf } from '../lib/tick-rate';
import { fail, parseCli } from '../lib/util';
import { MAX_XP } from '../lib/xp';
import { decodeSave, saveProgress } from './lib/saves';

export interface Snapshot {
    /** The file's modification time, which places the runs between saves. */
    at: number;
    playtime: number;
    /** Bank, pack and worn, by display name. */
    items: Record<string, number>;
    xp: Record<string, number>;
}

export interface Run {
    /** The log file's modification time: when the run ended. */
    at: number;
    task: string;
    /** The plan it was a phase of, else the task. */
    plan: string;
    ticks: number;
    /** Inventory change; empty for a run that only moved items about. */
    delta: Record<string, number>;
    xp: Record<string, number>;
}

export interface ItemRow {
    item: string;
    got: number;
    used: number;
    left: number;
    sources: Record<string, number>;
    users: Record<string, number>;
    lastUser?: string;
    /** Ticks what is left took to get, when a gathering or processing run made the item. */
    ticks?: number;
    value: number;
}

export interface Audit {
    items: ItemRow[];
    /** XP past level 99, by skill and then by who made it. */
    over: Record<string, Record<string, number>>;
}

/** Tasks whose ticks are the price of what they produce; a fight's or a trip's ticks are not the price of its loot. */
const PRODUCERS = new Set(
    'woodcutting mining fishing pick cooking fletching crafting smithing spinning spell-items items herblore fill essence-mine runecraft runecraft-loop'.split(
        ' ',
    ),
);

const add = (to: Record<string, number>, key: string, n: number) => (to[key] = (to[key] ?? 0) + n);
const sum = (of: Record<string, number>) => Object.values(of).reduce((a, b) => a + b, 0);
const source = (r: Run) => (r.task === r.plan ? r.task : `${r.task} in ${r.plan}`);

/** Ticks per unit of each item a producing run made. */
function unitTicks(runs: Run[]): Map<string, number> {
    const cost: Record<string, number> = {};
    const made: Record<string, number> = {};
    const unit = new Map<string, number>();
    for (const r of runs) {
        if (!PRODUCERS.has(r.task)) continue;
        const changes = Object.entries(r.delta);
        const produced = changes.reduce((n, [, d]) => n + Math.max(d, 0), 0);
        if (!produced) continue;
        const inputs = changes.reduce((n, [item, d]) => n + Math.max(-d, 0) * (unit.get(item) ?? 0), 0);
        for (const [item, d] of changes) {
            if (d <= 0) continue;
            add(cost, item, ((r.ticks + inputs) * d) / produced);
            add(made, item, d);
            unit.set(item, cost[item]! / made[item]!);
        }
    }
    return unit;
}

export function audit(saves: Snapshot[], runs: Run[], value: (item: string) => number): Audit {
    const ordered = [...saves].sort((a, b) => a.playtime - b.playtime || a.at - b.at);
    const inOrder = [...runs].sort((a, b) => a.at - b.at);
    const rows = new Map<string, ItemRow>();
    const over: Audit['over'] = {};
    let prev: Snapshot = { at: -Infinity, playtime: 0, items: {}, xp: {} };
    // A save older than the one before it (a touched file) closes an empty window.
    let from = -Infinity;
    for (const save of ordered) {
        const to = Math.max(from, save.at);
        const window = inOrder.filter(r => r.at > from && r.at <= to);
        const ticks: Record<string, number> = {};
        for (const r of window) add(ticks, r.plan, r.ticks);
        const longest = Object.entries(ticks).sort((a, b) => b[1] - a[1])[0]?.[0];
        const unrecorded = longest ? `~${longest}` : 'unrecorded';

        const names = new Set([...Object.keys(prev.items), ...Object.keys(save.items)]);
        for (const r of window) for (const item of Object.keys(r.delta)) names.add(item);
        for (const item of names) {
            const change = (save.items[item] ?? 0) - (prev.items[item] ?? 0);
            const gains: Record<string, number> = {};
            const uses: Record<string, number> = {};
            for (const r of window) {
                const d = r.delta[item] ?? 0;
                if (d > 0) add(gains, source(r), d);
                if (d < 0) add(uses, r.plan, -d);
            }
            const got = Math.max(change, sum(gains), 0);
            const used = got - change;
            if (!got && !used) continue;
            const row = rows.get(item) ?? { item, got: 0, used: 0, left: 0, sources: {}, users: {}, value: 0 };
            rows.set(item, row);
            row.got += got;
            row.used += used;
            for (const [who, n] of Object.entries(gains)) add(row.sources, who, n);
            if (got > sum(gains)) add(row.sources, unrecorded, got - sum(gains));
            if (!used) continue;
            const scale = Math.min(1, used / (sum(uses) || 1));
            for (const [who, n] of Object.entries(uses)) add(row.users, who, n * scale);
            const rest = used - sum(uses) * scale;
            if (rest > 0.5) add(row.users, unrecorded, rest);
            row.lastUser = Object.entries(uses).sort((a, b) => b[1] - a[1])[0]?.[0] ?? unrecorded;
        }

        for (const [skill, end] of Object.entries(save.xp)) {
            let xp = prev.xp[skill] ?? 0;
            const past = (next: number, who: string) => {
                const n = Math.max(next - MAX_XP, 0) - Math.max(xp - MAX_XP, 0);
                if (n > 0) add((over[skill] ??= {}), who, n);
                xp = Math.max(xp, next);
            };
            for (const r of window) if (r.xp[skill]) past(Math.min(xp + r.xp[skill]!, end), r.plan);
            past(end, unrecorded);
        }
        prev = save;
        from = to;
    }
    const unit = unitTicks(inOrder);
    for (const row of rows.values()) {
        row.left = prev.items[row.item] ?? 0;
        row.value = row.left * value(row.item);
        const t = unit.get(row.item);
        if (t !== undefined) row.ticks = row.left * t;
    }
    const rank = (r: ItemRow) => (!r.left ? 2 : r.ticks === undefined ? 1 : 0);
    const items = [...rows.values()].sort(
        (a, b) => rank(a) - rank(b) || (b.ticks ?? b.value) - (a.ticks ?? a.value) || a.item.localeCompare(b.item),
    );
    return { items, over };
}

const num = (n: number) => Math.round(n).toLocaleString('en-US');
const top = (of: Record<string, number>) => {
    const names = Object.entries(of)
        .sort((a, b) => b[1] - a[1])
        .map(([who]) => who);
    return names.length > 3 ? `${names.slice(0, 3).join(', ')}, +${names.length - 3}` : names.join(', ');
};

export function format({ items, over }: Audit): string[] {
    const lines = items.map(r => {
        const got = `got ${num(r.got)}${r.got ? ` (${top(r.sources)})` : ''}`;
        const used = r.used ? `used ${num(r.used)} (${top(r.users)})` : 'used 0';
        const left = `left ${num(r.left)} (${r.got ? Math.round((100 * r.left) / r.got) : 0}%)`;
        const cost = !r.left ? '' : r.ticks === undefined ? `, value ${num(r.value)}` : `, ${num(r.ticks)} ticks`;
        return `${r.item}: ${got}, ${used}, ${left}${cost}; ${r.lastUser ? `last used by ${r.lastUser}` : 'never used'}`;
    });
    for (const [skill, by] of Object.entries(over).sort((a, b) => sum(b[1]) - sum(a[1]))) {
        const parts = Object.entries(by)
            .sort((a, b) => b[1] - a[1])
            .map(([who, n]) => `${who} ${num(n)}`);
        lines.push(`XP past 99, ${skill}: ${num(sum(by))} (${parts.join(', ')})`);
    }
    return lines;
}

/** The obj config of a save's item: a note (`cert_x`) is its item. */
const objOf = (config: string) => objInfo(config.replace(/^cert_/, ''));

/** Saves a load or restore wrote around itself: not states the bot played through. */
const BACKUP = /Z-(pre-[a-z]+|loaded)\.sav$/;

function readSaves(dir: string, skip: RegExp | undefined, values: Map<string, number>): Snapshot[] {
    const files = readdirSync(dir).filter(f => f.endsWith('.sav') && !BACKUP.test(f) && !skip?.test(f));
    return files.map(file => {
        const bytes = new Uint8Array(readFileSync(join(dir, file)));
        const { inventory, worn, bank } = decodeSave(bytes);
        const items: Record<string, number> = {};
        for (const i of [...inventory, ...worn, ...bank]) {
            const obj = objOf(i.name);
            const name = obj?.name ?? i.name;
            add(items, name, i.count);
            values.set(name, obj?.cost ?? 1);
        }
        return { at: statSync(join(dir, file)).mtimeMs, items, ...saveProgress(bytes) };
    });
}

function readRuns(bot: string, root: string): Run[] {
    const runs: Run[] = [];
    for (const r of loadResults(bot, root).results) {
        if (/^(plan|route):/.test(r.task)) continue;
        const params = r.params as { equip?: unknown[]; unequip?: unknown[] } | undefined;
        const moves = r.task === 'bank' || (r.task === 'items' && !!(params?.equip?.length || params?.unequip?.length));
        const log = join(root, 'conductor/runs', bot, `${r.runId}.ndjson`);
        runs.push({
            at: existsSync(log) ? statSync(log).mtimeMs : r.t,
            task: r.task,
            plan: r.partOf?.replace(/^.*?Z-plan-/, '') ?? r.task,
            ticks: r.durationMs / (tickMsOf(r) ?? 400),
            delta: moves ? {} : (r.inventoryDelta ?? {}),
            xp: r.xpGained ?? {},
        });
    }
    return runs;
}

if (import.meta.main) {
    const usage = 'usage: bun conductor/tools/supply-audit.ts <bot> [--root <checkout>] [--skip <regex>]';
    const { values, positionals } = parseCli({ root: { type: 'string' }, skip: { type: 'string' } }, usage);
    const [bot] = positionals;
    if (!bot || positionals.length > 1) fail(usage, 2);
    const root = values.root === undefined ? REPO_ROOT : resolve(values.root);
    const prices = new Map<string, number>();
    const skip = values.skip === undefined ? undefined : new RegExp(values.skip);
    const saves = readSaves(join(root, 'conductor/runs', bot, 'saves'), skip, prices);
    if (!saves.length) fail(`no saves in ${join(root, 'conductor/runs', bot, 'saves')}`);
    console.log(format(audit(saves, readRuns(bot, root), item => prices.get(item) ?? 1)).join('\n'));
}
