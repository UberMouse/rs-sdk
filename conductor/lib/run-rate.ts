// The run watchdog's rate half (retro #10): a plan that names a training method (PlanDef.method) with a measured XP/h
// is held to it while it runs, not only at its end (lib/floor-check.ts). Pure, like run-watchdog.ts, which calls
// `rateFindings` from `check`.
//
//   lowrate  the running phase's XP/h in the method's skill was under RATE_MIN_PCT of the measured rate over two
//            consecutive windows of RATE_WINDOW_TICKS game ticks. One window is noise (a bank trip, a respawn wait).
//   crowded  another player stood within CROWDED_TILES tiles of the bot in at least half the samples of both of those
//            windows: the likely why (a worker sharing the spot, a free-for-all kill steal), so the finding says who.
//
// A phase that never gained the skill (a bank or travel phase) is not rated. The rate is over game ticks (the
// progress events' `tick`, 400 ms each), so a faster or slower server compares.
import { type LogEvent, parseGained } from './run-logs';
import type { Finding } from './run-watchdog';
import { TICK_MS } from './util';

/** Game ticks of one rated window: 5 game minutes. */
export const RATE_WINDOW_TICKS = 750;
/** Consecutive windows under the line that make a finding. */
export const RATE_WINDOWS = 2;
/** A window under this percentage of the measured rate is low. */
export const RATE_MIN_PCT = 70;
/** A player this close (Chebyshev tiles, the state's `distance`) is "near". */
export const CROWDED_TILES = 10;

const TICKS_PER_HOUR = 3_600_000 / TICK_MS;

/** The measured XP/h a plan's method is held to, resolved by the caller from wiki/world/methods.ts. */
export interface MethodRate {
    method: string;
    /** Display name of the skill, as the progress events' `gained` spells it (`Prayer`). */
    skill: string;
    xpPerHour: number;
    /** What the plan does after the method's own cycle: held to its own skill while one of its phases runs. */
    stages?: readonly RateStage[];
}
export interface RateStage {
    /** The plan's phases it is made of, walks and banking too. */
    phases: readonly string[];
    skill: string;
    xpPerHour: number;
}

/** The other players within CROWDED_TILES of the bot, as a progress event records them (`players`). */
export const playersNear = (
    players: readonly { name: string; distance: number }[],
): { name: string; distance: number }[] =>
    players.filter(p => p.distance <= CROWDED_TILES).map(p => ({ name: p.name, distance: p.distance }));

/** The nearest other players of a progress event (`players`, written by the engine), or none. */
function near(e: LogEvent): { name: string; distance: number }[] {
    const p = e.players;
    if (!Array.isArray(p)) return [];
    return p.flatMap(x =>
        x && typeof x === 'object' && typeof x.name === 'string' && typeof x.distance === 'number'
            ? [{ name: x.name, distance: x.distance }]
            : [],
    );
}

const gainedOf = (e: LogEvent, skill: string): number => parseGained(e.gained)[skill] ?? 0;

interface Window {
    xpPerHour: number;
    /** Share of the window's samples with a player near. */
    crowded: number;
    /** The most players near at a time. Never who they are: a finding is sent on. */
    others: number;
    /** No progress event fell in this window (the log has a gap): a marker, never rated. */
    gap?: true;
}

/** The completed windows of one phase run's progress events, from its first; a window with no event is a `gap` marker. */
function windows(progress: LogEvent[], skill: string): Window[] {
    const ticks = progress.filter(e => typeof e.tick === 'number');
    if (ticks.length === 0) return [];
    const first = ticks[0]!.tick as number;
    const out: Window[] = [];
    let at = ticks[0]!;
    for (let end = first + RATE_WINDOW_TICKS; ; end += RATE_WINDOW_TICKS) {
        const upto = ticks.filter(e => (e.tick as number) <= end);
        const last = upto.at(-1)!;
        if ((ticks.at(-1)!.tick as number) < end) break;
        const span = (last.tick as number) - (at.tick as number);
        // no event in the window, or one that reaches back across a gap (span well over a window): never rated
        if (span === 0 || span > RATE_WINDOW_TICKS * 1.5) out.push({ xpPerHour: 0, crowded: 0, others: 0, gap: true });
        else {
            const inside = upto.filter(e => (e.tick as number) > (at.tick as number));
            const withPlayer = inside.filter(e => near(e).length > 0);
            out.push({
                xpPerHour: Math.round((gainedOf(last, skill) - gainedOf(at, skill)) / (span / TICKS_PER_HOUR)),
                crowded: inside.length > 0 ? withPlayer.length / inside.length : 0,
                others: Math.max(0, ...withPlayer.map(e => near(e).length)),
            });
        }
        at = last;
    }
    return out;
}

/** The `lowrate` and `crowded` findings of the running phase, or none. */
export function rateFindings(a: {
    plan: string;
    phase: string;
    runId: string;
    rate: MethodRate | undefined;
    /** The running phase's task log events. */
    phaseEvents: LogEvent[];
}): Finding[] {
    if (!a.rate || !(a.rate.xpPerHour > 0)) return [];
    const progress = a.phaseEvents.filter(e => e.type === 'progress');
    if (!progress.some(e => gainedOf(e, a.rate!.skill) > 0)) return [];
    const last = windows(progress, a.rate.skill).slice(-RATE_WINDOWS);
    const line = (a.rate.xpPerHour * RATE_MIN_PCT) / 100;
    // a gap in the log is no evidence of a slow rate: both windows must be real, back to back
    if (last.length < RATE_WINDOWS || last.some(w => w.gap) || !last.every(w => w.xpPerHour < line)) return [];
    const rates = last.map(w => w.xpPerHour);
    const pct = Math.round((Math.max(...rates) / a.rate.xpPerHour) * 100);
    const base = `${a.phase} ${a.rate.skill} ${rates.join(' and ')}/h over the last ${RATE_WINDOWS} windows of ${RATE_WINDOW_TICKS / 150} game-min, at most ${pct}% of method ${a.rate.method}'s measured ${a.rate.xpPerHour}/h (under ${RATE_MIN_PCT}%)`;
    const detail = { phase: a.phase, runId: a.runId, method: a.rate.method, rates, measured: a.rate.xpPerHour };
    const out: Finding[] = [
        {
            signal: 'lowrate',
            plan: a.plan,
            key: `lowrate:${a.runId}`,
            evidence: `${base}: look at the setup (gear, spot, banking trips, who else is there)`,
            detail,
        },
    ];
    if (last.every(w => w.crowded >= 0.5)) {
        const others = Math.max(...last.map(w => w.others));
        out.push({
            signal: 'crowded',
            plan: a.plan,
            key: `crowded:${a.runId}`,
            evidence: `${others} other player${others === 1 ? '' : 's'} within ${CROWDED_TILES} tiles of the bot through both low windows of ${a.phase} (${a.rate.skill} at most ${pct}% of measured): another bot may share the spot; move it or stop it`,
            detail: { ...detail, others },
        });
    }
    return out;
}
