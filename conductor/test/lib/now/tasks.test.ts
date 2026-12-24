import { describe, expect, test } from 'bun:test';
import { taskNames } from '../../../lib/catalog';
import { nameOf, shoppingOf, TASK_ROWS } from '../../../lib/now/tasks';

test('every task of the catalog says in words what it does', () => {
    expect(taskNames().filter(n => !TASK_ROWS[n])).toEqual([]);
});

describe('nameOf', () => {
    test.each([
        ['^Ted Rehnison$', 'Ted Rehnison'],
        ['^Altar( of Guthix)?$', 'Altar'],
        ['^(Manta ray|Shark)$', 'Manta ray'],
        [{ item: '^Rope$', count: 2 }, 'Rope'],
        [{ item: { best: 'axe' } }, 'best axe'],
        [undefined, ''],
    ])('%j', (from, to) => expect(nameOf(from)).toBe(to));
});

const log = (t: number, msg: string) => ({ t, type: 'log', msg });

test('a shop visit: what is got counts, an emptied shelf waits, a refill ends the wait', () => {
    const phase = {
        name: 'shop',
        runId: 'r',
        open: true,
        task: 'shop',
        params: { buy: [{ item: 'Vial', count: 10 }] },
        startTick: 0,
        startedAt: 0,
        events: [
            log(1, 'bought Vial: Bought Vial x4; coins 9 -> 5'),
            log(2, 'bought Vial: Vial is out of stock; coins 5 -> 5'),
            log(3, 'waiting up to 100 ticks for Vial'),
        ],
    };
    expect(shoppingOf(phase, 400)).toEqual({
        wanted: [{ item: 'Vial', want: 10, got: 4 }],
        empty: ['Vial'],
        waitsTill: 40_003,
    });
    phase.events.push(log(4, 'bought Vial: Bought Vial x6; coins 5 -> 0'));
    expect(shoppingOf(phase, 400)).toMatchObject({ wanted: [{ got: 10 }], empty: [], waitsTill: null });
});
