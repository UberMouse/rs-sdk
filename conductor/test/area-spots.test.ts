// The area check (tools/lib/area-spots.ts): on a scripted index, then over every promoted plan and route.
import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { isPlan } from '../lib/plan';
import { loadRoute } from '../lib/run-cli';
import { WORLD } from '../lib/world-index';
import type { World } from '../../wiki/world/types';
import { type Checked, checkAreas, partHeld, SPOT_OPTIONS, spotsFor } from '../tools/lib/area-spots';

const tile = (x: number, z: number, level = 0) => ({ level, x, z });
const rock = (x: number, z: number) => ({ kind: 'rock', source: 'loc', id: 2092, name: 'Rocks', tile: tile(x, z) });
const scripted = {
    features: [rock(100, 100), rock(108, 100), rock(200, 100)],
    sites: [
        { id: 'rock:a:0', features: [0, 1, 2] },
        { id: 'fishing-spot:a:0', features: [], movement: { saltfish: { tiles: [tile(0, 0), tile(9, 0)] } } },
    ],
} as unknown as Pick<World, 'sites' | 'features'>;

const mine = (radius: number, leftOut?: Checked['leftOut']): Checked => ({
    where: 'here',
    task: 'mining',
    params: { rock: 'iron', area: { x: 100, z: 100, radius } },
    leftOut,
});

describe('the area check', () => {
    test('an area holding part of a spot fails, naming the tiles it misses', () => {
        expect(checkAreas(scripted, [mine(5)])).toEqual([
            "here: area (100,100) r5 holds 1 of rock:a:0's tiles but not (108,100)",
        ]);
    });

    test('an area holding all of a spot in sight passes, a tile past sight not counted', () => {
        expect(checkAreas(scripted, [mine(8)])).toEqual([]);
    });

    test('an area holding none of a spot passes', () => {
        expect(partHeld({ x: 300, z: 300, radius: 5 }, spotsFor(scripted, 'mining', { rock: 'iron' }))).toEqual([]);
    });

    test('a fishing method takes the movement tiles of the spots with its two options', () => {
        expect(spotsFor(scripted, 'fishing', { method: 'net' }).map(s => s.site)).toEqual(['fishing-spot:a:0']);
        expect(spotsFor(scripted, 'fishing', { method: 'lure' })).toEqual([]);
        expect(spotsFor(scripted, 'fishing', { method: 'lure', fallback: 'bait' }).length).toBe(1);
    });

    test('a named exception silences its spot; one that leaves nothing out, or gives no reason, fails', () => {
        const left = [{ site: 'rock:a:0', reason: 'too far' }];
        expect(checkAreas(scripted, [mine(5, left)])).toEqual([]);
        expect(checkAreas(scripted, [mine(8, left)])).toEqual([
            'here: leftOut names rock:a:0, which the area does not hold in part',
        ]);
        expect(checkAreas(scripted, [mine(5, [{ site: 'rock:a:0', reason: ' ' }])])).toEqual([
            'here: leftOut rock:a:0 has no reason',
        ]);
    });
});

test('every fishing movement subtype in the world index has its options', () => {
    const subtypes = new Set(WORLD.sites.flatMap(s => Object.keys(s.movement ?? {})));
    expect(subtypes.size).toBeGreaterThan(0);
    expect([...subtypes].filter(t => !(t in SPOT_OPTIONS))).toEqual([]);
});

const files = (dir: string) =>
    readdirSync(join(REPO_ROOT, dir))
        .filter(f => f.endsWith('.ts'))
        .sort();

test('no promoted plan or route gathers in an area holding part of a spot', async () => {
    const phases: Checked[] = [];
    for (const file of files('conductor/plans')) {
        const def = ((await import(join(REPO_ROOT, 'conductor/plans', file))) as { default?: unknown }).default;
        if (!isPlan(def)) throw new Error(`conductor/plans/${file} does not default-export a plan`);
        for (const p of def.phases)
            phases.push({
                where: `plan ${def.name} phase ${p.name}`,
                task: p.task.name,
                params: p.params,
                leftOut: p.leftOut,
            });
    }
    for (const file of files('conductor/routes')) {
        const { def } = await loadRoute(file.replace(/\.ts$/, ''), REPO_ROOT);
        for (const leg of def.legs.flatMap(l => [l, ...(l.prep ?? [])]))
            if (leg.task)
                phases.push({
                    where: `route ${def.name} leg ${leg.name}`,
                    task: leg.task.name,
                    params: leg.params,
                    leftOut: leg.leftOut,
                });
    }
    expect(checkAreas(WORLD, phases)).toEqual([]);
});
