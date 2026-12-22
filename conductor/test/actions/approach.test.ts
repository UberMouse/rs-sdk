import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { APPROACH_TRIES, decideApproach } from '../../actions/approach';
import { readRecording } from '../../core/drivers/recording';
import combat from '../../tasks/combat';
import interact from '../../tasks/interact';
import talk from '../../tasks/talk';
import { replayRun } from '../../tools/lib/replay';
import { dialogScript } from '../dialog-script';
import { door, fakePaths, noCrossings } from '../paths';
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
                const said = { type: 0, text: "I can't reach that!", sender: '', tick: state.tick + 1 };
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
        // Three looks of at most APPROACH_TRIES walks, each a few opens: never a loop.
        expect(sent(r, 'walkTo') + sent(r, 'interactLoc')).toBeLessThan(10 * APPROACH_TRIES * 10);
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

test('the recorded Cook hand-in opens the kitchen door instead of failing outside it', async () => {
    // A live run on tick-end publication that walked to (3211,3218), 3 tiles from the Cook and outside his wall.
    const recording = readRecording(join(import.meta.dir, '../fixtures/approach/cook-kitchen-door.ticks.ndjson.gz'));
    expect(recording.records.findLast(r => r.k === 'end')).toMatchObject({ status: 'failed' });
    const report = await replayRun(recording, talk);
    expect(report.divergence?.expected).toContain('talk-failed');
    expect(report.divergence?.got).toContain('"x":3207,"z":3217');
});
