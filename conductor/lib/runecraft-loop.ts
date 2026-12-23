// The geography of the teleport Runecraft loop (tasks/runecraft-loop.ts): a wizard's essence mine teleport, a Falador
// Teleport cast inside the mine, a run to the altar's ruins, and a teleport back cast inside the temple. Air and body go by
// Wizard Cromperty and Ardougne; law by Aubury and Varrock, with a bank stop each way for the pickaxe and the ship to Entrana.
// Tiles are on the shortest run over sdk/collision-data.json. Why this loop: wiki/skills/runecraft.md.
import { type TeleportSpell, TELEPORTS } from '../actions/teleport';
import { ALTARS } from './runecraft';

interface Tile {
    x: number;
    z: number;
}

/** The spell out of the mine toward the altar, and the one out of the temple toward Wizard Cromperty. */
export const OUT_SPELL = TELEPORTS.falador;
export const BACK_SPELL = TELEPORTS.ardougne;

/** What the casts of `spells` spend together, one entry a rune. */
const sumRunes = (...spells: TeleportSpell[]): TeleportSpell['runes'] =>
    spells
        .flatMap(s => s.runes)
        .reduce<TeleportSpell['runes']>((sum, r) => {
            const had = sum.find(o => o.name === r.name);
            return had ? sum.map(o => (o === had ? { ...o, count: o.count + r.count } : o)) : [...sum, r];
        }, []);

/** What one air or body trip's two casts spend. */
export const TRIP_RUNES = sumRunes(OUT_SPELL, BACK_SPELL);

/** A wizard who teleports to the essence mine: the way to him, and the tiles of the doors on it. */
export interface MineWizard {
    label: string;
    name: RegExp;
    hops: readonly Tile[];
    door: readonly Tile[];
}

/** Wizard Cromperty in East Ardougne, and the double door of his house on the way from the Ardougne Teleport landing. */
export const CROMPERTY: MineWizard = {
    label: 'Wizard Cromperty',
    name: /^wizard cromperty$/i,
    hops: [
        { x: 2669, z: 3306 },
        { x: 2676, z: 3313 },
        { x: 2677, z: 3324 },
    ],
    door: [
        { x: 2678, z: 3324 },
        { x: 2678, z: 3325 },
    ],
};

/** Aubury in Varrock, on the way from the Varrock East bank: out by its north door and round to the shop's south side. */
export const AUBURY: MineWizard = {
    label: 'Aubury',
    name: /^aubury$/i,
    hops: [
        { x: 3254, z: 3428 },
        { x: 3260, z: 3426 },
        { x: 3260, z: 3410 },
        { x: 3256, z: 3399 },
        { x: 3253, z: 3399 },
    ],
    door: [],
};

/** How a trip to an altar goes, besides the run to its ruins. */
export interface LoopRoute {
    back: TeleportSpell;
    wizard: MineWizard;
    /** What a trip's two casts spend. */
    runes: TeleportSpell['runes'];
}
const BY_CROMPERTY: LoopRoute = { back: BACK_SPELL, wizard: CROMPERTY, runes: TRIP_RUNES };

/** The altars a run from the Falador Teleport landing reaches: `ruinsId` is the ruins loc (loc.pack), `hops` the way there (from the Entrana dock for law), which a corner a tile off lengthens on every trip. */
export const LOOP_ALTARS = {
    air: {
        ...ALTARS.air,
        ...BY_CROMPERTY,
        ruinsId: 2452,
        rune: 'Air rune',
        hops: [
            { x: 2981, z: 3379 },
            { x: 2996, z: 3364 },
            { x: 3006, z: 3349 },
            { x: 3006, z: 3333 },
            { x: 3001, z: 3317 },
            { x: 2994, z: 3302 },
        ],
    },
    body: {
        ...ALTARS.body,
        ...BY_CROMPERTY,
        ruinsId: 2457,
        rune: 'Body rune',
        hops: [
            { x: 2965, z: 3395 },
            { x: 2976, z: 3411 },
            { x: 2987, z: 3425 },
            { x: 2995, z: 3433 },
            { x: 3012, z: 3433 },
            { x: 3031, z: 3446 },
            { x: 3044, z: 3446 },
        ],
    },
    // runecraft.dbrow [runecraft_law]: enter_coord 0_38_75_32_19.
    law: {
        talisman: 'Law talisman',
        level: 54,
        square: 38,
        ruins: { x: 2857, z: 3380 },
        back: TELEPORTS.varrock,
        wizard: AUBURY,
        runes: sumRunes(OUT_SPELL, TELEPORTS.varrock),
        ruinsId: 2459,
        rune: 'Law rune',
        hops: [
            { x: 2847, z: 3336 },
            { x: 2859, z: 3341 },
            { x: 2859, z: 3356 },
            { x: 2858, z: 3372 },
        ],
    },
} as const satisfies Record<
    string,
    LoopRoute & {
        talisman: string;
        level: number;
        square: number;
        ruins: Tile;
        ruinsId: number;
        rune: string;
        hops: readonly Tile[];
    }
>;
export type LoopAltar = keyof typeof LOOP_ALTARS;
export const LOOP_ALTAR_NAMES = Object.keys(LOOP_ALTARS) as [LoopAltar, ...LoopAltar[]];

/** A bank a law trip stops at: a booth (bankbooth, id 2213) and the way to it from the teleport's landing. */
export interface BankStop {
    label: string;
    landing: Tile;
    booth: Tile;
    hops: readonly Tile[];
}
export const BANK_BOOTH_ID = 2213;

/** Varrock East: the talisman goes in and the pickaxe comes out. */
export const VARROCK_STOP: BankStop = {
    label: 'the Varrock East bank',
    landing: TELEPORTS.varrock.dest,
    booth: { x: 3253, z: 3419 },
    hops: [
        { x: 3228, z: 3427 },
        { x: 3240, z: 3428 },
        { x: 3253, z: 3427 },
        { x: 3253, z: 3421 },
    ],
};

/** Falador East, on the way to Port Sarim: the pickaxe goes in, as the monk of Entrana refuses it, and the talisman comes out. */
export const FALADOR_STOP: BankStop = {
    label: 'the Falador East bank',
    landing: OUT_SPELL.dest,
    booth: { x: 3013, z: 3354 },
    hops: [
        { x: 2982, z: 3378 },
        { x: 2996, z: 3367 },
        { x: 3006, z: 3365 },
        { x: 3012, z: 3358 },
    ],
};

/** The way from the Falador East bank to the monks of Entrana on the Port Sarim dock. */
export const TO_MONKS: readonly Tile[] = [
    { x: 3010, z: 3359 },
    { x: 3008, z: 3355 },
    { x: 3008, z: 3337 },
    { x: 3008, z: 3318 },
    { x: 3007, z: 3302 },
    { x: 3007, z: 3286 },
    { x: 3019, z: 3274 },
    { x: 3031, z: 3261 },
    { x: 3040, z: 3248 },
    { x: 3044, z: 3236 },
];
/** The surface within this many tiles of a way's hops is on the way; further off the bot teleports to its start. */
const ON_WAY_TILES = 14;
export const onWay = (at: Tile, tiles: readonly Tile[]): boolean =>
    tiles.some(t => Math.max(Math.abs(t.x - at.x), Math.abs(t.z - at.z)) <= ON_WAY_TILES);
/** A law trip's way from the Falador Teleport's landing to the ship. */
export const SHIP_WAY: readonly Tile[] = [OUT_SPELL.dest, ...FALADOR_STOP.hops, ...TO_MONKS];
export const ENTRANA_MONK = /^monk of entrana$/i;

/** The gangplank down from the ship at Entrana (ship_from_entrana_off), on its deck, level 1. */
export const GANGPLANK = { x: 2834, z: 3333, id: 2415 } as const;

/** Entrana with the ship at its dock. */
export const onEntrana = (at: Tile): boolean => at.x >= 2795 && at.x <= 2880 && at.z >= 3325 && at.z <= 3405;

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
