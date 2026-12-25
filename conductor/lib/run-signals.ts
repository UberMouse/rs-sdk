// The signals that a plan run's own log answers: loop, stall, idle, overrun, detour. Each is one function of the run's `Facts`
// (`factsOf`) that gives a finding or null; run-watchdog.ts lists them all and says what each means. Pure.
//
// Progress is a signature read at every plan selection: the `select` event's `progress` (PlanDef.progress) or, for
// a plan that declares none, what its `until` read (`planReads`). A signature not seen at an earlier selection is a
// move; so is XP in a skill the plan's goal is a level of (`level('X')` in the reads, or a `level` / `xp` stop). The pack
// holding more of an item the goal counts in the bank (`bank('X')` in the reads), or more coins where it counts those held
// (`coins`), than at the previous progress report in the running phase is progress too. XP in other skills is no progress: fishing XP is what a fish/bank loop earns while
// the quest stands still.
import { type Sleep, sleptBetween } from './awake-clock';
import {
    describeVerdict,
    destinationOf,
    type DoneLeg,
    type LegEstimator,
    legRepeated,
    legVerdict,
    type Sample,
} from './detour';
import { legSkills } from './leg-pace';
import {
    clock,
    durationText,
    gainedText,
    lastPhaseEvent,
    type LogEvent,
    parseGained,
    phasesOf,
    tasksOf,
    xpGainedOf,
} from './run-logs';
import type { Finding, WatchdogInput } from './run-watchdog';
import { BASE_TICK_MS, gameMs, logTickMs, wallMs } from './tick-rate';
import { BANK_TASKS, TRAVEL_TASKS } from './time-share';

// The thresholds are 400 ms game time, scaled by the log's own tick length (a run at 200 ms has half the wall time for the
// same game time); the overrun baseline is in game milliseconds.
const LOOP_MAX_PERIOD = 4;
const LOOP_MIN_REPEATS = 3;
/** A cycle that went round this fast is the plan's own idle rail's to end, not a run to stop by hand. */
const LOOP_MIN_MS = 2 * 60_000;
export const STALL_MS = 30 * 60_000;
/**
 * The faster stall, for a first run with no history: the running phase has gone this long earning XP only in skills
 * that are not the plan's goal, with the progress unmoved over the same time.
 */
export const FAST_STALL_MS = 8 * 60_000;
export const IDLE_MS = 6 * 60_000;
const OVERRUN_FACTOR = 4;
export const OVERRUN_FLOOR_MS = 5 * 60_000;
/**
 * Earlier runs the overrun baseline needs: one quick run is luck, not a norm (hunt-talisman's 98 s drop hunt made a
 * 7-minute one an overrun; every overrun flagged on 20 Dec 2026 went by a single run).
 */
export const OVERRUN_MIN_RUNS = 3;
/** Tasks that wait on purpose: their phase can sit unchanged for as long as its `until` takes. */
const WAITING_TASKS = new Set(['wait']);
/** Phase runs in a row, and their ticks, that end in nothing new before it is a round (`roundFindings`). */
export const ROUND_MIN_RUNS = 8;
export const ROUND_MIN_TICKS = 500;
/** The tasks a round leaves out: those that declare `waits` or `observes` (lib/task.ts), which no log says. */
export const ROUND_LEAVES_OUT: ReadonlySet<string> = new Set(['wait', 'hand-over', 'journal']);
/** Ticks between two phase runs that still count to the round: more, or less than none, is a new login's clock. */
const ROUND_GAP_TICKS = 10;
/** Wall time a round that is over is still told, so that one over between two looks (a minute apart) is not missed. */
const ROUND_TOLD_MS = 2 * 60_000;

interface Select {
    index: number;
    t: number;
    sig: string | null;
    /** The same as it may be sent (`sayable`). */
    said: string | null;
    /** The signature is the plan's own `progress`, not the reads of its `until`. */
    declared: boolean;
}

/** A plan run as its log had it at `now`. */
export interface Facts {
    plan: string;
    start: LogEvent;
    events: LogEvent[];
    selects: Select[];
    /** The phase runs that have ended, with their place in `events`. */
    ends: { index: number; e: LogEvent }[];
    /** The phase that runs now, and its own log; null between phases. */
    running: { event: LogEvent; phase: string; task: string; runId: string; events: LogEvent[] } | null;
    /** The phase's own log, also of one that has ended. */
    phaseEvents: LogEvent[];
    /** The skills (lower case) and the items the plan's goal is measured in. */
    goals: ReadonlySet<string>;
    items: ReadonlySet<string>;
    /** Some selection has a signature. */
    signed: boolean;
    /** Something says whether the plan moves. */
    judged: boolean;
    /** When the plan last got somewhere, and by what. */
    moved: { t: number; why: string };
    /** Wall time from `from` to `to` (default now), the host's sleeps left out. */
    span(from: number, to?: number): number;
    /** The wall time of `ms` at the upstream tick, and the game time of a wall time. */
    wall(ms: number): number;
    game(ms: number): number;
}

const readsOf = (e: LogEvent): Record<string, unknown> | null =>
    e.planReads && typeof e.planReads === 'object' ? (e.planReads as Record<string, unknown>) : null;
const declares = (e: LogEvent) => e.progress !== undefined && e.progress !== null;

/** The progress signature of a selection. */
export function signatureOf(e: LogEvent): string | null {
    if (declares(e)) return String(e.progress);
    const reads = readsOf(e);
    return reads && JSON.stringify(reads);
}

/** The signature as a finding says it: a string the `until` read (the last phase's reason, a chat line) can name a player, so it stays in the log. */
function sayable(e: LogEvent): string | null {
    const reads = readsOf(e);
    if (declares(e) || !reads) return signatureOf(e);
    const plain = Object.entries(reads).filter(([, v]) => typeof v === 'number' || typeof v === 'boolean');
    return plain.length > 0 ? JSON.stringify(Object.fromEntries(plain)) : null;
}

/** The names `pattern` finds in what the plan's `until` read. */
const namesRead = (events: readonly LogEvent[], pattern: RegExp): string[] =>
    events
        .filter(e => e.type === 'select')
        .flatMap(e => Object.keys(readsOf(e) ?? {}))
        .flatMap(k => pattern.exec(k)?.[1] ?? []);

/** The items the plan's goal counts, in the bank (`bank('Coins') >= n`) or as the coins held (`coins >= n`): carrying more of one is progress toward it. */
const goalItems = (events: readonly LogEvent[]) =>
    new Set([
        ...namesRead(events, /^bank\('([^']+)'\)/),
        ...(namesRead(events, /^(coins)$/).length > 0 ? ['Coins'] : []),
    ]);

/** The skills the plan's goal is a level or XP of, in lower case: CLI stops name them so (`level:crafting:80`), XP records in title case. */
export function goalSkills(events: readonly LogEvent[]): Set<string> {
    const stops = (events.find(e => e.type === 'start')?.stops as { kind: string; skill?: string }[] | undefined) ?? [];
    const stopSkills = stops.flatMap(s => ((s.kind === 'level' || s.kind === 'xp') && s.skill ? [s.skill] : []));
    return new Set([...stopSkills, ...namesRead(events, /^(?:level|xp)\('([^']+)'\)/)].map(k => k.toLowerCase()));
}

const isGoal = (goals: ReadonlySet<string>, skill: string) => goals.has(skill.toLowerCase());
const goalXp = (e: LogEvent, goals: ReadonlySet<string>) =>
    Object.entries(xpGainedOf(e)).some(([k, v]) => isGoal(goals, k) && v > 0);

/** The host's sleeps (`sleep` events, lib/awake-clock.ts); run-task writes each to the plan log and the phase log: counted once. */
function sleepsOf(events: readonly LogEvent[]): Sleep[] {
    const byEnd = new Map<number, Sleep>();
    for (const { type, from, to, ms } of events)
        if (type === 'sleep' && typeof from === 'number' && typeof to === 'number' && typeof ms === 'number')
            byEnd.set(to, { from, to, ms });
    return [...byEnd.values()];
}

/** The facts of a run that is under way at `input.now`; null for one that has not started or has a result. */
export function factsOf(input: WatchdogInput): Facts | null {
    const { now } = input;
    const events = input.events.filter(e => e.t <= now);
    const start = events.find(e => e.type === 'start');
    if (!start || events.some(e => e.type === 'result')) return null;
    // Unknown: thresholds at the upstream tick, the longest wait.
    const tickMs = logTickMs(events) ?? BASE_TICK_MS;
    const phaseEvents = (input.phaseEvents ?? []).filter(e => e.t <= now);
    // no run gets anywhere while the host sleeps, so none of it counts
    const sleeps = sleepsOf([...events, ...phaseEvents]);
    // a leg that counts fish in the bank moves by the Cooking XP its reference is measured in
    const goals = new Set([...goalSkills(events), ...legSkills(input.pace).map(k => k.toLowerCase())]);
    const items = goalItems(events);
    const selects: Select[] = [];
    const ends: Facts['ends'] = [];
    events.forEach((e, index) => {
        if (e.type === 'select')
            selects.push({ index, t: e.t, sig: signatureOf(e), said: sayable(e), declared: declares(e) });
        else if (e.type === 'phase-end') ends.push({ index, e });
    });
    const last = lastPhaseEvent(events);
    const phase = String(last?.phase);
    const task = tasksOf(events).get(phase) ?? '?';
    const running =
        last?.type === 'phase-start'
            ? { event: last, phase, task, runId: String(last.runId), events: phaseEvents }
            : null;
    const signed = selects.some(s => s.sig !== null);
    return {
        plan: String(start.plan ?? '?'),
        start,
        events,
        selects,
        ends,
        running,
        phaseEvents,
        goals,
        items,
        signed,
        judged: signed || goals.size > 0,
        moved: lastMove({ start, selects, ends, running, goals, items }),
        span: (from, to = now) => to - from - sleptBetween(sleeps, from, to),
        wall: ms => wallMs(ms, tickMs),
        game: ms => gameMs(ms, tickMs),
    };
}

/** When the plan last got somewhere, and by what. */
function lastMove(f: Pick<Facts, 'start' | 'selects' | 'ends' | 'running' | 'goals' | 'items'>): Facts['moved'] {
    let moved = { t: f.start.t, why: 'plan start' };
    const later = (t: number, why: string) => {
        if (t > moved.t) moved = { t, why };
    };
    const seen = new Set<string>();
    for (const { sig, said, t } of f.selects) {
        if (sig === null) continue;
        if (seen.size > 0 && !seen.has(sig))
            moved = { t, why: said === null ? 'the progress of the plan' : `progress became ${said}` };
        seen.add(sig);
    }
    const goals = [...f.goals].join('/');
    for (const { e } of f.ends) if (goalXp(e, f.goals)) later(e.t, `${goals} XP`);
    if (!f.running) return moved;
    const reports = f.running.events.filter(e => e.type === 'progress');
    // Goal XP gained inside the running phase counts as the plan moving.
    let before = 0;
    for (const e of reports) {
        const got = Object.entries(parseGained(e.gained)).reduce((n, [k, v]) => (isGoal(f.goals, k) ? n + v : n), 0);
        if (got > before) later(e.t, `${goals} XP in ${f.running.phase}`);
        before = got;
    }
    if (f.items.size === 0) return moved;
    // A goal item banked only when the phase ends (coins thieved): the pack holding more of it than at the
    // previous report is progress. A pack that does not grow is no progress.
    let held: number | null = null;
    for (const e of reports) {
        if (!e.inventory || typeof e.inventory !== 'object') continue;
        const inv = e.inventory as Record<string, number>;
        const n = [...f.items].reduce((sum, k) => sum + (inv[k] ?? 0), 0);
        if (held !== null && n > held) later(e.t, `${[...f.items].join('/')} carried rose to ${n}`);
        held = n;
    }
    return moved;
}

/** The last phase runs repeat a cycle of at most LOOP_MAX_PERIOD phases, and the plan's progress did not move over them. */
export function loopFinding(f: Facts): Finding | null {
    const names = f.ends.map(x => String(x.e.phase));
    for (let period = 1; period <= LOOP_MAX_PERIOD; period++) {
        const n = LOOP_MIN_REPEATS * period;
        if (names.length < n) continue;
        const tail = names.slice(-n);
        if (!tail.every((x, i) => x === tail[i % period])) continue;
        // a cycle of one name repeated is the period 1 case; a longer period must not be a shorter one
        if (period > 1 && tail.every(x => x === tail[0])) continue;
        const found = unmovedLoop(f, tail.slice(0, period), f.ends.slice(-n));
        if (found) return found;
    }
    return null;
}

/** The finding for `cycle`, which `runs` went round, unless the plan moved meanwhile. */
function unmovedLoop(f: Facts, cycle: string[], runs: Facts['ends']): Finding | null {
    const first = runs[0]!;
    // An old log has no phase-start: the window then opens at the first run's end.
    const begun = f.events.findIndex(e => e.type === 'phase-start' && e.runId === first.e.runId);
    const opened = begun >= 0 ? begun : first.index;
    const openedAt = begun >= 0 ? f.events[begun]!.t : first.e.t - (Number(first.e.durationMs) || 0);
    const before = f.selects.findLast(s => s.index < opened);
    const known = new Set(f.selects.filter(s => before && s.index <= before.index).map(s => s.sig));
    const inside = f.selects.filter(s => before && s.index > before.index);
    let moved = runs.some(x => goalXp(x.e, f.goals));
    if (f.signed) moved ||= inside.some(s => s.sig !== null && !known.has(s.sig));
    // No signature and no goal skill to judge by: any XP at all is the only sign of progress.
    if (!f.judged) moved ||= runs.some(x => Object.keys(xpGainedOf(x.e)).length > 0);
    // An old log wrote no xpGained: with no signature either, nothing says whether the plan moved.
    if (!f.signed && runs.some(x => x.e.xpGained === undefined)) return null;
    const took = f.span(openedAt, runs.at(-1)!.e.t);
    if (moved || took < f.wall(LOOP_MIN_MS)) return null;
    const xp: Record<string, number> = {};
    for (const x of runs) for (const [k, v] of Object.entries(xpGainedOf(x.e))) xp[k] = (xp[k] ?? 0) + v;
    const sig = (inside.at(-1) ?? before)?.said ?? null;
    return {
        signal: 'loop',
        plan: f.plan,
        key: `loop:${[...cycle].sort().join(',')}`,
        evidence: `${cycle.join(' > ')} repeated ${LOOP_MIN_REPEATS} times in ${durationText(took)} with progress unchanged${sig ? ` (${sig})` : ''}; xp meanwhile: ${gainedText(xp) || 'none'}`,
        detail: { cycle, repeats: LOOP_MIN_REPEATS, signature: sig, xp },
    };
}

interface Round {
    key: string;
    phases: Set<string>;
    runs: number;
    ticks: number;
    /** The client's tick as its last run, or a wait after it, ended. */
    tick: number;
    /** When its last run ended. */
    t: number;
    said: string | null;
    xp: Record<string, number>;
}

/** What a phase run left, to know it again: its phase and the pack but for coins, which are spent each time round. */
function endOf(phase: string, after: LogEvent): string {
    const pack = Object.entries((after.inventory ?? {}) as Record<string, number>).filter(([item]) => item !== 'Coins');
    return JSON.stringify([phase, pack.sort(([a], [b]) => (a < b ? -1 : 1))]);
}

/**
 * The rounds of a plan with a `progress` of its own: ROUND_MIN_RUNS phase runs in a row over ROUND_MIN_TICKS that each
 * ended as a run of that phase had before since the progress last changed, whatever XP came in and in whatever order the
 * phases came (`loop` knows only a fixed cycle). Waits and looks neither count nor end one. A plan started again has a new
 * log, so its count begins anew. One finding a round, while it goes on and ROUND_TOLD_MS after.
 */
export function roundFindings(f: Facts): Finding[] {
    const tasks = tasksOf(f.events);
    const started = new Map(f.events.flatMap(e => (e.type === 'phase-start' ? [[e.runId, Number(e.tick)]] : [])));
    const seen = new Set<string>();
    const rounds: Round[] = [];
    let round: Round | null = null;
    let progress = f.selects.find(s => s.declared)?.sig;
    let next = 0;
    f.ends.forEach(({ index, e }, i) => {
        const phase = String(e.phase);
        while (next < f.selects.length && f.selects[next]!.index < index) next++;
        const after = f.selects[next];
        // The state a run left is read at the next selection: none yet, or only after another run (an escape's).
        if (!after?.declared || after.index > (f.ends[i + 1]?.index ?? Infinity)) return;
        if (after.sig !== progress || goalXp(e, f.goals)) {
            progress = after.sig;
            seen.clear();
            round = null;
        }
        const tick = Number(e.tick);
        if (ROUND_LEAVES_OUT.has(tasks.get(phase) ?? '')) {
            if (round) round.tick = tick;
            return;
        }
        const end = endOf(phase, f.events[after.index]!);
        if (!seen.has(end)) {
            seen.add(end);
            round = null;
            return;
        }
        if (!round) {
            round = {
                key: `round:${String(e.runId)}`,
                phases: new Set(),
                runs: 0,
                ticks: 0,
                tick,
                t: 0,
                said: null,
                xp: {},
            };
            rounds.push(round);
        }
        const gap = round.runs > 0 ? started.get(e.runId)! - round.tick : 0;
        round.runs++;
        round.ticks += (Number(e.ticks) || 0) + (gap > 0 && gap <= ROUND_GAP_TICKS ? gap : 0);
        round.tick = tick;
        round.t = e.t;
        round.said = after.said;
        round.phases.add(phase);
        for (const [k, v] of Object.entries(xpGainedOf(e))) round.xp[k] = (round.xp[k] ?? 0) + v;
    });
    return rounds
        .filter(r => r.runs >= ROUND_MIN_RUNS && r.ticks >= ROUND_MIN_TICKS)
        .filter(r => r === round || f.span(r.t) <= ROUND_TOLD_MS)
        .map(({ key, phases, runs, ticks, said, xp }) => ({
            signal: 'loop',
            plan: f.plan,
            key,
            evidence: `${[...phases].join(', ')}: ${runs} phase runs in a row over ${ticks} ticks ended in nothing new (phase and pack seen before) with progress unchanged${said ? ` (${said})` : ''}; xp meanwhile: ${gainedText(xp) || 'none'}`,
            detail: { phases: [...phases], runs, ticks, signature: said, xp },
        }));
}

/** The plan's progress has not moved for STALL_MS, or for FAST_STALL_MS while the running phase gained XP only in other skills. */
export function stallFinding(f: Facts): Finding | null {
    if (!f.judged) return null;
    const { t, why } = f.moved;
    const sinceMs = f.span(t);
    const last = `last: ${why} at ${clock(t)}`;
    if (sinceMs > f.wall(STALL_MS))
        return {
            signal: 'stall',
            plan: f.plan,
            key: 'stall',
            evidence: `no progress for ${durationText(sinceMs)} (${last}); now in ${f.running?.phase || 'between phases'}`,
            detail: { sinceMs, last: why },
        };
    // Only for a goal with a measure that moves on the way: a goal skill, a goal item in the bank, or a declared
    // `progress`. A goal that is one event (a drop, a finished task: `inv('Law rune') > 0`, `said(...)`) reads the same
    // until it is met, so a phase that hunts for it shows no progress however well it goes (qs2-law-rune's ice warriors).
    const measured = f.goals.size > 0 || f.items.size > 0 || f.selects.some(s => s.declared);
    if (!measured || !f.running) return null;
    // no XP at all is `idle`'s, and a quest phase that gathers is not judged: it must have gained something in another skill
    const phaseMs = f.span(f.running.event.t);
    const report = f.running.events.findLast(e => e.type === 'progress');
    const gained = Object.entries(parseGained(report?.gained)).filter(([, v]) => v > 0);
    const fast = f.wall(FAST_STALL_MS);
    if (phaseMs <= fast || sinceMs <= fast) return null;
    if (gained.length === 0 || gained.some(([k]) => isGoal(f.goals, k))) return null;
    const xp = Object.fromEntries(gained);
    return {
        signal: 'stall',
        plan: f.plan,
        key: 'stall',
        evidence: `${f.running.phase} running ${durationText(phaseMs)}, gained XP only in other skills (${gainedText(xp)}) and goal progress unmoved (${last})`,
        detail: { sinceMs, last: why, phase: f.running.phase, fast: true, xp },
    };
}

const shown = (e: LogEvent) => JSON.stringify([e.stepRuns, e.gained]);

/** The running phase's task log shows no change for IDLE_MS (it prints XP and step counts every 30 s). */
export function idleFinding(f: Facts): Finding | null {
    const { running: r } = f;
    if (!r || WAITING_TASKS.has(r.task) || r.events.length === 0) return null;
    const { phase, runId } = r;
    const finding = (evidence: string, detail: Record<string, unknown>): Finding => ({
        signal: 'idle',
        plan: f.plan,
        key: `idle:${runId}`,
        evidence: `${phase} (${r.task}) ${evidence}`,
        detail: { phase, runId, ...detail },
    });
    const reports = r.events.filter(e => e.type === 'progress');
    const latest = reports.at(-1);
    if (latest && reports.length >= 2) {
        const changed = reports.findLastIndex(e => shown(e) !== shown(latest));
        const sinceMs = f.span(reports[changed + 1]!.t);
        if (sinceMs >= f.wall(IDLE_MS))
            return finding(
                `shows the same steps and XP for ${durationText(sinceMs)}: ${String(latest.gained || 'no xp')}; ${JSON.stringify(latest.stepRuns)}`,
                { sinceMs },
            );
    }
    const quietMs = f.span(r.events.reduce((m, e) => Math.max(m, e.t), -Infinity));
    if (quietMs < f.wall(IDLE_MS)) return null;
    return finding(`wrote nothing to its log for ${durationText(quietMs)}`, { quietMs });
}

/** The running phase has taken OVERRUN_FACTOR times its longest earlier run, and OVERRUN_FLOOR_MS, with OVERRUN_MIN_RUNS to go by. */
export function overrunFinding(f: Facts, { history = [], planFile }: WatchdogInput): Finding | null {
    if (!f.running) return null;
    const { phase, task, runId } = f.running;
    const earlier = [
        ...f.ends.filter(x => x.e.phase === phase && x.e.status === 'done').map(x => f.game(Number(x.e.durationMs))),
        ...history.filter(h => h.key === `${task}/${phase}` && h.file !== planFile).map(h => h.ms),
    ].filter(n => Number.isFinite(n) && n > 0);
    if (earlier.length < OVERRUN_MIN_RUNS) return null;
    const longestMs = Math.max(...earlier);
    const elapsedMs = f.game(f.span(f.running.event.t));
    if (elapsedMs <= Math.max(OVERRUN_FLOOR_MS, OVERRUN_FACTOR * longestMs)) return null;
    return {
        signal: 'overrun',
        plan: f.plan,
        key: `overrun:${runId}`,
        evidence: `${phase} (${task}) running ${durationText(elapsedMs)}, over ${OVERRUN_FACTOR}x its longest earlier run (${durationText(longestMs)}, ${earlier.length} runs)`,
        detail: { phase, runId, elapsedMs, longestMs, runs: earlier.length },
    };
}

const samplePos = (e: LogEvent): Sample | null => {
    const pos = e.pos as { x?: unknown; z?: unknown; level?: unknown } | undefined;
    return typeof e.tick === 'number' && typeof pos?.x === 'number' && typeof pos.z === 'number'
        ? { tick: e.tick, x: pos.x, z: pos.z, level: typeof pos.level === 'number' ? pos.level : 0 }
        : null;
};

/** Game minutes as `3.2m`, from ticks (400 ms). */
const gameMinutes = (ticks: number) => `${(ticks / 150).toFixed(1)}m`;

/** The travel and bank legs the plan run has completed: each done phase-end whose phase has a destination (params from the start event). */
function doneLegs(f: Facts): DoneLeg[] {
    const phases = new Map(phasesOf(f.events).map(p => [p.phase, p]));
    return f.ends.flatMap(({ e }) => {
        const p = e.status === 'done' ? phases.get(String(e.phase)) : undefined;
        const dest = p && destinationOf(p.task, p.params);
        return p && dest ? [{ task: p.task, to: dest.to }] : [];
    });
}

/** The running travel or bank phase's walk is a detour (lib/detour.ts). */
export function detourFinding(f: Facts, estimate: LegEstimator = () => undefined): Finding | null {
    const { running: r } = f;
    if (!r || !(TRAVEL_TASKS.has(r.task) || BANK_TASKS.has(r.task))) return null;
    const begun = samplePos(r.event);
    const dest = destinationOf(r.task, r.events.find(e => e.type === 'start')?.params);
    if (!begun || !dest) return null;
    const samples = [begun, ...r.events.filter(e => e.type === 'progress').flatMap(e => samplePos(e) ?? [])];
    const v = legVerdict(samples, dest.to, estimate, dest.tolerance, legRepeated(doneLegs(f), r.task, dest.to));
    if (!v) return null;
    return {
        signal: 'detour',
        plan: f.plan,
        key: `detour:${r.runId}`,
        evidence: `${r.phase} (${r.task}) ${describeVerdict(v, gameMinutes)}`,
        detail: {
            phase: r.phase,
            runId: r.event.runId,
            kind: v.kind,
            elapsedTicks: v.elapsed,
            projectedTicks: v.projected,
            ...(v.estimate !== undefined && { estimateTicks: v.estimate }),
            tiles: v.tiles,
            from: { x: v.from.x, z: v.from.z, level: v.from.level },
            to: v.to,
        },
    };
}
