// The cure of a bot that woke in Lumbridge from a player's kill (lib/plan/wake.ts): 1 Hitpoint, three items, no food.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { definePlan, phase } from '../../lib/plan';
import { wokeFromPlayer } from '../../lib/deaths';
import { wakeStep, woken, WAKE_PHASE } from '../../lib/plan/wake';
import { wakeMemory } from '../../lib/plan/wake-memory';
import junglePotion from '../../plans/jungle-potion';
import waitTask from '../../tasks/wait';
import { bankReact, eating, orConsume, walking } from '../react';
import { simulatePlan } from '../simulate';
import { type World, world } from '../world';

const RESPAWN = { x: 3221, z: 3218 };
const EAT = [{ text: 'Eat', opIndex: 1 }];
const EDGEVILLE = { x: 3094, z: 3492 };
const VARROCK_WEST = { x: 3185, z: 3436 };

interface At {
    hp?: number;
    maxHp?: number;
    x?: number;
    z?: number;
    combat?: number;
    pack?: Record<string, number>;
}
const at = ({ hp = 1, maxHp = 99, x = RESPAWN.x, z = RESPAWN.z, combat = 90, pack }: At = {}): World =>
    Object.entries(pack ?? { Knife: 1 }).reduce(
        (w, [name, n]) => w.inv(name, n, name === 'Shark' ? { id: 385, options: EAT } : { id: 2000 + name.length }),
        world().player({ at: { x, z }, hp, maxHp, combatLevel: combat }).quests({}),
    );
const bot = (o?: At) => at(o).build();
const bankOf = (o: Record<string, number>) => new Map(Object.entries(o));

describe('who is taken up', () => {
    test('a bot that woke from a kill, at respawn, at Edgeville, and part way along a walk of the cure', () => {
        for (const o of [{}, EDGEVILLE, { x: 3240, z: 3300 }, { x: 3268, z: 3205 }, { hp: 24 }, { maxHp: 11 }])
            expect(woken(bot(o))).toBe(true);
    });

    test('a restart with four kept kinds and the coins it fetched', () => {
        expect(woken(bot({ pack: { Knife: 1, Logs: 1, Rope: 1, Pot: 1, Coins: 20 } }))).toBe(true);
    });

    test.each([
        ['a new account', { maxHp: 10 }],
        ['a normal death', { hp: 99 }],
        ['half Hitpoints doing a quest near Lumbridge', { hp: 49 }],
        ['a quarter', { hp: 25 }],
        ['at Draynor', { x: 3092, z: 3243 }],
        ['at East Ardougne', { x: 2655, z: 3283 }],
        ['loaded with more than a kill leaves', { pack: { Knife: 1, Logs: 1, Rope: 1, Bucket: 1, Pot: 1 } }],
    ] as [string, At][])('not %s', (_why, o) => {
        expect(woken(bot(o))).toBe(false);
        expect(wakeStep(bot(o), bankOf({ Shark: 40 }), new Map(), wakeMemory())).toBeNull();
    });

    test('not in a fight', () => {
        expect(woken(at().player({ inCombat: true }).npcBeside('Goblin', { attacking: true }).build())).toBe(false);
    });

    test('a kill is told from a normal death by the one Hitpoint', () => {
        expect(wokeFromPlayer(bot())).toBe(true);
        expect(wokeFromPlayer(bot({ hp: 99 }))).toBe(false);
        expect(wokeFromPlayer(bot(EDGEVILLE))).toBe(false);
    });
});

const step = (o: At, bank: Record<string, number> | null, memo = wakeMemory()) =>
    wakeStep(bot(o), bank && bankOf(bank), new Map(), memo);

describe('the next step', () => {
    test('held food first', () => {
        expect(step({ hp: 20, pack: { Shark: 2 } }, null)).toMatchObject({
            key: 'eat Shark',
            params: { food: 'Shark', to: 0.85 },
        });
    });

    test('then the bank read at Varrock West, then its food', () => {
        expect(step({}, null)).toMatchObject({ key: 'read', params: { toRead: true, area: VARROCK_WEST } });
        expect(step({}, { Shark: 40 })).toMatchObject({
            key: 'food',
            params: { withdraw: [{ item: 'Shark', upTo: true }] },
        });
    });

    test('food the plan needs is left', () => {
        const s = wakeStep(bot(), bankOf({ Shark: 3 }), bankOf({ Shark: 2 }), wakeMemory());
        expect(s?.params).toMatchObject({ withdraw: [{ item: 'Shark', count: 1, leave: 2 }] });
    });

    test('without food the coins for kebabs, then the kebabs, then waiting', () => {
        expect(step({}, { Coins: 500 })?.key).toBe('coins');
        expect(step({ pack: { Knife: 1, Coins: 30 } }, {})?.key).toBe('kebabs');
        expect(step({}, {})?.key).toBe('wait');
    });

    test('a step that failed is not taken again: a bank that takes no click ends in waiting', () => {
        const memo = wakeMemory();
        memo.failed.add('read');
        expect(step({}, null, memo)?.key).toBe('wait');
        memo.failed.add('wait');
        expect(step({}, null, memo)).toBeNull();
        // given up: the plan has the bot until it is over the line again
        expect(step({}, null, memo)).toBeNull();
    });

    test('a full pack is emptied but for the coins', () => {
        expect(step({ pack: { Logs: 1 } }, null)?.key).toBe('read');
        const full = Array.from({ length: 28 }, (_, i) => i).reduce(
            (w, i) => w.inv(`Logs ${i % 3}`, 1, { id: 1500 + i }),
            at(),
        );
        const s = full.build();
        const logs = { ...s, inventory: s.inventory.slice(0, 28).map(i => ({ ...i, name: 'Logs' })) };
        while (logs.inventory.length < 28) logs.inventory.push({ ...logs.inventory[0]!, slot: logs.inventory.length });
        expect(wakeStep(logs, null, new Map(), wakeMemory())?.key).toBe('room');
        logs.inventory[0] = { ...logs.inventory[0]!, name: 'Rune axe' };
        const room = wakeStep(logs, null, new Map(), wakeMemory())!.params as { depositAllExcept: string[] };
        expect(room.depositAllExcept).toEqual(['Coins', 'Rune axe']);
    });

    test('a Dark wizard can attack it: no walk but with the toll held, else a teleport or waiting', () => {
        expect(step({ combat: 40 }, { Shark: 40 })?.key).toBe('wait');
        expect(step({ combat: 40, pack: { Coins: 30 } }, {})?.key).toBe('kebabs');
        const runes = at({ combat: 40, pack: { 'Law rune': 1, 'Air rune': 3, 'Fire rune': 1 } }).skill('Magic', 25);
        expect(wakeStep(runes.build(), null, new Map(), wakeMemory())?.key).toBe('teleport');
    });

    test('once begun it goes on over the line, to 85%', () => {
        const memo = wakeMemory();
        expect(step({}, null, memo)?.key).toBe('read');
        expect(step({ hp: 40, x: 3185, z: 3436 }, { Shark: 40 }, memo)?.key).toBe('food');
        expect(step({ hp: 85 }, { Shark: 40 }, memo)).toBeNull();
        expect(memo.curing).toBe(false);
    });

    test('with nothing left it is let go at half Hitpoints', () => {
        const memo = wakeMemory();
        step({}, {}, memo);
        expect(step({ hp: 49 }, {}, memo)?.key).toBe('wait');
        expect(step({ hp: 50 }, {}, memo)).toBeNull();
    });
});

/** A bank at `stand` that opens on its booth, and food that heals. */
const played = async (start: At, contents: Record<string, number>, stand: { x: number; z: number }) => {
    const w = at(start).loc('Bank booth', stand.x + 1, stand.z, { options: ['Use', 'Use-quickly'] });
    const bank = bankReact(Object.entries(contents).map(([name, count], i) => ({ name, count, id: 385 + i }))) as (
        a: BotAction,
        s: BotWorldState,
    ) => ReturnType<ReturnType<typeof eating>>;
    const heals = eating(20);
    /** The bank gives food that has its Eat option. */
    const edible = (a: BotAction, s: BotWorldState) => {
        const moved = bank(a, s);
        return (
            moved &&
            ((now: BotWorldState) => {
                const next = moved(now);
                const inventory = next.inventory.map(i => (i.name === 'Shark' ? { ...i, optionsWithIndex: EAT } : i));
                return { ...next, inventory };
            })
        );
    };
    const sim = await simulatePlan(junglePotion, {
        timeline: [w.build()],
        react: walking(orConsume((a, s) => (a.type === 'useInventoryItem' ? heals(a, s) : edible(a, s)))),
        stops: [{ kind: 'ticks', ticks: 700 }],
    });
    const starts = sim.events.filter(e => e.type === 'phase-start') as { phase: string; pos: { x: number } }[];
    return { sim, starts, first: starts.findIndex(e => e.phase !== WAKE_PHASE) };
};

/** Hitpoints come back one each `every` ticks. */
const resting = (ticks: number, every: number) =>
    Array.from({ length: ticks }, (_, i) =>
        at({ hp: Math.min(99, 1 + Math.floor(i / every)), x: 3300, z: 3300, combat: 30 }).build(),
    );

describe('in a plan', () => {
    test.each([
        ['Lumbridge', {}, VARROCK_WEST],
        ['Edgeville', EDGEVILLE, EDGEVILLE],
    ] as const)('jungle-potion from %s: fed before it sets off past the jail guard', async (_from, from, stand) => {
        const { sim, starts, first } = await played(from, { Shark: 40, Coins: 500 }, stand);
        expect(starts.slice(0, 2).map(e => e.phase)).toEqual([WAKE_PHASE, WAKE_PHASE]);
        expect(first).toBeGreaterThan(0);
        // the first phase of the plan's own starts at the bank, after the last bite
        expect(Math.abs(starts[first]!.pos.x - stand.x)).toBeLessThanOrEqual(3);
        const hp = sim.driver.state().player!.hp;
        expect(hp).toBeGreaterThanOrEqual(85);
    });

    const after = phase(waitTask, { ticks: 1 }, { name: 'after' });
    const plan = definePlan({ name: 'test-plan', until: v => v.runs('after') > 0, phases: [after] });

    test('with no food and no coins it waits, past the no-gain time, and then plays', async () => {
        const states = resting(3700, 70);
        states[0] = at({ combat: 30 }).build();
        const sim = await simulatePlan(plan, { timeline: states, stops: [{ kind: 'ticks', ticks: 3600 }] });
        expect(sim.result).toMatchObject({ status: 'done', reason: 'plan until met' });
        expect(sim.runs.map(r => r.phase)).toEqual([WAKE_PHASE, 'after']);
        expect(sim.driver.state().player!.hp).toBeGreaterThanOrEqual(49);
    });

    test('a second death on the way ends the plan as a death', async () => {
        const start = at().build();
        const died = at({ hp: 1 }).build();
        const states = [start, start, start, { ...died, player: { ...died.player!, respawnCount: 1 } }];
        const sim = await simulatePlan(plan, { timeline: states, stops: [{ kind: 'ticks', ticks: 300 }] });
        expect(sim.result).toMatchObject({ status: 'failed', code: 'died' });
    });
});
