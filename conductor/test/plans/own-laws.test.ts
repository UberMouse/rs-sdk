// own-laws: when it ends, and that it never casts away the runes its law trips need.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { routeView } from '../../lib/route-view';
import { xpForLevel } from '../../lib/xp';
import plan from '../../plans/own-laws';
import { type World, world } from '../world';

const AUBURY = { x: 3253, z: 3402 };
const BANK = {
    'Body talisman': 1,
    'Law talisman': 1,
    'Law rune': 40,
    'Fire rune': 30,
    'Air rune': 100,
    'Water rune': 100,
};
const account = (runecraft: number) =>
    world()
        .player({ at: AUBURY })
        .skill('Herblore', 46, xpForLevel(46))
        .skill('Slayer', 1, 0)
        .skill('Attack', 60, xpForLevel(60))
        .skill('Mining', 60, xpForLevel(60))
        .skill('Runecraft', runecraft, xpForLevel(runecraft))
        .equipment({ name: 'Rune pickaxe', id: 1275 });
const seen = (w: World, bank: Record<string, number>): PlanView => ({
    ...routeView(w.build(), new Map(Object.entries(bank))),
    runs: () => 1,
});
const first = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;

const noTrip = plan.deadEnds!['no-law-trip']!;
/** The phases that can be played. */
const open = (v: PlanView) => plan.phases.filter(p => !p.when || p.when(v)).length;

/** On a law trip with one Law rune. */
const laden = (at: { x: number; z: number }, essence = 24) =>
    account(60)
        .player({ at })
        .inv('Rune essence', essence, { id: 1436 })
        .inv('Law rune', 1, { id: 563 })
        .inv('Water rune', 1, { id: 555 });

/** Past the mine's portal with all but some Air for both casts in the pack, and no record of the bank. */
const pastPortalUnseen = (air: number) => {
    const w = laden(AUBURY, 20)
        .inv('Fire rune', 1, { id: 554 })
        .inv('Law talisman', 1, { id: 1458 })
        .inv('Air rune', air, { id: 556 });
    return first({ ...routeView(w.build(), null), runs: () => 1 });
};

describe('own-laws', () => {
    test('out of work once a law trip has lost one of its runes, at a dead end of its own', () => {
        expect([noTrip(seen(account(60), BANK)), open(seen(account(60), BANK)) > 0]).toEqual([false, true]);
        for (const [level, gone] of [
            [60, 'Fire rune'],
            [60, 'Water rune'],
            [60, 'Air rune'],
            [1, 'Fire rune'],
        ] as const) {
            const v = seen(account(level), { ...BANK, [gone]: 0 });
            expect([level, gone, noTrip(v), open(v)]).toEqual([level, gone, true, 0]);
            // and the task of a phase under way ends for it
            expect(plan.phases.find(p => p.name === 'body')!.until!(v)).toBe(true);
        }
        // the air altar makes them
        expect(noTrip(seen(account(1), { ...BANK, 'Air rune': 0 }))).toBe(false);
    });

    test('not in the middle of a trip, nor while a bank is open and the runes are on their way', () => {
        const none = { ...BANK, 'Fire rune': 0 };
        expect(noTrip(seen(account(60).inv('Rune essence', 25, { id: 1436 }), none))).toBe(false);
        expect(noTrip(seen(account(60).bank([]), none))).toBe(false);
    });

    describe('a law trip with a Law but too little Air for both casts goes on foot, and never casts', () => {
        const MINE = { x: 2907, z: 4836 };
        const left = { 'Law talisman': 1, 'Fire rune': 30, 'Water rune': 9, 'Body talisman': 1 };
        const on = (at: { x: number; z: number }, air: number, essence?: number) =>
            first(seen(laden(at, essence).inv('Air rune', air, { id: 556 }), left));

        test.each([3, 4, 5])('%i Air', air => {
            // out by the portal with a full pack, else it mines on
            expect(on(MINE, air, 25)).toBe('foot-leave');
            expect(on(MINE, air, 5)).toBe('foot-mine');
            // past the portal, a restart there included
            expect(on(AUBURY, air)).toBe('foot-ship');
            // on the way to the ship its own loop goes on
            expect(on({ x: 3012, z: 3358 }, air)).toBe('law');
        });
        test('the bank not seen yet: only what the pack holds counts', () => {
            expect([5, 6].map(pastPortalUnseen)).toEqual(['foot-ship', 'law']);
        });
        test('6 Air pay both', () => {
            expect(on(MINE, 6, 25)).toBe('law');
            expect(on(AUBURY, 6)).toBe('law');
        });
    });

    test('below the Law altar a body trip casts only runes the law trips do not need', () => {
        const kit = account(40)
            .inv('Body talisman', 1, { id: 1446 })
            .inv('Law rune', 9, { id: 563 })
            .inv('Water rune', 9, { id: 555 })
            .inv('Air rune', 9, { id: 556 });
        expect(first(seen(kit, BANK))).toBe('body');
        // Air for the law trips alone: the trip on foot, with the runes in the pack
        const saving = { ...BANK, 'Air rune': 30 };
        expect(first(seen(kit, saving))).toBe('foot-enter');
        const mine = kit.player({ at: { x: 2907, z: 4836 } });
        expect([first(seen(mine, BANK)), first(seen(mine, saving))]).toEqual(['body', 'foot-mine']);
        // a loop of casts under way ends once it comes to that
        const { until } = plan.phases.find(p => p.name === 'body')!;
        expect([until!(seen(kit, BANK)), until!(seen(kit, saving))]).toEqual([false, true]);
    });
});
