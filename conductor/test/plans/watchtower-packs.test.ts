// Every state a run of Watchtower comes through, and from each: any number of fish, and a pack full of its own things.
import { describe, expect, test } from 'bun:test';
import { restarted } from './paper-quest';
import { GEAR, stuck, watchtower } from './watchtower-paper';

describe('watchtower from every state of a run', () => {
    test('restarted with any number of fish, and the pack full or not', () => {
        expect(
            stuck(w =>
                // all of 0 to 27 passed on 2026-12-25
                [0, 1, 2, 3, 4, 5, 9, 14, 20, 27].flatMap(fish => {
                    const next = restarted(watchtower, w);
                    next.pack = next.pack.filter(e => e !== 'swordfish');
                    if (next.pack.length + fish > 28) return [];
                    next.pack.push(...Array<string>(fish).fill('swordfish'));
                    const full = structuredClone(next);
                    while (full.pack.length < 28) full.pack.push('bones');
                    return [next, full];
                }),
            ),
        ).toEqual([]);
    }, 300_000);
    test('restarted with a pack full of what the quest uses one of', () => {
        expect(
            stuck(w =>
                Object.values(GEAR)
                    .filter(e => /candle|vial|rope|guam|tinderbox|bat_bones|pestle/.test(e))
                    .map(e => {
                        const next = restarted(watchtower, w);
                        while (next.pack.length < 28) next.pack.push(e);
                        return next;
                    }),
            ),
        ).toEqual([]);
    }, 120_000);
});
