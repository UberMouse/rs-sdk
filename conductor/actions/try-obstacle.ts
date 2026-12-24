// One try at an obstacle of an agility way: a named loc on its own tile that carries the bot over, or does not.
import type { BotWorldState, NearbyLoc } from '../../sdk/types';
import { log, type Op, scan, ticks, wait } from '../core/op';
import type { Tile } from '../lib/connectors';
import { configId } from '../lib/packs';
import { chebyshev } from '../lib/util';
import type { ActionContext } from './context';
import { interactLoc } from './interact';
import { CANT_REACH, messageCursor, messageSince } from './messages';
import { walkOnPlane } from './walk/plane';

/** How far the client's list of locs is searched. */
const SCAN_RADIUS = 60;
/** Nearer than this, a loc without a route has none: walking nearer changes nothing. */
const ROUTED_WITHIN = 12;
const NEARER_TILES = 6;

export interface ObstacleTry {
    /** The loc's config name and tile: twins of one obstacle lead elsewhere. */
    loc: string;
    on: readonly [x: number, z: number];
    does: RegExp;
    /** The tile to stand on first. */
    from: Tile;
    /** The bot is over it, or where its fall ends. */
    through: (s: BotWorldState) => boolean;
    /** What the game says of a try that failed. */
    missed: RegExp;
    /** What it says of one that can never work. */
    shut: RegExp;
    waitTicks: number;
}
export type ObstacleResult =
    | { kind: 'through' }
    | { kind: 'nearer' }
    | { kind: 'missed' | 'shut' | 'nothing' | 'dropped'; says: string };

export const tileOf = (s: BotWorldState): Tile => ({
    level: s.player!.level,
    x: s.player!.worldX,
    z: s.player!.worldZ,
});

/** Whether the server has discarded a click since `before`. */
export const dropsSince = (before: BotWorldState) => {
    const count = before.opFeedback?.opRejectedCount ?? 0;
    return (s: BotWorldState): boolean => (s.opFeedback?.opRejectedCount ?? 0) > count;
};

/** The loc of that config on that tile, from the state or a wider scan. */
export function* locOn(
    ctx: ActionContext,
    loc: string,
    on: readonly [x: number, z: number],
): Op<NearbyLoc | undefined> {
    const id = configId('loc', loc);
    const is = (l: NearbyLoc) => l.id === id && l.x === on[0] && l.z === on[1];
    return ctx.state().nearbyLocs.find(is) ?? (yield* scan(SCAN_RADIUS)).find(is);
}

/** Walks to the obstacle, sends its option once and says what came of it. */
export function* tryObstacle(ctx: ActionContext, o: ObstacleTry): Op<ObstacleResult> {
    if (chebyshev(tileOf(ctx.state()), o.from) > 0) {
        const walked = yield* walkOnPlane(ctx, o.from.x, o.from.z, 0);
        if (!walked.ok) return { kind: 'nothing', says: walked.message };
    }
    const loc = yield* locOn(ctx, o.loc, o.on);
    if (!loc || (loc.distance > ROUTED_WITHIN && !loc.reachable)) {
        const walked = yield* walkOnPlane(ctx, o.on[0], o.on[1], NEARER_TILES);
        return walked.ok ? { kind: 'nearer' } : { kind: 'nothing', says: walked.message };
    }
    const before = ctx.state();
    const cursor = messageCursor(before);
    const dropped = dropsSince(before);
    const sent = yield* interactLoc(loc, o.does);
    if (!sent.ok) return { kind: 'nothing', says: sent.message };
    const said = (s: BotWorldState, words: RegExp) => messageSince(s, cursor, words);
    const { state: s } = yield* wait(
        `past the ${loc.name} at (${o.on[0]}, ${o.on[1]})`,
        st => o.through(st) || !!said(st, o.missed) || !!said(st, o.shut) || !!said(st, CANT_REACH) || dropped(st),
        o.waitTicks,
    );
    if (o.through(s)) return { kind: 'through' };
    const shut = said(s, o.shut);
    if (shut) return { kind: 'shut', says: shut };
    const missed = said(s, o.missed);
    if (missed) return { kind: 'missed', says: missed };
    if (dropped(s)) return { kind: 'dropped', says: loc.name };
    yield* log(`${loc.name} at (${o.on[0]}, ${o.on[1]}): nothing happened`);
    yield* ticks(1);
    return { kind: 'nothing', says: `${loc.name} at (${o.on[0]}, ${o.on[1]}): nothing happened` };
}
