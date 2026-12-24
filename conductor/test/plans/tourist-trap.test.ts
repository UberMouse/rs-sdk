// The tent of The Tourist Trap: the experimental anvil shows its result some ten ticks after the answer.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/tourist-trap';
import { world } from '../world';

const last = (phase: string) => ({ phase, status: 'done' }) as unknown as NonNullable<PlanView['last']>;

/** The phase picked in the tent with the plans and `bars` Bronze bars held, after `phase` ended. */
function pick(phase: string, bars: number) {
    const w = world()
        .player({ at: { x: 3171, z: 3047 } })
        .quests({ desertrescue: 'started' })
        .inv('Technical plans', 1, { id: 1850 })
        .inv('Bronze bar', bars, { id: 2349 });
    const v = planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
        last: last(phase),
        bank: null,
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
    });
    return plan.phases.find(p => !p.when || p.when(v))?.name;
}

describe('tourist-trap: the experimental anvil', () => {
    test('after a try it walks off, spare bars held or not, and never uses the anvil again at once', () => {
        for (const bars of [0, 1, 2, 3]) expect(pick('anvil', bars)).toBe('off-anvil');
    });

    test('off the anvil with no tip and a bar left it tries again', () => {
        expect(pick('off-anvil', 2)).toBe('anvil');
        expect(pick('tent-guard', 3)).toBe('anvil');
    });
});
