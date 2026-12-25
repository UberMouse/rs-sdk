// What is asked of a run at every check, between steps and at every tick of their waits: does the client still tick, does
// the bot still change something, has a stop been reached. It also prints the progress lines.
import type { BotWorldState } from '../../../sdk/types';
import { refusedRail } from '../refused';
import { inventoryCounts } from '../run-ledger';
import { playersNear } from '../run-rate';
import { checkStops } from '../stop';
import { totalXp, xpGainedSince } from '../util';
import { type End, engineEnd } from './end';
import type { TaskRun } from './run';

/** The client must publish a new tick within this long, else the run is `stuck`. */
export const TICK_STALL_MS = 30_000;
const DEFAULT_PROGRESS_EVERY_MS = 30_000;

/**
 * What the watchdog compares: any change in XP, position, inventory counts or HP (regeneration) counts as
 * progress. `hp: false` leaves HP out, for comparisons where regeneration is not progress (a plan's idle rail);
 * `skipItems` leaves those item ids out of the inventory; `quests: true` adds the quest tab (name and colour).
 */
export function progressSignature(
    s: BotWorldState,
    {
        hp = true,
        pos = true,
        skipItems = [],
        quests = false,
    }: { hp?: boolean; pos?: boolean; skipItems?: number[]; quests?: boolean } = {},
): string {
    const xp = totalXp(s);
    const p = s.player;
    const inv = s.inventory
        .filter(i => !skipItems.includes(i.id))
        .map(i => `${i.id}x${i.count}`)
        .join(',');
    let base = `${xp}|${pos ? `${p?.worldX},${p?.worldZ},${p?.level}` : ''}|${inv}`;
    if (quests) base += `|${(s.questTab ?? []).map(q => `${q.name}:${q.colour}`).join(',')}`;
    return hp ? `${base}|${p?.hp}` : base;
}

export class RunWatch {
    private signature: string;
    private lastTick: number;
    /** Game ticks since the run started (a `ticks:` stop). */
    private elapsedTicks = 0;
    // One read of the clock each: a recording holds every read, and a replay with fewer falls out of step with it.
    private lastProgressAt: number;
    private lastTickAt: number;
    private lastReportAt: number;
    private readonly refusals: ReturnType<typeof refusedRail>;
    /** Calls of `opts.externalStop` so far: the one that fires is recorded, for the replay to fire on. */
    private externalChecks = 0;

    constructor(private readonly run: TaskRun) {
        this.signature = progressSignature(run.initial);
        this.lastTick = run.initial.tick;
        this.lastProgressAt = run.now();
        this.lastTickAt = run.now();
        this.lastReportAt = run.now();
        this.refusals = refusedRail(run.initial);
    }

    /**
     * The first of them to end the run on `s`: the watchdog, the run's own stops, refusals in a row, the external stop.
     * Often called several times a tick: everything here compares against the last change, so a repeat call on the same
     * state changes nothing. A stop ends the run, so the external one fires (and is emitted) at most once.
     */
    check(s: BotWorldState): End | null {
        const { run } = this;
        const t = run.now();
        const stalled = this.stalled(s, t);
        if (stalled) return stalled;
        const stop = checkStops(run.opts.stops, s, run.ledger.xpBefore, t - run.startedAt, this.elapsedTicks);
        const end = (stop ? { status: 'done' as const, reason: stop } : this.refused(s)) ?? this.external(s);
        if (end) return end;
        this.report(s, t);
        return null;
    }

    /** The client must keep ticking, and the bot must keep changing something. */
    private stalled(s: BotWorldState, t: number): End | null {
        const { run } = this;
        if (s.tick !== this.lastTick) {
            // The client's counter restarts with the client: a drop rebases instead of rewinding the run.
            this.elapsedTicks += Math.max(0, s.tick - this.lastTick);
            this.lastTick = s.tick;
            this.lastTickAt = t;
        } else if (t - this.lastTickAt > TICK_STALL_MS) {
            return engineEnd('stuck', 'tick-stall', `client stopped publishing ticks for ${TICK_STALL_MS / 1000}s`);
        }
        run.rateLog.note();
        const signature = progressSignature(s);
        if (signature !== this.signature) {
            this.signature = signature;
            this.lastProgressAt = t;
        } else if (t - this.lastProgressAt > run.stuckAfterMs) {
            return engineEnd(
                'stuck',
                'no-change',
                `no XP, position, HP or inventory change for ${Math.round(run.stuckAfterMs / 1000)}s (last step: ${run.lastStep})`,
            );
        }
        return null;
    }

    private refused(s: BotWorldState): End | null {
        const refused = this.refusals(s);
        if (!refused) return null;
        const { lastTarget } = this.run;
        const after = lastTarget ? ` (last target: ${lastTarget})` : '';
        return engineEnd(
            'failed',
            'refused',
            `refused ${refused.times} times with no XP or inventory change: "${refused.message}"${after}`,
        );
    }

    private external(s: BotWorldState): End | null {
        const { opts, emit } = this.run;
        if (!opts.externalStop) return null;
        const check = ++this.externalChecks;
        const stop = opts.externalStop(s);
        if (stop === null) return null;
        const end: End = typeof stop === 'string' ? { status: 'done', reason: stop } : { status: 'stuck', ...stop };
        const { reason, code } = end;
        // The recorder writes this as the record a replay stops at (core/drivers/recording.ts).
        emit({ type: 'external-stop', reason, ...(code !== undefined && { code }), tick: s.tick, check });
        return end;
    }

    private report(s: BotWorldState, t: number): void {
        const { run } = this;
        if (t - this.lastReportAt < (run.opts.progressEveryMs ?? DEFAULT_PROGRESS_EVERY_MS)) return;
        this.lastReportAt = t;
        const { stepRuns } = run;
        const gained = Object.entries(xpGainedSince(s, run.ledger.xpBefore))
            .map(([n, d]) => `${n} +${d}`)
            .join(', ');
        const seconds = Math.round((t - run.startedAt) / 1000);
        run.say(`progress ${seconds}s: ${gained || 'no xp yet'}; steps ${JSON.stringify(stepRuns)}`);
        // `players`: others near the bot, for the watchdog's `crowded` signal (lib/run-rate.ts)
        const others = playersNear(s.nearbyPlayers);
        // `tick` and `pos` are what the run watchdog's detour signal measures a leg by (lib/detour.ts): game ticks, not wall time.
        run.emit({
            type: 'progress',
            stepRuns,
            gained,
            inventory: inventoryCounts(s),
            tick: s.tick,
            ...(others.length > 0 && { players: others }),
            ...(s.player && { pos: { x: s.player.worldX, z: s.player.worldZ, level: s.player.level } }),
        });
    }
}
