// L2 of docs/setup-quality.md: where a plan's game time went. Every phase run's ticks (game ticks, never wall time: a
// VM suspend or a slow client moves the wall clock and not the game) go to one of four kinds by its task and outcome:
//
//   work    the run did what its task is for: any run of a task that is not one of the others below that ended done,
//           or with XP gained
//   travel  a walking task (TRAVEL_TASKS): XP on the way (an agility shortcut) is incidental, not work
//   bank    a bank or shop task (BANK_TASKS): the walk to the booth and the visit
//   idle    a waiting task (IDLE_TASKS), a run that ended failed or stuck with no XP, and the ticks between phase runs
//           (selection, settle) that no phase run covers
//
// Pure: events or numbers in, numbers out. The plan runner adds each run's ticks as it ends (`addRun`); the offline
// tools (`tools/time-share.ts`) read the same from a finished plan log (`shareOfLog`).
import { BASE_TICK_MS, logTickMs } from './tick-rate';
import { LONG_LEG_TICKS } from './detour';
import type { LogEvent } from './run-watchdog';

export const SHARE_KINDS = ['work', 'travel', 'bank', 'idle'] as const;
export type ShareKind = (typeof SHARE_KINDS)[number];

/** Ticks by kind. */
export type TimeShare = Record<ShareKind, number>;

/** What a plan's RESULT carries: the ticks by kind, their total and each kind's percentage of it. */
export interface TimeShareResult extends TimeShare {
    total: number;
    pct: TimeShare;
    /** Travel and bank are most of the plan's ticks (travelBoundPlan); absent otherwise. */
    travelBound?: true;
}

export const TRAVEL_TASKS: ReadonlySet<string> = new Set(['travel', 'teleport']);
export const BANK_TASKS: ReadonlySet<string> = new Set(['bank', 'shop']);
export const IDLE_TASKS: ReadonlySet<string> = new Set(['wait']);

/** A plan whose travel and bank share is at least this is travel-bound. */
export const TRAVEL_BOUND_SHARE = 0.5;
/** ...and only when it ran at least this many ticks (a short walk to a bank is not a finding). */
export const TRAVEL_BOUND_MIN_TICKS = 300;

export const emptyShare = (): TimeShare => ({ work: 0, travel: 0, bank: 0, idle: 0 });

const gainedXp = (xp: unknown): boolean =>
    Object.values((xp ?? {}) as Record<string, number>).some(v => typeof v === 'number' && v > 0);

/** The kind a phase run's ticks go to. */
export function kindOf(task: string, status: string, xpGained: unknown): ShareKind {
    if (TRAVEL_TASKS.has(task)) return 'travel';
    if (BANK_TASKS.has(task)) return 'bank';
    if (IDLE_TASKS.has(task)) return 'idle';
    if (status !== 'done' && !gainedXp(xpGained)) return 'idle';
    return 'work';
}

/** `share` with one phase run of `ticks` added. */
export function addRun(
    share: TimeShare,
    run: { task: string; status: string; xpGained: unknown; ticks: number },
): TimeShare {
    const k = kindOf(run.task, run.status, run.xpGained);
    share[k] += Math.max(0, run.ticks);
    return share;
}

/** The RESULT block: `share` plus the ticks between phase runs (`gap`, counted idle), with percentages. */
export function resultOf(share: TimeShare, gap = 0): TimeShareResult {
    const s: TimeShare = { ...share, idle: share.idle + Math.max(0, gap) };
    const total = SHARE_KINDS.reduce((n, k) => n + s[k], 0);
    const pct = emptyShare();
    for (const k of SHARE_KINDS) pct[k] = total > 0 ? Math.round((s[k] / total) * 1000) / 10 : 0;
    return { ...s, total, pct, ...(travelBoundPlan(s) && { travelBound: true as const }) };
}

/** The ticks a plan-log phase-end covers: its `ticks`, else (a log from before they were written) its duration over the tick length. */
export function runTicks(e: LogEvent, tickMs: number): number {
    if (typeof e.ticks === 'number') return e.ticks;
    return typeof e.durationMs === 'number' ? Math.round(e.durationMs / (tickMs || BASE_TICK_MS)) : 0;
}

export interface PhaseShare {
    phase: string;
    task: string;
    runs: number;
    ticks: number;
    share: TimeShare;
    xp: number;
    /** A travel or bank phase that is the plan's travel bound (travelBoundPhase). */
    travelBound: boolean;
}

/** A finished (or live) plan log's share: the whole run and each phase. `exact` is false when a phase-end carried no `ticks` (wall-clock estimate). */
export function shareOfLog(events: readonly LogEvent[]): {
    plan: string;
    total: TimeShareResult;
    phases: PhaseShare[];
    exact: boolean;
} {
    const start = events.find(e => e.type === 'start');
    const tasks = new Map<string, string>();
    for (const p of (start?.phases as { phase: string; task: string }[] | undefined) ?? []) tasks.set(p.phase, p.task);
    const tickMs = logTickMs(events) ?? BASE_TICK_MS;
    const share = emptyShare();
    const by = new Map<string, PhaseShare>();
    let exact = true;
    for (const e of events) {
        if (e.type !== 'phase-end') continue;
        if (typeof e.ticks !== 'number') exact = false;
        const phase = String(e.phase);
        const task = tasks.get(phase) ?? phase;
        const ticks = runTicks(e, tickMs);
        const run = { task, status: String(e.status), xpGained: e.xpGained, ticks };
        addRun(share, run);
        const p = by.get(phase) ?? { phase, task, runs: 0, ticks: 0, share: emptyShare(), xp: 0, travelBound: false };
        p.runs++;
        p.ticks += ticks;
        addRun(p.share, run);
        p.xp += Object.values((e.xpGained ?? {}) as Record<string, number>).reduce((n, v) => n + v, 0);
        by.set(phase, p);
    }
    const total = resultOf(share);
    for (const p of by.values()) p.travelBound = travelBoundPhase(p, total.total);
    return { plan: String(start?.plan ?? '?'), total, phases: [...by.values()], exact };
}

const sum = (share: TimeShare) => SHARE_KINDS.reduce((n, k) => n + share[k], 0);

/** Whether the travel and bank ticks are most of a plan's ticks. */
export function travelBoundPlan(share: TimeShare): boolean {
    const total = sum(share);
    return total >= TRAVEL_BOUND_MIN_TICKS && (share.travel + share.bank) / total >= TRAVEL_BOUND_SHARE;
}

/**
 * Whether a travel or bank phase is a plan's travel bound: its runs average a leg as long as LONG_LEG_TICKS (the
 * leg itself is the cost: a bank or spot too far from where the plan works), or it alone is most of the plan's ticks.
 * A work phase is never one, and a bank phase of many short visits (a loop's trip to the booth) is not.
 */
export function travelBoundPhase(p: { runs: number; share: TimeShare }, planTicks: number): boolean {
    const moving = p.share.travel + p.share.bank;
    if (moving === 0 || p.runs === 0) return false;
    return (
        moving / p.runs >= LONG_LEG_TICKS ||
        (planTicks >= TRAVEL_BOUND_MIN_TICKS && moving / planTicks >= TRAVEL_BOUND_SHARE)
    );
}
