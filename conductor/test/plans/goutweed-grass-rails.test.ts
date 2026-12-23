// The Snape grass trips of goutweed-potions under the real plan rails: trips that bring as many blades as the last end in
// states seen before, and must not end the plan as idle. The tasks are stand-ins that change a small world.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import type { BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { ticks } from '../../core/op';
import type { Phase, PlanDef, PlanView } from '../../lib/plan';
import { defineTask } from '../../lib/task';
import { xpForLevel } from '../../lib/xp';
import plan from '../../plans/goutweed-potions';
import beforeSlayer from '../../plans/goutweed-potions-slayer';
import { simulatePlan } from '../simulate';
import { world } from '../world';

const HOME = { x: 2945, z: 3368 };
const APRON = 'Brown apron';
const BODY = 'Rune chainbody';
const GRASS = 'Snape grass';
/** The phases the grass trips take; any other one means that they are over. */
const TRIPS =
    'stash grass-kit grass apron-kit to-thessalia apron diary-home guild-wear guild-grass apron-off rearm-kit rearm'.split(
        ' ',
    );
const SKILLS = 'Thieving Agility Attack Strength Defence Hitpoints Ranged Mining Smithing Magic Crafting'.split(' ');
const ids: string[] = [];
const idOf = (name: string) => 40_000 + (ids.includes(name) ? ids.indexOf(name) : ids.push(name) - 1);

type Items = Record<string, number>;
const add = (to: Items, name: string, n: number) => {
    to[name] = (to[name] ?? 0) + n;
    if (to[name] <= 0) delete to[name];
};

interface Setup {
    /** The blades each trip brings, outside and in the Guild; the last one goes on for ever. */
    outside: number[];
    inside?: number[];
    crafting?: number;
    /** Phases that fail the first time. */
    fails?: string[];
    slayer?: number;
}

class GrassWorld extends TimelineDriver {
    private tick = 1;
    private at = HOME;
    private readonly pack: Items = {};
    private readonly worn = new Set(['Staff of air', BODY]);
    private readonly bank: Items = {
        'Law rune': 100,
        'Water rune': 100,
        'Fire rune': 100,
        Coins: 5000,
        'Dusty key': 1,
        Swordfish: 300,
        'Vial of water': 200,
        Avantoe: 30,
        'Ranarr weed': 60,
    };
    private bankOpen = false;
    private shown: BotWorldState | undefined;
    private readonly fails: string[];
    readonly ran: string[] = [];
    over = '';

    constructor(private readonly o: Setup) {
        super([world().build()]);
        this.fails = [...(o.fails ?? [])];
    }

    override state(): BotWorldState {
        // the parent asks before this one's fields are there
        if (!this.pack) return super.state();
        if (this.shown?.tick === this.tick) return this.shown;
        const { crafting = 80, slayer = 99 } = this.o;
        const levels = {
            ...Object.fromEntries(SKILLS.map(s => [s, 80])),
            Prayer: 43,
            Herblore: 70,
            Crafting: crafting,
        };
        let w = world().tick(this.tick).player({ at: this.at });
        for (const [skill, level] of Object.entries({ ...levels, Slayer: slayer }))
            w = w.skill(skill, level, xpForLevel(level));
        for (const [name, count] of Object.entries(this.pack)) w = w.inv(name, count, { id: idOf(name) });
        w = w.equipment(...[...this.worn].map(name => ({ name, id: idOf(name) })));
        if (this.bankOpen)
            w = w.bank(Object.entries(this.bank).map(([name, count]) => ({ name, count, id: idOf(name) })));
        return (this.shown = w.build());
    }

    override async nextTick(): Promise<BotWorldState> {
        this.tick++;
        return this.state();
    }

    private wear(on: string, off: string): void {
        add(this.pack, on, -1);
        this.worn.add(on);
        if (this.worn.delete(off)) add(this.pack, off, 1);
    }

    private pick(list: number[], wanted: number) {
        const lacks = wanted - (this.pack[GRASS] ?? 0);
        const got = Math.min(list.length > 1 ? list.shift()! : list[0]!, lacks);
        if (got) add(this.pack, GRASS, got);
        return got === lacks ? { done: 'all' } : { done: 'few', code: 'slow' };
    }

    /** What a run of the phase does to the world. */
    private act(name: string, p: Record<string, unknown>): { done: string; code?: string } | { fail: string } {
        if (this.fails.includes(name)) {
            this.fails.splice(this.fails.indexOf(name), 1);
            return { fail: 'scripted' };
        }
        const wanted = () => (p.items as { count: number }[])[0]!.count;
        if (name === 'grass') {
            this.at = { x: 2907, z: 3296 };
            return this.pick(this.o.outside, wanted());
        }
        if (name === 'guild-grass') {
            this.at = { x: 2917, z: 3275 };
            return this.pick(this.o.inside ?? [0], wanted());
        }
        if (name === 'guild-wear') this.wear(APRON, BODY);
        else if (name === 'apron-off' || name === 'rearm') this.wear(BODY, APRON);
        else if (name === 'to-thessalia' || name === 'diary-home') {
            add(this.pack, 'Law rune', -1);
            this.at = name === 'diary-home' ? { x: 2965, z: 3378 } : { x: 3213, z: 3424 };
        } else if (name === 'apron') {
            this.at = { x: 3204, z: 3417 };
            add(this.pack, 'Coins', -2);
            add(this.pack, APRON, 1);
        } else {
            this.at = HOME;
            const { depositAllExcept: kept, withdraw = [] } = p as {
                depositAllExcept: string[];
                withdraw?: { item: string; count: number }[];
            };
            for (const [item, n] of Object.entries(this.pack))
                if (!kept.includes(item)) {
                    add(this.bank, item, n);
                    delete this.pack[item];
                }
            for (const { item, count } of withdraw) {
                const n = Math.min(count - (this.pack[item] ?? 0), this.bank[item] ?? 0);
                if (n <= 0) continue;
                add(this.bank, item, -n);
                add(this.pack, item, n);
            }
            this.bankOpen = true;
        }
        return { done: name };
    }

    /** The phase with a stand-in for its task, given the params the real task would get. */
    standIn(p: Phase): Phase {
        const act = (params: Record<string, unknown>) => {
            if (!TRIPS.includes(p.name)) {
                this.over = p.name;
                return { done: 'over' };
            }
            this.ran.push(p.name);
            return this.act(p.name, params);
        };
        const close = () => void (this.bankOpen = false);
        const task = defineTask({
            name: p.task.name,
            description: 'a stand-in',
            outcomes: { slow: 'few' },
            params: z.any(),
            steps: [
                {
                    name: 'act',
                    when: () => true,
                    *run(ctx) {
                        yield* ticks(1);
                        const r = act(ctx.params as Record<string, unknown>);
                        yield* ticks(1);
                        close();
                        yield* ticks(1);
                        return r;
                    },
                },
            ],
        });
        const params = (v: PlanView) => p.task.params.parse(typeof p.params === 'function' ? p.params(v) : p.params);
        return { ...p, task, params, carry: undefined, obtains: undefined, keeps: undefined } as Phase;
    }
}

const play = async (o: Setup, of: PlanDef = plan) => {
    const w = new GrassWorld({ ...o, outside: [...o.outside], ...(o.inside && { inside: [...o.inside] }) });
    const def: PlanDef = {
        ...of,
        requires: undefined,
        until: () => w.over !== '',
        phases: of.phases.map(p => w.standIn(p)),
    };
    const { result } = await simulatePlan(def, { driver: w });
    return { over: w.over, trips: w.ran.filter(n => n === 'grass').length, why: result.reason };
};

describe('goutweed-potions: grass trips that bring the same few blades', () => {
    test('outside alone: the plan goes on to goutweed, or brews what is enough', async () => {
        expect(await play({ outside: [3], crafting: 1 })).toMatchObject({ over: 'restock', trips: 2 });
        expect(await play({ outside: [8], crafting: 1 })).toMatchObject({ over: 'batch-snape', trips: 2 });
        const early = { outside: [3], crafting: 1, slayer: 1 };
        expect(await play(early, beforeSlayer)).toMatchObject({ over: 'restock', trips: 2 });
    });

    test('with the Guild: as many outside, as many inside, trip after trip', async () => {
        expect(await play({ outside: [3], inside: [3] })).toMatchObject({ over: 'batch-snape', trips: 3 });
        expect(await play({ outside: [1], inside: [6] })).toMatchObject({ over: 'batch-snape', trips: 3 });
        expect(await play({ outside: [0], inside: [0] })).toMatchObject({ over: 'restock', trips: 2 });
    });

    test('phases that fail on the way are no end either', async () => {
        for (const fails of [['guild-wear'], ['to-thessalia'], ['apron'], ['apron-off'], ['to-thessalia', 'apron']])
            expect((await play({ outside: [3], inside: [3], fails })).over).toMatch(/^(restock|batch-snape)$/);
    });
});
