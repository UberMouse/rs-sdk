// A melee fight that stands still at the end of a wall. The server walks a player to an NPC of two or more tiles in a straight line, not
// by the route the client sent (Player.ts naivePathToTarget: the route's last tile lies more than one from the NPC's south-west one).
// With a wall end between them the bot is beside the NPC already and stays there: it swings at nothing, the server says nothing, and an
// attack sent again changes nothing. It has to walk to a side of the NPC with no wall before it.
import type { BotWorldState, NearbyNpc } from '../../../sdk/types';
import { collisionPaths, type Pathfinder } from '../../actions/paths';
import { walkTo } from '../../actions/walk';
import { log, type Op } from '../../core/op';
import { withoutReattack } from '../../lib/prayer-flick';
import { type Ctx, FIGHT_SLICE_TICKS } from './params';
import { needsReach } from './targets';

type Tile = { x: number; z: number };

const footprint = (n: NearbyNpc) => {
    const [x, z, size] = [n.tileX ?? n.x, n.tileZ ?? n.z, n.size ?? 1];
    return { west: x, south: z, east: x + size - 1, north: z + size - 1 };
};

/** The step from `at` onto the footprint of `n`, if it is one along an axis: melee needs one, and no wall across it. */
function stepOnto(at: Tile, n: NearbyNpc): { dx: number; dz: number } | null {
    const { west, south, east, north } = footprint(n);
    const dx = at.x < west ? west - at.x : at.x > east ? east - at.x : 0;
    const dz = at.z < south ? south - at.z : at.z > north ? north - at.z : 0;
    return Math.abs(dx) + Math.abs(dz) === 1 ? { dx, dz } : null;
}

/** Melee from `at` lands on `n`. Only a wall between them stops it: one that stands on a tile the map calls blocked is hit all the same. */
function strikes(paths: Pathfinder, level: number, at: Tile, n: NearbyNpc): boolean {
    const step = stepOnto(at, n);
    if (!step) return false;
    const { dx, dz } = step;
    return paths.canStep(level, at.x, at.z, dx, dz) || !paths.walkable(level, at.x + dx, at.z + dz);
}

/** `at` is right beside `n`, a corner included, and melee does not land from there. */
export function besideWalled(paths: Pathfinder, level: number, at: Tile, n: NearbyNpc): boolean {
    const { west, south, east, north } = footprint(n);
    const beside = at.x >= west - 1 && at.x <= east + 1 && at.z >= south - 1 && at.z <= north + 1;
    const under = at.x >= west && at.x <= east && at.z >= south && at.z <= north;
    return beside && !under && !strikes(paths, level, at, n);
}

/** How many steps round a wall's end are looked for. */
const ROUND_STEPS = 8;
const AXES = [-1, 0, 1];
const AROUND = AXES.flatMap(dx => AXES.map(dz => ({ dx, dz }))).filter(({ dx, dz }) => dx !== 0 || dz !== 0);

/** The tile the fewest steps from `at` from which melee lands on `n`, not through `n` itself. */
export function openSide(paths: Pathfinder, level: number, at: Tile, n: NearbyNpc): Tile | undefined {
    const { west, south, east, north } = footprint(n);
    const under = (t: Tile) => t.x >= west && t.x <= east && t.z >= south && t.z <= north;
    const seen = new Set([`${at.x},${at.z}`]);
    let edge: Tile[] = [at];
    for (let i = 0; i < ROUND_STEPS; i++) {
        const next: Tile[] = [];
        for (const from of edge)
            for (const { dx, dz } of AROUND) {
                const to = { x: from.x + dx, z: from.z + dz };
                const key = `${to.x},${to.z}`;
                if (seen.has(key) || under(to) || !paths.canStep(level, from.x, from.z, dx, dz)) continue;
                seen.add(key);
                next.push(to);
            }
        const side = next.find(t => strikes(paths, level, t, n));
        if (side) return side;
        edge = next;
    }
    return undefined;
}

/** Ticks the two stand still before it counts: one that has just arrived may still be on its way round. */
const STAND_OFF_TICKS = 3;

/** The large NPC the bot fights and cannot hit from where both have come to a stand, for a wall between them. */
export function walledFoe(ctx: Ctx, s: BotWorldState): NearbyNpc | undefined {
    const p = s.player;
    if (!p || p.combat.targetType !== 'npc' || !needsReach(ctx.params)) return undefined;
    const foe = s.nearbyNpcs.find(n => n.index === p.combat.targetIndex);
    if (!foe || (foe.size ?? 1) < 2) return undefined;
    const at = [p.worldX, p.worldZ, foe.index, foe.tileX, foe.tileZ].join();
    if (ctx.memory.standOff?.at !== at) ctx.memory.standOff = { at, tick: s.tick };
    if (s.tick - ctx.memory.standOff.tick < STAND_OFF_TICKS) return undefined;
    const here = { x: p.worldX, z: p.worldZ };
    return besideWalled(ctx.pathfinder ?? collisionPaths, p.level, here, foe) ? foe : undefined;
}

/** Walks to a side of `foe` with no wall before it. The step after attacks it again. False with none near. */
export function* roundTheWall(ctx: Ctx, foe: NearbyNpc): Op<boolean> {
    const s = ctx.state();
    const p = s.player!;
    const side = openSide(ctx.pathfinder ?? collisionPaths, p.level, { x: p.worldX, z: p.worldZ }, foe);
    // Looked for again only after as long a stand.
    ctx.memory.standOff = null;
    if (!side) return false;
    yield* log(
        `a wall between the bot at (${p.worldX},${p.worldZ}) and the ${foe.name}: round it to (${side.x},${side.z})`,
    );
    ctx.tally('walled off');
    yield* withoutReattack(ctx.params, walkTo(ctx, side.x, side.z, 0, { reserveTicks: FIGHT_SLICE_TICKS }));
    return true;
}
