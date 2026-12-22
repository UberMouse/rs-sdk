// Where a bot's game ticks went that were not work: phase and leg changes, banking, walks, failed runs, the time between
// processes, by class and by leg, and the largest single losses with their run ids (lib/overhead.ts has the classes).
//
//   bun conductor/tools/overhead.ts <bot | log.ndjson> [--since <ISO>] [--until <ISO>] [--top <n>] [--legs] [--json]
//                                   [--root <checkout>]
//
//   <bot>         every run of the account, or those of --since .. --until; --root: the checkout whose runs/ has them
//   <log.ndjson>  a plan log: that plan, or every leg of the route process it is of; a task log: that run
//
// Work played twice (a save rolled back) counts each time. Runs are ordered by when their log was made: a fast stack's
// names run on its own clock. A run with no recording is left out, and said. Read-only; never connects to a bot.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { parseRecording, type Recording, recordingFile } from '../core/drivers/recording';
import { REPO_ROOT } from '../lib/env';
import {
    ANIMATED,
    BANK_OPEN,
    CLASS_SAYS,
    DIALOG,
    FOUGHT,
    MOVED,
    overhead,
    type OverheadRun,
    SENT,
    SHOP_OPEN,
    XP,
} from '../lib/overhead';
import { PLAN_LOG } from '../lib/run-logs';
import { parseNdjson } from '../lib/run-watchdog';
import { fail, parseCli, totalXp } from '../lib/util';

const usage =
    'usage: bun conductor/tools/overhead.ts <bot | log.ndjson> [--since <ISO>] [--until <ISO>] [--top <n>] [--legs] [--json] [--root <checkout>]';
const { values, positionals } = parseCli(
    {
        since: { type: 'string' },
        until: { type: 'string' },
        top: { type: 'string' },
        legs: { type: 'boolean' },
        json: { type: 'boolean' },
        root: { type: 'string' },
    },
    usage,
);
const [what] = positionals;
if (!what || positionals.length > 1) fail(usage, 2);
const top = Number(values.top ?? 10);
if (!(top > 0)) fail(`bad --top "${values.top}"\n${usage}`, 2);
const time = (name: 'since' | 'until', none: number): number => {
    const given = values[name];
    const t = given === undefined ? none : Date.parse(given);
    if (Number.isNaN(t)) fail(`bad --${name} "${given}"\n${usage}`, 2);
    return t;
};
const since = time('since', 0);
const until = time('until', Infinity);
const one = what.endsWith('.ndjson') ? resolve(what) : null;
const dir = one ? dirname(one) : join(values.root ?? REPO_ROOT, 'conductor/runs', what);
if (!existsSync(one ?? dir)) fail(`no ${one ?? dir}`, 2);

type Event = Record<string, unknown>;
interface Log {
    id: string;
    file: string;
    isPlan: boolean;
    /** When the file was made. */
    made: number;
    events: Event[];
}
const logs: Log[] = readdirSync(dir)
    .filter(f => /^\d{4}-.*\.ndjson$/.test(f))
    .map(f => ({
        id: basename(f, '.ndjson'),
        file: join(dir, f),
        isPlan: PLAN_LOG.test(f),
        made: statSync(join(dir, f)).birthtimeMs,
    }))
    .filter(l => l.made >= since && l.made <= until)
    .map(l => ({ ...l, events: parseNdjson(readFileSync(l.file, 'utf8')) as unknown as Event[] }))
    .sort((a, b) => a.made - b.made);

const sourceOf = (l: Log): Event | undefined => l.events.find(e => e.type === 'source');
const pidOf = (l: Log): number | null => {
    const pid = sourceOf(l)?.pid;
    return typeof pid === 'number' ? pid : null;
};

/** Phase run id -> the plan run it is of, and its process. */
const phases = new Map<string, { plan: NonNullable<OverheadRun['plan']>; pid: number | null }>();
for (const l of logs.filter(p => p.isPlan)) {
    const route = sourceOf(l)?.route as { leg?: string } | undefined;
    const leg = route?.leg ?? l.id.replace(/^.*?-plan-/, '');
    for (const e of l.events)
        if (e.type === 'phase-start' && typeof e.runId === 'string')
            phases.set(e.runId, { plan: { id: l.id, phase: String(e.phase), leg }, pid: pidOf(l) });
}

/** What the recording shows tick by tick, or null when there is none to read. */
function ticksOf(l: Log): Pick<OverheadRun, 'from' | 'to' | 'shows'> | null {
    let records: Recording['records'];
    try {
        ({ records } = parseRecording(readFileSync(recordingFile(l.file))));
    } catch {
        return null;
    }
    const seen: { tick: number; at: string; xp: number; sent: boolean; bits: number }[] = [];
    const state: Event = {};
    for (const r of records) {
        const last = seen.at(-1);
        if (r.k === 'c' && r.cmd.type === 'send' && last) last.sent = true;
        if (r.k !== 'p') continue;
        Object.assign(state, r.d);
        for (const k of r.x ?? []) delete state[k];
        const s = state as unknown as BotWorldState;
        const p = s.player;
        if (!p || typeof s.tick !== 'number') continue;
        const now = {
            tick: s.tick,
            at: `${p.worldX},${p.worldZ},${p.level}`,
            xp: s.skills ? totalXp(s) : 0,
            sent: false,
            bits:
                (p.animId === -1 ? 0 : ANIMATED) |
                (p.combat?.inCombat ? FOUGHT : 0) |
                (s.dialog?.isOpen ? DIALOG : 0) |
                (s.bank?.isOpen ? BANK_OPEN : 0) |
                (s.shop?.isOpen ? SHOP_OPEN : 0),
        };
        // a tick is published more than once: its last state counts
        if (last?.tick === now.tick) seen[seen.length - 1] = { ...now, sent: last.sent };
        else seen.push(now);
    }
    const first = seen[0];
    if (!first) return null;
    const shows = seen.map((n, i) => {
        const was = seen[i - 1];
        return n.bits | (n.sent ? SENT : 0) | (was && was.at !== n.at ? MOVED : 0) | (was && n.xp > was.xp ? XP : 0);
    });
    return { from: first.tick, to: seen.at(-1)!.tick, shows };
}

const asked = one ? logs.find(l => l.file === one) : undefined;
if (one && !asked) fail(`${one} is not a run's log`, 2);
/** The runs asked about: all, or the asked plan's process (its own phases where the log names none), or the one run. */
const wanted = (l: Log): boolean => {
    if (!asked || l.id === asked.id) return true;
    if (!asked.isPlan) return false;
    const phase = phases.get(l.id);
    const pid = pidOf(asked);
    return pid === null ? phase?.plan.id === asked.id : (phase ? phase.pid : pidOf(l)) === pid;
};

let unread = 0;
const runs: OverheadRun[] = [];
for (const l of logs.filter(r => !r.isPlan && wanted(r))) {
    const ticks = ticksOf(l);
    if (!ticks) {
        unread++;
        continue;
    }
    const phase = phases.get(l.id);
    const result = l.events.findLast(e => e.type === 'result');
    runs.push({
        id: l.id,
        task: l.id.replace(/^.{24}-/, ''),
        pid: phase ? phase.pid : pidOf(l),
        plan: phase?.plan ?? null,
        status: typeof result?.status === 'string' ? result.status : null,
        reason: typeof result?.reason === 'string' ? result.reason : 'no result',
        xpGained: Object.values((result?.xpGained ?? {}) as Record<string, number>).reduce((n, x) => n + x, 0),
        ...ticks,
    });
}
const report = overhead(runs);
if (values.json) {
    console.log(JSON.stringify({ ...report, runs: runs.length, unread }, null, 1));
    process.exit(0);
}
const of = (cls: string) => report.classes.find(c => c.class === cls)?.ticks ?? 0;
const worked = of('work') + of('still');
const left = unread ? `; ${unread} runs without a recording left out` : '';
console.log(
    `${report.total} ticks over ${runs.length} runs: work ${worked} (${of('still')} of it with nothing to see), overhead ${report.total - worked}${left}\n`,
);
for (const c of report.classes) {
    const share = `${((100 * c.ticks) / report.total).toFixed(1)}%`;
    console.log(
        `${String(c.ticks).padStart(8)} ${share.padStart(6)} ${String(c.count).padStart(6)}x  ${c.class.padEnd(16)} ${CLASS_SAYS[c.class]}`,
    );
}
if (values.legs) {
    console.log('\nper leg');
    for (const l of report.legs) {
        const split = Object.entries(l.classes).sort(([, a], [, b]) => b - a);
        console.log(`${String(l.ticks).padStart(8)}  ${l.leg}: ${split.map(([k, n]) => `${k} ${n}`).join(', ')}`);
    }
}
console.log(`\nthe ${top} largest single losses`);
for (const l of report.losses.slice(0, top))
    console.log(`${String(l.ticks).padStart(8)}  ${l.class} in ${l.leg}: ${l.why.slice(0, 160)}\n          ${l.run}`);
