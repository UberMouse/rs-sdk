import { describe, expect, test } from 'bun:test';
import plan from '../../plans/fremennik-trials';

describe('fremennik-trials', () => {
    test('each of its fights runs with a maxed combat skill too', () => {
        const fights = plan.phases.filter(p => /fight|koschei-last/.test(p.name));
        expect(fights.length).toBeGreaterThanOrEqual(5);
        for (const p of fights) expect({ [p.name]: p.params }).toMatchObject({ [p.name]: { allowMaxed: true } });
    });
});
