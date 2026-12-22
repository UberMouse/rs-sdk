// druidic-ritual: a crowded pack left by an earlier quest is banked before anything else.
import { describe, expect, test } from 'bun:test';
import { planParams, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/druidic-ritual';
import { type World, world } from '../world';

const noJournal = { text: () => null, age: () => null };
const viewOf = (w: World) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
        last: null,
        bank: null,
        journal: noJournal as never,
        slayer: undefined,
    });
const picks = (v: PlanView) => plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
const fed = world().inv('Swordfish', 3, { id: 373 });

describe('druidic-ritual: a crowded pack', () => {
    test('leftover essence filling the pack is banked first, keeping what the quest uses', () => {
        expect(picks(viewOf(fed.inv('Rune essence', 23, { id: 1436 })))).toBe('bank-junk');
        const i = plan.phases.findIndex(p => p.name === 'bank-junk');
        expect(planParams(plan).phases[i]?.params).toMatchObject({
            depositAllExcept: expect.arrayContaining(['Swordfish', 'Raw beef', 'Coins']),
        });
    });

    test('a pack with room is left alone, as is a crowded pack of food', () => {
        expect(picks(viewOf(fed.inv('Rune essence', 5, { id: 1436 })))).toBe('chicken');
        expect(picks(viewOf(world().inv('Swordfish', 26, { id: 373 })))).toBe('chicken');
    });
});
