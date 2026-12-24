// How the page writes times, numbers and how a run stands.
import type { TaskStatus } from '../../lib/task';
import { h } from './dom';
import type { PhaseRunEntry, Run } from './model';

const pad = (n: number) => String(n).padStart(2, '0');
export function clock(t: number): string {
    const d = new Date(t);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function dayClock(t: number): string {
    const d = new Date(t);
    return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function dur(ms: number): string {
    const sec = Math.max(0, Math.round(ms / 1000));
    if (sec < 60) return `${sec}s`;
    const m = Math.floor(sec / 60);
    if (m < 60) return `${m}m ${pad(sec % 60)}s`;
    return `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}
export const num = (n: number) => n.toLocaleString();
const compactFmt = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 });
export const compact = (n: number) => compactFmt.format(n);
export const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((100 * part) / whole)}%` : '—');
/** XP per hour over `ms`. */
const perHour = (xp: number, ms: number) => (ms > 0 ? (xp * 3_600_000) / ms : 0);
/** An hourly rate, or a dash over no time: a run whose tick length is not known has none (model.ts ratedMs). */
export const rateText = (xp: number, ms: number) => (ms > 0 ? compact(perHour(xp, ms)) : '—');
export const xpText = (xp: Record<string, number> | undefined) =>
    Object.entries(xp ?? {})
        .map(([k, v]) => `${k} +${num(v)}`)
        .join(', ') || 'none';

/** Item count changes, signed: "Coins -5, Tuna +29". */
export const deltaText = (delta: Record<string, number>) =>
    Object.entries(delta)
        .map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${num(v)}`)
        .join(', ') || 'unchanged';

export type Status = 'done' | 'failed' | 'stuck' | 'error' | 'running' | 'killed';
export const STATUS: Record<Status, { icon: string; label: string; cls: string }> = {
    done: { icon: '✓', label: 'done', cls: 'good' },
    stuck: { icon: '⏸', label: 'stuck', cls: 'warning' },
    failed: { icon: '✕', label: 'failed', cls: 'serious' },
    error: { icon: '⚠', label: 'error', cls: 'critical' },
    running: { icon: '▶', label: 'running', cls: 'run' },
    killed: { icon: '◼', label: 'no result', cls: 'killed' },
};
export function badge(st: Status, label?: string): HTMLElement {
    const m = STATUS[st];
    return h(
        'span',
        { class: `st ${m.cls}` },
        h('span', { class: 'ic', 'aria-hidden': 'true' }, m.icon),
        label ?? m.label,
    );
}
export const runStatus = (p: { state: Run['state']; status: TaskStatus | null }): Status =>
    p.state === 'running' ? 'running' : p.state === 'killed' ? 'killed' : (p.status ?? 'killed');
export const phaseRunStatus = (r: PhaseRunEntry, run: Run): Status =>
    r.status ?? (run.state === 'running' ? 'running' : 'killed');

/** Each skill's XP/h over `ms`, for a tooltip. */
export const rates = (xp: Record<string, number>, ms: number) =>
    Object.entries(xp)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${k} ${ms > 0 ? num(Math.round(perHour(n, ms))) : '—'}/h`)
        .join(', ') || 'no XP';
