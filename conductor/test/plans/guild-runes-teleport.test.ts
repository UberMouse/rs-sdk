// The teleport runes visit buys what the store has and ends after one buy, however short.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan, { TELEPORT_VISIT } from '../../plans/guild-runes-teleport';
import { TELEPORT_KIT } from '../../lib/teleport-kit';

const view = (held: Record<string, number>, bought: number): PlanView =>
    ({
        inv: (item: string) => held[item] ?? 0,
        bank: (item: string) => (item === 'Coins' ? 0 : (held[`banked ${item}`] ?? 0)),
        runs: (phase: string) => (phase === 'buy' ? bought : 0),
        coins: held.Coins ?? 0,
    }) as unknown as PlanView;

describe('guild-runes-teleport', () => {
    test('it buys every rune of the teleport kit', () => {
        expect(Object.keys(TELEPORT_VISIT).sort()).toEqual([...TELEPORT_KIT].sort());
    });

    test('a short store ends the visit after one buy', () => {
        expect(plan.until!(view({ 'Law rune': 12 }, 0))).toBe(false);
        expect(plan.until!(view({ 'Law rune': 12 }, 1))).toBe(true);
    });

    test('each entry settles for what arrives', () => {
        const params = plan.phases.find(p => p.name === 'buy')!.params as (v: PlanView) => unknown;
        const made = params(view({}, 0));
        for (const entry of (made as { buy: { minCount?: number }[] }).buy) expect(entry.minCount).toBe(0);
    });
});
