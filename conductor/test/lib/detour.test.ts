import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chebyshev, type Tile } from '../../lib/connectors';
import {
    DETOUR_RATIO,
    ARRIVED_TILES,
    DETOUR_SLACK_TICKS,
    accountOfPack,
    destinationOf,
    legEstimator,
    legRepeated,
    legVerdict,
    LONG_LEG_TICKS,
    type LegEstimator,
    type Sample,
} from '../../lib/detour';

const at = (tick: number, x: number, z = 0, level = 0): Sample => ({ tick, x, z, level });
const TO: Tile = { x: 1000, z: 0, level: 0 };
const none: LegEstimator = () => undefined;
/** A route estimator that is the straight line at one tile a tick. */
const straight: LegEstimator = (from, to) => (from.level === to.level ? chebyshev(from, to) : undefined);

describe('legVerdict', () => {
    test('a leg walked by the shortest route is no detour', () => {
        const samples = [at(0, 0), at(100, 100), at(200, 200), at(300, 300)];
        expect(legVerdict(samples, { x: 400, z: 0, level: 0 }, straight)).toBeNull();
    });

    test('a leg that walks away from its destination is over-route as soon as the projection passes the ratio', () => {
        // 100 tiles to go; it walks 80 ticks the wrong way, so 180 to go from there and 80 spent
        const to = { x: 100, z: 0, level: 0 };
        const samples = [at(0, 0), at(40, -40), at(80, -80)];
        const v = legVerdict(samples, to, straight);
        expect(v?.kind).toBe('over-route');
        expect(v?.estimate).toBe(100);
        // 40 spent + 140 to go = 180 > 1.5 x 100 + 100? no (250); the third sample: 80 + 180 = 260 > 250
        expect(v?.at.tick).toBe(80);
        expect(v?.projected).toBe(260);
        expect(260).toBeGreaterThan(DETOUR_RATIO * 100 + DETOUR_SLACK_TICKS);
    });

    test('a route long by itself is `long` at the first sample, before any tick is spent', () => {
        const far = { x: LONG_LEG_TICKS + 100, z: 0, level: 0 };
        const v = legVerdict([at(0, 0)], far, straight, ARRIVED_TILES, true);
        expect(v?.kind).toBe('long');
        expect(v?.elapsed).toBe(0);
    });

    test('a leg the plan has not run before is never `long`: its first trip is setup', () => {
        const far = { x: LONG_LEG_TICKS + 100, z: 0, level: 0 };
        expect(legVerdict([at(0, 0)], far, straight)).toBeNull();
        expect(legVerdict([at(0, 0), at(LONG_LEG_TICKS, 100)], TO, none)).toBeNull();
    });

    test('`over-route` needs no earlier run', () => {
        const to = { x: 100, z: 0, level: 0 };
        expect(legVerdict([at(0, 0), at(40, -40), at(80, -80)], to, straight)?.kind).toBe('over-route');
    });

    test('with no route known only the ticks spent can make it long', () => {
        const samples = [at(0, 0), at(200, 50), at(LONG_LEG_TICKS - 1, 90), at(LONG_LEG_TICKS, 100)];
        const v = legVerdict(samples, TO, none, ARRIVED_TILES, true);
        expect(v?.kind).toBe('long');
        expect(v?.at.tick).toBe(LONG_LEG_TICKS);
        expect(v?.estimate).toBeUndefined();
    });

    test('the leg ends on arrival: time spent at the destination afterwards is not part of it', () => {
        const to = { x: 100, z: 0, level: 0 };
        const samples = [at(0, 0), at(100, 100), at(600, 100)];
        expect(legVerdict(samples, to, straight)).toBeNull();
    });

    test('a start already at the destination is no leg', () => {
        expect(legVerdict([at(0, 1000), at(500, 1000)], TO, straight)).toBeNull();
    });

    test('a teleport or staircase between samples is not counted as tiles walked', () => {
        const samples = [at(0, 0, 0), at(75, 100, 0), at(150, 3000, 9500), at(225, 3000, 9500)];
        const v = legVerdict(samples, { x: 9999, z: 9999, level: 0 }, none);
        expect(v).toBeNull();
        const long = legVerdict(
            [...samples, at(500, 3000, 9500)],
            { x: 9999, z: 9999, level: 0 },
            none,
            ARRIVED_TILES,
            true,
        );
        expect(long?.tiles).toBe(100);
    });
});

describe('legRepeated', () => {
    const done = [{ task: 'bank', to: { x: 5, z: 6, level: 0 } }];
    test('the same task to the same tile is a repeat; another task, tile or plane is not', () => {
        expect(legRepeated(done, 'bank', { x: 5, z: 6, level: 0 })).toBe(true);
        expect(legRepeated(done, 'travel', { x: 5, z: 6, level: 0 })).toBe(false);
        expect(legRepeated(done, 'bank', { x: 5, z: 7, level: 0 })).toBe(false);
        expect(legRepeated(done, 'bank', { x: 5, z: 6, level: 1 })).toBe(false);
        expect(legRepeated([], 'bank', { x: 5, z: 6, level: 0 })).toBe(false);
    });
});

describe('destinationOf', () => {
    test('travel: `to` with its tolerance', () => {
        expect(destinationOf('travel', { to: { x: 5, z: 6 }, tolerance: 7 })).toEqual({
            to: { x: 5, z: 6, level: 0 },
            tolerance: 7,
        });
    });
    test('bank: its area, with the area radius as the tolerance', () => {
        expect(destinationOf('bank', { area: { x: 3153, z: 9578, radius: 4, level: 0 } })).toEqual({
            to: { x: 3153, z: 9578, level: 0 },
            tolerance: 4,
        });
    });
    test('a bank with no area, or another task, has none', () => {
        expect(destinationOf('bank', {})).toBeNull();
        expect(destinationOf('woodcutting', { to: { x: 1, z: 2 } })).toBeNull();
    });
});

/**
 * The recorded walk: slayer-chaeldar's restock-zanaris-bank phase on 2026-12-21, from the Gnome Stronghold's east side
 * to the Zanaris bank by Yanille, Catherby and Falador, 689 game ticks, as the recording of that phase run has it,
 * sampled every 75 ticks (about what a live run's progress events give).
 */
const FIXTURE = JSON.parse(readFileSync(join(import.meta.dir, '../fixtures/zanaris-walk.json'), 'utf8')) as {
    destination: { x: number; z: number; level: number; tolerance: number };
    samples: Sample[];
};

describe('the recorded Zanaris walk', () => {
    const { destination, samples } = FIXTURE;
    const to = { x: destination.x, z: destination.z, level: destination.level };

    test('with the planner estimate (543 ticks from the start, as the walker plans it) it is flagged at its first sample', () => {
        // the planner's figure from the walk's start, scaled by the distance left: what legEstimator gave offline
        const start = samples[0]!;
        const planned: LegEstimator = (from, dest) =>
            Math.round((543 * chebyshev(from, dest)) / chebyshev(start, dest));
        const v = legVerdict(samples, to, planned, destination.tolerance, true);
        expect(v?.kind).toBe('long');
        expect(v?.at.tick).toBe(start.tick);
        expect(v?.projected).toBe(543);
    });

    test('with no estimate it is flagged once 450 ticks are spent: three game minutes into a walk of five', () => {
        const v = legVerdict(samples, to, () => undefined, destination.tolerance, true);
        expect(v?.kind).toBe('long');
        expect(v!.at.tick - samples[0]!.tick).toBeGreaterThanOrEqual(LONG_LEG_TICKS);
        expect(v!.at.tick - samples[0]!.tick).toBeLessThan(LONG_LEG_TICKS + 75);
        // the walk took 689 ticks: the signal came with 239 of them still to go
        expect(samples.at(-1)!.tick - v!.at.tick).toBeGreaterThan(200);
    });
});

describe('legEstimator', () => {
    test('the walker planner prices a plain overland leg in run ticks, and caches it', () => {
        let reads = 0;
        const est = legEstimator(() => {
            reads++;
            return accountOfPack({ Coins: 500 });
        });
        const from = { x: 3222, z: 3218, level: 0 };
        const to = { x: 3253, z: 3266, level: 0 };
        const ticks = est(from, to);
        // Lumbridge to the Lumbridge cows side: 48 tiles, at two tiles a tick, give or take the doors
        expect(ticks!).toBeGreaterThan(20);
        expect(ticks!).toBeLessThan(60);
        expect(est(from, to)).toBe(ticks!);
        // the account is read at each estimate (it keys the cache), the planner runs once per account
        expect(reads).toBe(2);
    });

    test('the estimate follows what the bot carries: the same tiles with other coins are planned afresh', () => {
        let coins = 0;
        const est = legEstimator(() => accountOfPack({ Coins: coins }));
        const from = { x: 3222, z: 3218, level: 0 };
        const gate = { x: 3300, z: 3218, level: 0 };
        // Lumbridge to Al Kharid: the toll gate costs coins, without them the way round is longer
        const broke = est(from, gate);
        coins = 500;
        const paid = est(from, gate);
        expect(paid!).toBeLessThan(broke!);
        coins = 0;
        expect(est(from, gate)).toBe(broke!);
    });

    test('a tile off the graph has no estimate', () => {
        const est = legEstimator(() => accountOfPack({}));
        expect(est({ x: 3222, z: 3218, level: 0 }, { x: 1, z: 1, level: 0 })).toBeUndefined();
    });
});

describe('accountOfPack', () => {
    test('maxes the levels and holds the objs and coins the pack names', () => {
        const a = accountOfPack({ Coins: 120, 'Dramen staff': 1, 'No such thing': 3 });
        expect(a.levels.agility).toBe(99);
        expect(a.coins).toBe(120);
        expect(a.held?.get('dramen_staff')).toBe(1);
        expect([...(a.held?.keys() ?? [])]).not.toContain('no_such_thing');
    });
});
