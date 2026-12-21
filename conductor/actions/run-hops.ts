// Not ported: sdk/actions.ts has no such method; closest upstream is walkTo @ df3d8888a.
// walkTo plans its own route and sends each of its waypoints, many of them a tile or two apart, and a leg that ends
// on an odd tile runs one tile that tick (about 13 ticks of the 45 on the Aubury to Earth ruins run). A loop that
// repeats one fixed way instead gives its corner tiles, and the client's own search (LiteClient.walkTo, the shortest path
// inside the loaded scene) joins them: a send goes to the furthest hop the scene holds, so 112 tiles take three
// or four sends. No doors, no other planes: a caller that meets one uses walkTo.
import type { BotWorldState } from '../../sdk/types';
import { type Op, type Pred, send, wait } from '../core/op';
import { chebyshev } from '../lib/util';
import type { ActionContext, Failure } from './context';

type Tile = { x: number; z: number };

/** The client's scene is 104x104 tiles; its outermost ring is blocked (LiteClient.walkTo). */
const SCENE_TILES = 104;
const SCENE_MARGIN = 1;
/**
 * A further hop replaces the one being run to when this near it: a send takes 2 to 4 ticks to turn the bot, so a later one
 * has it stop at the hop first.
 */
const NEXT_HOP_TILES = 12;
/** Ticks without moving after a send before it is sent again. */
const STILL_TICKS = 3;
/** Sends in a row the bot does not move on before the run gives up. */
const STILL_LIMIT = 3;
/** Ticks a run may take per tile of its hops, and on top: walking pace, for a bot out of energy. */
const TICKS_PER_TILE = 1;
const BASE_TICKS = 20;

export type RunHopsResult = { ok: true; state: BotWorldState } | Failure<'stuck' | 'timeout' | 'no-player'>;

const at = (s: BotWorldState): Tile | null => (s.player ? { x: s.player.worldX, z: s.player.worldZ } : null);

const inBounds = (v: number) => v >= SCENE_MARGIN && v < SCENE_TILES - SCENE_MARGIN;

/** The tile lies inside the scene the client has loaded, so the client can route to it or to a loc on it. */
export function inScene(s: BotWorldState, t: Tile): boolean {
    const p = s.player;
    if (!p) return false;
    // player.x/z are scene coordinates in 1/128 tiles.
    return inBounds(t.x - (p.worldX - (p.x >> 7))) && inBounds(t.z - (p.worldZ - (p.z >> 7)));
}

/** The most ticks `runHops` takes from `from` along `hops`. */
export function runHopsBudget(from: Tile, hops: readonly Tile[]): number {
    let tiles = 0;
    let last = from;
    for (const h of hops) {
        tiles += chebyshev(last, h);
        last = h;
    }
    return BASE_TICKS + tiles * TICKS_PER_TILE;
}

/**
 * Runs along `hops` (corner tiles of a door-free way on one plane, in order) until `until` holds, joining them where
 * the bot stands nearest. It returns with the bot still running, so the caller's next send continues the run without a
 * stop. The last hop reached with `until` still false keeps waiting there and ends `timeout`; `stuck` is
 * STILL_LIMIT sends with no movement.
 */
export function* runHops(ctx: ActionContext, hops: readonly Tile[], until: Pred): Op<RunHopsResult> {
    const start = at(ctx.state());
    if (!start) return { ok: false, reason: 'no-player', message: 'No player state' };
    let nearest = 0;
    for (const [i, h] of hops.entries()) if (chebyshev(start, h) < chebyshev(start, hops[nearest]!)) nearest = i;
    const deadline = ctx.state().tick + runHopsBudget(start, hops.slice(nearest));

    let sentTo = -1;
    let last = start;
    let movedAt = ctx.state().tick;
    let still = 0;
    for (;;) {
        const s = ctx.state();
        if (until(s)) return { ok: true, state: s };
        const pos = at(s);
        if (!pos) return { ok: false, reason: 'no-player', message: 'No player state' };
        if (s.tick >= deadline)
            return { ok: false, reason: 'timeout', message: `the run ran out of ticks at (${pos.x}, ${pos.z})` };
        if (pos.x !== last.x || pos.z !== last.z) {
            last = pos;
            movedAt = s.tick;
            still = 0;
        }
        let next = Math.max(nearest, sentTo);
        while (next + 1 < hops.length && inScene(s, hops[next + 1]!)) next++;
        // Near the hop with none further in the scene: run on to the next one anyway, the client goes to the scene's edge.
        if (next === sentTo && next + 1 < hops.length && chebyshev(pos, hops[next]!) <= NEXT_HOP_TILES) next++;
        const stopped = s.tick - movedAt >= STILL_TICKS && chebyshev(pos, hops[next]!) > 0;
        const onward = next > sentTo && (sentTo < 0 || chebyshev(pos, hops[sentTo]!) <= NEXT_HOP_TILES);
        if (stopped && ++still >= STILL_LIMIT)
            return { ok: false, reason: 'stuck', message: `not moving toward (${hops[next]!.x}, ${hops[next]!.z})` };
        if (onward || stopped) {
            const { x, z } = hops[next]!;
            yield* send({ type: 'walkTo', x, z, running: true, reason: `run to (${x}, ${z})` });
            sentTo = next;
            movedAt = s.tick;
        }
        yield* wait(`run to (${hops[next]!.x}, ${hops[next]!.z})`, () => false, 1);
    }
}
