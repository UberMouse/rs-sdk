// One leg of a walk: the click, the wait for the bot to get there, and the state the parts of a walk share (Walk).
import type { BotWorldState } from '../../../sdk/types';
import { type Op, send, wait } from '../../core/op';
import { chebyshev } from '../../lib/connectors';
import { isAttacked } from '../../lib/interrupts';
import type { ActionContext } from '../context';
import { messageCursor, messageSince } from '../messages';
import type { DoorInfo, Pathfinder } from '../paths';

/** Running speed, in tiles a tick. */
const RUN_TILES_PER_TICK = 2;

/** Further from one state to the next than this is no run, even with a state missed between. */
const CARRIED_TILES = 2 * RUN_TILES_PER_TICK;
/**
 * A leg gets this many times the ticks running straight to its waypoint takes: the server's route there
 * can be longer than the straight line (round a corner, a door), and the send itself can cost a tick.
 */
const LEG_SLACK = 1.5;

/** A leg has stopped when the bot, once on its way, has not moved for this many ticks. */
const STOPPED_TICKS = 2;

/**
 * The ticks a click the client took gets to show the bot's first step. On the public server a bot standing still shows it
 * after one or two (2026-12-24), one that a climb or a teleport has just put somewhere after four or five.
 */
const START_TICKS = 5;
/**
 * The tile a run's bot let START_TICKS pass on without a step. It is held or shut in there, not late: until it moves its
 * clicks get STOPPED_TICKS, over all the run's walks. Else a flee leg (epilogue/keep-alive.ts FLEE_LEG_TICKS) is over before its way
 * reads as stuck, and the bot asks for the same way again beside its attacker.
 */
const heldOn = new WeakMap<object, string>();
/** What the server says to the walk click of a stunned or frozen bot, which it drops (their walktriggers) but counts as no refusal. */
const HELD = /^(you're stunned!|you're frozen and can't move|a magical force stops you from moving)/i;
const MIN_LEG_TICKS = 3;

/** Clicks sent again a tick after the last on one landing: the longest known hold is 4 ticks (the druid's bridge). */
const LANDING_REPEATS = 4;

/**
 * A leg that stopped short having moved less than this (straight line) is stuck: under one running
 * tick's distance, so something blocked the bot rather than the leg running out of ticks mid-stride.
 */
const STUCK_MOVE_TILES = 2;

/**
 * The client routes inside its 104x104 scene, and a destination beyond the scene is clamped to its edge tile,
 * often water or rock, where the route fails and the bot stays put (a 37-tile diagonal west of Brimhaven did).
 * A waypoint inside the scene is one send; one outside it is walked as hops that end inside it. Every new send
 * of a moving bot costs a tick standing (measured, conductor4w9), so a hop goes as far as the scene allows.
 */
const SCENE_TILES = 104;
/** Tiles kept between a hop and the scene's edge. */
const SCENE_MARGIN = 4;
/**
 * The longest hop where the state carries no scene position, and the shortest hop otherwise. The scene is
 * rebuilt when the bot comes within 16 tiles of an edge, so a target this near is always inside it.
 */
export const HOP_TILES = 14;
/** How close an interim point of a long leg must be passed before the next is sent. */
const INTERIM_PASS = 3;

export type Point = { x: number; z: number };

/** One walk's shared state: its budget and the doors it has given up on. */
export interface Walk {
    ctx: ActionContext;
    paths: Pathfinder;
    target: Point;
    /** How near the target the walk ends. */
    tolerance: number;
    /** The player's name and the level it started on. */
    player: string;
    level: number;
    /** Where the bot stands, as the walk last looked. */
    pos: Point;
    /** The click the bot may still be walking to: a leg is passed short of it. */
    heading?: Point;
    startTick: number;
    /** The tick the walk ends `timeout` at. */
    deadline: number;
    /** Doors given up on, routed around (upstream's temporary door blocklist). */
    avoided: Map<string, DoorInfo>;
    /** The keys of `avoided` that came from the memory of earlier walks (lockedDoors), not this walk's own finds. */
    remembered: Set<string>;
    /** The doors on this level the account may not pass (lib/barred-doors.ts), by tileKey: never opened. */
    barred: ReadonlyMap<string, DoorInfo>;
    /** Failed opens per door. */
    doorFails: Map<string, number>;
    /** Blocking-door opens tried so far. */
    doorRetries: number;
    /** Times the walk went back to each door that was shut again before the bot was through (`backTo`). */
    returns: Map<string, number>;
    /** Doors that did not come back while the walk stood by (`backTo`), by tileKey: open, until seen shut. */
    standOpen: Set<string>;
    /** The client took none of the last walk click: the bot goes nowhere for it, and what it was on goes on. */
    refused?: boolean;
    /** The web the server said needs a sharper weapon: ends the walk `no-blade`. */
    noBlade?: Point;
    /** The caller's `WalkOptions.done`: a waypoint leg ends the tick it holds, as a run's leg is many ticks. */
    done?: (s: BotWorldState) => boolean;
    /** The walk may not enter the Wilderness: no door inside it is opened, no tile in it walked to beside one. */
    tame: boolean;
    /** It has said that it goes through shunned ground (`throughShunned`). */
    saidThrough?: boolean;
    /** The tile the bot was seen on before the one it is on now. */
    before?: Point;
    /** Where a move of the way has just put the bot, until its first step from there (`offLanding`). */
    landing?: { at: Point; refused: boolean; repeats: number };
}

export const posOf = (p: { worldX: number; worldZ: number }): Point => ({ x: p.worldX, z: p.worldZ });
export const tileKey = (p: Point) => `${p.x},${p.z}`;

/** Ticks of `n` the walk's budget still allows. */
export const allowed = (w: Walk, n: number) => Math.max(0, Math.min(n, w.deadline - w.ctx.state().tick));

export const outOfTime = (w: Walk, s: BotWorldState = w.ctx.state()) => s.tick >= w.deadline;

/** The caller's `done` holds now. */
export const isDone = (w: Walk) => w.done?.(w.ctx.state()) === true;

/** Walks `n` ticks, or what is left of the budget. */
export function* pause(w: Walk, n: number): Op<void> {
    yield* wait(`ticks:${n}`, () => false, allowed(w, n));
}

/** The reason an interim send carries, so a reader of the sends tells a long leg's hops from its waypoints. */
export const INTERIM_REASON = 'walk toward';

export function* sendWalk(w: Walk, to: Point, toward?: Point, noHopTile = false): Op<void> {
    const reason = toward
        ? `${INTERIM_REASON} (${toward.x}, ${toward.z}) via (${to.x}, ${to.z})`
        : `walk to (${to.x}, ${to.z})${noHopTile ? ', no hop tile' : ''}`;
    w.refused = !(yield* send({ type: 'walkTo', x: to.x, z: to.z, running: true, reason })).success;
}

/**
 * What the state after a click says of a bot that a move has put on `w.landing`. The move's script may go on holding it
 * there (rocks climbed: 3 ticks), and the server drops each click in that time, which only a refusal tells: `again`, up
 * to LANDING_REPEATS times. A bot with no way of its own is then walked back to whoever hits it (auto-retaliate), and its
 * first step does not tell whose it is: `moved`, for a new plan from there. Under attack also with no refusal seen: the
 * client shows none on a tick the bot moves, so a hold of one tick can end in a step back that hides its dropped click.
 */
function offLanding(w: Walk, rejected: number, s: BotWorldState): 'again' | 'moved' | undefined {
    const l = w.landing;
    if (!l || !s.player) return undefined;
    const refused = (s.opFeedback?.opRejectedCount ?? 0) > rejected;
    if (chebyshev(posOf(s.player), l.at) > 0) {
        w.landing = undefined;
        return l.refused || isAttacked(s) ? 'moved' : undefined;
    }
    if (!refused) return undefined;
    l.refused = true;
    if (l.repeats >= LANDING_REPEATS || s.dialog.isOpen || s.interface.isOpen) return undefined;
    l.repeats++;
    return 'again';
}

/**
 * Waits a tick at a time until the bot is within `tolerance` of `to`, has not moved for STOPPED_TICKS (START_TICKS
 * before its first step, unless the client or the server refused the click), or has had LEG_SLACK times the ticks
 * running there takes (at least MIN_LEG_TICKS, from its first step), within the walk's budget.
 * Like upstream it judges only the states after the send, never the one it was sent on: a leg re-sent
 * to a waypoint already passed takes a tick, in which the bot carries on along its last walk. One tick
 * per wait, so the stop can compare positions; the guards act at every one. Before each it steps the run's carried item
 * actions (ActionContext.carry): the one place a walk waits with no loc or NPC interaction pending that they would cancel.
 * A standstill while a carried cast holds the bot is not a stop, nor one in which a move's script does (offLanding): the
 * click is sent again, and the leg counts from there. `replan`: the leg ended on the first step off such a landing.
 */
export function* awaitLeg(
    w: Walk,
    to: Point,
    tolerance: number,
    /** Ends the leg the tick it holds; whoever walks to a door looks at `isDone` before it reads that as out of reach. */
    cut?: (s: BotWorldState) => boolean,
): Op<{ arrived: boolean; state: BotWorldState; replan?: boolean }> {
    let start = w.ctx.state();
    if (!start.player) return { arrived: false, state: start };
    let last = posOf(start.player);
    const legTicks = Math.max(
        MIN_LEG_TICKS,
        Math.ceil(Math.ceil(chebyshev(last, to) / RUN_TILES_PER_TICK) * LEG_SLACK),
    );
    let lastMoveTick = start.tick;
    let heldTicks = 0;
    /** The messages there were as the leg's click went out. */
    let cursor = messageCursor(start);
    /** The tick before the first step after the click; undefined until it shows. */
    let begun: number | undefined;
    const startTicks = heldOn.get(w.ctx) === tileKey(last) ? STOPPED_TICKS : START_TICKS;
    let before = last;
    // The leg's click has just been sent.
    w.ctx.carry?.walked();
    for (;;) {
        const at = w.ctx.state().player;
        if (w.ctx.carry) {
            const here = at ? posOf(at) : last;
            yield* w.ctx.carry.step(w.ctx, {
                to,
                at: here,
                from: before,
                tiles: chebyshev(here, to),
                since: w.ctx.state().tick - start.tick,
            });
            before = here;
        }
        const s = (yield* wait(`walk to (${to.x}, ${to.z})`, () => false, allowed(w, 1))).state;
        const p = s.player;
        if (p && (p.worldX !== last.x || p.worldZ !== last.z)) {
            w.before = last;
            // Carried by a door or a script, not on its way: the leg's ticks count from the click.
            const carried = chebyshev(last, posOf(p)) > CARRIED_TILES;
            last = posOf(p);
            lastMoveTick = s.tick;
            heldOn.delete(w.ctx);
            begun ??= carried ? start.tick : s.tick - 1;
        } else if (w.ctx.carry?.holds(s)) {
            // Not stopped: the bot runs on when the cast's hold ends, and a click sent in it would be refused.
            lastMoveTick = s.tick;
            heldTicks++;
        }
        const landing = offLanding(w, start.opFeedback?.opRejectedCount ?? 0, s);
        // The next click would be refused in a cast's hold, and the bot runs on toward `to` meanwhile:
        // the leg ends the few tiles of `tolerance` later at most.
        if (p && chebyshev(posOf(p), to) <= tolerance && !w.ctx.carry?.busy(s)) return { arrived: true, state: s };
        if (landing === 'moved') return { arrived: false, state: s, replan: true };
        if (landing === 'again' && !cut?.(s) && !outOfTime(w, s)) {
            yield* sendWalk(w, to);
            w.ctx.carry?.walked();
            start = s;
            lastMoveTick = s.tick;
            heldTicks = 0;
            cursor = messageCursor(s);
            begun = undefined;
            continue;
        }
        const discarded =
            (s.opFeedback?.opRejectedCount ?? 0) > (start.opFeedback?.opRejectedCount ?? 0) ||
            !!messageSince(s, cursor, HELD);
        const starting = begun === undefined && !w.refused && !discarded;
        if (starting && s.tick - lastMoveTick >= START_TICKS) heldOn.set(w.ctx, tileKey(last));
        const stopped =
            s.tick - lastMoveTick >= (starting ? startTicks : STOPPED_TICKS) ||
            (!starting && s.tick - (begun ?? start.tick) - heldTicks >= legTicks);
        if (cut?.(s) || stopped || outOfTime(w, s)) return { arrived: false, state: s };
    }
}

/** Whether `to` lies inside the client's scene, and the largest fraction of the line from -> to that stays inside it. */
export function sceneReach(w: Walk, from: Point, to: Point): { inside: boolean; reach: number } {
    const p = w.ctx.state().player;
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) {
        const d = chebyshev(from, to);
        return { inside: d <= HOP_TILES, reach: HOP_TILES / d };
    }
    // player.x/z are scene coordinates in 1/128 tiles; the scene's corner is the world tile minus the scene tile.
    const baseX = p.worldX - (p.x >> 7);
    const baseZ = p.worldZ - (p.z >> 7);
    const lo = SCENE_MARGIN;
    const hi = SCENE_TILES - 1 - SCENE_MARGIN;
    const within = (x: number, z: number) => x - baseX >= lo && x - baseX <= hi && z - baseZ >= lo && z - baseZ <= hi;
    if (within(to.x, to.z)) return { inside: true, reach: 1 };
    let reach = 1;
    for (const [f, t, base] of [
        [from.x, to.x, baseX],
        [from.z, to.z, baseZ],
    ] as const) {
        const edge = t > f ? base + hi : base + lo;
        if (t !== f) reach = Math.min(reach, (edge - f) / (t - f));
    }
    return { inside: false, reach: Math.max(0, reach) };
}

/** The tile on the way from `from` to `to` that a hop ends at (at least HOP_TILES out, else as far as the scene reaches), or undefined where it is not walkable. */
function interimPoint(w: Walk, from: Point, to: Point, reach: number): Point | undefined {
    const d = chebyshev(from, to);
    const t = Math.min(1, Math.max(reach, Math.min(1, HOP_TILES / d)));
    const mid = { x: Math.round(from.x + (to.x - from.x) * t), z: Math.round(from.z + (to.z - from.z) * t) };
    const level = w.ctx.state().player?.level ?? 0;
    return w.paths.walkable(level, mid.x, mid.z) ? mid : undefined;
}

/** A leg that has stopped at `pos`: `arrived` within `tolerance` of `wp`, `stuck` if it moved under STUCK_MOVE_TILES from `base`, else `progress`. */
function legStatus(
    pos: Point,
    wp: Point,
    tolerance: number,
    base: Point,
): { status: 'arrived' | 'progress' | 'stuck'; pos: Point } {
    if (chebyshev(pos, wp) <= tolerance) return { status: 'arrived', pos };
    return { status: Math.hypot(pos.x - base.x, pos.z - base.z) < STUCK_MOVE_TILES ? 'stuck' : 'progress', pos };
}

/**
 * One leg toward a waypoint: `arrived` within `tolerance`, `stuck` (moved under STUCK_MOVE_TILES), `replan` (awaitLeg), else `progress`.
 * A waypoint beyond the client's scene is walked as a chain of hops inside it (see SCENE_TILES). With a door on the leg
 * (`doorAhead`) a click the client refuses is `stuck` at once: it finds no way through the door.
 */
export function* walkLeg(
    w: Walk,
    wp: Point,
    tolerance: number,
    from: Point,
    doorAhead: boolean,
): Op<{ status: 'arrived' | 'progress' | 'stuck' | 'replan'; pos: Point }> {
    let start = from;
    let noHopTile = false;
    for (;;) {
        const scene = sceneReach(w, start, wp);
        if (scene.inside) break;
        const mid = interimPoint(w, start, wp, scene.reach);
        if (!mid) {
            noHopTile = true;
            break;
        }
        yield* sendWalk(w, mid, wp);
        if (w.refused && doorAhead) return { status: 'stuck', pos: start };
        const hop = yield* awaitLeg(w, mid, INTERIM_PASS, w.done);
        const q = hop.state.player;
        if (!q) return { status: 'stuck', pos: start };
        const at = posOf(q);
        if (hop.replan) return { status: 'replan', pos: at };
        // Closing on the waypoint is the progress; a hop that got nowhere is the leg stuck.
        // Stuck is measured from where the whole leg began (`from`): a hop that went nowhere ends it.
        if (w.done?.(hop.state) || chebyshev(at, wp) >= chebyshev(start, wp) - 1 || outOfTime(w, hop.state))
            return legStatus(at, wp, tolerance, from);
        start = at;
    }
    yield* sendWalk(w, wp, undefined, noHopTile);
    if (w.refused && doorAhead) return { status: 'stuck', pos: start };
    const moved = yield* awaitLeg(w, wp, tolerance, w.done);
    const p = moved.state.player;
    if (!p) return { status: 'stuck', pos: start };
    if (moved.replan) return { status: 'replan', pos: posOf(p) };
    // Every leg that did not arrive has stopped (or run out of ticks), so little movement is stuck.
    // Measured from `start`, the tail of the hops: the final send is judged on its own movement.
    return legStatus(posOf(p), wp, tolerance, start);
}
