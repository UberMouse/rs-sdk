// The tiles of the Death Plateau secret path, as waypoints that stay 7+ tiles from every troll spawn.

/** From the stile (2817,3562) to the foot of the rocks (2857,3612). */
export const SECRET_PATH = [
    [2817, 3566],
    [2817, 3578],
    [2817, 3584],
    [2821, 3589],
    [2827, 3591],
    [2831, 3597],
    [2836, 3601],
    [2842, 3605],
    [2847, 3608],
    [2853, 3609],
    [2857, 3609],
].map(([x, z]) => ({ x: x!, z: z! }));
/** From Burthorpe's north gate round the ridge to the hut. */
export const HUT_WAY = [
    { x: 2857, z: 3576 },
    { x: 2833, z: 3583 },
    { x: 2833, z: 3567 },
];
