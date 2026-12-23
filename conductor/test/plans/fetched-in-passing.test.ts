// The Iron Man route's errands made in passing (shantay-shopping, gnome-errands) and the preps that take from the
// bank first (knife-prep, ew-prep): nothing owned is fetched again, wherever a run starts.
import { describe, expect, test } from 'bun:test';
import type { PlanDef, PlanView } from '../../lib/plan';
import { routeView } from '../../lib/route';
import { xpForLevel } from '../../lib/xp';
import ewPrep from '../../plans/ew-prep';
import gnomeErrands from '../../plans/gnome-errands';
import knifePrep, { treeKitHeld } from '../../plans/knife-prep';
import shantay from '../../plans/shantay-shopping';
import { world } from '../world';

interface At {
    pack?: Record<string, number>;
    bank?: Record<string, number>;
    smithing?: number;
    ran?: string[];
    at?: { x: number; z: number; level?: number };
}
const view = ({ pack = {}, bank = {}, smithing = 1, ran = [], at = { x: 3200, z: 3200 } }: At): PlanView => {
    let w = world().player({ at }).skill('Smithing', smithing, xpForLevel(smithing));
    // the plans go by name: any id does
    Object.entries(pack).forEach(([name, count], i) => (w = w.inv(name, count, { id: 50_000 + i })));
    const v = routeView(w.build(), new Map(Object.entries({ Coins: 0, ...bank })));
    return { ...v, runs: name => (ran.includes(name) ? 1 : 0) };
};
const next = (plan: PlanDef, v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const buys = (plan: PlanDef, name: string, v: PlanView) => {
    const { params } = plan.phases.find(p => p.name === name)!;
    const { buy } = (typeof params === 'function' ? params(v) : params) as { buy: { item: string; count: number }[] };
    return Object.fromEntries(buy.map(b => [b.item, b.count]));
};

describe('shantay-shopping', () => {
    test('buys what neither pack nor bank holds, the bars by the XP still short', () => {
        expect(buys(shantay, 'buy', view({}))).toEqual({ 'Shantay pass': 20, Knife: 1, Hammer: 1, 'Bronze bar': 6 });
        const v = view({ bank: { Knife: 1, 'Shantay pass': 5, Hammer: 1 }, smithing: 15 });
        expect(buys(shantay, 'buy', v)).toEqual({ 'Shantay pass': 15 });
    });
    test('forges once the shopping is held, and ends at Smithing 15 with it owned', () => {
        const bank = { 'Shantay pass': 20, Knife: 1 };
        expect(next(shantay, view({ bank, pack: { Hammer: 1, 'Bronze bar': 6 } }))).toBe('forge');
        // a shelf without bars: ks-prep mines them
        expect(shantay.until!(view({ bank, pack: { Hammer: 1 } }))).toBe(true);
        expect(shantay.until!(view({ bank, pack: { Hammer: 1, 'Bronze bar': 2 } }))).toBe(false);
        expect(shantay.until!(view({ bank, pack: {} }))).toBe(false);
        expect(shantay.until!(view({ bank: { ...bank, Hammer: 1 }, smithing: 15 }))).toBe(true);
    });
    test('a restart among the bars does not buy the forged ones again', () => {
        const bank = { 'Shantay pass': 20, Knife: 1 };
        expect(next(shantay, view({ bank, pack: { Hammer: 1, 'Bronze bar': 1 }, smithing: 14 }))).toBe('forge');
    });
});

describe('gnome-errands', () => {
    const FUNCH = { x: 2493, z: 3488, level: 1 };
    const after = (v: At) => view({ at: FUNCH, ran: ['kit'], ...v });
    const groceries = { 'Bucket of milk': 1, 'Chocolate dust': 5, Dwellberries: 1 };
    test('buys the treat and the groceries at Funch, no Knife when one is held', () => {
        expect(buys(gnomeErrands, 'groceries', after({ pack: { Knife: 1 } }))).toEqual({
            Pineapple: 1,
            Vodka: 1,
            'Bucket of milk': 1,
            'Chocolate dust': 5,
            Dwellberries: 1,
        });
        // Funch had no berries: they are not asked for again
        const none = after({ pack: { Knife: 1 }, ran: ['kit', 'groceries'] });
        expect(buys(gnomeErrands, 'groceries', none)).not.toHaveProperty('Dwellberries');
    });
    test('goes no further than what is missing: the parrot in steps, then the vial and the grain', () => {
        const pack = { ...groceries, Knife: 1, Vodka: 1 };
        expect(next(gnomeErrands, after({ pack: { ...pack, Pineapple: 1 } }))).toBe('chunks');
        const cut = { ...pack, 'Pineapple chunks': 1 };
        expect(next(gnomeErrands, after({ pack: cut }))).toBe('pete');
        expect(next(gnomeErrands, after({ pack: cut, ran: ['kit', 'pete'] }))).toBe('pete-b');
        expect(next(gnomeErrands, after({ pack: cut, ran: ['kit', 'pete', 'pete-b'] }))).toBe('alco');
        expect(next(gnomeErrands, after({ pack: { ...groceries, 'Alco-chunks': 1 } }))).toBe('catch');
        const parrot = { ...groceries, 'Drunk parrot': 1 };
        expect(next(gnomeErrands, after({ pack: parrot }))).toBe('vial');
        expect(next(gnomeErrands, after({ pack: { ...parrot, 'Vial of water': 1 } }))).toBe('wheat-in');
        expect(gnomeErrands.until!(after({ bank: { ...parrot, 'Vial of water': 1, Grain: 10 } }))).toBe(true);
    });
});

describe('knife-prep', () => {
    test('looks in the bank before the shop', () => {
        expect(next(knifePrep, view({}))).toBe('fetch');
        expect(next(knifePrep, view({ ran: ['fetch'] }))).toBe('shop-knife');
    });
    test('asks for an axe only when one is banked', () => {
        expect(treeKitHeld(view({ pack: { Knife: 1 }, bank: { 'Steel axe': 1 } }))).toBe(false);
        expect(treeKitHeld(view({ pack: { Knife: 1, 'Steel axe': 1 } }))).toBe(true);
        expect(treeKitHeld(view({ pack: { Knife: 1 } }))).toBe(true);
    });
});

test('ew-prep takes banked tools before the shops', () => {
    expect(next(ewPrep, view({ bank: { Hammer: 1 } }))).toBe('fetch-tools');
    expect(next(ewPrep, view({}))).toBe('shop-hammer');
});
