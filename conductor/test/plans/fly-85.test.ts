// fly-85: the phases a start from the opening, a restart and the end of Fishing choose.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/fly-85';
import { xpForLevel } from '../../lib/xp';
import { countOf, withIntents } from '../stock';

const view = (o: {
    fishing?: number;
    cooking?: number;
    x?: number;
    inv?: Record<string, number>;
    bank?: Record<string, number>;
}): PlanView => {
    const inv = o.inv ?? {};
    const count = countOf(inv);
    return {
        x: o.x ?? 3239,
        z: 3245,
        full: false,
        free: 10,
        state: {
            player: { worldX: o.x ?? 3239, worldZ: 3245 },
            inventory: [],
            equipment: [],
            skills: [{ name: 'Fishing', experience: xpForLevel(o.fishing ?? 1) }],
        },
        level: (s: string) => (s === 'Fishing' ? (o.fishing ?? 1) : (o.cooking ?? 1)),
        inv: count,
        held: count,
        worn: () => 0,
        bank: withIntents(n => o.bank?.[n]),
        runs: () => 0,
        count: () => 0,
        within: () => false,
    } as unknown as PlanView;
};
const chosen = (v: PlanView) => plan.phases.filter(p => !p.when || p.when(v)).map(p => p.name);
const kit = { 'Small fishing net': 1, 'Bronze axe': 1, Coins: 22_000 };
const cooked = (fishing: number) => view({ fishing, cooking: 70, inv: { Feather: 100 }, bank: { Trout: 100 } });
/** After the netting, with so many feathers. */
const has = (Feather: number, fishing = 30) =>
    view({ fishing, cooking: 20, inv: { ...kit, 'Fly fishing rod': 1, Knife: 1, Logs: 5, Feather } });

describe('fly-85', () => {
    test('from the opening it banks in Ardougne keeping the stall food for the walk', () => {
        const v = view({ x: 2656, inv: { Coins: 22_000, Bread: 3 } });
        expect(chosen(v)[0]).toBe('bank-start');
        const keep = (plan.phases[0]!.params as { depositAllExcept: string[] }).depositAllExcept;
        expect(keep).toContain('Bread');
        expect(keep).toContain('Chocolate slice');
    });
    test('a restart with the kit does not walk back to Ardougne', () => {
        expect(chosen(view({ inv: kit }))).not.toContain('bank-start');
    });
    test('the stall food goes once the rod and feathers are bought, east of the mountain', () => {
        const inv = { ...kit, 'Fly fishing rod': 1, Feather: 500, Bread: 3 };
        expect(chosen(view({ inv }))).toContain('drop-stall-food');
        expect(chosen(view({ inv, x: 2850 }))).not.toContain('drop-stall-food');
    });
    test("harpoon-99's Harpoon comes with the rod if the shop has one, in the net's slot once the netting is done", () => {
        const rod = plan.phases.find(p => p.name === 'buy-rod')!.params as { buy: object[] };
        expect(rod.buy).toEqual([
            { item: 'Fly fishing rod', count: 1 },
            { item: 'Harpoon', count: 1, minCount: 0 },
        ]);
        const inv = { ...kit, 'Fly fishing rod': 1, Feather: 500 };
        expect(chosen(view({ fishing: 20, cooking: 15, inv: { ...inv, Harpoon: 1 } }))).toContain('drop-net');
        expect(chosen(view({ fishing: 19, cooking: 15, inv: { ...inv, Harpoon: 1 } }))).not.toContain('drop-net');
        expect(chosen(view({ fishing: 20, cooking: 15, inv }))).not.toContain('drop-net');
    });
    test('what the bank did not give is bought', () => {
        expect(chosen(view({ inv: { Coins: 22_000, 'Fly fishing rod': 1, Feather: 1 } }))).toContain('buy-net');
        expect(chosen(view({ fishing: 30, cooking: 20, inv: { 'Fly fishing rod': 1, Feather: 1 } }))).toContain(
            'buy-axe',
        );
    });
    test('the lure ends at Fishing 85 also when it is dropping the catch', () => {
        const lure = plan.phases.find(p => p.name === 'lure')!;
        expect(lure.until!(cooked(84))).toBe(false);
        expect(lure.until!(cooked(85))).toBe(true);
    });
    test('a restart at Fishing 85 with no feathers buys some while the cooking is not seen to be done', () => {
        expect(chosen(view({ fishing: 85, cooking: 70, inv: { ...kit, 'Fly fishing rod': 1 } }))).toContain(
            'buy-feathers',
        );
    });
    test('a handful of feathers is no start: the next shop is asked for the rest, also after a restart', () => {
        const feathers = plan.phases.find(p => p.name === 'buy-feathers')!;
        const few = has(3);
        const { buy } = (feathers.params as (v: PlanView) => { buy: object[] })(few);
        expect(buy).toMatchObject([{ item: 'Feather', count: 497, minCount: 97 }]);
        expect(chosen(has(3))).toContain('buy-feathers');
        expect(chosen(has(3))).not.toContain('lure');
        expect(chosen(has(100))).not.toContain('buy-feathers');
        expect(chosen(has(100))).toContain('lure');
        // the last fish take no more than is held
        expect(chosen(has(40, 84))).toContain('lure');
        expect(feathers.when!(has(40, 84))).toBe(false);
        // run low at the river it goes for more instead of failing there
        const lure = plan.phases.find(p => p.name === 'lure')!;
        expect([lure.until!(has(100)), lure.until!(has(99))]).toEqual([false, true]);
    });
});
