// The bone-yard-prayer plan's way out of the swamp: the worn gear needs pack room before it comes off.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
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
    test('banks a pack with no room for the worn gear before taking it off', () => {
        expect(picked(view({ free: 5 }))).toBe('unload');
        expect(picked(view({ free: 6 }))).toBe('strip');
    });
});
