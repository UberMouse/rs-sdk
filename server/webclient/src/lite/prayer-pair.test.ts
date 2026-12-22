import { describe, expect, test } from 'bun:test';

import type { BotAction } from '#/bot/types.js';

import { PRAYER_PAIR_HOLD_MS, PrayerPairHold } from './prayer-pair.js';

const MELEE = 14;
const STRENGTH = 10;
const toggle = (prayerIndex: number): BotAction => ({ type: 'togglePrayer', prayerIndex, reason: 'test' });
const attack: BotAction = { type: 'interactNpc', npcIndex: 1, optionIndex: 2, reason: 'test' };

function setup(on: number[]) {
    let now = 1000;
    const hold = new PrayerPairHold(() => now);
    return {
        act: (a: BotAction) => {
            hold.onAction(a, i => on.includes(i));
            return hold.holding;
        },
        after: (ms: number) => {
            now += ms;
            return hold.holding;
        }
    };
}

describe('PrayerPairHold', () => {
    test('holds from the first off until every prayer is back on', () => {
        const h = setup([MELEE, STRENGTH]);
        expect([toggle(MELEE), toggle(STRENGTH), toggle(MELEE), toggle(STRENGTH), attack].map(h.act)).toEqual([true, true, true, false, false]);
    });

    test('a prayer turned on is never held', () => {
        expect(setup([]).act(toggle(MELEE))).toBe(false);
    });

    test('an off with no on goes out after the limit, counted from the first off', () => {
        const h = setup([MELEE, STRENGTH]);
        h.act(toggle(MELEE));
        expect(h.after(PRAYER_PAIR_HOLD_MS - 1)).toBe(true);
        expect(h.act(toggle(STRENGTH))).toBe(true);
        expect(h.after(1)).toBe(false);
    });

    test('any other action releases it', () => {
        const h = setup([MELEE]);
        expect(h.act(toggle(MELEE))).toBe(true);
        expect(h.act(attack)).toBe(false);
    });
});
