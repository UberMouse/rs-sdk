// The first Guild visit buys the yews' Nature runes off a shelf running short, after its teleport runes, and banks them.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { costAt } from '../../lib/shop-stock';
import plan, { SHORT_SHELF } from '../../plans/guild-runes-bows';
import { TELEPORT_VISIT } from '../../plans/guild-runes-teleport';
import { BOW_NATURES, GUILD_STORE } from '../../plans/lib/ironman';

const NATURE = 'Nature rune';
interface Visit {
    coins?: number;
    /** What the legs up to the next that earns state. */
    keep?: number;
    /** Nature runes on the shelf as last seen. */
    shelf: number;
    /** Nature runes in the pack. */
    held?: number;
    /** Nature runes banked. */
    banked?: number;
    /** Of each teleport rune: what is held. */
    runes?: number;
    ran?: string[];
    outsideARoute?: true;
}
const view = ({ coins = 15_000, keep = 200, shelf, held = 0, banked = 0, runes = 200, ran = [], ...o }: Visit) => {
    const pack: Record<string, number> = {
        ...Object.fromEntries(Object.keys(TELEPORT_VISIT).map(r => [r, runes])),
        Coins: coins,
        [NATURE]: held,
    };
    return {
        coins,
        inv: (i: string) => pack[i] ?? 0,
        held: (i: string) => pack[i] ?? 0,
        bank: (i: string) => (i === NATURE ? banked : 0),
        level: () => 66,
        state: { inventory: [], skills: [{ name: 'Fletching', experience: 0 }] },
        within: () => true,
        x: GUILD_STORE.x,
        z: GUILD_STORE.z,
        runs: (p: string) => (ran.includes(p) ? 1 : 0),
        // the yews and the rest of the route may take all of it: `others` is not what this visit leaves alone
        purse: { need: 3_100, keep, ...(!o.outsideARoute && { others: 500_000 }) },
        shelf: (title: string, i: string) =>
            title === 'Magic Guild Store' && i === NATURE ? { count: shelf, ago: 0 } : undefined,
    } as unknown as PlanView;
};
const phaseFor = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const bought = (o: Visit) => {
    const v = view(o);
    const p = plan.phases.find(x => x.name === 'buy-more')!;
    if (!p.when!(v)) return 0;
    const { buy } = (p.params as (v: PlanView) => { buy: { item: string; count: number }[] })(v);
    for (const b of buy) expect(b.item).toBe(NATURE);
    return buy.reduce((sum, b) => sum + b.count, 0);
};

describe('Nature runes at the first Guild visit', () => {
    test('the teleport runes come first, Law before the elementals', () => {
        expect(Object.keys(TELEPORT_VISIT)[0]).toBe('Law rune');
        expect(phaseFor(view({ shelf: 137, runes: 0, keep: 0 }))).toBe('buy');
    });
    test('from a short shelf, as many as the coins no leg up to the next that earns states pay for', () => {
        const n = bought({ shelf: 137, coins: 15_000, keep: 200 });
        expect(n).toBeGreaterThan(100);
        expect(costAt('Magic Guild Store', NATURE, n, 137)).toBeLessThanOrEqual(14_800);
        expect(costAt('Magic Guild Store', NATURE, n + 1, 137)).toBeGreaterThan(14_800);
    });
    test('no more than the yews cannot do without, less what is banked', () => {
        expect(bought({ shelf: 800, coins: 900_000 })).toBe(BOW_NATURES);
        expect(bought({ shelf: 800, coins: 900_000, banked: 150 })).toBe(BOW_NATURES - 150);
        expect(bought({ shelf: 90, coins: 900_000 })).toBe(90);
    });
    test.each([
        ['a full shelf', { shelf: SHORT_SHELF }],
        ['a bare shelf', { shelf: 0 }],
        ['coins the next legs state', { shelf: 137, coins: 15_000, keep: 15_000 }],
        ['no route', { shelf: 137, outsideARoute: true as const }],
        ['a second time', { shelf: 137, ran: ['buy-more'] }],
    ] as [string, Visit][])('none with %s, and the visit is done', (_, o) => {
        expect(bought(o)).toBe(0);
        expect(plan.until!(view(o))).toBe(true);
    });
    test('what was bought is banked before the visit is done', () => {
        const v = view({ shelf: 0, held: 120, ran: ['buy', 'buy-more'] });
        expect(plan.until!(v)).toBe(false);
        expect(phaseFor(v)).toBe('stow');
        expect(plan.until!(view({ shelf: 0, banked: 120, ran: ['buy', 'buy-more', 'stow'] }))).toBe(true);
    });
});
