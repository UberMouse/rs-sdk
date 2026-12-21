// The shadow lookahead's decisions (conductor/docs/route-runner-design.md, section B), pure: tools/shadow.ts reads the
// main bot's and the shadow's route status files, runs the shadow one leg at a time (`run-task --route --shadow`) and
// asks these functions what to do at each boundary. The shadow is a faster isolated copy of the account running the
// same route ahead of main, so a failure is found (and fixed) before main gets there.
import { diffFingerprints, type Fingerprint } from './fingerprint';
import { journalStamp, type JournalLine } from './journal';
import { formatDigest } from './stall-digest';
import {
    failureReason,
    type RouteEndStatus,
    type RouteLegRow,
    type RouteResult,
    type RouteStatusUpdate,
    type RouteStopKind,
} from './route';
import type { RouteStatusFile } from './route-status';

/**
 * The shadow instance's tick in ms: conductor/local/shadow.sh's NODE_TICKRATE default (a unit test holds the two
 * equal), and the sampling interval before a run has measured its tick. 100 per the tick-length spike
 * (conductor/docs/parallel-bots.md).
 */
export const SHADOW_TICK_MS = 100;

/** The instance reserved for the shadow (conductor/docs/parallel-bots.md); another needs an explicit override. */
export const SHADOW_INSTANCE = 5;

export const SHADOW_DEFAULTS = {
    /** The shadow waits once it is this many legs ahead of main. */
    leadLegs: 2,
    /**
     * Or this many game ticks ahead (by its own leg ticks): an hour of main at 200 ms. A fix made while the shadow is
     * further ahead would leave its later evidence stale anyway.
     */
    leadTicks: 18_000,
    /** No new shadow leg starts while the 1-minute loadavg is above this (16 cores; the main bots come first). */
    maxLoad: 14,
} as const;

/** Whether the shadow holds at its boundary for the machine's load (wall-clock loadavg, not game time). */
export const loadPaused = (load1: number, max: number = SHADOW_DEFAULTS.maxLoad): boolean => load1 > max;

/** The 95th percentile (nearest rank) of `xs`; undefined for none. */
export function p95(xs: readonly number[]): number | undefined {
    if (xs.length === 0) return undefined;
    const sorted = [...xs].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(0.95 * sorted.length) - 1)];
}

/**
 * Samples the client's state age once a tick (a wall-clock timer: getStateAge is in ms) for a shadow leg, as how far
 * it is past one tick: the state comes once a tick, so a sample at a random point of the tick reads anywhere from 0 to
 * a tick on a healthy feed, and only the part past a tick says the client or this process fell behind. `stop` ends it
 * and returns the p95 in ms (0 when the run ended before the first sample).
 */
export function sampleStateAge(
    source: { getStateAge(): number },
    tickMs: () => number | undefined,
    timers: {
        setInterval(fn: () => void, ms: number): unknown;
        clearInterval(handle: unknown): void;
    } = {
        setInterval: (fn, ms) => setInterval(fn, ms),
        clearInterval: h => clearInterval(h as ReturnType<typeof setInterval>),
    },
): { stop(): number } {
    const samples: number[] = [];
    // before the first tick measure the shadow's nominal tick (conductor/local/shadow.sh)
    const every = tickMs() ?? SHADOW_TICK_MS;
    const handle = timers.setInterval(() => {
        samples.push(Math.max(0, source.getStateAge() - (tickMs() ?? every)));
    }, every);
    return {
        stop() {
            timers.clearInterval(handle);
            // no sample: the run was over within one tick, too soon to fall behind
            return p95(samples) ?? 0;
        },
    };
}

/**
 * Whether a shadow finding is evidence: its failing leg's state lag p95 under half the measured tick. A stop no leg
 * ran for (a `requires` unmet, a refusal) read the state at rest, so no lag can explain it: trusted. A leg that ran
 * with no sample, or no measured tick, is not.
 */
export function trusted(stateAgeP95: number | undefined, tickMs: number | undefined, ranLeg = true): boolean {
    if (!ranLeg) return true;
    return stateAgeP95 !== undefined && tickMs !== undefined && stateAgeP95 < tickMs / 2;
}

const slug = (s: string) =>
    s
        .toLowerCase()
        .replace(/[^a-z0-9-]+/g, '-')
        .replace(/^-+|-+$/g, '');

/** The library save a failing shadow stop is kept as: `shadow-<route>-<leg>-<stamp>`, in save.ts's name charset. */
export const shadowSaveName = (route: string, leg: string, stamp: string): string =>
    `shadow-${slug(route)}-${slug(leg)}-${slug(stamp)}`;

/** Where main is on the route: the leg it runs or runs next, and the game ticks it is into that leg. */
export interface MainPosition {
    leg: number;
    inLegTicks: number;
    /** How main's route ended, when its process has. */
    ended: RouteStopKind | null;
}

const fromUpdate = (u: RouteStatusUpdate, legs: readonly string[]): Omit<MainPosition, 'ended'> => {
    const prep = u.legName !== legs[u.leg];
    if (u.status === 'running') return { leg: u.leg, inLegTicks: Math.max(0, u.updatedAtTick - u.startTick) };
    return { leg: u.status === 'done' && !prep ? u.leg + 1 : u.leg, inLegTicks: 0 };
};

/** Main's position from its route status file, or null when it has none for this route. */
export function mainPosition(
    status: RouteStatusFile | null,
    route: string,
    legs: readonly string[],
): MainPosition | null {
    if (!status || status.route !== route) return null;
    if (!('routeEnded' in status)) return { ...fromUpdate(status, legs), ended: null };
    const ended = status.routeEnded;
    if (ended === 'complete') return { leg: legs.length, inLegTicks: 0, ended };
    const at = status.stopLeg === null ? -1 : legs.indexOf(status.stopLeg);
    if (at >= 0) return { leg: at, inLegTicks: 0, ended };
    return status.lastLeg ? { ...fromUpdate(status.lastLeg, legs), ended } : null;
}

/** The boundary fingerprint a status holds: a leg (not a prep) ended done with its until met; else null. */
export function boundaryOf(
    status: RouteStatusFile | RouteStatusUpdate | RouteEndStatus | null,
    legs: readonly string[],
): { leg: number; fingerprint: Fingerprint } | null {
    if (!status) return null;
    const end = 'routeEnded' in status ? status : null;
    const u = end ? end.lastLeg : (status as RouteStatusUpdate);
    if (!u || u.status !== 'done' || !u.fingerprint || u.legName !== legs[u.leg]) return null;
    // a leg that ended done with its until unmet stopped the route there: not a boundary the next leg starts from
    if (end && end.stopLeg === u.legName && end.routeEnded !== 'complete') return null;
    return { leg: u.leg, fingerprint: u.fingerprint };
}

/** Why the shadow is stopped and what it waits for (decide). */
export interface ShadowStop {
    leg: number;
    /** `finding`: a failing stop (fixed, or main passes or reaches the leg); `cap`: a capTicks leg (main passes it). */
    kind: 'finding' | 'cap';
    /** Main's leg when the shadow stopped. */
    mainAt: number;
    /** The checkout's commit when the shadow stopped: what the fix check (fixLanded) diffs HEAD against. */
    head: string | null;
}

/** A finding the shadow went past (or parked on) and has not seen fixed or passed by main. */
export interface OpenFinding {
    /** The failing leg's index. */
    leg: number;
    /** Main's leg when the shadow found it. */
    mainAt: number;
    /** The checkout's commit then: a code commit after it is a fix to re-verify against (fixLanded). */
    head: string | null;
}

/** Where a leg the shadow starts out of order begins from (the driver resolves it; lib/shadow.ts decide only picks). */
export type StartState =
    /** A `before-<leg>` save (tools/lib/leg-saves.ts): the shadow's own from an earlier pass, or main's. */
    | { kind: 'save'; path: string; source: 'shadow' | 'main' }
    /** The shadow's own current state, when the next leg's requires and needs hold on it (`--check`). */
    | { kind: 'own' };

/** The journal's name of where a run started: `main-sync` (a load of main's save) or a StartState's. */
export const startLabel = (s: StartState | 'main-sync'): string =>
    s === 'main-sync' ? s : s.kind === 'own' ? 'own-state' : `${s.source}-save`;

/** What the driver keeps between boundaries. */
export interface ShadowState {
    /** Loaded from main since it started (or since a run it cannot account for). */
    synced: boolean;
    /** The leg the shadow's next run starts at. */
    next: number;
    /** The shadow ran the route to its end. */
    done: boolean;
    /** Game ticks of the shadow's runs per leg index (its preps included): the lead in ticks counts by them. */
    legTicks: Record<number, number>;
    /** The shadow's boundary fingerprints since its last sync, by leg index. */
    shadowFingerprints: Record<number, Fingerprint>;
    /** Main's, by leg index, as seen in its status file. */
    mainFingerprints: Record<number, Fingerprint>;
    /** Boundaries already compared. */
    compared: number[];
    /** A divergence's reason: re-sync at the next boundary. */
    resyncDue: string | null;
    stopped: ShadowStop | null;
    /**
     * The failing legs the shadow has found since its last sync and not seen fixed, passed by main or passing again:
     * it goes on past each from a state that satisfies the next leg (decide `skip-ahead`), and re-runs it from its own
     * `before-<leg>` save when a fix lands (`reverify`).
     */
    open: OpenFinding[];
    /**
     * The shadow's state is not main's save but a derived one (a `before-<leg>` save or its own state, after a skipped or
     * re-verified leg): its boundaries are not compared with main's, and its runs name their leg (`--from`).
     */
    derived: boolean;
    /** Where the run that ends next started: `main-sync`, `shadow-save`, `main-save` or `own-state` (startLabel). */
    startedFrom: string;
}

export const initialShadowState = (): ShadowState => ({
    synced: false,
    next: 0,
    done: false,
    legTicks: {},
    shadowFingerprints: {},
    mainFingerprints: {},
    compared: [],
    resyncDue: null,
    stopped: null,
    open: [],
    derived: false,
    startedFrom: 'main-sync',
});

export type ShadowAction =
    /** Load main's save onto the shadow (first time), then run. */
    | { kind: 'start'; reason: string }
    /** Load main's save onto the shadow again, then run. */
    | { kind: 'resync'; reason: string }
    /** Run the next leg from the shadow's own state. */
    | { kind: 'continue'; reason: string }
    /** A finding stopped the shadow on leg `leg - 1`: start `leg` from `start` (a state that satisfies it), not parked. */
    | { kind: 'skip-ahead'; leg: number; start: StartState; reason: string }
    /** A fix landed for the open finding on `leg`: re-run it from its own `before-<leg>` save. */
    | { kind: 'reverify'; leg: number; start: StartState; reason: string }
    | { kind: 'wait'; reason: string }
    | { kind: 'stop'; reason: string };

/** Game ticks the shadow is ahead of main: its own ticks for the legs between them, less main's into its leg. */
export function ticksAhead(state: ShadowState, main: MainPosition): number {
    let sum = 0;
    for (let i = main.leg; i < state.next; i++) sum += state.legTicks[i] ?? 0;
    return Math.max(0, sum - main.inLegTicks);
}

/**
 * What the shadow does at a boundary (the driver asks only between its runs, so a load never lands mid-leg). A
 * stopped shadow re-syncs when main passes its leg, or (a finding) when a fix lands (`fixLanded`: fixLanded() on the
 * commits since the stop) or main reaches the leg; one level with or behind main re-syncs (mandatory: main's state is
 * the real one); a divergence re-syncs; otherwise it goes on from its own end state unless it leads by `leadLegs` legs
 * or `leadTicks` game ticks.
 *
 * A finding no longer parks the shadow when a state exists to start the next leg from (`skipStart`, the driver's:
 * a `before-<next>` save, else its own state when the next leg's requires hold): it goes on from there (`skip-ahead`),
 * its lead kept, the finding open. A fix to an open finding (`fixedOpen`, each with the `before-<leg>` save to re-run
 * it from) is `reverify`: the leg runs again from its own start state. With no usable state it parks as before.
 */
export function decide(
    state: ShadowState,
    main: MainPosition | null,
    o: {
        legs: readonly string[];
        fixLanded?: boolean;
        leadLegs?: number;
        leadTicks?: number;
        /** Where the leg after the parked finding's can start from; null/absent: none, so the shadow parks. */
        skipStart?: StartState | null;
        /** Open findings whose fix landed and that have a save to restart from. */
        fixedOpen?: readonly { leg: number; start: StartState }[];
    },
): ShadowAction {
    const name = (i: number) => o.legs[i] ?? `#${i}`;
    if (!main) return { kind: 'wait', reason: 'main has no status for this route' };
    if (main.ended === 'complete') return { kind: 'stop', reason: 'main completed the route' };
    if (!state.synced) return { kind: 'start', reason: `sync from main at leg ${name(main.leg)}` };
    const leadLegs = o.leadLegs ?? SHADOW_DEFAULTS.leadLegs;
    const leadTicks = o.leadTicks ?? SHADOW_DEFAULTS.leadTicks;
    const s = state.stopped;
    if (s) {
        if (main.leg > s.leg) return { kind: 'resync', reason: `main passed leg ${name(s.leg)}` };
        if (s.kind === 'finding') {
            const fixed = o.fixedOpen?.find(f => f.leg === s.leg);
            if (o.fixLanded)
                return fixed
                    ? {
                          kind: 'reverify',
                          leg: s.leg,
                          start: fixed.start,
                          reason: `a code commit landed after the finding on leg ${name(s.leg)}: re-run it from its start state`,
                      }
                    : { kind: 'resync', reason: `a code commit landed after the finding on leg ${name(s.leg)}` };
            if (main.leg === s.leg && s.mainAt < s.leg)
                return { kind: 'resync', reason: `main reached leg ${name(s.leg)}` };
            const after = s.leg + 1;
            if (o.skipStart && after < o.legs.length) {
                if (after - main.leg >= leadLegs)
                    return {
                        kind: 'wait',
                        reason: `lead cap: leg ${name(after)} would be ${after - main.leg} legs ahead of main`,
                    };
                return {
                    kind: 'skip-ahead',
                    leg: after,
                    start: o.skipStart,
                    reason: `finding on leg ${name(s.leg)} recorded: leg ${name(after)} from ${startLabel(o.skipStart)}`,
                };
            }
            return { kind: 'wait', reason: `stopped on leg ${name(s.leg)}: waiting for a fix or for main` };
        }
        return { kind: 'wait', reason: `capped on leg ${name(s.leg)}: waiting for main to pass it` };
    }
    if (state.next <= main.leg)
        return { kind: 'resync', reason: `shadow at leg ${name(state.next)}, main at ${name(main.leg)}` };
    const fixed = o.fixedOpen?.filter(f => f.leg < state.next && f.leg > main.leg).sort((a, b) => a.leg - b.leg)[0];
    if (fixed)
        return {
            kind: 'reverify',
            leg: fixed.leg,
            start: fixed.start,
            reason: `a code commit landed after the finding on leg ${name(fixed.leg)}: re-run it from its start state`,
        };
    if (state.resyncDue) return { kind: 'resync', reason: state.resyncDue };
    if (state.done) return { kind: 'wait', reason: 'shadow ran the route to its end' };
    if (state.next - main.leg >= leadLegs)
        return { kind: 'wait', reason: `lead cap: ${state.next - main.leg} legs ahead of main` };
    const ahead = ticksAhead(state, main);
    if (ahead >= leadTicks) return { kind: 'wait', reason: `lead cap: ${ahead} game ticks ahead of main` };
    return { kind: 'continue', reason: `leg ${name(state.next)} from the shadow's own state` };
}

/** The state once main's save is loaded onto the shadow: its own evidence since the last sync no longer applies. */
export const synced = (state: ShadowState, main: MainPosition): ShadowState => ({
    ...state,
    synced: true,
    next: main.leg,
    done: false,
    shadowFingerprints: {},
    resyncDue: null,
    stopped: null,
    open: [],
    derived: false,
    startedFrom: 'main-sync',
});

/**
 * The state once the driver has put `start` on the shadow for leg `leg` (a `skip-ahead` or `reverify`): the shadow is
 * no longer parked, its next run starts at `leg`, and its evidence from `leg` on no longer applies.
 */
export const startedAt = (state: ShadowState, leg: number, start: StartState): ShadowState => ({
    ...state,
    stopped: null,
    next: leg,
    done: false,
    derived: true,
    resyncDue: null,
    startedFrom: startLabel(start),
    shadowFingerprints: Object.fromEntries(Object.entries(state.shadowFingerprints).filter(([k]) => Number(k) < leg)),
});

/**
 * Drops the open findings main has reached or passed: its own run of the leg is the evidence now. The finding the shadow
 * is parked on is decide's to resolve (main passed it, or reached it: a resync).
 */
export function dropReached(state: ShadowState, main: MainPosition | null): ShadowState {
    if (!main) return state;
    const open = state.open.filter(f => f.leg > main.leg || f.leg === state.stopped?.leg);
    return open.length === state.open.length ? state : { ...state, open };
}

/** Main's boundary fingerprint, when its status file holds one now. */
export function recordMain(state: ShadowState, status: RouteStatusFile | null, legs: readonly string[]): ShadowState {
    const b = boundaryOf(status, legs);
    if (!b || state.mainFingerprints[b.leg]) return state;
    return { ...state, mainFingerprints: { ...state.mainFingerprints, [b.leg]: b.fingerprint } };
}

/**
 * Compares each boundary both sides have a fingerprint of and that is not compared yet (diffFingerprints, main as `a`):
 * a material difference sets `resyncDue`, the shadow re-syncing at its next boundary.
 */
export function compareBoundaries(
    state: ShadowState,
    legs: readonly string[],
): { state: ShadowState; divergences: { leg: number; diffs: string[] }[] } {
    const divergences: { leg: number; diffs: string[] }[] = [];
    // a derived state (a before-<leg> save, the shadow's own after a skipped leg) is not main's: nothing to compare
    if (state.derived) return { state, divergences };
    const compared = [...state.compared];
    for (const [k, fp] of Object.entries(state.mainFingerprints)) {
        const leg = Number(k);
        const mine = state.shadowFingerprints[leg];
        if (!mine || compared.includes(leg)) continue;
        compared.push(leg);
        // the same index naming another leg: the route file changed between the two runs, so the boundary is not the same
        const diffs =
            fp.afterLeg === mine.afterLeg
                ? diffFingerprints(fp, mine)
                : [`boundary after "${fp.afterLeg}" on main is after "${mine.afterLeg}" on the shadow (route changed)`];
        if (diffs.length) divergences.push({ leg, diffs });
    }
    const last = divergences.at(-1);
    return {
        state: {
            ...state,
            compared,
            ...(last && { resyncDue: `diverged from main after leg ${legs[last.leg] ?? `#${last.leg}`}` }),
        },
        divergences,
    };
}

/** What a shadow run ended with, as tools/shadow.ts reads it. */
export interface ShadowRun {
    /** The run's RESULT; null when it printed none (it crashed, was refused before running). */
    result: RouteResult | null;
    /** The shadow's own route status file after the run. */
    status: RouteStatusFile | null;
    /** Why there is no RESULT (the exit code, the output's tail). */
    error?: string;
}

const legIndex = (legs: readonly string[], row: string) => legs.indexOf(row.split('/')[0]!);

/**
 * The state after a shadow run, and whether it ended on a finding (the driver saves and journals it). A run that ran
 * its leg moves `next` on; a capTicks cap or a finding stops the shadow there; a kill leaves its state unknown, so it
 * re-syncs; no RESULT at all is a finding (`infra`) on the leg it was to run.
 */
export function applyRun(
    state: ShadowState,
    run: ShadowRun,
    o: { legs: readonly string[]; mainAt: number; head: string | null },
): { state: ShadowState; finding: boolean } {
    const r = run.result;
    const stop = (leg: number, kind: ShadowStop['kind']): ShadowState => ({
        ...state,
        stopped: { leg, kind, mainAt: o.mainAt, head: o.head },
        // a failing leg stays open until a fix is re-verified or main passes it (a repeat replaces its record)
        ...(kind === 'finding' && {
            open: [...state.open.filter(f => f.leg !== leg), { leg, mainAt: o.mainAt, head: o.head }],
        }),
    });
    if (!r) return { state: stop(state.next, 'finding'), finding: true };
    const legTicks = { ...state.legTicks };
    const ran = new Set<number>();
    for (const row of r.legs) {
        const i = legIndex(o.legs, row.leg);
        if (row.status === 'skipped' || i < 0) continue;
        legTicks[i] = (ran.has(i) ? (legTicks[i] ?? 0) : 0) + row.ticks;
        ran.add(i);
    }
    const b = boundaryOf(run.status, o.legs);
    // a leg that ran to the end of its run passing is no longer a finding (a re-verified fix)
    const passed = new Set(r.legs.filter(row => row.status === 'done').map(row => legIndex(o.legs, row.leg)));
    state = {
        ...state,
        legTicks,
        open: state.open.filter(
            f => !passed.has(f.leg) || (r.stop.leg !== null && legIndex(o.legs, r.stop.leg) === f.leg),
        ),
        ...(b && { shadowFingerprints: { ...state.shadowFingerprints, [b.leg]: b.fingerprint } }),
    };
    const at = r.stop.leg === null ? state.next : legIndex(o.legs, r.stop.leg);
    // a stop on a leg this route does not have (the route file changed under the run): nothing to go on from
    if (at < 0) return { state: stop(state.next, 'finding'), finding: true };
    switch (r.stop.kind) {
        case 'shadow-leg':
            return { state: { ...state, next: at }, finding: false };
        case 'complete':
            return { state: { ...state, next: o.legs.length, done: true }, finding: false };
        case 'shadow-cap':
            return { state: stop(at, 'cap'), finding: false };
        case 'killed':
            return { state: { ...state, synced: false }, finding: false };
        default:
            // every other stop is a failing one: failed, stuck, requires-unmet, leg-incomplete, cap, prep-failed, repeat
            return { state: stop(at, 'finding'), finding: true };
    }
}

/** The last row of a failing run that ran leg `leg` (or one of its preps): the one the finding is about. */
export const findingRow = (run: ShadowRun, leg: string): RouteLegRow | undefined =>
    run.result?.legs.findLast(l => l.status !== 'skipped' && (l.leg === leg || l.leg.startsWith(`${leg}/`)));

/**
 * The `shadow-finding` journal line of a failing stop: leg, plan, stop kind, reason, runId, logFile, the library save
 * (or why it was not taken), the shadow's measured tickMs and whether the evidence is `trusted` (trusted()). A stall
 * (`cap`, `stuck`, `leg-incomplete`) adds its `digest` (lib/stall-digest.ts); a run started from a save or the shadow's
 * own state rather than main's adds `start`.
 */
export function findingLine(
    run: ShadowRun,
    o: {
        objective: string;
        leg: string;
        save: string | null;
        saveError?: string;
        now?: Date;
        /** Where the failing run started from (startLabel); written when it is not a sync from main. */
        startedFrom?: string;
        /** The loot and pickup lines of the leg's logs (lib/stall-digest.ts legLootLines), for a stall's digest. */
        loot?: readonly string[];
    },
): JournalLine {
    const r = run.result;
    const kind = r?.stop.kind ?? 'infra';
    const reason = r?.stop.reason ?? run.error ?? 'no RESULT';
    const row = findingRow(run, o.leg);
    const tickMs = r?.tickMs;
    const line: JournalLine = {
        at: journalStamp(o.now),
        kind: 'shadow-finding',
        objective: o.objective,
        verdict: `${kind}: ${reason}`,
        leg: o.leg,
        stop: kind,
        reason,
        trusted: r ? trusted(row?.stateAgeP95, tickMs, row !== undefined) : false,
    };
    if (r) line.task = r.task;
    if (row?.plan) line.plan = row.plan;
    if (row?.runId) line.runId = row.runId;
    if (row?.logFile) line.logFile = row.logFile;
    if (r?.digest) line.digest = formatDigest(r.digest, o.loot);
    if (o.startedFrom && o.startedFrom !== 'main-sync') line.start = o.startedFrom;
    if (o.save) line.save = o.save;
    if (o.saveError) line.saveError = o.saveError;
    if (tickMs !== undefined) line.tickMs = tickMs;
    if (row?.stateAgeP95 !== undefined) line.stateAgeP95 = row.stateAgeP95;
    return line;
}

/** The `shadow-divergence` journal line of a boundary where the shadow's fingerprint differs from main's. */
export const divergenceLine = (o: { objective: string; leg: string; diffs: string[]; now?: Date }): JournalLine => ({
    at: journalStamp(o.now),
    kind: 'shadow-divergence',
    objective: o.objective,
    verdict: `after leg ${o.leg}: ${o.diffs.join('; ')} (main a, shadow b); the shadow re-syncs at its next boundary`,
    leg: o.leg,
});

/**
 * Whether the commits since a finding can be its fix: one touches conductor/ (tasks, plans, routes, the runner) or
 * .claude/. A knowledge or wiki commit cannot change what the shadow runs, so it is no reason to retry. `changed` is
 * null when the diff could not be taken: no fix is assumed.
 */
export const fixLanded = (changed: readonly string[] | null): boolean =>
    !!changed?.some(f => f.startsWith('conductor/') || f.startsWith('.claude/'));

/**
 * What makes two findings the same: leg, stop kind and reason with digit runs collapsed (failureReason). The driver
 * files a finding (library save and journal line) only when it differs from the previous one, so a retry that fails
 * the same way after an unrelated fix adds nothing.
 */
export function findingKey(run: ShadowRun, leg: string): string {
    const r = run.result;
    return `${leg}|${r?.stop.kind ?? 'infra'}|${failureReason(r?.stop.reason ?? run.error ?? '')}`;
}

/**
 * Main's status as the driver reads it, null when it says nothing current about main:
 * - a leg still in progress (no route end) whose process is gone: main crashed or was killed without its end written;
 * - a `complete` end written before the driver started: a leftover of an earlier run of the route, not this one (the
 *   driver waits for main to run the route again rather than exiting on it). One written since then stops the driver.
 * Any other end stays: main's process has exited by design, and its stop leg is still where main is.
 */
export function currentMain(
    status: RouteStatusFile | null,
    o: { alive(pid: number): boolean; startedAt: number },
): RouteStatusFile | null {
    if (!status) return null;
    if (!('routeEnded' in status)) return o.alive(status.pid) ? status : null;
    if (status.routeEnded === 'complete' && !(Date.parse(status.updatedAt) >= o.startedAt)) return null;
    return status;
}
