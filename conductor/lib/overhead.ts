// Splits a bot's game ticks into work and what is not, over any stretch of its runs: one route process, one plan, or a
// whole account (tools/overhead.ts). Ticks are the server's, read off the runs' recordings; the time between two runs is
// the ticks between the last state of one and the first of the next. A clock that went back (a save loaded, the engine
// started again) counts as no gap.

/** What a tick of a phase run shows: the bits of OverheadRun.shows. */
export const MOVED = 1;
export const SENT = 2;
export const XP = 4;
export const ANIMATED = 8;
export const FOUGHT = 16;
export const DIALOG = 32;
export const BANK_OPEN = 64;
export const SHOP_OPEN = 128;

/** One task run of the account, in the order they were played. */
export interface OverheadRun {
    id: string;
    task: string;
    /** The process that ran it; null when its log does not say. */
    pid: number | null;
    /** The plan run it is a phase of, null for a task run by itself (a hand run, a route's bank open). */
    plan: { id: string; phase: string; leg: string } | null;
    status: string | null;
    reason: string;
    xpGained: number;
    /** The tick of the first and last state recorded. */
    from: number;
    to: number;
    /** One number a tick with a state: what it shows. */
    shows: number[];
}

/** The classes: `work` alone is productive for certain, `still` is work ticks that show nothing at all. */
export const CLASS_SAYS = {
    work: 'work',
    still: 'work with nothing to see (no move, send, XP, animation, fight or dialog)',
    walk: 'travel and teleport phases',
    'bank-walk': 'bank phases: moving',
    'bank-booth': 'bank phases: at the booth',
    'shop-walk': 'shop phases: moving',
    'shop-trade': 'shop phases: trading',
    wait: 'wait phases',
    'phase-change': 'between two phases of a plan (settle, select)',
    'leg-change': 'between two plans of one process (settle, select)',
    'failed-run': 'phase runs that failed and gained no XP',
    'route-bank-read': "a route's bank open before its first leg",
    'hand-run': 'tasks run by themselves',
    'process-gap': 'between two processes',
} as const;
export type OverheadClass = keyof typeof CLASS_SAYS;

export interface Loss {
    class: OverheadClass;
    ticks: number;
    leg: string;
    run: string;
    why: string;
}

export interface OverheadReport {
    total: number;
    /** Every class with ticks, the most first. */
    classes: { class: OverheadClass; ticks: number; count: number }[];
    legs: { leg: string; ticks: number; classes: Partial<Record<OverheadClass, number>> }[];
    /** Every stretch that is not work, longest first. */
    losses: Loss[];
}

const FAILED = new Set(['failed', 'stuck', 'error']);
const count = (shows: number[], bit: number) => shows.filter(b => b & bit).length;

/** The split of `runs`, given in the order they were played. */
export function overhead(runs: OverheadRun[]): OverheadReport {
    const parts: Loss[] = [];
    let leg = 'start';
    const add = (cls: OverheadClass, ticks: number, run: OverheadRun, why: string) => {
        if (ticks > 0) parts.push({ class: cls, ticks, leg, run: run.id, why });
    };
    /** The processes that ran a plan: a task run by itself in one is the route's bank open. */
    const planned = new Set(runs.flatMap(r => (r.plan && r.pid !== null ? [r.pid] : [])));
    let prev: OverheadRun | null = null;
    for (const r of runs) {
        const before = leg;
        leg = r.plan?.leg ?? leg;
        if (prev) {
            const gap = r.from - prev.to;
            if (r.pid !== prev.pid) add('process-gap', gap, r, `after: ${prev.reason}`);
            else if (r.plan && prev.plan?.id === r.plan.id)
                add('phase-change', gap, r, `${prev.plan.phase} -> ${r.plan.phase}`);
            else add('leg-change', gap, r, `${before} -> ${leg}`);
        }
        prev = r;
        const ticks = r.to - r.from;
        const moved = Math.min(ticks, count(r.shows, MOVED));
        if (!r.plan) {
            if (r.pid !== null && planned.has(r.pid)) add('route-bank-read', ticks, r, r.reason);
            else add('hand-run', ticks, r, `${r.task}: ${r.reason}`);
            continue;
        }
        const { phase } = r.plan;
        // cut short from outside is no failure of the phase
        if (FAILED.has(r.status ?? '') && r.xpGained === 0 && !r.reason.includes('killed by'))
            add('failed-run', ticks, r, `${phase}: ${r.reason}`);
        else if (r.task === 'travel' || r.task === 'teleport') add('walk', ticks, r, phase);
        else if (r.task === 'wait') add('wait', ticks, r, phase);
        else if (r.task === 'bank') {
            add('bank-walk', moved, r, phase);
            add('bank-booth', ticks - moved, r, phase);
        } else if (r.task === 'shop') {
            add('shop-walk', moved, r, phase);
            add('shop-trade', ticks - moved, r, phase);
        } else {
            const still = Math.min(ticks, r.shows.filter(b => b === 0).length);
            add('still', still, r, `${phase} (${r.task})`);
            add('work', ticks - still, r, `${phase} (${r.task})`);
        }
    }
    const legs = new Map<string, OverheadReport['legs'][number]>();
    const classes = new Map<OverheadClass, OverheadReport['classes'][number]>();
    for (const p of parts) {
        const c = classes.get(p.class) ?? { class: p.class, ticks: 0, count: 0 };
        c.ticks += p.ticks;
        c.count++;
        classes.set(p.class, c);
        const l = legs.get(p.leg) ?? { leg: p.leg, ticks: 0, classes: {} };
        l.ticks += p.ticks;
        l.classes[p.class] = (l.classes[p.class] ?? 0) + p.ticks;
        legs.set(p.leg, l);
    }
    return {
        total: parts.reduce((n, p) => n + p.ticks, 0),
        classes: [...classes.values()].sort((a, b) => b.ticks - a.ticks),
        legs: [...legs.values()],
        losses: parts.filter(p => p.class !== 'work').sort((a, b) => b.ticks - a.ticks),
    };
}
