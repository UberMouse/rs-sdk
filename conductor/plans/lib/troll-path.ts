// The way between Burthorpe and the troll country by the Death Plateau secret path: Tenzing's hut, the stile (2817,3562),
// the path, and the rocks that need Climbing boots. The walker's own way crosses the Thrower Trolls' line at z 3600.
import {
    all,
    any,
    type Cond,
    floor,
    go,
    inBox,
    just,
    lastDone,
    not,
    op,
    posX,
    posZ,
    type Step,
} from '@conductor/plans/lib/quest-steps';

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

const surface = floor(0);
const doneOf = (...names: string[]): Cond => all(just(...names), v => v.last?.status === 'done');
/** The rocks just climbed: the position is a tick stale after a climb. */
export const climbed = (name: string) => doneOf(name, `${name}-b`);

/** West of the ridge, past the stile and below the rocks. */
export const northSide = all(surface, posX.le(2822), posZ.ge(3563), posZ.le(3612));

/** Climb the rocks at `tile`: twice named, as a done phase picked twice in a row ends the plan. */
const rocks = (name: string, tile: [number, number], from: [number, number] | undefined, when: Cond[]): Step[] =>
    [name, `${name}-b`].map(n =>
        op(n, 'Rocks', 'Climb', from && [...from, 1], [...when, not(climbed(name))], {
            on: tile,
            expect: 'step down the other side',
            skip: 8,
        }),
    );

/**
 * North to the foot of the plateau while `going`; the rocks, the stile and the walk to it take their own condition when
 * given. `atHut` steps come before the stile.
 */
export const pathNorth = (
    going: Cond,
    on: { rocks?: Cond; stile?: Cond; toStile?: Cond; atHut?: Step[] } = {},
): Step[] => [
    ...rocks('rocks-1', [2857, 3612], [2857, 3610], [on.rocks ?? going, inBox(2850, Infinity, 3606, 3611, 0)]),
    go('path-forth', { x: 2857, z: 3609 }, [going, northSide, posZ.lt(3606)], {
        tol: 1,
        p: { waypoints: SECRET_PATH.slice(1) },
    }),
    ...(on.atHut ?? []),
    op('stile', 'Stile', 'Climb-over', [2817, 3561, 1], [on.stile ?? going, surface, posX.lt(2830), posZ.lt(3563)]),
    go('to-stile', { x: 2817, z: 3561 }, [on.toStile ?? going, surface, posX.ge(2830), posZ.lt(3580)], {
        tol: 1,
        p: { waypoints: HUT_WAY },
    }),
];

/** South from the plateau to Burthorpe while `going`; `alsoRocks` more places the walk to the rocks starts from. */
export const pathSouth = (going: Cond, alsoRocks?: { if: Cond; skip: number }): Step[] => [
    go('to-burthorpe', { x: 2880, z: 3556 }, [going, surface, posX.lt(2878), posX.gt(2822), posZ.lt(3566)], {
        tol: 2,
        p: { waypoints: HUT_WAY.toReversed() },
    }),
    go(
        'hut-back',
        { x: 2825, z: 3555 },
        [going, surface, posX.le(2822), any(posZ.lt(3563), all(lastDone('stile-back'), posZ.lt(3568)))],
        { tol: 1 },
    ),
    op(
        'stile-back',
        'Stile',
        'Climb-over',
        [2817, 3564, 1],
        [going, not(lastDone('stile-back')), surface, posX.le(2822), posZ.ge(3563), posZ.lt(3568)],
    ),
    go(
        'path-back',
        { x: 2817, z: 3566 },
        [going, surface, posX.le(2890), posZ.ge(3568), any(posZ.le(3611), climbed('rocks-back'))],
        { tol: 1, p: { waypoints: SECRET_PATH.toReversed().slice(1) } },
    ),
    ...rocks('rocks-back', [2857, 3612], [2857, 3613], [going, inBox(2850, 2862, 3612, 3614, 0)]),
    ...rocks('rocks-south', [2834, 3628], undefined, [going, inBox(2826, 2842, 3629, 3633, 0)]),
    go('to-rocks-south', { x: 2834, z: 3629 }, [going, surface, posX.lt(2850), posZ.ge(3634), posZ.lt(3660)], {
        tol: 1,
    }),
    go(
        'to-rocks-back',
        { x: 2857, z: 3613 },
        [
            going,
            surface,
            any(
                all(posX.lt(2870), posZ.ge(3614), any(posZ.lt(3628), all(climbed('rocks-south'), posZ.lt(3634)))),
                ...(alsoRocks ? [alsoRocks.if] : []),
            ),
        ],
        { tol: 1, ...(alsoRocks && { skip: alsoRocks.skip }) },
    ),
];
