import { describe, expect, test } from 'bun:test';
import { dice, type Late, LateLane, lateness, parseLate } from '../../local/late-clicks';

const CLICK = [7, 7];
/** A lane that has seen `ticks` ticks go by, on a clock moved by hand. */
function laneOf(late: Late, ticks = 5) {
    let now = 0;
    const out: number[][] = [];
    const lane = new LateLane(
        late,
        d => void out.push([...d]),
        () => now,
    );
    const tick = () => {
        now = Math.ceil((now + 1) / 400) * 400;
        lane.received();
    };
    for (let i = 0; i < ticks; i++) tick();
    const send = (since: number, data = CLICK) => {
        now = Math.floor(now / 400) * 400 + since;
        lane.send(new Uint8Array(data));
    };
    return { lane, out, tick, send };
}
/** How often a click 50 ms after the first of its tick is late. */
const shares = (mode: Late['mode']) => {
    const { lane, tick, send } = laneOf({ mode, share: 0.19, seed: 3 });
    let second = 0;
    for (let i = 0; i < 4000; i++) {
        tick();
        send(50);
        const before = lane.held;
        send(100);
        second += lane.held - before;
    }
    return second / 4000;
};

const ALL: Late = { mode: 'share', share: 1, seed: 1 };

describe('late clicks', () => {
    test('a held click goes out when the next tick is in, before what is sent then, in order', () => {
        const { out, tick, send } = laneOf(ALL);
        send(20, [1, 1]);
        send(40, [2, 2]);
        expect(out).toEqual([]);
        tick();
        expect(out).toEqual([
            [1, 1],
            [2, 2],
        ]);
    });

    test('a click for the middle of the tick, a keep-alive and a login are not held', () => {
        const { lane, out, send } = laneOf(ALL);
        send(200);
        send(201, [1]);
        expect(out).toHaveLength(2);
        expect([lane.clicks, lane.held]).toEqual([1, 0]);
        const login = laneOf(ALL, 1);
        login.send(20);
        expect(login.out).toHaveLength(1);
    });

    test('a keep-alive behind a held click keeps its place', () => {
        const { out, tick, send } = laneOf(ALL);
        send(20);
        send(40, [1]);
        expect(out).toEqual([]);
        tick();
        expect(out).toEqual([CLICK, [1]]);
    });

    test.each(['share', 'line'] as const)('%s: about that share of prompt clicks, the same ones for a seed', mode => {
        const heldOf = (seed: number) => {
            const { lane, tick, send } = laneOf({ mode, share: 0.19, seed });
            const held: number[] = [];
            for (let i = 0; i < 4000; i++) {
                tick();
                const before = lane.held;
                send(20);
                if (lane.held > before) held.push(i);
            }
            return held;
        };
        const one = heldOf(1);
        expect(one.length / 4000).toBeCloseTo(0.19, 1);
        expect(heldOf(1)).toEqual(one);
        expect(heldOf(2)).not.toEqual(one);
    });

    test('line: a second click of the tick, 50 ms on, is late far more often; share: as often as the first', () => {
        expect(shares('line')).toBeGreaterThan(0.6);
        expect(shares('share')).toBeLessThan(0.25);
    });

    test('the lateness table and the spec', () => {
        expect([lateness(0), lateness(0.5), lateness(1)]).toEqual([-57, -1, 282]);
        expect(parseLate('line:0.19:7')).toEqual({ mode: 'line', share: 0.19, seed: 7 });
        expect(() => parseLate('0.19')).toThrow('share|line');
        const roll = dice(5);
        expect(roll()).not.toBe(roll());
    });
});
