// A fight at the end of a wall (tasks/combat/walled.ts): c5slay's Aberrant Specter of 2026-12-24, on the Slayer Tower's first floor. The
// two stood at the same tiles for 200 ticks, and the bot ate 6 Sharks to a second specter without a swing.
import { describe, expect, test } from 'bun:test';
import type { NearbyNpc } from '../../../sdk/types';
import { collisionPaths } from '../../actions/paths';
import combat from '../../tasks/combat';
import { besideWalled, openSide } from '../../tasks/combat/walled';
import { fakePaths } from '../paths';
import { walking } from '../react';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const SPECTER = 6418;
/** The bot, east of the wall between x 3419 and 3420, whose north end is at z 3551. */
const BOT = { x: 3420, z: 3551 };
/** The specter's south-west tile: it covers x 3418-3419, z 3551-3552. */
const FOE = { x: 3418, z: 3551 };
const SIDE = { x: 3420, z: 3552 };
const PARAMS = {
    target: 'Aberrant specter',
    skill: 'Strength',
    area: { x: 3424, z: 3541, radius: 15, level: 1 },
    food: ['Shark'],
    eatBelow: 0.5,
};

const npcAt = (at: { x: number; z: number }, size = 2) =>
    ({ index: SPECTER, x: at.x + Math.floor(size / 2), z: at.z, tileX: at.x, tileZ: at.z, size }) as NearbyNpc;

const room = (foe: { x: number; z: number }, size = 2): World => {
    const s = world()
        .player({ at: { ...BOT, level: 1 }, combatLevel: 110 })
        .skill('Hitpoints', 87)
        .skill('Strength', 87)
        .skill('Attack', 87)
        .inv('Shark', 10, { id: 385 })
        .npc('Aberrant specter', foe.x, foe.z, { index: SPECTER, options: ['Attack'], combatLevel: 96 })
        .fighting(SPECTER)
        .build();
    return world({ ...s, nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, ...npcAt(foe, size) })) });
};

/** The walks and attacks sent in the first 12 ticks, with the tick of each. */
async function sent(start: World, params: object = {}): Promise<string[]> {
    const walks = walking();
    const r = await simulate(combat, {
        params: { ...PARAMS, ...params },
        timeline: start.series(12),
        pathfinder: collisionPaths,
        // a walk drops the fight, as on the server
        react: (a, s) => {
            const effect = walks(a, s);
            if (a.type !== 'walkTo' || !effect) return effect;
            return st => world(effect(st)).fighting(false).build();
        },
    });
    expect(r.steps, r.result.reason).toContain('fight');
    return r.commands.flatMap(c => {
        if (c.type !== 'send') return [];
        const a = c.action;
        if (a.type === 'walkTo') return [`walk ${a.x},${a.z}`];
        return a.type === 'interactNpc' ? [`attack ${a.npcIndex}`] : [];
    });
}

describe('combat: a wall between the bot and a large NPC', () => {
    test('it walks round to the nearest side with no wall before it, and goes on with the fight', async () => {
        expect((await sent(room(FOE))).slice(0, 2)).toEqual(['walk 3420,3552', `attack ${SPECTER}`]);
    });

    test('from that side, and against one the wall does not cut off, it stays', async () => {
        expect(await sent(world(room(FOE).build()).player({ at: { ...SIDE, level: 1 } }))).toEqual([]);
        // the same tiles further west, on open floor
        const open = world(room({ x: 3413, z: 3551 }).build()).player({ at: { x: 3415, z: 3551, level: 1 } });
        expect(await sent(open)).toEqual([]);
    });

    test('not for one of a single tile, to which the server follows the client round the wall', async () => {
        expect(await sent(room({ x: 3419, z: 3551 }, 1))).toEqual([]);
    });
});

const at = (x: number, z: number) => besideWalled(collisionPaths, 1, { x, z }, npcAt(FOE));

describe('combat: which sides of an NPC melee lands from', () => {
    test('not through the wall, nor from a corner; one not beside it is no stand-off', () => {
        expect([at(3420, 3551), at(3420, 3553), at(3420, 3550)]).toEqual([true, true, true]);
        expect([at(3420, 3552), at(3419, 3553), at(3417, 3551)]).toEqual([false, false, false]);
        expect([at(3421, 3551), at(3419, 3551)]).toEqual([false, false]);
    });

    test('the side fewest steps away, not the nearest as the crow flies', () => {
        expect(openSide(collisionPaths, 1, BOT, npcAt(FOE))).toEqual(SIDE);
        // two tiles further south both sides of the wall are as near, and only the way round its end is open
        expect(openSide(collisionPaths, 1, { x: 3420, z: 3549 }, npcAt({ x: 3418, z: 3549 }))).toEqual({
            x: 3418,
            z: 3551,
        });
    });

    test('one that stands on a tile the map calls blocked is hit all the same', () => {
        const inLoc = fakePaths(
            () => ({ success: false, waypoints: [] }),
            [],
            x => x === 3419,
        );
        expect(besideWalled(inLoc, 1, BOT, npcAt(FOE))).toBe(false);
    });

    test('with no way round there is no side', () => {
        const shutIn = fakePaths(
            () => ({ success: false, waypoints: [] }),
            [],
            undefined,
            () => true,
        );
        expect(openSide(shutIn, 1, BOT, npcAt(FOE))).toBeUndefined();
    });
});
