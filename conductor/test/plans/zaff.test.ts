// The zaff-fire and zaff-air plans: coins from the bank, the one staff from Zaff; while his shelf is bare the air one waits
// and the fire one takes runes.
import { describe, expect, test } from 'bun:test';
import { type PlanView, staticParams } from '../../lib/plan';
import { routeView } from '../../lib/route-view';
import { xpForLevel } from '../../lib/xp';
import { YEW_BOWS } from '../../plans/lib/ironman';
import air from '../../plans/zaff-air';
import fire from '../../plans/zaff-fire';
import { world } from '../world';

const view = (
    held: Record<string, number>,
    ran: Record<string, number> = {},
    coins = 10_000,
    worn: Record<string, number> = {},
): PlanView =>
    ({
        // `counts` looks for another shop from where the bot stands, with what it holds
        ...routeView(world().skill('Fletching', 70, xpForLevel(70)).build(), new Map()),
        coins,
        inv: (item: string) => held[item] ?? 0,
        worn: (item: string) => worn[item] ?? 0,
        held: (item: string) => (held[item] ?? 0) + (worn[item] ?? 0),
        bank: (item: string) => held[`bank:${item}`] ?? 0,
        runs: (phase: string) => ran[phase] ?? 0,
        count: (phase: string) => ran[phase] ?? 0,
    }) as unknown as PlanView;
const first = (v: PlanView, plan = air) => plan.phases.find(p => !p.when || p.when(v))?.name;

/** The next phase after `n` waits and as many looks and one. */
const looked = (n: number, waitsOut: boolean) => first({ ...view({}, { zaff: n + 1, await: n }), waitsOut });

const fireDone = (runes: number, ran: Record<string, number>) => fire.until!(view({ 'Fire rune': runes }, ran));

describe('zaff-fire and zaff-air', () => {
    test('each is met by its own staff alone, held or banked', () => {
        expect(fire.until!(view({ 'Staff of fire': 1 }))).toBe(true);
        expect(fire.until!(view({ 'bank:Staff of fire': 1 }))).toBe(true);
        expect(fire.until!(view({ 'Staff of air': 1 }))).toBe(false);
        expect(air.until!(view({ 'Staff of air': 1 }))).toBe(true);
    });

    test('a worn staff is owned: the legs that need one wear it throughout', () => {
        expect(fire.until!(view({}, {}, 0, { 'Staff of fire': 1 }))).toBe(true);
        expect(air.until!(view({}, {}, 0, { 'Staff of air': 1 }))).toBe(true);
        expect(air.until!(view({}, {}, 0, { 'Staff of fire': 1 }))).toBe(false);
    });

    test('coins first when short, then Zaff, then a wait for his shelf and Zaff again', () => {
        expect(first(view({}, {}, 100))).toBe('coins');
        expect(first(view({}))).toBe('zaff');
        expect(first(view({}, { zaff: 1 }))).toBe('await');
        expect(first(view({}, { zaff: 1, await: 1 }))).toBe('zaff');
    });

    test('it asks three times at most where the route may wait logged out', () => {
        expect([looked(1, true), looked(2, true), looked(2, false), looked(20, false)]).toEqual([
            'await',
            undefined,
            'await',
            undefined,
        ]);
    });

    test("the fire one looks once, then buys Aubury's runes for the bows still short of them", () => {
        expect(first(view({}, {}, 100), fire)).toBe('coins');
        expect(first(view({}), fire)).toBe('zaff');
        // the runner passes over a phase that failed last, and takes the next
        const runes = fire.phases.find(p => p.name === 'fire-runes')!;
        const half = view({ 'bank:Fire rune': 600 }, { zaff: 1 });
        expect(runes.when!(half)).toBe(true);
        const { buy } = (runes.params as (v: PlanView) => { buy: { count: number }[] })(half);
        expect(buy.reduce((n, b) => n + b.count, 0)).toBe(5 * YEW_BOWS - 600);
    });
    test('it is done with runes for every bow, or with what the shelf and purse gave, never with next to none', () => {
        expect(fireDone(5 * YEW_BOWS, { zaff: 1 })).toBe(true);
        expect(fireDone(5 * YEW_BOWS, {})).toBe(false);
        expect(fireDone(600, { zaff: 1 })).toBe(false);
        expect(fireDone(600, { zaff: 1, 'fire-runes': 1 })).toBe(true);
        expect(fireDone(8, { zaff: 1, 'fire-runes': 1 })).toBe(false);
    });

    test('a walk that failed is no empty shelf: the fire one goes to Zaff again', () => {
        const failed = { ...view({ 'Fire rune': 5 * YEW_BOWS }, { zaff: 1 }), count: () => 0 };
        expect([fire.until!(failed), first(failed, fire)]).toEqual([false, 'zaff']);
        const { counts } = fire.phases.find(p => p.name === 'zaff')!;
        const seen = (r: object) => counts!(r as never, failed);
        expect(seen({ status: 'failed', code: 'sold-out' })).toEqual(['zaff']);
        expect(seen({ status: 'done' })).toEqual(['zaff']);
        expect(seen({ status: 'failed', reason: 'no path' })).toEqual([]);
        expect(seen({ status: 'stuck' })).toEqual([]);
    });

    test("it buys that one staff, with no wait of the shop task's own", () => {
        const zaff = fire.phases.find(p => p.name === 'zaff')!;
        expect(staticParams(zaff)).toMatchObject({ buy: [{ item: 'Staff of fire', count: 1 }], patience: 0 });
    });
});
