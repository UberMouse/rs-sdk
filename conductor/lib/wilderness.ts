// The Wilderness, on the surface and in the Edgeville dungeon, which tasks stay out of unless they opt in with `allowWilderness` (travel, interact, agility, combat): PvP, and death drops
// items. The guard that ends a run there (lib/interrupts.ts), the area and shop refusals and the walk
// op's route check share these boxes.
import type { BotWorldState, NearbyPlayer } from '../../sdk/types';

/**
 * Wilderness boxes (plane 0), from wilderness_zones.dbrow: x 2944..3391; z 3520..6399 on the surface, and
 * z >= 9920 underground (the Edgeville dungeon, drawn at z + 6400). The rest of the underground map is not
 * the Wilderness: the Dwarven Mine under Falador is at z 9776..9860.
 */
const WILDERNESS_MIN_X = 2944;
const WILDERNESS_MAX_X = 3391;

/** The Wilderness z bands [lo, hi], inclusive: the surface, then the Edgeville dungeon. */
const Z_BANDS = [
    [3520, 6399],
    [9920, Infinity],
] as const;

/** The z is in a Wilderness band, on the surface or underground. */
const isWildernessZ = (z: number) => Z_BANDS.some(([lo, hi]) => z >= lo && z <= hi);

/** The z range [lo, hi] reaches a Wilderness z. */
const zReaches = (lo: number, hi: number) => Z_BANDS.some(([bLo, bHi]) => hi >= bLo && lo <= bHi);

/** In the Wilderness, on the surface or underground. */
export const isInWilderness = (level: number, worldX: number, worldZ: number): boolean =>
    level === 0 && worldX >= WILDERNESS_MIN_X && worldX <= WILDERNESS_MAX_X && isWildernessZ(worldZ);

/**
 * The Wilderness level at a point on plane 0 (as `isInWilderness`; 0 on any other plane): 0 outside, else
 * (z - the band's first z) / 8 + 1, the server's formula. Teleport spells are refused above level 20.
 */
export function wildernessLevel(level: number, worldX: number, worldZ: number): number {
    if (!isInWilderness(level, worldX, worldZ)) return 0;
    const [lo] = Z_BANDS.find(([bLo, bHi]) => worldZ >= bLo && worldZ <= bHi)!;
    return Math.floor((worldZ - lo) / 8) + 1;
}

/**
 * A player in view who may attack the bot where both stand (pvp_combat.rs2): in the Wilderness, their combat levels no
 * further apart than the lower of the two Wilderness levels.
 */
export function playerCanAttack(s: BotWorldState, o?: NearbyPlayer): boolean {
    const p = s.player;
    const here = p ? wildernessLevel(p.level, p.worldX, p.worldZ) : 0;
    if (!p || here === 0) return false;
    return (o ? [o] : s.nearbyPlayers).some(({ x, z, combatLevel }) => {
        const level = Math.min(here, wildernessLevel(p.level, x, z));
        return level > 0 && Math.abs(combatLevel - p.combatLevel) <= level;
    });
}

/** The bot stands in the Wilderness. */
export const standsInWilderness = (s: BotWorldState): boolean =>
    !!s.player && isInWilderness(s.player.level, s.player.worldX, s.player.worldZ);

/** True when the square of `radius` around (x, z) on plane 0 overlaps the Wilderness. */
export const squareReachesWilderness = (x: number, z: number, radius: number): boolean =>
    x + radius >= WILDERNESS_MIN_X && x - radius <= WILDERNESS_MAX_X && zReaches(z - radius, z + radius);

/** The last z of each band that has map: how far north a walk's border round it (wildernessBorder) runs. */
const BORDER_TOPS = [4095, 10495] as const;
const borders = new Map<string, readonly { x: number; z: number }[]>();

/**
 * The tiles of a line round the Wilderness, `margin` tiles out from it (its south edge and its two sides), on the
 * surface or in the Edgeville dungeon: walled for a route query, no route from outside the line gets inside it.
 */
export function wildernessBorder(underground: boolean, margin: number): readonly { x: number; z: number }[] {
    const key = `${underground},${margin}`;
    let out = borders.get(key);
    if (out) return out;
    const band = underground ? 1 : 0;
    const [x0, x1, z0] = [WILDERNESS_MIN_X - margin, WILDERNESS_MAX_X + margin, Z_BANDS[band][0] - margin];
    const tiles: { x: number; z: number }[] = [];
    for (let x = x0; x <= x1; x++) tiles.push({ x, z: z0 });
    for (let z = z0 + 1; z <= BORDER_TOPS[band]; z++) tiles.push({ x: x0, z }, { x: x1, z });
    borders.set(key, (out = tiles));
    return out;
}

/** Food a Wilderness trip starts with unless `minFood` says otherwise: skeletons and wolves hit on the way. */
export const WILDERNESS_MIN_FOOD = 3;

/**
 * Why a Wilderness run may not start with `food` items held, or null. It needs `minFood` food (at least 1: with
 * none the low-hp guard has nothing to eat). `what` names the run in the message ("a Wilderness trip").
 */
export function wildernessFoodRefusal(food: number, minFood: number, what: string): string | null {
    const needed = Math.max(1, minFood);
    return food < needed ? `${what} needs ${needed} food (minFood), bot has ${food}` : null;
}

/** The deepest Wilderness level a `wilderness` combat run may work in (the Edgeville dungeon's chaos druids are at 1-4). */
export const WILDERNESS_MAX_WORK_LEVEL = 5;
/** The last underground z at or below `WILDERNESS_MAX_WORK_LEVEL`: level n starts at 9920 + 8 (n - 1). */
export const WILDERNESS_MAX_WORK_Z = Z_BANDS[1][0] + 8 * WILDERNESS_MAX_WORK_LEVEL - 1;

/**
 * Why `area` may not be worked with a Wilderness opt-in, or null: it must reach no surface Wilderness and, underground
 * (z >= 9920), nothing deeper than Wilderness level `WILDERNESS_MAX_WORK_LEVEL`.
 */
export function wildernessWorkRefusal(area: { x: number; z: number; radius: number }): string | null {
    const overX = area.x + area.radius >= WILDERNESS_MIN_X && area.x - area.radius <= WILDERNESS_MAX_X;
    const [surfaceLo, surfaceHi] = Z_BANDS[0];
    if (overX && area.z + area.radius >= surfaceLo && area.z - area.radius <= surfaceHi)
        return `area (${area.x},${area.z}) radius ${area.radius} reaches the surface Wilderness; only the underground one is allowed`;
    if (overX && area.z + area.radius > WILDERNESS_MAX_WORK_Z)
        return `area (${area.x},${area.z}) radius ${area.radius} reaches z ${area.z + area.radius}, deeper than Wilderness level ${WILDERNESS_MAX_WORK_LEVEL} (z ${WILDERNESS_MAX_WORK_Z})`;
    return null;
}
