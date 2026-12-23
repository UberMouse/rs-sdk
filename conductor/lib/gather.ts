// What every task that works the nearest tree, rock or plant shares: which one to take, the walk back to the area, the
// wait for a respawn, and the watchdog and fail rules around them. The task says what a target is and how to take one.
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import type { BeatMemory } from '../actions/tick3';
import { log, type Op } from '../core/op';
import { type Area, inArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS } from './area';
import { type AreaWatch, areaWatchReport, newAreaWatch, outsideSighting } from './area-watch';
import { underAttackGuard } from './interrupts';
import { waitForRespawn } from './respawn';
import type { FailStreak, PhraseStreak } from './streak';
import type { Outcome, Step, TaskContext } from './task';

export interface GatherMemory extends BeatMemory {
    /** The tick the bot first found nothing to work, until it finds something again. */
    noneSinceTick: number | null;
    /** Idle ticks and the ones with a target in view outside the area (diagnostic, lib/area-watch.ts). */
    areaWatch: AreaWatch;
    /** Items taken this run, for a task that counts them. */
    taken: number;
}

type Params = { area?: Area | undefined };
type Ctx<P> = TaskContext<P, GatherMemory>;

export interface GatherSpec<P extends Params> {
    /** The name of the step that takes a target. */
    step: string;
    /** A loc the bot could take now, wherever it stands (a stump or a mined-out rock is not one). */
    isTarget(params: P): (loc: NearbyLoc) => boolean;
    /** What the log and the failure call it, and how long with none before the run fails. */
    target(params: P): string;
    giveUpTicks(params: P): number;
    /** The respawn wait's name in the log. */
    waitLabel: string;
    /** The longest `giveUpTicks` can be, for the watchdog. */
    maxGiveUpTicks: number;
    /** Waits for a respawn in steps of this many ticks: for a give-up longer than a step's budget. */
    chunkTicks?: number;
    streaks: FailStreak[];
    /** Takes `loc`; the outcome of the step. */
    take(ctx: Ctx<P>, loc: NearbyLoc): Op<Outcome>;
    /** Runs before each take (of `target`) or wait (none in reach). */
    before?(ctx: Ctx<P>, target: NearbyLoc | undefined): Op<unknown>;
    /** With no target in reach: somewhere to look first, or null to wait here. */
    seek?(ctx: Ctx<P>): Op<Outcome> | null;
}

/** The longest legitimate step is a walk back to a far area; the engine default (120s) can be shorter. */
const STEP_TIMEOUT_MS = 300_000;

/** Ends an attempt: a success clears the streak, a failure is logged and counted. */
export function* counted(
    ctx: Parameters<PhraseStreak['miss']>[0],
    streak: PhraseStreak,
    verb: string,
    r: { ok: true } | { ok: false; message: string },
): Op<Outcome> {
    if (r.ok) return streak.clear(ctx);
    yield* log(`${verb} failed: ${r.message}`);
    return streak.miss(ctx, r.message);
}

const targetsIn = (locs: readonly NearbyLoc[], isTarget: (loc: NearbyLoc) => boolean, area: Area | undefined) =>
    locs.filter(l => isTarget(l) && inArea(area, l));

/** The nearest of `locs` that is a target inside the area: the one a gathering task takes. */
export const nearestTarget = (
    locs: readonly NearbyLoc[],
    isTarget: (loc: NearbyLoc) => boolean,
    area: Area | undefined,
): NearbyLoc | undefined => targetsIn(locs, isTarget, area).sort((a, b) => a.distance - b.distance)[0];

/** The fields of a gathering task's `defineTask`, and its steps after the ones that handle a full inventory. */
export function gathering<P extends Params>(spec: GatherSpec<P>) {
    // Only targets inside the area, or return-to-area and the take would trade the bot back and forth.
    const inReach = (params: P, locs: readonly NearbyLoc[]) => targetsIn(locs, spec.isTarget(params), params.area);
    const waitForOne = (ctx: Ctx<P>): Op<Outcome> => {
        const { params, memory } = ctx;
        const target = spec.target(params);
        return waitForRespawn(ctx, {
            since: { get: () => memory.noneSinceTick, set: t => (memory.noneSinceTick = t) },
            giveUpTicks: spec.giveUpTicks(params),
            label: spec.waitLabel,
            until: (s: BotWorldState) => inReach(params, s.nearbyLocs).length > 0,
            log: `no ${target} available, waiting for a respawn`,
            watch: memory.areaWatch,
            seen: s => outsideSighting(s, params.area, s.nearbyLocs, spec.isTarget(params)),
            ...(spec.chunkTicks && { chunkTicks: spec.chunkTicks }),
            target,
            area: params.area,
        });
    };
    const take: Step<P, GatherMemory> = {
        name: spec.step,
        when: () => true,
        *run(ctx) {
            const nearest = nearestTarget(ctx.state().nearbyLocs, spec.isTarget(ctx.params), ctx.params.area);
            if (spec.before) yield* spec.before(ctx, nearest);
            if (!nearest) return yield* spec.seek?.(ctx) ?? waitForOne(ctx);
            ctx.memory.noneSinceTick = null;
            return yield* spec.take(ctx, nearest);
        },
    };
    return {
        task: {
            memory: (): GatherMemory => ({
                noneSinceTick: null,
                areaWatch: newAreaWatch(),
                taken: 0,
                beats: null,
                beatsOver: false,
            }),
            diagnostics: (ctx: Ctx<P>) => areaWatchReport(ctx.memory.areaWatch, ctx.params.area),
            // Working a loc cancels auto-retaliate, so a bot under attack must not touch one.
            guards: [underAttackGuard],
            stepTimeoutMs: STEP_TIMEOUT_MS,
            // The watchdog outlasts the fail streaks, the wait for a respawn and the walk back to the area. The
            // give-up is in ticks and the window wall-clock: ticks slow enough to use up STUCK_MARGIN_MS would fire it first.
            silent: [...spec.streaks, WALK_TO_AREA_SILENT_TICKS, spec.maxGiveUpTicks],
        },
        steps: [returnToAreaStep<P>(params => params.area), take] as [Step<P, object>, Step<P, GatherMemory>],
    };
}
