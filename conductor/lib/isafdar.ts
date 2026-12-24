// Isafdar, the elven forest: its stretches of open wood and what joins them, dense forest, logs, leaf pits, stick traps
// and tripwires (server/content/scripts/quests/quest_regicide/scripts/quest_regicide.rs2, regicide_zones.rs2). Pure data.
import { type Crossing, ground } from './crossing-ways';
import type { Tile } from './connectors';

const tile = (x: number, z: number): Tile => ({ level: 0, x, z });
/** Both ways over a crossing whose ends are `a` and `b`. */
const both = (
    loc: string,
    on: readonly [number, number],
    does: string,
    ticks: number,
    a: Tile,
    b: Tile,
): Crossing[] => [
    { loc, on, does, ticks, from: a, to: b },
    { loc, on, does, ticks, from: b, to: a },
];

// --- dense forest: no roll, Agility 56, and the quest at `regicide_spoken_tracker2` ---
const DENSE_TICKS = 5;
/** Each gap by its kind (cross_over1..3) and the axis it is crossed along. Two more lie on the way into the Tyras camp. */
const DENSE: readonly (readonly [kind: 1 | 2 | 3, x: number, z: number, along: 'x' | 'z'])[] = [
    [3, 2165, 3189, 'x'],
    [3, 2173, 3156, 'z'],
    [3, 2187, 3166, 'z'],
    [3, 2216, 3161, 'z'],
    [3, 2216, 3167, 'z'],
    [3, 2238, 3148, 'x'],
    [3, 2230, 3218, 'x'],
    [3, 2234, 3248, 'x'],
    [3, 2236, 3218, 'x'],
    [3, 2269, 3191, 'x'],
    [3, 2278, 3229, 'z'],
    [3, 2302, 3220, 'z'],
    [2, 2216, 3164, 'z'],
    [2, 2235, 3148, 'x'],
    [2, 2227, 3218, 'x'],
    [2, 2231, 3248, 'x'],
    [2, 2266, 3191, 'x'],
    [2, 2278, 3223, 'z'],
    [2, 2302, 3217, 'z'],
    [2, 2302, 3223, 'z'],
    [1, 2232, 3148, 'x'],
    [1, 2233, 3218, 'x'],
    [1, 2237, 3248, 'x'],
    [1, 2272, 3191, 'x'],
    [1, 2278, 3226, 'z'],
    [1, 2302, 3214, 'z'],
];
const dense = (loc: string, x: number, z: number, along: 'x' | 'z'): Crossing[] =>
    along === 'x'
        ? both(loc, [x, z], 'Enter', DENSE_TICKS, tile(x - 1, z + 1), tile(x + 2, z + 1))
        : both(loc, [x, z], 'Enter', DENSE_TICKS, tile(x + 1, z - 1), tile(x + 1, z + 2));

// --- what an Agility roll decides; the ticks count a failure's damage as the food it takes ---
/** Leaves over a pit: 96 in 100 at Agility 60, else 15 damage and a climb. */
const PIT_TICKS = 5;
/** Sticks on a spring: 41 in 100 at Agility 60; a miss only turns the bot back, or springs it for 8 damage. */
const SPRING_TICKS = 20;
/** A tripwire: 41 in 100 at Agility 60, else two arrows of 5 and poison that starts at 10. */
const WIRE_TICKS = 30;
const LOG_TICKS = 7;

const PITS = [
    [2209, 3203],
    [2274, 3174],
    [2267, 3203],
    [2277, 3262],
] as const;
/** From two tiles before the middle to two tiles past it. */
const pit = ([x, z]: readonly [number, number]): Crossing[] => [
    {
        loc: 'regicide_pitfall_side',
        on: [x - 1, z],
        does: 'Jump',
        ticks: PIT_TICKS,
        from: tile(x - 2, z),
        to: tile(x + 2, z),
    },
    {
        loc: 'regicide_pitfall_side',
        on: [x + 1, z],
        does: 'Jump',
        ticks: PIT_TICKS,
        from: tile(x + 2, z),
        to: tile(x - 2, z),
    },
    {
        loc: 'regicide_pitfall_side',
        on: [x, z - 1],
        does: 'Jump',
        ticks: PIT_TICKS,
        from: tile(x, z - 2),
        to: tile(x, z + 2),
    },
    {
        loc: 'regicide_pitfall_side',
        on: [x, z + 1],
        does: 'Jump',
        ticks: PIT_TICKS,
        from: tile(x, z + 2),
        to: tile(x, z - 2),
    },
];

/** Tripwires: the tile, and the axis they are stepped over along. */
const WIRES = [
    [2215, 3154, 'z'],
    [2220, 3153, 'z'],
    [2251, 3168, 'x'],
    [2285, 3188, 'x'],
    [2294, 3243, 'z'],
] as const;
/** Stick traps: the tile, the axis, and the two tiles that spring them. */
const SPRINGS = [
    [2200, 3169, 'x', 0],
    [2235, 3181, 'x', 1],
    [2181, 3209, 'z', 1],
    [2275, 3163, 'x', 0],
    [2257, 3227, 'x', 0],
    [2295, 3214, 'z', 0],
] as const;

/** Tiles that spring a trap underfoot: a walk keeps off them. */
const TRAPPED = new Set([
    ...PITS.flatMap(([x, z]) => [-1, 0, 1].flatMap(dx => [-1, 0, 1].map(dz => `${x + dx},${z + dz}`))),
    ...WIRES.flatMap(([x, z]) => [`${x},${z}`, `${x},${z + 1}`, `${x + 1},${z}`]),
    ...SPRINGS.flatMap(([x, z, along, past]) =>
        [past, past + 1].map(n => (along === 'x' ? `${x + n},${z}` : `${x},${z + n}`)),
    ),
]);
export const trapped = (t: Tile): boolean => t.level === 0 && TRAPPED.has(`${t.x},${t.z}`);

const CROSSINGS: readonly Crossing[] = [
    ...DENSE.flatMap(([kind, x, z, along]) => dense(`regicide_cross_over${kind}`, x, z, along)),
    ...dense('regicide_cross_over1_tyras_camp', 2187, 3163, 'z'),
    ...dense('regicide_cross_over2_tyras_camp', 2187, 3169, 'z'),
    {
        loc: 'regicide_logbalance1_start',
        on: [2197, 3237],
        does: 'Cross',
        ticks: LOG_TICKS,
        from: tile(2196, 3237),
        to: tile(2202, 3237),
    },
    {
        loc: 'regicide_logbalance1_start',
        on: [2201, 3237],
        does: 'Cross',
        ticks: LOG_TICKS,
        from: tile(2202, 3237),
        to: tile(2196, 3237),
    },
    {
        loc: 'regicide_logbalance2_start',
        on: [2259, 3250],
        does: 'Cross',
        ticks: LOG_TICKS,
        from: tile(2258, 3250),
        to: tile(2264, 3250),
    },
    {
        loc: 'regicide_logbalance2_start',
        on: [2263, 3250],
        does: 'Cross',
        ticks: LOG_TICKS,
        from: tile(2264, 3250),
        to: tile(2258, 3250),
    },
    {
        loc: 'regicide_logbalance3_start',
        on: [2290, 3233],
        does: 'Cross',
        ticks: LOG_TICKS,
        from: tile(2290, 3232),
        to: tile(2290, 3239),
    },
    {
        loc: 'regicide_logbalance3_start',
        on: [2290, 3238],
        does: 'Cross',
        ticks: LOG_TICKS,
        from: tile(2290, 3239),
        to: tile(2290, 3232),
    },
    ...PITS.flatMap(pit),
    ...WIRES.flatMap(([x, z, along]) =>
        along === 'x'
            ? both('regicide_trap_tripwire', [x, z], 'Step-over', WIRE_TICKS, tile(x - 1, z), tile(x + 2, z))
            : both('regicide_trap_tripwire', [x, z], 'Step-over', WIRE_TICKS, tile(x, z - 1), tile(x, z + 2)),
    ),
    ...SPRINGS.flatMap(([x, z, along]) =>
        along === 'x'
            ? both('regicide_trap_woodspring', [x, z], 'Pass', SPRING_TICKS, tile(x - 1, z), tile(x + 3, z))
            : both('regicide_trap_woodspring', [x, z], 'Pass', SPRING_TICKS, tile(x, z - 1), tile(x, z + 3)),
    ),
];

export const inIsafdar = (t: Tile): boolean =>
    t.level === 0 && t.x >= 2120 && t.x <= 2400 && t.z >= 3090 && t.z <= 3345;

export const FOREST = ground(inIsafdar, CROSSINGS, trapped);

/** The gaps in the dense forest, which the tracker's second talk opens. */
export const isDense = (c: Crossing): boolean => c.does === 'Enter';

// --- the pits under the leaves: which side the bot climbs out on hangs on the tile it fell on ---
/** The two halves of each pit, along the axis that decides, and where each comes out. */
const PIT_HALVES: readonly { x: readonly [number, number]; z: readonly [number, number]; to: Tile }[] = [
    { x: [2354, 2355], z: [9656, 9656], to: tile(2267, 3201) },
    { x: [2354, 2355], z: [9657, 9657], to: tile(2267, 3205) },
    { x: [2354, 2354], z: [9643, 9644], to: tile(2275, 3262) },
    { x: [2355, 2355], z: [9643, 9644], to: tile(2279, 3262) },
    { x: [2313, 2314], z: [9656, 9656], to: tile(2209, 3201) },
    { x: [2313, 2314], z: [9657, 9657], to: tile(2209, 3205) },
    { x: [2336, 2337], z: [9656, 9656], to: tile(2274, 3172) },
    { x: [2336, 2337], z: [9657, 9657], to: tile(2274, 3176) },
];
/** Where the bot comes out that climbs from `t`, the hand holds on its own tile; undefined when it is in no pit. */
export const pitExit = (t: Tile): Tile | undefined =>
    t.level === 0
        ? PIT_HALVES.find(({ x, z }) => t.x >= x[0] && t.x <= x[1] && t.z >= z[0] && t.z <= z[1])?.to
        : undefined;
/** Whether a trap lies in the box of `a` and `b`, or within `margin` tiles of it: the client's own route may go over it. */
export const trapBetween = (a: Tile, b: Tile, margin: number): boolean => {
    for (let x = Math.min(a.x, b.x) - margin; x <= Math.max(a.x, b.x) + margin; x++)
        for (let z = Math.min(a.z, b.z) - margin; z <= Math.max(a.z, b.z) + margin; z++)
            if (trapped(tile(x, z))) return true;
    return false;
};
