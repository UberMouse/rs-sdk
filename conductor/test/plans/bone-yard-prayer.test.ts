// The bone-yard-prayer plan's way out of the swamp: the worn gear needs pack room before it comes off.
import { describe, expect, test } from 'bun:test';
import { type Fill, toFill } from '../../lib/intents';
import { planParams, type PlanView } from '../../lib/plan';
import plan from '../../plans/bone-yard-prayer';

function view({ free = 20, worn = 6 } = {}): PlanView {
    return {
        free,
        state: {
            player: { worldX: 3462, worldZ: 3382, level: 0 },
            equipment: Array.from({ length: worn }, () => ({ name: 'Gear' })),
            inventory: [{ name: 'Herb' }],
        },
        level: () => 90,
        inv: () => 0,
    } as unknown as PlanView;
}
const picked = (v: PlanView) => plan.phases.find(p => p.when?.(v) ?? true)?.name;

describe('bone-yard-prayer', () => {
    test('takes the least food first, the fish left for Herblore', () => {
        const i = plan.phases.findIndex(p => p.name === 'restock');
        const [entry] = (planParams(plan).phases[i]!.params as { withdraw: Fill[] }).withdraw;
        const banked = (b: Record<string, number>) =>
            toFill(entry!, {
                held: () => 0,
                bank: n => b[n] ?? 0,
                level: () => 99,
                questDone: () => true,
                worn: () => 0,
            });
        expect(banked({ Kebab: 114, Swordfish: 40 })).toEqual([{ item: 'Kebab', count: 26 }]);
        expect(banked({ Kebab: 4, Swordfish: 40 })).toEqual([
            { item: 'Kebab', count: 4 },
            { item: 'Swordfish', count: 22 },
        ]);
    });
    test('banks a pack with no room for the worn gear before taking it off', () => {
        expect(picked(view({ free: 5 }))).toBe('unload');
        expect(picked(view({ free: 6 }))).toBe('strip');
    });
});
