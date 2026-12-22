import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import type { GuardOutcome } from '../../core/interpret';
import type { Op } from '../../core/op';
import type { GuardRun } from '../../lib/interrupts';
import { prayerFlickGuard } from '../../lib/prayer-flick';
import { SPECIAL_MIN_HP, SPECIAL_SETTLE_TICKS, specialGuard } from '../../lib/special';
import { world } from '../world';

const run = {} as GuardRun;
const fight = (tick: number, patch: Partial<BotWorldState> = {}, hp: number | null = 100): BotWorldState => {
    const s = world()
        .tick(tick)
        .equipment({ name: 'Dragon dagger', id: 1215 })
        .npcBeside('Hellhound', { index: 7, options: ['Attack'] })
        .fighting(7)
        .build();
    return {
        ...s,
        specialEnergy: 100,
        specialActive: false,
        nearbyNpcs: s.nearbyNpcs.map(n => ({ ...n, hp })),
        ...patch,
    };
};
/** The actions the guard sends on `s`, every one succeeding. */
const fire = (g: ReturnType<typeof specialGuard>, s: BotWorldState): BotAction[] => {
    const sent: BotAction[] = [];
    const op = g.run(s, run, g.episode()) as Op<GuardOutcome>;
    for (let r = op.next(); !r.done; r = op.next({ success: true, message: 'ok', kind: 'timeout', state: s } as never))
        if (r.value.type === 'send') sent.push(r.value.action);
    return sent;
};

describe('specialGuard', () => {
    test('switches the special on once, and not again before the click can show', () => {
        const g = specialGuard({});
        expect(g.when(fight(10), run)).toBe(true);
        expect(fire(g, fight(10))).toEqual([{ type: 'setSpecialAttack', on: true, reason: 'special attack' }]);
        expect(g.when(fight(10 + SPECIAL_SETTLE_TICKS - 1), run)).toBe(false);
        expect(g.when(fight(10 + SPECIAL_SETTLE_TICKS, { specialActive: true }), run)).toBe(false);
        expect(g.when(fight(10 + SPECIAL_SETTLE_TICKS), run)).toBe(true);
    });

    test('needs the energy, a weapon with a special and a fight', () => {
        const g = specialGuard({});
        expect(g.when(fight(10, { specialEnergy: 24 }), run)).toBe(false);
        expect(g.when(fight(10, { specialEnergy: 25 }), run)).toBe(true);
        expect(g.when(fight(10, { equipment: [] }), run)).toBe(false);
        const idle = world().tick(10).equipment({ name: 'Dragon dagger', id: 1215 }).build();
        expect(g.when({ ...idle, specialEnergy: 100 }, run)).toBe(false);
    });

    test('keeps the energy from a target about to die', () => {
        const g = specialGuard({});
        expect(g.when(fight(10, {}, SPECIAL_MIN_HP - 1), run)).toBe(false);
        expect(g.when(fight(10, {}, SPECIAL_MIN_HP), run)).toBe(true);
        expect(g.when(fight(10, {}, null), run)).toBe(true);
    });

    test('leaves the tick of a flick alone', () => {
        const key = {};
        const flick = prayerFlickGuard('Protect from Melee', key);
        const s = fight(10);
        const prayed = {
            ...s,
            prayers: { ...s.prayers, activePrayers: Array.from({ length: 15 }, (_, i) => i === 14) },
        };
        const g = specialGuard(key);
        fire(flick, prayed);
        expect(g.when(prayed, run)).toBe(false);
        expect(g.when({ ...prayed, tick: 11 }, run)).toBe(true);
    });
});
