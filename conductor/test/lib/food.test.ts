// The one food list: heal values from the server content, stocks counted in HP, and what a bank trip takes.
import { describe, expect, test } from 'bun:test';
import {
    bankHp,
    DEATH_TROUT,
    FISH,
    fishForHp,
    fishHealing,
    FOODS,
    foodHeal,
    KEBAB_HEAL,
    ownedHp,
    sureHeal,
    takeFish,
} from '../../lib/food';
import type { PlanView } from '../../lib/plan';

const view = (bank: Record<string, number> | undefined, inv: Record<string, number> = {}, death = true) =>
    ({
        inv: (n: string) => inv[n] ?? 0,
        bank: (n: string) => (bank === undefined ? undefined : (bank[n] ?? 0)),
        questDone: () => death,
    }) as unknown as PlanView;

describe('food list', () => {
    test('every fish has a heal value and the list is strongest first', () => {
        const heals = FISH.map(foodHeal);
        expect(Math.min(...heals)).toBeGreaterThan(0);
        expect(heals).toEqual(heals.toSorted((a, b) => b - a));
        expect(fishHealing(10)).toEqual(['Shark', 'Swordfish', 'Lobster', 'Tuna']);
    });
    test('a stock is counted in HP over every kind, the pack included', () => {
        const v = view({ Swordfish: 10, Tuna: 5 }, { Trout: 2 });
        expect(bankHp(v)).toBe(190);
        expect(ownedHp(v)).toBe(204);
        expect(bankHp(v, fishHealing(10))).toBe(190);
    });
    test("Death Plateau's Trout are neither counted nor taken until the quest is done", () => {
        const bank = { Trout: DEATH_TROUT + 3 };
        expect(bankHp(view(bank, {}, false))).toBe(3 * foodHeal('Trout'));
        expect(takeFish(view(bank, {}, false), 20).find(t => t.item === 'Trout')?.count).toBe(3);
        expect(takeFish(view({ Trout: DEATH_TROUT }, {}, false), 20).map(t => t.item)).not.toContain('Trout');
        expect(takeFish(view(undefined, {}, false), 20).map(t => t.item)).not.toContain('Trout');
        expect(takeFish(view(bank), 20).find(t => t.item === 'Trout')?.count).toBe(20);
    });
    test('a trip takes the strong end first, or the weak end, up to one shared count', () => {
        const strong = takeFish(view({}), 12, { minHeal: 10 });
        expect(strong.map(t => t.item)).toEqual(['Shark', 'Swordfish', 'Lobster', 'Tuna']);
        expect(strong.every(t => t.upTo && t.fillTo.count === 12 && t.fillTo.items.length === FOODS.length)).toBe(true);
        expect(takeFish(view({}), 12, { first: 'weak', minHeal: 1 })[0]!.item).toBe('Trout');
    });
    test('a kebab counts at its average, is taken after the fish, and never where a bite must be sure', () => {
        expect(foodHeal('kebab')).toBe(KEBAB_HEAL);
        expect(sureHeal('Kebab')).toBe(0);
        expect(bankHp(view({ Kebab: 10, Swordfish: 1 }))).toBe(10 * KEBAB_HEAL + foodHeal('Swordfish'));
        expect(takeFish(view({}), 12).at(-1)!.item).toBe('Kebab');
        expect(takeFish(view({}), 12, { first: 'weak' })[0]!.item).toBe('Kebab');
        expect(fishHealing(1)).toEqual([...FISH]);
        expect(takeFish(view({}), 12, { minHeal: 1 }).map(t => t.item)).not.toContain('Kebab');
    });
    test('fish for an HP target: the strongest banked first, the weakest allowed for what is short', () => {
        expect(fishForHp(view({ Swordfish: 30 }), 84, 10)).toBe(6);
        expect(fishForHp(view({ Swordfish: 3, Tuna: 30 }), 84, 10)).toBe(8);
        expect(fishForHp(view({ Tuna: 30 }, { Swordfish: 2 }), 84, 10)).toBe(8);
        expect(fishForHp(view(undefined), 84, 10)).toBe(9);
        // what is short counts at the smallest heal (Trout's 7), not at the kebab that closes the list
        expect(fishForHp(view(undefined), 84)).toBe(12);
    });
});
