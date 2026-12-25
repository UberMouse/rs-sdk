// What a route run has to tell: the rows of its legs, its ticks and warnings, and the RESULT they add up to at any moment.
// What is written down on the way (status, journal, saves) never ends the route: a failed write is a warning in the RESULT.
import type { PlanResult } from './plan';
import type { Leg, RouteDef } from './route';
import type { LegChoice, WaitingLeg } from './route-choice';
import {
    ranRow,
    REPEAT_RESUME,
    RESUME,
    type RouteLegRow,
    type RouteResult,
    type RouteStatus,
    type RouteStatusUpdate,
    type RouteStopKind,
    skippedRow,
} from './route-result';
import type { LegRun, RouteDeps } from './route-run';
import type { RouteWorld } from './route-world';
import { rowName } from './leg-failures';
import { tickRateFields } from './tick-rate';
import { errMessage } from './util';

export class RouteRecord {
    /** The tick the route has got to: its RESULT's `ticks` count up to it. */
    lastTick: number;
    /** Where the run in progress started. */
    runStart: number;
    /** Which leg a `--go-on` route plays next; none without. */
    choice: LegChoice | undefined;
    private readonly rows: RouteLegRow[] = [];
    private readonly watchdog: string[] = [];
    private readonly warnings: string[] = [];
    private idle = 0;
    /** Where the previous run ended; null before the first. */
    private lastEnd: number | null = null;
    /** Whether a status write has failed: the first failure is warned, the rest would only repeat it. */
    private statusFailed = false;
    /** Whether a boundary save has failed: a hung engine would cost its fetch timeout at every boundary, so there are no more. */
    private saveFailed = false;

    constructor(
        private readonly route: RouteDef,
        private readonly deps: RouteDeps,
        private readonly world: RouteWorld,
    ) {
        this.lastTick = world.startTick;
        this.runStart = world.startTick;
        if (deps.bankUnread !== undefined) this.warn(`bank not read before the route: ${deps.bankUnread}`);
    }

    readonly warn = (line: string): void => void this.warnings.push(line);

    /** The route's RESULT as it stands, stopped so. */
    readonly result = (
        kind: RouteStopKind,
        status: RouteStatus,
        leg: string | null,
        reason: string,
        code?: string,
        resume: string = kind === 'repeat-failure' ? REPEAT_RESUME : RESUME,
    ): RouteResult => ({
        task: `route:${this.route.name}`,
        status,
        bot: this.deps.bot,
        ...tickRateFields(this.deps),
        stop: { kind, leg, reason, ...(code !== undefined && { code }), resume },
        legs: [...this.rows],
        ticks: this.lastTick - this.world.startTick,
        idleTicksBetweenLegs: this.idle,
        watchdog: [...this.watchdog],
        ...this.heldUp(),
        ...(this.warnings.length > 0 && { warnings: [...this.warnings] }),
    });

    private heldUp(): Pick<RouteResult, 'putOff' | 'waiting'> {
        const { choice } = this;
        const putOff = choice?.putOffs().map(p => p.said) ?? [];
        if (!choice || !putOff.length) return {};
        let waiting: WaitingLeg[] = [];
        try {
            waiting = choice.waiting();
        } catch {
            // the state cannot be read: a RESULT without who waits beats none
        }
        return { putOff, ...(waiting.length > 0 && { waiting }) };
    }

    /** The route so far as a kill leaves it, the run it cut short counted as its last row (RouteDeps.onKillable). */
    killed(reason: string, current?: { run: LegRun; result: PlanResult }): RouteResult {
        const r = this.result(
            'killed',
            'stopped',
            current ? (current.run.prepFor ?? current.run.leg.name) : null,
            reason,
        );
        if (current) {
            // the signal path must print a RESULT whatever the client's state: fall back on the last tick read
            let now = this.world.lastSeen;
            try {
                now = Math.max(now, this.deps.readState().tick);
            } catch {
                // keep the last tick read
            }
            const { run, result } = current;
            r.legs.push(ranRow(rowName(run), run.leg, result, Math.max(0, now - this.runStart)));
            r.ticks = Math.max(r.ticks, now - this.world.startTick);
        }
        return r;
    }

    skip(leg: Leg, why: string): void {
        this.rows.push(skippedRow(leg, why));
    }

    /** A run starts at `tick`: what lies between it and the last one is idle. */
    runStarts(tick: number): void {
        this.runStart = tick;
        if (this.lastEnd !== null) this.idle += Math.max(0, tick - this.lastEnd);
    }

    runEnds(tick: number): void {
        this.lastEnd = tick;
        this.lastTick = tick;
    }

    /** The row of a run, with what its watchdog found. Before anything is awaited: a kill from then on still tells of it. */
    add(row: RouteLegRow, findings: readonly string[] = []): void {
        this.rows.push(row);
        for (const w of findings) this.watchdog.push(`${row.leg}: ${w}`);
    }

    /** The journal line of a row; whether it was written. */
    journal(row: RouteLegRow, r: PlanResult): Promise<boolean> {
        return this.attempt(`${row.leg}: journal line not written`, () => this.deps.appendJournal(row, r));
    }

    /** Runs a write, whose failure becomes the warning `what`; whether it went well. */
    async attempt(what: string, write: () => void | Promise<void>): Promise<boolean> {
        try {
            await write();
            return true;
        } catch (e) {
            this.warn(`${what}: ${errMessage(e)}`);
            return false;
        }
    }

    async status(update: RouteStatusUpdate): Promise<void> {
        if (!this.deps.writeStatus) return;
        try {
            await this.deps.writeStatus(update);
        } catch (e) {
            if (!this.statusFailed) this.warn(`${update.legName}: route status not written: ${errMessage(e)}`);
            this.statusFailed = true;
        }
    }

    async saveBefore(leg: string, index: number): Promise<void> {
        const { deps } = this;
        if (!deps.saveBefore || this.saveFailed) return;
        this.saveFailed = !(await this.attempt(`${leg}: before-leg save not taken`, () =>
            deps.saveBefore?.(leg, index),
        ));
    }
}
