// The locked doors (skill_thieving/scripts/doors/locked_door.rs2): a pick is sent again until it opens, up to the
// attempts its odds call for, with the odds the world index carries from locked_door.dbrow.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { OP_ALONE } from '../../actions/context';
import { statRandomChance } from '../../../wiki/world/roll';
import { cross, lockAttemptCap } from '../../actions/cross';
import { walkTo } from '../../actions/walk';
import { TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { CONNECTORS, MAX_HOPS } from '../../lib/connectors';
import { configId } from '../../lib/packs';
import { type Move, nearestWay } from '../../lib/walk-graph';
import { WORLD } from '../../lib/world-index';
import { walking } from '../react';
import { world } from '../world';

const DBROW = new URL(
    '../../../server/content/scripts/skill_thieving/configs/doors/locked_door.dbrow',
    import.meta.url,
);
const STAND = { level: 1, x: 2572, z: 3288 };
const THROUGH = { level: 1, x: 2572, z: 3287 };
const DOOR = 'loc_2555';
const row = WORLD.gates.find(g => g.trigger === `oploc2,${DOOR}` && g.tile.x === STAND.x && g.tile.z === STAND.z)!;
const move: Move = {
    via: 'gate',
    act: { kind: 'loc-op', loc: DOOR, op: 2 },
    at: row.tile,
    landings: [THROUGH],
    roll: row.roll,
    source: row.source,
};

/** The pick's answers in turn, the last repeating: the bot is moved through on 'manage'. */
async function pick(answers: ('fail' | 'manage' | 'trap' | 'unlocked')[], hp = 99) {
    let picks = 0;
    const driver = new TimelineDriver(
        [
            world()
                .player({ at: STAND, hp, maxHp: 99 })
                .skill('Thieving', 99)
                .loc('Door', STAND.x, STAND.z, { id: configId('loc', DOOR)!, options: ['Open', 'Pick Lock'] })
                .build(),
        ],
        {
            react: action => {
                if (action.type !== 'interactLoc') return undefined;
                const answer = answers[Math.min(picks++, answers.length - 1)]!;
                return s => {
                    const w = world(s);
                    if (answer === 'fail') return w.message('You fail to pick the lock.').build();
                    if (answer === 'trap') return w.message('You have activated a trap on the lock.').build();
                    const said =
                        answer === 'unlocked' ? 'The door is already unlocked.' : 'You manage to pick the lock.';
                    const told = w.message(said).build();
                    // The free side is told first and walked through a tick later (p_delay).
                    if (answer === 'unlocked' && s.tick < 3) return told;
                    return world(told).player({ at: THROUGH }).build();
                };
            },
        },
    );
    const run = await interpret(cross({ ...OP_ALONE, state: () => driver.state() }, move), { driver });
    if (run.kind !== 'returned') throw new Error(`cross did not return: ${JSON.stringify(run)}`);
    return { result: run.value, picks };
}

describe('picking a locked door', () => {
    test('it opens on the fifth try, each pick sent as the last one fails', async () => {
        const r = await pick(['fail', 'fail', 'fail', 'fail', 'manage']);
        expect(r.result).toMatchObject({ ok: true, at: THROUGH });
        expect(r.picks).toBe(5);
    });

    test('a lock that never opens counts as shut after the attempts its odds call for', async () => {
        const cap = lockAttemptCap(statRandomChance(99, 4, 40));
        expect((1 - statRandomChance(99, 4, 40)) ** cap).toBeLessThanOrEqual(0.001);
        const r = await pick(['fail']);
        expect(r.result).toMatchObject({ ok: false, reason: 'refused' });
        expect(r.picks).toBe(cap);
    });

    test('a sprung trap is picked again while hitpoints hold, and spends no attempt', async () => {
        const traps = lockAttemptCap(statRandomChance(99, 4, 40)) + 1;
        const r = await pick([...Array<'trap'>(traps).fill('trap'), 'manage']);
        expect(r.result).toMatchObject({ ok: true });
        expect(r.picks).toBe(traps + 1);
    });

    test('a sprung trap with hitpoints under the low-HP line stops the picking', async () => {
        const r = await pick(['trap'], 40);
        expect(r.result).toMatchObject({ ok: false, reason: 'hurt' });
        expect(r.picks).toBe(1);
    });

    test('from the free side, "already unlocked" is no refusal', async () => {
        const r = await pick(['unlocked']);
        expect(r.result).toMatchObject({ ok: true });
    });
});

const way = (from: typeof STAND, to: typeof STAND, thieving: number, hitpoints = 99) =>
    nearestWay(from, [to], {
        account: {
            levels: { thieving, hitpoints: 99 },
            current: { thieving, hitpoints },
            coins: 0,
        },
        connectors: CONNECTORS,
        maxHops: MAX_HOPS,
    });

const picks = (w: ReturnType<typeof way>) =>
    (w?.hops ?? []).flatMap(h => (h.kind === 'cross' && h.move.at.x === STAND.x ? [h.move] : []));

describe('the locked doors of the world index', () => {
    test("each pick row has its dbrow's roll", () => {
        const rows = readFileSync(DBROW, 'utf8').split(/^\[/m).filter(Boolean);
        expect(rows).toHaveLength(10);
        for (const text of rows) {
            const value = (key: string) => new RegExp(`^data=${key},(.+)$`, 'm').exec(text)?.[1];
            const bounds = (key: string) => {
                const [low, high] = value(key)?.split(',').map(Number) ?? [];
                return low === undefined ? undefined : { low, high };
            };
            const gates = WORLD.gates.filter(g => g.trigger === `oploc2,${value('loc')}`);
            expect(gates.length).toBeGreaterThan(0);
            for (const g of gates) {
                expect({ low: g.roll?.low, high: g.roll?.high }).toEqual(bounds('door_successchance')!);
                expect(g.roll?.trap).toEqual(bounds('trap_successchance') as never);
            }
        }
    });

    test('the walk picks it from the locked side with the level, rolled', () => {
        expect(picks(way(STAND, THROUGH, 99))).toMatchObject([{ roll: { stat: 'thieving' } }]);
    });

    test('a level too low is never tried', () => {
        expect(picks(way(STAND, THROUGH, 60))).toEqual([]);
    });

    test('a trapped lock is left shut to a hurt account at a level that can still spring it', () => {
        expect(picks(way(STAND, THROUGH, 61, 40))).toEqual([]);
        // At 99 the trap roll cannot fail.
        expect(picks(way(STAND, THROUGH, 99, 40))).toHaveLength(1);
    });

    test('the free side is not rolled', () => {
        expect(picks(way(THROUGH, STAND, 1)).map(m => m.roll)).toEqual([undefined]);
    });
});

describe('walking out past a locked door', () => {
    test('the Open that walks the bot through is not followed by one from the locked side', async () => {
        const opened: number[] = [];
        // The door's edge is between z 3287 and 3288, shut to a walk.
        const walk = walking(undefined, (from, to) => from.z >= STAND.z !== to.z >= STAND.z);
        const driver = new TimelineDriver(
            [
                world()
                    .player({ at: { ...STAND, z: 3285 } })
                    .skill('Thieving', 99)
                    .loc('Door', STAND.x, STAND.z, { id: configId('loc', DOOR)!, options: ['Open', 'Pick Lock'] })
                    .build(),
            ],
            {
                react: (action, state) => {
                    if (action.type !== 'interactLoc') return walk(action, state);
                    opened.push(state.player!.worldZ);
                    if (state.player!.worldZ >= STAND.z) return s => world(s).message('This door is locked.').build();
                    // open_and_close_door: the bot is put on the door's tile and the loc is gone for 3 ticks.
                    return s => {
                        if (s.tick > state.tick + 3) return s;
                        return {
                            ...world(s).player({ at: STAND }).message('You go through the door.').build(),
                            nearbyLocs: [],
                        };
                    };
                },
            },
        );
        const run = await interpret(walkTo({ ...OP_ALONE, state: () => driver.state() }, STAND.x, 3290, 1), { driver });
        expect(run).toMatchObject({ kind: 'returned', value: { ok: true } });
        expect(opened).toHaveLength(1);
    });
});
