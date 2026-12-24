import { expect, test } from 'bun:test';
import type { PlanDef } from '../../lib/plan';
import { few } from '../../plans/lib/few';
import { topUp } from '../../plans/lib/phases';
import { viewOf } from '../view';
import { world } from '../world';

const holding = (items: Record<string, number>) =>
    viewOf({ phases: [] } as unknown as PlanDef, world().pack(items).build());

test('what fits its number stays, a stack being one slot', () => {
    expect(few(holding({ Coins: 3000, Swordfish: 1 }), ['Coins', 'Swordfish', 'Rope'])).toEqual({
        keep: ['Coins', 'Swordfish', 'Rope'],
        take: [],
    });
});
test('of what is too much all goes in and the right number comes out, before the rest', () => {
    expect(few(holding({ Swordfish: 3 }), ['Swordfish', 'Rope'], {}, [topUp('Coins', 5)])).toEqual({
        keep: ['Rope'],
        take: [topUp('Swordfish', 1), topUp('Coins', 5)],
    });
    expect(few(holding({ Swordfish: 3 }), ['Swordfish'], { Swordfish: 3 }).keep).toEqual(['Swordfish']);
});
