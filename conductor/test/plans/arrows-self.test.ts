// The arrows-self phase order: smith the tips, make headless arrows, put the tips on, bank, and never stall on a leftover.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/arrows-self';

const view = (items: Record<string, number>, banked: Record<string, number> = {}): PlanView => {
    const count = (item: string | RegExp) =>
        Object.entries(items)
            .filter(([n]) => (typeof item === 'string' ? n.toLowerCase() === item.toLowerCase() : item.test(n)))
            .reduce((a, [, c]) => a + c, 0);
    return {
        inv: count,
        held: count,
        bank: (item: string) => banked[item],
        level: () => 90,
    } as unknown as PlanView;
};
const names = (v: PlanView) => [plan.phases.find(p => !p.when || p.when(v))?.name];
const SUPPLIES = { Hammer: 1, 'Mithril bar': 24, Feather: 360, 'Arrow shaft': 360 };

describe('arrows-self', () => {
    test('a trip goes tips, then headless arrows, then arrows, then the bank', () => {
        expect(names(view(SUPPLIES))).toEqual(['tips']);
        expect(names(view({ ...SUPPLIES, 'Mithril bar': 0, 'Mithril arrowtips': 360 }))).toEqual(['headless']);
        const tipped = { Hammer: 1, 'Mithril arrowtips': 360, 'Headless arrow': 360 };
        expect(names(view(tipped))).toEqual(['arrows']);
        expect(names(view({ Hammer: 1, 'Mithril arrow': 360 }))).toEqual(['bank']);
    });

    test('an empty pack goes to the bank, and tips left with no headless arrows do not stall the plan', () => {
        expect(names(view({}))).toEqual(['bank']);
        expect(names(view({ Hammer: 1, 'Mithril arrowtips': 30, 'Mithril arrow': 330 }))).toEqual(['bank']);
    });

    test('it ends at the target number of arrows, in the bank and the pack together', () => {
        expect(plan.until!(view({ 'Mithril arrow': 300 }, { 'Mithril arrow': 1400 }))).toBe(false);
        expect(plan.until!(view({ 'Mithril arrow': 300 }, { 'Mithril arrow': 1500 }))).toBe(true);
    });
});
