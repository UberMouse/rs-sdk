import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import {
    HELD_BUDGET_RESERVE_TICKS,
    HELD_MISS_LIMIT,
    HELD_PER_ROUND,
    HELD_STALL_TICKS,
    HeldQueue,
    type HeldRecipe,
    nextUses,
    workQueue,
} from '../../actions/held-queue';
import { clearLockedDoors, walkTo } from '../../actions/walk';
import { type Effect, TimelineDriver } from '../../core/drivers/timeline';
import { type Guard, interpret } from '../../core/interpret';
import { door, fakePaths, straightPaths } from '../paths';
import { walking } from '../react';
import { world } from '../world';

const HERB = 1;
const WATER = 2;
const UNF = 3;
const GRASS = 4;
const POTION = 5;
const GRIMY = 6;
const FEATHER = 7;
const SHAFT = 8;
const JUNK = 10;
const skill = 'Herblore';
const MIX: HeldRecipe = { label: 'mix', use: HERB, on: WATER, skill, level: 5 };
const FINISH: HeldRecipe = { label: 'finish', use: GRASS, on: UNF, skill, level: 10 };
const CLEAN: HeldRecipe = { label: 'clean', use: GRIMY, skill, level: 1 };
const FEATHERS: HeldRecipe = { label: 'headless', use: FEATHER, on: SHAFT, skill, level: 1, per: 15 };
/** What each pair makes, as the scripts do it. */
const MAKES: Record<string, number> = { [`${HERB},${WATER}`]: UNF, [`${GRASS},${UNF}`]: POTION };

type Item = BotWorldState['inventory'][number];
const item = (id: number, slot: number, count = 1): Item => ({
    slot,
    id,
    name: `item ${id}`,
    count,
    optionsWithIndex: id === GRIMY ? [{ text: 'Identify', opIndex: 1 }] : [],
});
/** A pack in slot order; a stack is `[id, count]`. */
const pack = (ids: (number | [number, number])[], level = 50, w = world()): BotWorldState => ({
    ...w.skill(skill, level, 0).build(),
    inventory: ids.map((i, slot) => (Array.isArray(i) ? item(i[0], slot, i[1]) : item(i, slot))),
});

/** The server on a use: both slots must still hold what was clicked, then the first item of each kind goes and the product takes the first free slot. */
function brew(action: BotAction, state: BotWorldState): Effect | undefined {
    if (action.type !== 'useItemOnItem') return undefined;
    const a = state.inventory.find(i => i.slot === action.sourceSlot)!;
    const b = state.inventory.find(i => i.slot === action.targetSlot)!;
    let done = false;
    let last: Item[] | null = null;
    return s => {
        const at = (slot: number) => s.inventory.find(i => i.slot === slot)?.id;
        if (!done && (at(a.slot) !== a.id || at(b.slot) !== b.id)) return s;
        done = true;
        last = s.inventory;
        const gone = [a.id, b.id].map(id => last!.find(i => i.id === id)!);
        const left = last.filter(i => !gone.includes(i));
        const slot = Array.from({ length: 28 }, (_, n) => n).find(n => !left.some(i => i.slot === n))!;
        return { ...s, inventory: [...left, item(MAKES[`${a.id},${b.id}`]!, slot)].sort((x, y) => x.slot - y.slot) };
    };
}
const ids = (s: BotWorldState) => s.inventory.map(i => i.id).sort((a, b) => a - b);

describe('nextUses', () => {
    test('pairs the lowest slots first, since the scripts delete the first item of the kind', () => {
        const s = pack([WATER, HERB, WATER, HERB, HERB]);
        expect(nextUses(s, [MIX], 2)).toMatchObject([
            { sourceSlot: 1, targetSlot: 0 },
            { sourceSlot: 3, targetSlot: 2 },
        ]);
        expect(nextUses(s, [MIX], 5)).toHaveLength(2);
    });

    test('stops at max across recipes, in recipe order', () => {
        const s = pack([HERB, WATER, GRASS, UNF, GRIMY]);
        expect(nextUses(s, [FINISH, MIX, CLEAN], 2)).toMatchObject([{ sourceSlot: 2 }, { sourceSlot: 0 }]);
        expect(nextUses(s, [FINISH, MIX, CLEAN], 5).at(-1)).toMatchObject({ type: 'useInventoryItem', slot: 4 });
    });

    test('a recipe above the level now is left', () => {
        expect(nextUses(pack([HERB, WATER], 4), [MIX], 2)).toEqual([]);
        expect(nextUses(pack([HERB, WATER], 5), [MIX], 2)).toHaveLength(1);
    });

    test('a stack takes `per` off each time and its last few still make one use', () => {
        const s = pack([
            [FEATHER, 40],
            [SHAFT, 31],
        ]);
        expect(nextUses(s, [FEATHERS], 5)).toHaveLength(3);
    });

    test('a tool is not used up: one pestle serves every use of a round', () => {
        const PESTLE: HeldRecipe = { label: 'grind', use: FEATHER, on: SHAFT, skill, level: 1, tool: true };
        expect(nextUses(pack([FEATHER, SHAFT, SHAFT, SHAFT]), [PESTLE], 3)).toMatchObject([
            { sourceSlot: 0, targetSlot: 1 },
            { sourceSlot: 0, targetSlot: 2 },
            { sourceSlot: 0, targetSlot: 3 },
        ]);
    });

    test('a herb with no Identify option is left', () => {
        const s = pack([GRIMY]);
        expect(nextUses({ ...s, inventory: [{ ...s.inventory[0]!, optionsWithIndex: [] }] }, [CLEAN], 1)).toEqual([]);
    });
});

/** Runs a queue standing. */
async function standing(states: BotWorldState[], recipes: HeldRecipe[], react = brew, guards: Guard[] = []) {
    const queue = new HeldQueue(recipes);
    const sentAt: number[] = [];
    const driver: TimelineDriver = new TimelineDriver(states, {
        react,
        respond: () => {
            sentAt.push(driver.state().tick);
            return undefined;
        },
    });
    const r = await interpret(workQueue(driver, queue), { driver, guards });
    if (r.kind !== 'returned') throw new Error(JSON.stringify(r));
    const logs = driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []));
    return { queue, driver, sentAt, logs };
}

/** 15 of each stack a use, the product's stack growing: arrow parts. */
const assemble = (action: BotAction): Effect | undefined => {
    if (action.type !== 'useItemOnItem') return undefined;
    return s => {
        const [a, b] = [action.sourceSlot, action.targetSlot].map(slot => s.inventory.find(i => i.slot === slot));
        if (!a || !b) return s;
        const made = Math.min(15, a.count, b.count);
        const had = s.inventory.find(i => i.id === POTION)?.count ?? 0;
        const inventory = [
            ...s.inventory
                .filter(i => i.id !== POTION)
                .map(i => (i === a || i === b ? { ...i, count: i.count - made } : i)),
            item(POTION, 27, had + made),
        ].filter(i => i.count > 0);
        return { ...s, inventory };
    };
};
const stacks = () =>
    pack([
        [FEATHER, 6000],
        [SHAFT, 6000],
    ]);

describe('workQueue', () => {
    test('makes everything two a round, both stages, losing nothing', async () => {
        const s = pack([HERB, HERB, HERB, HERB, WATER, WATER, WATER, WATER, GRASS, GRASS, GRASS, GRASS, JUNK]);
        const r = await standing([s], [FINISH, MIX]);
        expect(ids(r.driver.state())).toEqual([POTION, POTION, POTION, POTION, JUNK]);
        expect(r.sentAt).toHaveLength(8);
        // Two uses in each of four rounds, a tick apart here: this scripted world shows a use the next tick.
        expect(new Set(r.sentAt).size).toBe(4);
        expect(r.logs).toEqual([]);
    });

    test('stops with a log when the game takes nothing, the items still held', async () => {
        const s = pack([HERB, HERB, WATER, WATER]);
        const r = await standing([s], [MIX], () => undefined);
        expect(r.sentAt).toHaveLength(HELD_MISS_LIMIT * HELD_PER_ROUND);
        expect(r.logs).toEqual(['held items: stopped (the game took none of the last uses); last game message: none']);
        expect(r.queue.hasWork(r.driver.state())).toBe(false);
        expect(ids(r.driver.state())).toEqual([HERB, HERB, WATER, WATER]);
    });

    test('a send that did nothing is made up on a later round', async () => {
        let n = 0;
        const s = pack([HERB, HERB, WATER, WATER]);
        const r = await standing([s], [MIX], (a, st) => (++n === 1 || n === 2 ? undefined : brew(a, st)));
        expect(ids(r.driver.state())).toEqual([UNF, UNF]);
        expect(r.logs).toEqual([]);
    });

    test('works stacks that need hundreds of uses to the end, past the stall bound', async () => {
        const r = await standing([stacks()], [FEATHERS], assemble);
        expect(r.sentAt).toHaveLength(400);
        expect(r.sentAt.at(-1)! - r.sentAt[0]!).toBeGreaterThan(HELD_STALL_TICKS);
        expect(ids(r.driver.state())).toEqual([POTION]);
        expect(r.logs).toEqual([]);
    });

    test('returns with the queue still going when the step budget runs low, and the next call finishes', async () => {
        const queue = new HeldQueue([FEATHERS]);
        const driver: TimelineDriver = new TimelineDriver([stacks()], { react: assemble });
        const budget = 50;
        const ctx = { state: () => driver.state(), stepTicksLeft: () => budget - driver.state().tick };
        await interpret(workQueue(ctx, queue), { driver });
        expect(budget - driver.state().tick).toBe(HELD_BUDGET_RESERVE_TICKS);
        expect(queue.hasWork(driver.state())).toBe(true);
        await interpret(workQueue(driver, queue), { driver });
        expect(ids(driver.state())).toEqual([POTION]);
    });

    test('the stop log gives the last send the client refused', async () => {
        const s = pack([HERB, WATER]);
        const driver: TimelineDriver = new TimelineDriver([s], {
            react: () => undefined,
            respond: () => ({ success: false, message: 'slot is empty' }),
        });
        await interpret(workQueue(driver, new HeldQueue([MIX])), { driver });
        expect(driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []))).toEqual([
            'held items: stopped (the game took none of the last uses); last send refused: slot is empty; last game message: none',
        ]);
    });

    test('sends nothing under a dialog, and stops once nothing has changed for HELD_STALL_TICKS', async () => {
        const s = pack([HERB, WATER], 50, world().dialog({ text: 'Congratulations' }));
        const r = await standing([s], [MIX]);
        expect(r.sentAt).toEqual([]);
        expect(r.logs[0]).toStartWith(
            `held items: stopped (the inventory did not change in ${HELD_STALL_TICKS} ticks)`,
        );
    });
});

/** Walks to (x, z) carrying `recipes`. */
async function walkCarrying(s: BotWorldState, recipes: HeldRecipe[], opts: Parameters<typeof straightPaths> = []) {
    const at: { tick: number; action: BotAction }[] = [];
    const driver: TimelineDriver = new TimelineDriver([s], {
        react: walking(brew),
        respond: action => {
            at.push({ tick: driver.state().tick, action });
            return undefined;
        },
    });
    const queue = new HeldQueue(recipes);
    const ctx = {
        state: () => driver.state(),
        pathfinder: straightPaths(...opts),
        carry: queue,
        stepTicksLeft: () => undefined,
    };
    const p = s.player!;
    const r = await interpret(walkTo(ctx, p.worldX, p.worldZ + 40, 0), { driver });
    if (r.kind !== 'returned') throw new Error(JSON.stringify(r));
    return { result: r.value, driver, uses: at.filter(a => a.action.type === 'useItemOnItem'), queue };
}

describe('a walk carrying a queue', () => {
    const brews = pack([HERB, HERB, HERB, WATER, WATER, WATER, GRASS, GRASS, GRASS]);

    test('makes the potions on the way and arrives on the same tick as without them', async () => {
        const plain = await walkCarrying(brews, []);
        const r = await walkCarrying(brews, [FINISH, MIX]);
        expect(r.result.ok).toBe(true);
        expect(ids(r.driver.state())).toEqual([POTION, POTION, POTION]);
        expect(r.driver.state().tick).toBe(plain.driver.state().tick);
    });

    test('sends no use while a door is being opened: the use would cancel the open', async () => {
        clearLockedDoors();
        const at = { x: 3200, z: 3205 };
        const s = {
            ...brews,
            ...pack(
                [...Array(14).fill(HERB), ...Array(14).fill(WATER)],
                50,
                world()
                    .player({ at: { x: 3200, z: 3200 } })
                    .loc('Door', at.x, at.z, { id: 1530, options: ['Open'] }),
            ),
        };
        let opens = 0;
        // Shut until the second Open: the first is ignored and waited out.
        const react = (a: BotAction, st: BotWorldState): Effect | undefined => {
            if (a.type !== 'interactLoc') return brew(a, st);
            return ++opens < 2 ? undefined : later => ({ ...later, nearbyLocs: [] });
        };
        const sent: { tick: number; type: string }[] = [];
        const driver: TimelineDriver = new TimelineDriver([s], {
            react: walking(react, (from, to, st) => from.z < at.z && to.z >= at.z && st.nearbyLocs.length > 0),
            respond: a => {
                sent.push({ tick: driver.state().tick, type: a.type });
                return undefined;
            },
        });
        const ctx = {
            state: () => driver.state(),
            pathfinder: fakePaths(
                () => ({
                    success: true,
                    reachedDestination: true,
                    waypoints: [
                        { ...at, level: 0 },
                        { x: 3200, z: 3215, level: 0 },
                    ],
                }),
                [door(at.x, at.z)],
            ),
            carry: new HeldQueue([MIX]),
            stepTicksLeft: () => undefined,
        };
        const r = await interpret(walkTo(ctx, 3200, 3215, 0), { driver });
        expect(r).toMatchObject({ kind: 'returned', value: { ok: true } });
        const openAt = sent.flatMap((a, i) => (a.type === 'interactLoc' ? [i] : []));
        expect(openAt).toHaveLength(2);
        // After each Open the next thing sent is a walk or the next Open, never a use.
        for (const i of openAt) expect(sent[i + 1]?.type).not.toBe('useItemOnItem');
        expect(sent.some(a => a.type === 'useItemOnItem')).toBe(true);
    });

    test('arrives with the items still held when the game takes none', async () => {
        const low = pack([HERB, WATER], 1);
        const r = await walkCarrying(low, [MIX]);
        expect(r.result.ok).toBe(true);
        expect(r.uses).toEqual([]);
        expect(ids(r.driver.state())).toEqual([HERB, WATER]);
    });
});
