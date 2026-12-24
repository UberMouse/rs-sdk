// The Entrana glass plan: the way to the island and the loop on it.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/entrana-glass';
import { ironmanGlassDone, NATURE_SPIRIT_CRAFTING } from '../../plans/entrana-glass-ironman';
import { xpForLevel } from '../../lib/xp';
import bank from '../../tasks/bank';
import { bankReact } from '../react';
import { simulate } from '../simulate';
import { world } from '../world';

interface Opts {
    at?: [number, number];
    floor?: number;
    inv?: string[];
    worn?: number;
    level?: number;
    /** Buckets banked; not seen yet when absent. */
    banked?: number;
}
const view = ({ at = [3047, 3236], floor = 0, inv = [], worn = 0, level = 80, banked }: Opts): PlanView =>
    ({
        state: {
            inventory: inv.map(name => ({ name, count: 1 })),
            equipment: Array.from({ length: worn }, () => ({ name: 'x' })),
        },
        x: at[0],
        z: at[1],
        floor,
        within: (s: { x: number; z: number; radius: number; level: number }) =>
            floor === s.level && Math.max(Math.abs(at[0] - s.x), Math.abs(at[1] - s.z)) <= s.radius,
        level: () => level,
        bank: () => banked,
        inv: (n: string | RegExp) =>
            inv.filter(i => (typeof n === 'string' ? i.toLowerCase() === n.toLowerCase() : n.test(i.toLowerCase())))
                .length,
    }) as unknown as PlanView;
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const buckets = Array<string>(8).fill('Bucket');
const entrana: [number, number] = [2807, 3383];

describe('entrana-glass', () => {
    test('takes everything worn off first', () => expect(first(view({ worn: 2, inv: buckets }))).toBe('strip'));
    test('banks an axe before sailing', () =>
        expect(first(view({ inv: [...buckets, 'Adamant axe'] }))).toBe('bank-for-entrana'));
    test('sails with fewer than eight when the bank has no more', () => {
        expect(first(view({ inv: buckets.slice(0, 4), banked: 0 }))).toBe('sail');
        expect(first(view({ inv: buckets.slice(0, 4), banked: 2 }))).toBe('bank-for-entrana');
    });
    test('withdraws the buckets it lacks', () => expect(first(view({ inv: ['Bucket'] }))).toBe('bank-for-entrana'));
    test('sails with the buckets alone', () => expect(first(view({ inv: buckets }))).toBe('sail'));
    test('leaves the ship', () => expect(first(view({ at: [2834, 3333], floor: 1, inv: buckets }))).toBe('disembark'));
    test('takes the pipe once on the island', () =>
        expect(first(view({ at: entrana, inv: buckets }))).toBe('get-pipe'));
    test('then loops the glass', () =>
        expect(first(view({ at: entrana, inv: [...buckets, 'Glassblowing pipe'] }))).toBe('glass'));
    test('at 99 sails back and leaves the ship at Port Sarim', () => {
        expect(first(view({ at: entrana, inv: buckets, level: 99 }))).toBe('sail-home');
        expect(first(view({ at: [3048, 3231], floor: 1, inv: buckets, level: 99 }))).toBe('disembark-home');
    });
    test('ends only off the island', () => {
        expect(plan.until!(view({ at: entrana, level: 99 }))).toBe(false);
        expect(plan.until!(view({ at: [3048, 3231], floor: 1, level: 99 }))).toBe(false);
        expect(plan.until!(view({ level: 99 }))).toBe(true);
        // upstairs somewhere else, long after: the route's leg stays met
        expect(plan.until!(view({ at: [2595, 3088], floor: 1, level: 99 }))).toBe(true);
        expect(plan.until!(view({ level: 98 }))).toBe(false);
    });
});

const params = (v: PlanView) =>
    (plan.phases.find(p => p.name === 'bank-for-entrana')!.params as (v: PlanView) => Record<string, unknown>)(v);
const total = (s: BotWorldState) => s.inventory.filter(i => /^bucket/i.test(i.name)).length;

describe('entrana-glass: the bank before sailing', () => {
    const draynor = world()
        .player({ at: { x: 3093, z: 3243 } })
        .loc('Bank booth', 3093, 3242, { options: ['Bank'] });
    const run = (held: number, banked: { name: string; count: number; id: number }[]) =>
        simulate(bank, {
            params: params(view({ inv: Array<string>(held).fill('Bucket') })),
            timeline: draynor.inv('Bucket', held, { id: 1925 }).series(1),
            react: bankReact(banked),
        });

    test('buckets banked full of sand count toward the eight', async () => {
        const r = await run(0, [{ name: 'Bucket of sand', count: 8, id: 1783 }]);
        expect(r.result.status).toBe('done');
        expect(total(r.driver.state())).toBe(8);
    });
    test('empty ones are taken first and sand ones make up the rest, held ones staying', async () => {
        const r = await run(2, [
            { name: 'Bucket', count: 3, id: 1925 },
            { name: 'Bucket of sand', count: 8, id: 1783 },
        ]);
        expect(r.result.status).toBe('done');
        expect(total(r.driver.state())).toBe(8);
        expect(r.driver.state().inventory.filter(i => i.id === 1783)).toHaveLength(3);
    });
    test('more than eight held are all banked and eight taken back', async () => {
        const r = await run(10, []);
        expect(r.result.status).toBe('done');
        expect(total(r.driver.state())).toBe(8);
    });
});

const atXp = (xp: number, quest: boolean) =>
    ({
        ...view({ at: [3047, 3236] }),
        level: () => (xp >= xpForLevel(99) ? 99 : 98),
        questDone: () => quest,
        state: { inventory: [], equipment: [], skills: [{ name: 'Crafting', experience: xp }] },
    }) as unknown as PlanView;

describe('entrana-glass-ironman', () => {
    const short = xpForLevel(99) - NATURE_SPIRIT_CRAFTING;

    test("leaves Nature Spirit's Crafting XP unblown until the quest is done", () => {
        expect(ironmanGlassDone(atXp(short - 1, false))).toBe(false);
        expect(ironmanGlassDone(atXp(short, false))).toBe(true);
        expect(ironmanGlassDone(atXp(short, true))).toBe(false);
        expect(ironmanGlassDone(atXp(xpForLevel(99), true))).toBe(true);
    });
});

const wearing5 = (free: number) => first({ ...view({ worn: 5, inv: buckets }), free } as PlanView);
test('worn gear the pack has no room for: the pack is banked before the strip', () =>
    expect([wearing5(4), wearing5(5)]).toEqual(['make-room', 'strip']));
