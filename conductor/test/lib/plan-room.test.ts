// A phase that finds the pack full (lib/plan/room.ts): the runner frees one slot and runs it again.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { Effect } from '../../core/drivers/timeline';
import { definePlan, phase, type PlanDef, type PlanView } from '../../lib/plan';
import { endedPackFull, lootWanted, ROOM_PHASE, spareSlot } from '../../lib/plan/room';
import type { PlanRun } from '../../lib/plan/run';
import { planView } from '../../lib/plan/view';
import combatTask from '../../tasks/combat';
import interactTask from '../../tasks/interact';
import pickupTask from '../../tasks/pickup';
import talkTask from '../../tasks/talk';
import { consume, walking } from '../react';
import { simulatePlan } from '../simulate';
import { INVENTORY_SLOTS } from '../../lib/util';
import type { TaskResult } from '../../lib/task';
import { type World, world } from '../world';

const AT = { x: 3222, z: 3218 };
const KNIFE = 946;
const start = world().player({ at: AT, hp: 40, maxHp: 40 }).skill('Mining', 1);
/** The pack filled up with rope nobody may throw away. */
const filled = (w: World) => w.inv('Rope', INVENTORY_SLOTS - w.build().inventory.length, { id: 954 });
const EATS = ['Swordfish', 'Salmon', 'Trout', 'Redberry pie'];
/** `count` of an item added to the pack, with the option the game gives it. */
const carry = (w: World, name: string, count = 1): World =>
    w.inv(name, count, {
        id: 30_000 + name.length,
        options: EATS.includes(name)
            ? [{ text: 'Eat', opIndex: 1 }]
            : name === 'Bones'
              ? [{ text: 'Bury', opIndex: 1 }]
              : [],
    });
const pack = (w: World, held: Record<string, number>): World =>
    Object.entries(held).reduce((x, [name, n]) => carry(x, name, n), w);

/** Takes, eats, drops and buries as the game does. */
function game(action: BotAction, state: BotWorldState): Effect | undefined {
    if (action.type === 'useInventoryItem') {
        const item = state.inventory.find(i => i.slot === action.slot);
        if (item?.optionsWithIndex.some(o => o.opIndex === action.optionIndex && o.text === 'Bury'))
            return s => ({ ...s, inventory: s.inventory.filter(i => i !== item && i.slot !== item.slot) });
    }
    if (action.type !== 'pickupItem') return consume(action, state);
    let done = false;
    return s => {
        if (done || s.inventory.length >= INVENTORY_SLOTS) return s;
        done = true;
        return world(s).inv('Knife', 1, { id: KNIFE }).build();
    };
}
/** Plays `def` from the pack `w`, the world otherwise still. */
const play = (def: PlanDef, w: World, react = game) =>
    simulatePlan(def, { timeline: [w.build()], react: walking(react) });
const ran = (r: Awaited<ReturnType<typeof play>>) => r.runs.map(x => x.phase);
const freed = (r: Awaited<ReturnType<typeof play>>) =>
    r.events.filter(e => e.type === 'free-slot').map(e => `${e.how} ${e.item}`);

const knifeSpawn = (extra: Partial<PlanDef> = {}, when?: (v: PlanView) => boolean) =>
    definePlan({
        name: 'test-plan',
        until: v => v.inv('Knife') > 0,
        phases: [
            phase(
                pickupTask,
                { area: { ...AT, radius: 3 }, items: [{ item: 'Knife' }], maxWaitTicks: 10 },
                { name: 'take', ...(when && { when }) },
            ),
        ],
        ...extra,
    });
const beside = start.ground('Knife', AT.x + 1, AT.z, 1, { id: KNIFE });

const refuse = (action: BotAction, state: BotWorldState): Effect | undefined => {
    if (action.type !== 'pickupItem') return consume(action, state);
    const said = { type: 0, text: "You don't have enough inventory space to hold that item.", sender: '' };
    const at = state.tick + 1;
    return s => ({ ...s, gameMessages: [...s.gameMessages, { ...said, tick: at, fromSelf: false }] });
};

const taking = (extra: { obtains?: string[] }) =>
    definePlan({
        name: 'test-plan',
        until: v => v.runs('search') > 0,
        phases: [
            phase(interactTask, { target: 'loc', name: '^Crate$', option: '^Search$' }, { name: 'search', ...extra }),
        ],
    });

const searched =
    (text: string) =>
    (action: BotAction, state: BotWorldState): Effect | undefined => {
        if (action.type !== 'interactLoc') return consume(action, state);
        const tick = state.tick + 1;
        return s => ({
            ...s,
            gameMessages: [...s.gameMessages, { type: 0, text, sender: '', tick, fromSelf: false }],
        });
    };

const gotMail = (v: PlanView) => v.inv('Goblin mail') > 0;

describe('what a full pack gives up', () => {
    const cases: [string, World, Partial<PlanDef>, string | null][] = [
        ['the weakest food first', pack(beside, { Swordfish: 2, Salmon: 1, Bones: 1 }), {}, 'eat Salmon'],
        ['never a pie a quest may want', pack(beside, { Salmon: 2, 'Redberry pie': 1 }), {}, 'eat Salmon'],
        ['what is worth nothing before any food', pack(beside, { Salmon: 2, Vial: 1, Bones: 1 }), {}, 'drop Vial'],
        ['bones when one bite is left', pack(beside, { Swordfish: 1, Bones: 1 }), {}, 'bury Bones'],
        [
            'no vial the plan needs',
            pack(beside, { Salmon: 2, Vial: 1 }),
            { bankNeeds: [{ item: 'Vial' }] },
            'eat Salmon',
        ],
        ['an empty vial', pack(beside, { Vial: 1 }), { expendable: ['Rope'] }, 'drop Vial'],
        ['what the plan can do without, last', beside, { expendable: ['Rope'] }, 'drop Rope'],
        ['nothing else', pack(beside, { 'Vial of water': 1, Hammer: 1, 'Air rune': 5 }), {}, null],
        ['no bones the plan needs', pack(beside, { Bones: 1 }), { bankNeeds: [{ item: 'Bones' }] }, null],
        ["none of Death Plateau's Trout", pack(beside, { Trout: 9 }), {}, null],
    ];
    test.each(cases)('%s', async (_name, w, extra, gives) => {
        const r = await play(knifeSpawn(extra), filled(w));
        expect(freed(r)).toEqual(gives === null ? [] : [gives]);
        if (gives === null)
            expect(r.result).toMatchObject({ status: 'failed', reason: expect.stringContaining('no inventory slot') });
        else expect(r.result).toMatchObject({ status: 'done', reason: 'plan until met' });
    });

    test('never a stack: noted vials are one slot', async () => {
        const s = pack(beside, { Vial: 1 }).build();
        const noted = world({ ...s, inventory: s.inventory.map(i => (i.name === 'Vial' ? { ...i, count: 500 } : i)) });
        const r = await play(knifeSpawn({ expendable: ['Vial'] }), filled(noted));
        expect(freed(r)).toEqual([]);
    });

    test('not bones a phase that is not due yet names', async () => {
        const def = knifeSpawn();
        const later = phase(
            interactTask,
            { target: 'loc', name: 'Altar', use: { item: '^Bones$' } },
            { name: 'offer', when: () => false },
        );
        const r = await play({ ...def, phases: [...def.phases, later] }, filled(pack(beside, { Bones: 1 })));
        expect(freed(r)).toEqual([]);
        expect(r.result.status).toBe('failed');
    });

    test('food the plan names stays unless a phase eats it', async () => {
        const w = filled(pack(beside, { Swordfish: 3 }));
        const needs = { needs: [{ item: 'Swordfish', count: 3 }] };
        expect(freed(await play(knifeSpawn(needs), w))).toEqual([]);
        const def = knifeSpawn(needs);
        const fight = phase(
            combatTask,
            { target: 'Goblin', area: { ...AT, radius: 5 }, food: ['Swordfish'] },
            { when: () => false },
        );
        expect(freed(await play({ ...def, phases: [...def.phases, fight] }, w))).toEqual(['eat Swordfish']);
    });
});

describe('a phase that failed pack-full', () => {
    test('runs again though its when no longer holds with a slot free', async () => {
        const w = filled(pack(beside, { Swordfish: 2 }));
        const r = await play(
            knifeSpawn({}, v => v.full),
            w,
        );
        expect(ran(r)).toEqual(['take', ROOM_PHASE, 'take']);
        expect(r.result.status).toBe('done');
    });

    test('is given one slot, then its failure stands', async () => {
        // The game refuses the take whatever the pack holds.
        const w = filled(pack(beside, { Swordfish: 4 }));
        const r = await play(knifeSpawn(), w, refuse);
        expect(ran(r)).toEqual(['take', ROOM_PHASE, 'take']);
        expect(r.result).toMatchObject({ status: 'failed', reason: 'take: pickup: Inventory is full' });
    });
});

describe('a talk or an interaction for an item', () => {
    const crate = start.loc('Crate', AT.x + 1, AT.z, { options: ['Search'] });

    test('has a slot before it starts', async () => {
        const r = await play(
            taking({ obtains: ['Knife'] }),
            filled(pack(crate, { Salmon: 2 })),
            searched('You find it.'),
        );
        expect(ran(r)).toEqual([ROOM_PHASE, 'search']);
        expect(r.result.status).toBe('done');
    });

    test('is run again after a slot is freed when the script says the pack is full', async () => {
        const w = filled(pack(crate, { Salmon: 2 }));
        const def = { ...taking({}), until: (v: PlanView) => v.runs('search') > 1 };
        const r = await play(def, w, searched("There is a key, but you don't have room to take it."));
        expect(ran(r)).toEqual(['search', ROOM_PHASE, 'search']);
        const other = await play(taking({}), w, searched("There isn't enough space to set up here."));
        expect(ran(other)).toEqual(['search']);
    });

    test('is left alone when it holds the item or has a slot', async () => {
        const held = filled(pack(crate, { Salmon: 2, Knife: 1 }));
        expect(ran(await play(taking({ obtains: ['Knife'] }), held, searched('Nothing.')))).toEqual(['search']);
        const roomy = pack(crate, { Salmon: 2 });
        expect(ran(await play(taking({ obtains: ['Knife'] }), roomy, searched('Nothing.')))).toEqual(['search']);
    });

    test('a talk too', async () => {
        const def = definePlan({
            name: 'test-plan',
            until: v => v.inv('Knife') > 0,
            phases: [phase(talkTask, { npc: 'Bob' }, { obtains: ['Knife'], onFail: 'fail' })],
        });
        const r = await play(def, filled(pack(start, { Salmon: 2 })));
        expect(ran(r).slice(0, 2)).toEqual([ROOM_PHASE, 'talk']);
    });
});

describe('combat loot the plan is after', () => {
    const PARAMS = { target: 'Goblin', loot: ['Goblin mail'], area: { ...AT, radius: 5 } };
    /** What the fight ran with. */
    const makeRoom = async (params: object, opts: object = {}) => {
        const def = definePlan({
            name: 'test-plan',
            phases: [phase(combatTask, { ...PARAMS, ...params }, { name: 'fight', maxFails: 1, ...opts })],
        });
        const r = await simulatePlan(def, {
            timeline: [start.build()],
            stops: [{ kind: 'ticks', ticks: 3 }] as never,
            react: walking(),
        });
        const began = r.runs[0]!.events.find(e => e.type === 'start') as { params: { lootMakeRoom?: string } };
        return began.params.lootMakeRoom;
    };

    test('is made room for: food eaten, else the run fails pack-full', async () => {
        expect(await makeRoom({ food: ['Salmon'] }, { until: gotMail })).toBe('eat');
        expect(await makeRoom({}, { until: gotMail })).toBe('fail');
        expect(await makeRoom({}, { obtains: ['Goblin mail'] })).toBe('fail');
    });
    test('and other loot is not, nor against what the phase says', async () => {
        expect(await makeRoom({ food: ['Salmon'] })).toBeUndefined();
        expect(await makeRoom({ food: ['Salmon'], lootMakeRoom: 'ignore' }, { until: gotMail })).toBe('ignore');
    });

    test.each([
        ['dragon-slayer', 'Key'],
        ['druidic-ritual', 'Raw beef'],
        ['dusty-key', 'Jail key'],
        ['elemental-workshop', 'Elemental ore'],
        ['goblin-diplomacy', 'Goblin mail'],
        ['hazeel-cult', 'Carnillean armour'],
        ['imp-catcher', 'Red bead'],
        ['lost-city', 'Bronze axe'],
        ['merlins-crystal', 'Bat bones'],
        ['priest-in-peril', 'Golden key'],
        ['recut-dramen', 'Bronze axe'],
        ['scorpion-catcher', 'Jail key'],
    ])('%s eats for the %s it fights for', async (name, item) => {
        const def = (await import(`../../plans/${name}`)).default as PlanDef;
        const v = planView(start.build(), {
            def,
            summaries: new Map(def.phases.map(p => [p.name, { runs: 0 }])),
            last: null,
            bank: null,
            journal: { text: () => undefined, age: () => undefined },
            slayer: null,
        });
        const fights = def.phases.flatMap(p => {
            const params = (typeof p.params === 'function' ? p.params(v) : p.params) as { loot?: string[] };
            return p.task.name === 'combat' && params.loot?.includes(item) ? [lootWanted(def, p, params, v)] : [];
        });
        expect(fights.length).toBeGreaterThan(0);
        for (const params of fights) expect(params).toMatchObject({ lootMakeRoom: 'eat' });
    });
});

describe('a plan with expendable fish gives a slot of a full pack', () => {
    const def = definePlan({
        name: 'test-plan',
        expendable: ['Raw shrimps', 'Raw anchovies'],
        phases: [
            phase(combatTask, { target: 'Cow', food: ['Shrimps', 'Bread'], area: { x: 3027, z: 3307, radius: 22 } }),
        ],
    });
    const eat = [{ text: 'Eat', opIndex: 1 }];
    const tools = ['Coins', 'Small fishing net', 'Bronze axe', 'Bronze pickaxe', 'Tinderbox'];
    const gives = (food: Record<string, number>) => {
        let w = tools.reduce((x, name) => x.inv(name, 1), start);
        for (const [name, n] of Object.entries(food))
            w = w.inv(name, n, { options: name.startsWith('Raw') ? [] : eat });
        const v = planView(w.build(), {
            def,
            summaries: new Map(def.phases.map(p => [p.name, { runs: 0 }])),
            last: null,
            bank: null,
            journal: { text: () => undefined, age: () => undefined },
            slayer: undefined,
        });
        expect(v.full).toBe(true);
        return spareSlot({ def } as PlanRun, v);
    };
    const slots = INVENTORY_SLOTS - tools.length;

    test.each([
        ['cooked shrimps', { Shrimps: slots }, { item: 'Shrimps', how: 'eat' }],
        ['raw shrimps and one bite', { 'Raw shrimps': slots - 1, Shrimps: 1 }, { item: 'Raw shrimps', how: 'drop' }],
        ['raw shrimps and bread', { 'Raw shrimps': slots - 2, Bread: 2 }, { item: 'Bread', how: 'eat' }],
    ])('has a slot to give with %s', (_name, food, spare) => {
        expect(gives(food)).toEqual(spare as { item: string; how: 'eat' | 'drop' });
    });
});

test("a full-pack message of the tick a talk starts on is the run before's, not a refusal of its own", () => {
    const search = taking({}).phases[0]!;
    const said = (tick: number) => {
        const w = filled(start).build();
        const text = 'Your inventory is too full to hold any more logs.';
        const gameMessages = [{ type: 0, text, sender: '', tick, fromSelf: false }];
        const s = { ...w, gameMessages };
        return endedPackFull(search, { status: 'done' } as TaskResult, { full: true, state: s } as PlanView, 10);
    };
    expect([said(10), said(11)]).toEqual([false, true]);
});
