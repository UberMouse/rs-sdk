// Noticing that a run's walks get nowhere: the same hops over and over (`stuck`), or no tile nearer (`no-progress`).
import { chebyshev, planeOf, type Tile } from '../../lib/connectors';
import type { ActionContext } from '../context';
import type { WalkResult } from './contract';
import { runMemory } from './run-memory';

/** Cycles of the same hops, each ending the same way, after which a walk ends `stuck` (the essence-mine hop loop). */
export const HOP_REPEAT_LIMIT = 4;

/** The longest hop cycle looked for: a hop and its way back, or a hop, a landing fix and the way back. */
const HOP_CYCLE_MAX = 3;

/**
 * Notes a hop the walk made (or failed) in the run's history, and says the hop sequence it is repeating when the
 * last HOP_REPEAT_LIMIT cycles of 1 to HOP_CYCLE_MAX hops are the same, each hop ending as before: a walk that
 * keeps making the same hops and never arrives (which no timeout or failure streak stops, each walk ending
 * differently or advancing). A run of a task is one ctx, so the history spans the walks of a bank or travel loop.
 */
export function repeatedHops(ctx: ActionContext, entry: string): string | undefined {
    const h = runMemory(ctx).hops;
    h.push(entry);
    if (h.length > HOP_CYCLE_MAX * HOP_REPEAT_LIMIT) h.shift();
    for (let period = 1; period <= HOP_CYCLE_MAX; period++) {
        const n = period * HOP_REPEAT_LIMIT;
        if (h.length < n) continue;
        const tail = h.slice(-n);
        if (tail.every((e, i) => e === tail[i % period])) return tail.slice(0, period).join('; ');
    }
    return undefined;
}

export const stuckOnHops = (cycle: string): WalkResult => ({
    ok: false,
    reason: 'stuck',
    message: `Repeating the same hops ${HOP_REPEAT_LIMIT} times without arriving: ${cycle}`,
});

/**
 * Ticks a run's walks to one target may go without getting closer (or changing plane, or making a move) before they
 * end `no-progress`. The longest legitimate silence is one walk along a plane to a staircase or move that leads away
 * from the target (WALK_MAX_TICKS, 200, caps a whole walk), which ends in a plane change or a made move, both
 * progress; 450 outlasts two such walks back to back.
 */
export const NO_PROGRESS_TICKS = 450;

/** A walk starting more than this many idle ticks after the run's last walk ended starts a fresh record (other work in between). */
const NO_PROGRESS_GAP_TICKS = 100;

/** The hops named in a `no-progress` message: the newest of those the walks tried. */
const NO_PROGRESS_TRIED = 6;

/**
 * Notes where a walk stands relative to its target in the run's record, which spans the run's walks to the same target:
 * a closer tile on the target's plane, a plane change or a made move (`moved`) is progress. Fails with `no-progress`
 * once the best has not improved for NO_PROGRESS_TICKS: a walk that bounces between tiles (the gnome maze railing and
 * the Ent) never times out or repeats a hop, each walk and hop ending differently.
 *
 * The record starts afresh on a new target, or when `first` (a walk's first hop) finds more than NO_PROGRESS_GAP_TICKS
 * since the last walk ended (walkRoute stamps `lastTick` on every exit). A failed walk keeps the record, so a retry to
 * the same target within that gap fails at once; it clears after the idle gap, a target change, or arrival. Callers
 * (travel, spot) count the failure in their fail streak.
 */
export function noProgress(
    ctx: ActionContext,
    dest: Tile,
    here: Tile,
    tick: number,
    moved: boolean,
    first: boolean,
): WalkResult | undefined {
    const key = `${dest.level},${dest.x},${dest.z}`;
    const plane = planeOf(here.level, here.x, here.z);
    const onDest = plane === planeOf(dest.level, dest.x, dest.z);
    const dist = onDest ? chebyshev(here, dest) : Infinity;
    const run = runMemory(ctx);
    let r = run.progress;
    if (!r || r.key !== key || (first && tick - r.lastTick > NO_PROGRESS_GAP_TICKS))
        r = run.progress = { key, plane, best: dist, bestTick: tick, lastTick: tick, tried: [] };
    r.lastTick = tick;
    if (moved || plane !== r.plane || dist < r.best) {
        r.plane = plane;
        r.best = dist;
        r.bestTick = tick;
    } else if (tick - r.bestTick > NO_PROGRESS_TICKS) {
        const tried = r.tried.length ? `; tried ${r.tried.join('; ')}` : '';
        const best = r.best === Infinity ? 'never on its plane' : `${r.best} tiles`;
        return {
            ok: false,
            reason: 'no-progress',
            message: `No progress toward (${dest.x}, ${dest.z}) level ${dest.level} in ${tick - r.bestTick} ticks (best distance ${best}), now at (${here.x}, ${here.z}) level ${here.level}${tried}`,
        };
    }
    return undefined;
}

/** Records a hop the walk tried (made or failed) for a `no-progress` message. */
export function triedHop(ctx: ActionContext, entry: string): void {
    const r = runMemory(ctx).progress;
    if (!r) return;
    r.tried.push(entry);
    if (r.tried.length > NO_PROGRESS_TRIED) r.tried.shift();
}

/** A walk that arrived: the run's next one starts with no hops and no distance on record. */
export function arrived(ctx: ActionContext, message: string): WalkResult {
    const run = runMemory(ctx);
    run.hops = [];
    run.progress = undefined;
    return { ok: true, message };
}
