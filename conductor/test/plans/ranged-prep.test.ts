// The ranged-prep phase choice: shoot chickens while there are arrows, buy a bow and arrows first when there are none.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/ranged-prep';

const view = (items: Record<string, number>, ranged = 1, free = 10): PlanView => {
    const count = (item: string | RegExp) =>
        Object.entries(items)
            .filter(([n]) => (typeof item === 'string' ? n.toLowerCase() === item.toLowerCase() : item.test(n)))
            .reduce((a, [, c]) => a + c, 0);
    return {
        state: { player: { combatLevel: 120 }, equipment: [] },
        inv: count,
        held: count,
        level: () => ranged,
        free,
    } as unknown as PlanView;
};
const names = (v: PlanView) => plan.phases.filter(p => !p.when || p.when(v)).map(p => p.name);

describe('ranged-prep', () => {
    test('with a bow and arrows it shoots chickens', () => {
        expect(names(view({ Shortbow: 1, 'Iron arrow': 200 }))).toEqual(['ranged']);
    });

    test('with a bow and almost no arrows it buys more at Lowe, not the starter pair', () => {
        expect(names(view({ Shortbow: 1, 'Iron arrow': 10 }))).toEqual(['more-arrows']);
    });

    test('with no bow it buys the starter pair when it has the coins, else fetches coins', () => {
        expect(names(view({ Coins: 5000 }))).toEqual(['starter']);
        expect(names(view({ Coins: 100 }))).toEqual(['coins']);
    });

    test('it ends at Ranged 40', () => {
        expect(plan.until!(view({}, 39))).toBe(false);
        expect(plan.until!(view({}, 40))).toBe(true);
    });
});
