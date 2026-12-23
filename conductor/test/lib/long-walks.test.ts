// long-walks: what is one trip, and where else the route stood.
import { describe, expect, test } from 'bun:test';
import { alsoAt, sameWay, type Step, trips } from '../../lib/long-walks';

type Part = Partial<Step>;
const step = (x: number, o: Part): Step => ({
    tick: 0,
    x,
    z: 3200,
    level: 0,
    leg: 'a',
    phase: 'go',
    task: 'travel',
    run: 'r',
    counter: false,
    dialog: false,
    busy: false,
    keep: undefined,
    ...o,
});
/** Two tiles a tick from `a` to `b`. */
const run = (a: number, b: number, o: Part = {}) =>
    Array.from({ length: Math.abs(b - a) / 2 }, (_, i) => step(a + Math.sign(b - a) * 2 * (i + 1), o));
const stay = (x: number, n: number, o: Part = {}) => Array.from({ length: n }, () => step(x, o));
const bank = (x: number, o: Part = {}) => stay(x, 2, { counter: true, ...o });
/** The parts one after the other, a tick each. */
const inOrder = (parts: Step[], first = 1) => parts.map((s, i) => ({ ...s, tick: first + i }));
const spans = (parts: Step[], min = 80) => trips(inOrder(parts), min).map(t => [t.from.x, t.to.x, t.ticks]);

/** Bank to bank, with `mid` halfway. */
const way = (mid: Step[]) => [...bank(3000), ...run(3000, 3100), ...mid, ...run(3100, 3200), ...bank(3200)];

describe('trips', () => {
    test('a walk split over two legs is one trip, from bank to bank', () => {
        const steps = [
            ...bank(3000),
            ...run(3000, 3100),
            ...run(3100, 3200, { leg: 'b' }),
            ...bank(3200, { leg: 'b' }),
        ];
        // the last tick of the walk stands on the bank's tile
        expect(spans(steps)).toEqual([[3000, 3200, 100]]);
        expect(trips(inOrder(steps), 80)[0]!.to.leg).toBe('b');
        expect(spans(steps, 101)).toEqual([]);
    });

    test('a door, a stile and a toll on the way do not end it; a chat of its own does', () => {
        expect(spans(way([...stay(3100, 4), ...stay(3100, 2, { busy: true })]))).toHaveLength(1);
        expect(spans(way(stay(3100, 5, { dialog: true })))).toHaveLength(1);
        expect(spans(way(stay(3100, 5, { dialog: true, task: 'talk' })))).toEqual([]);
        expect(spans(way(stay(3100, 9)))).toEqual([]);
    });

    test('a chat that carries the bot off is part of the way', () => {
        const sail = stay(3100, 5, { dialog: true, task: 'talk' });
        expect(spans([...bank(3000), ...run(3000, 3100), ...sail, ...run(3400, 3500), ...bank(3500)])).toEqual([
            [3000, 3500, 105],
        ]);
    });

    test('a ladder after a chat, or a teleport of the next run, is no journey of it', () => {
        const chat = stay(3100, 5, { dialog: true, task: 'talk' });
        const down = [...run(3100, 3200), ...bank(3200)].map(s => ({ ...s, z: 9600 }));
        expect(spans([...bank(3000), ...run(3000, 3100), ...chat, ...down])).toEqual([]);
        const cast = [...run(3400, 3500, { run: 's' }), ...bank(3500, { run: 's' })];
        expect(spans([...bank(3000), ...run(3000, 3100), ...chat, ...cast])).toEqual([]);
    });

    test('a teleport cast at a bank starts the trip there, not at the errand before', () => {
        const cast = stay(3100, 3, { run: 's', task: 'teleport' });
        const steps = [
            ...bank(3000),
            ...run(3000, 3100),
            ...bank(3100),
            ...cast,
            ...run(3400, 3500, { run: 's' }),
            ...bank(3500, { run: 's' }),
        ];
        expect(spans(steps, 40)).toEqual([
            [3000, 3100, 50],
            [3100, 3500, 50],
        ]);
    });

    test('work on the move is no trip', () => {
        expect(spans([...bank(3000), ...run(3000, 3200, { busy: true }), ...bank(3200)])).toEqual([]);
    });

    test('ticks nobody recorded cut it', () => {
        const a = inOrder([...bank(3000), ...run(3000, 3100)]);
        const b = inOrder([...run(3100, 3200), ...bank(3200)], 3_000);
        expect(trips([...a, ...b], 80)).toEqual([]);
    });

    test('a clock that went back cuts it', () => {
        const steps = [
            ...inOrder([...bank(3000), ...run(3000, 3100)], 500),
            ...inOrder([...run(3100, 3200), ...bank(3200)]),
        ];
        expect(trips(steps, 80)).toEqual([]);
    });
});

test('the other legs that stood at the end, and those that went the same way', () => {
    const steps = inOrder([
        ...bank(3200, { leg: 'early' }),
        ...run(3200, 3000, { leg: 'a' }),
        ...bank(3000),
        ...run(3000, 3200),
        ...bank(3200),
        ...run(3200, 3000, { leg: 'late' }),
        ...bank(3000, { leg: 'late' }),
    ]);
    const all = trips(steps, 80);
    expect(all.map(t => t.to.leg)).toEqual(['a', 'a', 'late']);
    expect(alsoAt(steps, all[1]!).map(a => [a.leg, a.ticks > 0])).toEqual([
        ['late', true],
        ['early', false],
    ]);
    expect(sameWay(all, all[1]!).map(t => t.to.leg)).toEqual(['late']);
});
