// The visit before Runecraft spends on Law runes what no other leg may take: each saves part of a trip to the Law altar.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { costAt } from '../../lib/shop-stock';
import plan, { RC_VISIT } from '../../plans/guild-runes-rc';
import { GUILD_STORE } from '../../plans/lib/ironman';

const LAW = 'Law rune';
interface Visit {
    coins: number;
    others?: number;
    /** Law runes on the shelf as last seen; absent: never seen. */
    shelf?: number;
    laws?: number;
    inStore?: boolean;
    ran?: string[];
}
/** In the store, Herblore done, with every rune of the visit but `laws`. */
const view = ({ coins, others, shelf, laws = 40, inStore = true, ran = [] }: Visit): PlanView => {
    const held: Record<string, number> = {
        'Water rune': 700,
        'Air rune': 800,
        'Fire rune': 50,
        [LAW]: laws,
        Coins: coins,
    };
    return {
        coins,
        inv: (i: string) => held[i] ?? 0,
        held: (i: string) => held[i] ?? 0,
        bank: () => 0,
        level: (s: string) => (s === 'Runecraft' ? 1 : 99),
        state: { inventory: [], skills: ['Runecraft', 'Magic', 'Smithing'].map(name => ({ name, experience: 0 })) },
        within: () => inStore,
        x: GUILD_STORE.x,
        z: GUILD_STORE.z,
        runs: (p: string) => (ran.includes(p) ? 1 : 0),
        purse: { need: 0, keep: 0, ...(others !== undefined && { others }) },
        shelf: (title: string, i: string) =>
            shelf !== undefined && title === 'Magic Guild Store' && i === LAW ? { count: shelf, ago: 5 } : undefined,
    } as unknown as PlanView;
};
const bought = (o: Visit) => {
    const v = view(o);
    const p = plan.phases.find(x => x.name === 'buy-more')!;
    if (!p.when!(v)) {
        expect(plan.until!(v)).toBe(true);
        return 0;
    }
    expect(plan.until!(v)).toBe(false);
    const { buy } = (p.params as (v: PlanView) => { buy: { item: string; count: number; minCount: number }[] })(v);
    for (const b of buy) expect(b).toMatchObject({ item: LAW, minCount: 0 });
    return buy.reduce((sum, b) => sum + b.count, 0);
};

describe('coins left over at the visit before Runecraft', () => {
    test('go into Law runes, as many as the shelf and the coins give', () => {
        const full = bought({ coins: 20_000, others: 0, shelf: 1_000 });
        expect(costAt('Magic Guild Store', LAW, full, 1_000)).toBeLessThanOrEqual(20_000);
        expect(costAt('Magic Guild Store', LAW, full + 1, 1_000)).toBeGreaterThan(20_000);
        // the public shelf of 2026-12-24
        const short = bought({ coins: 28_402, others: 5_500, shelf: 128 });
        expect(short).toBeGreaterThan(80);
        expect(short).toBeLessThan(110);
        expect(bought({ coins: 900_000, others: 0, shelf: 50 })).toBe(50);
    });
    test('no more than the loop casts', () => {
        const all = RC_VISIT['Water rune'](view({ coins: 0 }));
        expect(bought({ coins: 900_000, others: 0, shelf: 1_000 })).toBe(all - 40);
        expect(bought({ coins: 900_000, others: 0, shelf: 1_000, laws: all })).toBe(0);
    });
    test.each([
        ['a bare shelf', { coins: 20_000, others: 0, shelf: 0 }],
        ['too few coins', { coins: 100, others: 0, shelf: 1_000 }],
        ['coins that other legs may take', { coins: 20_000, others: 20_000, shelf: 1_000 }],
        ['no route, whose legs nobody knows', { coins: 20_000, shelf: 1_000 }],
        ['a second time', { coins: 20_000, others: 0, shelf: 1_000, ran: ['buy', 'buy-more'] }],
        ['away from the store: no trip is made for them', { coins: 20_000, others: 0, shelf: 1_000, inStore: false }],
    ] as [string, Visit][])('nothing with %s', (_, o) => {
        expect(bought(o)).toBe(0);
    });
    test('the runes of the visit come first', () => {
        const v = view({ coins: 20_000, others: 0, shelf: 1_000, laws: 10 });
        expect(plan.phases.find(p => !p.when || p.when(v))?.name).toBe('buy');
    });
});
