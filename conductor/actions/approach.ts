// Not ported: sdk/actions.ts has no approach method; closest upstream is walkAdjacentTo in sdk/actions-helpers.ts @ 4c2069cc0.
// Gets the bot to where it can interact with an NPC or a loc. A target is reached when the client can route to
// it (`reachable`, the interaction's own reach rule), never by tile distance: a tile 3 from an NPC may be on the
// far side of its wall, with the door on the way still shut. The walk opens the doors on its way (walkOnPlane)
// and ends as soon as the target is reachable. Unlike walkAdjacentTo it does not end on a tile beside the target.
import type { BotWorldState } from '../../sdk/types';
import type { Op } from '../core/op';
import { chebyshev } from '../lib/util';
import type { ActionContext, Failure } from './context';
import { collisionPaths, type Pathfinder } from './paths';
import { seenOpen } from './walk/doors';
import { walkOnPlane } from './walk/plane';

/** The longest first route (tiles) walked to a target in view with no route to it: behind a door, not round the map. */
export const APPROACH_MAX_ROUTE_TILES = 30;
/** Walks one approach makes: the next goes to where a target that moved stands now, or opens a door shut again. */
export const APPROACH_TRIES = 3;
/** A route ending further than this from the target's tile does not lead to it (a loc's own tile is blocked). */
const ROUTE_END_TILES = 2;

/** An NPC or loc as the state shows it now. */
export interface ApproachTarget {
    x: number;
    z: number;
    /** The client's answer; absent is unknown and counts as reachable. */
    reachable?: boolean;
}

export type ApproachFailure = 'target-gone' | 'no-way' | 'no-door' | 'walk-failed' | 'still-unreachable';
export type ApproachResult = { ok: true } | Failure<ApproachFailure>;

export type ApproachMove =
    | { kind: 'arrived' }
    /** Walk to the tile, opening the doors on the way, until the target is reachable. */
    | { kind: 'walk'; x: number; z: number }
    | { kind: 'cannot'; reason: ApproachFailure; message: string };

/** The NPC with that index as each state shows it. */
export const npcTarget = (ctx: ActionContext, index: number) => (): ApproachTarget | undefined => {
    const n = ctx.state().nearbyNpcs.find(o => o.index === index);
    return n && { x: n.tileX ?? n.x, z: n.tileZ ?? n.z, reachable: n.reachable };
};

/** That loc (its tile and id) as each state shows it. */
export const locTarget =
    (ctx: ActionContext, loc: { x: number; z: number; id: number }) => (): ApproachTarget | undefined =>
        ctx.state().nearbyLocs.find(l => l.x === loc.x && l.z === loc.z && l.id === loc.id);

export interface ApproachOptions {
    /** Ticks the step still needs after the approach (WalkOptions.reserveTicks). */
    reserveTicks: number;
    /** Walk only when a door not seen open stands on the route: a target penned or across water is left alone. */
    doorOnly?: boolean;
}

const cannot = (reason: ApproachFailure, message: string): ApproachMove => ({ kind: 'cannot', reason, message });

/** What to do about `target` (undefined: no longer in view), named `name`, from the state `s`. */
export function decideApproach(
    paths: Pathfinder,
    s: BotWorldState,
    name: string,
    target: ApproachTarget | undefined,
    doorOnly = false,
): ApproachMove {
    if (!target) return cannot('target-gone', `${name} left view`);
    if (target.reachable !== false) return { kind: 'arrived' };
    const p = s.player;
    if (!p) return cannot('no-way', 'no player state');
    const from = { x: p.worldX, z: p.worldZ, level: p.level };
    const where = `${name} at (${target.x}, ${target.z})`;
    // The open ground's route, NPCs aside: they move, and the walk itself goes round them.
    const path = paths.findPath(from, target, []);
    const end = path.success ? path.waypoints.at(-1) : undefined;
    // Only a blocked tile (a loc's own) may be left short: a route that stops short of open ground never gets there
    // (a pen, the far bank of water), whatever doors it passes.
    const short = path.reachedDestination === false && paths.walkable(from.level, target.x, target.z);
    if (!end || short || chebyshev(end, target) > ROUTE_END_TILES)
        return cannot('no-way', `no route leads from (${from.x}, ${from.z}) to ${where}`);
    if (doorOnly && !paths.doorsAlong(path.waypoints).some(d => !seenOpen(s, d)))
        return cannot('no-door', `no shut door stands between (${from.x}, ${from.z}) and ${where}`);
    return { kind: 'walk', x: target.x, z: target.z };
}

/**
 * Approaches the target `find` gives (read again after every move, so it follows an NPC that wanders). `ok` once
 * it is reachable, at once and without a send when it already is. It walks on the bot's floor only, along a first
 * route of at most APPROACH_MAX_ROUTE_TILES. A failure says why in `message`; the caller counts it.
 */
export function* approach(
    ctx: ActionContext,
    name: string,
    find: () => ApproachTarget | undefined,
    opts: ApproachOptions,
): Op<ApproachResult> {
    const paths = ctx.pathfinder ?? collisionPaths;
    for (let tries = 0; ; tries++) {
        const move = decideApproach(paths, ctx.state(), name, find(), opts.doorOnly);
        if (move.kind === 'arrived') return { ok: true };
        if (move.kind === 'cannot') return { ok: false, reason: move.reason, message: move.message };
        if (tries === APPROACH_TRIES)
            return {
                ok: false,
                reason: 'still-unreachable',
                message: `${name} at (${move.x}, ${move.z}) is still unreachable after ${APPROACH_TRIES} walks`,
            };
        const walked = yield* walkOnPlane(ctx, move.x, move.z, 0, {
            maxRouteTiles: APPROACH_MAX_ROUTE_TILES,
            reserveTicks: opts.reserveTicks,
            // Gone from view ends the walk too: the next decision says so.
            done: () => find()?.reachable !== false,
        });
        if (!walked.ok) return { ok: false, reason: 'walk-failed', message: walked.message };
    }
}
