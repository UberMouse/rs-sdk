import { describe, expect, test } from 'bun:test';
import { OP_ALONE } from '../../actions/context';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import {
    DROP_ORES_PER_TICK,
    DROP_RESEND_TICKS,
    DROP_WAIT_TICKS,
    DROPS_PER_TICK,
    drop,
    dropOres,
} from '../../actions/drop';
import type { Effect } from '../../core/drivers/timeline';
import { consume } from '../react';
import { world } from '../world';
import { refuse, runOp } from './harness';

const LOGS = /logs/i;
const axe = world().inv('Bronze axe', 1);
/** Normal logs first, then oak: both match /logs/i. */
const mixed = axe.inv('Logs', 3).inv('Oak logs', 1);
const dropOf = (slot: number): BotAction => ({ type: 'dropItem', slot, reason: 'drop Logs' });

/** A react that records the tick of each send, and hands `effect` the send's slot and that tick. */
function record(effect: (slot: number, sentAt: number) => Effect | undefined) {
    const sentAt: [slot: number, tick: number][] = [];
    const react = (action: BotAction, state: BotWorldState) => {
        if (action.type !== 'dropItem') return undefined;
        sentAt.push([action.slot, state.tick]);
        return effect(action.slot, state.tick);
    };
    return { sentAt, react };
}
/** The drop of `slot` shows from tick `at` on; until then the effect stands without changing anything. */
const gone =
    (slot: number, at: number): Effect =>
    s =>
        s.tick < at ? { ...s } : { ...s, inventory: s.inventory.filter(i => i.slot !== slot) };
const perTick = (sentAt: [number, number][]) =>
    Object.entries(Object.groupBy(sentAt, ([, tick]) => tick)).map(([, v]) => v?.length);

describe('drop', () => {
    test('sends DROPS_PER_TICK a tick without waiting to see each, and each slot once', async () => {
        for (const lag of [1, 2]) {
            const { sentAt, react } = record((slot, tick) => gone(slot, tick + lag));
            const { result, driver } = await runOp(axe.inv('Logs', 27).series(1), ctx => drop(ctx, LOGS), { react });
            expect(result).toEqual({ ok: true, slotsDropped: 27 });
            expect(perTick(sentAt)).toEqual([5, 5, 5, 5, 5, 2]);
            expect(new Set(sentAt.map(([slot]) => slot)).size).toBe(27);
            expect(driver.state().tick).toBe(5 + lag);
            expect(driver.state().inventory.map(i => i.name)).toEqual(['Bronze axe']);
        }
        expect(DROPS_PER_TICK).toBe(5);
    });

    test("a tick's drops go as one batch", () => {
        const state = axe.inv('Logs', 27).build();
        const first = drop({ ...OP_ALONE, state: () => state }, LOGS).next().value;
        expect(first).toMatchObject({ type: 'send-all' });
        expect(first).toHaveProperty('actions.length', DROPS_PER_TICK);
    });

    test('resends only the slot still holding the item', async () => {
        let lost = true;
        const { sentAt, react } = record((slot, tick) => {
            if (slot === 2 && lost) {
                lost = false;
                return undefined;
            }
            return gone(slot, tick + 1);
        });
        const { result } = await runOp(mixed.series(1), ctx => drop(ctx, LOGS), { react });
        expect(result).toEqual({ ok: true, slotsDropped: 3 });
        expect(sentAt).toEqual([
            [1, 0],
            [2, 0],
            [3, 0],
            [2, DROP_RESEND_TICKS],
        ]);
    });

    test('never sends a slot that holds another item by the time of the resend', async () => {
        const one = axe.inv('Logs', 1).inv('Oak logs', 1);
        const swapped = world().inv('Bronze axe', 1).inv('Oak logs', 2);
        const { result, sends } = await runOp([one.build(), swapped.tick(1).build()], ctx => drop(ctx, LOGS, 1));
        expect(result).toEqual({ ok: true, slotsDropped: 1 });
        expect(sends).toEqual([dropOf(1)]);
    });

    test("'all' drops every slot of the first matching item, and leaves the others", async () => {
        const { result, sends, driver } = await runOp(mixed.series(1), ctx => drop(ctx, LOGS), { react: consume });
        expect(result).toEqual({ ok: true, slotsDropped: 3 });
        expect(sends).toEqual([dropOf(1), dropOf(2), dropOf(3)]);
        expect(driver.state().inventory.map(i => i.name)).toEqual(['Bronze axe', 'Oak logs']);
    });

    test("'all' also drops and counts a matching item put into an empty slot mid-run", async () => {
        const six = axe.inv('Logs', 6);
        const seven = axe.inv('Logs', 7).tick(1);
        const { result, sends, driver } = await runOp([six.build(), seven.build()], ctx => drop(ctx, LOGS), {
            react: consume,
        });
        expect(result).toEqual({ ok: true, slotsDropped: 7 });
        expect(sends).toEqual([1, 2, 3, 4, 5, 6, 7].map(dropOf));
        expect(driver.state().inventory.map(i => i.name)).toEqual(['Bronze axe']);
    });

    test('slow slots are no timeout while each leaves within DROP_WAIT_TICKS of the last', async () => {
        const gap = DROP_WAIT_TICKS - 1;
        const { react } = record(slot => gone(slot, slot * gap));
        const { result, driver } = await runOp(mixed.series(1), ctx => drop(ctx, LOGS), { react });
        expect(result).toEqual({ ok: true, slotsDropped: 3 });
        expect(driver.state().tick).toBe(3 * gap);
    });

    test('a number drops that many slots', async () => {
        const { result, sends } = await runOp(mixed.series(1), ctx => drop(ctx, LOGS, 2), { react: consume });
        expect(result).toEqual({ ok: true, slotsDropped: 2 });
        expect(sends).toHaveLength(2);
    });

    test('fewer slots than asked is too-few, after dropping them all', async () => {
        const { result } = await runOp(mixed.series(1), ctx => drop(ctx, LOGS, 5), { react: consume });
        expect(result).toEqual({
            ok: false,
            reason: 'too-few',
            slotsDropped: 3,
            message: 'Dropped Logs x3 slots of 5',
        });
    });

    test('a drop that never leaves the inventory is a timeout', async () => {
        const { result, driver } = await runOp(mixed.series(1), ctx => drop(ctx, LOGS));
        expect(result).toEqual({
            ok: false,
            reason: 'timeout',
            slotsDropped: 0,
            message: 'Drop of Logs (slot 1) was not observed',
        });
        expect(driver.state().tick).toBe(DROP_WAIT_TICKS);
    });

    test('nothing matching, a bad amount and a refused send fail before any wait', async () => {
        const none = await runOp(axe.series(1), ctx => drop(ctx, LOGS));
        expect(none.result).toEqual({
            ok: false,
            reason: 'no-item',
            slotsDropped: 0,
            message: 'Item not found in inventory: /logs/i',
        });
        for (const amount of [0, 29, 1.5]) {
            const bad = await runOp(mixed.series(1), ctx => drop(ctx, LOGS, amount));
            expect(bad.result.ok === false && bad.result.reason).toBe('invalid-amount');
            expect(bad.sends).toEqual([]);
        }
        const refused = await runOp(mixed.series(1), ctx => drop(ctx, LOGS), { respond: refuse });
        expect(refused.result).toEqual({ ok: false, reason: 'send-failed', slotsDropped: 0, message: 'not connected' });
        expect(refused.driver.ticksElapsed).toBe(0);
    });

    test('untilDialog drops one at a time and never resends', async () => {
        const { sentAt, react } = record((slot, tick) => gone(slot, tick + DROP_RESEND_TICKS + 2));
        const { result } = await runOp(mixed.series(1), ctx => drop(ctx, LOGS, 2, { untilDialog: true }), { react });
        expect(result).toEqual({ ok: true, slotsDropped: 2 });
        expect(sentAt).toEqual([
            [1, 0],
            [2, DROP_RESEND_TICKS + 2],
        ]);
    });
});

describe('dropOres', () => {
    test('sends a drop for each matching slot without waiting, up to the per-tick cap', async () => {
        const many = axe.inv('Logs', 5);
        const { result, sends, driver } = await runOp(many.series(1), ctx => dropOres(ctx, LOGS));
        expect(result).toBe(DROP_ORES_PER_TICK);
        expect(sends).toEqual([dropOf(1), dropOf(2), dropOf(3)]);
        expect(driver.ticksElapsed).toBe(0);
    });

    test('nothing matching sends nothing', async () => {
        const { result, sends } = await runOp(axe.series(1), ctx => dropOres(ctx, LOGS));
        expect(result).toBe(0);
        expect(sends).toEqual([]);
    });

    test('stops at the first refused send', async () => {
        const { result } = await runOp(mixed.series(1), ctx => dropOres(ctx, LOGS), { respond: refuse });
        expect(result).toBe(0);
    });

    test('untilDialog ends the wait on a dialog the drop opens, with the item still held', async () => {
        const bones = world().inv('Bat bones', 1, { id: 530 });
        const spirit = { text: 'Suddenly a mighty spirit appears!', options: [] };
        const { result, sends, driver } = await runOp(
            [bones.build(), bones.tick(1).build(), bones.tick(2).dialog(spirit).build()],
            ctx => drop(ctx, /bat bones/i, 1, { untilDialog: true }),
        );
        expect(result).toEqual({ ok: true, slotsDropped: 0, dialogOpened: true });
        expect(sends).toHaveLength(1);
        expect(driver.state().tick).toBeLessThan(DROP_WAIT_TICKS);
    });

    test('without untilDialog the same dialog is no evidence', async () => {
        const bones = world().inv('Bat bones', 1, { id: 530 });
        const spirit = { text: 'Suddenly a mighty spirit appears!', options: [] };
        const { result } = await runOp([bones.build(), bones.dialog(spirit).tick(1).build()], ctx =>
            drop(ctx, /bat bones/i, 1),
        );
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    });
});
