import { describe, expect, test } from 'bun:test';
import type { GuardOutcome } from '../../core/interpret';
import type { Op } from '../../core/op';
import { FLICK_PERIOD_TICKS, FLICK_SETTLE_TICKS, flickInFlight, prayerFlickGuard } from '../../lib/prayer-flick';
import type { GuardRun } from '../../lib/interrupts';
import { world } from '../world';

const MELEE = 14;
const ULTIMATE = 10;
const INCREDIBLE = 11;
const withPrayers = (tick: number, on: number[]) => {
    const s = world().tick(tick).build();
    return { ...s, prayers: { ...s.prayers, activePrayers: Array.from({ length: 15 }, (_, i) => on.includes(i)) } };
};
const withPrayer = (tick: number, on = true) => withPrayers(tick, on ? [MELEE] : []);
const run = {} as GuardRun;

/** Runs the guard's op for a state, as the engine does, with every send succeeding. */
const fire = (g: ReturnType<typeof prayerFlickGuard>, s: ReturnType<typeof withPrayer>) => {
    const sent: string[] = [];
    const op = g.run(s, run, g.episode()) as Op<GuardOutcome>;
    for (let r = op.next(); !r.done; r = op.next({ success: true, message: 'ok' })) {
        if (r.value.type === 'send' && r.value.action.type === 'togglePrayer') sent.push(r.value.action.reason);
    }
    return sent;
};

describe('prayerFlickGuard', () => {
    test('fires once the period has passed since the last flick, whatever tick that lands on', () => {
        const g = prayerFlickGuard('Protect from Melee', {});
        const fired: number[] = [];
        // Tick 3 is missed (no state): the next flick comes on tick 4, not tick 6.
        for (const t of [0, 1, 2, 4, 5, 6, 7]) {
            if (!g.when(withPrayer(t), run)) continue;
            fired.push(t);
            fire(g, withPrayer(t));
        }
        expect(fired).toEqual([0, 4, 7]);
        expect(FLICK_PERIOD_TICKS).toBe(3);
    });

    test('never fires with the prayer off', () => {
        const g = prayerFlickGuard('Protect from Melee', {});
        expect([0, 3, 6].some(t => g.when(withPrayer(t, false), run))).toBe(false);
    });

    test('leaves an open dialog, interface, bank or shop alone: a prayer click would close it', () => {
        const g = prayerFlickGuard('Protect from Melee', {});
        const open = (patch: object) => ({ ...withPrayer(3), ...patch });
        expect(g.when(open({ dialog: { ...withPrayer(3).dialog, isOpen: true } }), run)).toBe(false);
        expect(g.when(open({ interface: { ...withPrayer(3).interface, isOpen: true } }), run)).toBe(false);
        expect(g.when(open({ bank: { ...withPrayer(3).bank, isOpen: true } }), run)).toBe(false);
        expect(g.when(open({ shop: { ...withPrayer(3).shop, isOpen: true } }), run)).toBe(false);
    });

    test('sends an off and an on in one tick, and holds off for the rest of that tick', () => {
        const g = prayerFlickGuard('Protect from Melee', {});
        const s = withPrayer(3);
        expect(g.when(s, run)).toBe(true);
        expect(fire(g, s)).toEqual(['Protect from Melee flick off', 'Protect from Melee flick on']);
        expect(g.when(s, run)).toBe(false);
        expect(g.when(withPrayer(5), run)).toBe(false);
        expect(g.when(withPrayer(6), run)).toBe(true);
    });

    test('a set is switched all off and then all on in one tick, only those on now', () => {
        const names = ['Protect from Melee', 'Ultimate Strength', 'Incredible Reflexes'];
        const g = prayerFlickGuard(names, {});
        expect(fire(g, withPrayers(3, [MELEE, ULTIMATE, INCREDIBLE]))).toEqual([
            'Protect from Melee flick off',
            'Ultimate Strength flick off',
            'Incredible Reflexes flick off',
            'Protect from Melee flick on',
            'Ultimate Strength flick on',
            'Incredible Reflexes flick on',
        ]);
        // One still to be turned on by the task: a toggle of it would turn it on, so it is left out.
        expect(fire(prayerFlickGuard(names, {}), withPrayers(3, [MELEE, ULTIMATE]))).toEqual([
            'Protect from Melee flick off',
            'Ultimate Strength flick off',
            'Protect from Melee flick on',
            'Ultimate Strength flick on',
        ]);
    });

    test('the protection is clicked first whatever order the set is listed in, the rest keep theirs', () => {
        const names = ['Ultimate Strength', 'Incredible Reflexes', 'Protect from Melee'];
        const g = prayerFlickGuard(names, {}, 'Protect from Melee');
        expect(fire(g, withPrayers(3, [MELEE, ULTIMATE, INCREDIBLE]))).toEqual([
            'Protect from Melee flick off',
            'Ultimate Strength flick off',
            'Incredible Reflexes flick off',
            'Protect from Melee flick on',
            'Ultimate Strength flick on',
            'Incredible Reflexes flick on',
        ]);
    });

    test('a set fires while any of it is on, and never with none on', () => {
        const g = prayerFlickGuard(['Protect from Melee', 'Ultimate Strength'], {});
        expect(g.when(withPrayers(3, [ULTIMATE]), run)).toBe(true);
        expect(prayerFlickGuard(['Protect from Melee', 'Ultimate Strength'], {}).when(withPrayers(3, []), run)).toBe(
            false,
        );
    });

    test('a name that is no prayer is refused', () => {
        expect(() => prayerFlickGuard('Protect from Nothing', {})).toThrow();
    });
});

describe('flickInFlight', () => {
    test('is true only for the settle window after the tick a flick fired on', () => {
        const key = {};
        const g = prayerFlickGuard('Protect from Melee', key);
        expect(flickInFlight(key, 5)).toBe(false);
        fire(g, withPrayer(4));
        expect([4, 5, 6, 7].map(t => flickInFlight(key, t))).toEqual([true, true, false, false]);
        expect(FLICK_SETTLE_TICKS).toBe(2);
    });

    test("is per run: another run's flick does not count", () => {
        const mine = {};
        fire(prayerFlickGuard('Protect from Melee', mine), withPrayer(4));
        expect(flickInFlight({}, 4)).toBe(false);
    });
});
