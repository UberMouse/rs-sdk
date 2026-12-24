// walkTo to another plane (a floor above or below, an underground area): through lib/connectors.ts.
import { describe, expect, test } from 'bun:test';
import { OP_ALONE } from '../../actions/context';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { CLIMB_MAX_TICKS } from '../../actions/climb';
import {
    defaultLevel,
    LEVELS_WAIT_TICKS,
    type WalkOptions,
    type WalkResult,
    walkTo,
    walkToSeen,
    timedOutAdvancing,
} from '../../actions/walk';
import { type Effect, TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { send, ticks } from '../../core/op';
import { fakePaths, onlyConnectors, straightPaths } from '../paths';
import { walking } from '../react';
import { chebyshev } from '../../lib/connectors';
import { castle, floorLocs, LANDING } from '../stairs';
import { world } from '../world';
import { returned } from './harness';

interface Run extends WalkOptions {
    react?: (action: BotAction, state: BotWorldState) => Effect | undefined;
    stepBudget?: number;
    /** Steps the bot cannot take (walls), as `walking` takes them. */
    blocked?: Parameters<typeof walking>[1];
}

/** Walks from `first` to (x, z), the world reacting as `react` (default Lumbridge castle). */
async function walk(first: BotWorldState, x: number, z: number, opts: Run = {}, tolerance = 2) {
    const driver = new TimelineDriver([first], { react: walking(opts.react ?? castle(), opts.blocked) });
    const startTick = driver.state().tick;
    const paths = straightPaths();
    const ctx = {
        ...OP_ALONE,
        state: () => driver.state(),
        pathfinder: paths,
        // The index's connectors without its moves: the scripted worlds here have none of the stiles on the way.
        walkWorld: onlyConnectors(),
        stepTicksLeft: () =>
            opts.stepBudget === undefined ? undefined : startTick + opts.stepBudget - driver.state().tick,
    };
    const { level, maxTicks, reserveTicks } = opts;
    const result = await returned(walkTo(ctx, x, z, tolerance, { level, maxTicks, reserveTicks }), driver);
    const sends = driver.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
    const options = sends.flatMap(s => (s.type === 'interactLoc' ? [s.optionIndex] : []));
    const p = driver.state().player!;
    return {
        result,
        sends,
        options,
        paths,
        driver,
        at: { level: p.level, x: p.worldX, z: p.worldZ },
    };
}

const ground = world().player({ at: { x: 3222, z: 3222, level: 0 } });
const onFloor = (level: number, x = LANDING.x, z = LANDING.z) => ({
    ...world().player({ at: { x, z, level } }).build(),
    nearbyLocs: floorLocs(level),
});
const castleGround = () => ({ ...ground.build(), nearbyLocs: floorLocs(0) });

// The destinations upstairs are in the castle's south-west part, which the south-west staircase (the scripted castle)
// serves; the north end is up the north tower's stairs (test/lib/connectors.test.ts).
describe('walkTo across levels: Lumbridge castle', () => {
    test('to the first floor: walks to the stairs, climbs once, walks on up there', async () => {
        const w = await walk(castleGround(), 3207, 3212, { level: 1 });
        expect(w.result).toEqual({ ok: true, message: 'Arrived' });
        expect(w.options).toEqual([1]);
        expect(w.at.level).toBe(1);
        expect(w.paths.queries[0]).toMatchObject({ to: LANDING });
        expect(w.driver.commands.some(c => c.type === 'log' && /climbed up/.test(c.msg))).toBe(true);
    });

    test('to the top floor: two climbs, the middle floor by its Climb-up option', async () => {
        const w = await walk(castleGround(), 3207, 3212, { level: 2 });
        expect(w.result.ok).toBe(true);
        expect(w.options).toEqual([1, 2]);
        expect(w.at.level).toBe(2);
    });

    test('down from the top floor to the ground: Climb-down on the top, op 3 in the middle', async () => {
        const w = await walk(onFloor(2), 3222, 3222, { level: 0 });
        expect(w.result.ok).toBe(true);
        expect(w.options).toEqual([1, 3]);
        expect(w.at.level).toBe(0);
        expect(Math.abs(w.at.x - 3222)).toBeLessThanOrEqual(2);
    });

    test("a destination on the bot's own level walks as before: no climb", async () => {
        const w = await walk(onFloor(1), 3205, 3228);
        expect(w.result.ok).toBe(true);
        expect(w.options).toEqual([]);
    });

    test('a destination tile on the same x and z but another level is not "already there"', async () => {
        const w = await walk(onFloor(0), LANDING.x, LANDING.z, { level: 1 });
        expect(w.result.ok).toBe(true);
        expect(w.at.level).toBe(1);
        expect(w.options).toEqual([1]);
    });
});

describe('walkTo across levels: failures', () => {
    test('a level no connector leads to is no-connector, nothing sent', async () => {
        const w = await walk(castleGround(), 3205, 3228, { level: 3 });
        expect(w.result).toMatchObject({ ok: false, reason: 'no-connector' });
        expect(w.result.message).toContain('level 3');
        expect(w.sends).toEqual([]);
    });

    test('a staircase the server refuses is climb-failed', async () => {
        const w = await walk(castleGround(), 3207, 3212, { level: 1, react: castle({ stuck: true }) });
        expect(w.result).toMatchObject({ ok: false, reason: 'climb-failed' });
        expect(w.result.message).toContain('Lumbridge castle stairs');
        expect(w.options).toEqual([1]);
    });

    test('a staircase out of sight is climb-failed, saying no loc', async () => {
        const w = await walk({ ...castleGround(), nearbyLocs: [] }, 3207, 3212, { level: 1 });
        expect(w.result).toMatchObject({ ok: false, reason: 'climb-failed' });
        expect(w.result.message).toContain('in sight');
    });

    test('a step with no ticks left is no-time; running out on the way is an advancing timeout', async () => {
        const none = await walk(castleGround(), 3207, 3212, { level: 1, stepBudget: 3 });
        expect(none.result).toMatchObject({ ok: false, reason: 'no-time' });
        expect(none.sends).toEqual([]);
        // Room for the leg to the stairs but not for the climb: the walk keeps CLIMB_MAX_TICKS back.
        const short = await walk(castleGround(), 3207, 3212, { level: 1, maxTicks: 4 });
        expect(short.result).toMatchObject({ ok: false, reason: 'timeout', advancing: true });
        expect(timedOutAdvancing(short.result, 1, 2)).toBe(true);
        expect(short.options).toEqual([]);
    });

    test('the climb is reserved out of the walk to the stairs, not of the last leg', async () => {
        // A step budget covering the leg to the stairs plus the climb and the last leg.
        const w = await walk(castleGround(), 3207, 3212, { level: 1, stepBudget: 200, reserveTicks: 3 });
        expect(w.result.ok).toBe(true);
        expect(CLIMB_MAX_TICKS).toBeGreaterThan(10);
    });
});

const stairsDown = (s: BotWorldState) => ({
    ...s,
    nearbyLocs: world(s)
        .loc('Staircase', 3059, 3376, { options: ['Climb-down'] })
        .build().nearbyLocs,
});
const intoMine: Run['react'] = action =>
    action.type === 'interactLoc'
        ? s => ({
              ...world(s)
                  .player({ at: { x: 3058, z: 9776, level: 0 } })
                  .build(),
              nearbyLocs: [],
          })
        : undefined;

describe('walkTo into and out of underground areas', () => {
    test("Nurmof from beside the Falador stairs' house: to the stairs, down, then along the mine (no level given)", async () => {
        const start = stairsDown(
            world()
                .player({ at: { x: 3062, z: 3380, level: 0 } })
                .build(),
        );
        const w = await walk(start, 2998, 9844, { react: intoMine });
        expect(w.result.ok).toBe(true);
        expect(w.options).toEqual([1]);
        expect(w.at.z).toBeGreaterThan(9000);
        expect(w.paths.queries[0]).toMatchObject({ to: { x: 3062, z: 3376 } });
    });

    test('a floor of some other building has no stairs to the mine: no-connector', async () => {
        const start = world()
            .player({ at: { x: 3070, z: 3380, level: 1 } })
            .build();
        const w = await walk(start, 2998, 9844, { level: 0, react: intoMine });
        expect(w.result).toMatchObject({ ok: false, reason: 'no-connector' });
    });

    test('going down the mine stairs logs the scorpion warning before the climb', async () => {
        const start = stairsDown(
            world()
                .player({ at: { x: 3062, z: 3380, level: 0 } })
                .build(),
        );
        const w = await walk(start, 2998, 9844, { react: intoMine });
        const logs = w.driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []));
        const warn = logs.findIndex(m => /WARNING.*Falador mine stairs.*scorpions/.test(m));
        expect(warn).toBeGreaterThanOrEqual(0);
        expect(logs.findIndex(m => /climbed down/.test(m))).toBeGreaterThan(warn);
    });

    test('the lowest-risk stairs log nothing: Lumbridge castle has no hazard', async () => {
        const w = await walk(castleGround(), 3207, 3212, { level: 1 });
        expect(w.driver.commands.some(c => c.type === 'log' && /WARNING/.test(c.msg))).toBe(false);
    });

    test('the Edgeville Dungeon beside the sewers to the moss giants is a climb, not a walk on one plane', async () => {
        // Same level and both underground: only the Varrock Sewers box tells the two tiles apart.
        const start = world()
            .player({ at: { x: 3151, z: 9894, level: 0 } })
            .build();
        const w = await walk(start, 3158, 9895);
        // Off to the Edgeville Dungeon trapdoor's ladder (out of sight in this world, so the climb fails there).
        expect(w.paths.queries[0]).toMatchObject({ to: { x: 3096, z: 9868 } });
        expect(w.result).toMatchObject({
            ok: false,
            reason: 'climb-failed',
            message: expect.stringContaining('Edgeville Dungeon trapdoor'),
        });
    });

    test('inside the mine to a tile in the mine is an ordinary walk', async () => {
        const start = world()
            .player({ at: { x: 3058, z: 9776, level: 0 } })
            .build();
        const w = await walk(start, 2998, 9844);
        expect(w.result.ok).toBe(true);
        expect(w.options).toEqual([]);
    });
});

// The way back out of the mine, and from the mine to the tower basement: up the stairs, then on the surface.
const SURFACE_LANDING = { x: 3062, z: 3376 };
const BASEMENT_LANDING = { x: 3104, z: 9576 };
const mineStairsUp = { x: 3059, z: 9776 };
const towerLadder = { x: 3104, z: 3162 };
const surfaceLocs = (at: { x: number; z: number }) =>
    world()
        .player({ at: { ...at, level: 0 } })
        .loc('Ladder', towerLadder.x, towerLadder.z, { options: ['Climb-down'] })
        .build().nearbyLocs;
/** The mine stairs up lead to the Falador surface, the tower ladder down to the basement. */
const mineAndTower: Run['react'] = action => {
    if (action.type !== 'interactLoc') return undefined;
    if (action.x === mineStairsUp.x && action.z === mineStairsUp.z)
        return s => ({
            ...world(s)
                .player({ at: { ...SURFACE_LANDING, level: 0 } })
                .build(),
            nearbyLocs: surfaceLocs(SURFACE_LANDING),
        });
    if (action.x === towerLadder.x && action.z === towerLadder.z)
        return s => ({
            ...world(s)
                .player({ at: { ...BASEMENT_LANDING, level: 0 } })
                .build(),
            nearbyLocs: [],
        });
    return undefined;
};
const inMine = (x = 3058, z = 9776) => ({
    ...world()
        .player({ at: { x, z, level: 0 } })
        .loc('Staircase', mineStairsUp.x, mineStairsUp.z, { options: ['Climb-up'] })
        .build(),
});

describe('walkTo out of the mine and to the tower basement', () => {
    test('mine to Falador: to the stairs, up, then along the surface', async () => {
        const w = await walk(inMine(3050, 9780), 3000, 3376, { react: mineAndTower });
        expect(w.result.ok).toBe(true);
        expect(w.options).toEqual([1]);
        expect(w.at.z).toBeLessThan(6400);
        expect(w.paths.queries[0]).toMatchObject({ to: { x: 3058, z: 9776 } });
    });

    test('mine to the basement: up the stairs, across the surface, down the ladder', async () => {
        const w = await walk(inMine(), 3104, 9577, { react: mineAndTower });
        expect(w.result).toEqual({ ok: true, message: expect.any(String) });
        expect(w.options).toEqual([1, 1]);
        expect(w.paths.queries.some(q => q.to.x === 3105 && q.to.z === 3162)).toBe(true);
        expect(w.at).toMatchObject({ level: 0, x: 3104 });
        expect(w.at.z).toBeGreaterThan(9000);
    });

    test('a leg to the next stand tile that runs out of steps after a climb is an advancing timeout, not no-time', async () => {
        // Budget: the walk keeps the climb's ticks back, so after the first climb little is left.
        const w = await walk(inMine(), 3104, 9577, { react: mineAndTower, stepBudget: 3 + CLIMB_MAX_TICKS });
        expect(w.result).toMatchObject({ ok: false, reason: 'timeout', advancing: true });
        expect(w.options).toEqual([1]);
        expect(w.result.message).toMatch(/No time to walk/);
        expect(timedOutAdvancing(w.result, 100, 100)).toBe(true);
    });
});

describe('a timeout on the way to the stairs: advancing only when it made progress', () => {
    test('closing in on the stand tile is advancing', async () => {
        const w = await walk(castleGround(), 3207, 3212, { level: 1, maxTicks: 4 });
        expect(w.result).toMatchObject({ ok: false, reason: 'timeout', advancing: true });
    });

    test('a bot that cannot move leaves it unset, so callers count the failure', async () => {
        const w = await walk(castleGround(), 3207, 3212, { level: 1, maxTicks: 4, blocked: () => true });
        expect(w.result).toMatchObject({ ok: false, reason: 'timeout' });
        expect((w.result as { advancing?: boolean }).advancing).toBeUndefined();
        expect(timedOutAdvancing(w.result, 17, 17)).toBe(false);
        expect(w.options).toEqual([]);
    });

    test('after a climb, a timeout on the next leg is advancing even without closing in', async () => {
        const w = await walk(inMine(), 3104, 9577, { react: mineAndTower, maxTicks: 8 });
        expect(w.result).toMatchObject({ ok: false, reason: 'timeout', advancing: true });
        expect(w.options).toEqual([1]);
    });

    test('a timeout that made no progress and no-time at the start stay as they are', async () => {
        const w = await walk(castleGround(), 3207, 3212, { level: 1, stepBudget: 3 });
        expect(w.result).toMatchObject({ ok: false, reason: 'no-time' });
    });
});

// The Fishing Guild's ladder is behind its Fishing 68 door: the walk plans over the bot's own levels, as nearestBank
// picks a bank, so a bot with the level is led through the door to the ladder and one without has no way up.
const GUILD_LADDER = { x: 2615, z: 3394 };
const GUILD_UPSTAIRS = { x: 2614, z: 3394 };
const outsideGuild = (fishing: number) =>
    world()
        .player({ at: { x: 2611, z: 3390, level: 0 } })
        .skill('Fishing', fishing)
        .loc('Ladder', GUILD_LADDER.x, GUILD_LADDER.z, { options: ['Climb-up'] })
        .build();
const guildLadder: Run['react'] = action =>
    action.type === 'interactLoc' && action.x === GUILD_LADDER.x && action.z === GUILD_LADDER.z
        ? s => ({
              ...world(s)
                  .player({ at: { ...GUILD_UPSTAIRS, level: 1 } })
                  .build(),
              nearbyLocs: [],
          })
        : undefined;

describe("walkTo plans over the bot's account", () => {
    test('a ladder behind a skill door: no-connector below the level, climbed at it', async () => {
        const below = await walk(outsideGuild(67), 2614, 3395, { level: 1, react: guildLadder });
        expect(below.result).toMatchObject({ ok: false, reason: 'no-connector' });
        expect(below.sends).toEqual([]);

        const at = await walk(outsideGuild(68), 2614, 3395, { level: 1, react: guildLadder });
        expect(at.result.ok).toBe(true);
        expect(at.paths.queries[0]).toMatchObject({ to: GUILD_UPSTAIRS });
        expect(at.options).toEqual([1]);
        expect(at.at.level).toBe(1);
    });
});

/** Every level 0 until tick `arrive`, then Fishing 68. */
async function walkAtLogin(arrive: number) {
    const driver = new TimelineDriver(
        world(outsideGuild(68))
            .skill('Fishing', 68)
            .series(20, (w, i) => (i < arrive ? w.skill('Fishing', 0) : w)),
        { react: walking(guildLadder) },
    );
    const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder: straightPaths(), walkWorld: onlyConnectors() };
    const result = await returned(walkTo(ctx, 2614, 3395, 2, { level: 1 }), driver);
    return { result, driver };
}

describe('walkTo just after a login, the skill levels not there yet', () => {
    test('it waits for the levels and takes the way they open', async () => {
        const w = await walkAtLogin(2);
        expect(w.result.ok).toBe(true);
        expect(w.driver.state().player!.level).toBe(1);
    });

    test('with none after LEVELS_WAIT_TICKS it plans without them', async () => {
        const w = await walkAtLogin(20);
        expect(w.result).toMatchObject({ ok: false, reason: 'no-connector' });
        expect(w.driver.state().tick).toBe(LEVELS_WAIT_TICKS);
    });
});

/** Walks of one run (one ctx) with no level given; `between` changes the world after each. */
async function walks(
    first: BotWorldState,
    to: { x: number; z: number }[],
    opts: { pathfinder?: ReturnType<typeof straightPaths>; between?: (s: BotWorldState) => BotWorldState } = {},
) {
    const driver = new TimelineDriver([first], {
        react: walking((a, s) => (a.type === 'say' ? opts.between : castle()(a, s))),
    });
    const ctx = {
        ...OP_ALONE,
        state: () => driver.state(),
        pathfinder: opts.pathfinder ?? straightPaths(),
        walkWorld: onlyConnectors(),
    };
    const results: WalkResult[] = [];
    for (const [i, t] of to.entries()) {
        const last = i === to.length - 1;
        const result = await returned(
            (function* () {
                const r = yield* walkTo(ctx, t.x, t.z, 2, last ? {} : { maxTicks: 4 });
                if (!last && opts.between) {
                    yield* send({ type: 'say', message: 'moved', reason: 'test' });
                    yield* ticks(1);
                }
                return r;
            })(),
            driver,
        );
        results.push(result);
    }
    const options = driver.commands.flatMap(c =>
        c.type === 'send' && c.action.type === 'interactLoc' ? [c.action.optionIndex] : [],
    );
    return { results, options, level: driver.state().player!.level };
}

const upstairs = (s: BotWorldState): BotWorldState => ({
    ...s,
    player: onFloor(1).player,
    nearbyLocs: floorLocs(1),
});

/** No route on an upper floor: its rooms end at their walls. */
const groundOnly = () =>
    fakePaths((from, to) =>
        from.level === 0
            ? { success: true, reachedDestination: true, waypoints: [{ ...to, level: 0 }] }
            : chebyshev(from, to) <= 10
              ? { success: true, reachedDestination: true, waypoints: [{ ...to, level: from.level }] }
              : { success: false, waypoints: [], error: 'unreachable' },
    );
describe('the level of a destination given without one', () => {
    const FAR = { x: 3222, z: 3260 };
    test('is settled by the first walk: one cut short upstairs is carried on to the ground', async () => {
        // straightPaths routes on any floor, so only the kept level brings the bot down.
        const w = await walks(castleGround(), [FAR, FAR], { between: upstairs });
        expect(w.results[0]).toMatchObject({ ok: false, reason: 'timeout' });
        expect(w.results[1]!.ok).toBe(true);
        expect(w.options).toEqual([3]);
        expect(w.level).toBe(0);
    });

    test('arriving clears it: the next walk to the tile settles its level anew', async () => {
        const near = { x: 3222, z: 3227 };
        const w = await walks(castleGround(), [near, near], { between: upstairs });
        expect(w.results.map(r => r.ok)).toEqual([true, true]);
        expect(w.options).toEqual([]);
        expect(w.level).toBe(1);
    });

    test('another destination is settled anew', async () => {
        const w = await walks(castleGround(), [FAR, { x: LANDING.x + 5, z: LANDING.z }], { between: upstairs });
        expect(w.results[1]!.ok).toBe(true);
        expect(w.options).toEqual([]);
        expect(w.level).toBe(1);
    });

    test('a run that starts upstairs with no way there goes down to it', async () => {
        const w = await walks(onFloor(1), [FAR], { pathfinder: groundOnly() });
        expect(w.results[0]!.ok).toBe(true);
        expect(w.options).toEqual([3]);
        expect(w.level).toBe(0);
    });

    test('a run that starts upstairs with a route there stays on its floor', async () => {
        const w = await walks(onFloor(1), [{ x: LANDING.x + 5, z: LANDING.z }], { pathfinder: groundOnly() });
        expect(w.results[0]!.ok).toBe(true);
        expect(w.options).toEqual([]);
        expect(w.level).toBe(1);
    });

    test("from the Wizards' Guild's first floor a shop or a town is on the ground, not on the first floor over it", () => {
        // the public server, 23 Dec 2026: legs begun in the rune shop
        const runeShop = { x: 2595, z: 3088, level: 1 };
        const first = world().player({ at: runeShop }).skill('Magic', 99).build();
        const level = (x: number, z: number) => defaultLevel({ state: () => first } as never, runeShop, x, z, 3);
        expect({ zeke: level(3288, 3190), lumbridge: level(3208, 3220), counter: level(2592, 3088) }).toEqual({
            zeke: 0,
            lumbridge: 0,
            counter: 1,
        });
    });

    test('a bot upstairs that stands at its destination is there: it does not walk to the ground below', async () => {
        // the Grand Tree's shops: the route to where one stands is empty
        const first = world()
            .player({ at: { x: 2493, z: 3488, level: 1 } })
            .build();
        const driver = new TimelineDriver([first], { react: walking() });
        const r = await returned(walkTo({ ...OP_ALONE, state: () => driver.state() }, 2493, 3488), driver);
        expect(r).toMatchObject({ ok: true });
        expect(driver.commands.filter(c => c.type === 'send')).toEqual([]);
    });

    test('a thing in view is on the floor the bot is on, also on a tile only the ground has', async () => {
        // Holy Grail's whistle on its table, Draynor Manor's top floor
        const beside = { x: 3106, z: 3361, level: 2 };
        const table = { x: 3107, z: 3360 };
        const first = world()
            .player({ at: beside })
            .loc('Staircase', 3105, 3363, { options: ['Climb-down'] })
            .build();
        expect(defaultLevel({ ...OP_ALONE, state: () => first }, beside, table.x, table.z, 0)).toBe(0);
        const driver = new TimelineDriver([first], { react: walking() });
        const ctx = { ...OP_ALONE, state: () => driver.state() };
        const r = await returned(walkToSeen(ctx, table, 0), driver);
        expect(r).toMatchObject({ ok: false, reason: 'no-path' });
        const sent = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.type] : []));
        expect(sent.filter(type => type !== 'walkTo')).toEqual([]);
        expect(driver.state().player!.level).toBe(2);
    });

    test("a run that starts up the Wizards' Guild with the Falador bank to walk to heads for its portal", async () => {
        // The real collision and graph: conductor4w4's herblore-loop restarts stood here (21 Dec 2026).
        const first = world()
            .player({ at: { x: 2590, z: 3092, level: 1 } })
            .skill('Magic', 99)
            .build();
        const driver = new TimelineDriver([first], { react: walking() });
        const ctx = { ...OP_ALONE, state: () => driver.state() };
        const run = await interpret(walkTo(ctx, 2947, 3367, 3), { driver });
        // The scripted world has no staircase to climb; the walk has gone to it.
        expect(run).toMatchObject({ kind: 'returned', value: { ok: false, reason: 'climb-failed' } });
        expect(JSON.stringify(run)).toContain("Wizards' Guild");
    });
});
