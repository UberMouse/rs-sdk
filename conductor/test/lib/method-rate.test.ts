import { describe, expect, test } from 'bun:test';
import { methodRateOf, startRateOf } from '../../lib/method-rate';

const start = (extra: Record<string, unknown>) => [{ type: 'start', ...extra }];

describe('startRateOf', () => {
    test('a start event with rateSkill Prayer is held to the method measured Prayer rate', () => {
        const r = startRateOf(start({ method: 'baby-blue-dragons-taverley', rateSkill: 'Prayer' }));
        expect(r.methodRate).toMatchObject({ skill: 'Prayer', xpPerHour: 122134 });
    });
    test('without rateSkill the method own skill is used', () => {
        const r = startRateOf(start({ method: 'baby-blue-dragons-taverley' }));
        expect(r).toEqual({});
        expect(methodRateOf('baby-blue-dragons-taverley')).toBeUndefined();
    });
    test('no method gives no rate', () => {
        expect(startRateOf(start({}))).toEqual({});
    });
});
