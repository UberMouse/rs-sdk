// The run watchdog's analysis: a plan run's log (and its current phase's task log) in, findings out. Pure: no
// clock, no files; `now` is a time on the logs' own clock (events carry wall-clock `t` in ms), so a finished log
// can be checked as of any moment of it. conductor/tools/watchdog.ts reads the files and prints the findings.
//
// Twelve signals, each a way a run can be busy and still not get anywhere:
//   loop     the last phase runs repeat a cycle of at most LOOP_MAX_PERIOD phases, LOOP_MIN_REPEATS times, over at
//            least LOOP_MIN_MS, and the plan's progress did not move over them
//   stall    the plan's progress has not moved for STALL_MS, or for FAST_STALL_MS while the running phase has run that
//            long gaining XP only in other skills (only when the goal has a measure that moves on the way: a goal
//            skill, a banked goal item or a declared `progress`; a goal that is one event, such as a drop, has none)
//   idle     the running phase's task log shows no change for IDLE_MS (it prints XP and step counts every 30 s)
//   overrun  the running phase has taken OVERRUN_FACTOR times its longest earlier run (this plan run, or any plan
//            log's runs of the same task and phase name), and at least OVERRUN_FLOOR_MS, once it has OVERRUN_MIN_RUNS
//            earlier runs to go by
//   short-trip  twice running a trip cost more than it brought (lib/run-efficiency.ts): a gather filled the pack with a small
//            haul, or a fight went to the bank with most of its food uneaten, and most of the time went elsewhere
//   detour   the running travel or bank phase's leg is a detour (lib/detour.ts): it projects over DETOUR_RATIO times the
//            shortest route from where it started, or the route itself is LONG_LEG_TICKS of game time. Measured in game
//            ticks from the `tick` and `pos` of the phase-start and progress events; a log without them has no signal
//   resting  the running phase has stood on the low-HP guard for RESTING_TICKS out of any fight (lib/rest-watch.ts); while it
//            reports, that is no detour besides
//   lowrate  the Slayer task or the route leg that runs is far behind what its reference gives, trips included
//            (lib/leg-pace.ts); or the running phase of a plan with a measured `method` stayed under RATE_MIN_PCT of it over
//            RATE_WINDOWS consecutive RATE_WINDOW_TICKS windows (lib/run-rate.ts)
//   unmeasured  a Slayer task or a route leg has nothing to be held against (lib/leg-pace.ts)
//   crowded  with lowrate, another player stood within CROWDED_TILES of the bot in at least half the samples of both windows
//   visible-not-taken  the running phase wants a ground item (its `loot` or `items`) that lay reachable within a tile of
//            the bot for LOOT_MIN_SAMPLES ticks with none of it entering the pack (lib/loot-watch.ts): a skipped
//            pickup the progress signals cannot see, as combat loot left behind with a full pack. Read from the
//            phase's tick recording, so a log without one has no signal
//   danger   the latest phase run's recording (running or ended) shows HP at or below DANGER_HP_FRACTION of max, no food in the pack, and the bot
//            in combat, poisoned or losing HP, for DANGER_MIN_TICKS danger ticks of one episode (lib/danger-watch.ts):
//            a bot there dies with nothing else alarming. Retrospective: the watchdogs also check it alone every
//            DANGER_INTERVAL_MS, but the low-HP guard is the defence. Once per episode; a log without a recording has
//            no signal
//
// Progress is a signature read at every plan selection: the `select` event's `progress` (PlanDef.progress) or, for
// a plan that declares none, what its `until` read (`planReads`). A signature not seen at an earlier selection is a
// move; so is XP in a skill the plan's goal is a level of (`level('X')` in the reads, or a `level` / `xp` stop). The pack
// holding more of an item the goal counts in the bank (`bank('X')` in the reads) than at the previous progress report in
// the running phase is progress too. XP in
// other skills is no progress: fishing XP is what a fish/bank loop earns while the quest stands still.
import {
    type DoneLeg,
    destinationOf,
    describeVerdict,
    legRepeated,
    legVerdict,
    type LegEstimator,
    type Sample,
} from './detour';
import { type Sleep, sleptBetween } from './awake-clock';
import { legSkills, paceFindings, type PaceInput, parseGained } from './leg-pace';
import { shortTripFinding } from './run-efficiency';
import { dangerFinding, type DangerSample } from './danger-watch';
import { lootFinding, type LootSamples } from './loot-watch';
import { restingFinding } from './rest-watch';
import { type MethodRate, rateFindings } from './run-rate';
import { parseNdjson as parseLog } from './run-logs';
import { BASE_TICK_MS, gameMs, logTickMs, wallMs } from './tick-rate';
import { BANK_TASKS, TRAVEL_TASKS } from './time-share';
import { errMessage } from './util';

// The thresholds below are 400 ms game time: `check` scales them by the log's own tick length (a run at
// 200 ms has half the wall time for the same game time), and the overrun baseline is in game milliseconds.
export const LOOP_MAX_PERIOD = 4;
export const LOOP_MIN_REPEATS = 3;
/** A cycle that went round this fast is the plan's own idle rail's to end, not a run to stop by hand. */
export const LOOP_MIN_MS = 2 * 60_000;
export const STALL_MS = 30 * 60_000;
/**
 * The faster stall, for a first run with no history: the running phase has gone this long earning XP only in skills
 * that are not the plan's goal, with the progress unmoved over the same time.
 */
export const FAST_STALL_MS = 8 * 60_000;
export const IDLE_MS = 6 * 60_000;
export const OVERRUN_FACTOR = 4;
export const OVERRUN_FLOOR_MS = 5 * 60_000;
/**
 * Earlier runs the overrun baseline needs: one quick run is luck, not a norm (hunt-talisman's 98 s drop hunt made a
 * 7-minute one an overrun; every overrun flagged on 20 Dec 2026 went by a single run).
 */
export const OVERRUN_MIN_RUNS = 3;
/** Tasks that wait on purpose: their phase can sit unchanged for as long as its `until` takes. */
const WAITING_TASKS = new Set(['wait']);

export const SIGNALS = [
    'loop',
    'stall',
    'idle',
    'overrun',
    'short-trip',
    'detour',
    'resting',
    'lowrate',
    'unmeasured',
    'crowded',
    'visible-not-taken',
    'danger',
] as const;
export type Signal = (typeof SIGNALS)[number];

/** What a slow stretch shows as beside `lowrate`. */
const SLOW_SIGNALS: ReadonlySet<Signal> = new Set(['loop', 'stall', 'overrun', 'short-trip']);

export interface Finding {
    signal: Signal;
    plan: string;
    /** Same for the same problem in the same run, so a watcher prints it once. */
    key: string;
    /** One line, no newline. */
    evidence: string;
    detail: Record<string, unknown>;
}

/** One log line, as the engine wrote it. */
export interface LogEvent {
    t: number;
    type: string;
    [k: string]: unknown;
}

/** A finished phase run of some plan log, for the overrun baseline. */
export interface HistoryEntry {
    file: string;
    /** `<task>/<phase name>` */
    key: string;
    /** Game milliseconds (400 ms ticks, lib/tick-rate.ts), so a run at another tick length compares. */
    ms: number;
}

export interface WatchdogInput {
    /** The plan log's events. */
    events: LogEvent[];
    /** The running phase's task log, when there is one. */
    phaseEvents?: LogEvent[];
    /** The plan log's path: its own entries are left out of `history`. */
    planFile?: string;
    history?: HistoryEntry[];
    /** The shortest-route estimator of the detour signal (lib/detour.ts); without one only its length rule applies. */
    estimate?: LegEstimator;
    /** The measured rate of the plan's method (lib/run-rate.ts); without one the rate signals stay off. */
    methodRate?: MethodRate;
    /** What the plan run is held to by the ticks it takes (lib/leg-pace-logs.ts `loadPace`); without it those signals stay off. */
    pace?: PaceInput;
    /** The running phase's wanted ground items per tick (lib/loot-watch.ts); without them the `visible-not-taken` signal stays off. */
    loot?: LootSamples;
    /** The latest phase run's HP, pack and combat per tick (lib/danger-watch.ts); without them the `danger` signal stays off. */
    danger?: DangerSample[];
    /** The food in the bank (lib/rest-watch.ts `bankedMeals`), which the `resting` signal says. */
    bankFood?: number | undefined;
    now: number;
}

/** A log's events: its JSON lines that carry a numeric `t`. */
export const parseNdjson = (text: string): LogEvent[] => parseLog<LogEvent>(text, e => typeof e.t === 'number');

/** The history entries of one plan log's events (finished runs only). */
export function historyOf(file: string, events: LogEvent[]): HistoryEntry[] {
    const start = events.find(e => e.type === 'start');
    const tasks = new Map<string, string>();
    for (const p of (start?.phases as { phase: string; task: string }[] | undefined) ?? []) tasks.set(p.phase, p.task);
    const tickMs = logTickMs(events);
    // Times of an unknown length compare with nothing.
    if (tickMs === undefined) return [];
    const out: HistoryEntry[] = [];
    for (const e of events) {
        if (e.type !== 'phase-end' || e.status !== 'done') continue;
        const task = tasks.get(String(e.phase));
        if (task && typeof e.durationMs === 'number')
            out.push({ file, key: `${task}/${String(e.phase)}`, ms: gameMs(e.durationMs, tickMs) });
    }
    return out;
}

/** The last phase-start or phase-end of a plan log: a start means that phase is running. */
export const lastPhaseEvent = (events: LogEvent[]): LogEvent | undefined =>
    events.findLast(e => e.type === 'phase-start' || e.type === 'phase-end');

const fmtMin = (ms: number) => {
    const s = Math.round(ms / 1000);
    return s < 120 ? `${s}s` : `${Math.round(s / 60)}m`;
};
/** `13:59`, UTC. */
export const clock = (t: number) => new Date(t).toISOString().slice(11, 16);

interface Select {
    index: number;
    t: number;
    sig: string | null;
    /** The same as it may be sent (`sayable`). */
    said: string | null;
    /** The signature is the plan's own `progress`, not the reads of its `until`. */
    declared: boolean;
}

/** The signature as a finding says it: a string the `until` read (the last phase's reason, a chat line) can name a player, so it stays in the log. */
const sayable = (e: LogEvent): string | null => {
    const own = e.progress !== undefined && e.progress !== null;
    if (own || !e.planReads || typeof e.planReads !== 'object') return signatureOf(e);
    const plain = Object.entries(e.planReads).filter(([, v]) => typeof v === 'number' || typeof v === 'boolean');
    return plain.length > 0 ? JSON.stringify(Object.fromEntries(plain)) : null;
};
const signatureOf = (e: LogEvent): string | null => {
    if (e.progress !== undefined && e.progress !== null) return String(e.progress);
    if (e.planReads && typeof e.planReads === 'object') return JSON.stringify(e.planReads);
    return null;
};

/** CLI stops name a skill in lower case (`level:crafting:80`), XP records in title case: compare folded. */
const isGoal = (goals: Set<string>, skill: string) => goals.has(skill.toLowerCase());

/** The items the plan's goal counts in the bank (`bank('Coins') >= n`): carrying more of one is progress toward it. */
function goalItems(events: LogEvent[]): Set<string> {
    const items = new Set<string>();
    for (const e of events)
        if (e.type === 'select' && e.planReads && typeof e.planReads === 'object')
            for (const k of Object.keys(e.planReads)) {
                const m = /^bank\('([^']+)'\)/.exec(k);
                if (m) items.add(m[1]!);
            }
    return items;
}

/** The skills the plan's goal is a level or XP of. */
export function goalSkills(events: LogEvent[]): Set<string> {
    const skills = new Set<string>();
    for (const e of events) {
        if (e.type === 'select' && e.planReads && typeof e.planReads === 'object')
            for (const k of Object.keys(e.planReads)) {
                const m = /^(?:level|xp)\('([^']+)'\)/.exec(k);
                if (m) skills.add(m[1]!.toLowerCase());
            }
        if (e.type === 'start')
            for (const s of (e.stops as { kind: string; skill?: string }[] | undefined) ?? [])
                if ((s.kind === 'level' || s.kind === 'xp') && s.skill) skills.add(s.skill.toLowerCase());
    }
    return skills;
}

const goalXp = (xp: unknown, goals: Set<string>) =>
    Object.entries((xp ?? {}) as Record<string, number>).some(([k, v]) => isGoal(goals, k) && v > 0);

const samplePos = (e: LogEvent): Sample | null => {
    const pos = e.pos as { x?: unknown; z?: unknown; level?: unknown } | undefined;
    return typeof e.tick === 'number' && typeof pos?.x === 'number' && typeof pos.z === 'number'
        ? { tick: e.tick, x: pos.x, z: pos.z, level: typeof pos.level === 'number' ? pos.level : 0 }
        : null;
};

/** Game minutes as `3.2m`, from ticks (400 ms). */
const gameMinutes = (ticks: number) => `${(ticks / 150).toFixed(1)}m`;

/** The travel and bank legs the plan run has completed: each done phase-end whose phase has a destination (params from the start event). */
function doneLegs(start: LogEvent, events: LogEvent[]): DoneLeg[] {
    const phases = new Map<string, { task: string; params?: unknown }>();
    for (const p of (start.phases as { phase: string; task: string; params?: unknown }[] | undefined) ?? [])
        phases.set(p.phase, p);
    return events.flatMap(e => {
        const p = e.type === 'phase-end' && e.status === 'done' ? phases.get(String(e.phase)) : undefined;
        const dest = p && destinationOf(p.task, p.params);
        return p && dest ? [{ task: p.task, to: dest.to }] : [];
    });
}

/** The `detour` finding of the running phase, when it is a travel or bank phase whose leg is one (lib/detour.ts). */
function detourFinding(
    plan: string,
    running: LogEvent,
    phaseEvents: LogEvent[],
    task: string,
    done: readonly DoneLeg[],
    estimate: LegEstimator = () => undefined,
): Finding | null {
    if (!TRAVEL_TASKS.has(task) && !BANK_TASKS.has(task)) return null;
    const begun = samplePos(running);
    const dest = destinationOf(task, phaseEvents.find(e => e.type === 'start')?.params);
    if (!begun || !dest) return null;
    const samples = [begun, ...phaseEvents.filter(e => e.type === 'progress').flatMap(e => samplePos(e) ?? [])];
    const v = legVerdict(samples, dest.to, estimate, dest.tolerance, legRepeated(done, task, dest.to));
    if (!v) return null;
    const phase = String(running.phase);
    return {
        signal: 'detour',
        plan,
        key: `detour:${String(running.runId)}`,
        evidence: `${phase} (${task}) ${describeVerdict(v, gameMinutes)}`,
        detail: {
            phase,
            runId: running.runId,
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

const broken = new Set<string>();
/** One check by itself: where it throws, the others of that look still count. Said once a process. */
function guarded<T>(name: string, find: () => T): T | null {
    try {
        return find();
    } catch (e) {
        if (!broken.has(name)) console.error(`the watchdog's ${name} check failed: ${errMessage(e)}`);
        broken.add(name);
        return null;
    }
}

export function check(input: WatchdogInput): Finding[] {
    const events = input.events.filter(e => e.t <= input.now);
    const start = events.find(e => e.type === 'start');
    if (!start || events.some(e => e.type === 'result')) return [];
    const plan = String(start.plan ?? '?');
    // Unknown: thresholds at the upstream tick, the longest wait.
    const tickMs = logTickMs(events) ?? BASE_TICK_MS;
    const now = input.now;
    // The host's sleeps (`sleep` events, lib/awake-clock.ts): no run gets anywhere while it sleeps, so none counts.
    // run-task writes each to the plan log and the phase log: counted once.
    const sleepsByEnd = new Map<number, Sleep>();
    for (const e of [...events, ...(input.phaseEvents ?? [])])
        if (
            e.type === 'sleep' &&
            e.t <= now &&
            typeof e.from === 'number' &&
            typeof e.to === 'number' &&
            typeof e.ms === 'number'
        )
            sleepsByEnd.set(e.to, { from: e.from, to: e.to, ms: e.ms });
    const sleeps = [...sleepsByEnd.values()];
    /** Wall time from `from` to `to` (default now) with the sleeps left out. */
    const span = (from: number, to = now) => to - from - sleptBetween(sleeps, from, to);
    const findings: Finding[] = [];
    const goals = goalSkills(events);
    // a leg that counts fish in the bank moves by the Cooking XP its reference is measured in
    for (const skill of legSkills(input.pace)) goals.add(skill.toLowerCase());
    const items = goalItems(events);
    const tasks = new Map<string, string>();
    for (const p of (start.phases as { phase: string; task: string }[] | undefined) ?? []) tasks.set(p.phase, p.task);

    const selects: Select[] = [];
    const ends: { index: number; e: LogEvent }[] = [];
    events.forEach((e, index) => {
        if (e.type === 'select')
            selects.push({
                index,
                t: e.t,
                sig: signatureOf(e),
                said: sayable(e),
                declared: e.progress !== undefined && e.progress !== null,
            });
        else if (e.type === 'phase-end') ends.push({ index, e });
    });
    const signed = selects.some(s => s.sig !== null);
    const judged = signed || goals.size > 0;
    // A goal with a measure that moves on the way: a goal skill, a goal item in the bank, or a declared `progress`. A
    // goal that is one event (a drop, a finished task: `inv('Law rune') > 0`, `said(...)`) reads the same until it is
    // met, so a phase that hunts for it shows no progress however well it goes.
    const measured = goals.size > 0 || items.size > 0 || selects.some(s => s.declared);

    // Moves: when the plan last got somewhere.
    const seen = new Set<string>();
    let lastMove = start.t;
    let lastMoveWhy = 'plan start';
    for (const s of selects) {
        if (s.sig === null) continue;
        if (seen.size > 0 && !seen.has(s.sig)) {
            lastMove = s.t;
            lastMoveWhy = s.said === null ? 'the progress of the plan' : `progress became ${s.said}`;
        }
        seen.add(s.sig);
    }
    for (const { e } of ends)
        if (goalXp(e.xpGained, goals) && e.t > lastMove) {
            lastMove = e.t;
            lastMoveWhy = `${[...goals].join('/')} XP`;
        }

    // The running phase: the last event is its start.
    const lastEvent = lastPhaseEvent(events);
    const running = lastEvent?.type === 'phase-start' ? lastEvent : null;
    const phaseName = running ? String(running.phase) : '';
    const phaseEvents = (input.phaseEvents ?? []).filter(e => e.t <= now);

    if (running) {
        // Goal XP gained inside the running phase counts as the plan moving.
        let prev = 0;
        for (const e of phaseEvents) {
            if (e.type !== 'progress') continue;
            const got = Object.entries(parseGained(e.gained)).reduce((n, [k, v]) => (isGoal(goals, k) ? n + v : n), 0);
            if (got > prev && e.t > lastMove) {
                lastMove = e.t;
                lastMoveWhy = `${[...goals].join('/')} XP in ${phaseName}`;
            }
            prev = got;
        }
        // A goal item banked only when the phase ends (coins thieved): the pack holding more of it than at the
        // previous report is progress. A pack that does not grow is no progress.
        if (items.size > 0) {
            const held = (e: LogEvent) => {
                const inv = e.inventory as Record<string, number>;
                return [...items].reduce((n, k) => n + (inv[k] ?? 0), 0);
            };
            let before: number | null = null;
            for (const e of phaseEvents) {
                if (e.type !== 'progress' || !e.inventory || typeof e.inventory !== 'object') continue;
                const n = held(e);
                if (before !== null && n > before && e.t > lastMove) {
                    lastMove = e.t;
                    lastMoveWhy = `${[...items].join('/')} carried rose to ${n}`;
                }
                before = n;
            }
        }
    }

    // loop
    const names = ends.map(x => String(x.e.phase));
    for (let p = 1; p <= LOOP_MAX_PERIOD; p++) {
        const n = LOOP_MIN_REPEATS * p;
        if (names.length < n) continue;
        const tail = names.slice(-n);
        if (!tail.every((x, i) => x === tail[i % p])) continue;
        // a cycle of one name repeated is the period 1 case; a longer period must not be a shorter one
        if (p > 1 && tail.every(x => x === tail[0])) continue;
        const first = ends[ends.length - n]!;
        // An old log has no phase-start: the window then opens at the first run's end.
        const startEvt = events.findIndex(e => e.type === 'phase-start' && e.runId === first.e.runId);
        const opened = startEvt >= 0 ? startEvt : first.index;
        const openedAt = startEvt >= 0 ? events[startEvt]!.t : first.e.t - (Number(first.e.durationMs) || 0);
        const before = selects.filter(s => s.index < opened).at(-1);
        const baseSigs = new Set(selects.filter(s => before && s.index <= before.index).map(s => s.sig));
        const windowSelects = selects.filter(s => before && s.index > before.index);
        const windowEnds = ends.slice(-n);
        let moved = windowEnds.some(x => goalXp(x.e.xpGained, goals));
        if (signed) moved ||= windowSelects.some(s => s.sig !== null && !baseSigs.has(s.sig));
        // No signature and no goal skill to judge by: any XP at all is the only sign of progress.
        if (!judged) moved ||= windowEnds.some(x => Object.keys((x.e.xpGained ?? {}) as object).length > 0);
        // An old log wrote no xpGained: with no signature either, nothing says whether the plan moved.
        if (!signed && windowEnds.some(x => x.e.xpGained === undefined)) continue;
        if (moved || span(openedAt, windowEnds.at(-1)!.e.t) < wallMs(LOOP_MIN_MS, tickMs)) continue;
        const xp: Record<string, number> = {};
        for (const x of windowEnds)
            for (const [k, v] of Object.entries((x.e.xpGained ?? {}) as Record<string, number>))
                xp[k] = (xp[k] ?? 0) + v;
        const cycle = tail.slice(0, p);
        const sig = (windowSelects.at(-1) ?? before)?.said ?? null;
        findings.push({
            signal: 'loop',
            plan,
            key: `loop:${[...cycle].sort().join(',')}`,
            evidence: `${cycle.join(' > ')} repeated ${LOOP_MIN_REPEATS} times in ${fmtMin(span(openedAt, windowEnds.at(-1)!.e.t))} with progress unchanged${sig ? ` (${sig})` : ''}; xp meanwhile: ${
                Object.entries(xp)
                    .map(([k, v]) => `${k} +${v}`)
                    .join(', ') || 'none'
            }`,
            detail: { cycle, repeats: LOOP_MIN_REPEATS, signature: sig, xp },
        });
        break;
    }

    // stall
    if (judged && span(lastMove) > wallMs(STALL_MS, tickMs))
        findings.push({
            signal: 'stall',
            plan,
            key: 'stall',
            evidence: `no progress for ${fmtMin(span(lastMove))} (last: ${lastMoveWhy} at ${clock(lastMove)}); now in ${phaseName || 'between phases'}`,
            detail: { sinceMs: span(lastMove), last: lastMoveWhy },
        });

    // fast stall: the phase earns XP, but none of it is the goal's (no XP at all is `idle`'s, and a quest phase that
    // gathers is not judged: it must have gained something in another skill). Not for a one-event goal: nothing
    // between start and done to see it move by (qs2-law-rune's ice warriors, werewolves' Slayer task), so only the
    // plain stall applies.
    if (judged && measured && running && !findings.some(f => f.signal === 'stall')) {
        const phaseMs = span(running.t);
        const gained = parseGained(phaseEvents.filter(e => e.type === 'progress').at(-1)?.gained);
        const other = Object.entries(gained).filter(([k, v]) => !isGoal(goals, k) && v > 0);
        const goalGot = Object.entries(gained).some(([k, v]) => isGoal(goals, k) && v > 0);
        if (
            phaseMs > wallMs(FAST_STALL_MS, tickMs) &&
            span(lastMove) > wallMs(FAST_STALL_MS, tickMs) &&
            other.length > 0 &&
            !goalGot
        )
            findings.push({
                signal: 'stall',
                plan,
                key: 'stall',
                evidence: `${phaseName} running ${fmtMin(phaseMs)}, gained XP only in other skills (${other.map(([k, v]) => `${k} +${v}`).join(', ')}) and goal progress unmoved (last: ${lastMoveWhy} at ${clock(lastMove)})`,
                detail: {
                    sinceMs: span(lastMove),
                    last: lastMoveWhy,
                    phase: phaseName,
                    fast: true,
                    xp: Object.fromEntries(other),
                },
            });
    }

    if (running) {
        const task = tasks.get(phaseName) ?? '?';
        const runId = String(running.runId);

        // idle
        if (!WAITING_TASKS.has(task) && phaseEvents.length > 0) {
            const progress = phaseEvents.filter(e => e.type === 'progress');
            const payload = (e: LogEvent) => JSON.stringify([e.stepRuns, e.gained]);
            let since = progress.at(-1)?.t ?? running.t;
            for (let i = progress.length - 1; i >= 0 && payload(progress[i]!) === payload(progress.at(-1)!); i--)
                since = progress[i]!.t;
            const quiet = span(phaseEvents.reduce((m, e) => Math.max(m, e.t), -Infinity));
            if (progress.length >= 2 && span(since) >= wallMs(IDLE_MS, tickMs))
                findings.push({
                    signal: 'idle',
                    plan,
                    key: `idle:${runId}`,
                    evidence: `${phaseName} (${task}) shows the same steps and XP for ${fmtMin(span(since))}: ${String(progress.at(-1)!.gained || 'no xp')}; ${JSON.stringify(progress.at(-1)!.stepRuns)}`,
                    detail: { phase: phaseName, runId, sinceMs: span(since) },
                });
            else if (quiet >= wallMs(IDLE_MS, tickMs))
                findings.push({
                    signal: 'idle',
                    plan,
                    key: `idle:${runId}`,
                    evidence: `${phaseName} (${task}) wrote nothing to its log for ${fmtMin(quiet)}`,
                    detail: { phase: phaseName, runId, quietMs: quiet },
                });
        }

        // overrun
        const key = `${task}/${phaseName}`;
        const earlier = [
            ...ends
                .filter(x => x.e.phase === phaseName && x.e.status === 'done')
                .map(x => gameMs(Number(x.e.durationMs), tickMs)),
            ...(input.history ?? []).filter(h => h.key === key && h.file !== input.planFile).map(h => h.ms),
        ].filter(n => Number.isFinite(n) && n > 0);
        if (earlier.length >= OVERRUN_MIN_RUNS) {
            const longest = Math.max(...earlier);
            const elapsed = gameMs(span(running.t), tickMs);
            if (elapsed > Math.max(OVERRUN_FLOOR_MS, OVERRUN_FACTOR * longest))
                findings.push({
                    signal: 'overrun',
                    plan,
                    key: `overrun:${runId}`,
                    evidence: `${phaseName} (${task}) running ${fmtMin(elapsed)}, over ${OVERRUN_FACTOR}x its longest earlier run (${fmtMin(longest)}, ${earlier.length} runs)`,
                    detail: { phase: phaseName, runId, elapsedMs: elapsed, longestMs: longest, runs: earlier.length },
                });
        }
    }

    const add = (name: string, find: () => Finding | readonly Finding[] | null | undefined): void => {
        findings.push(...[guarded(name, find) ?? []].flat());
    };
    if (running) {
        const task = tasks.get(phaseName) ?? '?';
        const { danger: samples, bankFood } = input;
        const rest = guarded('resting', () =>
            restingFinding({ plan, phase: phaseName, running, phaseEvents, samples, bankFood, now }),
        );
        if (rest) findings.push(rest);
        // a rest whose log has gone silent hides nothing
        const reported = phaseEvents.findLast(e => e.type === 'progress')?.t ?? running.t;
        if (!rest || span(reported) >= wallMs(IDLE_MS, tickMs))
            add('detour', () =>
                detourFinding(plan, running, phaseEvents, task, doneLegs(start, events), input.estimate),
            );
        add('rate', () =>
            rateFindings({
                plan,
                phase: phaseName,
                runId: String(running.runId),
                // a route's leg is judged by its pace alone (lib/leg-pace.ts), its method's rate included
                rate: input.pace?.leg === undefined ? input.methodRate : undefined,
                phaseEvents,
            }),
        );
        add('loot', () => lootFinding(plan, { name: phaseName, task, runId: String(running.runId) }, input.loot, now));
    }
    // the latest phase run, running or ended (lib/danger-watch.ts says how little an ended one can show)
    add('danger', () => dangerFinding(events, input.danger, now));
    add('short trips', () => shortTripFinding(events, plan));
    const held = input.pace;
    if (!held || findings.some(f => f.signal === 'lowrate')) return findings;
    const { methodRate } = input;
    const pace = guarded('pace', () =>
        paceFindings({ plan, events, phaseEvents, pace: held, ...(methodRate && { methodRate }) }),
    );
    if (!pace) return findings;
    // what an earlier try has said is not said again, so it stands for nothing else either
    const fresh = pace.filter(f => !held.said?.has(f.key));
    // one cause is one finding: the lost ticks say it, and these say no more than how
    const told = fresh.some(f => f.signal === 'lowrate');
    return [...findings.filter(f => !told || !SLOW_SIGNALS.has(f.signal)), ...fresh];
}

/** Phase runs shown in the evidence block. */
export const EVIDENCE_RUNS = 6;

/**
 * What whoever is woken by a finding reads first: the logs' paths, the last phase runs with their durations and
 * reasons, and the progress signatures in the order the plan saw them (a repeat is not listed again).
 */
export function evidenceBlock(events: LogEvent[], files: { plan?: string; phase?: string }): string[] {
    const lines = [`  plan log:  ${files.plan ?? '?'}`, `  phase log: ${files.phase ?? '(none: between phases)'}`];
    const ends = events.filter(e => e.type === 'phase-end').slice(-EVIDENCE_RUNS);
    lines.push(`  last ${ends.length} phase runs:`);
    for (const e of ends) {
        const xp = Object.entries((e.xpGained ?? {}) as Record<string, number>)
            .map(([k, v]) => `${k} +${v}`)
            .join(', ');
        lines.push(
            `    ${clock(e.t)} ${String(e.phase)} ${String(e.status)} ${fmtMin(Number(e.durationMs) || 0)}${xp ? ` [${xp}]` : ''}: ${String(e.reason ?? '').slice(0, 120)}`,
        );
    }
    lines.push('  progress signatures, in order seen:');
    const seen = new Set<string>();
    for (const e of events)
        if (e.type === 'select') {
            const sig = signatureOf(e);
            if (sig !== null && !seen.has(sig)) {
                seen.add(sig);
                lines.push(`    ${clock(e.t)} ${sig.slice(0, 160)}`);
            }
        }
    if (seen.size === 0) lines.push('    (the plan declares none and its until reads nothing)');
    return lines;
}

/** A finding another watcher reported (--since-last) is reported again after this, if the run still shows it. */
export const REPORT_AGAIN_MS = 10 * 60_000;
/** A log with no pid counts as live when it was written to this recently. */
export const LIVE_LOG_MS = 10 * 60_000;
/**
 * A run whose process died without a result is reported as crashed while its log is this fresh, and only when this
 * watcher saw it happen; an older one is history.
 */
export const CRASH_REPORT_MS = 30 * 60_000;
/** With --exit-on-finding: how long to wait for a bot's plan run to appear before it counts as having none. */
export const NO_RUN_GRACE_MS = 2 * 60_000;

/** `live`: still running. `finished`: has a result. `crashed`: its process died with no result, lately. `stale`: neither (old). */
export type RunStatus = 'live' | 'finished' | 'crashed' | 'stale';

/**
 * What a plan log's state is, from its events, its writer's pid (when the log names one) and how long ago it was written.
 * `witnessed`: this watcher saw the run live, or the log was written after the watcher started. A deliberate stop
 * (SIGINT, a kill before connect) leaves the same log as a crash, so a dead pid no watcher saw die is `stale`.
 */
export function runStatus(
    events: LogEvent[],
    pid: unknown,
    pidAlive: boolean,
    logAgeMs: number,
    witnessed: boolean,
): RunStatus {
    if (events.some(e => e.type === 'result')) return 'finished';
    if (typeof pid !== 'number') return logAgeMs < LIVE_LOG_MS ? 'live' : 'stale';
    if (pidAlive) return 'live';
    return witnessed && logAgeMs < CRASH_REPORT_MS ? 'crashed' : 'stale';
}

/** Whether a process's command line (NUL-separated, as /proc gives it) is a run-task.ts run of this bot. */
export const isRunTaskOf = (cmdline: string, bot: string): boolean =>
    cmdline.includes('run-task.ts') && cmdline.split('\0').includes(bot);

/** The finding for a run whose process died with no result. It rides the `idle` signal, so its line fits the format. */
export function crashFinding(events: LogEvent[], pid: number): Finding {
    const plan = String(events.find(e => e.type === 'start')?.plan ?? '?');
    const last = events.at(-1)?.t ?? 0;
    const at = new Date(last).toISOString();
    return {
        signal: 'idle',
        plan,
        key: `crashed:${pid}`,
        evidence: `process ${pid} died without a result (last event ${at})`,
        detail: { pid, lastEventAt: at, crashed: true },
    };
}

/**
 * Whether `--exit-on-finding` may exit 0: no run is live now, every bot has been seen live (and has ended) or has had
 * the grace period to start one. One bot ending while another has not started yet is not the end.
 */
export function mayExitClean(a: {
    bots: string[];
    live: ReadonlySet<string>;
    seenLive: ReadonlySet<string>;
    startedAt: number;
    now: number;
}): boolean {
    if (a.live.size > 0) return false;
    return a.bots.every(b => a.seenLive.has(b) || a.now - a.startedAt > NO_RUN_GRACE_MS);
}

/** Parse a seen-file: id -> when first reported. A torn or foreign file is an empty one. */
export function parseSeen(text: string): Record<string, number> {
    try {
        const v: unknown = JSON.parse(text);
        if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
        return Object.fromEntries(Object.entries(v).filter(([, t]) => typeof t === 'number')) as Record<string, number>;
    } catch {
        return {};
    }
}

/** The entries still within REPORT_AGAIN_MS. */
export const pruneSeen = (seen: Record<string, number>, now: number): Record<string, number> =>
    Object.fromEntries(Object.entries(seen).filter(([, t]) => now - t < REPORT_AGAIN_MS));
