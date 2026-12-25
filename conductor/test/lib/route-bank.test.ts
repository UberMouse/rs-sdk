import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { bankOpenParams, bankOpenStopped, newAccountBank, onTutorialIsland, openRouteBank } from '../../lib/route-bank';
import type { StopCondition } from '../../lib/stop';
import type { TaskResult } from '../../lib/task';
import bank from '../../tasks/bank';
import { bankReact } from '../react';
import { simulate, type Simulation } from '../simulate';
import { world } from '../world';

const AREA = { x: 3185, z: 3436 };
const BANKED = [
    { name: 'Coins', count: 500 },
    { name: 'Bones', count: 5 },
];
const atBooth = world()
    .player({ at: AREA })
    .loc('Bank booth', AREA.x, AREA.z - 3, { options: ['Bank', 'Collect'] });

/** A timeline driver that hands every state it reads to `observe`, as run-task's state listener sees them live. */
class Watched extends TimelineDriver {
    constructor(
        states: BotWorldState[],
        opts: ConstructorParameters<typeof TimelineDriver>[1],
        private readonly observe: (s: BotWorldState) => void,
    ) {
        super(states, opts);
    }
    override state(): BotWorldState {
        const s = super.state();
        this.observe(s);
        return s;
    }
}

/** openRouteBank with the bank task simulated on `start`; `opens` false: a booth that never opens. */
async function open(start: BotWorldState, opens = true, routeStops: StopCondition[] = []) {
    let sim: Simulation | undefined;
    let given: StopCondition[] = [];
    const opened = await openRouteBank({
        cure: async () => {},
        state: () => start,
        stops: routeStops,
        run: async (params, stops, observe) => {
            given = stops;
            const driver = new Watched([start], opens ? { react: bankReact(BANKED) } : {}, observe);
            sim = await simulate(bank, { params, driver, stops });
            return sim.result;
        },
    });
    return { opened, sim: sim!, given };
}

/** The bank a route's open walks to from a tile; undefined is the nearest. */
const openAt = (x: number, z: number) => bankOpenParams(world().player({ at: { x, z } }).build()).area;

describe('bankOpenParams', () => {
    test('east of the Salve it goes to Canifis, as no walk comes back from a bank across the river', () => {
        const canifis = { x: 3512, z: 3480, radius: 4 };
        expect(openAt(3462, 3382)).toEqual(canifis);
        expect(openAt(3406, 3390)).toEqual(canifis);
        expect(openAt(3442, 9740)).toEqual(canifis);
        expect(openAt(3254, 3420)).toBeUndefined();
        expect(openAt(3412, 3488)).toBeUndefined();
    });

    test('keeps every pack name once; an empty pack keeps none', () => {
        const s = atBooth.inv('Logs', 2).inv('Bronze axe', 1).build();
        const dup = { ...s, inventory: [...s.inventory, { ...s.inventory[0]!, slot: 9 }] };
        expect(bankOpenParams(dup)).toEqual({ depositAllExcept: ['Logs', 'Bronze axe'], toRead: true });
        expect(bankOpenParams(atBooth.build())).toEqual({ depositAllExcept: [], toRead: true });
        // no bank in view: the trip there rests first at low HP
        expect(bankOpenParams(world().build())).toEqual({ depositAllExcept: [], toRead: false });
        expect(bankOpenParams(null)).toEqual({ depositAllExcept: [], toRead: false });
    });
});

describe('newAccountBank', () => {
    test('a bot on Tutorial Island (surface or its mine) has an empty bank; anywhere else it is unknown', () => {
        expect(
            newAccountBank(
                world()
                    .player({ at: { x: 3094, z: 3107 } })
                    .build(),
            ),
        ).toEqual(new Map());
        expect(onTutorialIsland(3080, 9505)).toBe(true);
        expect(newAccountBank(world().build())).toBeNull();
        expect(newAccountBank(null)).toBeNull();
        // The Wizards' Tower, just north of the island.
        expect(onTutorialIsland(3110, 3160)).toBe(false);
    });
});

describe('openRouteBank', () => {
    test('a pack with a repeated name opens the bank, deposits nothing and reads it', async () => {
        const s = atBooth.inv('Logs', 2).inv('Bronze axe', 1).build();
        const dup = { ...s, inventory: [...s.inventory, { ...s.inventory[0]!, slot: 9 }] };
        const { opened, sim } = await open(dup);
        expect(sim.result.status).toBe('done');
        expect(sim.sends.filter(r => r.startsWith('deposit'))).toEqual([]);
        expect(sim.result.inventoryDelta).toEqual({});
        expect('bank' in opened && [...opened.bank]).toEqual([
            ['Coins', 500],
            ['Bones', 5],
        ]);
    });

    test('an empty pack opens the bank and deposits nothing', async () => {
        const { opened, sim } = await open(atBooth.build());
        expect(sim.sends.filter(r => r.startsWith('deposit'))).toEqual([]);
        expect('bank' in opened).toBe(true);
    });

    test('a bank that will not open leaves it unread: the route goes on', async () => {
        const { opened } = await open(atBooth.inv('Logs', 1).build(), false);
        expect(opened).toMatchObject({ unread: expect.stringMatching(/^operate: cannot open bank \(timeout\)/) });
    });

    test('a refusal for no bank within reach leaves it unread', async () => {
        const karamja = world().player({ at: { x: 2915, z: 3170 } });
        const { opened, sim } = await open(karamja.build());
        expect(sim.result.reason).toStartWith('preflight: no bank a walk reaches');
        expect(opened).toMatchObject({ unread: sim.result.reason });
    });

    test("the route's ticks running out during the open end it capped, with the stop's reason", async () => {
        const walking = world().player({ at: { x: 3225, z: 3218 } });
        const { opened } = await open(walking.build(), false, [{ kind: 'ticks', ticks: 1 }]);
        expect(opened).toMatchObject({ status: 'stopped', reason: 'reached 1 ticks' });
        if (!('status' in opened)) return;
        const r = bankOpenStopped('r', 'tester', opened, { tickMs: 200 });
        expect(r).toMatchObject({ status: 'stopped', stop: { kind: 'cap', reason: 'reached 1 ticks' } });
    });

    test('any other failure stops the route failed, with the reason and no legs', async () => {
        const died = (await open(atBooth.build(), false)).sim.result;
        const opened = await openRouteBank({
            cure: async () => {},
            state: () => atBooth.build(),
            stops: [],
            run: async () => ({ ...died, code: 'death', reason: 'died during the run' }),
        });
        expect('status' in opened).toBe(true);
        if (!('status' in opened)) return;
        expect(opened.status).toBe('failed');
        expect(opened.reason).toBe('bank open: died during the run');
        expect(bankOpenStopped('r', 'tester', opened, { tickMsUnknown: true })).toMatchObject({ tickMsUnknown: true });
        expect(bankOpenStopped('r', 'tester', opened, { tickMs: 200 })).toEqual({
            task: 'route:r',
            status: 'failed',
            bot: 'tester',
            tickMs: 200,
            stop: { kind: 'failed', leg: null, reason: opened.reason, resume: 'rerun the same command' },
            legs: [],
            ticks: 0,
            idleTicksBetweenLegs: 0,
            watchdog: [],
        });
    });

    test('a restart under attack gets clear and then reads the bank; still attacked, the route stops', async () => {
        const hit = atBooth
            .npc('Goblin', AREA.x + 1, AREA.z, { inCombat: true, attacking: true, combatLevel: 2 })
            .player({ at: AREA, inCombat: true })
            .build();
        const attempt = async (clears: boolean) => {
            let at = hit;
            const escaped: (string | undefined)[] = [];
            const opened = await openRouteBank({
                cure: async () => {},
                state: () => at,
                stops: [],
                escape: async refused => {
                    escaped.push(refused.code);
                    if (clears) at = atBooth.build();
                },
                run: async (params, stops, observe) => {
                    const driver = new Watched([at], { react: bankReact(BANKED) }, observe);
                    return (await simulate(bank, { params, driver, stops })).result;
                },
            });
            return { opened, escaped };
        };
        const clear = await attempt(true);
        expect(clear.escaped).toEqual(['under-attack']);
        expect('bank' in clear.opened && clear.opened.bank.get('Coins')).toBe(500);
        const stuck = await attempt(false);
        expect(stuck.escaped).toEqual(['under-attack']);
        expect(stuck.opened).toMatchObject({ status: 'failed', reason: expect.stringContaining('in combat at') });
    });

    test('a restart under attack where no walk reaches a bank stays where it is: the legs know the way out', async () => {
        const at = world()
            .player({ at: { x: 3024, z: 9578 }, inCombat: true })
            .npc('Ice warrior', 3024, 9579, { inCombat: true, attacking: true, combatLevel: 57 })
            .build();
        const opened = await openRouteBank({
            cure: async () => {},
            state: () => at,
            stops: [],
            escape: () => Promise.reject(new Error('no escape: it may run deeper in')),
            run: async (params, stops, observe) => {
                const driver = new Watched([at], { react: bankReact(BANKED) }, observe);
                return (await simulate(bank, { params, driver, stops })).result;
            },
        });
        expect(opened).toMatchObject({ unread: expect.stringContaining('no bank a walk reaches from here') });
    });

    test('a death getting clear stops the route, though the respawned bot could open the bank', async () => {
        const hit = atBooth
            .npc('Goblin', AREA.x + 1, AREA.z, { inCombat: true, attacking: true, combatLevel: 2 })
            .player({ at: AREA, inCombat: true })
            .build();
        let at = hit;
        let opens = 0;
        const opened = await openRouteBank({
            cure: async () => {},
            state: () => at,
            stops: [],
            escape: async () => {
                const calm = atBooth.build();
                at = { ...calm, player: { ...calm.player!, lifeId: (hit.player!.lifeId ?? 0) + 1 } };
            },
            run: async (params, stops, observe) => {
                opens++;
                const driver = new Watched([at], { react: bankReact(BANKED) }, observe);
                return (await simulate(bank, { params, driver, stops })).result;
            },
        });
        expect(opens).toBe(1);
        expect(opened).toMatchObject({ status: 'failed', reason: expect.stringContaining('died') });
    });

    describe('restarted in the Wilderness', () => {
        const wild = world().player({ at: { x: 3214, z: 3809 } });
        const restart = async (after: BotWorldState, status: 'done' | 'failed' = 'done') => {
            let at = wild.build();
            let opens = 0;
            const opened = await openRouteBank({
                cure: async () => {},
                state: () => at,
                stops: [],
                leaveWilderness: async () => {
                    at = after;
                    return { status, reason: 'no way on' } as TaskResult;
                },
                run: async (params, stops, observe) => {
                    opens++;
                    const driver = new Watched([at], { react: bankReact(BANKED) }, observe);
                    return (await simulate(bank, { params, driver, stops })).result;
                },
            });
            return { opened, opens };
        };

        test('the bot is walked out, and then the bank is read', async () => {
            const { opened } = await restart(atBooth.build());
            expect('bank' in opened && opened.bank.get('Coins')).toBe(500);
        });

        test('a way out that failed, or a death on it, stops the route without opening the bank', async () => {
            const stuck = await restart(wild.build(), 'failed');
            expect(stuck).toMatchObject({
                opens: 0,
                opened: { status: 'failed', reason: 'bank open: way out of the Wilderness: no way on' },
            });
            const calm = atBooth.build();
            const respawned = { ...calm, player: { ...calm.player!, lifeId: (calm.player!.lifeId ?? 0) + 1 } };
            const died = await restart(respawned);
            expect(died).toMatchObject({
                opens: 0,
                opened: { status: 'failed', reason: expect.stringContaining('died') },
            });
        });
    });

    test("the bank trip gets the route's ticks stops only", async () => {
        const { given } = await open(atBooth.build(), true, [
            { kind: 'ticks', ticks: 500 },
            { kind: 'level', skill: 'Attack', level: 10 },
        ]);
        expect(given).toEqual([{ kind: 'ticks', ticks: 500 }]);
    });
});
