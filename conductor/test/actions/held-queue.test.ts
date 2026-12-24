import { describe, expect, test } from 'bun:test';
import { OP_ALONE } from '../../actions/context';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import {
    HELD_BUDGET_RESERVE_TICKS,
    CAST_AFTER_CLICK_TICKS,
    castMeetsEdge,
    HELD_MISS_LIMIT,
    HELD_PER_ROUND,
    HELD_STALL_TICKS,
    HeldQueue,
    type HeldRecipe,
    MAKE_MENU_TICKS,
    MAKE_STALL_TICKS,
    nextUses,
    workQueue,
} from '../../actions/held-queue';
import { clearLockedDoors, walkTo } from '../../actions/walk';
import { seenOpen } from '../../actions/walk/doors';
import { type Effect, TimelineDriver } from '../../core/drivers/timeline';
import { type Guard, interpret } from '../../core/interpret';
import { PACKETS_A_TICK, wait } from '../../core/op';
import { door, fakePaths, straightPaths } from '../paths';
import { consume, walking } from '../react';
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
const stacks = (n = 6000) =>
    pack([
        [FEATHER, n],
        [SHAFT, n],
    ]);

const held = (...inventory: Item[]) => ({ ...pack([]), inventory });

describe('emptying', () => {
    const POUR: HeldRecipe = { label: 'empty', use: POTION, skill, level: 1, empty: true };
    const potion = (slot: number, options: string[]): Item => ({
        ...item(POTION, slot),
        optionsWithIndex: options.map((text, i) => ({ text, opIndex: i + 1 })),
    });

    test('sends the Empty option of each potion, never Drink, and nothing for what has none', () => {
        const s = held(potion(0, ['Drink', 'Empty', 'Drop']), item(JUNK, 1), potion(2, ['Drink', 'Empty', 'Drop']));
        expect(nextUses(s, [POUR], 28)).toMatchObject([
            { type: 'useInventoryItem', slot: 0, optionIndex: 2 },
            { type: 'useInventoryItem', slot: 2, optionIndex: 2 },
        ]);
        expect(nextUses(held(potion(0, ['Drink', 'Drop'])), [POUR], 28)).toEqual([]);
        // a Vial of water has the option too, and is not asked for
        expect(nextUses(held({ ...potion(0, ['Empty']), id: WATER }), [POUR], 28)).toEqual([]);
    });
});

describe('workQueue', () => {
    test('sends every use the pack allows at once, both stages, losing nothing', async () => {
        const s = pack([HERB, HERB, HERB, HERB, WATER, WATER, WATER, WATER, GRASS, GRASS, GRASS, GRASS, JUNK]);
        const r = await standing([s], [FINISH, MIX]);
        expect(ids(r.driver.state())).toEqual([POTION, POTION, POTION, POTION, JUNK]);
        expect(r.sentAt).toHaveLength(8);
        // One round a stage: the herbs into water, then the grass into what that made.
        expect(new Set(r.sentAt).size).toBe(2);
        expect(r.logs).toEqual([]);
    });

    test('in combat a round is one tick of the server reading, so a guard waits at most a tick behind it', async () => {
        const ids6 = [...Array<number>(6).fill(HERB), ...Array<number>(6).fill(WATER)];
        const perTick = async (inCombat: boolean) => {
            const r = await standing([pack(ids6, 50, world().player({ inCombat }))], [MIX]);
            expect(ids(r.driver.state())).toEqual(Array(6).fill(UNF));
            return [...new Set(r.sentAt)].map(t => r.sentAt.filter(x => x === t).length);
        };
        expect(await perTick(false)).toEqual([6]);
        expect(await perTick(true)).toEqual([PACKETS_A_TICK, 1]);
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
        const r = await standing([stacks(90_000)], [FEATHERS], assemble);
        expect(r.sentAt).toHaveLength(6000);
        expect(r.sentAt.at(-1)! - r.sentAt[0]!).toBeGreaterThan(HELD_STALL_TICKS);
        expect(ids(r.driver.state())).toEqual([POTION]);
        expect(r.logs).toEqual([]);
    });

    test('returns with the queue still going when the step budget runs low, and the next call finishes', async () => {
        const queue = new HeldQueue([FEATHERS]);
        const driver: TimelineDriver = new TimelineDriver([stacks(60_000)], { react: assemble });
        const budget = 50;
        const ctx = { ...OP_ALONE, state: () => driver.state(), stepTicksLeft: () => budget - driver.state().tick };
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
        ...OP_ALONE,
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

const BOW = 20;
const RUNE = 21;
const PIPE = 22;
const GLASS = 23;
const ORB = 24;
const ALCH: HeldRecipe = { label: 'alch', use: BOW, skill, level: 1, cast: { spell: 1178, hold: 5, needs: [RUNE] } };
const BLOW: HeldRecipe = { label: 'blow', use: PIPE, on: GLASS, skill, level: 1, make: { option: 'orb' } };
const DROP: HeldRecipe = { label: 'drop', use: ORB, skill, level: 1, drop: true };
const MENU = ['Vial', 'Orb'].flatMap(p => ['Make X', 'Make 10', 'Make 5', `\\n\\n\\n\\n${p}`]);

/** Steps a queue once a tick on a leg north with `tiles` to go, clear of any map square's edge, answering its sends with `react`. */
async function stepping(
    s: BotWorldState,
    recipes: HeldRecipe[],
    ticks: number,
    tiles: number | undefined,
    react: (a: BotAction, st: BotWorldState) => Effect | undefined = () => undefined,
    queue = new HeldQueue(recipes),
    moving = true,
    since = CAST_AFTER_CLICK_TICKS,
) {
    const sent: { tick: number; action: BotAction }[] = [];
    const driver: TimelineDriver = new TimelineDriver([s], {
        react,
        respond: action => {
            sent.push({ tick: driver.state().tick, action });
            return undefined;
        },
    });
    const ctx = { ...OP_ALONE, state: () => driver.state(), stepTicksLeft: () => undefined };
    const r = await interpret(
        (function* () {
            for (let i = 0; i < ticks; i++) {
                yield* queue.step(ctx, tiles === undefined ? undefined : leg(tiles, moving, since));
                yield* wait('tick', () => false, 1);
            }
        })(),
        { driver },
    );
    if (r.kind !== 'returned') throw new Error(JSON.stringify(r));
    return { sent, driver, queue };
}
const leg = (tiles: number, moving: boolean, since: number) => {
    const at = { x: 3210, z: 3210 };
    return { to: { x: at.x, z: at.z + tiles }, at, from: moving ? { x: at.x, z: at.z - 2 } : at, tiles, since };
};
const types = (r: { sent: { action: BotAction }[] }) => r.sent.map(x => x.action.type);
/** The alchemy as the server does it, a tick later. */
const alched = (a: BotAction, st: BotWorldState): Effect | undefined => {
    if (a.type !== 'spellOnItem') return undefined;
    const id = st.inventory.find(i => i.slot === a.slot)!.id;
    return s => {
        if (!s.inventory.some(i => i.slot === a.slot && i.id === id)) return s;
        return { ...s, inventory: s.inventory.filter(i => i.slot !== a.slot) };
    };
};

describe('a queued cast', () => {
    const bows = pack([BOW, BOW, BOW, RUNE]);

    test('is sent only on a leg long enough to outlast its hold, one a hold', async () => {
        const r = await stepping(bows, [ALCH], 12, 20, alched);
        expect(types(r)).toEqual(['spellOnItem', 'spellOnItem', 'spellOnItem']);
        expect(r.sent.map(x => x.tick - r.sent[0]!.tick)).toEqual([0, 5, 10]);
        // The next click must come after the hold: 5 ticks of running, 10 tiles.
        expect((await stepping(bows, [ALCH], 1, 10)).sent).toHaveLength(1);
        expect((await stepping(bows, [ALCH], 6, 9)).sent).toEqual([]);
    });

    test('is not sent the tick after the click, which the server may read with it', async () => {
        const early = CAST_AFTER_CLICK_TICKS - 1;
        expect((await stepping(bows, [ALCH], 1, 20, alched, new HeldQueue([ALCH]), true, early)).sent).toEqual([]);
    });

    test('is not sent until the bot moves: in the tick of the walk click it would hold the bot where it stands', async () => {
        expect((await stepping(bows, [ALCH], 6, 20, alched, new HeldQueue([ALCH]), false)).sent).toEqual([]);
    });

    test('is never sent standing and is not standing work', async () => {
        const queue = new HeldQueue([ALCH]);
        expect((await stepping(bows, [ALCH], 6, undefined)).sent).toEqual([]);
        expect(queue.hasWork(bows)).toBe(false);
    });

    test('needs its runes: without them nothing is sent', async () => {
        const r = await stepping(pack([BOW]), [ALCH], 6, 20);
        expect(r.sent).toEqual([]);
    });
});

/** Casts with `castNow` every `every` ticks, `times` times, and returns what each gave. */
async function castingNow(s: BotWorldState, maxHold: number, times: number, every: number, react = alched) {
    const queue = new HeldQueue([ALCH]);
    const driver: TimelineDriver = new TimelineDriver([s], { react });
    const ctx = { ...OP_ALONE, state: () => driver.state(), stepTicksLeft: () => undefined };
    const r = await interpret(
        (function* () {
            const got: ({ hold: number } | null)[] = [];
            for (let i = 0; i < times; i++) {
                got.push(yield* queue.castNow(ctx, maxHold));
                yield* wait('tick', () => false, every);
            }
            return got;
        })(),
        { driver },
    );
    if (r.kind !== 'returned') throw new Error(JSON.stringify(r));
    const logs = driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []));
    return { got: r.value, logs, queue, driver };
}
/** The alchemy with its rune spent. */
const alchedForARune = (a: BotAction, st: BotWorldState): Effect | undefined => {
    const effect = alched(a, st);
    return (
        effect &&
        (s => {
            const now = effect(s);
            if (now === s) return s;
            return {
                ...now,
                inventory: now.inventory.map(i => (i.id === RUNE ? { ...i, count: i.count - 1 } : i)),
            };
        })
    );
};

describe('castNow, for a task between its own clicks', () => {
    const bows = pack([...Array<number>(6).fill(BOW), [RUNE, 50]]);

    test('casts and returns the hold, and nothing in the hold', async () => {
        const r = await castingNow(bows, Infinity, 3, 1, alchedForARune);
        expect(r.got).toEqual([{ hold: 5 }, null, null]);
    });
    test('a hold longer than the caller has time for is not cast', async () => {
        expect((await castingNow(bows, 4, 2, 5)).got).toEqual([null, null]);
        expect((await castingNow(bows, 5, 1, 5)).got).toEqual([{ hold: 5 }]);
    });
    test('casts that spend no rune stop the queue; ones that do never', async () => {
        const deafened = await castingNow(bows, Infinity, HELD_MISS_LIMIT + 2, 5, () => undefined);
        expect(deafened.got.filter(g => g !== null)).toHaveLength(HELD_MISS_LIMIT);
        expect(deafened.logs[0]).toStartWith('held items: stopped (the last casts spent no rune)');
        const heard = await castingNow(bows, Infinity, 6, 5, alchedForARune);
        expect(heard.got.every(g => g !== null)).toBe(true);
        expect(heard.logs).toEqual([]);
    });
});

const onRow = (x: number) => ({ x, z: 3436 });
describe('castMeetsEdge', () => {
    // Squares meet between x 3007 and 3008.
    test('is true while the hold covers the entry, and until its script has run', () => {
        expect(castMeetsEdge(onRow(3019), onRow(3017), onRow(2996), 5)).toBe(false);
        expect(castMeetsEdge(onRow(3017), onRow(3015), onRow(2996), 5)).toBe(true);
        expect(castMeetsEdge(onRow(3009), onRow(3007), onRow(2996), 5)).toBe(true);
        expect(castMeetsEdge(onRow(3007), onRow(3005), onRow(2996), 5)).toBe(false);
    });
    test('a shorter hold covers fewer tiles, and an edge past the leg does not count', () => {
        expect(castMeetsEdge(onRow(3015), onRow(3013), onRow(2996), 3)).toBe(false);
        expect(castMeetsEdge(onRow(3013), onRow(3011), onRow(3009), 5)).toBe(false);
        expect(castMeetsEdge(onRow(3003), onRow(3005), onRow(3030), 5)).toBe(true);
    });
});

type XZ = { x: number; z: number };
/**
 * The server's holds: a cast delays the player for its hold; a walk click in it is refused and `freezes` stands him
 * till its end, his path kept.
 */
async function walkCasting(
    s: BotWorldState,
    recipes: HeldRecipe[],
    freezes: (from: XZ, to: XZ) => boolean,
    tiles = 60,
    tolerance = 0,
) {
    const clicks: number[] = [];
    let casts = 0;
    let refused = 0;
    let heldUntil = 0;
    let frozen = false;
    let { worldX: x, worldZ: z } = s.player!;
    let latest = 0;
    const driver: TimelineDriver = new TimelineDriver([s], {
        react: (a, st) => {
            if (a.type === 'spellOnItem') {
                casts++;
                heldUntil = st.tick + (recipes[0]?.cast?.hold ?? 0);
                return alched(a, st);
            }
            if (a.type !== 'walkTo') return undefined;
            clicks.push(st.tick);
            if (st.tick < heldUntil) refused++;
            if (st.tick + 1 <= heldUntil) return undefined;
            const walk = ++latest;
            return now => {
                if (walk !== latest) return now;
                if (now.tick >= heldUntil) frozen = false;
                const was = { x, z };
                for (let i = 0; i < 2 && !frozen; i++) {
                    const to = { x: x + Math.sign(a.x - x), z: z + Math.sign(a.z - z) };
                    if (i === 1) frozen = now.tick < heldUntil && freezes(was, to);
                    ({ x, z } = to);
                }
                return world(now).player({ at: { x, z } }).build();
            };
        },
    });
    const ctx = {
        ...OP_ALONE,
        state: () => driver.state(),
        pathfinder: straightPaths(),
        carry: new HeldQueue(recipes),
        stepTicksLeft: () => undefined,
    };
    const r = await interpret(walkTo(ctx, x, z + tiles, tolerance), { driver });
    expect(r).toMatchObject({ kind: 'returned', value: { ok: true } });
    return { ticks: driver.state().tick - s.tick, casts, clicks: clicks.length, refused };
}

const enters = (a: XZ, b: XZ) => a.x >> 6 !== b.x >> 6 || a.z >> 6 !== b.z >> 6;
describe('casts on a walk', () => {
    const bows = Array.from({ length: 12 }, () => BOW);
    const from = (z: number) => pack([...bows, RUNE], 50, world().player({ at: { x: 3210, z } }));
    const start = from(3230);

    // Five starts, so the edge (z 3264) comes at every point of a hold.
    test.each([3226, 3228, 3230, 3232, 3234])("cost no ticks from z %i, a map square's edge on the way", async z => {
        const plain = await walkCasting(from(z), [], enters);
        const alch = await walkCasting(from(z), [ALCH], enters);
        expect(alch.casts).toBeGreaterThanOrEqual(2);
        expect(alch).toMatchObject({ ticks: plain.ticks, clicks: plain.clicks });
    });

    // Holds of each length, so that one ends short of, at and past the tile a leg's next click goes out on.
    test.each([3, 4, 5, 6, 7])(
        'of a %i-tick hold: no click goes out in it, and it costs at most a tick',
        async hold => {
            const spell: HeldRecipe = { ...ALCH, cast: { ...ALCH.cast!, hold } };
            for (const tiles of [44, 47, 50, 53, 56]) {
                const plain = await walkCasting(from(3203), [], () => false, tiles, 2);
                const cast = await walkCasting(from(3203), [spell], () => false, tiles, 2);
                expect(cast.casts).toBeGreaterThanOrEqual(2);
                expect(cast.refused).toBe(0);
                expect(cast.ticks - plain.ticks).toBeLessThanOrEqual(1);
            }
        },
    );

    test('a standstill in a hold is waited out, not clicked again', async () => {
        let once = true;
        const stand = () => once && !(once = false);
        const plain = await walkCasting(start, [], () => false);
        const alch = await walkCasting(start, [ALCH], stand);
        expect(alch.clicks).toBe(plain.clicks);
        expect(alch.ticks - plain.ticks).toBeLessThanOrEqual(4);
        expect(alch.ticks).toBeGreaterThan(plain.ticks);
    });
});

/** The menu opens, and no click on it does anything. */
const deaf = (a: BotAction): Effect | undefined =>
    a.type === 'useItemOnItem'
        ? s => world(s).dialog({ options: MENU }).build()
        : a.type === 'closeModal'
          ? s => world(s).dialog(false).build()
          : undefined;

describe('a queued make', () => {
    const glass = pack([PIPE, GLASS, GLASS, ORB]);
    /** The menu on the use, gone on the click; one glass an orb every 3 ticks after it. */
    const blown = (a: BotAction, st: BotWorldState): Effect | undefined => {
        if (a.type === 'useItemOnItem') return s => world(s).dialog({ options: MENU }).build();
        if (a.type !== 'clickDialogOption') return undefined;
        const at = st.tick;
        return s => {
            const made = Math.min(2, Math.floor((s.tick - at) / 3));
            let left = made;
            return {
                ...world(s).dialog(false).build(),
                inventory: s.inventory.map(i => (i.id === GLASS && left-- > 0 ? item(ORB, i.slot) : i)),
            };
        };
    };

    test('opens the menu, clicks Make 10, sends nothing while it runs, then drops', async () => {
        const r = await stepping(glass, [BLOW, DROP], 14, 20, (a, st) => blown(a, st) ?? consume(a, st));
        expect(types(r)).toEqual(['useItemOnItem', 'clickDialogOption', 'dropItem', 'dropItem', 'dropItem']);
        const click = r.sent[1]!.action;
        expect(click.type === 'clickDialogOption' && click.optionIndex).toBe(MENU.indexOf('Make 10', 4));
    });

    test('a walk click starts it over', async () => {
        const queue = new HeldQueue([BLOW]);
        const first = await stepping(glass, [BLOW], 3, 20, blown, queue);
        queue.walked();
        const again = await stepping(first.driver.state(), [BLOW], 1, 20, blown, queue);
        expect(types(again)).toEqual(['useItemOnItem']);
    });

    test('a make that stalls is opened again, and one whose menu never opens is given up', async () => {
        const stalls = await stepping(glass, [BLOW], 3 + MAKE_STALL_TICKS + 2, 20, (a, st) =>
            a.type === 'useItemOnItem'
                ? blown(a, st)
                : a.type === 'clickDialogOption'
                  ? s => world(s).dialog(false).build()
                  : undefined,
        );
        expect(types(stalls).filter(t => t === 'useItemOnItem')).toHaveLength(2);
        const none = await stepping(glass, [BLOW], 40, 20);
        expect(types(none)).toHaveLength(HELD_MISS_LIMIT);
        expect(none.queue.hasWork(glass)).toBe(false);
        expect(none.driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []))).toEqual([
            `held items: gave up on "blow" after ${HELD_MISS_LIMIT} tries came to nothing; last game message: none`,
        ]);
    });

    test('a menu still up after its click was dropped by the server: it is closed and the make opened again', async () => {
        const r = await stepping(glass, [BLOW], MAKE_MENU_TICKS + 4, 20, deaf);
        expect(types(r)).toEqual([
            'useItemOnItem',
            'clickDialogOption',
            'closeModal',
            'useItemOnItem',
            'clickDialogOption',
        ]);
    });

    test('a menu left open is closed before the make opens its own', async () => {
        const stale = pack([PIPE, GLASS], 50, world().dialog({ options: MENU }));
        const r = await stepping(stale, [BLOW], 1, 20);
        expect(types(r)).toEqual(['closeModal']);
    });
});

describe('seenOpen', () => {
    const at = { x: 3222, z: 3221 };
    const closed = world()
        .loc('Door', 3222, 3221, { options: ['Open'] })
        .build();

    test('a door in view with no closed door on its tile is open', () => {
        expect(seenOpen(world().build(), at)).toBe(true);
        expect(
            seenOpen(
                world()
                    .loc('Door', 3223, 3221, { options: ['Close'] })
                    .build(),
                at,
            ),
        ).toBe(true);
    });

    test('a closed door, or one out of view, is not', () => {
        expect(seenOpen(closed, at)).toBe(false);
        expect(seenOpen(world().build(), { x: 3260, z: 3221 })).toBe(false);
    });
});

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
            ...OP_ALONE,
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
