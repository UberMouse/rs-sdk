// ks-prep-stall: what this account's variants of the Knight's Sword plans do otherwise than the shared ones.
import { describe, expect, test } from 'bun:test';
import ksPrep from '../../plans/ks-prep';
import plan from '../../plans/ks-prep-stall';
import { next, paramsOf, viewOf } from '../view';
import { type World, world } from '../world';

const FOOD = { Cake: 1891, Bread: 2309, 'Chocolate slice': 1901 };
const start = (smithing: number, x = 2980, z = 3240): World =>
    world().player({ at: { x, z } }).levels({ Smithing: smithing }).inv('Bronze pickaxe', 1, { id: 1265 });
const at = (w: World) => next(plan, viewOf(plan, w));

describe('ks-prep-stall', () => {
    test('left-over runes and the least of the food over eight are dropped first', () => {
        const w = start(1)
            .inv('Mind rune', 30, { id: 558 })
            .inv('Cake', 6, { id: FOOD.Cake })
            .inv('Bread', 2, { id: FOOD.Bread })
            .inv('Chocolate slice', 2, { id: FOOD['Chocolate slice'] });
        expect(at(w)).toBe('spare');
        expect(paramsOf(plan, 'spare', viewOf(plan, w)).drop).toEqual([
            { item: '^Mind rune$', count: 1 },
            { item: '^Chocolate slice$', count: 2 },
        ]);
        expect(at(start(1).inv('Cake', 8, { id: FOOD.Cake }))).toBe('mine-tin');
    });

    test('bronze bars are dropped once the ore is smelted', () => {
        expect(at(start(12).inv('Bronze bar', 9, { id: 2349 }))).toBe('drop-bronze');
        expect(
            at(
                start(12)
                    .inv('Bronze bar', 3, { id: 2349 })
                    .inv('Tin ore', 6, { id: 438 })
                    .inv('Copper ore', 6, { id: 436 }),
            ),
        ).toBe('smelt-bronze');
    });

    test('the Hammer is bought once, at the bucket counter', () => {
        expect(at(start(15))).toBe('shop-hammer');
        expect(at(start(15).inv('Hammer', 1, { id: 2347 }))).toBe('shop-containers');
        expect(at(start(15).inv('Bucket', 1, { id: 1925 }))).toBe('shop-containers');
    });

    test("the phases left out are still the shared plan's by name", () => {
        const names = ksPrep.phases.map(p => p.name);
        for (const out of ['bank-bronze', 'shop-needle-thread']) expect(names).toContain(out);
        expect(plan.phases.map(p => p.name)).not.toContain('bank-bronze');
    });
});
