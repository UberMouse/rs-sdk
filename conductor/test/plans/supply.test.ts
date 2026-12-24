import { describe, expect, test } from 'bun:test';
import { bareLine } from '../../lib/shops';
import type { PlanDef, PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import mithrilScimitar from '../../plans/mithril-scimitar';
import plagueKit from '../../plans/plague-kit';
import { supplyCost } from '../../plans/lib/supply';
import { world } from '../world';

/** Varrock's general store. */
const AT = { x: 3218, z: 3413 };
const view = (
    def: PlanDef,
    held: Record<string, number>,
    runs: Record<string, number> = {},
    shelves: Record<string, number> = {},
    counted: string[] = [],
): PlanView =>
    planView(
        Object.entries(held)
            .reduce(
                (w, [name, n], i) => w.inv(name, n, { id: 10 + i }),
                // strong enough for White Wolf Mountain
                world().player({ at: AT, hp: 60, maxHp: 60 }).skill('Defence', 60),
            )
            .build(),
        {
            def,
            summaries: new Map(def.phases.map(p => [p.name, { runs: runs[p.name] ?? 0 }])),
            last: null,
            bank: null,
            counted: new Map(counted.map(name => [name, 1])),
            shelves: { seen: (_shop, item) => (item in shelves ? { count: shelves[item]!, ago: 5 } : undefined) },
            journal: { text: () => undefined, age: () => undefined },
            slayer: undefined,
        },
    );
const next = (def: PlanDef, held: Record<string, number>, runs?: Record<string, number>, counted?: string[]) => {
    const v = view(def, held, runs, {}, counted);
    const p = def.phases.find(x => x.when?.(v) ?? true);
    if (!p) return undefined;
    const params = typeof p.params === 'function' ? (p.params as (w: PlanView) => object)(v) : p.params;
    return { name: p.name, ...(params as object) };
};

describe('supply', () => {
    test('costs go by the shelf last seen, and by a full one before', () => {
        const betty = { title: "Betty's Magic Emporium." };
        const needs = [{ item: 'Water rune', count: 6 }];
        expect(supplyCost(view(plagueKit, {}), needs, betty)).toBe(24);
        expect(supplyCost(view(plagueKit, { 'Water rune': 4 }), needs, betty)).toBe(8);
        expect(supplyCost(view(plagueKit, {}, {}, { 'Water rune': 0 }), needs, betty)).toBe(144);
        expect(supplyCost(view(plagueKit, {}), needs, betty, 0)).toBe(144);
        expect(() => supplyCost(view(plagueKit, {}), [{ item: 'Bucket', count: 1 }], betty)).toThrow('does not stock');
    });
});

describe('the plans at an empty shelf', () => {
    test('with the Mithril scimitar sold the Steel one is bought, then the Iron one, which is waited for', () => {
        const coins = { Coins: 1_100 };
        const asks = [0, 1, 2, 3].map(buy => next(mithrilScimitar, coins, { buy }));
        expect(asks.map(a => (a as unknown as { buy: { item: string }[] }).buy[0]!.item)).toEqual([
            'Mithril scimitar',
            'Steel scimitar',
            'Iron scimitar',
            'Iron scimitar',
        ]);
        expect(asks.map(a => (a as { patience?: number }).patience)).toEqual([0, 0, undefined, undefined]);
        expect(next(mithrilScimitar, { ...coins, 'Steel scimitar': 1 }, { buy: 2 })).toMatchObject({
            name: 'wear',
            equip: ['Steel scimitar'],
        });
    });

    test("Plague City's Buckets: what one store is short of is asked for on the way to what is fetched next", () => {
        const kit = { Coins: 1_000, Rope: 1, 'Bucket of milk': 1, 'Chocolate dust': 1 };
        const runs = { fetch: 1 };
        expect(next(plagueKit, kit, runs)).toMatchObject({ name: 'buckets', at: { x: 3218 }, buy: [{ count: 4 }] });
        const bare = [bareLine('Shop keeper', 'Bucket', { x: 3218, z: 3413 })];
        const again = { ...runs, buckets: 1 };
        // to the Snape grass by Falador, to Funch by Catherby
        expect(next(plagueKit, { ...kit, Bucket: 2 }, again, bare)).toMatchObject({
            name: 'buckets',
            at: { x: 2957 },
            buy: [{ count: 2 }],
        });
        const { 'Chocolate dust': _, ...noDust } = kit;
        expect(next(plagueKit, { ...noDust, Bucket: 2 }, again, bare)).toMatchObject({ npc: 'Arhein' });
        // looking up its ways takes seconds on a busy machine
    }, 30_000);
});
