// prayer-99: one plan, flicked or not, training whichever melee skill is short of 99.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan, { makePrayer99 } from '../../plans/prayer-99';

const view = (levels: Record<string, number>): PlanView =>
    ({
        state: { player: { worldX: 2898, worldZ: 9766, combat: { inCombat: false } } },
        level: (s: string) => levels[s] ?? 99,
        inv: () => 10,
    }) as unknown as PlanView;
const fights = (v: PlanView) => plan.phases.filter(p => p.name.startsWith('fight-') && p.when!(v)).map(p => p.name);

describe('prayer-99', () => {
    test('trains Strength, then Attack, then Defence, which carries on once all are 99', () => {
        expect(fights(view({ Prayer: 50, Strength: 90, Attack: 80 }))).toEqual(['fight-strength']);
        expect(fights(view({ Prayer: 50, Attack: 80 }))).toEqual(['fight-attack']);
        expect(fights(view({ Prayer: 50 }))).toEqual(['fight-defence']);
    });

    test('flicks no prayer by default; the flicked variant does and needs Protect from Melee', () => {
        for (const p of plan.phases) expect(p.params ?? {}).not.toHaveProperty('flick');
        expect(Object.keys(plan.requires!)).not.toContain('Prayer 43+ (Protect from Melee)');
        const flicked = makePrayer99({ flick: true });
        expect(flicked.phases[0]!.params).toHaveProperty('flick', 'Protect from Melee');
        expect(Object.keys(flicked.requires!)).toContain('Prayer 43+ (Protect from Melee)');
    });
});

describe('prayer-99: a bank with only Shark', () => {
    test('the restock takes sharks for the swordfish it lacks, and they count as food', () => {
        const restock = plan.phases.find(p => p.name === 'restock')!;
        const take = (restock.params as { withdraw: { item: string; fillTo?: unknown }[] }).withdraw;
        expect(take.find(w => w.item === 'Shark')!.fillTo).toEqual({ items: ['Swordfish', 'Shark'], count: 20 });
        const sharks = { ...view({ Prayer: 50 }), inv: (n: string) => (n === 'Shark' || n === 'Dusty key' ? 10 : 0) };
        expect(fights(sharks as unknown as PlanView)).toEqual(['fight-defence']);
    });
});
