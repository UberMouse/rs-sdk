// The climbs of a way, for tests that say which stairs lead somewhere.
import { type Account, NO_ACCOUNT } from '../lib/account';
import { type Connector, CONNECTORS, MAX_HOPS, planeOf, type Tile } from '../lib/connectors';
import { nearestWay } from '../lib/walk-graph';

/**
 * The connectors to use, in order, to get from `from` to the plane of `to`: those of the shortest way a walk takes
 * to `to` or a tile beside it, in run ticks over the world index's graph (lib/walk-graph.ts), climbing only rows of
 * `table` and crossing only the doors `account` opens (by default only those that ask nothing). Empty when `from` is
 * already on `to`'s plane; null when no way of at most MAX_HOPS connectors leads there.
 */
export function planConnectors(
    from: Tile,
    to: Tile,
    table: readonly Connector[] = CONNECTORS,
    account: Account = NO_ACCOUNT,
): readonly Connector[] | null {
    if (planeOf(from.level, from.x, from.z) === planeOf(to.level, to.x, to.z)) return [];
    // `to` may be a loc's tile, which no step enters: a tile beside it serves, as a walk's tolerance does.
    const near: Tile[] = [to];
    for (let dx = -1; dx <= 1; dx++)
        for (let dz = -1; dz <= 1; dz++) if (dx || dz) near.push({ level: to.level, x: to.x + dx, z: to.z + dz });
    return nearestWay(from, near, { account, connectors: table, maxHops: MAX_HOPS })?.chain ?? null;
}
