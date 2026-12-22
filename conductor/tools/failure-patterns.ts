// Which coding habits stop runs, and whether each one is fading: stops, lost ticks and stops per 100k ticks per
// habit, over every account's run logs, then the code sites today that still have a habit.
//
//   bun conductor/tools/failure-patterns.ts [--since <ISO>] [--against <ISO>] [--root <checkout>]
//
// The window is from `--since` (default: everything); it is compared with [--against, --since), or with everything
// before `--since`. The retrospective runs it with `--since <last retro> --against <the one before>`.
//
// A habit is the run's `code` where one names it, else the first rule its reason matches (logs from before the codes).
// Killed runs and bad params are no habit. Lost ticks are a stopped run's ticks when it gained no XP, plus the wall
// time to the bot's next run (capped at 30 minutes, as 400 ms ticks). Top-level runs only, except `phase fails`.
// Logs: <root>/conductor/runs, its worktrees' and .durable-state/worktree-runs; integration bots (`it*`) left out.
// The site counts are this checkout's code, whatever `--root` says.
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { isPlan } from '../lib/plan';
import { planWarnings } from '../lib/plan-warnings';
import { errMessage, fail, parseCli } from '../lib/util';

export const HABITS = [
    'under attack',
    'assumed account',
    'quest stage',
    'reach',
    'effect evidence',
    'quiet end',
    'no-progress loop',
    'low hp',
    'other',
] as const;
export type Habit = (typeof HABITS)[number];

/** Codes that name their habit; `null` is left out. A generic code (`preflight`) is decided by the reason. */
const CODES: Record<string, Habit | null> = {
    'under-attack': 'under attack',
    'invalid-params': null,
    'plan-requires': 'assumed account',
    'plan-needs': 'assumed account',
    'plan-kit': 'assumed account',
    'no-phase': 'quiet end',
};

/** For reasons without such a code; the first match wins. */
const RULES: [Habit | null, RegExp][] = [
    [null, /killed by SIG|client stopped|disconnect/],
    [
        'under attack',
        /in combat at \(|handle the attacker|still in combat|attacked while|interrupt:under-attack|^attacked|: attacked/,
    ],
    [
        'assumed account',
        /nothing to do in|plan requires|preflight: (no |.* needs|nothing named|cannot|.* is in the Wilderness)|no coins|coins left|no prayer points|bank holds|plan needs|neither worn nor|no pickaxe|no bank a walk|no bank in view|cannot equip|not in inventory|inventory (is )?full|no-inventory-space|free (inventory )?slots|out of |no-food limit|no food\b|cannot buy|not enough|do not have|You need|need .* level|not held|members-only food|without a|requires a task/,
    ],
    ['quest stage', /choice came after|no wanted option|refuses a new task|no dialog|no-dialog|dialog did not/],
    [
        'reach',
        /no free reachable|no reachable|unreachable|No connector|No path|no waypoints|cant-reach|Cannot reach|area depleted|can't walk|can't travel|cannot walk|Stuck at|walks in a row|no \/\^?\S+ \/i option|option on|not found/,
    ],
    [
        'effect evidence',
        /no-effect|showed no effect|no effect|Timeout using|Failed to click|partial-fill|timeout, got|server discarded|did not|never|refused|rejected/,
    ],
    ['quiet end', /nothing left to do|plan until not met/],
    ['no-progress loop', /make no progress/],
    [null, /invalid params/],
    ['low hp', /low-hp|died|death|hp \d+\/\d+/],
];

export interface Run {
    bot: string;
    plan: boolean;
    /** Ms since the epoch, from the log's name. */
    start: number;
    status: string;
    reason: string;
    code?: string;
    durationMs: number;
    ticks: number;
    xp: number;
    partOf?: string;
}

/** The habit that stopped `r`; undefined for a run that did not stop (or is left out). */
export function habitOf(r: Run): Habit | undefined {
    // A plan that ran out of things to do short of its `until` stopped too, though it says done.
    const quiet = r.plan && /^no phase applies|^nothing left to do.*; plan until not met/s.test(r.reason);
    if (r.status === 'noresult' || (r.status === 'done' && !quiet)) return undefined;
    const byCode = r.code !== undefined && Object.hasOwn(CODES, r.code) ? CODES[r.code] : undefined;
    if (byCode !== undefined) return byCode ?? undefined;
    if (quiet || r.reason.includes('no phase applies')) return 'quiet end';
    const rule = RULES.find(([, re]) => re.test(r.reason));
    return rule ? (rule[0] ?? undefined) : 'other';
}

export interface Tally {
    stops: number;
    lost: number;
    phaseFails: number;
}
export interface Window {
    runs: number;
    /** Game ticks of all top-level runs: the denominator of the per-100k rate. */
    ticks: number;
    habits: Record<Habit, Tally>;
}

/** Wall 400 ms ticks from each top-level run's end to the same bot's next start, at most 30 minutes. */
function gaps(runs: readonly Run[]): Map<Run, number> {
    const top = runs.filter(r => r.partOf === undefined).sort((a, b) => a.start - b.start);
    const last = new Map<string, Run>();
    const out = new Map<Run, number>();
    for (const r of top) {
        const before = last.get(r.bot);
        if (before) {
            const gap = r.start - before.start - before.durationMs;
            out.set(before, Math.round(Math.max(0, Math.min(gap, 30 * 60_000)) / 400));
        }
        last.set(r.bot, r);
    }
    return out;
}

/** The habits of the runs starting in [from, to). */
export function tallyWindow(runs: readonly Run[], from = -Infinity, to = Infinity): Window {
    const gap = gaps(runs);
    const habits = Object.fromEntries(HABITS.map(h => [h, { stops: 0, lost: 0, phaseFails: 0 }]));
    const out: Window = { runs: 0, ticks: 0, habits: habits as Window['habits'] };
    for (const r of runs) {
        if (r.start < from || r.start >= to) continue;
        out.runs++;
        if (r.partOf === undefined) out.ticks += r.ticks;
        const habit = habitOf(r);
        if (!habit) continue;
        const t = out.habits[habit];
        if (r.partOf !== undefined) t.phaseFails++;
        else {
            t.stops++;
            t.lost += (r.xp ? 0 : r.ticks) + (gap.get(r) ?? 0);
        }
    }
    return out;
}

const per100k = (t: Tally, w: Window) => (w.ticks ? (t.stops * 1e5) / w.ticks : 0);

export function formatPatterns(now: Window, before?: Window): string[] {
    const head = (name: string, w: Window) => `${name}: ${w.runs} runs, ${w.ticks} top-level ticks`;
    const cells = (t: Tally, w: Window) =>
        [t.stops, t.lost, per100k(t, w).toFixed(1), t.phaseFails].map(v => String(v).padStart(8)).join('');
    const columns = ['stops', 'lost', '/100k', 'phases'].map(c => c.padStart(8)).join('');
    const lines = [head('window', now), ...(before ? [head('against', before)] : [])];
    lines.push(`${'habit'.padEnd(18)}${columns}${before ? `  | against${columns.slice(9)}  | /100k change` : ''}`);
    const worst = [...HABITS].sort((a, b) => now.habits[b].stops - now.habits[a].stops);
    for (const h of worst) {
        let line = h.padEnd(18) + cells(now.habits[h], now);
        if (before) {
            const change = per100k(now.habits[h], now) - per100k(before.habits[h], before);
            line += `  |${cells(before.habits[h], before)}  | ${change > 0 ? '+' : ''}${change.toFixed(1)}`;
        }
        lines.push(line);
    }
    return lines;
}

/** The last `result` event of a log, reading only as much of its tail as that takes (at most 8 MB). */
export function tailResult(file: string): Record<string, unknown> | undefined {
    const fd = openSync(file, 'r');
    try {
        const size = fstatSync(fd).size;
        for (let n = 1 << 18; ; n *= 4) {
            const bytes = Buffer.alloc(Math.min(n, size));
            readSync(fd, bytes, 0, bytes.length, size - bytes.length);
            const i = bytes.lastIndexOf('"type":"result"');
            const start = i < 0 ? -1 : bytes.lastIndexOf('\n', i);
            if (i >= 0 && (start >= 0 || bytes.length === size)) {
                const end = bytes.indexOf('\n', i);
                try {
                    return JSON.parse(bytes.toString('utf8', start + 1, end < 0 ? bytes.length : end));
                } catch {
                    return undefined;
                }
            }
            if (bytes.length === size || n >= 1 << 23) return undefined;
        }
    } finally {
        closeSync(fd);
    }
}

const LOG_NAME = /^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z-(plan-)?[a-z0-9-]+\.ndjson$/;

/** The directories in `dir`; none when it is not there. */
const dirsIn = (dir: string) =>
    existsSync(dir)
        ? readdirSync(dir)
              .map(name => join(dir, name))
              .filter(d => statSync(d).isDirectory())
        : [];

/** Every account's runs under `root`, a log copied between checkouts counted once. */
export function loadRuns(root: string): Run[] {
    // Each holds a directory per bot; an archived worktree's runs are <worktree>/<bot>/.
    const runDirs = [
        join(root, 'conductor/runs'),
        ...dirsIn(join(root, '.claude/worktrees')).map(d => join(d, 'conductor/runs')),
        ...dirsIn(join(root, '.durable-state/worktree-runs')),
    ];
    const seen = new Set<string>();
    const runs: Run[] = [];
    for (const dir of runDirs.flatMap(dirsIn)) {
        const bot = dir.slice(dir.lastIndexOf('/') + 1);
        if (/^it[0-9a-z]{10}$/.test(bot)) continue;
        for (const name of readdirSync(dir)) {
            const m = LOG_NAME.exec(name);
            if (!m || seen.has(`${bot}/${name}`)) continue;
            seen.add(`${bot}/${name}`);
            const start = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`);
            const res = tailResult(join(dir, name)) as
                | (Partial<Run> & { tickMs?: number; xpGained?: Record<string, number> })
                | undefined;
            // Logs from before `tickMs`: 400 ms until the local server went to 200 ms.
            const tickMs = res?.tickMs ?? (start < Date.parse('2026-12-20T05:00Z') ? 400 : 200);
            const durationMs = res?.durationMs ?? 0;
            runs.push({
                bot,
                plan: !!m[6],
                start,
                status: res ? String(res.status) : 'noresult',
                reason: res?.reason ?? '',
                ...(res?.code !== undefined && { code: res.code }),
                ...(res?.partOf !== undefined && !m[6] && { partOf: res.partOf }),
                durationMs,
                ticks: Math.round(durationMs / tickMs),
                xp: Object.values(res?.xpGained ?? {}).reduce((a, b) => a + b, 0),
            });
        }
    }
    return runs;
}

/** Lines of the .ts files of `dir` matching `re`. */
function sites(dir: string, re: RegExp, skip: readonly string[] = []): number {
    let n = 0;
    for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
        if (!name.endsWith('.ts') || skip.some(s => name.endsWith(s))) continue;
        n += readFileSync(join(dir, name), 'utf8')
            .split('\n')
            .filter(l => re.test(l)).length;
    }
    return n;
}

/** How many places in today's code still have a habit that is counted in code rather than in runs. */
export async function codeSites(root: string = REPO_ROOT): Promise<string[]> {
    const plans = join(root, 'conductor/plans');
    let settle = 0;
    let warned = 0;
    let warnings = 0;
    const unread: string[] = [];
    for (const name of readdirSync(plans).filter(f => f.endsWith('.ts'))) {
        try {
            const def = ((await import(join(plans, name))) as { default?: unknown }).default;
            if (!isPlan(def)) continue;
            settle += def.phases.filter(p => /settle|flee|calm|shake|disengage/i.test(p.name)).length;
            const n = planWarnings(def, readFileSync(join(plans, name), 'utf8')).filter(w =>
                /^(assumed-items|kit-assumed):/.test(w),
            ).length;
            warnings += n;
            if (n) warned++;
        } catch (e) {
            unread.push(`${name} (${errMessage(e)})`);
        }
    }
    const optIns = sites(
        join(root, 'conductor/tasks'),
        /^\s+(startInCombat|keepsFight|keepsFightFor|handsOver)\b.*[:(]/,
    );
    const dialog = sites(plans, /saidLine\(|saidPage\(|heard(Page)?\(/, ['view.ts', 'quest-steps.ts']);
    return [
        `settle/flee phases in plans: ${settle}`,
        `tasks' under-attack opt-ins: ${optIns}`,
        `dialog-history predicates in plans: ${dialog}`,
        `plans with supply warnings: ${warned} (${warnings} warnings)`,
        ...(unread.length ? [`plans not counted, could not load: ${unread.join(', ')}`] : []),
    ];
}

if (import.meta.main) {
    const usage =
        'usage: bun conductor/tools/failure-patterns.ts [--since <ISO>] [--against <ISO>] [--root <checkout>]';
    const { values, positionals } = parseCli(
        { since: { type: 'string' }, against: { type: 'string' }, root: { type: 'string' } },
        usage,
    );
    if (positionals.length) fail(usage, 2);
    const time = (flag: 'since' | 'against') => {
        const text = values[flag];
        const t = text === undefined ? undefined : Date.parse(text);
        if (Number.isNaN(t)) fail(`bad --${flag} "${text}": expected an ISO time`, 2);
        return t;
    };
    const since = time('since');
    const against = time('against');
    if (against !== undefined && !(since !== undefined && against < since)) {
        fail(`--against needs a later --since\n${usage}`, 2);
    }
    const root = values.root === undefined ? REPO_ROOT : resolve(values.root);
    const runs = loadRuns(root);
    // A table of zeros would read as "nothing stopped".
    if (!runs.length) fail(`no run logs under ${root}`, 1);
    console.log(`logs: ${root}`);
    const before = since === undefined ? undefined : tallyWindow(runs, against, since);
    for (const line of formatPatterns(tallyWindow(runs, since), before)) console.log(line);
    console.log('\ncode sites today:');
    for (const line of await codeSites()) console.log(`  ${line}`);
}
