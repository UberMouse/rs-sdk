// Where a bot that is hit may run to, and whether the ground lets it.
import type { BotWorldState } from '../../../sdk/types';
import { collisionPaths, type Pathfinder } from '../../actions/paths';
import { type Hunters, huntersInView } from '../exposure';
import { attackers, facingPlayer, isOthersFight, recentlyHit } from '../interrupts';
import { poisonedAt } from '../poison';
import { entersShunned, isShunned, stepsOf } from '../shunned';
import { facingFoes } from '../threat';
import { chebyshev } from '../util';
import { wildernessLevel } from '../wilderness';
import type { SafeSpot } from './safe-spot';
import { RANGED_REACH } from './styles';

/** Tiles to run from the attacker when walking directly away. */
export const FLEE_DISTANCE = 14;
/** The most destinations fleeDestinations offers: the safe spot and five directions. */
export const FLEE_WAYS = 6;
/** Walk tolerance at a flee destination. */
export const FLEE_TOLERANCE = 2;
/** A remembered safe spot closer than this (tiles) is no place to run to. */
const MIN_SAFE_SPOT_DISTANCE = 6;
/** A remembered safe spot farther than this (tiles) is stale: the directional flee is used instead. */
const MAX_SAFE_SPOT_DISTANCE = FLEE_DISTANCE * 2;

export type Point = { x: number; z: number };

const tileOf = (n: BotWorldState['nearbyNpcs'][number]): Point => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });

/**
 * The NPC to run from: the nearest of those hitting the bot, else (after a recent hit) the nearest within RANGED_REACH
 * that faces a player and is not another's fight (of a poisoned bot, only one of facingFoes), else the one the bot
 * fights. The ranged guess is a heuristic: one facing a player gone from the list looks like one facing the bot.
 */
export function foeOf(s: BotWorldState): Point | null {
    const hitting = attackers(s).sort((a, b) => a.distance - b.distance)[0];
    if (hitting) return tileOf(hitting);
    // A ranged or magic attacker faces the bot from beyond melee reach.
    const shooting = recentlyHit(s)
        ? (poisonedAt(s) === null ? facingPlayer(s) : facingFoes(s))
              .filter(n => n.distance <= RANGED_REACH && !isOthersFight(s, n))
              .sort((a, b) => a.distance - b.distance)[0]
        : undefined;
    if (shooting) return tileOf(shooting);
    const c = s.player?.combat;
    const own = c?.targetType === 'npc' ? s.nearbyNpcs.find(n => n.index === c.targetIndex) : undefined;
    return own ? tileOf(own) : null;
}

/** The nearest NPC that could be attacked: what to get away from in an exposed spot when none shows itself a foe. */
export function nearestAttackable(s: BotWorldState): Point | null {
    const npc = s.nearbyNpcs.filter(n => n.options.includes('Attack')).sort((a, b) => a.distance - b.distance)[0];
    return npc ? tileOf(npc) : null;
}

/**
 * Where to run, best first: the remembered safe spot when it lies away from the foe, then the tile
 * FLEE_DISTANCE directly away from it, then that direction turned by 45, -45, 90 and -90 degrees (a wall or
 * a dead end on the straight line). With no foe in view only the safe spot.
 */
export function fleeDestinations(s: BotWorldState, safe: SafeSpot | null, foe: Point | null = foeOf(s)): Point[] {
    const p = s.player;
    if (!p) return [];
    const here = { x: p.worldX, z: p.worldZ };
    const out: Point[] = [];
    // Never deeper into the Wilderness (walk treats a destination as "tame" only from outside it): outside, drop
    // destinations inside; inside, keep only those with a lower level.
    const hereWild = wildernessLevel(p.level, here.x, here.z);
    const allowed = (d: Point) => {
        const w = wildernessLevel(p.level, d.x, d.z);
        // Nor among worse monsters than the ones it gets away from.
        if (isShunned(p.level, d) && !isShunned(p.level, here)) return false;
        return hereWild === 0 ? w === 0 : w < hereWild;
    };
    const awayX = foe ? here.x - foe.x : 0;
    const awayZ = foe ? here.z - foe.z : 0;
    const safeDistance = safe ? chebyshev(here, safe) : 0;
    if (
        safe &&
        safe.level === p.level &&
        safeDistance >= MIN_SAFE_SPOT_DISTANCE &&
        safeDistance <= MAX_SAFE_SPOT_DISTANCE
    ) {
        // Running to it must not run past the foe.
        const dot = (safe.x - here.x) * awayX + (safe.z - here.z) * awayZ;
        if ((!foe || dot > 0) && allowed(safe)) out.push({ x: safe.x, z: safe.z });
    }
    if (!foe) return out;
    // Standing on the foe's tile: any direction is away.
    const len = Math.hypot(awayX, awayZ);
    const dir = len === 0 ? { x: 1, z: 0 } : { x: awayX / len, z: awayZ / len };
    for (const turn of [0, 45, -45, 90, -90]) {
        const a = (turn * Math.PI) / 180;
        const x = dir.x * Math.cos(a) - dir.z * Math.sin(a);
        const z = dir.x * Math.sin(a) + dir.z * Math.cos(a);
        const d = { x: Math.round(here.x + x * FLEE_DISTANCE), z: Math.round(here.z + z * FLEE_DISTANCE) };
        if (allowed(d)) out.push(d);
    }
    return out;
}

/** A route along `turns` steps into the reach of an NPC that attacks on sight, or nearer to one whose reach the bot is in already. */
function entersReach(s: BotWorldState, turns: readonly Point[], hunters?: Hunters): boolean {
    const here = { x: s.player!.worldX, z: s.player!.worldZ };
    const wild = (t: Point) => wildernessLevel(s.player!.level, t.x, t.z) > 0;
    const near = huntersInView(s, hunters).map(({ npc, reach, spares }) => {
        const at = tileOf(npc);
        const huntsHere = !spares || wild(here);
        return { at, spares, within: huntsHere ? Math.min(reach, chebyshev(here, at) - 1) : reach };
    });
    return [...stepsOf(here, turns)].some(t =>
        near.some(n => chebyshev(t, n.at) <= n.within && (!n.spares || wild(t))),
    );
}

/** The ways out as the ground pathfinder knows them. It takes no tick, and a way it has no route to is asked once. */
export class WaysOut {
    private readonly closed = new Set<string>();

    constructor(private readonly paths: Pathfinder = collisionPaths) {}

    /** The way to `goal` leads from where the bot is now into the reach of what attacks on sight (`entersReach`). */
    leadsToHunter(goal: Point, s: BotWorldState, hunters?: Hunters): boolean {
        const p = s.player;
        if (!p) return false;
        const route = this.paths.findPath({ x: p.worldX, z: p.worldZ, level: p.level }, goal, []);
        return route.success && entersReach(s, route.waypoints, hunters);
    }

    /**
     * The tile to walk for `goal`: itself when the route reaches it, else where the route stops short, if that is still a
     * way off and farther from the foe; null for neither, and for a route that enters shunned ground: there wait worse
     * monsters than the ones it gets away from, and with a tile among them for its destination no walk goes round.
     */
    toward(goal: Point, s: BotWorldState): Point | null {
        const p = s.player;
        const key = `${goal.x},${goal.z}`;
        if (!p || this.closed.has(key)) return null;
        const here = { x: p.worldX, z: p.worldZ };
        const route = this.paths.findPath({ ...here, level: p.level }, goal, []);
        const open = route.success && !entersShunned(p.level, here, route.waypoints);
        const end = open ? route.waypoints.at(-1) : undefined;
        if (end && chebyshev(end, goal) <= FLEE_TOLERANCE) return goal;
        this.closed.add(key);
        const foe = foeOf(s);
        const short =
            end &&
            chebyshev(here, end) >= MIN_SAFE_SPOT_DISTANCE &&
            (!foe || chebyshev(end, foe) > chebyshev(here, foe));
        return short ? { x: end.x, z: end.z } : null;
    }
}
