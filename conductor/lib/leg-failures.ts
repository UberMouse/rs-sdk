// How the legs of a route failed, and which of them are refused for it: a leg that has failed the same way often enough is not
// played again till what it runs has changed. The records outlive the process (route-failures.ts keeps the file).
import { NO_GAIN_CODE } from './gain-watch';
import { type PlanResult, type PlanView, type Predicate, PREP_END_CODES } from './plan';
import { type Reads, recordReads } from './plan/view';
import { WAY_OUT_PREP_NAME } from './purse';
import { LEFT_MS } from './restock';
import type { Leg, LegSpec, RouteDef } from './route';
import { untilOf } from './route-coins';
import { nextLeg } from './route-start';
import { known } from './route-view';
import { errMessage, findSkill } from './util';

/** A leg or prep that is run; `prepFor`: the leg a prep runs for. */
export interface RunOf {
    leg: LegSpec;
    prepFor?: string;
}
/** The plan ended for want of what one of the leg's preps brings (PrepLeg.brings). */
export const isShortEnd = (leg: Leg | LegSpec, r: PlanResult): boolean =>
    r.deadEnd !== undefined && 'prep' in leg && !!leg.prep?.some(p => p.brings === r.deadEnd);
/** A run's row name: the leg's, `<leg>/<prep>` for a prep. */
export const rowName = (run: RunOf) => (run.prepFor ? `${run.prepFor}/${run.leg.name}` : run.leg.name);

/**
 * How a leg or prep last failed, kept across processes (lib/route-failures.ts) so a rerun of the identical command does
 * not repeat an identical failure: the task-runner reruns a failed route as it is, and resume is idempotent.
 */
export interface LegFailure {
    /** The run's row name: the leg's, `<leg>/<prep>` for a prep. */
    leg: string;
    /** The plan end code (a prep gap), else the phase of the plan's last phase run, else `plan`. */
    phase: string;
    /** The plan's reason, digit runs collapsed (failureReason). */
    reason: string;
    /** Identical failures in a row with no XP gained; a run that gained XP sets it to 1. 0 once `--retry` reset it. */
    count: number;
    /**
     * The identical failures in a row that gained XP: unlike `count`, progress does not reset it (only a `done` run,
     * another signature or plan, or `--retry` does), so a leg that gains a little XP each time still stops at
     * PROGRESS_CEILING. Absent in a record written before it existed: 0.
     */
    progressedRuns?: number;
    /**
     * Of a prep that ended `done` or out of work with its `until` unmet: what the pack held and the `until` read (`state`, a change
     * in which between two tries is progress), and the two as a RESULT reason says them (`detail`).
     */
    unmet?: { state: string; detail: string };
    /**
     * The leg or a prep of it has ended for want of a gain and had its new login for it: the next such end puts it off. Till the
     * leg is done or its plan changed. On the leg's own row, whatever ended.
     */
    relogged?: true;
    /** It ended short of what a prep of the leg brings (PrepLeg.brings), with no XP: a later run that makes some clears it (madeWay). */
    short?: true;
    /** It failed at a counter for what is sold out there, its waits logged out used up: this once is enough to refuse it. */
    waitsUsed?: true;
    /**
     * Of a `--go-on` route's run that ended for want of what a shelf was out of in it, or of any gain (NO_GAIN_CODE): it is
     * refused till this time (wall clock, ms), LEFT_MS after it. The shelf may be full or the crowd gone by then, and nobody be there to change the plan. Longer than the pauses
     * between a supervisor's starts, or every other start would walk to the empty shelf again.
     */
    refusedTill?: number;
    /**
     * Of a run refused where the bot stood (a dead end its plan's `requires` name, or any of the way out's): the Hitpoints,
     * prayer points and pack it had (refusalState). In another state it is played again.
     */
    refusedOn?: string;
    /** RouteDeps.fingerprintOf of what the run ran: a fix to it is a fresh signature. */
    planFingerprint: string;
    lastRunId: string | null;
    /** Wall-clock ISO time of the last write, bookkeeping only: the file adds it, the route never reads it. */
    lastAt?: string;
}

/** The repeat-failure ledger of one route (lib/route-failures.ts writes it to conductor/runs/<bot>/route-failures.json). */
export interface FailureLedger {
    /** The route's records as read at the start, by row name. */
    records: Readonly<Record<string, LegFailure>>;
    /** Why the file could not be read (it is then taken as empty): a RESULT warning. */
    readWarning?: string;
    /** Stores one row's record, or clears it (null). A throw is kept as a RESULT warning, not raised. */
    set(row: string, record: LegFailure | null): void | Promise<void>;
}

/** The identical failures in a row that stop a route (`repeat-failure`), and refuse its rerun until fixed or `--retry`. */
export const REPEAT_FAILURES = 2;

/**
 * The identical failures in a row that gained XP that stop a route all the same: progress resets `count`, so without
 * this a leg that gains a point of XP and then fails the same way would be rerun forever. High enough that a leg making
 * real headway between failures (a death mid-grind) is rerun a few times.
 */
export const PROGRESS_CEILING = 5;

/** A failure's reason as a signature compares it: digit runs collapsed, so tick counts and amounts do not tell apart. */
export const failureReason = (reason: string): string => reason.replace(/\d+/g, '#');

/** What a refusal hangs on and the bot, or time, changes (LegFailure.refusedOn). */
const refusalState = (v: PlanView): string => {
    const pack = new Map<string, number>();
    for (const i of v.state.inventory) pack.set(i.name, (pack.get(i.name) ?? 0) + i.count);
    return JSON.stringify([v.hp.current, v.state.prayers?.prayerPoints ?? 0, [...pack].sort()]);
};

/** Whether a record has reached a stop: REPEAT_FAILURES with no progress, PROGRESS_CEILING with progress, or `waitsUsed`. */
export const repeatsOut = (rec: LegFailure): boolean =>
    rec.count >= REPEAT_FAILURES || (rec.progressedRuns ?? 0) >= PROGRESS_CEILING || !!rec.waitsUsed;

/** A failure record that refuses its leg's run: repeated out (repeatsOut) on what is still the same plan, and not lapsed. */
export const blocks = (rec: LegFailure | undefined, fp: string, now: number, v: PlanView): rec is LegFailure =>
    rec !== undefined &&
    repeatsOut(rec) &&
    rec.planFingerprint === fp &&
    (rec.refusedOn === undefined || rec.refusedOn === refusalState(v)) &&
    (rec.refusedTill === undefined || now < rec.refusedTill);

/** A record's signature as a RESULT reason says it. */
const signature = (rec: Pick<LegFailure, 'phase' | 'reason' | 'unmet'>) =>
    `${rec.phase}: ${rec.reason}${rec.unmet ? `; ${rec.unmet.detail}` : ''}`;

/** The `phase` of a prep's record when it ended, `done` or out of work, with its `until` unmet. */
export const UNTIL_UNMET = 'until-unmet';
/** Reads that move without the prep having got anywhere. */
const DRIFTING_READS = /^(x|z|hp|state\.)/;

/** A prep's unmet `until` against `v`: the pack's contents and what the predicate read, for LegFailure.unmet. */
function unmetUntil(until: Predicate, v: PlanView): { state: string; detail: string } {
    const reads: Reads = {};
    // not `known`: its probing of the view would be noted as reads
    until(recordReads(v, reads));
    const counts = new Map<string, number>();
    for (const i of v.state.inventory) counts.set(i.name, (counts.get(i.name) ?? 0) + i.count);
    const holds =
        [...counts]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, n]) => `${n} ${name}`)
            .join(', ') || 'nothing';
    const read = Object.entries(reads).filter(([k]) => !DRIFTING_READS.test(k));
    // a level read moves only on a level-up: its skill's XP is progress towards it
    const xp = read.flatMap(([k]) => {
        const skill = /^level\('(.+)'\)$/.exec(k)?.[1];
        return skill === undefined ? [] : [findSkill(v.state, skill)?.experience ?? 0];
    });
    const said = read.map(([k, value]) => `${k} = ${JSON.stringify(value)}`).join(', ');
    const source = until.toString().replace(/\s+/g, ' ');
    return {
        state: JSON.stringify([holds, read, xp]),
        detail: `unmet: ${source}${said ? ` (${said})` : ''}; holds ${holds}`,
    };
}

/** A repeated-out record's RESULT reason, `sig` the failure as said. */
export const repeatReason = (rec: LegFailure, sig: string) =>
    `leg ${rec.leg} failed ${
        rec.waitsUsed
            ? 'for a shelf that stayed sold out, its waits used up'
            : rec.count >= REPEAT_FAILURES
              ? `the same way ${rec.count} times in a row`
              : rec.phase === UNTIL_UNMET
                ? `the same way ${rec.progressedRuns} times in a row, the pack or what its until reads changing each time`
                : `the same way ${rec.progressedRuns} times in a row, gaining XP each time`
    } (${sig}); ${rec.refusedTill === undefined ? '' : `played again after ${new Date(rec.refusedTill).toISOString()}, or `}fix the plan or task and rerun, or pass --retry`;

const prepGap = (code: PlanResult['code']) => PREP_END_CODES.find(c => c === code);
/** Where a failed plan failed, for its LegFailure: its prep gap's code, the phase it names, else its last phase run's. */
export const failedPhase = (r: PlanResult) => prepGap(r.code) ?? r.failedPhase ?? r.recent.at(-1)?.phase ?? 'plan';

/** The leg a rerun is refused at, and the records (its own, its preps') that block it. */
export interface RepeatBlock {
    leg: string;
    rows: { row: string; rec: LegFailure }[];
}

/**
 * Whether a run starting now would be refused `repeat-failure`: the leg that would run, or a prep of it that would,
 * repeated out (REPEAT_FAILURES, or PROGRESS_CEILING with XP gained) and `fingerprintOf` still matches its record. Pure, so the CLI
 * calls it before the route's first bank open as well as runRoute after. With the view's bank unread an `until` that
 * hangs on it is unknown: a blocked leg's is taken as unmet (it was unmet at its last failures), an unblocked one's
 * ends the search (runRoute decides once the bank is read). A leg whose `requires` are unmet is not refused here: its
 * `requires-unmet` says more.
 */
export function repeatFailureBlock(
    route: RouteDef,
    view: PlanView,
    o: {
        from?: string;
        records: Readonly<Record<string, LegFailure>>;
        fingerprintOf(spec: LegSpec, row: string): string;
        /** The wall clock (default: now). */
        now?: number;
    },
): RepeatBlock | null {
    const now = o.now ?? Date.now();
    // an unknown --from is nextLeg's error to report
    if (o.from !== undefined && !route.legs.some(l => l.name === o.from)) return null;
    // from where the run would start: a leg passed over mid-way is neither run nor judged
    for (const leg of nextLeg(route.legs, view, o.from).pending) {
        if (leg.skip !== undefined) continue;
        const met = known(untilOf(route.legs, leg), view);
        if (met) continue;
        const rows = [
            ...(leg.prep ?? [])
                .filter(p => known(p.until, view) !== true)
                .map(p => ({ spec: p as LegSpec, row: `${leg.name}/${p.name}` })),
            { spec: leg as LegSpec, row: leg.name },
        ].flatMap(({ spec, row }) => {
            const rec = o.records[row];
            return blocks(rec, o.fingerprintOf(spec, row), now, view) ? [{ row, rec }] : [];
        });
        if (!rows.length) return null;
        if (Object.values(leg.requires ?? {}).some(p => known(p, view) === false)) return null;
        return { leg: leg.name, rows };
    }
    return null;
}

/** A `repeat-failure` refusal's reason: the first blocking record. */
export const repeatBlockReason = (b: RepeatBlock): string => repeatReason(b.rows[0]!.rec, signature(b.rows[0]!.rec));

/** The failure records of a route under way: as read at its start, then as its runs left them. */
export interface FailureBook {
    get(row: string): LegFailure | undefined;
    set(row: string, record: LegFailure | null): Promise<void>;
    /** What `spec`, of row `row`, runs, as one hash; '' where it could not be taken. */
    fingerprintOf(spec: LegSpec, row: string): string;
    /** Whether what is noted outlives the process. */
    isKept(): boolean;
    /** The refusal of `route` as it stands on `view` (repeatFailureBlock). */
    block(route: RouteDef, view: PlanView, from?: string): RepeatBlock | null;
    /**
     * Notes a run's end; null for a `done` one, which clears its row. A failed, stuck or error run of the same signature and plan
     * as the record adds 1 to `count`, or when it gained XP sets `count` to 1 and adds 1 to `progressedRuns`; any other
     * failure starts a record. One without a gain for too long, after its new login, has repeated out at once.
     * `relogs`: it ended so and has had no new login for it (LegFailure.relogged). Not for a kill or a cap, which are no failures.
     */
    noteEnd(run: RunOf, r: PlanResult, waitsUsed: boolean): Promise<{ record: LegFailure; relogs: boolean } | null>;
    /** The leg ended short again but has made XP: a short end on its record is no longer one of a row. Another failure stays. */
    madeWay(run: RunOf): Promise<void>;
    /**
     * Notes a prep that ended `done` with its `until` unmet (noteEnd cleared its row as done: `prev` is the record from
     * before the run). The same end with the pack and the `until`'s reads as they were counts as noteEnd's repeat; a
     * change in them is progress. `excused`: the server's silence did it, so it is told and not kept.
     */
    noteUnmet(
        run: RunOf,
        r: PlanResult,
        prev: LegFailure | undefined,
        view: PlanView,
        excused: boolean,
    ): Promise<LegFailure>;
}

export function failureBook(o: {
    route: RouteDef;
    ledger?: FailureLedger | undefined;
    fingerprintOf?: ((spec: LegSpec) => string) | undefined;
    /** `--go-on`: a failure somebody else caused lapses (LegFailure.refusedTill). */
    goOn: boolean;
    now(): number;
    view(): PlanView;
    warn(line: string): void;
}): FailureBook {
    const { ledger, warn } = o;
    const records = new Map(Object.entries(ledger?.records ?? {}));
    if (ledger?.readWarning) warn(`route failures not read: ${ledger.readWarning}`);
    /** Whether a write has failed: the first failure is warned, the rest would only repeat it. */
    let failed = false;
    const fingerprintOf = (spec: LegSpec, row: string): string => {
        try {
            return o.fingerprintOf?.(spec) ?? '';
        } catch (e) {
            warn(`${row}: plan fingerprint not taken: ${errMessage(e)}`);
            return '';
        }
    };
    const set = async (row: string, record: LegFailure | null) => {
        if (record) records.set(row, record);
        else records.delete(row);
        if (!ledger) return;
        try {
            await ledger.set(row, record);
        } catch (e) {
            if (!failed) warn(`${row}: route failures not written: ${errMessage(e)}`);
            failed = true;
        }
    };
    /** LegFailure.refusedTill of a failure of `r`. */
    const lapseOf = (r: PlanResult): number | undefined =>
        o.goOn && r.soldOut?.length ? o.now() + LEFT_MS : undefined;
    const legNamed = (name: string) => o.route.legs.find(l => l.name === name)!;
    /** Whether the leg `run` is or prepares has had its one new login (LegFailure.relogged), with its plan as it is now. */
    const loginSpent = (run: RunOf): boolean => {
        const leg = run.prepFor === undefined ? run.leg : legNamed(run.prepFor);
        const rec = records.get(leg.name);
        return rec?.relogged === true && rec.planFingerprint === fingerprintOf(leg, leg.name);
    };
    /** Notes on the leg's own row the login that its prep asked for: the prep's row goes when it is done. */
    const spendLogin = async (leg: string, lastRunId: string) => {
        const none = { leg, phase: 'plan', reason: 'none yet', count: 0, lastRunId };
        const planFingerprint = fingerprintOf(legNamed(leg), leg);
        await set(leg, { ...none, ...records.get(leg), planFingerprint, relogged: true });
    };
    return {
        get: row => records.get(row),
        set,
        fingerprintOf,
        isKept: () => ledger !== undefined && !failed,
        block: (route, view, from) =>
            repeatFailureBlock(route, view, {
                ...(from !== undefined && { from }),
                records: Object.fromEntries(records),
                fingerprintOf,
                now: o.now(),
            }),
        async noteEnd(run, r, waitsUsed) {
            const row = rowName(run);
            if (r.status === 'done') {
                if (records.has(row)) await set(row, null);
                return null;
            }
            const phase = failedPhase(r);
            const reason = failureReason(r.reason);
            const planFingerprint = fingerprintOf(run.leg, row);
            const refusedOn =
                r.deadEnd !== undefined && (r.code === 'plan-requires' || run.leg.name === WAY_OUT_PREP_NAME)
                    ? refusalState(o.view())
                    : undefined;
            const prev = records.get(row);
            const spent = loginSpent(run);
            // what held it up (a crowd, a trap) may be gone by then, and nobody be there to look
            const refusedTill = lapseOf(r) ?? (o.goOn && r.code === NO_GAIN_CODE ? o.now() + LEFT_MS : undefined);
            const same =
                prev !== undefined &&
                prev.refusedOn === refusedOn &&
                prev.phase === phase &&
                prev.reason === reason &&
                // once over a shelf and once not are two failures, and only the first kind lapses
                (prev.refusedTill === undefined) === (refusedTill === undefined) &&
                prev.planFingerprint === planFingerprint;
            // a run that gained XP made progress: not the unproductive loop the cap is for
            const progressed = Object.values(r.xpGained).some(xp => xp > 0);
            // after its new login it is put off, whatever it gained: here, as a run that logged the bot out never reaches the put-off
            const again = same && !progressed ? prev.count + 1 : 1;
            const count = r.code !== NO_GAIN_CODE ? again : spent ? REPEAT_FAILURES : 1;
            const relogs = r.code === NO_GAIN_CODE && !spent;
            const record: LegFailure = {
                leg: row,
                phase,
                reason,
                count,
                progressedRuns: (same ? (prev.progressedRuns ?? 0) : 0) + (progressed ? 1 : 0),
                ...(isShortEnd(run.leg, r) && { short: true as const }),
                ...(waitsUsed && { waitsUsed }),
                ...((relogs || spent) && !run.prepFor && { relogged: true as const }),
                ...(refusedTill !== undefined && { refusedTill }),
                ...(refusedOn !== undefined && { refusedOn }),
                planFingerprint,
                lastRunId: r.runId,
            };
            await set(row, record);
            if (relogs && run.prepFor) await spendLogin(run.prepFor, r.runId);
            return { record, relogs };
        },
        async madeWay(run) {
            const row = rowName(run);
            const rec = records.get(row);
            // the new login stays spent till the leg is done
            if (rec?.short) await set(row, rec.relogged ? { ...rec, count: 0, progressedRuns: 0 } : null);
        },
        async noteUnmet(run, r, prev, view, excused) {
            const row = rowName(run);
            const planFingerprint = fingerprintOf(run.leg, row);
            const refusedTill = lapseOf(r);
            const unmet = unmetUntil(run.leg.until, view);
            const same =
                prev?.phase === UNTIL_UNMET &&
                prev.planFingerprint === planFingerprint &&
                (prev.refusedTill === undefined) === (refusedTill === undefined)
                    ? prev
                    : undefined;
            const progressed = same !== undefined && same.unmet?.state !== unmet.state;
            const record: LegFailure = {
                leg: row,
                phase: UNTIL_UNMET,
                reason: 'ended with its until unmet',
                unmet,
                count: same && !progressed ? same.count + 1 : 1,
                progressedRuns: (same?.progressedRuns ?? 0) + (progressed ? 1 : 0),
                ...(refusedTill !== undefined && { refusedTill }),
                planFingerprint,
                lastRunId: r.runId,
            };
            if (excused) return { ...record, count: 1, progressedRuns: 0 };
            await set(row, record);
            return record;
        },
    };
}
