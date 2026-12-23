import { describe, expect, spyOn, test } from 'bun:test';

import './dom-shim.js';

import { BotStateCollector } from '#/bot/StateCollector.js';
import type { BotAction } from '#/bot/types.js';
import Packet from '#/io/Packet.js';

import { captureBaseInterfaces } from './interfaces.js';
import { LiteClient } from './LiteClient.js';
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

    // The server has not answered the off yet, so the prayer still reads on when the late on is written.
    test('an on that comes after the hold ran out is not held', () => {
        const h = setup([MELEE]);
        h.act(toggle(MELEE));
        h.after(PRAYER_PAIR_HOLD_MS);
        expect(h.act(toggle(MELEE))).toBe(false);
        expect(h.act(toggle(MELEE))).toBe(true);
    });

    test('an on that follows another action is not held', () => {
        const h = setup([MELEE]);
        h.act(toggle(MELEE));
        h.act(attack);
        expect(h.act(toggle(MELEE))).toBe(false);
    });

    test('any other action releases it', () => {
        const h = setup([MELEE]);
        expect(h.act(toggle(MELEE))).toBe(true);
        expect(h.act(attack)).toBe(false);
    });
});

/** The size of each message a client writes for an off and then an on, flushed after each. */
function flickMessages(pairPrayers?: boolean): number[] {
    const component = spyOn(BotStateCollector.prototype, 'getPrayerComponentId').mockReturnValue(5623);
    const active = spyOn(BotStateCollector.prototype, 'isPrayerActive').mockReturnValue(true);
    const out = Packet.alloc(1);
    const sent: number[] = [];
    const flush = (): void => {
        if (out.pos > 0) {
            sent.push(out.pos);
        }
        out.pos = 0;
    };
    captureBaseInterfaces();
    const client = new LiteClient({ connection: { out, flush, isClosed: false } as never, locIndex: {} as never, username: 'pair', password: 'x', pairPrayers });
    try {
        for (let click = 0; click < 2; click++) {
            client.executeBotAction(toggle(MELEE));
            client.flush();
        }
        return sent;
    } finally {
        component.mockRestore();
        active.mockRestore();
    }
}

describe('LiteClient', () => {
    test('writes each prayer click in its own message by default', () => {
        expect(flickMessages()).toEqual([3, 3]);
    });

    test('writes an off and its on in one message with pairPrayers', () => {
        expect(flickMessages(true)).toEqual([6]);
    });
});
