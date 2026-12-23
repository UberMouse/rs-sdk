// What every task that works the nearest tree, rock or plant shares: which one to take, the walk back to the area, the
// wait for a respawn, and the watchdog and fail rules around them. The task says what a target is and how to take one.
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import type { BeatMemory } from '../actions/tick3';
import { log, type Op } from '../core/op';
import { type Area, inArea, returnToAreaStep, WALK_TO_AREA_SILENT_TICKS } from './area';
import { type AreaWatch, areaWatchReport, newAreaWatch, outsideSighting } from './area-watch';
import { underAttackGuard } from './interrupts';
import { gainedOne, lostOne } from './lost';
import { waitForRespawn } from './respawn';
import type { FailStreak, PhraseStreak } from './streak';
import type { Outcome, Step, TaskContext } from './task';
import { chebyshev } from './util';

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
    /** Which target is next (default the nearest). */
    choose?(ctx: Ctx<P>, s: BotWorldState): NearbyLoc | undefined;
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

/**
 * Ends an attempt: a success clears the streak, a failure is logged and counted. `lost` is the reason that says somebody
 * else took the target: that counts by lib/lost.ts alone.
 */
export function* counted<P extends Params>(
    ctx: Ctx<P>,
    streak: PhraseStreak,
    verb: string,
    r: { ok: true } | { ok: false; reason: string; message: string },
    lost?: string,
): Op<Outcome> {
    if (r.ok) {
        gainedOne(ctx);
        return streak.clear(ctx);
    }
    yield* log(`${verb} failed: ${r.message}`);
    return r.reason === lost ? lostOne(ctx, r.message) : streak.miss(ctx, r.message);
}

const targetsIn = (locs: readonly NearbyLoc[], isTarget: (loc: NearbyLoc) => boolean, area: Area | undefined) =>
    locs.filter(l => isTarget(l) && inArea(area, l));

/** The nearest target inside the area: the one a gathering task takes. */
export const nearestTarget = (
    s: BotWorldState,
    isTarget: (loc: NearbyLoc) => boolean,
    area: Area | undefined,
): NearbyLoc | undefined => targetsIn(s.nearbyLocs, isTarget, area).sort((a, b) => a.distance - b.distance)[0];

/** Ticks after a loss in which the only target left is left to the player who is on it as soon. */
const YIELD_TICKS = 10;

/**
 * The target for one that only the first to finish gains (a rock): the nearest the bot reaches before any other player,
 * else the nearest with nobody beside it, else the nearest. Two bots on one tile would choose alike for ever, and the
 * server serves the same one first each time: so once a target was lost (at tick `lost`) and none is the bot's own, it is
 * the second nearest, and with no second none for YIELD_TICKS, in which the next to come back is nearer to the bot.
 */
export const uncontestedTarget = (
    s: BotWorldState,
    isTarget: (loc: NearbyLoc) => boolean,
    area: Area | undefined,
    lost: number | undefined,
): NearbyLoc | undefined => {
    const toOthers = (l: NearbyLoc) => Math.min(...s.nearbyPlayers.map(p => chebyshev(p, l)));
    const all = targetsIn(s.nearbyLocs, isTarget, area).sort((a, b) => a.distance - b.distance);
    const own = all.find(l => l.distance < toOthers(l));
    if (own) return own;
    const free = all.filter(l => toOthers(l) > 1);
    const from = free.length > 0 ? free : all;
    if (lost === undefined) return from[0];
    return from[1] ?? (s.tick - lost < YIELD_TICKS ? undefined : from[0]);
};

/** The fields of a gathering task's `defineTask`, and its steps after the ones that handle a full inventory. */
export function gathering<P extends Params>(spec: GatherSpec<P>) {
    // Only targets inside the area, or return-to-area and the take would trade the bot back and forth.
    const choose = (ctx: Ctx<P>, s: BotWorldState) =>
        spec.choose ? spec.choose(ctx, s) : nearestTarget(s, spec.isTarget(ctx.params), ctx.params.area);
    const waitForOne = (ctx: Ctx<P>): Op<Outcome> => {
        const { params, memory } = ctx;
        const target = spec.target(params);
        return waitForRespawn(ctx, {
            since: { get: () => memory.noneSinceTick, set: t => (memory.noneSinceTick = t) },
            giveUpTicks: spec.giveUpTicks(params),
            label: spec.waitLabel,
            until: (s: BotWorldState) => choose(ctx, s) !== undefined,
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
            const target = choose(ctx, ctx.state());
            if (spec.before) yield* spec.before(ctx, target);
            if (!target) return yield* spec.seek?.(ctx) ?? waitForOne(ctx);
            ctx.memory.noneSinceTick = null;
            return yield* spec.take(ctx, target);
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
