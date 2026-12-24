// The Iron Man's errand before the yews: the axe trip's order, and the Nature runes the coins reach.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import type { ItemSpec } from '../../lib/intents';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/yew-kit';
import { EARLY_NATURES, YEW_BOWS, YEW_KIT_LAWS } from '../../plans/lib/ironman';
import { xpForLevel } from '../../lib/xp';
import { simulatePlan } from '../simulate';
import { countOf } from '../stock';
import { world } from '../world';

interface Opts {
    inv?: Record<string, number>;
    worn?: Record<string, number>;
    bank?: Record<string, number>;
    at?: 'seers' | 'store' | 'elsewhere';
    runs?: Record<string, number>;
    /** The castle chest as seen from beside it: its object's id. */
    chest?: number;
    lost?: boolean;
    firemaking?: number;
    /** Zaff's shelf was bare at the Magic leg. */
    staffless?: boolean;
}
const view = ({
    inv = {},
    worn = {},
    bank = {},
    at = 'elsewhere',
    runs = { kit: 1 },
    chest,
    lost,
    firemaking = 1,
    staffless,
}: Opts): PlanView => {
    return {
        state: {
            inventory: Object.entries(inv).map(([name, c]) => ({ name, count: c })),
            equipment: [],
            nearbyLocs: chest === undefined ? [] : [{ id: chest, x: 2588, z: 3291, name: 'Chest' }],
            skills: [{ name: 'Fletching', experience: xpForLevel(70) }],
        } as unknown as BotWorldState,
        floor: at === 'store' || chest !== undefined ? 1 : 0,
        coins: inv.Coins ?? 0,
        inv: countOf(inv),
        held: (i: ItemSpec) => countOf(inv)(i) + countOf(worn)(i),
        bank: (name: string) => bank[name] ?? (name === 'Staff of fire' && !staffless ? 1 : 0),
        worn: () => 0,
        within: (a: { x: number }) => (at === 'seers' && a.x === 2725) || (at === 'store' && a.x === 2595),
        level: (skill: string) => (skill === 'Firemaking' ? firemaking : 66),
        runs: (name: string) => runs[name] ?? 0,
        count: (name: string) => (lost && name === 'chest-lost' ? 1 : 0),
    } as unknown as PlanView;
};
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;
const buys = (v: PlanView) => {
    const p = plan.phases.find(x => x.name === 'buy')!.params;
    return (typeof p === 'function' ? p(v) : p) as { buy: { item: string; count: number; minCount: number }[] };
};
const NATURES = YEW_BOWS + EARLY_NATURES;
const natures = { 'Nature rune': NATURES };

/** The plan at the chest, its object's id for so many ticks at a time, the runes held already. */
const atChest = async (...spans: [id: number, ticks: number][]) => {
    const items = { ...natures, 'Staff of fire': 1, Coal: 6, Hammer: 1, 'Law rune': YEW_KIT_LAWS };
    const states = spans.flatMap(([id, n]) => {
        const w = world()
            .player({ at: { x: 2587, z: 3291, level: 1 } })
            .skill('Thieving', 80)
            .skill('Magic', 66)
            .skill('Smithing', 71)
            .skill('Firemaking', 1)
            .skill('Fletching', 70, xpForLevel(70));
        const s = Object.entries(items)
            .reduce((x, [name, c]) => x.inv(name, c, { id: 3000 + name.length }), w)
            .loc('Chest', 2588, 3291, { id, options: ['Open', 'Search for traps'] })
            .build();
        return Array.from({ length: n }, () => s);
    });
    const phases = plan.phases.filter(p => p.name !== 'kit');
    const timeline = states.map((s, tick) => ({ ...s, tick }));
    const r = await simulatePlan({ ...plan, phases }, { timeline, bank: new Map([['Coins', 0]]) });
    return { ...r, ran: r.runs.map(x => x.phase) };
};

describe('yew-kit', () => {
    test('banks first', () => expect(first(view({ runs: {} }))).toBe('kit'));
    test('with coal and no ore it goes to the castle chest', () =>
        expect(first(view({ inv: { Coal: 6, Coins: 40_000 } }))).toBe('castle-chest'));
    test('with no coal it mines, when it has a pickaxe, worn or in the pack', () => {
        for (const on of ['inv', 'worn'] as const) expect(first(view({ [on]: { 'Bronze pickaxe': 1 } }))).toBe('coal');
    });
    const kit = { Coal: 6, Coins: 40_000 };
    test('a looted chest is watched until it is full, then searched', () => {
        const looted = view({ inv: kit, chest: 2572 });
        const full = view({ inv: kit, chest: 2570, runs: { kit: 1, 'chest-respawn': 1 } });
        const watch = plan.phases.find(p => p.name === 'chest-respawn')!;
        expect(first(looted)).toBe('chest-respawn');
        expect([watch.until!(looted), watch.until!(full)]).toEqual([false, true]);
        expect(first(full)).toBe('castle-chest');
    });
    test('a search that came to nothing at a full chest is made again, however often it was waited for', () => {
        const v = view({ inv: kit, chest: 2570, runs: { kit: 1, 'chest-respawn': 2 } });
        expect(plan.phases.filter(p => p.when!(v)).map(p => p.name)).toEqual(['castle-chest']);
    });
    test('one search in vain at a full chest does not end the plan', async () => {
        const { ran } = await atChest([2570, 5000]);
        expect(ran.length).toBeGreaterThan(1);
        expect(new Set(ran)).toEqual(new Set(['castle-chest']));
    });
    test('a rival at every refill, the runes held: it ends camped, for the route to go on after', async () => {
        const { result, ran } = await atChest([2572, 300], [2570, 20], [2572, 700], [2570, 20], [2572, 5000]);
        expect(ran).toContain('give-up');
        expect(result).toMatchObject({ ranOut: true, deadEnd: 'chest-camped' });
    });
    test('others had it at two refills: the runes are bought and the plan ends as camped, without the axe', () => {
        const runs = { kit: 1, 'chest-respawn': 2 };
        expect(first(view({ inv: kit, chest: 2572, runs }))).toBe('give-up');
        const camped = plan.deadEnds!['chest-camped']!;
        const left = view({ inv: kit, runs, lost: true });
        expect([first(left), camped(left)]).toEqual(['to-store', false]);
        const bought = view({ inv: kit, at: 'store', runs: { ...runs, buy: 1 }, lost: true });
        expect([first(bought), camped(bought), plan.until!(bought)]).toEqual(['dead-end', true, false]);
    });
    test('camped, it is not logged out for a short rune shelf: that would cost the waits at the chest again', () => {
        expect(plan.mayLogOut!(view({ inv: kit, lost: true }))).toBe(false);
        expect(plan.mayLogOut!(view({ inv: { 'Adamant axe': 1 }, lost: true }))).toBe(true);
    });
    test('the willows begun with a Steel axe, it does not go back to the chest', () => {
        const steel = { bank: { 'Steel axe': 1 }, inv: { ...kit, ...natures, 'Law rune': YEW_KIT_LAWS } };
        expect([plan.until!(view(steel)), first(view(steel))]).toEqual([false, 'castle-chest']);
        for (const firemaking of [2, 60, 99]) expect(plan.until!(view({ ...steel, firemaking }))).toBe(true);
        // runes lost since are still bought
        const short = view({ ...steel, inv: kit, firemaking: 99 });
        expect([plan.until!(short), first(short)]).toEqual([false, 'to-store']);
        // with no axe at all, the chest it is
        expect(first(view({ inv: kit, firemaking: 99 }))).toBe('castle-chest');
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
    test("with no Staff of fire it asks the store's, then half the Fire runes, before it leaves with the bar", () => {
        const held = { ...natures, 'Law rune': YEW_KIT_LAWS, 'Air rune': 5, 'Adamantite bar': 1, Coins: 40_000 };
        const at = { at: 'store', inv: held, staffless: true } as const;
        expect(buys(view(at)).buy).toEqual([{ item: 'Staff of fire', count: 1, minCount: 0 }]);
        const asked = view({ ...at, runs: { kit: 1, buy: 1 } });
        expect(first(asked)).toBe('buy-fire');
        const fire = plan.phases.find(p => p.name === 'buy-fire')!.params as (v: PlanView) => ReturnType<typeof buys>;
        expect(fire(asked).buy.reduce((n, b) => n + b.count, 0)).toBe(Math.ceil((5 * YEW_BOWS) / 2));
        // whatever it gave, once
        expect(first(view({ ...at, runs: { kit: 1, buy: 1, 'buy-fire': 1 } }))).toBe('to-camelot');
        const axe = { ...held, 'Adamantite bar': 0, 'Adamant axe': 1 };
        expect(plan.until!(view({ ...at, inv: axe, runs: { kit: 1, buy: 1 } }))).toBe(false);
        expect(plan.until!(view({ ...at, inv: axe, runs: { kit: 1, buy: 1, 'buy-fire': 1 } }))).toBe(true);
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
