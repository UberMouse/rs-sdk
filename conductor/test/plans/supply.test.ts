import { describe, expect, test } from 'bun:test';
import { definePlan, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import mithrilScimitar from '../../plans/mithril-scimitar';
import plagueKit from '../../plans/plague-kit';
import { type Supply, supply, supplyCost } from '../../plans/lib/supply';
import { world } from '../world';

const AT = { x: 3212, z: 3247 };
const shopAt = (npc: string, stocks?: string[]) => ({ npc, title: npc, at: AT, ...(stocks && { stocks }) });
const plan = (s: Partial<Supply> = {}) =>
    definePlan({
        name: 'supply-test',
        description: 'x',
        until: () => false,
        phases: supply('get', {
            needs: () => [{ item: 'Bucket', count: 4, least: 2 }],
            from: [shopAt('One'), shopAt('Two')],
            when: () => true,
            without: 'stop',
            ...s,
        }),
    });
const view = (
    def: ReturnType<typeof plan>,
    held: Record<string, number>,
    runs: Record<string, number> = {},
    shelves: Record<string, number> = {},
): PlanView =>
    planView(
        Object.entries(held)
            .reduce((w, [name, n], i) => w.inv(name, n, { id: 10 + i }), world().player({ at: AT }))
            .build(),
        {
            def,
            summaries: new Map(def.phases.map(p => [p.name, { runs: runs[p.name] ?? 0 }])),
            last: null,
            bank: null,
            shelves: { seen: (_shop, item) => (item in shelves ? { count: shelves[item]!, ago: 5 } : undefined) },
            journal: { text: () => undefined, age: () => undefined },
            slayer: undefined,
        },
    );
const next = (def: ReturnType<typeof plan>, held: Record<string, number>, runs?: Record<string, number>) => {
    const v = view(def, held, runs);
    const p = def.phases.find(x => x.when?.(v) ?? true);
    if (!p) return undefined;
    const params = typeof p.params === 'function' ? (p.params as (w: PlanView) => object)(v) : p.params;
    return { name: p.name, ...(params as object) };
};

describe('supply', () => {
    test('the first shop is asked for all, and left with what it has', () => {
        expect(next(plan(), {})).toMatchObject({
            name: 'get',
            npc: 'One',
            patience: 0,
            buy: [{ item: 'Bucket', count: 4, minCount: 0 }],
        });
        expect(next(plan(), { Bucket: 4 })).toBeUndefined();
    });

    test('the next one has the rest, and is waited at for the least that will do', () => {
        expect(next(plan({ patience: 700 }), { Bucket: 1 }, { get: 1 })).toMatchObject({
            name: 'get-2',
            patience: 700,
            buy: [{ item: 'Bucket', count: 3, minCount: 1 }],
        });
        // more than the least: still worth a look on the way, and no more after it
        expect(next(plan(), { Bucket: 2 }, { get: 1 })).toMatchObject({ name: 'get-2', buy: [{ minCount: 0 }] });
        expect(next(plan(), { Bucket: 2 }, { get: 1, 'get-2': 1 })).toBeUndefined();
    });

    test('with too little after the last round it goes on without, or the last shop fails the plan', () => {
        const all = { get: 1, 'get-2': 1 };
        expect(next(plan({ without: 'go-on' }), {}, all)).toBeUndefined();
        expect(next(plan({ without: 'go-on', rounds: 2 }), {}, all)).toMatchObject({ name: 'get' });
        expect(plan({ rounds: 2 }).phases.map(p => [p.onFail, p.maxFails])).toEqual([
            ['continue', 3],
            ['continue', 2],
        ]);
    });

    test('a shop is passed by for what it does not stock', () => {
        const from = [shopAt('One', ['Rope']), shopAt('Two')];
        expect(next(plan({ from }), {})).toMatchObject({ name: 'get-2' });
    });

    test('costs go by the shelf last seen, and by a full one before', () => {
        const betty = { title: "Betty's Magic Emporium." };
        const needs = [{ item: 'Water rune', count: 6 }];
        expect(supplyCost(view(plan(), {}), needs, betty)).toBe(24);
        expect(supplyCost(view(plan(), { 'Water rune': 4 }), needs, betty)).toBe(8);
        expect(supplyCost(view(plan(), {}, {}, { 'Water rune': 0 }), needs, betty)).toBe(144);
        expect(supplyCost(view(plan(), {}), needs, betty, 0)).toBe(144);
        expect(() => supplyCost(view(plan(), {}), [{ item: 'Bucket', count: 1 }], betty)).toThrow('does not stock');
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

    test("Plague City's Buckets: the three stores in turn, and round again for what is short", () => {
        const kit = { Coins: 1_000, Rope: 1, 'Bucket of milk': 1, 'Chocolate dust': 1, 'Snape grass': 1 };
        const runs = { fetch: 1 };
        expect(next(plagueKit, kit, runs)).toMatchObject({ name: 'buckets' });
        expect(next(plagueKit, { ...kit, Bucket: 2 }, { ...runs, buckets: 1 })).toMatchObject({
            name: 'buckets-2',
            buy: [{ count: 2 }],
        });
        const round = { ...runs, buckets: 1, 'buckets-2': 1, 'buckets-3': 1 };
        expect(next(plagueKit, { ...kit, Bucket: 3 }, round)).toMatchObject({ name: 'buckets', buy: [{ count: 1 }] });
    });
});
