import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/shilo-village';
import { world } from '../world';

type Reading = { runs: number; statuses?: { done?: number; failed?: number } };

/** Whether the scroll may be read outside the temple, after readings that ended so. */
const picked = (reading: Reading) => {
    const summaries = new Map<string, Reading>(plan.phases.map(p => [p.name, { runs: 0 }]));
    summaries.set('leave-bank', { runs: 1, statuses: { done: 1 } }).set('read-crumpled', reading);
    const state = world()
        .player({ at: { x: 2921, z: 2997 } })
        .quests({ zombiequeen: 'started' })
        .inv('Crumpled scroll', 1, { id: 608 });
    const v: PlanView = planView(state.build(), {
        def: plan,
        summaries,
        last: null,
        bank: null,
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
    });
    return plan.phases.find(p => p.name === 'read-crumpled')!.when!(v);
};

describe('shilo-village', () => {
    // Undead Ones hit the bot at the gallows: eating closes the question, and no other phase applies there.
    test('a search of the gallows that lost its question is made again', () => {
        expect(plan.phases.find(p => p.name === 'gallows')).toMatchObject({ onFail: 'retry', maxFails: 5 });
    });

    test('a scroll whose reading was cut short is read again, one read to the end is not', () => {
        expect(picked({ runs: 0 })).toBe(true);
        expect(picked({ runs: 1, statuses: { failed: 1 } })).toBe(true);
        expect(picked({ runs: 1, statuses: { done: 1 } })).toBe(false);
    });

    test('the bot steps back from the dolmen after each touch, before it touches it again', () => {
        const names = plan.phases.map(p => p.name);
        expect(names.indexOf('dolmen-back')).toBe(names.indexOf('dolmen') - 1);
        expect(names.indexOf('nazastarool')).toBeLessThan(names.indexOf('dolmen-back'));
    });
});
