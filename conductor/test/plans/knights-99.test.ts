// knights-99 eats what the Baker sells: when it buys, and that a loaf left over does not keep it standing hurt.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/knights-99';
import { type World, world } from '../world';

const view = (w: World, last: string | null = null) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map([['stash', { runs: 1 }]]) as never,
        last: (last === null ? null : { phase: last, status: 'done', reason: '' }) as never,
        bank: null,
        journal: { text: () => null, age: () => null } as never,
        slayer: undefined,
    });
const pick = (w: World, last: string | null = null) => plan.phases.find(p => !p.when || p.when(view(w, last)))?.name;
const market = world()
    .player({ at: { x: 2659, z: 3308 } })
    .skill('Thieving', 70)
    .inv('Coins', 1000, { id: 995 });
const cakes = (w: World, n: number) => w.inv('Cake', n, { id: 1891 });
const paramsOf = (name: string) => plan.phases.find(p => p.name === name)!.params;
/** Beside the knights with one loaf left. */
const hurt = (hp: number) => view(market.inv('Bread', 1, { id: 2309 }).player({ hp, maxHp: 31 }));

describe('knights-99', () => {
    test('buys food with one loaf or none left, and not without the coins', () => {
        expect(pick(market)).toBe('buy-food');
        expect(pick(market.inv('Bread', 1, { id: 2309 }))).toBe('buy-food');
        expect(pick(market.inv('Bread', 2, { id: 2309 }))).toBe('knights');
        expect(pick(market.inv('Coins', 10, { id: 995 }))).toBe('to-stall');
    });

    test('leaves the knights hurt with a loaf left, and not while unhurt', () => {
        const knights = plan.phases.find(p => p.name === 'knights')!;
        expect(knights.until!(hurt(16))).toBe(true);
        expect(knights.until!(hurt(31))).toBe(false);
    });

    test('runs the knights again after an eat that a stun discarded failed the run', () => {
        expect(plan.phases.find(p => p.name === 'knights')).toMatchObject({ onFail: 'retry', maxFails: 5 });
    });

    // Public server, 2026-12-23: Bread, Cake and Chocolate slice all at 0, and the leg ended with nothing to do.
    describe('at a Baker with empty shelves', () => {
        const atStall = market.player({ at: { x: 2669, z: 3310 } });
        const full = atStall.loc("Baker's stall", 2667, 3310, { options: ['Steal from'] });

        test('asks for each kind, whatever the ones before it brought', () => {
            const buy = (plan.phases.find(p => p.name === 'buy-food')!.params as { buy: { minCount: number }[] }).buy;
            expect(buy.map(b => b.minCount)).toEqual([0, 0, 0]);
        });

        test('goes to the stall after a visit that brought little, and to the knights after a good one', () => {
            expect(pick(market, 'buy-food')).toBe('to-stall');
            expect(pick(cakes(market, 3), 'buy-food')).toBe('to-stall');
            expect(pick(cakes(market, 8), 'buy-food')).toBe('knights');
        });

        test('steals until it has a trip of food, and waits while the stall is empty', () => {
            expect(pick(full)).toBe('steal');
            expect(pick(cakes(full, 11))).toBe('steal');
            expect(pick(cakes(full, 12))).toBe('knights');
            expect(pick(atStall)).toBe('refill');
            const refill = plan.phases.find(p => p.name === 'refill')!;
            expect([refill.until!(view(atStall)), refill.until!(view(full))]).toEqual([false, true]);
        });

        test('below half its Hitpoints with nothing to eat goes straight to the stall and does not stand there', () => {
            const hungry = { hp: 15, maxHp: 31 };
            expect(pick(market.player(hungry))).toBe('to-stall');
            expect(pick(atStall.player(hungry))).toBe('steal');
            expect(paramsOf('to-stall')).toMatchObject({ flee: true });
            expect(paramsOf('steal')).toMatchObject({ escape: true });
        });

        test('asks the Baker first after knights that ended at the stall', () => {
            expect(pick(full, 'knights')).toBe('buy-food');
            expect(pick(full, 'steal')).toBe('steal');
            expect(pick(atStall, 'steal')).toBe('refill');
        });

        test('steals nothing at low Hitpoints with nothing to eat', () => {
            expect(pick(full.player({ hp: 9, maxHp: 31 }))).toBe('rest');
            expect(pick(cakes(full.player({ hp: 9, maxHp: 31 }), 1))).toBe('steal');
        });
    });
});
