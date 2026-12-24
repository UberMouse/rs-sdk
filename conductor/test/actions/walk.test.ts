import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { OP_ALONE } from '../../actions/context';
import type { ActionResult, BotAction, BotWorldState, NearbyLoc } from '../../../sdk/types';
import {
    clearLockedDoors,
    DOOR_OPEN_TICKS,
    INTERIM_REASON,
    HOP_TILES,
    LOCKED_DOOR_TTL_TICKS,
    WALK_BASE_TICKS,
    WALK_MAX_TICKS,
    WALK_RESERVE_TICKS,
    WALK_TICKS_PER_TILE,
    ROUTE_TOO_LONG,
    walkBudgetTicks,
    type WalkResult,
    walkTo,
} from '../../actions/walk';
import { type Effect, TimelineDriver } from '../../core/drivers/timeline';
import { type Guard, interpret } from '../../core/interpret';
import { collisionPaths } from '../../actions/paths';
import { forgetClicks, legEnd } from '../../actions/walk/clicks';
import { ticks } from '../../core/op';
import { configId } from '../../lib/packs';
import { isInWilderness } from '../../lib/wilderness';
import { door, type FakePaths, fakePaths, type Router, straightPaths, turning } from '../paths';
import { type React, walking } from '../react';
import { world } from '../world';

type Tile = { x: number; z: number };
const CRATE_ID = configId('npc', 'kittens_mew')!;
type Blocked = (from: Tile, to: Tile, s: BotWorldState) => boolean;
const route = (...tiles: Tile[]) => tiles.map(t => ({ ...t, level: 0 }));
const full =
    (...tiles: Tile[]): Router =>
    () => ({ success: true, reachedDestination: true, waypoints: route(...tiles) });

interface Run {
    paths?: FakePaths;
    blocked?: Blocked;
    /** What a send other than a walk does to the world (a door opening). */
    react?: (action: BotAction, state: BotWorldState) => Effect | undefined;
    respond?: (action: BotAction) => ActionResult | undefined;
    guards?: Guard[];
    maxTicks?: number;
    reserveTicks?: number;
    maxRouteTiles?: number;
    /** The step's tick budget, counted from the first state's tick, as the engine gives ctx.stepTicksLeft. */
    stepBudget?: number;
}

beforeEach(forgetClicks);

/** Walks to (x, z) from the first state, with sends moving the bot (`walking`). */
async function walk(states: BotWorldState[], x: number, z: number, tolerance?: number, opts: Run = {}) {
    const { paths, turns } = turning(opts.paths ?? straightPaths());
    const sentAt: number[] = [];
    const driver: TimelineDriver = new TimelineDriver(states, {
        react: walking((a, s) => opts.react?.(a, s), opts.blocked, turns),
        respond: a => {
            sentAt.push(driver.state().tick);
            return opts.respond?.(a);
        },
    });
    const startTick = driver.state().tick;
    const { stepBudget } = opts;
    const ctx = {
        ...OP_ALONE,
        state: () => driver.state(),
        pathfinder: paths,
        stepTicksLeft: () => (stepBudget === undefined ? undefined : startTick + stepBudget - driver.state().tick),
    };
    const walkOpts = { maxTicks: opts.maxTicks, reserveTicks: opts.reserveTicks, maxRouteTiles: opts.maxRouteTiles };
    const run = await interpret(walkTo(ctx, x, z, tolerance, walkOpts), {
        driver,
        guards: opts.guards,
    });
    const sends = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
    const logs = driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []));
    const at = () => {
        const p = driver.state().player;
        return p && { x: p.worldX, z: p.worldZ };
    };
    const result = (): WalkResult => {
        if (run.kind !== 'returned') throw new Error(`walk did not return: ${JSON.stringify(run)}`);
        return run.value;
    };
    return { run, result, driver, paths, sends, sentAt, logs, at };
}

const standing = (at: Tile) => world().player({ at }).series(1);

describe('walkTo: partial routes (ported from sdk/test/walkto-partial-path.test.ts)', () => {
    const start = { x: 3153, z: 3427 };

    test('fails fast with the shortfall when re-queries dead-end at the same tile', async () => {
        // From inside a Varrock house every route to the bank stops at (3164, 3435), 21 tiles short.
        const deadEnd = { x: 3164, z: 3435 };
        const paths = fakePaths(() => ({
            success: true,
            reachedDestination: false,
            waypoints: route({ x: 3160, z: 3432 }, deadEnd),
        }));
        const w = await walk(standing(start), 3185, 3436, 2, { paths });
        expect(w.result()).toMatchObject({ ok: false, reason: 'dead-end' });
        expect(w.result().message).toContain('stops');
        expect(w.result().message).toContain('(3164, 3435)');
        // One partial route walked, and one re-query that finds the repeat: not 50 walks of it.
        expect(paths.queries).toHaveLength(2);
    });

    test('a door opened at a dead end carries the bot through: the next route starts where it then stands', async () => {
        const inside = { x: 3164, z: 3435 };
        const outside = { x: 3164, z: 3437 };
        const paths = fakePaths((from, to) =>
            from.z >= outside.z
                ? { success: true, reachedDestination: true, waypoints: route(outside, to) }
                : { success: true, reachedDestination: false, waypoints: route(inside) },
        );
        const shut = world()
            .player({ at: start })
            .loc('Door', 3164, 3436, { id: 1530, options: ['Open'] })
            .series(1);
        const w = await walk(shut, 3204, 3437, 2, {
            paths,
            react: a =>
                a.type === 'interactLoc'
                    ? s => ({ ...world(s).player({ at: outside }).build(), nearbyLocs: [] })
                    : undefined,
        });
        expect(w.result()).toMatchObject({ ok: true });
        expect(paths.queries).toHaveLength(3);
        // From where it was before, the first click would be on the tile it stands on.
        expect(w.sends).toEqual(['walk to (3164, 3435)', 'Open Door', 'walk to (3204, 3437)']);
    });

    test('a partial route that reaches within tolerance still succeeds', async () => {
        const paths = fakePaths(() => ({
            success: true,
            reachedDestination: false,
            waypoints: route({ x: 3183, z: 3436 }),
        }));
        const w = await walk(standing(start), 3185, 3436, 3, { paths });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
    });

    test('full routes still arrive', async () => {
        const paths = fakePaths(full({ x: 3165, z: 3430 }, { x: 3175, z: 3436 }));
        const w = await walk(standing(start), 3175, 3436, 2, { paths });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['walk to (3175, 3436)']);
    });

    test('rejects non-numeric coordinates instead of walking', async () => {
        const paths = straightPaths();
        const w = await walk(standing(start), undefined as never, undefined as never, 3, { paths });
        expect(w.result()).toMatchObject({ ok: false, reason: 'bad-coordinates' });
        expect(w.result().message).toContain('numeric');
        expect(paths.queries).toHaveLength(0);
        expect(w.sends).toEqual([]);
    });
});

/** Edgeville, just south of the Wilderness ditch (z 3520). */
const EDGEVILLE = { x: 3090, z: 3500 };
/** A route from Edgeville that bulges north over the ditch. */
const clipping: Router = () => ({
    success: true,
    reachedDestination: true,
    waypoints: route({ x: 3090, z: 3521 }, { x: 3100, z: 3521 }, { x: 3100, z: 3510 }),
});
/** The same route kept one tile south of the ditch. */
const alongTheEdge: Router = () => ({
    success: true,
    reachedDestination: true,
    waypoints: route({ x: 3090, z: 3519 }, { x: 3100, z: 3519 }, { x: 3100, z: 3510 }),
});

describe('walkTo: the Wilderness', () => {
    const south = EDGEVILLE;

    test('a route through the Wilderness to a destination outside it is no-path, nothing sent', async () => {
        const w = await walk(standing(south), 3100, 3510, 0, { paths: fakePaths(clipping) });
        expect(w.result()).toEqual({
            ok: false,
            reason: 'no-path',
            message:
                'Route to (3100, 3510) crosses the Wilderness at (3090, 3521) and there is no way round it; not walking it',
        });
        expect(w.sends).toEqual([]);
    });

    test('a re-route that turns into the Wilderness is refused too', async () => {
        // The first route stops short on safe ground; the one from there crosses the ditch.
        const paths = fakePaths(from =>
            from.z === south.z
                ? { success: true, reachedDestination: false, waypoints: route({ x: 3090, z: 3505 }) }
                : clipping(from, { x: 3100, z: 3510 }, []),
        );
        const w = await walk(standing(south), 3100, 3510, 0, { paths });
        expect(w.result()).toMatchObject({ ok: false, reason: 'no-path' });
        expect(w.sends).toEqual(['walk to (3090, 3505)']);
    });

    test('a route along the edge, all of it south of z 3520, is walked', async () => {
        const w = await walk(standing(south), 3100, 3510, 0, { paths: fakePaths(alongTheEdge) });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
    });

    test('a walk that starts in the Wilderness may leave it, by a route through the Wilderness', async () => {
        const inside = { x: 3090, z: 3525 };
        const paths = fakePaths(() => ({
            success: true,
            reachedDestination: true,
            waypoints: route({ x: 3090, z: 3521 }, { x: 3100, z: 3521 }, { x: 3100, z: 3510 }),
        }));
        const w = await walk(standing(inside), 3100, 3510, 0, { paths });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
    });

    test('a destination in the Wilderness is not refused here (preflight and the guard own that)', async () => {
        const w = await walk(standing(south), 3090, 3525, 0);
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
    });
});

/** A client that walks each click by its own way over the real map (`walking`'s `turns`). */
const clientWay = (click: Tile, at: Tile) =>
    collisionPaths.findPath({ ...at, level: 0 }, click, []).waypoints.slice(0, -1);

/**
 * A client whose state trails the server by `lag` ticks (the lite client's default is 1). It routes each click by its
 * own way from the tile it shows, or with `routesFrom: 'server'` from where the bot is, and the server walks that from
 * where the bot really is, `late` ticks after the next. `entered` lists the Wilderness tiles stood on.
 */
function trailingClient(from: Tile, { lag = 1, late = 0, routesFrom = 'shown' as 'shown' | 'server' } = {}) {
    let at = from;
    let way: Tile[] = [];
    const clicks: { way: Tile[]; wait: number }[] = [];
    const shownAt = [from];
    let moving = false;
    const entered: string[] = [];
    const run: Effect = s => {
        for (const c of clicks) c.wait--;
        while (clicks[0] && clicks[0].wait < 0) way = clicks.shift()!.way;
        for (let i = 0; i < 2 && way.length; i++) {
            const to = way[0]!;
            at = { x: at.x + Math.sign(to.x - at.x), z: at.z + Math.sign(to.z - at.z) };
            if (isInWilderness(0, at.x, at.z)) entered.push(`${at.x},${at.z}`);
            if (at.x === to.x && at.z === to.z) way.shift();
        }
        shownAt.push(at);
        return world(s)
            .player({ at: shownAt.at(-1 - lag) ?? from })
            .build();
    };
    const react: React = (action, state) => {
        if (action.type !== 'walkTo') return undefined;
        const p = state.player!;
        const src = routesFrom === 'server' ? at : { x: p.worldX, z: p.worldZ };
        clicks.push({ way: collisionPaths.findPath({ ...src, level: 0 }, action, []).waypoints, wait: late });
        if (moving) return undefined;
        moving = true;
        return run;
    };
    return { react, entered };
}

/**
 * The pathfinder whose shortest route from west of 3100 to the destination crosses the ditch, and whose route with a
 * wall in the way does not; any other query is open ground.
 */
const roundable = () =>
    fakePaths((from, to, _avoid, occupied = []) => {
        const open = { success: true, reachedDestination: true, waypoints: route(to) };
        if (occupied.length) return { ...open, waypoints: route({ x: 3090, z: 3495 }, { x: 3100, z: 3495 }, to) };
        return from.x === 3090 && to.x === 3100 ? clipping(from, to, []) : open;
    });

describe('walkTo: round the Wilderness', () => {
    test('the way round is walked when the shortest route crosses it', async () => {
        const paths = roundable();
        const w = await walk(standing(EDGEVILLE), 3100, 3510, 0, { paths });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.at()).toEqual({ x: 3100, z: 3510 });
        // The destination is within a leg's margin of the ditch, so the wall stands on the edge itself.
        const walled = paths.queries.find(q => q.occupied.length)!.occupied;
        expect(walled).toContainEqual({ x: 3090, z: 3520 });
        expect(walled.every(t => t.z >= 3520)).toBe(true);
    });

    test('far from the edge it is walled off by the legs margin', async () => {
        const paths = roundable();
        await walk(standing({ x: 3090, z: 3490 }), 3100, 3490, 0, { paths });
        expect(paths.queries.find(q => q.occupied.length)!.occupied).toContainEqual({ x: 3090, z: 3502 });
    });

    test('a way round that stops short of the destination is not taken: no-path', async () => {
        const paths = fakePaths((from, to, _avoid, occupied = []) =>
            occupied.length
                ? { success: true, reachedDestination: false, waypoints: route({ x: 3090, z: 3505 }) }
                : clipping(from, to, []),
        );
        const w = await walk(standing(EDGEVILLE), 3100, 3510, 0, { paths });
        expect(w.result()).toMatchObject({ ok: false, reason: 'no-path' });
        expect(w.result().message).toContain('no way round');
        expect(w.sends).toEqual([]);
    });

    test.each([
        ['Edgeville bank to the Dwarven Mine entrance', { x: 3111, z: 3497 }, { x: 3018, z: 3450 }, 0, undefined],
        ['along the ditch, the first turn 2 tiles off', { x: 3212, z: 3517 }, { x: 3316, z: 3517 }, 1, undefined],
        // No route reaches this tile: the walk ends where the routes stop, past the corner.
        ['out of the east side', { x: 3400, z: 3540 }, { x: 3302, z: 3490 }, 0, { x: 3335, z: 3513 }],
    ])('%s: no tile the client walks is in the Wilderness', async (_name, from, to, tolerance, stops) => {
        const entered: string[] = [];
        // Every tile of the client's way is looked at.
        const see = (_from: Tile, step: Tile) => {
            if (isInWilderness(0, step.x, step.z)) entered.push(`${step.x},${step.z}`);
            return false;
        };
        const driver = new TimelineDriver(standing(from), { react: walking(undefined, see, clientWay) });
        const run = await interpret(
            walkTo({ ...OP_ALONE, state: () => driver.state(), pathfinder: collisionPaths }, to.x, to.z, tolerance),
            { driver },
        );
        expect(entered).toEqual([]);
        expect(run).toMatchObject({ kind: 'returned', value: { ok: !stops } });
        const end = driver.state().player!;
        const want = stops ?? to;
        expect(Math.max(Math.abs(end.worldX - want.x), Math.abs(end.worldZ - want.z))).toBeLessThanOrEqual(tolerance);
    });

    test.each([
        ['along the ditch', { x: 3212, z: 3517 }, { x: 3316, z: 3517 }, 1, {}],
        // A state 2 ticks old shows no movement for the first ticks of a leg: a turn that had to be stood on read as
        // stuck, and three of them ended the walk.
        ['a state 2 ticks old', { x: 3110, z: 3512 }, { x: 3074, z: 3505 }, 0, { lag: 2, late: 1 }],
        // The straight line from the bot to a turn crosses a blocked tile: clicked, the bot stood by it until time ran out.
        [
            'every click a tick late',
            { x: 3093, z: 3511 },
            { x: 3182, z: 3519 },
            1,
            { lag: 2, late: 1, routesFrom: 'server' },
        ],
    ] as const)('under a state that trails, %s: arrives, outside the Wilderness', async (_name, from, to, tol, how) => {
        const client = trailingClient(from, how);
        const driver = new TimelineDriver(standing(from), { react: client.react });
        const run = await interpret(
            walkTo({ ...OP_ALONE, state: () => driver.state(), pathfinder: collisionPaths }, to.x, to.z, tol),
            {
                driver,
            },
        );
        expect(client.entered).toEqual([]);
        expect(run).toMatchObject({ kind: 'returned', value: { ok: true } });
    });

    test('a walk started while the bot is still on its way to the last one checks its click from there too', async () => {
        const paths = straightPaths();
        const driver = new TimelineDriver(standing({ x: 3090, z: 3510 }), { react: walking() });
        const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder: paths };
        // Cut off by its budget 4 tiles or more short of its click.
        await interpret(walkTo(ctx, 3110, 3510, 0, { maxTicks: 3 }), { driver });
        const at = driver.state().player!.worldX;
        expect(at).toBeLessThan(3106);
        const before = paths.queries.length;
        await interpret(walkTo(ctx, 3100, 3490, 0), { driver });
        const checkedFrom = paths.queries.slice(before).map(q => `${q.from.x},${q.from.z}`);
        expect(checkedFrom).toContain('3110,3510');
        // And from where a state that trails may have left it behind: 2 and 4 tiles on.
        expect(checkedFrom).toContain(`${at + 2},3510`);
        expect(checkedFrom).toContain(`${at + 4},3510`);
    });

    test('a tile of a leg that a loc or wall blocks is not clicked', async () => {
        // The straight line from the bot to the turn ends on a blocked tile: the client would go beside it its own way.
        const turns = full({ x: 3100, z: 3510 }, { x: 3100, z: 3505 });
        const w = await walk(standing({ x: 3090, z: 3510 }), 3100, 3505, 0, {
            paths: fakePaths(turns, [], (x, z) => x === 3100 && z === 3510),
        });
        expect(w.sends[0]).toBe('walk to (3099, 3510)');
    });

    test('the shortest route from Edgeville bank to the Dwarven Mine entrance does cross the ditch', () => {
        const straight = collisionPaths.findPath({ x: 3111, z: 3497, level: 0 }, { x: 3018, z: 3450 }, []);
        expect(straight.waypoints.some(t => isInWilderness(0, t.x, t.z))).toBe(true);
    });
});

describe('walkTo: tolerance (ported from sdk/test/walkto-tolerance.test.ts)', () => {
    test('tolerance 0 reaches the exact tile; an intermediate waypoint is only passed within 2', async () => {
        // Further than one leg goes.
        const paths = fakePaths(full({ x: 3235, z: 3200 }, { x: 3240, z: 3200 }));
        const states = world()
            .player({ at: { x: 3200, z: 3200 } })
            .series(1);
        const w = await walk(states, 3240, 3200, 0, { paths });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.at()).toEqual({ x: 3240, z: 3200 });
        // Running 2 tiles a tick, the bot is within 2 of (3235, 3200) at tick 17, one tick before it
        // could stand on it: the next leg goes then.
        expect(w.sends).toEqual(['walk to (3235, 3200)', 'walk to (3240, 3200)']);
        expect(w.sentAt).toEqual([0, 17]);
    });

    test('tolerance 1 accepts a diagonally adjacent tile, with no route asked for', async () => {
        const paths = straightPaths();
        const w = await walk(standing({ x: 3201, z: 3201 }), 3200, 3200, 1, { paths });
        expect(w.result()).toEqual({ ok: true, message: 'Already at destination' });
        expect(paths.queries).toHaveLength(0);
    });
});

describe('walkTo: maxRouteTiles', () => {
    // A tile 8 away as the crow flies, reached by a 60-tile detour round a pond.
    const detour = fakePaths(full({ x: 3200, z: 3260 }, { x: 3208, z: 3260 }, { x: 3208, z: 3200 }));
    test('a first route longer than the limit is refused before a step is taken', async () => {
        const w = await walk(standing({ x: 3200, z: 3200 }), 3208, 3200, 0, { paths: detour, maxRouteTiles: 20 });
        expect(w.result()).toEqual({
            ok: false,
            reason: 'no-path',
            message: 'Route to (3208, 3200) from (3200, 3200) is 128 tiles, over the 20 allowed',
        });
        expect(w.sends).toEqual([]);
        expect(ROUTE_TOO_LONG.test(w.result().message)).toBe(true);
    });

    test('a route within the limit is walked, and with no limit any route is', async () => {
        const near = await walk(standing({ x: 3200, z: 3200 }), 3208, 3200, 0, { maxRouteTiles: 20 });
        expect(near.result()).toEqual({ ok: true, message: 'Arrived' });
        const far = await walk(standing({ x: 3200, z: 3200 }), 3208, 3200, 0, { paths: detour });
        expect(far.sends).toContain('walk to (3200, 3260)');
    });
});

const empty: Router = () => ({ success: true, waypoints: [] });

describe('walkTo: no route', () => {
    test('a failed query is asked again a tick later, then reported with its error', async () => {
        const paths = fakePaths(() => ({ success: false, waypoints: [], error: 'no route' }));
        const w = await walk(standing({ x: 3200, z: 3200 }), 3210, 3200, 0, { paths });
        expect(w.result()).toEqual({
            ok: false,
            reason: 'no-path',
            message: 'No path to (3210, 3200) from (3200, 3200): no route',
        });
        expect(paths.queries).toHaveLength(2);
        expect(w.driver.state().tick).toBe(1);
    });

    test('an empty route says whether the destination tile itself is blocked', async () => {
        const wall = await walk(standing({ x: 3200, z: 3200 }), 3210, 3200, 0, {
            paths: fakePaths(empty, [], (x, z) => x === 3210 && z === 3200),
        });
        expect(wall.result().message).toBe('No path to (3210, 3200) from (3200, 3200): destination tile is blocked');
        const open = await walk(standing({ x: 3200, z: 3200 }), 3210, 3200, 0, { paths: fakePaths(empty) });
        expect(open.result().message).toBe('No path to (3210, 3200) from (3200, 3200): no waypoints');
    });

    test('no player state is no-player', async () => {
        const w = await walk([{ ...world().build(), player: null }], 3210, 3200);
        expect(w.result()).toEqual({ ok: false, reason: 'no-player', message: 'No player state' });
    });
});

// A corridor north from (3200, 3200): a wall at z 3205 with a door in it at (3200, 3205) and, for the
// routes round, a gap at x 3203. The door blocks the way while it offers Open.
const START = { x: 3200, z: 3200 };
const DEST = { x: 3200, z: 3215 };
const DOOR = door(3200, 3205);
const DOOR_ID = 1530;
const GAP_X = 3203;
const corridor = (opts: { doorOptions?: string[] | null } = {}) => {
    let w = world().player({ at: START });
    if (opts.doorOptions !== null)
        w = w.loc('Door', DOOR.x, DOOR.z, { id: DOOR_ID, options: opts.doorOptions ?? ['Open'] });
    return w.series(1);
};
const isShut = (s: BotWorldState, at: Tile) =>
    s.nearbyLocs.some(
        l => l.x === at.x && l.z === at.z && l.optionsWithIndex.some(o => o.text === 'Open' || o.text === 'Unlock'),
    );
/** The wall: crossing z 3205 needs the gap, or the door's tile while the door is not shut. */
const wall: Blocked = (from, to, s) => {
    const crosses = from.z < DOOR.z !== to.z < DOOR.z;
    if (!crosses || to.x === GAP_X) return false;
    return to.x !== DOOR.x || isShut(s, DOOR);
};
const throughDoor = fakePaths(full(DOOR, DEST), [DOOR]);
const openDoor = world()
    .loc('Door', DOOR.x, DOOR.z, { id: DOOR_ID + 1, options: ['Close'] })
    .build().nearbyLocs[0]!;

const openAt = (l: NearbyLoc): NearbyLoc => ({ ...openDoor, distance: l.distance });

type DoorAnswer = 'armour' | 'open' | 'locked' | 'no-key' | 'cant-reach' | 'ignore';
/**
 * The door answers each Open in turn (the last answer repeats): it opens from the next tick on, or the
 * game says it is locked or out of reach, or nothing happens.
 */
function doorAnswers(...answers: DoorAnswer[]) {
    let n = 0;
    let opened = false;
    return (action: BotAction): Effect | undefined => {
        if (action.type !== 'interactLoc' || !/^(Open|Unlock) Door$/.test(action.reason ?? '')) return undefined;
        const answer = answers[Math.min(n++, answers.length - 1)];
        if (answer === 'ignore') return undefined;
        if (answer === 'open') {
            if (opened) return undefined;
            opened = true;
            return s => ({
                ...s,
                nearbyLocs: s.nearbyLocs.map(l => (l.x === DOOR.x && l.z === DOOR.z ? openAt(l) : l)),
            });
        }
        const text =
            answer === 'armour'
                ? 'Suddenly the suit of armour comes to life!'
                : answer === 'locked'
                  ? 'The door is locked.'
                  : answer === 'no-key'
                    ? 'You need a key.'
                    : "I can't reach that!";
        let said = false;
        // Said once, on the next tick.
        return s => {
            if (said) return s;
            said = true;
            return world(s).message(text).build();
        };
    };
}

describe('walkTo: doors', () => {
    // The memory of locked doors is the process's: each test starts with none.
    beforeEach(clearLockedDoors);
    afterEach(clearLockedDoors);

    test('a door on the route is opened as the bot comes within reach, then walked through', async () => {
        const w = await walk(corridor(), DEST.x, DEST.z, 0, {
            paths: throughDoor,
            blocked: wall,
            react: doorAnswers('open'),
        });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['Open Door', 'walk to (3200, 3215)']);
        expect(w.at()).toEqual(DEST);
    });

    test('a door that does not open is tried again from beside it', async () => {
        const w = await walk(corridor(), DEST.x, DEST.z, 0, {
            paths: throughDoor,
            blocked: wall,
            react: doorAnswers('ignore', 'open'),
        });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['Open Door', 'walk to (3200, 3204)', 'Open Door', 'walk to (3200, 3215)']);
        // The first open waited its full DOOR_OPEN_TICKS.
        expect(w.sentAt[1]).toBe(DOOR_OPEN_TICKS);
    });

    test('three doors no route knows, opened one by one as the bot sticks: each is a new start, not a route without progress', async () => {
        const doors = [3201, 3202, 3203].map(x => ({ x, z: START.z + 1 }));
        const shut = doors.reduce(
            (w, d) => w.loc('Door', d.x, d.z, { id: DOOR_ID, options: ['Open'] }),
            world().player({ at: START }),
        );
        const w = await walk(shut.series(1), 3240, START.z, 0, {
            paths: fakePaths(
                full({ x: 3220, z: 3200 }, { x: 3220, z: 3230 }, { x: 3240, z: 3230 }, { x: 3240, z: START.z }),
            ),
            blocked: (_from, _to, s) => doors.some(d => isShut(s, d)),
            react: a =>
                a.type === 'interactLoc'
                    ? s => ({ ...s, nearbyLocs: s.nearbyLocs.filter(l => l.x !== a.x || l.z !== a.z) })
                    : undefined,
        });
        expect(w.result()).toMatchObject({ ok: true });
        expect(w.sends.filter(m => m === 'Open Door')).toHaveLength(3);
    });

    test('a door that wakes a suit of armour is opened again at once, once per suit', async () => {
        const w = await walk(corridor(), DEST.x, DEST.z, 0, {
            paths: throughDoor,
            blocked: wall,
            react: doorAnswers('armour', 'armour', 'open'),
        });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['Open Door', 'Open Door', 'Open Door', 'walk to (3200, 3215)']);
        expect(w.sentAt[2]).toBeLessThan(DOOR_OPEN_TICKS);
    });

    test('a door that walks the bot through and shuts is not walked back across', async () => {
        const before = { x: DOOR.x, z: DOOR.z - 1 };
        const paths = fakePaths(full(before, DOOR, DEST), [{ ...DOOR, angle: 3 }]);
        // Through to the far side of the door's wall, the door shut behind it.
        const passes = (action: BotAction): Effect | undefined =>
            action.type === 'interactLoc'
                ? s => ({ ...world(s).player({ at: DOOR }).build(), nearbyLocs: [] })
                : undefined;
        const open = world()
            .player({ at: START })
            .loc('Door', DOOR.x, DOOR.z, { id: DOOR_ID, options: ['Open'] });
        const w = await walk(open.series(1), DEST.x, DEST.z, 0, { paths, blocked: wall, react: passes });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['Open Door', 'walk to (3200, 3215)']);
    });

    test('an ordinary door opened from the far side of its line keeps the waypoints past it', async () => {
        // East of the building and level with its south wall's inside: round to the doorstep, then in through the door.
        const east = { x: DOOR.x + 6, z: DOOR.z };
        const step = { x: DOOR.x, z: DOOR.z - 1 };
        const inside = { x: DOOR.x, z: DOOR.z + 2 };
        const beyond = { x: DOOR.x + 8, z: DOOR.z + 2 };
        const paths = fakePaths(full(step, DOOR, inside, beyond), [{ ...DOOR, angle: 3 }]);
        // The server walks the bot to the doorstep and opens the door, which stays open.
        const opens = (action: BotAction): Effect | undefined =>
            action.type === 'interactLoc'
                ? s => ({ ...world(s).player({ at: step }).build(), nearbyLocs: s.nearbyLocs.map(openAt) })
                : undefined;
        const shut = world()
            .player({ at: east })
            .loc('Door', DOOR.x, DOOR.z, { id: DOOR_ID, options: ['Open'] });
        const w = await walk(shut.series(1), beyond.x, beyond.z, 0, { paths, react: opens });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['Open Door', `walk to (${beyond.x}, ${beyond.z})`]);
    });

    test('a locked door is routed around from the next route on', async () => {
        const paths = fakePaths(
            (_from, _to, avoid) =>
                avoid.length
                    ? {
                          success: true,
                          reachedDestination: true,
                          waypoints: route({ x: GAP_X, z: 3204 }, { x: GAP_X, z: 3206 }, DEST),
                      }
                    : { success: true, reachedDestination: true, waypoints: route(DOOR, DEST) },
            [DOOR],
        );
        const w = await walk(corridor(), DEST.x, DEST.z, 0, { paths, blocked: wall, react: doorAnswers('locked') });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(paths.queries.map(q => q.avoid)).toEqual([[], [DOOR]]);
        expect(w.logs).toEqual(['walk: door at (3200, 3205) is locked; routing around it']);
        expect(w.sends.filter(s => s === 'Open Door')).toHaveLength(1);
    });

    test('a door found locked is routed around from the first route of the later walks of the process, until it may have been unlocked', async () => {
        const [south, north] = [{ x: DEST.x, z: 3204 }, DEST];
        const paths = fakePaths(
            (from, to, avoid) =>
                avoid.length
                    ? {
                          success: true,
                          reachedDestination: true,
                          waypoints: route(
                              ...(to.z > from.z
                                  ? [
                                        { x: GAP_X, z: 3204 },
                                        { x: GAP_X, z: 3206 },
                                    ]
                                  : [
                                        { x: GAP_X, z: 3206 },
                                        { x: GAP_X, z: 3204 },
                                    ]),
                              to,
                          ),
                      }
                    : { success: true, reachedDestination: true, waypoints: route(DOOR, to) },
            [DOOR],
        );
        const { paths: routed, turns } = turning(paths);
        const driver = new TimelineDriver(corridor(), {
            react: walking(doorAnswers('locked'), wall, turns),
        });
        const mk = () => ({ ...OP_ALONE, state: () => driver.state(), pathfinder: routed });
        const opens = () => driver.commands.filter(c => c.type === 'send' && c.action.reason === 'Open Door').length;
        const go = (x: number, z: number) => interpret(walkTo(mk(), x, z, 0), { driver });
        await go(north.x, north.z);
        expect(opens()).toBe(1);
        // Back and again, each walk a run of its own: the first route already avoids the door.
        await go(south.x, south.z);
        await go(north.x, north.z);
        expect(opens()).toBe(1);
        expect(paths.queries.at(-1)?.avoid).toEqual([DOOR]);
        // Past its time it may be unlocked: the next walk tries it again.
        await interpret(ticks(LOCKED_DOOR_TTL_TICKS), { driver });
        await go(south.x, south.z);
        await go(north.x, north.z);
        expect(opens()).toBe(2);
    });

    test('a remembered locked door that is the only way is tried afresh', async () => {
        const paths = fakePaths(
            (_from, _to, avoid) =>
                avoid.length
                    ? { success: false, waypoints: [], error: 'no route' }
                    : { success: true, reachedDestination: true, waypoints: route(DOOR, DEST) },
            [DOOR],
        );
        const driver = new TimelineDriver(corridor(), {
            react: walking(doorAnswers('locked', 'open'), wall),
        });
        const mk = () => ({ ...OP_ALONE, state: () => driver.state(), pathfinder: paths });
        const opens = () => driver.commands.filter(c => c.type === 'send' && c.action.reason === 'Open Door').length;
        const first = await interpret(walkTo(mk(), DEST.x, DEST.z, 0), { driver });
        expect(first.kind === 'returned' && first.value.ok).toBe(false);
        expect(opens()).toBe(1);
        // The next walk starts avoiding it, finds no way, forgets it and opens it.
        const second = await interpret(walkTo(mk(), DEST.x, DEST.z, 0), { driver });
        expect(second.kind === 'returned' && second.value.ok).toBe(true);
        expect(opens()).toBe(2);
    });

    test('the toll gate found impassable without coins is not remembered', async () => {
        const gate = door(3268, 3227);
        const west = { x: 3262, z: 3227 };
        const east = { x: 3275, z: 3227 };
        // The first route runs through the gate (as when the coins were spent on the way), the rest find none.
        let queries = 0;
        const paths = fakePaths(
            () =>
                queries++ === 0
                    ? { success: true, reachedDestination: true, waypoints: route(gate, east) }
                    : { success: false, waypoints: [], error: 'no route' },
            [gate],
        );
        const at = (coins: number) => {
            const w = world()
                .player({ at: west })
                .loc('Large door', gate.x, gate.z, { id: 1, options: ['Open'] });
            return (coins ? w.inv('Coins', coins) : w).series(1);
        };
        const poor = new TimelineDriver(at(0), { react: walking() });
        await interpret(walkTo({ ...OP_ALONE, state: () => poor.state(), pathfinder: paths }, east.x, east.z, 0), {
            driver: poor,
        });
        expect(poor.commands.some(c => c.type === 'log' && /Al Kharid toll gate/.test(c.msg))).toBe(true);
        // Later with the coins the first route does not avoid the gate.
        paths.queries.length = 0;
        const rich = new TimelineDriver(at(100), { react: walking() });
        await interpret(walkTo({ ...OP_ALONE, state: () => rich.state(), pathfinder: paths }, east.x, east.z, 0), {
            driver: rich,
        });
        expect(paths.queries[0]?.avoid).toEqual([]);
    });

    test('a door whose op is Unlock is unlocked like an Open', async () => {
        const w = await walk(corridor({ doorOptions: ['Unlock'] }), DEST.x, DEST.z, 0, {
            paths: throughDoor,
            blocked: wall,
            react: doorAnswers('open'),
        });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['Unlock Door', 'walk to (3200, 3215)']);
    });

    test('an Unlock that needs a key fails cleanly: routed around once, no retry loop', async () => {
        const paths = fakePaths(
            (_from, _to, avoid) =>
                avoid.length
                    ? { success: false, waypoints: [], error: 'no route around the door' }
                    : { success: true, reachedDestination: true, waypoints: route(DOOR, DEST) },
            [DOOR],
        );
        const w = await walk(corridor({ doorOptions: ['Unlock'] }), DEST.x, DEST.z, 0, {
            paths,
            blocked: wall,
            react: doorAnswers('no-key'),
        });
        expect(w.result()).toEqual({
            ok: false,
            reason: 'no-path',
            message: 'No path to (3200, 3215) from (3200, 3204): no route around the door',
        });
        expect(w.logs).toEqual(['walk: door at (3200, 3205) is locked; routing around it']);
        expect(w.sends.filter(s => s === 'Unlock Door')).toHaveLength(1);
    });

    test('a door out of reach three times is routed around; with no other route the walk has no path', async () => {
        const paths = fakePaths(
            (_from, _to, avoid) =>
                avoid.length
                    ? { success: false, waypoints: [], error: 'no route around the door' }
                    : { success: true, reachedDestination: true, waypoints: route(DOOR, DEST) },
            [DOOR],
        );
        const w = await walk(corridor(), DEST.x, DEST.z, 0, { paths, blocked: wall, react: doorAnswers('cant-reach') });
        expect(w.result()).toEqual({
            ok: false,
            reason: 'no-path',
            message: 'No path to (3200, 3215) from (3200, 3204): no route around the door',
        });
        expect(w.logs).toEqual([
            'walk: door at (3200, 3205) out of reach (attempt 1/3)',
            'walk: door at (3200, 3205) out of reach (attempt 2/3)',
            'walk: door at (3200, 3205) out of reach 3 times; routing around it',
        ]);
        // Each attempt is two opens, the second from beside the door.
        expect(w.sends.filter(s => s === 'Open Door')).toHaveLength(6);
    });

    test('an Open the client refuses to send is logged and fails that attempt without a wait', async () => {
        const w = await walk(corridor(), DEST.x, DEST.z, 0, {
            paths: throughDoor,
            blocked: wall,
            respond: a => (a.reason === 'Open Door' ? { success: false, message: 'no route to the door' } : undefined),
        });
        expect(w.logs[0]).toBe('walk: Open on Door at (3200, 3205) not sent: no route to the door');
        // Refused at once, not after DOOR_OPEN_TICKS: the walk beside the door goes the same tick.
        expect(w.sentAt.slice(0, 2)).toEqual([0, 0]);
    });

    test('a door the scene does not show (only the collision data has it) is walked past', async () => {
        const w = await walk(corridor({ doorOptions: null }), DEST.x, DEST.z, 0, { paths: throughDoor });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['walk to (3200, 3215)']);
    });

    test('a door already open is walked through with no Open sent', async () => {
        const w = await walk(corridor({ doorOptions: ['Close'] }), DEST.x, DEST.z, 0, {
            paths: throughDoor,
            blocked: wall,
        });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['walk to (3200, 3215)']);
    });

    test('a gate no route knows is opened once the walk stops getting closer', async () => {
        // A straight route: the pathfinder thinks the wall has no door, and the bot runs into it.
        const w = await walk(corridor(), DEST.x, DEST.z, 0, { blocked: wall, react: doorAnswers('open') });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends.filter(s => s === 'Open Door')).toHaveLength(1);
        expect(w.at()).toEqual(DEST);
    });
});

/** The wall with neither door nor gap. */
const solid: Blocked = (from, to) => from.z < DOOR.z !== to.z < DOOR.z;

describe('walkTo: giving up', () => {
    test('a wall with nothing to open is stuck after three routes that get no closer', async () => {
        const w = await walk(corridor({ doorOptions: null }), DEST.x, DEST.z, 0, { blocked: solid });
        expect(w.result()).toEqual({ ok: false, reason: 'stuck', message: 'Stuck at (3200, 3204)' });
    });

    test('a stuck leg that still got closer counts as progress: three more routes, stuck where the bot stands', async () => {
        // One tile short of the wall: the first leg moves a tile (stuck) and the walk is a tile closer.
        const paths = straightPaths();
        const states = world()
            .player({ at: { x: 3200, z: 3203 } })
            .series(1);
        const w = await walk(states, DEST.x, DEST.z, 0, { paths, blocked: solid });
        expect(w.result()).toEqual({ ok: false, reason: 'stuck', message: 'Stuck at (3200, 3204)' });
        expect(paths.queries).toHaveLength(4);
    });

    test('fifty routes that each get a little closer give up where the bot stands', async () => {
        const paths = fakePaths(from => ({
            success: true,
            reachedDestination: false,
            waypoints: route({ x: from.x, z: from.z + 3 }),
        }));
        const w = await walk(standing(START), 3200, 3400, 3, { paths });
        expect(w.result()).toEqual({
            ok: false,
            reason: 'gave-up',
            message: 'Could not reach (3200, 3400) - stopped at (3200, 3300)',
        });
        expect(paths.queries).toHaveLength(50);
    });
});

describe('walkTo: the tick budget', () => {
    test('a walk past its budget ends timeout where the bot stands', async () => {
        const w = await walk(standing(START), 3200, 3240, 0, { maxTicks: 4 });
        expect(w.result()).toEqual({
            ok: false,
            reason: 'timeout',
            message: 'Walk to (3200, 3240) ran out of its 4 ticks at (3200, 3208)',
        });
        expect(w.driver.state().tick).toBe(4);
    });

    test('the budget comes from the first route, partial routes counted on to the destination, capped', () => {
        expect(walkBudgetTicks(10)).toBe(WALK_BASE_TICKS + 10 * WALK_TICKS_PER_TILE);
        expect(walkBudgetTicks(10_000)).toBe(WALK_MAX_TICKS);
        expect(walkBudgetTicks(10, 30)).toBe(30);
    });

    test("a step's ticks left, less the reserve, caps the walk's budget", async () => {
        const w = await walk(standing(START), 3200, 3240, 0, { stepBudget: 10, reserveTicks: 4 });
        expect(w.result()).toEqual({
            ok: false,
            reason: 'timeout',
            message: 'Walk to (3200, 3240) ran out of its 6 ticks at (3200, 3212)',
        });
        expect(w.driver.state().tick).toBe(6);
    });

    test('the default reserve is WALK_RESERVE_TICKS, and a budget roomier than the route leaves the walk alone', async () => {
        const capped = await walk(standing(START), 3200, 3240, 0, { stepBudget: 10 });
        expect(capped.result().message).toBe(
            `Walk to (3200, 3240) ran out of its ${10 - WALK_RESERVE_TICKS} ticks at (3200, ${3200 + 2 * (10 - WALK_RESERVE_TICKS)})`,
        );
        const roomy = await walk(standing(START), 3200, 3240, 0, { stepBudget: 1000 });
        expect(roomy.result()).toEqual({ ok: true, message: 'Arrived' });
    });

    test('a step with no ticks left past the reserve is no-time, nothing sent', async () => {
        const paths = straightPaths();
        const w = await walk(standing(START), 3200, 3240, 0, { paths, stepBudget: 5, reserveTicks: 5 });
        expect(w.result()).toEqual({
            ok: false,
            reason: 'no-time',
            message: 'No time to walk to (3200, 3240): the step has 5 ticks left and needs 5 after the walk',
        });
        expect(w.sends).toEqual([]);
        expect(paths.queries).toHaveLength(0);
        // Already there needs no time.
        const there = await walk(standing(START), 3200, 3201, 3, { stepBudget: 0 });
        expect(there.result()).toEqual({ ok: true, message: 'Already at destination' });
    });

    test('a short walk that cannot get anywhere ends within its short budget', async () => {
        // The bot never moves (every step refused) and a door that never answers sits on the route.
        const w = await walk(corridor(), DEST.x, DEST.z, 0, {
            paths: throughDoor,
            blocked: () => true,
            react: doorAnswers('ignore'),
        });
        // 15 tiles of route: WALK_BASE_TICKS plus two a tile.
        const budget = walkBudgetTicks(15);
        expect(w.result()).toEqual({
            ok: false,
            reason: 'timeout',
            message: `Walk to (3200, 3215) ran out of its ${budget} ticks at (3200, 3200)`,
        });
        expect(w.driver.state().tick).toBe(budget);
    });
});

describe('walkTo under guards', () => {
    test('an abort guard firing mid-walk cancels the walk: no send after it', async () => {
        const abort: Guard = {
            name: 'test-abort',
            policy: 'abort',
            when: s => s.tick >= 3,
            run: () => ({ fail: 'aborted' }),
        };
        const w = await walk(standing(START), 3200, 3240, 0, { guards: [abort] });
        expect(w.run).toEqual({ kind: 'aborted', by: 'test-abort', outcome: { fail: 'aborted' } });
        expect(w.sends).toEqual(['walk to (3200, 3240)']);
        expect(w.driver.state().tick).toBe(3);
    });

    test('a suspend guard runs inside a leg and the walk carries on to arrive', async () => {
        let ran = 0;
        const suspend: Guard = {
            name: 'test-suspend',
            policy: 'suspend',
            when: s => s.tick === 2 && ran === 0,
            *run() {
                ran++;
                yield* ticks(1);
            },
        };
        const w = await walk(standing(START), 3200, 3210, 0, { guards: [suspend] });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(ran).toBe(1);
    });
});

const sentTiles = (sends: string[]) =>
    sends.map(s => {
        const m = /\((\d+), (\d+)\)$/.exec(s)!;
        return { x: Number(m[1]), z: Number(m[2]) };
    });

describe('walkTo: legs beyond the client scene', () => {
    // The fake player stands at its scene's centre (52, 52), so the scene reaches 47 tiles each way (SCENE_MARGIN 4).
    // Brimhaven's west side: the route's 37-tile diagonal to (2803, 3110) is inside it and is one send.
    const west = { x: 2766, z: 3147 };
    const near = { x: 2803, z: 3110 };
    const far = { x: 2840, z: 3090 };
    test('a waypoint inside the scene is one send, however long', async () => {
        const w = await walk(standing(west), near.x, near.z, 2, { paths: fakePaths(full(near)) });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual([`walk to (${near.x}, ${near.z})`]);
    });

    test('a waypoint beyond the scene is walked as hops that end inside it, then the waypoint', async () => {
        const w = await walk(standing(west), far.x, far.z, 2, { paths: fakePaths(full(far)) });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        const tiles = sentTiles(w.sends);
        expect(tiles.length).toBeGreaterThan(1);
        expect(w.sends[0]).toMatch(new RegExp(`^${INTERIM_REASON}`));
        expect(tiles.at(-1)).toEqual(far);
        let from = west;
        for (const t of tiles) {
            expect(Math.max(Math.abs(t.x - from.x), Math.abs(t.z - from.z))).toBeLessThanOrEqual(47 + 3);
            from = t;
        }
    });

    test('a state without a scene position falls back to hops of HOP_TILES', async () => {
        const w = await walk(
            standing(west).map(s => ({ ...s, player: { ...s.player!, x: NaN, z: NaN } })),
            far.x,
            far.z,
            2,
            {
                paths: fakePaths(full(far)),
            },
        );
        expect(w.result().ok).toBe(true);
        expect(sentTiles(w.sends)[0]).toEqual({ x: west.x + HOP_TILES, z: west.z - 11 });
    });

    test('an interim tile that is not walkable sends the whole leg as before', async () => {
        const paths = fakePaths(full(far), [], (x, z) => x !== far.x && z !== far.z);
        const w = await walk(standing(west), far.x, far.z, 2, { paths });
        expect(w.sends[0]).toBe(`walk to (${far.x}, ${far.z}), no hop tile`);
    });

    test('a chain whose first hop goes nowhere ends the leg stuck instead of sending on', async () => {
        const w = await walk(standing(west), far.x, far.z, 2, { paths: fakePaths(full(far)), blocked: () => true });
        expect(w.result().ok).toBe(false);
        expect(w.sends.length).toBeLessThan(20);
    });
});

const no = () => false;
const yes = () => true;
const atDoorstep = (p: Tile) => p.z === 3212;

/** Turns every 4 tiles east of `from`, 32 tiles: one leg when nothing stops it. */
const eastward = (from: Tile) => Array.from({ length: 8 }, (_, i) => ({ x: from.x + 4 * (i + 1), z: from.z }));
const eastOf = (from: Tile) => fakePaths(full(...eastward(from)));
const clickedX = (sends: string[]) => sentTiles(sends).map(t => t.x);
/** A router whose new routes list only the turns still ahead, as the pathfinder's do. */
const turnsAhead =
    (turns: Tile[]): Router =>
    (from, to, avoid) =>
        full(...turns.filter(t => t.x > from.x))(from, to, avoid);

describe('walkTo: where a long leg has to stop', () => {
    test('open ground is one click', async () => {
        const w = await walk(standing(START), 3232, 3200, 0, { paths: eastOf(START) });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toEqual(['walk to (3232, 3200)']);
    });

    test('a turn within 2 tiles of a blocking NPC, and the one before it, are clicked', async () => {
        const states = world().player({ at: START }).npc('Crate', 3212, 3202, { id: CRATE_ID }).series(1);
        const w = await walk(states, 3232, 3200, 0, { paths: eastOf(START) });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(clickedX(w.sends)).toEqual([3208, 3212, 3232]);
    });

    test.each([
        ['just south of it, the turns are clicked', { x: 3090, z: 3510 }, 1, 0, 8],
        ['just west of it, the turns are clicked', { x: 2930, z: 3600 }, 0, 1, 8],
        ['well south of it, one click goes', { x: 3090, z: 3490 }, 1, 0, 1],
    ])('beside the Wilderness, %s', async (_name, from, dx, dz, clicks) => {
        const turns = Array.from({ length: 8 }, (_, i) => ({
            x: from.x + 4 * (i + 1) * dx,
            z: from.z + 4 * (i + 1) * dz,
        }));
        const end = turns.at(-1)!;
        const w = await walk(standing(from), end.x, end.z, 0, { paths: fakePaths(full(...turns)) });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends).toHaveLength(clicks);
    });

    test('a bot out of run energy does not skip a stop its leg timed out short of', async () => {
        // One step a tick, so a leg's ticks (LEG_SLACK) run out before it arrives.
        let stepped = -1;
        const oneStepATick = (_from: Tile, _to: Tile, s: BotWorldState) => {
            if (s.tick === stepped) return true;
            stepped = s.tick;
            return false;
        };
        const states = world().player({ at: START }).npc('Crate', 3220, 3202, { id: CRATE_ID }).series(1);
        const w = await walk(states, 3232, 3200, 0, {
            paths: fakePaths(turnsAhead(eastward(START))),
            blocked: oneStepATick,
        });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        const sent = clickedX(w.sends);
        expect(sent.filter(x => x === 3216).length).toBeGreaterThan(1);
        expect(sent.indexOf(3220)).toBeGreaterThan(sent.lastIndexOf(3216));
    });

    test('an NPC that moves onto a long leg is routed round soon after the bot stops at it', async () => {
        const crate = { x: 3210, z: 3200 };
        const round = [{ x: 3208, z: 3200 }, { x: 3210, z: 3201 }, { x: 3212, z: 3200 }, ...eastward(START).slice(3)];
        const paths = fakePaths((from, to, avoid, occupied = []) =>
            turnsAhead(occupied.length ? round : eastward(START))(from, to, avoid),
        );
        const states = world()
            .player({ at: START })
            .series(80, (b, i) => (i >= 2 ? b.npc('Crate', crate.x, crate.z, { id: CRATE_ID }) : b));
        const w = await walk(states, 3232, 3200, 0, {
            paths,
            blocked: (_from, to, s) => s.tick >= 2 && to.x === crate.x && to.z === crate.z,
        });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.driver.state().tick).toBeLessThan(30);
    });

    test('a door shut on a long leg is opened and the walk arrives', async () => {
        // In sight and open when the leg is clicked; another player shuts it before the bot gets there.
        const at = { x: 3208, z: 3200 };
        let open = false;
        const shut = (s: BotWorldState) => !open && s.tick >= 2;
        const states = world()
            .player({ at: START })
            .series(60, (b, i) => (i >= 2 ? b.loc('Door', at.x, at.z, { options: ['Open'] }) : b));
        const w = await walk(states, 3232, 3200, 0, {
            paths: fakePaths(turnsAhead(eastward(START)), [door(at.x, at.z)]),
            blocked: (from, to, s) => shut(s) && from.x < at.x && to.x >= at.x,
            react: a => {
                if (a.type !== 'interactLoc') return undefined;
                open = true;
                return s => ({ ...s, nearbyLocs: [] });
            },
        });
        expect(w.result()).toEqual({ ok: true, message: 'Arrived' });
        expect(w.sends[0]).toBe('walk to (3232, 3200)');
        expect(open).toBe(true);
        expect(w.driver.state().tick).toBeLessThan(40);
    });
});

describe('legEnd', () => {
    const path = Array.from({ length: 20 }, (_, i) => ({ x: 3200, z: 3200 + 4 * (i + 1) }));
    const from = { x: 3200, z: 3200 };

    test('a leg is 36 tiles of route', () => {
        expect(legEnd(from, path, 0, no, yes)).toBe(8);
        expect(legEnd(path[8]!, path, 9, no, yes)).toBe(17);
        expect(legEnd(path[17]!, path, 18, no, yes)).toBe(19);
    });

    test('a leg ends at the last waypoint in the scene', () => {
        expect(legEnd(from, path, 0, no, p => p.z <= 3216)).toBe(3);
    });

    test('a stop waypoint and the one before it are clicked', () => {
        expect(legEnd(from, path, 0, atDoorstep, yes)).toBe(1);
        expect(legEnd(path[1]!, path, 2, atDoorstep, yes)).toBe(2);
    });

    test('a winding route is cut where the straight line falls short of it', () => {
        const u = [
            { x: 3200, z: 3210 },
            { x: 3206, z: 3210 },
            { x: 3206, z: 3200 },
        ];
        expect(legEnd(from, u, 0, no, yes)).toBe(1);
    });

    test('a waypoint the bot stands on is passed, unless it is the last', () => {
        expect(legEnd(path[0]!, path, 0, p => p.z <= 3208, yes)).toBe(1);
        expect(legEnd(path[19]!, path, 19, no, yes)).toBe(19);
    });
});
