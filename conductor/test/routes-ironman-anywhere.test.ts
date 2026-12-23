// The Iron Man route's legs begun where the planned order never brings them (test/anywhere.ts): from every island, ship, dungeon
// and upper floor another leg, a stop or a leg put off can leave the bot in. `opening-coins` took the rune shop's first floor for
// a ship's deck on the public server (23 Dec 2026). All of the recorded run's places: tools/leg-starts.ts.
import { expect, test } from 'bun:test';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import wayOut from '../plans/way-out';
import { OWN, type Stranded, stranded } from '../plans/lib/way-out';
import { CONNECTORS, MAX_HOPS } from '../lib/connectors';
import { nearestWay } from '../lib/walk-graph';
import { anywhere, STOPS } from './anywhere';
import { viewOf } from './routes-chain';
import { world, type World } from './world';
import { getDoorAt } from '../../sdk/pathfinding';
import { reachCollision } from '../../wiki/world/collision';
import { STEPS } from '../../wiki/world/reach';
import { routeView } from '../lib/route';

const { def } = await loadRoute('ironman');
const { plans } = await loadRoutePlans(def);
const matrix = anywhere(def, plans);
type At = [x: number, z: number, level?: number];
/** More tiles than any closed-off room here has. */
const ROOM = 6_000;

/** What stays, and why. */
const EXPLAINED: [RegExp, string][] = [
    [
        /\/way-out from 2837,10090,2: requires Prayer points/,
        "the early legs' accounts have not the Hitpoints for the ridge, nor to have got there",
    ],
    [
        /^ghast-(ranged|prayer) from .*: (to-bank: no way|hunt: no Silver sickle)/,
        'from under the mainland ghast-prayer.ts walks to Canifis, not to the barrier first',
    ],
    [/^herblore-to-slayer\/walk-out from 2907,10019,0/, "waits for Eadgar's Ruse, so for the leg that ends there"],
    [/^herblore-99\S* from (2907,10019,0|2837,10090,2)/, "waits for Eadgar's Ruse, so for the leg that ends there"],
    [/^dramen-staff from .*: requires Lost City done/, 'waits for the leg that leaves the bot there'],
    [/^bone-yard-prayer from 3250,3772,0/, "Lost City's staffs: that leg goes on from there itself"],
];

test('every leg starts from every closed-off place and upper floor another leg leaves the bot in', () => {
    const [seen, found] = [new Set<string>(), new Set<string>()];
    let starts = 0;
    for (const a of matrix.accounts()) {
        const stop = STOPS.some(([, ...at]) => at.join() === a.at.join());
        const [x, z, level] = a.at;
        const place = stranded(viewOf(a)) ?? (level > 0 || z > 6400 ? [x >> 7, z >> 7, level].join() : undefined);
        if (!stop && (place === undefined || seen.has(place))) continue;
        if (place !== undefined) seen.add(place);
        for (const leg of matrix.legs) {
            const wrong = matrix.start(leg, a);
            if (wrong !== null) starts++;
            if (wrong) found.add(`${wrong.leg} from ${wrong.from.join(',')}: ${wrong.why}`);
        }
    }
    expect(starts).toBeGreaterThan(2_000);
    expect({
        found: [...found].filter(f => !EXPLAINED.some(([known]) => known.test(f))),
        stale: EXPLAINED.filter(([known]) => ![...found].some(f => known.test(f))).map(([known]) => known.source),
    }).toEqual({ found: [], stale: [] });
}, 180_000);

const viewAt = (x: number, z: number, level = 0, coins = 100) =>
    routeView(
        world()
            .player({ at: { x, z, level }, hp: 40 })
            .skill('Prayer', 1)
            .skill('Magic', 1)
            .inv('Coins', coins, { id: 995 })
            .build(),
        null,
    );

/**
 * Where each way out lets the bot out: played on a test server (WayDrill, 23 Dec 2026). A tile that still read as inside had the
 * bot walk back and open the arena's door from outside.
 */
const OUTSIDE: Record<string, At[]> = {
    wilderness: [[3094, 3518]],
    deck: [
        [2834, 3335],
        [3048, 3234],
        [3029, 3217],
        [2956, 3146],
        [2772, 3234],
        [2683, 3271],
    ],
    'entrana-dungeon': [[3250, 3772]],
    entrana: [[3048, 3231, 1]],
    grail: [[2741, 3235]],
    karamja: [[3032, 3217, 1]],
    'arena-block': [[2584, 3141]],
    'west-ardougne': [[2561, 3307]],
    falls: [[2511, 3463]],
    'zanaris-market': [[3233, 9558]],
    trolls: [[2856, 3611]],
};
/** A tile in each room that walls and doors close off, a place of several rooms with one in each. */
const INSIDE: Partial<Record<Stranded, At[]>> = {
    'arena-block': [
        [2588, 3141],
        [2617, 3168],
        [2618, 3165],
        [2606, 3143],
    ],
    'arena-ring': [[2589, 3154]],
    'arena-cell': [[2598, 3143]],
    'chalice-room': [[2603, 9912]],
    'entrana-dungeon': [[2859, 9735]],
    'zanaris-market': [[3240, 9550]],
    // the pocket below the pass, Dad's arena, the pass, the Stronghold's side
    trolls: [
        [2870, 3623],
        [2912, 3605],
        [2905, 3643],
        [2850, 3665],
    ],
};

/** The tiles a bot comes to from there with every door shut, at most `most`. */
function room([x, z]: At, most: number): At[] {
    const seen = new Map<string, At>([[`${x},${z}`, [x, z]]]);
    for (const [a, b] of seen.values()) {
        if (seen.size >= most) break;
        for (const [dx, dz] of STEPS) {
            const [c, d] = [a + dx, b + dz];
            if (seen.has(`${c},${d}`) || !reachCollision.canStep(0, a, b, dx, dz)) continue;
            const [here, there] = [getDoorAt(0, a, b), getDoorAt(0, c, d)];
            if (shutBy(here, dx, dz) || shutBy(there, -dx, -dz)) continue;
            if (dx && dz && (here || there || getDoorAt(0, c, b) || getDoorAt(0, a, d))) continue;
            seen.set(`${c},${d}`, [c, d]);
        }
    }
    return [...seen.values()];
}
/** Whether that door, on the tile a step leaves or enters, stands on the edge the step crosses. */
const shutBy = (door: ReturnType<typeof getDoorAt>, dx: number, dz: number) =>
    !!door &&
    ((door.angle === 0 && dx === -1) ||
        (door.angle === 1 && dz === 1) ||
        (door.angle === 2 && dx === 1) ||
        (door.angle === 3 && dz === -1));

test('all of a closed-off room reads as its place, and nothing past its door does', () => {
    const wrong: string[] = [];
    for (const [place, tiles] of Object.entries(INSIDE))
        for (const at of tiles) {
            const inside = room(at, ROOM);
            const out = inside.filter(([x, z]) => stranded(viewAt(x, z)) !== place);
            if (inside.length >= ROOM) wrong.push(`${place}: ${at} is no closed room`);
            if (out.length) wrong.push(`${place}: ${out.length} of ${inside.length} read outside, as ${out[0]}`);
        }
    for (const [place, tiles] of Object.entries(OUTSIDE))
        for (const at of tiles) {
            // the Wilderness has no wall, and a deck is on the first floor
            if (at[2] || place === 'wilderness' || place === 'deck') continue;
            const caught = room(at, ROOM).filter(([x, z]) => stranded(viewAt(x, z)) === place);
            if (caught.length) wrong.push(`${place}: from ${at} ${caught.length} read inside, as ${caught[0]}`);
        }
    expect(wrong).toEqual([]);
});

test('every step of the way out ends outside, and none opens a door from there', () => {
    const own = ['missiles-on', 'missiles-off', 'melee-on', 'manhole-open'];
    expect(wayOut.phases.filter(p => !p.until && !own.includes(p.name)).map(p => p.name)).toEqual([]);
    const leave = wayOut.phases.find(p => p.name === 'leave-block')!;
    const at = [viewAt(2585, 3141), viewAt(2588, 3140), viewAt(2584, 3141), viewAt(2607, 3152)];
    expect(at.map(v => leave.until!(v))).toEqual([false, false, true, false]);
    expect(at.map(v => leave.when!(v))).toEqual([true, true, false, false]);
});

/** What the way out does first from there, or the name of its dead end. */
const outFrom = (x: number, z: number, change: (w: World) => World) => {
    const w = world().player({ at: { x, z }, hp: 40, maxHp: 87 }).skill('Prayer', 1).skill('Magic', 99);
    const v = { ...routeView(change(w).build(), null), runs: () => 0, lastDone: () => false, lastFailed: () => false };
    const step = wayOut.phases.find(p => p.when!(v))?.name;
    const refused = Object.values(wayOut.requires!).some(met => !met(v));
    return refused ? Object.entries(wayOut.deadEnds!).find(([, holds]) => holds(v))?.[0] : step;
};

const runes = (w: World) =>
    w.inv('Law rune', 1, { id: 563 }).inv('Air rune', 3, { id: 556 }).inv('Water rune', 1, { id: 555 });
const hp =
    (current: number, max = 87) =>
    (w: World) =>
        w.player({ hp: current, maxHp: max });

test('Falador Teleport comes first in every place without a way on foot, and without it Hitpoints decide on the trolls', () => {
    const closed: At[] = [
        [2589, 3154],
        [2598, 3143],
        [2603, 9912],
        [2850, 3665],
        [2912, 3605],
    ];
    expect(closed.map(([x, z]) => outFrom(x, z, runes))).toEqual(closed.map(() => 'teleport-out'));
    expect(outFrom(2589, 3154, w => runes(w).skill('Magic', 36))).toBe('arena-ring');
    expect(outFrom(2850, 3665, hp(86))).toBe('trolls-hp');
    // all of its 87, short of 95, is enough; all of 70 is not
    expect(outFrom(2850, 3665, hp(87))).toBe('leave-trolls');
    expect(outFrom(2850, 3665, hp(70, 70))).toBe('trolls-hp');
    // a process begun again among the throwers goes on
    expect(outFrom(2900, 3697, hp(30))).toBe('leave-trolls');
});

test('from the tile outside, a walk leads on', () => {
    const lumbridge = [{ x: 3222, z: 3218, level: 0 }];
    // no quest and no quest stage: what it finds is open to all
    const account = { levels: { Agility: 15 }, coins: 0 };
    const shut = Object.entries(OUTSIDE).flatMap(([place, tiles]) => {
        const [x, z, level = 0] = tiles[0]!;
        // another closed-off place comes next, with a step of its own
        if (stranded(viewAt(x, z, level))) return [];
        return nearestWay({ x, z, level }, lumbridge, { account, connectors: CONNECTORS, maxHops: MAX_HOPS })
            ? []
            : [`${place}: ${x},${z},${level}`];
    });
    expect(shut).toEqual([]);
});

const ends = (x: number, z: number) => {
    const v = viewAt(x, z);
    const at = { ...v, runs: () => 0, timesDone: () => 0, lastDone: () => false, lastFailed: () => false };
    expect(wayOut.phases.filter(p => p.when!(at)).map(p => p.name)).toEqual([]);
    return Object.entries(wayOut.deadEnds!).find(([, holds]) => holds(at))?.[0];
};

test('a place with no way out ends the plan by its name', () => {
    expect([ends(2589, 3154), ends(2603, 3154), ends(2598, 3142), ends(2603, 9912)]).toEqual([
        'arena-ring',
        'arena-ring',
        'arena-cell',
        'chalice-room',
    ]);
});

test('the legs that go on from a closed-off place are legs of the route', () => {
    const names = new Set(def.legs.map(l => l.name));
    expect(Object.keys(OWN).filter(n => !names.has(n))).toEqual([]);
});

test('coins are earned after the way out, whatever leg-coins comes before', () => {
    const wrong = def.legs.filter(l => {
        const at = (name: string) => (l.prep ?? []).findIndex(p => p.name === name);
        return at('leg-coins') >= 0 && at('leg-coins') < at('way-out');
    });
    expect(wrong.map(l => l.name)).toEqual([]);
});

/** The closed-off place at a tile, and the way out's first phase there. */
const next = (x: number, z: number, level = 0, coins = 100) => {
    const v = viewAt(x, z, level, coins);
    const at = { ...v, runs: () => 0, timesDone: () => 0, lastDone: () => false, lastFailed: () => false };
    return [stranded(v), wayOut.phases.find(p => p.when?.(at))?.name];
};

test('the way out leads from each closed-off place toward the mainland, a step at a time', () => {
    expect({
        yard: next(3250, 3772),
        entranaCave: next(2859, 9735),
        entrana: next(2834, 3335),
        entranaShip: next(2834, 3331, 1),
        pothole: next(2830, 9520),
        brimhaven: next(2741, 3235),
        village: next(2809, 3086),
        poor: next(2809, 3086, 0, 5),
        sarimShip: next(3032, 3217, 1),
        realm: next(2806, 4715),
        market: next(3252, 9571),
        cells: next(2617, 3168),
        door: next(2586, 3141),
        basement: next(2537, 9671),
        sewer: next(2530, 9703),
        valley: next(2870, 3623),
        ridge: next(2890, 3697),
        plague: next(2533, 3272),
        runeShop: next(2595, 3088, 1),
        yanille: next(2613, 3091),
        zanaris: next(3154, 9577),
    }).toEqual({
        yard: ['wilderness', 'leave-wilderness'],
        entranaCave: ['entrana-dungeon', 'magic-door'],
        entrana: ['entrana', 'sail-home'],
        entranaShip: ['deck', 'off-entrana'],
        pothole: ['karamja', 'to-musa'],
        brimhaven: ['karamja', 'to-musa'],
        village: ['karamja', 'ferry'],
        poor: ['karamja', 'fare'],
        sarimShip: ['deck', 'off-sarim-karamja'],
        realm: ['grail', 'blow-out'],
        market: ['zanaris-market', 'to-ladder'],
        cells: ['arena-block', 'to-block-door'],
        door: ['arena-block', 'leave-block'],
        basement: ['west-ardougne', 'to-manhole'],
        sewer: ['west-ardougne', 'mud-pile'],
        valley: ['trolls', 'leave-trolls'],
        ridge: ['trolls', 'leave-trolls'],
        plague: ['west-ardougne', 'to-manhole'],
        runeShop: [undefined, undefined],
        yanille: [undefined, undefined],
        zanaris: [undefined, undefined],
    });
});
