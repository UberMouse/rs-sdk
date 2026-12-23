// The Iron Man route's legs begun where the planned order never brings them (test/anywhere.ts): from every island, ship, dungeon
// and upper floor another leg, a stop or a leg put off can leave the bot in. `opening-coins` took the rune shop's first floor for
// a ship's deck on the public server (23 Dec 2026). All of the recorded run's places: tools/leg-starts.ts.
import { expect, test } from 'bun:test';
import { loadRoute, loadRoutePlans } from '../lib/run-cli';
import wayOut from '../plans/way-out';
import { outOfDungeon } from '../plans/lib/out-of-dungeon';
import { onKaramja } from '../plans/lib/view';
import { OWN, type Stranded, stranded, withWayOut } from '../plans/lib/way-out';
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
    const own = ['missiles-on', 'missiles-off', 'melee-on', 'manhole-open', 'to-rest', 'over-rocks', 'off-rocks'];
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
    expect(outFrom(2850, 3665, hp(87))).toBe('over-rocks');
    expect(outFrom(2850, 3665, hp(70, 70))).toBe('trolls-hp');
    // a process begun again among the throwers goes on
    expect(outFrom(2900, 3697, hp(30))).toBe('over-rocks');
    // past the rocks it goes on out of their reach, and only there is it asked whether the Hitpoints do for the pass
    expect(outFrom(2912, 3685, hp(87))).toBe('to-rest');
    expect([49, 50].map(n => outFrom(2910, 3661, hp(n)))).toEqual(['rest', 'leave-trolls']);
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
    expect([...new Set(phases)].slice(0, 3)).toEqual(['to-rest', 'rest', 'over-rocks']);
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
        ridge: ['trolls', 'over-rocks'],
        plague: ['west-ardougne', 'to-manhole'],
        runeShop: [undefined, undefined],
        yanille: [undefined, undefined],
        zanaris: [undefined, undefined],
    });
});
