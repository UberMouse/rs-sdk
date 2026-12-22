import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { approach, APPROACH_TRIES, decideApproach, npcTarget } from '../../actions/approach';
import { collisionPaths } from '../../actions/paths';
import { readRecording, StateDecoder } from '../../core/drivers/recording';
import { defineTask } from '../../lib/task';
import combat from '../../tasks/combat';
import { ATTACK_BY_OP_WITHIN } from '../../tasks/combat/params';
import interact from '../../tasks/interact';
import talk from '../../tasks/talk';
import { z } from 'zod/v4';
import { dialogScript } from '../dialog-script';
import { door, fakePaths, noCrossings } from '../paths';
import { walking } from '../react';
import { simulate, type Simulation } from '../simulate';
import { type World, world } from '../world';

const base = world();
const { worldX: X, worldZ: Z, level } = base.build().player!;
/** A wall runs north-south just east of this column, with the door in it: the NPC 3 tiles away is behind it. */
const DOOR = { x: X + 2, z: Z };
const NPC = { x: X + 3, z: Z };
const DOOR_OPTIONS = { options: ['Open'] };

/** Straight along the row, through the door's tile. */
const throughDoor = () =>
    fakePaths(
        (from, to) => ({
            success: true,
            reachedDestination: true,
            waypoints: [
                { x: DOOR.x, z: DOOR.z, level: from.level },
                { ...to, level: from.level },
            ],
        }),
        [door(DOOR.x, DOOR.z)],
    );

const shutDoorWorld = (name: string, options: string[]): World =>
    base.loc('Door', DOOR.x, DOOR.z, DOOR_OPTIONS).npc(name, NPC.x, NPC.z, { options, reachable: false });

/** The state with the door open (it leaves its tile) and the NPC reachable, or both as they were shut. */
const withDoor = (s: BotWorldState, open: boolean, shut: BotWorldState): BotWorldState => ({
    ...s,
    nearbyLocs: open ? [] : shut.nearbyLocs,
    nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, reachable: open })),
});

const sent = (r: Simulation, type: BotAction['type']) =>
    r.driver.commands.filter(c => c.type === 'send' && c.action.type === type).length;

describe('decideApproach', () => {
    const from = base.build();
    const target = { ...NPC, reachable: false };

    test('a target the client can route to is reached, however far; an unknown answer counts too', () => {
        for (const reachable of [true, undefined])
            expect(decideApproach(throughDoor(), from, 'Cook', { x: X + 20, z: Z, reachable })).toEqual({
                kind: 'arrived',
            });
    });

    test('a target 3 tiles off behind a shut door is walked to, never arrived', () => {
        const s = base.loc('Door', DOOR.x, DOOR.z, DOOR_OPTIONS).build();
        expect(decideApproach(throughDoor(), s, 'Cook', target, true)).toEqual({ kind: 'walk', ...NPC });
    });

    test('gone from view, no route, and no shut door each say why', () => {
        expect(decideApproach(throughDoor(), from, 'Cook', undefined)).toMatchObject({ reason: 'target-gone' });
        const none = fakePaths(() => ({ success: false, waypoints: [] }));
        expect(decideApproach(none, from, 'Cook', target)).toMatchObject({
            reason: 'no-way',
            message: `no route leads from (${X}, ${Z}) to Cook at (${NPC.x}, ${NPC.z})`,
        });
        const short = fakePaths((f, _to) => ({
            success: true,
            reachedDestination: false,
            waypoints: [{ x: X, z: Z, level: f.level }],
        }));
        expect(decideApproach(short, from, 'Cook', target)).toMatchObject({ reason: 'no-way' });
        // The door stands open (no Open option on its tile): walking cannot help a penned NPC.
        expect(decideApproach(throughDoor(), from, 'Cook', target, true)).toMatchObject({ reason: 'no-door' });
    });
});

test('open ground the route stops short of is penned or over water, whatever door it passes', () => {
    const pastDoor = fakePaths(
        (from, _to) => ({
            success: true,
            reachedDestination: false,
            waypoints: [{ x: DOOR.x, z: DOOR.z, level: from.level }],
        }),
        [door(DOOR.x, DOOR.z)],
        (bx, bz) => bx === NPC.x + 5 && bz === NPC.z,
    );
    const s = base.loc('Door', DOOR.x, DOOR.z, DOOR_OPTIONS).build();
    for (const doorOnly of [true, false])
        expect(decideApproach(pastDoor, s, 'Cook', { ...NPC, reachable: false }, doorOnly)).toMatchObject({
            reason: 'no-way',
        });
    // A blocked tile (a loc's own) is left short by every route: that one is walked to.
    const loc = { x: NPC.x + 5, z: NPC.z, reachable: false };
    const beside = fakePaths(
        (from, _to) => ({
            success: true,
            reachedDestination: false,
            waypoints: [
                { x: DOOR.x, z: DOOR.z, level: from.level },
                { x: loc.x - 1, z: loc.z, level: from.level },
            ],
        }),
        [door(DOOR.x, DOOR.z)],
        (bx, bz) => bx === loc.x && bz === loc.z,
    );
    expect(decideApproach(beside, s, 'Range', loc, true)).toMatchObject({ kind: 'walk' });
});

/** A task of one approach to a Cook the client never calls reachable. */
const approachCook = (bot: World) => {
    const task = defineTask({
        name: 'test',
        description: 'approaches the Cook',
        params: z.object({}),
        steps: [
            {
                name: 'approach',
                when: () => true,
                *run(ctx) {
                    const cook = ctx.state().nearbyNpcs[0]!;
                    const r = yield* approach(ctx, cook.name, npcTarget(ctx, cook.index), { reserveTicks: 2 });
                    return r.ok ? { done: 'there' } : { fail: `${r.reason}: ${r.message}` };
                },
            },
        ],
    });
    return simulate(task, {
        params: {},
        timeline: bot.npc('Cook', NPC.x, NPC.z, { options: ['Talk-to'], reachable: false }).series(400),
        pathfinder: throughDoor(),
        walkWorld: noCrossings(),
    });
};

describe('the approach op gives up', () => {
    test(`after ${APPROACH_TRIES} walks that leave the target unreachable`, async () => {
        const r = await approachCook(base.player({ at: NPC }));
        expect(r.result.reason).toContain(
            `still-unreachable: Cook at (${NPC.x}, ${NPC.z}) is still unreachable after ${APPROACH_TRIES} walks`,
        );
    });

    test('on the first walk that fails', async () => {
        const r = await approachCook(base);
        expect(r.result.reason).toContain('walk-failed: ');
    });
});

describe('approach through the talk task', () => {
    const params = { npc: 'Cook' };

    test('opens the shut door, stops there and talks', async () => {
        const shut = shutDoorWorld('Cook', ['Talk-to']);
        const script = dialogScript([[], null]);
        let open = false;
        const react: typeof script.react = (action, state) => {
            if (action.type !== 'interactLoc') return script.react(action, state);
            open = true;
            return s => withDoor(s, true, shut.build());
        };
        const r = await simulate(talk, {
            params,
            timeline: shut.series(100),
            react,
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.result.status).toBe('done');
        expect(open).toBe(true);
        expect(r.sends).toEqual(['Open Door', 'Talk-to Cook', 'continue dialog']);
    });

    test('a door shut again by somebody else before the talk lands is opened again', async () => {
        const shut = shutDoorWorld('Cook', ['Talk-to']);
        const script = dialogScript([[], null]);
        let talks = 0;
        const react: typeof script.react = (action, state) => {
            if (action.type === 'interactLoc') return s => withDoor(s, true, shut.build());
            if (action.type === 'interactNpc' && ++talks === 1) {
                const said = {
                    type: 0,
                    text: "I can't reach that!",
                    sender: '',
                    tick: state.tick + 1,
                    fromSelf: false,
                };
                return s => ({ ...withDoor(s, false, shut.build()), gameMessages: [said] });
            }
            return script.react(action, state);
        };
        const r = await simulate(talk, {
            params,
            timeline: shut.series(100),
            react,
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.result.status).toBe('done');
        expect(sent(r, 'interactLoc')).toBe(2);
        expect(talks).toBe(2);
    });

    test('a door that never lets the target be reached ends unreachable after bounded tries', async () => {
        const shut = shutDoorWorld('Cook', ['Talk-to']);
        const r = await simulate(talk, {
            params,
            timeline: shut.series(600),
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('unreachable');
        expect(r.result.reason).toBe('talk: no reachable /Cook/ in sight (1 in view but unreachable from here)');
        expect(sent(r, 'interactNpc')).toBe(0);
        // Three looks of APPROACH_TRIES walks, at most three sends each: never a loop.
        expect(sent(r, 'walkTo') + sent(r, 'interactLoc')).toBeLessThanOrEqual(3 * APPROACH_TRIES * 3);
    });
});

describe('approach through the interact task', () => {
    const params = { target: 'loc', name: '^Range$', option: '^Cook$' };
    const shut = base
        .loc('Door', DOOR.x, DOOR.z, DOOR_OPTIONS)
        .loc('Range', NPC.x, NPC.z, { options: ['Cook'], reachable: false });
    const opened = (s: BotWorldState): BotWorldState => ({
        ...s,
        nearbyLocs: shut.build().nearbyLocs.flatMap(l => (l.name === 'Range' ? [{ ...l, reachable: true }] : [])),
    });

    test('a loc behind a shut door has the door opened, then gets its option', async () => {
        const r = await simulate(interact, {
            params,
            timeline: shut.series(60),
            react: action => (action.type === 'interactLoc' && action.x === DOOR.x ? opened : undefined),
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.sends.slice(0, 2)).toEqual(['Open Door', 'Cook Range']);
    });

    test('a loc with no shut door in the way is not walked to and fails unreachable', async () => {
        const r = await simulate(interact, {
            params,
            timeline: base.loc('Range', NPC.x, NPC.z, { options: ['Cook'], reachable: false }).series(100),
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('unreachable');
        expect(r.sends).toEqual([]);
    });
});

test('talk uses an item on a loc behind a shut door once the door is open', async () => {
    const shut = base
        .inv('Pot', 1)
        .loc('Door', DOOR.x, DOOR.z, DOOR_OPTIONS)
        .loc('Barrel', NPC.x, NPC.z, { options: ['Search'], reachable: false });
    const r = await simulate(talk, {
        params: { use: { items: ['^Pot$'], onLoc: '^Barrel$' } },
        timeline: shut.series(100),
        react: action => (action.type === 'interactLoc' ? barrelReached(shut.build()) : undefined),
        pathfinder: throughDoor(),
        walkWorld: noCrossings(),
    });
    expect(r.sends[0]).toBe('Open Door');
    expect(r.driver.commands.some(c => c.type === 'send' && c.action.type === 'useItemOnLoc')).toBe(true);
});

/** The door opened (gone from its tile) and the loc behind it reachable. */
const barrelReached =
    (shut: BotWorldState) =>
    (s: BotWorldState): BotWorldState => ({
        ...s,
        nearbyLocs: shut.nearbyLocs.flatMap(l => (l.name === 'Door' ? [] : [{ ...l, reachable: true }])),
    });

describe('which target interact approaches', () => {
    test('an NPC behind a shut door is talked to once it is open', async () => {
        const shut = shutDoorWorld('Cook', ['Talk-to']);
        const r = await simulate(interact, {
            params: { target: 'npc', name: '^Cook$', option: '^Talk-to$' },
            timeline: shut.series(60),
            react: action => (action.type === 'interactLoc' ? s => withDoor(s, true, shut.build()) : undefined),
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.sends.slice(0, 2)).toEqual(['Open Door', 'Talk-to Cook']);
    });

    test('a reachable match without the option does not hide the one behind the door that offers it', async () => {
        const shut = base
            .loc('Door', DOOR.x, DOOR.z, DOOR_OPTIONS)
            .loc('Range', X - 2, Z, { options: ['Examine'] })
            .loc('Range', NPC.x, NPC.z, { options: ['Cook'], reachable: false });
        const r = await simulate(interact, {
            params: { target: 'loc', name: '^Range$', option: '^Cook$' },
            timeline: shut.series(60),
            react: action =>
                action.type === 'interactLoc' && action.x === DOOR.x ? barrelReached(shut.build()) : undefined,
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.sends.slice(0, 2)).toEqual(['Open Door', 'Cook Range']);
    });

    test('a door shut again before the op lands is opened again, not a failure', async () => {
        const shut = shutDoorWorld('Cook', ['Talk-to']);
        let talks = 0;
        const r = await simulate(interact, {
            params: { target: 'npc', name: '^Cook$', option: '^Talk-to$' },
            timeline: shut.series(100),
            react: (action, state) => {
                if (action.type === 'interactLoc') return s => withDoor(s, true, shut.build());
                if (action.type !== 'interactNpc' || ++talks > 1) return undefined;
                const said = {
                    type: 0,
                    text: "I can't reach that!",
                    sender: '',
                    tick: state.tick + 1,
                    fromSelf: false,
                };
                return s => ({ ...withDoor(s, false, shut.build()), gameMessages: [said] });
            },
            pathfinder: throughDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.sends.slice(0, 4)).toEqual(['Open Door', 'Talk-to Cook', 'Open Door', 'Talk-to Cook']);
    });
});

describe('approach in a fight', () => {
    const params = {
        target: 'Chicken',
        skill: 'Attack',
        area: { x: X, z: Z, radius: 10, level },
        kills: 1,
    };
    /** Two tiles off, within the attack's own walk distance, with the door between. */
    const NEAR = { door: { x: X + 1, z: Z }, npc: { x: X + 2, z: Z } };
    const nearDoor = () =>
        fakePaths(
            (from, to) => ({
                success: true,
                reachedDestination: true,
                waypoints: [
                    { ...NEAR.door, level: from.level },
                    { ...to, level: from.level },
                ],
            }),
            [door(NEAR.door.x, NEAR.door.z)],
        );
    const fighter = (open: boolean) => {
        const w = base.equipment({ name: 'Bronze sword' });
        return (open ? w : w.loc('Door', NEAR.door.x, NEAR.door.z, DOOR_OPTIONS)).npc(
            'Chicken',
            NEAR.npc.x,
            NEAR.npc.z,
            {
                options: ['Attack'],
                reachable: false,
            },
        );
    };

    test('a monster that wandered behind a shut door has the door opened, then is attacked', async () => {
        const shut = fighter(false);
        const r = await simulate(combat, {
            params,
            timeline: shut.series(40),
            react: action => (action.type === 'interactLoc' ? s => withDoor(s, true, shut.build()) : undefined),
            pathfinder: nearDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.sends.slice(0, 2)).toEqual(['Open Door', 'Attack Chicken']);
    });

    test('Ranged and Magic hold their spot: no door is opened for them', async () => {
        for (const skill of ['Ranged', 'Magic']) {
            const r = await simulate(combat, {
                params: {
                    ...params,
                    skill,
                    ...(skill === 'Ranged' ? { weapon: 'Shortbow', ammo: 'Bronze arrow' } : { spell: 'Wind Strike' }),
                },
                timeline: fighter(false)
                    .equipment({ name: 'Shortbow' }, { name: 'Bronze arrow', count: 100 })
                    .inv('Air rune', 100)
                    .inv('Mind rune', 100)
                    .skill('Magic', 50)
                    .series(400),
                pathfinder: nearDoor(),
                walkWorld: noCrossings(),
            });
            expect(sent(r, 'interactLoc') + sent(r, 'walkTo')).toBe(0);
            expect(r.result.code).toBe('nothing-reached');
        }
    });

    test('a penned monster nearer by does not hide one behind a shut door', async () => {
        const PEN = { x: X, z: Z + 1 };
        const shut = fighter(false).npc('Chicken', PEN.x, PEN.z, { index: 77, options: ['Attack'], reachable: false });
        const paths = fakePaths(
            (from, to) =>
                to.z === PEN.z
                    ? { success: false, waypoints: [] }
                    : {
                          success: true,
                          reachedDestination: true,
                          waypoints: [
                              { ...NEAR.door, level: from.level },
                              { ...to, level: from.level },
                          ],
                      },
            [door(NEAR.door.x, NEAR.door.z)],
        );
        const r = await simulate(combat, {
            params,
            timeline: shut.series(40),
            pathfinder: paths,
            walkWorld: noCrossings(),
        });
        expect(r.sends[0]).toBe('Open Door');
    });

    /** A monster too far off to click at once, that the client loses its route to as the bot walks up, with a door there or not. */
    const FAR = ATTACK_BY_OP_WITHIN + 2;
    const lost = async (withShutDoor: boolean) => {
        const open = base
            .equipment({ name: 'Bronze sword' })
            .npc('Chicken', X + FAR, Z, { options: ['Attack'], reachable: true });
        const shown = withShutDoor ? open.loc('Door', X + FAR - 1, Z, DOOR_OPTIONS) : open;
        const beside = base.player({ at: { x: X + FAR - 2, z: Z } }).build().player!;
        return simulate(combat, {
            params: { ...params, area: { ...params.area, radius: 20 } },
            timeline: shown.series(200),
            react: action =>
                action.type === 'walkTo'
                    ? s => ({ ...s, player: beside, nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, reachable: false })) })
                    : undefined,
            pathfinder: fakePaths(
                (from, to) => ({
                    success: true,
                    reachedDestination: true,
                    waypoints: [{ ...to, level: from.level }],
                }),
                [door(X + FAR - 1, Z)],
            ),
            walkWorld: noCrossings(),
        });
    };

    test('a monster with no route and no door is still sent the attack, for the server to answer', async () => {
        const r = await lost(false);
        expect(r.sends).toContain('Attack Chicken');
    });

    test('a door that stays shut withholds the attack and says the walk failed', async () => {
        const r = await lost(true);
        expect(sent(r, 'interactNpc')).toBe(0);
        const failed = r.events.find(e => String(e.msg).startsWith('attack Chicken failed'));
        expect(failed?.msg).toContain('Cannot reach Chicken: ');
    });

    test('a penned monster with no shut door in the way is left alone', async () => {
        const r = await simulate(combat, {
            params,
            timeline: fighter(true).series(400),
            pathfinder: nearDoor(),
            walkWorld: noCrossings(),
        });
        expect(r.result.status).toBe('failed');
        expect(r.result.code).toBe('nothing-reached');
        expect(sent(r, 'walkTo')).toBe(0);
        expect(sent(r, 'interactNpc')).toBe(0);
    });
});

/** A decoded state's skills are a Proxy, which a scripted world cannot clone. */
const plain = (s: BotWorldState): BotWorldState => ({ ...s, skills: [...s.skills] });

test('the recorded Cook hand-in opens the kitchen door instead of failing outside it', async () => {
    // A live run on tick-end publication that walked to (3211,3218), 3 tiles from the Cook and outside his wall.
    const recording = readRecording(join(import.meta.dir, '../fixtures/approach/cook-kitchen-door.ticks.ndjson.gz'));
    const decoder = new StateDecoder();
    const states = recording.records.flatMap(r => (r.k === 'p' ? [plain(decoder.decode(r.d, r.x))] : []));
    const outside = states.findIndex(s => s.player?.worldX === 3211 && s.player.worldZ === 3218);
    const r = await simulate(talk, {
        params: recording.header.run.params as never,
        timeline: states.slice(outside),
        react: walking(),
        pathfinder: collisionPaths,
    });
    expect(r.sends[0]).toBe('Open Door');
});
