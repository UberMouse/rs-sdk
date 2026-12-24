// The run watchdog's efficiency half: runs that progress but go about it absurdly. Pure, like run-watchdog.ts (which
// calls `shortTripFinding` from `check`); the periodic digest a Claude reads over a live run is built here too.
//
//   short-trip  trips that cost more than they bring, twice running. Of a gather: the pack was full with a small haul (under
//               a third of it), and the latest trip spent STARVED_OVERHEAD_FACTOR times the gather outside it. A pack full of
//               quest junk does this: 3 ores, then a walk to the hand-over and back. Of a fight: most of the food it took came
//               back uneaten (FOOD_UNUSED), and walking and banking took AWAY_SHARE or more of the time.

import { foodHeal } from './food';
import { INVENTORY_SLOTS as PACK_SLOTS } from './util';
import { BASE_TICK_MS, gameMs } from './tick-rate';
import type { Finding, LogEvent } from './run-watchdog';
import { BANK_TASKS, TRAVEL_TASKS } from './time-share';

export { PACK_SLOTS };
/** A haul under this many slots, a third of the pack, is small. */
const STARVED_MAX_HAUL = Math.floor((PACK_SLOTS - 1) / 3);
/** Consecutive small full hauls of one phase that make a finding. */
const STARVED_RUNS = 2;
/**
 * The rest of a trip (everything between the phase's previous end and this one's start: walk, bank, hand-over) must
 * take this many times the gather's own time. A short gather-then-use cycle at the spot (chop 8 willows, burn 8)
 * keeps its overhead near the gather and is a choice, not a mistake; a walk to a far hand-over is not.
 */
const STARVED_OVERHEAD_FACTOR = 2;

/** `stop-full: inventory full: 3 ores` / `finish: inventory full: 9 Flax` -> the haul and what it was. */
const FULL_REASON = /inventory full: (\d+) (.+?)(?:;|$)/;

const fmt = (ms: number) => {
    const s = Math.round(ms / 1000);
    return s < 120 ? `${s}s` : `${Math.round(s / 60)}m`;
};

interface Trip {
    phase: string;
    haul: number;
    what: string;
    gatherMs: number;
    /** Time from the phase's previous end to this run's start; null when unknown. */
    overheadMs: number | null;
    free: number | null;
}

/** Every phase run with the time its trip took; a haul is known only for runs that ended with a full pack. */
function trips(events: LogEvent[]): Trip[] {
    const out: Trip[] = [];
    const lastEnd = new Map<string, number>();
    const starts = new Map<string, number>();
    let free: number | null = null;
    for (const e of events) {
        if (e.type === 'select') free = typeof e.free === 'number' ? e.free : null;
        else if (e.type === 'phase-start') starts.set(String(e.runId), e.t);
        else if (e.type === 'phase-end') {
            const phase = String(e.phase);
            const m = FULL_REASON.exec(String(e.reason ?? ''));
            const startT =
                starts.get(String(e.runId)) ?? (typeof e.durationMs === 'number' ? e.t - e.durationMs : null);
            const before = lastEnd.get(phase);
            // a run of the phase that did not fill the pack is a Trip too, with an unbounded haul: it breaks the streak
            if (startT !== null)
                out.push({
                    phase,
                    haul: m ? Number(m[1]) : Infinity,
                    what: m?.[2] ?? '',
                    gatherMs: e.t - startT,
                    overheadMs: before === undefined ? null : startT - before,
                    free,
                });
            lastEnd.set(phase, e.t);
        }
    }
    return out;
}

/** Pieces of food a trip must take before what comes back says anything. */
const FOOD_MIN = 6;
/** This much of the food back at the bank, or more, is a trip that ended too early. */
export const FOOD_UNUSED = 0.5;
/** Walking and banking took this much of the trip, or more. */
export const AWAY_SHARE = 0.5;

interface FoodTrip {
    took: number;
    back: number;
    away: number;
    ticks: number;
    xp: number;
}

/** The trips from the end of one visit to a bank to the end of the next with work between them, since the last change of task. */
function foodTrips(events: readonly LogEvent[], tasks: ReadonlyMap<string, string>): FoodTrip[] {
    let out: FoodTrip[] = [];
    let trip: FoodTrip | null = null;
    /** A visit to a bank has just ended: the next selection shows what the trip takes. */
    let leaving = false;
    let left: number | null = null;
    let food = 0;
    for (const e of events) {
        if (e.type === 'slayer' && e.event !== 'gem') {
            out = [];
            trip = null;
        } else if (e.type === 'select' && e.inventory && typeof e.inventory === 'object') {
            food = Object.entries(e.inventory as Record<string, number>).reduce(
                (n, [k, v]) => (foodHeal(k) > 0 ? n + v : n),
                0,
            );
            if (leaving) trip = { took: food, back: 0, away: 0, ticks: 0, xp: 0 };
            leaving = false;
        } else if (e.type === 'phase-start') left = typeof e.tick === 'number' ? e.tick : null;
        else if (e.type === 'phase-end') {
            const task = tasks.get(String(e.phase)) ?? '';
            const ticks =
                typeof e.ticks === 'number' ? e.ticks : typeof e.tick === 'number' ? e.tick - (left ?? e.tick) : 0;
            const away = TRAVEL_TASKS.has(task) || BANK_TASKS.has(task);
            if (trip) {
                trip.ticks += ticks;
                if (away) trip.away += ticks;
                else trip.xp += Object.values((e.xpGained ?? {}) as Record<string, number>).reduce((n, v) => n + v, 0);
            }
            if (!BANK_TASKS.has(task) || e.status !== 'done') continue;
            // two visits with no work between are one
            if (trip && trip.xp > 0) out.push({ ...trip, back: food });
            leaving = true;
        }
    }
    return out;
}

const pct = (n: number) => Math.round(n * 100);

function foodFinding(events: readonly LogEvent[], plan: string): Finding | null {
    const start = events.find(e => e.type === 'start');
    const tasks = new Map(
        ((start?.phases as { phase: string; task: string }[] | undefined) ?? []).map(p => [p.phase, p.task]),
    );
    const last = foodTrips(events, tasks).slice(-STARVED_RUNS);
    if (last.length < STARVED_RUNS) return null;
    if (!last.every(t => t.took >= FOOD_MIN && t.back >= FOOD_UNUSED * t.took && t.away >= AWAY_SHARE * t.ticks))
        return null;
    const task = events.findLast(e => e.type === 'slayer')?.task as { key?: string; left?: number } | null | undefined;
    return {
        signal: 'short-trip',
        plan,
        key: `short-trip:food:${events.filter(e => e.type === 'slayer').length}`,
        evidence: `${STARVED_RUNS} trips running went back to the bank with ${last.map(t => `${t.back} of ${t.took}`).join(' and ')} food uneaten and spent ${last.map(t => `${pct(t.away / t.ticks)}%`).join(' and ')} of ${last.map(t => t.ticks).join(' and ')} ticks walking and banking${task?.key ? ` (${task.left} ${task.key})` : ''}: stay longer, or bank nearer`,
        detail: { trips: last },
    };
}

/** The `short-trip` finding for the plan's events, or none. */
export const shortTripFinding = (events: LogEvent[], plan: string): Finding | null =>
    haulFinding(events, plan) ?? foodFinding(events, plan);

function haulFinding(events: LogEvent[], plan: string): Finding | null {
    const all = trips(events);
    for (const phase of new Set(all.map(t => t.phase))) {
        const mine = all.filter(t => t.phase === phase);
        const last = mine.slice(-STARVED_RUNS);
        if (last.length < STARVED_RUNS || !last.every(t => t.haul <= STARVED_MAX_HAUL)) continue;
        const latest = last.at(-1)!;
        if (latest.overheadMs === null || latest.overheadMs < STARVED_OVERHEAD_FACTOR * latest.gatherMs) continue;
        return {
            signal: 'short-trip',
            plan,
            key: `short-trip:${phase}`,
            evidence: `${phase} filled the pack ${STARVED_RUNS} times running with only ${last.map(t => t.haul).join(' and ')} ${latest.what} (a pack is ${PACK_SLOTS}${latest.free === null ? '' : `; ${latest.free} slots were free`}); the latest trip spent ${fmt(latest.overheadMs)} outside the ${fmt(latest.gatherMs)} gather: clear the pack or bank nearer`,
            detail: {
                phase,
                hauls: last.map(t => t.haul),
                what: latest.what,
                gatherMs: latest.gatherMs,
                overheadMs: latest.overheadMs,
                free: latest.free,
            },
        };
    }
    return null;
}

/** Phase runs listed in a digest. */
const DIGEST_RUNS = 8;
const clock = (t: number) => new Date(t).toISOString().slice(11, 16);

/**
 * A compact read of a live run for a periodic check-in: the last phase runs, the pack at the latest selection, where
 * the time over the last `windowMs` went and the XP rate. `tickMs` normalises game time to 400 ms ticks;
 * undefined (not measured) gives wall minutes and no rate.
 */
export function digest(events: LogEvent[], now: number, windowMs: number, tickMs: number | undefined): string[] {
    const start = events.find(e => e.type === 'start');
    const plan = String(start?.plan ?? '?');
    const tasks = new Map<string, string>();
    for (const p of (start?.phases as { phase: string; task: string }[] | undefined) ?? []) tasks.set(p.phase, p.task);
    const gameMin = (ms: number) => Math.round(gameMs(ms, tickMs ?? BASE_TICK_MS) / 60_000);
    const from = Math.max(now - windowMs, start?.t ?? 0);
    const lines = [`digest ${plan}: last ${gameMin(now - from)} ${tickMs === undefined ? 'wall' : 'game'}-min`];

    const ends = events.filter(e => e.type === 'phase-end');
    lines.push(`  last ${Math.min(ends.length, DIGEST_RUNS)} phase runs:`);
    for (const e of ends.slice(-DIGEST_RUNS)) {
        const xp = Object.entries((e.xpGained ?? {}) as Record<string, number>)
            .map(([k, v]) => `${k} +${v}`)
            .join(', ');
        const haul = FULL_REASON.exec(String(e.reason ?? ''));
        lines.push(
            `    ${clock(e.t)} ${String(e.phase)} ${String(e.status)} ${fmt(Number(e.durationMs) || 0)}${haul ? ` haul ${haul[1]} ${haul[2]}` : ''}${xp ? ` [${xp}]` : ''}: ${String(e.reason ?? '').slice(0, 90)}`,
        );
    }

    const pack = events.findLast(e => e.type === 'select' && e.inventory && typeof e.inventory === 'object');
    if (pack) {
        const inv = Object.entries(pack.inventory as Record<string, number>)
            .map(([k, v]) => (v > 1 ? `${k} x${v}` : k))
            .join(', ');
        lines.push(
            `  pack at ${clock(pack.t)}: ${typeof pack.free === 'number' ? `${pack.free} free` : '?'}: ${inv.slice(0, 300)}`,
        );
    }

    // time by task over the window: each phase run clipped to it, the running phase up to `now`
    const byTask = new Map<string, number>();
    const add = (phase: string, a: number, b: number) => {
        const ms = Math.min(b, now) - Math.max(a, from);
        if (ms <= 0) return;
        const task = tasks.get(phase) ?? phase;
        byTask.set(task, (byTask.get(task) ?? 0) + ms);
    };
    const begun = new Map<string, number>();
    for (const e of events) {
        if (e.type === 'phase-start') begun.set(String(e.runId), e.t);
        else if (e.type === 'phase-end')
            add(String(e.phase), begun.get(String(e.runId)) ?? e.t - (Number(e.durationMs) || 0), e.t);
    }
    const last = events.findLast(e => e.type === 'phase-start' || e.type === 'phase-end');
    if (last?.type === 'phase-start') add(String(last.phase), last.t, now);
    const total = [...byTask.values()].reduce((a, b) => a + b, 0);
    if (total > 0)
        lines.push(
            `  time: ${[...byTask]
                .sort((a, b) => b[1] - a[1])
                .map(([k, v]) => `${k} ${Math.round((v / (now - from)) * 100)}%`)
                .join(', ')}`,
        );

    const xp: Record<string, number> = {};
    for (const e of ends)
        if (e.t > from)
            for (const [k, v] of Object.entries((e.xpGained ?? {}) as Record<string, number>)) xp[k] = (xp[k] ?? 0) + v;
    if (tickMs === undefined) lines.push('  xp per game-hour: unknown (tick length not measured)');
    else {
        const hours = gameMs(now - from, tickMs) / 3_600_000;
        const rates = Object.entries(xp).map(([k, v]) => `${k} ${Math.round(v / hours)}/h`);
        lines.push(`  xp per game-hour: ${rates.join(', ') || 'none'}`);
    }
    const sig = events.findLast(e => e.type === 'select' && (e.progress ?? e.planReads) !== undefined);
    if (sig) lines.push(`  progress: ${String(sig.progress ?? JSON.stringify(sig.planReads)).slice(0, 160)}`);
    return lines;
}
