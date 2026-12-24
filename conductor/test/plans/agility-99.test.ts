// Plan agility-99: from every place a run may be started again, with any food, some phase takes the bot on.
import { describe, expect, test } from 'bun:test';
import * as zod from 'zod/v4';
import { send, ticks } from '../../core/op';
import { walking } from '../react';
import { type PlanDef, type PlanView } from '../../lib/plan';
import { ATTACKED_OUTCOME } from '../../lib/player-guard';
import { defineTask, type TaskDef } from '../../lib/task';
import { simulatePlan } from '../simulate';
import { accountOf } from '../../lib/account';
import { CONNECTORS, MAX_HOPS } from '../../lib/connectors';
import { nearestWay } from '../../lib/walk-graph';
import { world } from '../world';
import type { EndedRun, TaskResult } from '../../lib/task';
import { ICE_PLATEAU_WAY } from '../../lib/way';
import plan from '../../plans/agility-99';
import laps from '../../plans/agility-wilderness';

interface Opts {
    x: number;
    z: number;
    food: number;
    agility: number;
    /** Runs of bank-edge so far. */
    banked?: number;
    /** Law runes in the bank. */
    laws?: number;
    /** Items worn. */
    worn?: number;
    free?: number;
    /** Runs of bank-draynor so far. */
    draynor?: number;
    /** The armour and the staff taken off before the laps: how many of each are banked, and are held. */
    /** The code the run before ended with. */
    last?: string;
    hp?: number;
    /** Runs a player's attack ended, and the bank visits that answered them. */
    attacked?: number;
    rested?: number;
    /** Nothing has run in this process. */
    fresh?: boolean;
    gear?: { banked?: number; held?: number; tries?: number; dressed?: number };
}
const GEAR = ['Khazard helmet', 'Khazard armour', 'Staff of air'];
const isGear = (item: unknown) => typeof item === 'string' && GEAR.includes(item);
const view = ({
    x,
    z,
    food,
    agility,
    banked = 0,
    laws = 0,
    worn = 0,
    free = 8,
    draynor = 1,
    gear = {},
    last,
    hp = 50,
    attacked = 0,
    rested = 0,
    fresh = false,
}: Opts): PlanView =>
    ({
        state: { player: { worldX: x, worldZ: z, level: 0 }, equipment: Array.from({ length: worn }) },
        last: last && { code: last },
        hp: { current: hp, max: 50 },
        x,
        z,
        free,
        inv: (item: unknown) => (isGear(item) ? (gear.held ?? 0) : food),
        level: () => agility,
        bank: (item: unknown) => (isGear(item) ? (gear.banked ?? 0) : laws),
        count: (name: string) => (name === 'attacked' ? attacked : rested),
        runs: (name: string) =>
            fresh
                ? 0
                : ({
                      'bank-edge': banked,
                      'bank-draynor': draynor,
                      'runes-back': gear.tries ?? 0,
                      dress: gear.dressed ?? 0,
                  }[name] ?? 1),
    }) as unknown as PlanView;

const chosen = (o: Opts, of = plan) => of.phases.find(p => p.when?.(view(o)) ?? true)?.name;

const PLACES = {
    draynor: { x: 3092, z: 3243 },
    gnome: { x: 2474, z: 3436 },
    road: { x: 2800, z: 3450 },
    edgeville: { x: 3094, z: 3492 },
    wildPath: { x: 3000, z: 3890 },
    ridge: { x: 2998, z: 3928 },
    door: { x: 2998, z: 3915 },
    compound: { x: 3002, z: 3945 },
    pit: { x: 3005, z: 10357 },
};

describe('plan agility-99', () => {
    test('every place, food and level has a phase', () => {
        const stuck: string[] = [];
        for (const [place, at] of Object.entries(PLACES))
            for (const food of [0, 1, 3, 4, 9, 10, 24])
                for (const agility of [1, 52, 98, 99])
                    for (const banked of [0, 1]) {
                        const o = { ...at, food, agility, banked };
                        const inWild = at.z > 3523;
                        // Done: 99 and out of the Wilderness. Below 52 nothing is meant to stand in it.
                        if (agility >= 99 && !inWild) continue;
                        if (agility < 52 && inWild) continue;
                        if (!chosen(o)) stuck.push(`${place} food ${food} agility ${agility} banked ${banked}`);
                    }
        expect(stuck).toEqual([]);
    });

    test('inside the compound and the pit it laps, whatever the food; elsewhere in the Wilderness it flees when short', () => {
        for (const at of [PLACES.compound, PLACES.pit])
            expect(chosen({ ...at, food: 0, agility: 60 })).toBe('wild-laps');
        for (const at of [PLACES.door, PLACES.wildPath, PLACES.ridge])
            expect(chosen({ ...at, food: 0, agility: 60 })).toBe('leave');
        expect(chosen({ ...PLACES.wildPath, food: 6, agility: 60 })).toBe('enter');
    });

    test('attacked by a player it leaves the Wilderness, eats and restocks, and only then goes back', () => {
        for (const p of [plan, laps]) {
            const pick = (o: Omit<Opts, 'agility'>) => chosen({ agility: 60, banked: 1, ...o }, p);
            const [course, bank] = p === plan ? ['wild-laps', 'bank-edge'] : ['agility', 'bank'];
            const wild = { food: 20, attacked: 1 };
            for (const place of ['wildPath', 'door'] as const)
                expect([p.name, place, pick({ ...PLACES[place], ...wild })]).toEqual([p.name, place, 'leave']);
            // out through the gate, and out of the pit first, without a lap
            for (const place of ['compound', 'pit'] as const)
                expect(pick({ ...PLACES[place], ...wild })).toBe('compound-out');
            expect(pick({ ...PLACES.edgeville, ...wild, hp: 30 })).toBe('eat-up');
            const eats = p.phases.find(q => q.name === 'eat-up')!;
            const params = eats.params as (v: PlanView) => unknown;
            const fed = params(view({ ...PLACES.edgeville, ...wild, agility: 60, hp: 30 }));
            expect(eats.task.params.safeParse(fed).success).toBe(true);
            // whatever ran since: the walk out, the bite
            expect(pick({ ...PLACES.edgeville, ...wild, last: 'done' })).toBe(bank);
            expect(pick({ ...PLACES.edgeville, ...wild, rested: 1 })).toBe('enter');
            expect(pick({ ...PLACES.door, ...wild, rested: 1 })).toBe(course);
            for (const name of [course, 'enter', 'compound-out']) {
                const { onFail, counts } = p.phases.find(q => (q.name ?? q.task.name) === name)!;
                const ended = { status: 'failed', code: 'attacked' } as TaskResult;
                const v = view({ ...PLACES.door, food: 20, agility: 60 });
                expect([name, typeof onFail === 'function' && onFail(ended, v)]).toEqual([name, 'retry']);
                expect(counts!(ended, v)).toEqual(['attacked']);
            }
            const v = view({ ...PLACES.edgeville, food: 24, agility: 60, attacked: 2 });
            const { counts } = p.phases.find(q => (q.name ?? q.task.name) === bank)!;
            expect(counts!({ status: 'done' } as EndedRun, v)).toEqual(['rested', 'rested']);
            expect(counts!({ status: 'failed' } as EndedRun, v)).toEqual([]);
        }
    });

    test('started again in the Wilderness it leads out first; inside the compound through the gate, and laps no more until it was out', () => {
        for (const p of [plan, laps]) {
            const pick = (at: { x: number; z: number }) => chosen({ ...at, food: 10, agility: 60, fresh: true }, p);
            expect([pick(PLACES.door), pick(PLACES.wildPath)]).toEqual(['leave', 'leave']);
            expect([pick(PLACES.compound), pick(PLACES.pit)]).toEqual(['compound-out', 'compound-out']);
            const out = p.phases.find(q => q.name === 'compound-out')!;
            expect(out.task.params.safeParse(out.params)).toMatchObject({ success: true, data: { leave: true } });
            // At the door again it goes on out, rather than back in; the way in ends it.
            expect(pick(PLACES.door)).toBe('leave');
        }
    });

    test('attack after attack on the way in, with no XP between: ten end it by name, never the idle rail', async () => {
        for (const p of [plan, laps]) {
            /** Edgeville, stocked up: the way in fails `attacks` times half up the road, everything else is done. */
            const play = async (attacks: number) => {
                let failed = 0;
                const task = (name: string) =>
                    defineTask({
                        name,
                        description: 'Scripted.',
                        params: zod.object({}).loose(),
                        steps: [
                            {
                                name: 'end',
                                when: () => true,
                                *run() {
                                    const to = name === 'enter' ? { x: 3097, z: 3625 } : PLACES.edgeville;
                                    yield* send({ type: 'walkTo', ...to, running: true, reason: name });
                                    yield* ticks(3);
                                    if (name !== 'enter' || ++failed > attacks) return { done: name };
                                    return { fail: 'a player attacked', code: 'attacked' };
                                },
                            },
                        ],
                        outcomes: ATTACKED_OUTCOME,
                    }) as unknown as TaskDef;
                const phases = p.phases.map(q => ({ ...q, task: task(q.name ?? q.task.name), params: {} }));
                const start = world()
                    .player({ at: PLACES.edgeville, hp: 50, maxHp: 50 })
                    .skill('Agility', 60)
                    .inv(p === plan ? 'Swordfish' : 'Salmon', 24, {
                        id: p === plan ? 373 : 329,
                        options: [{ text: 'Eat', opIndex: 1 }],
                    });
                return simulatePlan(
                    {
                        ...p,
                        needs: [],
                        bankNeeds: [],
                        phases,
                        until: (v: PlanView) => v.runs('enter') > attacks,
                    } as unknown as PlanDef,
                    { timeline: start.series(1), react: walking() },
                );
            };
            const four = await play(4);
            expect([p.name, four.result.status]).toEqual([p.name, 'done']);
            const ten = await play(20);
            expect([p.name, ten.result.code]).toEqual([p.name, 'repeat-fail']);
            expect(ten.result.reason).toStartWith('enter failed 10 times in a row');
        }
    });

    test('after a death at 1 HP with nothing held it goes for the banked food rather than rest', () => {
        const dead = { ...PLACES.road, agility: 60, banked: 1 };
        expect(chosen({ ...dead, food: 0, hp: 1 })).toBe('to-edge-hurt');
        expect(chosen({ ...PLACES.edgeville, agility: 60, banked: 1, food: 0, hp: 1 })).toBe('bank-edge');
        expect(chosen({ ...dead, food: 0 })).toBe('to-edge');
        expect(chosen({ ...dead, food: 3, hp: 1 })).toBe('to-edge');
    });

    test('a bot already at 52 skips the gnome course and banks before it walks in', () => {
        expect(chosen({ ...PLACES.edgeville, food: 24, agility: 55 })).toBe('bank-edge');
        expect(chosen({ ...PLACES.draynor, food: 24, agility: 55 })).toBe('to-edge');
        expect(chosen({ ...PLACES.edgeville, food: 24, agility: 55, banked: 1 })).toBe('enter');
    });

    test('what is worn comes off before a bank visit, and never in the Wilderness', () => {
        const worn = { food: 0, worn: 4 };
        expect(chosen({ ...PLACES.draynor, ...worn, agility: 1, draynor: 0 })).toBe('strip');
        expect(chosen({ ...PLACES.draynor, food: 0, agility: 1, draynor: 0 })).toBe('bank-draynor');
        expect(chosen({ ...PLACES.edgeville, ...worn, agility: 55 })).toBe('strip-edge');
        // a slot for each piece, or the pack goes first: the strip is refused short of that
        for (const free of [0, 3]) {
            expect(chosen({ ...PLACES.edgeville, ...worn, agility: 55, free })).toBe('unload-edge');
            expect(chosen({ ...PLACES.draynor, ...worn, agility: 1, draynor: 0, free })).toBe('unload');
        }
        expect(chosen({ ...PLACES.edgeville, ...worn, agility: 55, free: 4 })).toBe('strip-edge');
        expect(chosen({ ...PLACES.edgeville, food: 0, agility: 55 })).toBe('bank-edge');
        expect(chosen({ ...PLACES.compound, ...worn, agility: 60 })).toBe('wild-laps');
        expect(chosen({ ...PLACES.wildPath, ...worn, agility: 60 })).toBe('leave');
    });

    test('the laws banked before the laps are drawn again once out, at 99', () => {
        const out = { food: 10, agility: 99, banked: 1, laws: 57 };
        expect(chosen({ ...PLACES.edgeville, ...out })).toBe('runes-back');
        expect(chosen({ ...PLACES.draynor, ...out })).toBe('to-edge');
        expect(plan.until!(view({ ...PLACES.edgeville, ...out }))).toBe(false);
        expect(plan.until!(view({ ...PLACES.edgeville, ...out, laws: 0 }))).toBe(true);
    });

    // c6fresh3, 2026-12-23: what came off before the laps stayed in the bank until Holy Grail was done
    test('the armour and the staff taken off before the laps are worn again once out', () => {
        const out = { ...PLACES.edgeville, food: 3, agility: 99, banked: 1 };
        const end = (gear: Opts['gear'], more = {}) => plan.until!(view({ ...out, gear, ...more }));
        expect(chosen({ ...out, gear: { banked: 1 } })).toBe('runes-back');
        expect(end({ banked: 1 })).toBe(false);
        expect(chosen({ ...out, gear: { held: 1, tries: 1 } })).toBe('dress');
        expect(end({ held: 1, tries: 1 })).toBe(false);
        const dress = plan.phases.find(p => p.name === 'dress')!;
        expect((dress.params as (v: PlanView) => unknown)(view({ ...out, gear: { held: 1 } }))).toEqual({
            equip: GEAR,
        });
        // no second go for what the pack had no slot for, nor for what would not be worn
        expect(end({ banked: 1, tries: 1 })).toBe(true);
        expect(end({ held: 1, tries: 1, dressed: 1 })).toBe(true);
        // never in the Wilderness, nor between the laps
        expect(chosen({ ...out, ...PLACES.wildPath, gear: { held: 1 } })).toBe('leave');
        expect(chosen({ ...out, agility: 60, gear: { held: 1, banked: 1 } })).not.toBe('dress');
    });
});

test('both plans eat up for the ice monsters on the walk to the course and back', () => {
    for (const p of [plan, laps]) expect(p.ways).toEqual([ICE_PLATEAU_WAY]);
});

test("the waterfall's ledge is not the gnome course across the river", () => {
    const far = { food: 24, agility: 1 };
    expect(chosen({ x: 2511, z: 3463, ...far })).toBe(chosen({ ...PLACES.road, ...far })!);
    expect(chosen({ x: 2511, z: 3463, ...far })).not.toBe(chosen({ ...PLACES.gnome, ...far }));
});

const ground = (p: { x: number; z: number }) => ({ level: 0, x: p.x, z: p.z });

test('it gets to the course and back with no Law rune, held or banked', () => {
    const tasks = new Set(plan.phases.map(p => p.task.name));
    expect([...tasks].toSorted()).toEqual(['agility', 'bank', 'eat', 'items', 'travel']);
    expect(JSON.stringify([plan.kit ?? [], plan.bankNeeds])).not.toContain('Law');
    // every walk of it casts nothing, and has a way on foot for an account with no rune and no coin
    const bare = accountOf(world().skill('Agility', 52, 130_000).build());
    const on = { account: bare, connectors: CONNECTORS, maxHops: MAX_HOPS };
    const { draynor, gnome, edgeville, door } = PLACES;
    const lumbridge = { x: 3222, z: 3218 };
    const walks = [
        [lumbridge, draynor],
        [draynor, gnome],
        [gnome, edgeville],
        [lumbridge, edgeville],
        [edgeville, door],
        [door, edgeville],
    ] as const;
    for (const [from, to] of walks)
        expect([from, to, !!nearestWay(ground(from), [ground(to)], on)]).toEqual([from, to, true]);
    for (const p of plan.phases.filter(q => q.task.name === 'travel'))
        expect([p.name, (p.params as { spells?: boolean }).spells ?? false]).toEqual([p.name, false]);
    // at 99 in Edgeville with none in the bank it is done: nothing is owed
    expect(plan.until!(view({ ...edgeville, food: 5, agility: 99 }))).toBe(true);
});
