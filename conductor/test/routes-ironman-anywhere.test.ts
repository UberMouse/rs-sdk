// The Iron Man route's legs begun where the planned order never brings them (test/anywhere.ts): from every island, ship, dungeon
// and upper floor another leg, a stop or a leg put off can leave the bot in. `opening-coins` took the rune shop's first floor for
// a ship's deck on the public server (23 Dec 2026). All of the recorded run's places: tools/leg-starts.ts.
import { expect, test } from 'bun:test';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import wayOut from '../plans/way-out';
import { outOfDungeon } from '../plans/lib/out-of-dungeon';
import { onKaramja } from '../plans/lib/view';
import { OWN, type Stranded, stranded, withWayOut } from '../plans/lib/way-out';
import { PRAYERS, prayerIndex } from '../actions/prayer';
import { TimelineDriver } from '../core/drivers/timeline';
import { CONNECTORS, MAX_HOPS } from '../lib/connectors';
import { chebyshev } from '../lib/util';
import { nearestWay } from '../lib/walk-graph';
import { WORLD } from '../lib/world-index';
import { anywhere, STOPS } from './anywhere';
import { walking } from './react';
import { viewOf } from './routes-chain';
import { simulatePlan } from './simulate';
import { world, type World } from './world';
import type { BotWorldState } from '../../sdk/types';
import { getDoorAt } from '../../sdk/pathfinding';
import { reachCollision } from '../../wiki/world/collision';
import { STEPS } from '../../wiki/world/reach';
import type { PlanView } from '../lib/plan';
import { routeView } from '../lib/route-view';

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
    // and the Taverley dungeon's black dragons, on the other side of its rock
    'entrana-dungeon': [
        [3250, 3772],
        [2860, 9775],
    ],
    entrana: [[3048, 3231, 1]],
    'ice-dungeon': [[3009, 3151]],
    grail: [[2741, 3235]],
    // and Rimmington, over the water from Musa Point
    karamja: [
        [3032, 3217, 1],
        [2947, 3217],
    ],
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
    'ice-dungeon': [[3048, 9566]],
    crate: [[2778, 9839]],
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

/** Places a walk from Lumbridge comes to through doors that open, or over a line on the ground. */
const JOINED: readonly (Stranded | undefined)[] = ['wilderness', 'arena-block', 'arena-ring', 'arena-cell'];

test('no closed-off place holds a tile a walk from Lumbridge comes to, above ground or below', () => {
    const [WIDTH, HEIGHT, MOST] = [4_000, 10_600, 1_000_000];
    const keyOf = (level: number, x: number, z: number) => (level * WIDTH + x) * HEIGHT + z;
    // the fill keeps to the zones the map has: outside them every step is open
    const zone = (level: number, x: number, z: number) => keyOf(level, x >> 3, z >> 3);
    const land = new Set(reachCollision.zones.map(([level, x, z]) => zone(level, x, z)));
    const seen = new Uint8Array(4 * WIDTH * HEIGHT);
    const queue = new Float64Array(MOST);
    let n = 0;
    const add = (level: number, x: number, z: number) => {
        const key = keyOf(level, x, z);
        if (seen[key] || !land.has(zone(level, x, z))) return;
        if (n === MOST) throw new Error(`more than ${MOST} tiles`);
        seen[key] = 1;
        queue[n++] = key;
    };
    const climbs = Map.groupBy(CONNECTORS, ({ stand: s }) => keyOf(s.level, s.x, s.z));
    const base = viewAt(3222, 3218);
    // with the quests done and not: some places are closed only on one side of theirs
    const views = [() => false, (quest: string) => ['troll', 'waterfall'].includes(quest)].map(questDone => ({
        ...base,
        questDone,
    }));
    const wrong = new Map<Stranded, { tiles: number; first: string }>();
    add(0, 3222, 3218);
    for (let i = 0; i < n; i++) {
        const key = queue[i]!;
        const [z, across] = [key % HEIGHT, Math.floor(key / HEIGHT)];
        const [x, floor] = [across % WIDTH, Math.floor(across / WIDTH)];
        const player = { ...base.state.player!, worldX: x, worldZ: z, level: floor };
        for (const v of views) {
            const place = stranded({ ...v, x, z, floor, state: { ...base.state, player } });
            if (!place || JOINED.includes(place)) continue;
            const caught = wrong.get(place) ?? { tiles: 0, first: `${x},${z},${floor}` };
            wrong.set(place, { ...caught, tiles: caught.tiles + 1 });
        }
        for (const { to } of climbs.get(key) ?? []) add(to.level, to.x, to.z);
        for (const [dx, dz] of STEPS) if (reachCollision.canStep(floor, x, z, dx, dz)) add(floor, x + dx, z + dz);
    }
    expect(n).toBeGreaterThan(350_000);
    expect(Object.fromEntries(wrong)).toEqual({});
}, 90_000);

/** Whether the preps after the Slayer block take a walk to start from there. */
const walks = (x: number, z: number) => outOfDungeon(() => false).every(p => p.until!(viewAt(x, z)));

test('Rimmington is no part of Karamja: a walk starts from it', () => {
    const town: At[] = [
        [2947, 3217],
        [2966, 3209],
        [2955, 3197],
    ];
    expect(town.map(([x, z]) => [stranded(viewAt(x, z)), onKaramja(viewAt(x, z)), walks(x, z)])).toEqual(
        town.map(() => [undefined, false, true]),
    );
    const island: At[] = [
        [2950, 3147],
        [2905, 3190],
        [2772, 3234],
    ];
    expect(island.map(([x, z]) => [stranded(viewAt(x, z)), walks(x, z)])).toEqual(island.map(() => ['karamja', false]));
});

test('every step of the way out ends outside, and none opens a door from there', () => {
    const own = ['missiles-on', 'missiles-off', 'melee-on', 'manhole-open', 'to-rest', 'over-ridge'];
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
        // its door opens on the Wilderness, level 32
        [2859, 9735],
        // the caves under Karamja, and Brimhaven's jungle
        [2830, 9520],
        [2741, 3235],
    ];
    expect(closed.map(([x, z]) => outFrom(x, z, runes))).toEqual(closed.map(() => 'teleport-out'));
    // the fire giants and spiders by the key's doors
    expect(outFrom(2570, 9870, w => runes(w).quests({ waterfall: 'done' }).inv('A key', 1, { id: 293 }))).toBe(
        'teleport-out',
    );
    expect(outFrom(2859, 9735, hp(40))).toBe('magic-door');
    expect(outFrom(2589, 3154, w => runes(w).skill('Magic', 36))).toBe('arena-ring');
    expect(outFrom(2850, 3665, hp(86))).toBe('to-rest');
    expect(outFrom(2867, 3666, hp(86))).toBe('rest');
    // all of its 87, short of 95, is enough; all of 70 is not
    expect(outFrom(2850, 3665, hp(87))).toBe('over-ridge');
    expect(outFrom(2850, 3665, hp(70, 70))).toBe('trolls-hp');
    // a process begun again among the throwers goes on
    expect(outFrom(2900, 3697, hp(30))).toBe('over-ridge');
    // past the rocks it goes on out of their reach, and only there is it asked whether the Hitpoints do for the pass
    expect(outFrom(2912, 3685, hp(87))).toBe('to-rest');
    expect([49, 50].map(n => outFrom(2910, 3661, hp(n)))).toEqual(['rest', 'leave-trolls']);
});

interface Troll {
    hp: number;
    /** Prayer points left, at level 40; without them the level is 1. */
    points?: number;
    on?: boolean;
    runes?: boolean;
    /** The run before, `!` in front of one that failed. */
    last?: string;
    casts?: number;
}
const bodies = new Map<string, BotWorldState>();
const trollState = (t: Troll, [x, z, level = 0]: At): BotWorldState => {
    const key = [t.hp, t.points, t.on, t.runes].join();
    const body = bodies.get(key) ?? trollBody(t);
    bodies.set(key, body);
    return { ...body, player: { ...body.player!, worldX: x, worldZ: z, level } };
};
const trollBody = ({ hp: now, points, on, runes: held }: Troll): BotWorldState => {
    const w = world()
        .player({ hp: now, maxHp: 87 })
        .skill('Prayer', points === undefined ? 1 : 40)
        .skill('Magic', 99);
    const s = (held ? runes(w) : w).build();
    const active = PRAYERS.map((_, i) => !!on && i === prayerIndex('Protect from Missiles'));
    return { ...s, prayers: { activePrayers: active, prayerPoints: points ?? 0, prayerLevel: points ? 40 : 1 } };
};
const trollView = (t: Troll, at: At) => {
    const was =
        (failed: boolean) =>
        (...names: string[]) =>
            names.some(name => t.last === (failed ? `!${name}` : name));
    return {
        ...routeView(trollState(t, at), null),
        runs: (name: string) => (name === 'teleport-out' ? (t.casts ?? 0) : 0),
        timesDone: () => 0,
        lastDone: was(false),
        lastFailed: was(true),
    } as unknown as PlanView;
};
/** What the way out plays there, and where a walk to rest goes. */
const trollStep = (x: number, z: number, t: Troll) => {
    const v = trollView(t, [x, z]);
    const p = wayOut.phases.find(q => q.when!(v) && !q.until?.(v));
    if (p?.name !== 'to-rest') return p?.name;
    const { to } = (p.params as (v: PlanView) => { to: { x: number; z: number } })(v);
    return `to-rest ${to.x},${to.z}`;
};
const LANE = 'to-rest 2910,3661';

test('the ridge is one walk from the throwers to the rest past them, the climb in it, flicked when the prayer is on', () => {
    const over = wayOut.phases.find(p => p.name === 'over-ridge')!;
    const asked = (t: Troll) => (over.params as (v: PlanView) => object)(trollView(t, [2867, 3666]));
    expect(asked({ hp: 87 })).toMatchObject({ to: { x: 2910, z: 3661 }, tolerance: 1, flee: true });
    expect(asked({ hp: 87 })).not.toHaveProperty('flick');
    expect(asked({ hp: 60, points: 8, on: true })).toMatchObject({ flick: 'Protect from Missiles' });
    // an end on the way is an idle bot, which auto-retaliate takes to the throwers
    expect(over.until).toBeUndefined();
    // begun again on the landing, at any Hitpoints
    expect(trollStep(2911, 3687, { hp: 16 })).toBe(LANE);
    expect(trollStep(2911, 3687, { hp: 16, runes: true, casts: 1 })).toBe('teleport-out');
});

test('the prayer is asked for the points the crossing takes, and what it leaves is looked at past the rocks', () => {
    // one point is no protection: hurt, it rests
    expect(trollStep(2867, 3666, { hp: 10, points: 1 })).toBe('rest');
    expect(trollStep(2867, 3666, { hp: 10, points: 1, on: true })).toBe('missiles-off');
    expect(trollStep(2867, 3666, { hp: 60, points: 7 })).toBe('rest');
    expect(trollStep(2867, 3666, { hp: 60, points: 8 })).toBe('missiles-on');
    expect(trollStep(2867, 3666, { hp: 60, points: 7, on: true })).toBe('over-ridge');
    // among the throwers with none left it goes on, as a bare one does
    expect(trollStep(2900, 3697, { hp: 30, points: 0, on: true })).toBe('over-ridge');
    // down the lane, the prayer off, and the pass's Hitpoints asked for all the same
    expect(trollStep(2911, 3687, { hp: 40, points: 30, on: true })).toBe(LANE);
    expect(trollStep(2910, 3661, { hp: 40, points: 30, on: true })).toBe('missiles-off');
    expect(trollStep(2910, 3661, { hp: 49, points: 30 })).toBe('rest');
    expect(trollStep(2910, 3661, { hp: 50, points: 30 })).toBe('leave-trolls');
});

test('a login among the throwers left the prayer off: any point puts it on again there', () => {
    for (const [x, z] of [
        [2890, 3697],
        [2909, 3687],
        [2890, 3702],
        [2902, 3700],
    ] as const)
        for (const points of [1, 7]) expect([x, z, trollStep(x, z, { hp: 40, points })]).toEqual([x, z, 'missiles-on']);
    expect(trollStep(2890, 3702, { hp: 40, points: 7, on: true })).toBe(LANE);
    // down the lane nothing throws
    expect(trollStep(2912, 3675, { hp: 40, points: 7 })).toBe(LANE);
    // hurt and with nothing to eat, neither switch is cut off, nor does a refused cast send the bot off its way
    const escapes = ['missiles-on', 'missiles-off', 'teleport-out'].map(name => {
        const { task, params } = wayOut.phases.find(p => p.name === name)!;
        return (task.params.parse(params) as { escape: boolean }).escape;
    });
    expect(escapes).toEqual([true, true, true]);
});

test('a bot the next slip could kill waits out of reach until it cannot', () => {
    expect([3, 5, 6].map(now => trollStep(2912, 3605, { hp: now }))).toEqual(['rest', 'rest', 'leave-trolls']);
    expect(trollStep(2870, 3623, { hp: 5 })).toBe('rest');
    // from the trolls at the arena's front, inside it
    expect(trollStep(2914, 3637, { hp: 5 })).toBe('to-rest 2912,3610');
});

test('a refused teleport is cast again before a worse way is taken with the runes in the pack', () => {
    const cave = (t: Partial<Troll>) => trollStep(2859, 9735, { hp: 80, runes: true, ...t });
    expect(cave({ last: '!teleport-out', casts: 1 })).toBe('teleport-out');
    expect(cave({ last: '!teleport-out', casts: 2 })).toBe('teleport-out');
    expect(cave({ last: '!teleport-out', casts: 3 })).toBe('magic-door');
    // a cast that took the runes leaves none
    expect(cave({ last: '!teleport-out', casts: 1, runes: false })).toBe('magic-door');
    // no standing still among the throwers for it: it is cast again past them
    expect(trollStep(2900, 3697, { hp: 30, runes: true, last: '!teleport-out', casts: 1 })).toBe('over-ridge');
    expect(trollStep(2911, 3687, { hp: 30, runes: true, last: 'over-ridge', casts: 1 })).toBe('teleport-out');
    // the plan stands the failures it counts on
    expect(wayOut.phases.find(p => p.name === 'teleport-out')!.maxFails).toBeGreaterThan(3);
});

test('a bot hurt in the pass goes back to the rest at the lane, and one past its trolls goes on', () => {
    const pass: At[] = [
        [2905, 3643],
        [2910, 3650],
        [2907, 10_020],
        [2921, 10_031],
    ];
    expect(pass.map(([x, z]) => trollStep(x, z, { hp: 10 }))).toEqual(pass.map(() => LANE));
    expect(pass.map(([x, z]) => trollStep(x, z, { hp: 10, points: 30 }))).toEqual(pass.map(() => LANE));
    // what is left of the pass costs less than all of it
    expect(pass.map(([x, z]) => trollStep(x, z, { hp: 30 }))).toEqual(pass.map(() => 'leave-trolls'));
    // at its south-east end the arena is nearer than the way back past them all
    expect(
        [
            [2914, 3637],
            [2916, 3631],
            [2917, 3634],
        ].map(([x, z]) => trollStep(x!, z!, { hp: 10 })),
    ).toEqual(['leave-trolls', 'leave-trolls', 'leave-trolls']);
    // from Dad's arena on nothing hits, and back is past all eight trolls again
    expect(trollStep(2912, 3605, { hp: 10 })).toBe('leave-trolls');
    expect(trollStep(2870, 3623, { hp: 10 })).toBe('leave-trolls');
});

test('wherever a bot stands among the trolls something is played, whatever it has left', () => {
    const tiles = (
        [
            [2867, 3666],
            [2909, 3687],
            [2910, 3661],
            [2912, 3605],
            [2907, 10_020],
        ] as At[]
    ).flatMap(at => room(at, ROOM));
    const idle = new Set<string>();
    for (const [x, z] of tiles)
        for (const now of [5, 40, 87])
            for (const [points, on] of [[0], [1, true], [6, true], [6], [30], [30, true]] as [number, boolean?][])
                for (const last of [undefined, '!teleport-out', 'over-ridge']) {
                    const t = { hp: now, points, on, runes: last === '!teleport-out', casts: 1, last };
                    if (trollStep(x, z, t) === undefined) idle.add(`${x},${z} ${JSON.stringify(t)}`);
                }
    expect(tiles.length).toBeGreaterThan(2_000);
    expect([...idle].slice(0, 5)).toEqual([]);
}, 120_000);

test("the band outside the ridge is past the rocks, and every tile of the lane is the ridge's", () => {
    for (const [x, z] of [
        [2905, 3698],
        [2902, 3699],
        [2900, 3701],
        [2890, 3702],
    ] as const)
        expect([x, z, trollStep(x, z, { hp: 30 })]).toEqual([x, z, LANE]);
    // the throwers' own side of the rocks beside it
    for (const [x, z] of [
        [2901, 3697],
        [2904, 3694],
        [2893, 3700],
    ] as const)
        expect([x, z, trollStep(x, z, { hp: 30 })]).toEqual([x, z, 'over-ridge']);
    // no tile counted past them needs the climb: the walk to the lane's rest from it is on foot
    const lane = new Set(room([2910, 3661], ROOM).map(String));
    const near = room([2909, 3687], ROOM).filter(([x, z]) => trollStep(x, z, { hp: 30 }) === LANE);
    expect(near.filter(at => !lane.has(String(at)))).toEqual([]);
    expect([3654, 3656].map(z => trollStep(2907, z, { hp: 10 }))).toEqual([LANE, LANE]);
});

/** Heals a point every 100 ticks, as the server does. */
class Healing extends TimelineDriver {
    private healed(s: BotWorldState): BotWorldState {
        const p = s.player!;
        return { ...s, player: { ...p, hp: Math.min(p.maxHp, p.hp + Math.floor(this.ticksElapsed / 100)) } };
    }
    override state() {
        return this.healed(super.state());
    }
    override async nextTick() {
        return this.healed(await super.nextTick());
    }
}

test('a bot too hurt for the ridge waits for its Hitpoints out of the trolls reach, then goes', async () => {
    const start = world()
        .player({ at: { x: 2850, z: 3665 }, hp: 50, maxHp: 87 })
        .skill('Prayer', 1)
        .skill('Magic', 1);
    const { runs } = await simulatePlan(wayOut, {
        driver: new Healing([start.build()], { react: walking() }),
    });
    // the rocks are not in this world
    const phases = runs.map(r => r.phase);
    expect([...new Set(phases)].slice(0, 3)).toEqual(['to-rest', 'rest', 'over-ridge']);
    const rest = runs.findLast(r => r.phase === 'rest')!;
    expect(rest.result.hp).toMatchObject({ current: 87 });
    const out = withWayOut({ name: 'any', plan: 'any', until: () => false }).prep![0]!;
    expect(out.maxTicks).toBeGreaterThan((87 + 40) * 100);
    // of the trolls there, none comes within reach of either tile: 7 from its spawn, a thrower 20 and then 8 of a throw
    const toRest = wayOut.phases.find(p => p.name === 'to-rest')!.params as (v: PlanView) => {
        to: { x: number; z: number };
    };
    const lane = toRest(viewAt(2912, 3685)).to;
    const near = [rest.result.finalPos!, lane].flatMap(at =>
        WORLD.npcSpawns
            .filter(s => /troll/.test(s.config) && !/goat/.test(s.config) && s.centre.level === 0)
            .map(s => ({ s, left: chebyshev(s.centre, at) - (/thrower/.test(s.config) ? 28 : 8) }))
            .filter(({ left }) => left <= 0),
    );
    expect(near).toEqual([]);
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
        ice: next(3048, 9566),
        crate: next(2778, 9839),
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
        ice: ['ice-dungeon', 'ice-ladder'],
        crate: ['crate', 'crate-wall'],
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
        ridge: ['trolls', 'over-ridge'],
        plague: ['west-ardougne', 'to-manhole'],
        runeShop: [undefined, undefined],
        yanille: [undefined, undefined],
        zanaris: [undefined, undefined],
    });
});

/** What the record of the bank kept between processes says (lib/bank-record.ts). */
const BANKED = new Map([
    ['Shark', 1_000],
    ['Law rune', 2_000],
    ['Dusty key', 1],
]);
const SKILLS = Object.values(viewOf(matrix.accounts()[0]!).state.skills).flatMap(s =>
    s.name === 'Hitpoints' ? [] : [s.name],
);
const fed = (w: World) => w.inv('Swordfish', 12, { id: 373 });
const one = (name: string, id: number, count = 1) => ({ id, name, count });
const holds = (w: World, ...items: ReturnType<typeof one>[]) =>
    items.reduce((all, { id, name, count }) => all.inv(name, count, { id }), w);
const TALISMAN = one('Body talisman', 1446);
const law = (w: World) => holds(w.skill('Runecraft', 60), one('Law talisman', 1458), one('Rune essence', 1436, 20));
/** A leg cut off on its own trip through a closed-off place, and what it goes on with there; `not` is the same place without its kit. */
const CUT_OFF: [leg: string, at: At, its: (w: World) => World, next: string, not: (w: World) => World][] = [
    // its own way out: who attacked before the restart is not known, so the laps wait for a visit to the bank
    ['agility-99', [3010, 3700], w => fed(w).skill('Agility', 70), 'leave', w => runes(fed(w).skill('Agility', 70))],
    ['agility-99', [3010, 3700], w => w.skill('Agility', 99), 'leave', fed],
    [
        'bone-yard-prayer',
        [3150, 3600],
        w => fed(w).skill('Hitpoints', 99),
        'bones',
        w => fed(w).equipment({ name: 'Rune scimitar', id: 1333 }),
    ],
    ['body-runecraft-99', [2850, 3370], law, 'law', w => holds(law(w), TALISMAN)],
    ['buy-dragon-dagger', [2834, 3335], w => w.quests({ zanaris: 'done' }), 'dagger-staff', w => w],
    [
        'buy-dragon-dagger',
        [2834, 3335],
        w => w.quests({ zanaris: 'done' }),
        'dagger-staff',
        // staffs cut: Zanaris is a walk from the mainland
        w => w.quests({ zanaris: 'done' }).inv('Dramen staff', 1, { id: 772 }),
    ],
];

/** What the leg does first from there: a prep, or a phase of its plan. */
const nextOf = (name: string, [x, z]: At, change: (w: World) => World, bank = BANKED) => {
    const leg = def.legs.find(l => l.name === name)!;
    const start = SKILLS.reduce((w, s) => w.skill(s, 1), world().player({ at: { x, z }, hp: 60, maxHp: 87 }));
    const v = {
        ...routeView(change(start).build(), bank),
        runs: () => 0,
        timesDone: () => 0,
        lastDone: () => false,
        lastFailed: () => false,
    } as unknown as PlanView;
    const prep = leg.prep!.find(p => p.name !== 'leg-coins' && !p.until(v));
    return prep?.name ?? plans.get(leg)!.def.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
};

test('a leg cut off on its own trip through a closed-off place goes on there', () => {
    expect(CUT_OFF.map(([leg, at, its]) => [leg, nextOf(leg, at, its)])).toEqual(
        CUT_OFF.map(([leg, , , goesOn]) => [leg, goesOn]),
    );
    expect(CUT_OFF.map(([leg, at, , , not]) => [leg, nextOf(leg, at, not)])).toEqual(
        CUT_OFF.map(([leg]) => [leg, 'way-out']),
    );
});

// 12 Swordfish held, 168 HP: the yard fishes under half of its 400, Herblore's goutweed asks for more
const yard = (bank: Map<string, number>) =>
    nextOf('bone-yard-prayer', [3243, 3737], w => fed(w).skill('Hitpoints', 99), bank);

const staffAlone = (w: World) => fed(w).equipment({ name: 'Staff of air', id: 1381 });
test('Herblore plays nothing in the Wilderness: whatever is held or worn, it comes out first', () => {
    for (const leg of ['herblore-to-slayer', 'herblore-99'])
        for (const has of [fed, staffAlone, (w: World) => w.inv('White berries', 5, { id: 239 })])
            expect([leg, nextOf(leg, [3214, 3809], has)]).toEqual([leg, 'way-out']);
});

const but = (item: string, count: number) => new Map([...BANKED, [item, count]]);
test('with a prep of its own due, which no task may play in the Wilderness, the leg comes out first', () => {
    expect([1, 2].map(sharks => yard(but('Shark', sharks)))).toEqual(['way-out', 'bones']);
});

const full = (w: World) => w.inv('Rune scimitar', 28, { id: 1333 });
/** By the fire giants and the greater demons of the Brimhaven Dungeon, and past its pipe by the bronze dragons. */
const BRIMHAVEN: At[] = [
    [2660, 9480],
    [2665, 9490],
    [2637, 9490, 2],
    [2738, 9490],
];

/** What the leg's way out does first from there. */
const outOf = (leg: string, [x, z, level = 0]: At, change: (w: World) => World) => {
    const start = SKILLS.reduce((w, s) => w.skill(s, 1), world().player({ at: { x, z, level }, hp: 60, maxHp: 87 }));
    const v = {
        ...routeView(change(start).build(), BANKED),
        runs: () => 0,
        lastDone: () => false,
        lastFailed: () => false,
    } as unknown as PlanView;
    const out = def.legs.find(l => l.name === leg)!.prep!.find(p => p.name === 'way-out')!;
    return out.until(v) ? 'stays' : wayOut.phases.find(p => p.when!(v))?.name;
};
const cast = (w: World) => runes(w).skill('Magic', 99);

test('from all of the Brimhaven Dungeon any leg but a begun Slayer block comes out, by teleport or on foot', () => {
    for (const at of BRIMHAVEN) {
        expect(outOf('slayer-99', at, w => w.skill('Slayer', 50))).toBe('stays');
        // short of runes, and of coins: those are earned at Musa Point
        for (const leg of ['slayer-99', 'ghast-prayer', 'herblore-99', 'knight-coins'])
            expect([leg, outOf(leg, at, cast), outOf(leg, at, w => w)]).toEqual([leg, 'teleport-out', 'to-musa']);
    }
    // the legs with a way of their own on Karamja have none in there; Jungle Potion's is in the other cave
    for (const at of BRIMHAVEN)
        for (const leg of ['jungle-potion', 'crafting80', 'holy-grail'])
            expect([leg, outOf(leg, at, w => w.quests({ junglepotion: 'started', grail: 'started' }))]).toEqual([
                leg,
                'to-musa',
            ]);
    expect(outOf('jungle-potion', [2830, 9520], w => w)).toBe('stays');
    // Rantz's cave below it
    expect(stranded(viewAt(2640, 9390))).toBeUndefined();
    // what is given up for the fare is asked at the quay, where a pack with nothing to spare ends the plan
    expect(outOf('knight-coins', [2660, 9480], full)).toBe('to-musa');
    expect(outFrom(2950, 3147, full)).toBeUndefined();
    expect(
        wayOut.deadEnds!['karamja-full']!(routeView(full(world().player({ at: { x: 2950, z: 3147 } })).build(), null)),
    ).toBe(true);
});

test('a walk leads out of the Brimhaven Dungeon to Musa Point with no axe and no level: its vines ask on the way in only', () => {
    const musa = [{ x: 2950, z: 3147, level: 0 }];
    const account = { levels: { agility: 1, woodcutting: 1 }, coins: 0 };
    const ways = BRIMHAVEN.map(([x, z, level = 0]) =>
        nearestWay({ x, z, level }, musa, { account, connectors: CONNECTORS, maxHops: MAX_HOPS }),
    );
    expect(ways.map(w => w !== null && w !== undefined)).toEqual(BRIMHAVEN.map(() => true));
});
