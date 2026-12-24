// Plague City in part 4: the grass of its kit from part 3, the kit out of the bank with the berries gnome-errands bought.
import { describe, expect, test } from 'bun:test';
import crafting80 from '../../plans/crafting80';
import plagueCity from '../../plans/plague-city';
import plagueKit, { PLAGUE_KIT, plagueKitHeld } from '../../plans/plague-kit';
import type { PlanDef } from '../../lib/plan';
import { routeView } from '../../lib/route-view';
import { type World, world } from '../world';

const view = (w: World, bank: Record<string, number> = {}) => routeView(w.build(), new Map(Object.entries(bank)));
const at = (x: number, z: number) => world().skill('Magic', 66).player({ at: { x, z } });
const picks = (plan: PlanDef, w: World, bank?: Record<string, number>) =>
    plan.phases
        .filter(p => !p.when || p.when({ ...view(w, bank), runs: () => 0, timesDone: () => 0 }))
        .map(p => p.name);
const next = (...args: Parameters<typeof picks>) => picks(...args)[0];

describe("crafting80 picks the quest's Snape grass", () => {
    test('once, on the way from the ferry, and nowhere else', () => {
        const ferry = at(3029, 3217).skill('Crafting', 1);
        const bank = { Coins: 100, 'Snape grass': 0 };
        expect(next(crafting80, ferry, bank)).toBe('plague-grass');
        expect(next(crafting80, ferry, { ...bank, 'Snape grass': 1 })).toBe('get-shears');
        expect(next(crafting80, at(2655, 3283).skill('Crafting', 1), bank)).toBe('get-shears');
        expect(next(crafting80, ferry.quests({ elena: 'started' }), bank)).toBe('get-shears');
    });
});

describe('plague-kit at the Ardougne bank', () => {
    const bank = { ...PLAGUE_KIT, Dwellberries: 1, 'Law rune': 99, 'Water rune': 34, Knife: 1, Coins: 190_000 };
    test('one bank stop has it all, the berries and the teleport runes with it', () => {
        const w = at(2655, 3283);
        expect(next(plagueKit, w, bank)).toBe('fetch');
        const { params } = plagueKit.phases.find(p => p.name === 'fetch')!;
        const p = (typeof params === 'function' ? params(view(w, bank)) : params) as {
            depositAllExcept: unknown[];
            withdraw: { item?: string }[];
        };
        const taken = p.withdraw.map(e => e.item);
        for (const item of Object.keys(bank)) {
            expect(taken).toContain(item);
            expect(p.depositAllExcept).toContain(item);
        }
    });
    test('the quest then goes from Edmond to Alrena, with no walk for berries', () => {
        let w = at(2568, 3334).inv('Dwellberries', 1, { id: 2126 });
        for (const [i, [item, n]] of Object.entries(PLAGUE_KIT).entries()) w = w.inv(item, n, { id: 9_000 + i });
        expect(plagueKitHeld(view(w))).toBe(true);
        const names = picks(plagueCity, w.quests({ elena: 'started' }));
        expect(names).not.toContain('to-berries');
    });
});
