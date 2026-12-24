// Which side of a doorway a tile is on, and what of a route lies beyond a door that walked the bot through.
import { chebyshev } from '../../lib/connectors';
import type { DoorInfo } from '../paths';
import { type Point, tileKey } from './legs';

/** A tile's own offset and its four cardinal neighbours'. */
const NEIGHBOURS: readonly (readonly [number, number])[] = [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
];

/** Which side of the door's wall `p` is on (angle: 0 west edge of its tile, 1 north, 2 east, 3 south). */
export const doorSide = (d: DoorInfo, p: Point) =>
    d.angle === 0 ? p.x >= d.x : d.angle === 1 ? p.z > d.z : d.angle === 2 ? p.x > d.x : p.z >= d.z;

/** Whether `path` goes through the doorway (straight across the door's edge) from the side of `from` to that of `to`. */
export const crossesDoorway = (d: DoorInfo, path: readonly Point[], from: Point, to: Point) =>
    path.some((b, i) => {
        const a = path[i - 1];
        const inLine = (p: Point) => (d.angle === 1 || d.angle === 3 ? p.x === d.x : p.z === d.z);
        return (
            !!a && inLine(a) && inLine(b) && doorSide(d, a) === doorSide(d, from) && doorSide(d, b) === doorSide(d, to)
        );
    });

/**
 * The open itself took the bot across the doorway (the Taverley cauldron doors walk it through and shut behind it):
 * it was on one side when Open was sent and stands next to the door on the other, the way the route crosses it. The
 * side alone is not enough: it is a whole half-plane, which a walk round a building leaves without using the door.
 */
export const walkedThrough = (d: DoorInfo, from: Point, to: Point, path: readonly Point[]) =>
    d.shape === 0 &&
    doorSide(d, from) !== doorSide(d, to) &&
    chebyshev(to, d) <= 1 &&
    crossesDoorway(d, path, from, to);

/**
 * The first waypoint of `path` from `i` on that is neither behind a bot walked through `door` nor where it stands:
 * walking back to one on the side it came from crosses the door twice more. Never past the last.
 */
export function pastDoor(path: readonly Point[], i: number, door: DoorInfo, at: Point): number {
    const behind = (p: Point) => chebyshev(p, door) <= 3 && doorSide(door, p) !== doorSide(door, at);
    let k = i;
    while (k < path.length - 1 && (behind(path[k]!) || chebyshev(path[k]!, at) === 0)) k++;
    return k;
}

/** A door on the route is on the waypoint's tile or a cardinal neighbour of it. */
export const nearDoor = (shut: Set<string>, wp: Point) =>
    NEIGHBOURS.some(([dx, dz]) => shut.has(tileKey({ x: wp.x + dx, z: wp.z + dz })));
