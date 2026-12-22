import { describe, expect, test } from 'bun:test';
import { delayTicks, stateLag } from '../../lib/state-lag';
import { world } from '../world';

const late = world().build();
const whole = { ...late, tickEnd: true as const };
/** Ticks after the change that the server reads a send made once `delayTicks` is over. */
const readAt = (n: number, s: typeof late) => stateLag(s) + delayTicks(s, n) + 1;

describe('state lag', () => {
    test('a state is a tick late unless the client says it published the whole tick', () => {
        expect(stateLag(late)).toBe(1);
        expect(stateLag(whole)).toBe(0);
    });

    // A change on server tick T with p_delay(n) behind it: the first packets taken are those read on T+n+2.
    test('the send after a script delay lands on the first tick the server takes it, in both modes', () => {
        for (const n of [0, 1, 2, 3]) for (const s of [late, whole]) expect(readAt(n, s)).toBe(n + 2);
    });
});
