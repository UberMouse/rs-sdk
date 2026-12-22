// knights-99 eats what the Baker sells: when it buys, and that a loaf left over does not keep it standing hurt.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/knights-99';
import { type World, world } from '../world';

const view = (w: World, last: string | null = null) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map([['stash', { runs: 1 }]]) as never,
        last: last as never,
        bank: null,
        journal: { text: () => null, age: () => null } as never,
        slayer: undefined,
    });
const pick = (w: World) => plan.phases.find(p => !p.when || p.when(view(w)))?.name;
const market = world()
    .player({ at: { x: 2659, z: 3308 } })
    .skill('Thieving', 70)
    .inv('Coins', 1000, { id: 995 });
/** Beside the knights with one loaf left. */
const hurt = (hp: number) => view(market.inv('Bread', 1, { id: 2309 }).player({ hp, maxHp: 31 }));

describe('knights-99', () => {
    test('buys food with one loaf or none left, and not without the coins', () => {
        expect(pick(market)).toBe('buy-food');
        expect(pick(market.inv('Bread', 1, { id: 2309 }))).toBe('buy-food');
        expect(pick(market.inv('Bread', 2, { id: 2309 }))).toBe('knights');
        expect(pick(market.inv('Coins', 10, { id: 995 }))).toBe('knights');
    });

    test('leaves the knights hurt with a loaf left, and not while unhurt', () => {
        const knights = plan.phases.find(p => p.name === 'knights')!;
        expect(knights.until!(hurt(16))).toBe(true);
        expect(knights.until!(hurt(31))).toBe(false);
    });

    test('runs the knights again after an eat that a stun discarded failed the run', () => {
        expect(plan.phases.find(p => p.name === 'knights')).toMatchObject({ onFail: 'retry', maxFails: 5 });
    });
});
