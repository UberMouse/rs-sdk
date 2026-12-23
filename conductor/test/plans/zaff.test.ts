// The zaff-fire and zaff-air plans: coins from the bank, the one staff from Zaff, and a wait while his shelf is bare.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import air from '../../plans/zaff-air';
import fire from '../../plans/zaff-fire';

const view = (
    held: Record<string, number>,
    ran: Record<string, number> = {},
    coins = 5_000,
    worn: Record<string, number> = {},
): PlanView =>
    ({
        coins,
        held: (item: string) => (held[item] ?? 0) + (worn[item] ?? 0),
        bank: (item: string) => held[`bank:${item}`] ?? 0,
        runs: (phase: string) => ran[phase] ?? 0,
    }) as unknown as PlanView;
const first = (v: PlanView) => fire.phases.find(p => !p.when || p.when(v))?.name;

/** The next phase after `n` waits and as many looks and one. */
const looked = (n: number, waitsOut: boolean) => first({ ...view({}, { zaff: n + 1, await: n }), waitsOut });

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

    test("it buys that one staff, with no wait of the shop task's own", () => {
        const zaff = fire.phases.find(p => p.name === 'zaff')!;
        expect(zaff.params).toMatchObject({ buy: [{ item: 'Staff of fire', count: 1 }], patience: 0 });
    });
});
