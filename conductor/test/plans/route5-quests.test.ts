// The plans of route legs 20-22 (ks-prep, knights-sword, ew-prep) fetch what the account has banked: a pickaxe, sharks, coins.
import { PLAIN_FOOD } from '../../lib/food';
import { describe, expect, test } from 'bun:test';
import type { PlanDef, PlanView } from '../../lib/plan';
import { needLabel } from '../../lib/plan/kit';
import ewPrep from '../../plans/ew-prep';
import knightsSword from '../../plans/knights-sword';
import merlinsPrep from '../../plans/merlins-prep';
import { type ItemSpec, pattern } from '../../lib/intents';
import ksPrep from '../../plans/ks-prep';

const labels = (p: Pick<PlanDef, 'kit'>) => (p.kit ?? []).map(needLabel);

const view = (inv: Record<string, number>, level = 42): PlanView =>
    ({
        inv: (n: ItemSpec) =>
            Object.entries(inv)
                .filter(([k]) => (typeof n === 'string' ? k.toLowerCase() === n.toLowerCase() : pattern(n).test(k)))
                .reduce((a, [, c]) => a + c, 0),
        level: () => level,
        runs: () => 0,
        timesDone: () => 0,
        // the bars of the Knight's Sword, without which it makes others first
        bank: (n: ItemSpec) => (n === 'Iron bar' ? 2 : 0),
        hp: { current: 50, max: 50 },
        state: { player: { worldX: 2980, worldZ: 3340, level: 0 }, equipment: [], gameMessages: [] },
        quest: () => 'started',
        // a scimitar is worn
        held: () => 1,
    }) as unknown as PlanView;

const fires = (v: PlanView) => ewPrep.phases.filter(p => p.when?.(v)).map(p => p.name);

/** The ks-prep phase that runs with this pack. */
const first = (inv: Record<string, number>) => ksPrep.phases.find(p => p.when?.(view(inv)))?.name;
/** What each dough phase that would run with this pack mixes the flour with. */
const dough = (inv: Record<string, number>) =>
    ksPrep.phases
        .filter(p => p.name?.startsWith('make-dough'))
        .filter(p => p.when?.(view({ 'Pot of flour': 1, 'Pie dish': 1, ...inv })))
        .map(p => (p.params as { combine: { on: string } }).combine.on);

describe('route 5 quest plans: kits', () => {
    test('ks-prep takes a pickaxe, coins and sharks', () => {
        expect(labels(ksPrep)).toEqual(['pickaxe', 'Coins', 'food (heals 7 or more, sure 9 or more)']);
    });
    test('ks-prep walks to the Rimmington mine before the tin and copper, only when far from it', () => {
        const far = view({}, 5);
        expect(ksPrep.phases.filter(p => p.when?.(far)).map(p => p.name)).toContain('to-mine');
        Object.assign(far.state.player ?? {}, { worldX: 2980, worldZ: 3245 });
        expect(ksPrep.phases.filter(p => p.when?.(far)).map(p => p.name)).not.toContain('to-mine');
    });
    test('ks-prep started again mid-way buys no second bucket and jug, and mines no second clay', () => {
        expect(first({})).toBe('shop-containers');
        expect(first({ Bucket: 1, Jug: 1 })).toBe('mine-clay');
        expect(first({ Bucket: 1, Jug: 1, Clay: 1 })).toBe('fill-bucket');
        expect(first({ 'Bucket of water': 1, 'Jug of water': 1, Clay: 1 })).toBe('mine-iron');
        const baking = { Bucket: 1, 'Iron bar': 4, 'Pot of flour': 1, Redberries: 1 };
        expect(first({ ...baking, 'Jug of water': 1, 'Pie dish': 1 })).toBe('make-dough');
        expect(first({ ...baking, Jug: 1, 'Pie shell': 1 })).toBe('combine-berries');
    });
    test('ks-prep makes the dough with either water, and with both held', () => {
        expect(dough({ 'Jug of water': 1 })).toEqual(['^Jug of water$']);
        expect(dough({ 'Bucket of water': 1 })).toEqual(['^Bucket of water$']);
        expect(dough({ 'Jug of water': 2, 'Bucket of water': 1 })).toEqual(['^Jug of water$']);
        expect(dough({})).toEqual([]);
    });
    test('merlins-prep started again tops the food up to 12, so the bread has room', () => {
        const bank = merlinsPrep.phases.find(p => p.name === 'bank-prep')!.params as {
            withdraw: object[];
        };
        expect(bank.withdraw).toContainEqual({ fill: PLAIN_FOOD, count: 12 });
    });
    test('knights-sword takes a pickaxe and sharks', () => {
        expect(labels(knightsSword)).toEqual(['pickaxe', 'food (heals 7 or more, sure 9 or more)']);
    });
    test('knights-sword eats sharks before the descent', () => {
        const eat = knightsSword.phases.find(p => p.name === 'eat-before-descent');
        expect(JSON.stringify(eat?.params)).toContain('Shark');
    });
});

describe('ew-prep', () => {
    // the quest's 4 and the Adamant axe's 6 (yew-kit)
    const done = { Hammer: 1, Needle: 1, Thread: 1, Coal: 10 };
    test('ends once the hammer, needle, thread and 10 coal are held', () => {
        expect(ewPrep.until?.(view(done))).toBe(true);
        expect(ewPrep.until?.(view({ ...done, Coal: 9 }))).toBe(false);
    });
    test('takes a pickaxe, coins and sharks, and walks to the coal rocks before mining', () => {
        expect(labels(ewPrep)).toEqual(['pickaxe', 'Coins', 'food (heals 7 or more, sure 9 or more)']);
        const near = view({ Hammer: 1, Needle: 1, Thread: 1 });
        Object.assign(near.state.player ?? {}, { worldX: 2585, worldZ: 3480 });
        expect(fires(near)).toEqual(['mine-coal']);
    });
    test('buys only what is missing, and mines coal last', () => {
        expect(fires(view({}))).toEqual(['shop-hammer', 'shop-needle-thread', 'to-coal', 'mine-coal']);
        expect(fires(view({ Hammer: 1, Needle: 1, Thread: 1, Coal: 1 }))).toEqual(['to-coal', 'mine-coal']);
        expect(fires(view({ Hammer: 1, Needle: 1, Coal: 10 }))).toEqual(['shop-needle-thread']);
    });
});

/** Upstairs with the ore, the bot at (x, z); Vyvin at (vyvinX, 3335), the cupboard seen open or shut. */
const vyvinAt = (vyvinX: number, at = { x: 2984, z: 3335 }, open = true) => {
    const v = view({ 'Blurite ore': 1 });
    // the Squire was told a talk ago
    Object.assign(v, {
        timesDone: (name: string) => (name === 'squire-report' ? 1 : 0),
        journalText: () => undefined,
        journalAge: () => 1,
        lastFailed: () => false,
        questDone: () => false,
        held: (name: string) => v.inv(name),
    });
    Object.assign(v.state, {
        player: { worldX: at.x, worldZ: at.z, level: 2 },
        nearbyNpcs: [{ name: 'Sir Vyvin', x: vyvinX, z: 3335 }],
        nearbyLocs: [{ name: 'Cupboard', x: 2984, z: 3336, options: [open ? 'Search' : 'Open'] }],
    });
    return v;
};
const BACK = { x: 2982, z: 3338 };
const ksFires = (v: PlanView) => knightsSword.phases.filter(p => p.when?.(v)).map(p => p.name);

describe('knights-sword: Sir Vyvin at the cupboard', () => {
    test('steps off the tile he must leave by, then waits there until he is away from the cupboard', () => {
        expect(ksFires(vyvinAt(2985))[0]).toBe('vyvin-stand-back');
        expect(ksFires(vyvinAt(2985, BACK))[0]).toBe('vyvin-wait');
        const wait = knightsSword.phases.find(p => p.name === 'vyvin-wait');
        expect(wait?.until?.(vyvinAt(2985, BACK))).toBe(false);
        expect(wait?.until?.(vyvinAt(2986, BACK))).toBe(true);
    });
    test('the cupboard is walked to from the stand-back tile: the walk opens the door', () => {
        for (const name of ['cupboard-open', 'cupboard-search'])
            expect(knightsSword.phases.find(p => p.name === name)?.params).toMatchObject({
                at: { x: 2984, z: 3335, tolerance: 0, level: 2 },
            });
    });
    test('searches once he is 2 tiles from where the bot searches', () => {
        expect(ksFires(vyvinAt(2986, BACK))[0]).toBe('cupboard-search');
    });
    test('a shut cupboard is opened, not searched', () => {
        const picked = ksFires(vyvinAt(2986, BACK, false));
        expect(picked[0]).toBe('cupboard-open');
        expect(picked).not.toContain('cupboard-search');
    });
});
