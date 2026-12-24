// The one food list: heal values from the server content, stocks counted in HP, and what a bank trip takes.
import { describe, expect, test } from 'bun:test';
import {
    bankHp,
    DEATH_TROUT,
    feeds,
    FISH,
    fishForHp,
    fishHealing,
    FOODS,
    foodHeal,
    foodOf,
    gameFoods,
    KEBAB_HEAL,
    leastBite,
    leastFood,
    nextBite,
    ownedHp,
    sureHeal,
    takeFish,
} from '../../lib/food';
import { tiers } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';

test('what heals 1 or hurts feeds nobody: a quest carries it', () => {
    expect(['Cabbage', 'Pot of cream', 'Equa leaves', 'Nightshade', 'Rock cake'].filter(feeds)).toEqual([]);
    expect(['Lobster', 'Shrimps', 'Cooked chicken', 'Kebab', 'Slimy eel'].filter(n => !feeds(n))).toEqual([]);
});

const view = (bank: Record<string, number> | undefined, inv: Record<string, number> = {}, death = true) =>
    ({
        inv: (n: string) => inv[n] ?? 0,
        bank: (n: string) => (bank === undefined ? undefined : (bank[n] ?? 0)),
        questDone: () => death,
    }) as unknown as PlanView;

const isFish = (n: string) => (FISH as readonly string[]).includes(n);

const fills = (names: readonly string[]) => names.map(n => gameFoods().get(n.toLowerCase())!.fills);

const at = (name: string) => gameFoods().get(name.toLowerCase());

describe('food list', () => {
    test('every fish has a heal value and the list is strongest first', () => {
        const heals = FISH.map(foodHeal);
        expect(Math.min(...heals)).toBeGreaterThan(0);
        expect(heals).toEqual(heals.toSorted((a, b) => b - a));
        expect(fishHealing(10).filter(isFish)).toEqual(['Shark', 'Swordfish', 'Lobster', 'Tuna']);
        expect(FOODS.filter(isFish)).toEqual([...FISH]);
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
        const left = [{ item: 'Trout', count: DEATH_TROUT }];
        expect(takeFish(view(undefined, {}, false), 20)).toEqual([{ fill: foodOf(), count: 20, leave: left }]);
        expect(takeFish(view(bank), 20)).toEqual([{ fill: foodOf(), count: 20 }]);
    });
    test('the intents mean the same food as the lists, from either end', () => {
        for (const least of [0, 10, 14]) {
            expect(tiers(foodOf(least)).toSorted()).toEqual(fishHealing(least).toSorted());
            expect(fills(tiers(foodOf(least)))).toEqual(fills(fishHealing(least)));
        }
        expect(tiers(leastFood(10)).filter(isFish)).toEqual(['Tuna', 'Lobster', 'Swordfish', 'Shark']);
    });
    test('a slot holds every bite of what takes several', () => {
        expect(at('Cake')).toMatchObject({ sure: 4, fills: 12 });
        expect(at('Pineapple pizza')).toMatchObject({ sure: 10, fills: 20 });
        expect(at('Shark')).toMatchObject({ sure: 20, fills: 20 });
        // drinks heal too, and cost Attack
        expect(at('Jug of wine')).toBeUndefined();
    });
    // Bread for Death Plateau and Merlin's Crystal, a Redberry pie for The Knight's Sword, Chocolate bars to grind for the
    // energy potions; Drezel's pies are eaten by name in Nature Spirit
    test.each(['Bread', 'Redberry pie', 'Half a redberry pie', 'Chocolate bar', 'Meat pie', 'Apple pie'])(
        'a %s the route carries is not packed, topped up with or eaten for room',
        name => {
            expect(foodHeal(name)).toBeGreaterThan(0);
            expect(FOODS).not.toContain(name);
            for (const intent of [foodOf(), leastFood()]) expect(tiers(intent)).not.toContain(name);
        },
    );
    test('a kebab counts at its average, is packed after the fish, and never where a bite must be sure', () => {
        expect(foodHeal('kebab')).toBe(KEBAB_HEAL);
        expect(sureHeal('Kebab')).toBe(0);
        expect(bankHp(view({ Kebab: 10, Swordfish: 1 }))).toBe(10 * KEBAB_HEAL + foodHeal('Swordfish'));
        expect(tiers(foodOf()).at(-1)).toBe('Kebab');
        expect(tiers(leastFood())[0]).toBe('Kebab');
        expect(tiers(foodOf(1))).not.toContain('Kebab');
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

const pack = (...names: string[]) => names.map(name => ({ name }));

describe('which one to eat', () => {
    test.each([
        ['the bite that mends the most', 40, ['Trout', 'Shark', 'Tuna'], 'Shark'],
        ['no more than is missing, where a smaller one does', 8, ['Shark', 'Salmon', 'Swordfish'], 'Salmon'],
        ['a kebab after any fish', 40, ['Kebab', 'Trout'], 'Trout'],
        ['what a quest may ask for last of all, however little is missing', 3, ['Bread', 'Kebab', 'Shark'], 'Shark'],
        ['a kebab before it', 40, ['Bread', 'Kebab'], 'Kebab'],
        ['but it is eaten when it is all there is', 40, ['Bread'], 'Bread'],
    ])('hurt: %s', (_, missing, held, eaten) => {
        expect(nextBite(pack(...held), missing)?.name).toBe(eaten);
    });
    test('for a slot: a kebab first, the best last', () => {
        expect(leastBite(pack('Shark', 'Trout', 'Kebab'))?.name).toBe('Kebab');
        expect(leastBite(pack('Shark', 'Trout'))?.name).toBe('Trout');
        expect(leastBite([])).toBeUndefined();
    });
});
