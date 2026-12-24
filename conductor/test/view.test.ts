import { expect, test } from 'bun:test';
import { definePlan, phase } from '../lib/plan';
import waitTask from '../tasks/wait';
import { next, open, paramsOf, viewOf } from './view';
import { world } from './world';

const plan = definePlan({
    name: 'view-test',
    phases: [
        phase(waitTask, v => ({ ticks: v.level('Magic') }), { name: 'first', when: v => v.timesDone('first') === 0 }),
        phase(waitTask, { ticks: 2 }, { name: 'second', until: v => (v.bank('Coal') ?? 0) > 0 }),
        phase(waitTask, { ticks: 3 }, { name: 'third' }),
    ],
});
const at = world().levels({ Magic: 7 });

test('the next phase is the first whose when holds and whose until does not', () => {
    expect(open(plan, viewOf(plan, at))).toEqual(['first', 'second', 'third']);
    expect(next(plan, viewOf(plan, at, { ran: ['first'] }))).toBe('second');
    expect(next(plan, viewOf(plan, at, { ran: ['first'], bank: { Coal: 1 } }))).toBe('third');
});

test('a phase that failed was run and is not done', () => {
    const v = viewOf(plan, at, { failed: { first: 2 }, last: { phase: 'first', status: 'failed', reason: '' } });
    expect([v.runs('first'), v.timesDone('first'), v.lastFailed('first')]).toEqual([2, 0, true]);
});

test('what was not said has not been seen, and a phase the plan lacks is an error', () => {
    const v = viewOf(plan, at);
    expect([v.bank('Coal'), v.journalText('zanaris'), v.last, v.count('x')]).toEqual([undefined, undefined, null, 0]);
    expect(viewOf(plan, at, { bank: {} }).bank('Coal')).toBe(0);
    expect(() => viewOf(plan, at, { ran: ['frist'] })).toThrow('no phase "frist"');
});

test('paramsOf works out the params of a phase on the view', () => {
    expect(paramsOf(plan, 'first', viewOf(plan, at))).toEqual({ ticks: 7 });
    expect(paramsOf(plan, 'third', viewOf(plan, at))).toEqual({ ticks: 3 });
});
