// The run watchdog's analysis: a plan run's log (and its current phase's task log) in, findings out. Pure: no
// clock, no files; `now` is a time on the logs' own clock (events carry wall-clock `t` in ms), so a finished log
// can be checked as of any moment of it. conductor/tools/watchdog.ts reads the files and prints the findings.
//
// What watches a run, from the inside out:
//   who                      started by               looks at                        and then
//   the stuck window         engine.ts, each task     nothing changes at all          the run ends `stuck`
//     (stuck-window.ts)        run                      (tile, XP, pack, Hitpoints)
//   the gain watch           run-task.ts, one a       no XP, quest or item gained     NO-GAIN lines; plan/runner.ts ends the plan
//     (gain-watch.ts)          process                  for NO_GAIN_TICKS               `no-gain`, a route asks for a new login once
//   THIS, on the run's own   plan-leg.ts, each plan   the signals below, each         WATCHDOG lines in the output, the log and the
//     log (live-watchdog.ts)   run                      minute                          RESULT; the run goes on
//   the same from outside    an agent, by hand        the signals, and a run that     the lines on its own output; with
//     (tools/watchdog.ts)                               died without a RESULT           --exit-on-finding it ends and so wakes its agent
//   the supervisor           a person, an agent or    the client's silence; every     starts client and route again; wakes the session
//     (tools/supervise.ts)     run-host.ts              line the route prints           that conducts on a WATCHDOG line (wake.ts)
//   the host's check         a systemd timer, each    the run and its processes,    messages to a person (run-alarm.ts)
//     (tools/run-host.ts)      minute                   supervise.log, the disk
// A run that lives and earns far slower than planned is `lowrate` here: by way of the supervisor it wakes the conductor by itself.
// area-watch.ts is none of these: a task that waits notes there what stood outside its area, for its own result.
//
// Twelve signals, each a way a run can be busy and still not get anywhere:
//   loop     the last phase runs repeat a cycle of at most LOOP_MAX_PERIOD phases, LOOP_MIN_REPEATS times, over at
//            least LOOP_MIN_MS, and the plan's progress did not move over them; or, for a plan with a `progress` of its
//            own, ROUND_MIN_RUNS of them in a row over ROUND_MIN_TICKS each left a pack that phase had left before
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
// The first six but short-trip, and what counts as progress, are in run-signals.ts; every other signal is in the file its line names.
import { dangerFinding, type DangerSample } from './danger-watch';
import type { LegEstimator } from './detour';
import { paceFindings, type PaceInput } from './leg-pace';
import { lootFinding, type LootSamples } from './loot-watch';
import { restingFinding } from './rest-watch';
import { shortTripFinding } from './run-efficiency';
import { type LogEvent, tasksOf } from './run-logs';
import { type MethodRate, rateFindings } from './run-rate';
import {
    detourFinding,
    factsOf,
    IDLE_MS,
    idleFinding,
    loopFinding,
    overrunFinding,
    roundFindings,
    stallFinding,
} from './run-signals';
import { gameMs, logTickMs } from './tick-rate';
import { errMessage } from './util';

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

/** The history entries of one plan log's events (finished runs only). */
export function historyOf(file: string, events: LogEvent[]): HistoryEntry[] {
    const tickMs = logTickMs(events);
    // Times of an unknown length compare with nothing.
    if (tickMs === undefined) return [];
    const tasks = tasksOf(events);
    return events.flatMap(e => {
        const task = e.type === 'phase-end' && e.status === 'done' ? tasks.get(String(e.phase)) : undefined;
        return task && typeof e.durationMs === 'number'
            ? [{ file, key: `${task}/${String(e.phase)}`, ms: gameMs(e.durationMs, tickMs) }]
            : [];
    });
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

/** What is wrong with a run that is under way at `input.now`; nothing for one that has a result. */
export function check(input: WatchdogInput): Finding[] {
    const facts = factsOf(input);
    if (!facts) return [];
    const { events, phaseEvents, plan, running } = facts;
    const { bankFood, danger: samples, methodRate, pace: held, now } = input;
    const findings: Finding[] = [];
    const add = (name: string, find: () => Finding | readonly Finding[] | null): void => {
        findings.push(...[guarded(name, find) ?? []].flat());
    };
    add('loop', () => loopFinding(facts));
    add('round', () => roundFindings(facts));
    add('stall', () => stallFinding(facts));
    add('idle', () => idleFinding(facts));
    add('overrun', () => overrunFinding(facts, input));
    const rest = guarded(
        'resting',
        () =>
            running &&
            restingFinding({ plan, phase: running.phase, running: running.event, phaseEvents, samples, bankFood, now }),
    );
    if (rest) findings.push(rest);
    // a rest is no detour besides, but one whose log has gone silent hides nothing
    const reported = phaseEvents.findLast(e => e.type === 'progress')?.t ?? running?.event.t;
    const isSilent = reported !== undefined && facts.span(reported) >= facts.wall(IDLE_MS);
    if (!rest || isSilent) add('detour', () => detourFinding(facts, input.estimate));
    if (running) {
        const { phase, runId, task } = running;
        // a route's leg is judged by its pace alone (lib/leg-pace.ts), its method's rate included
        const rate = held?.leg === undefined ? methodRate : undefined;
        add('rate', () => rateFindings({ plan, phase, runId, rate, phaseEvents }));
        add('loot', () => lootFinding(plan, { name: phase, task, runId }, input.loot, now));
    }
    // the latest phase run, running or ended (lib/danger-watch.ts says how little an ended one can show)
    add('danger', () => dangerFinding(events, samples, now));
    add('short trips', () => shortTripFinding(events, plan));
    if (!held || findings.some(f => f.signal === 'lowrate')) return findings;
    const pace = guarded('pace', () =>
        paceFindings({ plan, events, phaseEvents, pace: held, ...(methodRate && { methodRate }) }),
    );
    if (!pace) return findings;
    // what an earlier try has said is not said again, so it stands for nothing else either
    const fresh = pace.filter(f => !held.said?.has(f.key));
    // one cause is one finding: the lost ticks say it, and these say no more than how
    // once it has been said, what else shows is told too
    const said = new Set(events.filter(e => e.type === 'watchdog' && e.t < now).map(e => e.key));
    const told = fresh.some(f => f.signal === 'lowrate' && !said.has(f.key));
    return [...findings.filter(f => !told || !SLOW_SIGNALS.has(f.signal)), ...fresh];
}
