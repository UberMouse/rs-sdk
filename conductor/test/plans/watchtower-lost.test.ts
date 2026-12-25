// Every state a run of Watchtower comes through, and from each: every item lost, or left in the bank.
import { describe, expect, test } from 'bun:test';
import { eachLost, restarted, stuckFrom } from './paper-quest';
import { stuck, watchtower, whole } from './watchtower-paper';

describe('watchtower from every state of a run', () => {
    // in halves, for the time limit
    test.each([0, 1])(
        'each item lost, half %i',
        half =>
            expect(
                stuckFrom(
                    watchtower,
                    whole.states.filter((_, i) => i % 2 === half),
                    w => eachLost(watchtower, w, /^swordfish/),
                ),
            ).toEqual([]),
        60_000,
    );
    test(
        'each item in the bank',
        () =>
            expect(
                stuck(w =>
                    // the bank is a walk away, and what is put off is put off out in the open
                    w.at[1] > 9000 || (w.at[2] ?? 0) > 0
                        ? []
                        : [...new Set(w.pack)].map(i => {
                              const next = restarted(watchtower, w);
                              next.at = [2612, 3092, 0];
                              next.bits.foe = '';
                              next.bits.banked = next.pack.filter(e => e === i);
                              next.pack = next.pack.filter(e => e !== i);
                              return next;
                          }),
                ),
            ).toEqual([]),
        60_000,
    );
    test(
        'the whole pack in the bank',
        () =>
            expect(
                stuck(w => {
                    const next = restarted(watchtower, w);
                    next.at = [2612, 3092, 0];
                    next.bits.foe = '';
                    next.bits.banked = next.pack;
                    next.pack = [];
                    return [next];
                }),
            ).toEqual([]),
        60_000,
    );
});
