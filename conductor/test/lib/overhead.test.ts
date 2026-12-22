import { describe, expect, test } from 'bun:test';
import { MOVED, overhead, type OverheadRun, SENT, XP } from '../../lib/overhead';

let n = 0;
const run = (from: number, shows: number[], more: Partial<OverheadRun> = {}): OverheadRun => ({
    id: `run-${++n}`,
    task: 'woodcutting',
    pid: 1,
    plan: { id: 'p1', phase: 'chop', leg: 'wood' },
    status: 'done',
    reason: 'ok',
    xpGained: 25,
    from,
    to: from + shows.length - 1,
    shows,
    ...more,
});
const split = (runs: OverheadRun[]) => Object.fromEntries(overhead(runs).classes.map(c => [c.class, c.ticks]));

describe('overhead', () => {
    test('work ticks that show nothing are told apart', () => {
        expect(split([run(0, [SENT, 0, 0, XP, XP, SENT])])).toEqual({ still: 2, work: 3 });
    });

    test('the ticks between two runs: a phase, a leg, a process', () => {
        const r = overhead([
            run(0, [XP, XP]),
            run(3, [XP, XP], { plan: { id: 'p1', phase: 'next', leg: 'wood' } }),
            run(8, [XP, XP], { plan: { id: 'p2', phase: 'mine', leg: 'ore' }, reason: 'no pickaxe' }),
            run(30, [XP, XP], { plan: { id: 'p3', phase: 'mine', leg: 'ore' }, pid: 2 }),
        ]);
        expect(r.losses.map(l => [l.class, l.ticks, l.leg, l.why])).toEqual([
            ['process-gap', 21, 'ore', 'after: no pickaxe'],
            ['leg-change', 4, 'ore', 'wood -> ore'],
            ['phase-change', 2, 'wood', 'chop -> next'],
        ]);
        expect(r.total).toBe(31);
        expect(r.legs.map(l => [l.leg, l.ticks])).toEqual([
            ['wood', 4],
            ['ore', 27],
        ]);
    });

    test('a clock that went back is no gap', () => {
        expect(split([run(1000, [XP, XP]), run(5, [XP, XP], { pid: 2 })])).toEqual({ work: 2 });
    });

    test('bank and shop runs are split into the walk and the rest', () => {
        const shows = [MOVED, MOVED, SENT, 0, 0];
        expect(split([run(0, shows, { task: 'bank' })])).toEqual({ 'bank-walk': 2, 'bank-booth': 2 });
        expect(split([run(0, shows, { task: 'shop' })])).toEqual({ 'shop-walk': 2, 'shop-trade': 2 });
    });

    test('a run that failed with no XP is lost whole; one that gained some, or was killed, is not', () => {
        const failed = { status: 'failed', reason: 'pack full' };
        expect(split([run(0, [XP, XP], { ...failed, xpGained: 0 })])).toEqual({ 'failed-run': 1 });
        expect(split([run(0, [XP, XP], failed)])).toEqual({ work: 1 });
        expect(split([run(0, [XP, XP], { status: 'error', xpGained: 0, reason: 'killed by SIGINT' })])).toEqual({
            work: 1,
        });
    });

    test("a task by itself is the route's bank open in a process that ran legs, else a hand run", () => {
        const alone = { plan: null, task: 'bank' };
        expect(split([run(0, [0, 0, 0], alone), run(2, [XP, XP])])).toEqual({ 'route-bank-read': 2, work: 1 });
        expect(split([run(0, [0, 0, 0], { ...alone, pid: 9 }), run(2, [XP, XP])])).toEqual({ 'hand-run': 2, work: 1 });
    });
});
