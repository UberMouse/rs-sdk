// Sheep Herder (server/content/scripts/quests/quest_sheepherder). Four sick sheep north of Ardougne, each prodded one
// tile at a time to the gate of Farmer Brumty's pen, fed poison there and burned. A sheep that jumps the gate lives in the
// pen for 150 ticks, so each is seen through to the furnace before the next is fetched. The sheep are everyone's: one in
// the pen will do whoever brought it, and one that is gone is fetched again from where the next one stands.
// The three things off the ground are untradeable: the prod from its one spawn tile, and the bones laid for the player alone.
import { phase, type PlanView } from '@conductor/lib/plan';
import { fishLeft, healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import { few } from '@conductor/plans/lib/few';
import { topUp } from '@conductor/plans/lib/phases';
import { free, heldId } from '@conductor/plans/lib/quest-facts';
import {
    all,
    any,
    bank,
    begun,
    type Cond,
    did,
    get,
    give,
    go,
    inBox,
    inv,
    just,
    not,
    op,
    questSteps,
    raw,
    readJournal,
    stage,
    staged,
    type Step,
    talk,
    use,
    wear,
    who,
    worn,
    written,
} from '@conductor/plans/lib/quest-steps';
import herd from '@conductor/tasks/herd';

const ID = 'sheepherder';
const SUIT = ['Plague jacket', 'Plague trousers'];
const PROD = 'Prod';
const FEED = 'Feed';
const halgrive = who('Councillor Halgrive', [2617, 3299, 3, 0]);
const orbon = who('Doctor Orbon', [2614, 3306, 3, 0]);

type Tile = { x: number; z: number };
interface Sheep {
    n: number;
    /** The journal's word for it. */
    nth: string;
    bones: number;
    /** Where the three of its kind are, and the corners its way to the gate turns at. */
    home: Tile;
    route: [Tile, ...Tile[]];
}
const GATE: Tile = { x: 2594, z: 3363 };
/** Just before it: a sheep that comes down a column off is set right here, for beside the gate the fence holds it. */
const LANE: Tile = { x: 2594, z: 3366 };
/** The farthest first. The ways run along clear rows: the second's is the one under the house at (2616..2619, 3368..3371), off which it cannot be pushed south,
 * and the first's starts at the only open column in the wall behind them. */
const FLOCK: Sheep[] = [
    { n: 3, nth: 'third', bones: 282, home: { x: 2561, z: 3389 }, route: [{ x: 2594, z: 3390 }, LANE, GATE] },
    { n: 4, nth: 'fourth', bones: 283, home: { x: 2611, z: 3391 }, route: [{ x: 2594, z: 3391 }, LANE, GATE] },
    {
        n: 2,
        nth: 'second',
        bones: 281,
        home: { x: 2622, z: 3367 },
        route: [{ x: 2594, z: 3367 }, LANE, GATE],
    },
    {
        n: 1,
        nth: 'first',
        bones: 280,
        home: { x: 2613, z: 3342 },
        route: [{ x: 2613, z: 3366 }, LANE, GATE],
    },
];
const PEN = { minX: 2595, maxX: 2609, minZ: 3351, maxZ: 3364 };
const inPen = ({ x, z }: Tile) => x >= PEN.minX && x <= PEN.maxX && z >= PEN.minZ && z <= PEN.maxZ;

const says = (re: RegExp) => written(ID, re);
const penned = inBox(PEN.minX, PEN.maxX, PEN.minZ, PEN.maxZ, 0);
const wearsAll = all(worn(/^Plague jacket$/i), worn(/^Plague trousers$/i));
const hasSuit = all(...SUIT.map(i => any(i, worn(new RegExp(`^${i}$`, 'i')))));
const hasProd = any(PROD, worn(/^Prod$/i));

const nameOf = ({ n }: Sheep) => `Diseased sheep ${n}`;
const copies = (v: PlanView, s: Sheep) => v.state.nearbyNpcs.filter(n => n.name === nameOf(s));
const burned = ({ n, nth }: Sheep) =>
    any(
        did(`burn-${n}`).some,
        says(new RegExp(`killed the ${nth} sheep and incinerated`, 'i')),
        says(/return to Councillor Halgrive to collect/i),
    );
const allBurned = all(...FLOCK.map(burned));
const inside =
    (s: Sheep): Cond =>
    v =>
        copies(v, s).some(inPen);
const outside =
    (s: Sheep): Cond =>
    v =>
        copies(v, s).some(n => !inPen(n));
const bonesLie =
    ({ bones }: Sheep): Cond =>
    v =>
        v.state.groundItems.some(g => g.id === bones && g.origin === 'own' && inPen(g));

const clamp = (a: number, b: number, x: number) => Math.min(Math.max(x, Math.min(a, b)), Math.max(a, b));
/**
 * The way of a sheep from where it stands: straight onto the nearest side of its route, the later of two as near, and on
 * over the corners after it. They wander, and beside the way there are trees and fences to be stuck behind.
 */
export function wayFrom({ home, route }: Pick<Sheep, 'home' | 'route'>, at: Tile): [Tile, ...Tile[]] {
    const sides = route.map((to, i) => {
        const from = route[i - 1] ?? home;
        const on = { x: clamp(from.x, to.x, at.x), z: clamp(from.z, to.z, at.z) };
        return { i, on, off: Math.max(Math.abs(on.x - at.x), Math.abs(on.z - at.z)) };
    });
    const { i, on, off } = sides.reduce((a, b) => (b.off <= a.off ? b : a));
    const ahead = route.slice(i) as [Tile, ...Tile[]];
    return off > 0 ? [on, ...ahead] : ahead;
}
const drive = (s: Sheep): Step =>
    raw(c =>
        phase(
            herd,
            v => {
                const loose = copies(v, s)
                    .filter(n => !inPen(n))
                    .toSorted((a, b) => a.distance - b.distance)[0];
                return {
                    name: `^${nameOf(s)}$`,
                    ...(loose && { from: { x: loose.x, z: loose.z } }),
                    route: wayFrom(s, loose ?? s.home),
                    stop: PEN,
                    goneIsDone: true,
                };
            },
            { name: `herd-${s.n}`, when: staged(c, outside(s)), onFail: 'retry', maxFails: 8 },
        ),
    );

/** In the pen: whichever sheep is there, its bones, the furnace. */
const inThePen = (s: Sheep): Step =>
    stage(
        not(burned(s)),
        use(`burn-${s.n}`, { id: s.bones, name: 'Bones' }, 'Furnace', [2603, 3361, 3], [heldId(s.bones), penned], {
            expect: 'burn to dust',
        }),
        // They lie half as long as other loot, so before anything else.
        get(
            `bones-${s.n}`,
            [2602, 3358, 9],
            [{ item: 'Bones', id: s.bones, own: true }],
            [penned, not(heldId(s.bones)), any(bonesLie(s), just(`feed-${s.n}`))],
            { wait: 12, skip: 6 },
        ),
        give(`feed-${s.n}`, nameOf(s), FEED, undefined, [penned, FEED, not(heldId(s.bones)), inside(s)]),
    );
const wanted = any(...FLOCK.map(s => all(not(burned(s)), any(heldId(s.bones), bonesLie(s), all(FEED, inside(s))))));

export default questSteps(ID, {
    name: 'sheep-herder',
    description:
        "Sheep Herder from Ardougne: Councillor Halgrive's feed, Doctor Orbon's suit (100 coins), the prod in Brumty's pen, then each of the four sheep herded to the pen, fed and burned, the farthest first.",
    fails: { retry: 5 },
    maxIdlePhases: 16,
    healAtBank: healsAfterDeath([fishLeft(1, 2)]),
    flags: {
        suit: hasSuit,
        prod: hasProd,
        ...Object.fromEntries(FLOCK.map(s => [`burned${s.n}`, burned(s)])),
        ...Object.fromEntries(FLOCK.map(s => [`bones${s.n}`, heldId(s.bones)])),
    },
    steps: [
        raw(toHeal),
        readJournal(ID, 'halgrive-start'),
        // The pack put away, for the suit takes the place of what is worn. A prod already owned is never taken twice.
        bank(
            'kit',
            { x: 2655, z: 3283, radius: 4 },
            v =>
                few(v, [...SUIT, PROD, FEED, 'Coins'], {}, [
                    topUp('Coins', 200),
                    ...[...SUIT, PROD, FEED].map(i => topUp(i, 1)),
                    // By id: ordinary Bones share the name, and all of them go to the bank.
                    ...FLOCK.filter(x => !burned(x)(v)).map(x => ({
                        item: 'Bones',
                        count: 1,
                        upTo: true,
                        ids: [x.bones],
                    })),
                ]),
            [
                did('kit').lt(3),
                not(allBurned),
                any(
                    all(did('kit').none, not(all(hasSuit, hasProd))),
                    all(not(hasSuit), inv('Coins').lt(100)),
                    // no slot for the bones, which a full pack leaves lying
                    free.none,
                ),
            ],
            { retry: 3, optionalItems: [...SUIT, PROD, FEED] },
        ),
        talk('halgrive-start', halgrive, not(begun(ID)), { ch: ["What's wrong", 'I can do that'] }),
        stage(
            [begun(ID), not(allBurned)],
            talk('halgrive-feed', halgrive, `!${FEED}`),
            talk('orbon', orbon, not(hasSuit), { ch: ["I'll take it"] }),
            wear('suit', SUIT, [hasSuit, not(wearsAll)]),
        ),
        stage(
            [begun(ID), not(allBurned), wearsAll, FEED],
            op('gate-in', 'Gate', 'Open', [2592, 3362, 1, 0], [not(penned), any(not(hasProd), wanted)]),
            get('prod', [2604, 3357, 3], [{ item: PROD, tiles: [{ x: 2604, z: 3357 }] }], [penned, not(hasProd)], {
                wait: 300,
            }),
            wear('wield', [PROD], [PROD, not(worn(/^Prod$/i))]),
            ...FLOCK.map(inThePen),
            ...FLOCK.map((s, i) =>
                stage(
                    [not(burned(s)), ...FLOCK.slice(0, i).map(burned), worn(/^Prod$/i)],
                    drive(s),
                    go(`to-${s.n}`, { ...s.home, level: 0 }, not(outside(s)), { tol: 6 }),
                ),
            ),
        ),
        talk('halgrive-end', halgrive, [begun(ID), allBurned]),
    ],
});
