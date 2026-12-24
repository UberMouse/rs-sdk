// shantay-shopping: the passes are a wish, the Knife and the Hammer are not.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan, { shantayDone } from '../../plans/shantay-shopping';
import { xpForLevel } from '../../lib/xp';

const view = (owned: Record<string, number>, bought = 0, smithing = 15): PlanView =>
    ({
        inv: (n: string) => owned[n] ?? 0,
        held: (n: string) => owned[n] ?? 0,
        bank: (n: string) => (n === 'Coins' ? 1_000 : 0),
        coins: 1_000,
        free: 20,
        level: () => smithing,
        quest: () => 'started',
        runs: (n: string) => (n === 'kit' ? 1 : 0),
        timesDone: () => bought,
        state: { skills: [{ name: 'Smithing', experience: xpForLevel(smithing) }], inventory: [], equipment: [] },
        x: 3304,
        z: 3123,
        floor: 0,
        count: () => 0,
    }) as unknown as PlanView;
const chosen = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v));
const asks = (v: PlanView) =>
    (chosen(v)!.params as (v: PlanView) => { buy: { item: string; count: number; minCount?: number }[] })(v).buy;
const TOOLS = { Knife: 1, Hammer: 1 };

describe('shantay-shopping', () => {
    test('asks for the passes still short, taking what there is', () => {
        expect(asks(view({ ...TOOLS, 'Shantay pass': 5 }))).toEqual([{ item: 'Shantay pass', count: 15, minCount: 0 }]);
    });
    test('asks once for the passes, and again for a tool it still lacks', () => {
        expect(plan.until!(view(TOOLS, 1))).toBe(true);
        expect(plan.until!(view(TOOLS))).toBe(false);
        // Shantay had no bars either: they are not asked for again and again
        expect(plan.until!(view(TOOLS, 1, 1))).toBe(true);
        expect(asks(view({ Knife: 1 }, 1)).map(b => b.item)).toEqual(['Hammer']);
    });
    test('is done with every pass, and enough for the route without any', () => {
        expect(shantayDone(view({ ...TOOLS, 'Shantay pass': 20 }))).toBe(true);
        expect(shantayDone(view(TOOLS))).toBe(false);
        expect(shantayDone(view(TOOLS), 0)).toBe(true);
        expect(shantayDone(view({ Knife: 1 }), 0)).toBe(false);
    });
});
