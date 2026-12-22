// The Iron Man's errand before the yews: the axe trip's order, and the Nature runes the coins reach.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import type { ItemSpec } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/yew-kit';
import { EARLY_NATURES, YEW_BOWS, YEW_KIT_LAWS } from '../../plans/lib/ironman';
import { xpForLevel } from '../../lib/xp';
import { countOf } from '../stock';

interface Opts {
    inv?: Record<string, number>;
    worn?: Record<string, number>;
    bank?: Record<string, number>;
    at?: 'seers' | 'store' | 'elsewhere';
    runs?: Record<string, number>;
}
const view = ({ inv = {}, worn = {}, bank = {}, at = 'elsewhere', runs = { kit: 1 } }: Opts): PlanView => {
    return {
        state: {
            inventory: Object.entries(inv).map(([name, c]) => ({ name, count: c })),
            equipment: [],
            skills: [{ name: 'Fletching', experience: xpForLevel(70) }],
        } as unknown as BotWorldState,
        floor: at === 'store' ? 1 : 0,
        coins: inv.Coins ?? 0,
        inv: countOf(inv),
        held: (i: ItemSpec) => countOf(inv)(i) + countOf(worn)(i),
        bank: (name: string) => bank[name] ?? 0,
        worn: () => 0,
        within: (a: { x: number }) => (at === 'seers' && a.x === 2725) || (at === 'store' && a.x === 2595),
        level: () => 66,
        runs: (name: string) => runs[name] ?? 0,
    } as unknown as PlanView;
};
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const buys = (v: PlanView) => {
    const p = plan.phases.find(x => x.name === 'buy')!.params;
    return (typeof p === 'function' ? p(v) : p) as { buy: { item: string; count: number; minCount: number }[] };
};
const NATURES = YEW_BOWS + EARLY_NATURES;
const natures = { 'Nature rune': NATURES };

describe('yew-kit', () => {
    test('banks first', () => expect(first(view({ runs: {} }))).toBe('kit'));
    test('with coal and no ore it goes to the castle chest', () =>
        expect(first(view({ inv: { Coal: 6, Coins: 40_000 } }))).toBe('castle-chest'));
    test('with no coal it mines, when it has a pickaxe, worn or in the pack', () => {
        for (const on of ['inv', 'worn'] as const) expect(first(view({ [on]: { 'Bronze pickaxe': 1 } }))).toBe('coal');
    });
    test('a looted chest is waited out', () => {
        const v = view({ inv: { Coal: 6, Coins: 40_000 } });
        const open = plan.phases.filter(p => !p.when || p.when(v));
        // the search first, handing the turn to the wait when it fails
        expect(open.slice(0, 2).map(p => p.name)).toEqual(['castle-chest', 'chest-respawn']);
        expect(open[0]!.onFail).toBe('continue');
    });
    test('smelts the ore', () => expect(first(view({ inv: { 'Adamantite ore': 1, Coal: 6 } }))).toBe('smelt'));
    test('takes the bar to the store', () =>
        expect(first(view({ inv: { 'Adamantite bar': 1, Coins: 40_000 } }))).toBe('to-store'));
    test('buys the runes and one teleport home', () => {
        const v = view({ at: 'store', inv: { 'Adamantite bar': 1, Coins: 40_000 } });
        expect(first(v)).toBe('buy');
        const bought = buys(v).buy;
        expect(bought.filter(b => b.item === 'Nature rune').reduce((s, b) => s + b.count, 0)).toBe(NATURES);
        expect(bought.every(b => b.count <= 200)).toBe(true);
        // the route's first share, which the teleport home takes its one from
        expect(bought).toContainEqual({ item: 'Law rune', count: YEW_KIT_LAWS, minCount: 0 });
        // a shelf that runs short gives what it has
        expect(bought.every(b => b.minCount === 0)).toBe(true);
    });
    test('the Law runes come after the Nature runes, from the coins left, and give or take the teleport', () => {
        const n = buys(view({ at: 'store', inv: { 'Adamant axe': 1, Coins: 1_000 } })).buy;
        expect(n.map(b => b.item)).toEqual(['Nature rune']);
        const axe = { bank: { 'Adamant axe': 1 } };
        expect(plan.until!(view({ ...axe, inv: { ...natures, 'Law rune': YEW_KIT_LAWS - 1 } }))).toBe(true);
        expect(plan.until!(view({ ...axe, inv: { ...natures, Coins: 30_000 } }))).toBe(false);
    });
    test('short of coins it buys what they reach', () => {
        const n = buys(view({ at: 'store', inv: { 'Adamant axe': 1, Coins: 1_000 } })).buy;
        const total = n.reduce((s, b) => s + b.count, 0);
        expect(total).toBeGreaterThan(30);
        expect(total).toBeLessThan(50);
    });
    test('cut off between the Nature runes and the teleport runes, it buys before it casts', () =>
        expect(first(view({ at: 'store', inv: { 'Adamantite bar': 1, Coins: 40_000, ...natures } }))).toBe('buy'));
    test('cut off in the Law runes, it finishes them before the teleport', () => {
        const inv = { 'Adamantite bar': 1, 'Law rune': 60, 'Air rune': 5, Coins: 40_000, ...natures };
        expect(first(view({ at: 'store', inv }))).toBe('buy');
    });
    test('teleports to Seers and smiths the axe', () => {
        const inv = { 'Adamantite bar': 1, 'Law rune': YEW_KIT_LAWS, 'Air rune': 5, ...natures };
        expect(first(view({ inv }))).toBe('to-camelot');
        expect(first(view({ at: 'seers', inv }))).toBe('smith-axe');
    });
    test('with an axe held only the runes are bought', () => {
        const v = view({ bank: { 'Adamant axe': 1 }, inv: { Coins: 40_000 } });
        expect(first(v)).toBe('to-store');
        expect(plan.until!(v)).toBe(false);
        expect(plan.until!(view({ bank: { 'Adamant axe': 1 }, inv: { ...natures, 'Law rune': YEW_KIT_LAWS } }))).toBe(
            true,
        );
    });
    test('after one store visit a short shelf is not waited for: the axe is made and the plan ends', () => {
        const visited = { kit: 1, buy: 1 };
        const inv = { 'Adamantite bar': 1, 'Nature rune': 40, 'Air rune': 5, 'Law rune': 1, Coins: 40_000 };
        expect(first(view({ at: 'store', inv, runs: visited }))).toBe('to-camelot');
        // no teleport runes left on the shelf either: the anvil is walked to
        const noLaw = { 'Adamantite bar': 1, 'Nature rune': 40, Coins: 40_000 };
        expect(first(view({ at: 'store', inv: noLaw, runs: visited }))).toBe('to-seers');
        expect(first(view({ at: 'seers', inv: noLaw, runs: visited }))).toBe('smith-axe');
        expect(plan.until!(view({ bank: { 'Adamant axe': 1 }, runs: visited }))).toBe(true);
    });
});
