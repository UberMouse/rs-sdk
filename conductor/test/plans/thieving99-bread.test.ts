// thieving99 buys the bread Merlin's Crystal and Death Plateau need, just before the restock that banks it.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import thieving99 from '../../plans/thieving99';
import { type World, world } from '../world';

const noJournal = { text: () => null, age: () => null };
const view = (w: World, bank: Record<string, number> | null, robbed = false) =>
    planView(w.build(), {
        def: thieving99,
        summaries: new Map(thieving99.phases.map(p => [p.name, { runs: 0 }])),
        last: null,
        bank: bank && new Map(Object.entries(bank)),
        thefts: { robbed: () => robbed },
        journal: noJournal as never,
        slayer: undefined,
    });
const pick = (w: World, bank: Record<string, number> | null, robbed = false) => {
    const v = view(w, bank, robbed);
    return thieving99.phases.find(p => !p.when || p.when(v))?.name;
};
// Out of fish beside the knights.
const out = () =>
    world()
        .player({ at: { x: 2659, z: 3308 } })
        .skill('Thieving', 70)
        .inv('Coins', 500);
const buys = (bank: Record<string, number>) =>
    (thieving99.phases.find(p => p.name === 'buy-bread')!.params as (v: unknown) => { buy: unknown })(view(out(), bank))
        .buy;

describe('thieving99 bread', () => {
    test('out of fish it buys what the bank is short of 11, then restocks', () => {
        expect(pick(out(), {})).toBe('buy-bread');
        expect(buys({ Bread: 10 })).toEqual([{ item: 'Bread', count: 1, minCount: 1 }]);
        expect(pick(out(), { Bread: 11 })).toBe('restock-ard');
        expect(pick(out(), {}, true)).toBe('restock-ard');
    });

    test('with bread just bought in the pack it goes to the bank, not back to the empty stall', () => {
        expect(pick(out().inv('Bread', 10, { id: 2309 }), {})).toBe('restock-ard');
    });

    test('at the goal, with fish left, the last loaf is bought before the coins are banked', () => {
        const done = world()
            .player({ at: { x: 2659, z: 3308 } })
            .skill('Thieving', 99)
            .inv('Coins', 60_000)
            .inv('Trout', 1, { id: 333 });
        expect(pick(done, { Bread: 10 })).toBe('buy-bread');
        expect(pick(done, { Bread: 11 })).toBe('bank-coins');
    });

    test('before the bank has been seen, or with too few coins, it only restocks', () => {
        expect(pick(out(), null)).toBe('restock-ard');
        expect(
            pick(
                world()
                    .player({ at: { x: 2659, z: 3308 } })
                    .skill('Thieving', 70),
                {},
            ),
        ).toBe('restock-ard');
    });
});
