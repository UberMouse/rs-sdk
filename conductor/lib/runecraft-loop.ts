// The geography of the teleport Runecraft loop (tasks/runecraft-loop.ts): Wizard Cromperty's essence mine teleport, a
// Falador Teleport cast inside the mine, a run to the altar's ruins, and an Ardougne Teleport cast inside the temple.
// Tiles are on the shortest run over sdk/collision-data.json. Why this loop: wiki/skills/runecraft.md.
import { type TeleportSpell, TELEPORTS } from '../actions/teleport';
import { ALTARS } from './runecraft';

interface Tile {
    x: number;
    z: number;
}

/** The altars a run from the Falador Teleport landing reaches: `ruinsId` is the ruins loc (loc.pack), `hops` the way there. */
export const LOOP_ALTARS = {
    air: {
        ...ALTARS.air,
        ruinsId: 2452,
        rune: 'Air rune',
        hops: [
            { x: 2981, z: 3379 },
            { x: 2996, z: 3364 },
            { x: 3006, z: 3349 },
            { x: 3006, z: 3333 },
            { x: 3001, z: 3317 },
            { x: 2989, z: 3302 },
        ],
    },
    body: {
        ...ALTARS.body,
        ruinsId: 2457,
        rune: 'Body rune',
        hops: [
            { x: 2965, z: 3395 },
            { x: 2977, z: 3411 },
            { x: 2988, z: 3427 },
            { x: 2996, z: 3433 },
            { x: 3012, z: 3433 },
            { x: 3028, z: 3434 },
            { x: 3044, z: 3446 },
        ],
    },
} as const satisfies Record<
    string,
    (typeof ALTARS)[keyof typeof ALTARS] & { ruinsId: number; rune: string; hops: Tile[] }
>;
export type LoopAltar = keyof typeof LOOP_ALTARS;
export const LOOP_ALTAR_NAMES = Object.keys(LOOP_ALTARS) as [LoopAltar, ...LoopAltar[]];

/** The spell out of the mine toward the altar, and the one out of the temple toward the wizard. */
export const OUT_SPELL = TELEPORTS.falador;
export const BACK_SPELL = TELEPORTS.ardougne;

/** What one trip's two casts spend, one entry a rune. */
export const TRIP_RUNES: TeleportSpell['runes'] = [...OUT_SPELL.runes, ...BACK_SPELL.runes].reduce<
    TeleportSpell['runes']
>((sum, r) => {
    const had = sum.find(o => o.name === r.name);
    return had ? sum.map(o => (o === had ? { ...o, count: o.count + r.count } : o)) : [...sum, r];
}, []);

/** Wizard Cromperty in East Ardougne, and the double door of his house on the way from the Ardougne Teleport landing. */
export const CROMPERTY = {
    name: /^wizard cromperty$/i,
    x: 2683,
    z: 3324,
    hops: [
        { x: 2669, z: 3306 },
        { x: 2676, z: 3313 },
        { x: 2677, z: 3324 },
    ],
    door: [
        { x: 2678, z: 3324 },
        { x: 2678, z: 3325 },
    ],
} as const;

/** The mine's rocks are 5x5 locs with these south-west tiles (ESSENCE_ROCK_SPOTS). */
export const ESSENCE_ROCK_ID = 2491;
const ROCK_SIZE = 5;

/** Tiles from `p` to the rock's span starting at `lo`, on one axis; 0 inside it. */
const offRock = (p: number, lo: number) => Math.max(lo - p, 0, p - (lo + ROCK_SIZE - 1));

/**
 * Tiles from (x, z) to the edge of the rock with south-west tile `rock`. The rock nearest by this is also the nearest to
 * walk to from each of the 22 `essence_mine_teleports` landings (breadth-first search over the collision data).
 */
export function tilesToRock(at: Tile, rock: Tile): number {
    return Math.max(offRock(at.x, rock.x), offRock(at.z, rock.z));
}
