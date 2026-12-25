// The way between Burthorpe and the troll country by the Death Plateau secret path: Tenzing's hut, the stile (2817,3562),
// the path, and the rocks that need Climbing boots. The walker's own way crosses the Thrower Trolls' line at z 3600.
import {
    all,
    any,
    type Cond,
    floor,
    go,
    inBox,
    inv,
    just,
    lastDone,
    not,
    op,
    posX,
    posZ,
    type Step,
    task,
    wear,
} from '@conductor/plans/lib/quest-steps';
import type { PlanView } from '@conductor/lib/plan';
import { HUT_WAY, SECRET_PATH } from '@conductor/plans/lib/secret-path';
import talkTask from '@conductor/tasks/talk';
import { CLIMBING_BOOTS } from '@conductor/plans/lib/named';

const surface = floor(0);
const doneOf = (...names: string[]): Cond => all(just(...names), v => v.last?.status === 'done');
/** The rocks just climbed: the position is a tick stale after a climb. */
export const climbed = (name: string) => doneOf(name, `${name}-b`);

/** West of the ridge, past the stile and below the rocks. */
export const northSide = all(surface, posX.le(2822), posZ.ge(3563), posZ.le(3612));

/** At the foot of the rocks. */
const atRocks = inBox(2850, Infinity, 3607, 3611, 0);
/**
 * The first tile of the hut's side on each row from z 3588 to 3606, where the ridge runs askew beside the secret path (flood fills
 * from (2817, 3566) and (2825, 3555)).
 */
const HUT_FROM = [
    2832, 2833, 2834, 2835, 2835, 2836, 2837, 2837, 2838, 2838, 2839, 2840, 2842, 2844, 2845, 2846, 2848, 2850, 2853,
];
/** On the secret path, from the stile to the foot of the rocks. */
export const onPath: Cond = all(
    surface,
    any(
        northSide,
        all(posZ.ge(3607), posZ.le(3611), posX.ge(2823), posX.le(2875)),
        all(posX.ge(2823), v => v.x < (HUT_FROM[v.z - 3588] ?? 0)),
    ),
);

/** Climb the rocks at `tile`: twice named, as a done phase picked twice in a row ends the plan. */
const rocks = (name: string, tile: [number, number], from: [number, number] | undefined, when: Cond[]): Step[] =>
    [name, `${name}-b`].map(n =>
        op(n, 'Rocks', 'Climb', from && [...from, 1], [...when, not(climbed(name))], {
            on: tile,
            expect: 'step down the other side',
            skip: 8,
        }),
    );

/** The rocks are climbed only in these; a death takes them. */
export const boots: Cond = v => v.held(CLIMBING_BOOTS) > 0;
const hut = inBox(2815, 2822, 3552, 3559, 0);
/** What Tenzing asks for them. */
export const BOOTS_COST = 12;
const atTenzings = inBox(2810, 2829, 3550, 3568, 0);
/** At Tenzing's without his price in pack and bank: nothing leads on from there. For a plan's `lacks`. */
export const noCoinsForBoots = (v: PlanView): string[] =>
    all(atTenzings, not(boots), inv('Coins').lt(BOOTS_COST), b => (b.bank('Coins') ?? BOOTS_COST) < BOOTS_COST)(v)
        ? [`${BOOTS_COST} coins for the Climbing boots`]
        : [];
/** In Tenzing's hut, with 12 coins: he sells the Climbing boots to anyone past Death Plateau. For `atHut` of `pathNorth`. */
export const bootsAtHut = (going: Cond): Step[] => [
    op(
        'hut-door',
        'Door',
        'Open',
        [2824, 3555, 1],
        [going, not(boots), not(lastDone('hut-door')), inBox(2823, 2828, 3550, 3560, 0)],
        { on: [2822, 3555] },
    ),
    // the door open and the bot still before it
    go('into-hut', { x: 2820, z: 3555 }, [going, not(boots), lastDone('hut-door'), inBox(2823, 2828, 3550, 3560, 0)], {
        tol: 1,
    }),
    task(
        'boots-buy',
        talkTask,
        { npc: '^Tenzing$', choices: ['buy some Climbing boots', 'sounds good', 'Nothing, thanks'] },
        [going, hut, not(boots), inv('Coins').ge(BOOTS_COST), v => v.free > 0],
    ),
    wear('boots-wear', [CLIMBING_BOOTS], [going, CLIMBING_BOOTS, surface]),
    go('through-hut', { x: 2817, z: 3561 }, [going, hut, boots], { tol: 1 }),
    // in the yard behind it already
    go('yard-to-hut', { x: 2825, z: 3555 }, [going, not(boots), inBox(2810, 2829, 3560, 3568, 0)], { tol: 1 }),
];
/** South of the ridge, from Burthorpe to the hut: a run cut off there may stand anywhere on it. */
const hutSide = all(
    surface,
    any(posX.ge(2830), all(posX.ge(2824), posZ.ge(3563))),
    any(posZ.lt(3580), all(posX.le(2885), posZ.lt(3607), not(onPath))),
);
/** To the hut's door from anywhere south of it, with no boots. */
export const toHut = (going: Cond): Step =>
    go('to-hut', { x: 2825, z: 3555 }, [going, not(boots), hutSide], {
        tol: 1,
        p: { waypoints: HUT_WAY },
    });

/**
 * North to the foot of the plateau while `going`; the rocks, the stile and the walk to it take their own condition when
 * given. `atHut` steps come before the stile.
 */
export const pathNorth = (
    going: Cond,
    when: { rocks?: Cond; stile?: Cond; toStile?: Cond; atHut?: Step[] } = {},
): Step[] => [
    ...rocks('rocks-1', [2857, 3612], [2857, 3610], [when.rocks ?? going, atRocks]),
    go('path-forth', { x: 2857, z: 3609 }, [going, northSide, posZ.lt(3606)], {
        tol: 1,
        p: { waypoints: SECRET_PATH.slice(1) },
    }),
    // begun again on the path itself: the way on is the only one
    go('path-on', { x: 2857, z: 3609 }, [going, onPath, not(northSide), not(atRocks)], { tol: 1 }),
    ...(when.atHut ?? []),
    op('stile', 'Stile', 'Climb-over', [2817, 3561, 1], [when.stile ?? going, surface, posX.lt(2830), posZ.lt(3563)]),
    go('to-stile', { x: 2817, z: 3561 }, [when.toStile ?? going, hutSide], {
        tol: 1,
        p: { waypoints: HUT_WAY },
    }),
];

/** A constant: the lint reads a literal against every plan importing this module, also one that only goes north. */
const STILE_BACK = 'stile-back';
/** South from the plateau to Burthorpe while `going`. */
export const pathSouth = (going: Cond): Step[] => [
    go('to-burthorpe', { x: 2880, z: 3556 }, [going, surface, posX.lt(2878), posX.gt(2822), posZ.lt(3566)], {
        tol: 2,
        p: { waypoints: HUT_WAY.toReversed() },
    }),
    go(
        'hut-back',
        { x: 2825, z: 3555 },
        [going, surface, posX.le(2822), any(posZ.lt(3563), all(lastDone(STILE_BACK), posZ.lt(3568)))],
        { tol: 1 },
    ),
    op(
        'stile-back',
        'Stile',
        'Climb-over',
        [2817, 3564, 1],
        [going, not(lastDone(STILE_BACK)), surface, posX.le(2822), posZ.ge(3563), posZ.lt(3568)],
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
        [going, surface, posX.lt(2870), posZ.ge(3614), any(posZ.lt(3628), all(climbed('rocks-south'), posZ.lt(3634)))],
        { tol: 1 },
    ),
];
