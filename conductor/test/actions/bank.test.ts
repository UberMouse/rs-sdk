import { OP_ALONE } from '../../actions/context';
import type { BankNote } from '../../actions/context';
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import {
    BANK_TRANSFER_WAIT_TICKS,
    bankInView,
    bankShutOff,
    CLOSE_BANK_WAIT_TICKS,
    closeBank,
    deposit,
    ITEM_COMPONENT,
    NOTE_COMPONENT,
    NOTE_TOGGLE_WAIT_TICKS,
    OPEN_BANK_WAIT_TICKS,
    openBank,
    packetAmounts,
    TRANSFER_ATTEMPTS,
    transfer,
    withBank,
    withdraw,
} from '../../actions/bank';
import { CLEANUP_CLOSE_WAIT_TICKS } from '../../actions/modal';
import { TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { CLEANUP_TICKS, type Guard, interpret } from '../../core/interpret';
import { send } from '../../core/op';
import { bankMemory, watchBank } from '../../lib/bank-memory';
import { bankWorld } from '../react';
import { BANK_INTERFACE, type World, world } from '../world';
import { refuse, runOp } from './harness';

const BOOTH = { x: 3185, z: 3433 };
const idle = world().loc('Bank booth', BOOTH.x, BOOTH.z, { options: ['Bank', 'Collect'] });
const opened = idle.bank([
    { name: 'Bones', count: 5 },
    { name: 'Copper ore', count: 20 },
]);
const BANK = { slot: 0, id: 526, name: 'Bones', count: 5 };
const cantReach = () => ({ success: false, message: 'no route', reason: 'cant_reach' });

const got = (w: World, n: number) => w.inv('Bones', n).tick(1).build();
const asDriver = (states: BotWorldState[]) => new TimelineDriver(states, { react: bankWorld });
const sendsOf = (d: TimelineDriver) => d.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
const logsOf = (d: TimelineDriver) => d.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []));
const hurt = (w: World) => w.player({ hp: 3 });
/** Fires below 5 HP: aborts the op, then sends a marker 'eat' (the eat it stands for needs the bank shut). */
const lowHp: Guard = {
    name: 'low-hp',
    policy: 'abort',
    when: s => (s.player?.hp ?? 10) < 5,
    *run() {
        yield* send({ type: 'none', reason: 'eat' });
        return { fail: 'ate' };
    },
};
/** The bank world, but a deposit never lands: its wait is still running when an abort comes. */
const ignoresDeposits: TimelineOptions['react'] = (a, s) => (a.type === 'bankDeposit' ? undefined : bankWorld(a, s));

/** The bank world, but the second bank row never delivers. */
const firstOnly: TimelineOptions['react'] = (a, s) =>
    a.type === 'bankWithdraw' && s.bank.items.find(i => i.slot === a.slot)?.id === 201 ? undefined : bankWorld(a, s);

describe('openBank', () => {
    test('uses the booth Bank option and succeeds once the bank is open', async () => {
        const { result, sends } = await runOp([idle.build(), idle.tick(1).build(), opened.tick(2).build()], openBank);
        expect(result).toEqual({ ok: true, message: `Bank opened (interfaceId: ${BANK_INTERFACE})` });
        expect(sends).toEqual([
            {
                type: 'interactLoc',
                x: BOOTH.x,
                z: BOOTH.z,
                locId: idle.build().nearbyLocs[0]!.id,
                optionIndex: 1,
                reason: 'Bank Bank booth',
            },
        ]);
    });

    test('the Shantay chest: Open, click its message box through, then the bank', async () => {
        const chest = world().loc('Shantay chest', BOOTH.x, BOOTH.z, { options: ['Open'] });
        const { result, sends } = await runOp(
            [chest.build(), chest.dialog().tick(1).build(), opened.tick(2).build()],
            openBank,
        );
        expect(result.ok).toBe(true);
        expect(sends.map(a => a.reason)).toEqual(['Open Shantay chest', 'continue the chest message']);
    });

    test('a Shantay chest with no route to it is not operated; a banker in view is, with no message box', async () => {
        const behindGate = world().loc('Shantay chest', BOOTH.x, BOOTH.z, { options: ['Open'], reachable: false });
        expect(bankInView(behindGate.build())).toBe(false);
        const { result, sends } = await runOp([behindGate.build()], openBank);
        expect(result).toMatchObject({ ok: false, reason: 'no-bank-found' });
        expect(sends).toEqual([]);
    });

    test('a booth and a banker behind shut doors are no bank in view; one with a route is, and is what is clicked', async () => {
        const shut = world()
            .loc('Bank booth', BOOTH.x, BOOTH.z, { options: ['Bank'], reachable: false })
            .npc('Banker', BOOTH.x + 1, BOOTH.z, { options: ['Bank'], reachable: false });
        expect([bankInView(shut.build()), bankShutOff(shut.build())]).toEqual([false, true]);
        const further = shut.loc('Bank booth', BOOTH.x + 5, BOOTH.z, { options: ['Bank'] }).build();
        expect([bankInView(further), bankShutOff(further)]).toEqual([true, false]);
        expect((await runOp([further], openBank)).sends[0]).toMatchObject({ type: 'interactLoc', x: BOOTH.x + 5 });
        const banker = world()
            .loc('Bank booth', BOOTH.x, BOOTH.z, { options: ['Bank'], reachable: false })
            .npc('Banker', BOOTH.x + 1, BOOTH.z, { options: ['Bank'] })
            .build();
        expect(bankInView(banker)).toBe(true);
        expect((await runOp([banker], openBank)).sends[0]).toMatchObject({ type: 'interactNpc' });
    });

    test('the Shantay chest: a refused click on its message box is send-failed', async () => {
        const chest = world().loc('Shantay chest', BOOTH.x, BOOTH.z, { options: ['Open'] });
        const { result } = await runOp([chest.build(), chest.dialog().tick(1).build()], openBank, {
            respond: a => (a.type === 'clickDialogOption' ? { success: false, message: 'not connected' } : undefined),
        });
        expect(result).toEqual({ ok: false, reason: 'send-failed', message: 'not connected' });
    });

    test('an open bank is success without sending anything', async () => {
        const { result, sends, driver } = await runOp(opened.series(1), openBank);
        expect(result).toEqual({ ok: true, message: 'Bank already open' });
        expect(sends).toEqual([]);
        expect(driver.ticksElapsed).toBe(0);
    });

    test('Use-quickly, then any Use option, when the booth has no Bank option', async () => {
        for (const [options, index] of [
            [['Use-quickly', 'Collect'], 1],
            [['Collect', 'Use'], 2],
        ] as const) {
            const booth = world().loc('Bank booth', BOOTH.x, BOOTH.z, { options: [...options] });
            const { sends } = await runOp([booth.build(), opened.tick(1).build()], openBank);
            expect(sends[0]).toMatchObject({ type: 'interactLoc', optionIndex: index });
        }
    });

    test('a closed booth is ignored, and a banker is used when no booth offers a bank option', async () => {
        const w = world()
            .loc('Closed bank booth', BOOTH.x, BOOTH.z, { options: ['Bank'] })
            .loc('Bank booth', BOOTH.x + 1, BOOTH.z, { options: ['Collect'] })
            .npc('Banker', BOOTH.x, BOOTH.z + 2, { index: 7, options: ['Talk-to', 'Bank'] });
        const { result, sends } = await runOp([w.build(), opened.tick(1).build()], openBank);
        expect(result.ok).toBe(true);
        expect(sends).toEqual([{ type: 'interactNpc', npcIndex: 7, optionIndex: 2, reason: 'Bank Banker' }]);
    });

    test('a booth is preferred over a banker', async () => {
        const w = idle.npc('Banker', BOOTH.x, BOOTH.z + 1, { index: 7, options: ['Bank'] });
        const { sends } = await runOp([w.build(), opened.tick(1).build()], openBank);
        expect(sends[0]).toMatchObject({ type: 'interactLoc' });
    });

    test('no booth or banker, or none with a bank option, is no-bank-found and sends nothing', async () => {
        const none = await runOp(world().series(1), openBank);
        expect(none.result).toEqual({
            ok: false,
            reason: 'no-bank-found',
            message: 'No banker NPC or bank booth found nearby',
        });
        expect(none.sends).toEqual([]);
        const talkOnly = world().npc('Banker', BOOTH.x, BOOTH.z, { options: ['Talk-to'] });
        expect((await runOp(talkOnly.series(1), openBank)).result).toMatchObject({ reason: 'no-bank-found' });
    });

    test("the client finding no route, and the server's can't reach, are cant-reach", async () => {
        const client = await runOp(idle.series(1), openBank, { respond: cantReach });
        expect(client.result).toEqual({ ok: false, reason: 'cant-reach', message: 'no route' });
        expect(client.driver.ticksElapsed).toBe(0);

        const server = await runOp([idle.build(), idle.tick(1).message("I can't reach that!").build()], openBank);
        expect(server.result).toEqual({ ok: false, reason: 'cant-reach', message: "Can't reach bank" });
    });

    test("a can't-reach message from before the send is not an answer to it", async () => {
        const old = idle.message("I can't reach that!");
        const { result, driver } = await runOp(old.series(1), openBank);
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
        expect(driver.state().tick).toBe(OPEN_BANK_WAIT_TICKS);
    });

    test("the bank opening on the tick of a can't-reach message wins", async () => {
        const both = opened.tick(1).message("I can't reach that!");
        const { result } = await runOp([idle.build(), both.build()], openBank);
        expect(result.ok).toBe(true);
    });

    test('a bank that never opens is a timeout after OPEN_BANK_WAIT_TICKS', async () => {
        const { result, driver } = await runOp(idle.series(1), openBank);
        expect(result).toEqual({ ok: false, reason: 'timeout', message: 'Timeout waiting for bank interface to open' });
        expect(driver.state().tick).toBe(OPEN_BANK_WAIT_TICKS);
    });

    test('an open the server dropped is sent again once the bot has stood still, not after the whole wait', async () => {
        let opens = 0;
        const { result, driver } = await runOp(idle.series(1), openBank, {
            react: a =>
                a.type === 'interactLoc' && ++opens === 2 ? s => ({ ...opened.build(), tick: s.tick }) : undefined,
        });
        expect(result.ok).toBe(true);
        expect(opens).toBe(2);
        expect(driver.state().tick).toBeLessThan(8);
    });

    test('a bot on its way to the booth is not standing still: the open is sent once', async () => {
        const { result, sends } = await runOp(
            idle.series(16, (w, i) => (i >= 14 ? opened : w.player({ at: { x: 3200 + i, z: 3200 } }))),
            openBank,
        );
        expect(result.ok).toBe(true);
        expect(sends).toHaveLength(1);
    });

    test('a refused send is send-failed', async () => {
        const { result } = await runOp(idle.series(1), openBank, { respond: refuse });
        expect(result).toEqual({ ok: false, reason: 'send-failed', message: 'not connected' });
    });
});

describe('closeBank', () => {
    test('sends a close and succeeds once the interface and bank are both closed', async () => {
        const { result, sends } = await runOp(
            [opened.build(), opened.tick(1).build(), idle.tick(2).build()],
            closeBank,
        );
        expect(result).toEqual({ ok: true, message: 'Bank closed' });
        expect(sends).toEqual([{ type: 'closeModal', reason: 'close bank' }]);
    });

    test('bank.isOpen outlasting interface.isOpen by a frame is not closed yet', async () => {
        const lagging = { ...idle.tick(1).build(), bank: opened.build().bank } satisfies BotWorldState;
        const { result, driver } = await runOp([opened.build(), lagging, idle.tick(2).build()], closeBank);
        expect(result.ok).toBe(true);
        expect(driver.state().tick).toBe(2);
    });

    test('already closed is success without sending', async () => {
        const { result, sends } = await runOp(idle.series(1), closeBank);
        expect(result).toEqual({ ok: true, message: 'Bank already closed' });
        expect(sends).toEqual([]);
    });

    test('a close that shows no effect is sent again once, and counts if the second takes', async () => {
        const states = opened.series(CLOSE_BANK_WAIT_TICKS + 2, (w, i) =>
            i > CLOSE_BANK_WAIT_TICKS ? w.bank(false) : w,
        );
        const { result, sends } = await runOp(states, closeBank);
        expect(result).toEqual({ ok: true, message: 'Bank closed (second attempt)' });
        expect(sends.map(s => s.reason)).toEqual(['close bank', 'close bank (second attempt)']);
    });

    test('a bank that stays open is a timeout naming both flags', async () => {
        const { result, sends } = await runOp(opened.series(1), closeBank);
        expect(result).toEqual({
            ok: false,
            reason: 'timeout',
            message: 'Bank close timeout - interface.isOpen=true, bank.isOpen=true',
        });
        expect(sends).toHaveLength(2);
    });

    test('a refused send is send-failed, first or second', async () => {
        const first = await runOp(opened.series(1), closeBank, { respond: refuse });
        expect(first.result).toEqual({ ok: false, reason: 'send-failed', message: 'not connected' });
        let n = 0;
        const second = await runOp(opened.series(1), closeBank, { respond: () => (++n > 1 ? refuse() : undefined) });
        expect(second.result).toEqual({ ok: false, reason: 'send-failed', message: 'not connected' });
    });
});

const carrying = opened.inv('Logs', 3).inv('Oak logs', 1).inv('Coins', 100);
const LOGS = /^logs$/i;

describe('deposit', () => {
    test("'all' deposits every slot of the item and reports the amount", async () => {
        const { result, sends } = await runOp([carrying.build(), carrying.inv('Logs', 0).tick(1).build()], ctx =>
            deposit(ctx, LOGS),
        );
        expect(result).toEqual({ ok: true, amountDeposited: 3, message: 'Deposited Logs x3' });
        expect(sends).toEqual([{ type: 'bankDeposit', slot: 0, amount: -1, reason: 'deposit Logs' }]);
    });

    test('a number is made up of 10s, 5s and 1s, and a stack counts by size', async () => {
        const { result, sends } = await runOp(
            [carrying.build(), carrying.inv('Coins', 40).tick(1).build()],
            ctx => deposit(ctx, /^coins$/i, 60),
            {},
        );
        expect(result).toEqual({ ok: true, amountDeposited: 60, message: 'Deposited Coins x60' });
        expect(sends.map(a => (a.type === 'bankDeposit' ? a.amount : null))).toEqual([10, 10, 10, 10, 10, 10]);
    });

    test('an inventory item is deposited as given', async () => {
        const oak = carrying.build().inventory.find(i => i.name === 'Oak logs')!;
        const { sends } = await runOp([carrying.build(), carrying.inv('Oak logs', 0).tick(1).build()], ctx =>
            deposit(ctx, oak, 1),
        );
        expect(sends).toEqual([{ type: 'bankDeposit', slot: oak.slot, amount: 1, reason: 'deposit Oak logs' }]);
    });

    test('fewer than asked leaving the inventory is partial-fill', async () => {
        const { result } = await runOp([carrying.build(), carrying.inv('Logs', 1).tick(1).build()], ctx =>
            deposit(ctx, LOGS, 3),
        );
        expect(result).toEqual({
            ok: false,
            reason: 'partial-fill',
            amountDeposited: 2,
            message: 'Deposited Logs x2 of 3 requested',
        });
        const more = await runOp([carrying.build(), carrying.inv('Logs', 1).tick(1).build()], ctx =>
            deposit(ctx, LOGS, 5),
        );
        expect(more.result).toMatchObject({ reason: 'partial-fill', message: 'Deposited Logs x2 of 5 requested' });
    });

    test('a pattern matching several items with all deposits each, and reports the total', async () => {
        const { result, sends } = await runOp(
            [
                carrying.build(),
                carrying.inv('Logs', 0).tick(1).build(),
                carrying.inv('Logs', 0).inv('Oak logs', 0).tick(2).build(),
            ],
            ctx => deposit(ctx, /logs/i),
        );
        expect(result).toEqual({ ok: true, amountDeposited: 4, message: 'Deposited 4 across Logs, Oak logs' });
        expect(sends.map(s => s.reason)).toEqual(['deposit Logs', 'deposit Oak logs']);
    });

    test('one id failing does not stop the rest, is sent again once, and the total and failures are reported', async () => {
        const { result, sends } = await runOp(carrying.series(1), ctx => deposit(ctx, /logs/i), {
            react: (a, s) =>
                a.type === 'bankDeposit' && s.inventory[a.slot]?.name === 'Oak logs' ? bankWorld(a, s) : undefined,
        });
        expect(sends.map(a => a.reason)).toEqual(['deposit Logs', 'deposit Oak logs', 'deposit Logs']);
        expect(result).toEqual({
            ok: false,
            reason: 'timeout',
            amountDeposited: 1,
            message: 'Deposited 1 across Logs, Oak logs; failed: Logs: Timeout waiting for Logs to be deposited',
        });
    });

    test('no match is item-not-found, a bad amount invalid-amount, a closed bank bank-not-open: nothing sent', async () => {
        const none = await runOp(carrying.series(1), ctx => deposit(ctx, /^gold$/i));
        expect(none.result).toEqual({
            ok: false,
            reason: 'item-not-found',
            amountDeposited: 0,
            message: 'Item not found in inventory: /^gold$/i',
        });
        for (const amount of [0, -2, 1.5]) {
            const bad = await runOp(carrying.series(1), ctx => deposit(ctx, LOGS, amount));
            expect(bad.result).toMatchObject({ reason: 'invalid-amount' });
        }
        const closed = await runOp(carrying.bank(false).series(1), ctx => deposit(ctx, LOGS));
        expect(closed.result).toEqual({
            ok: false,
            reason: 'bank-not-open',
            amountDeposited: 0,
            message: 'Bank is not open',
        });
        expect(none.sends.concat(closed.sends)).toEqual([]);
    });

    test('items that never leave the inventory are a timeout after the wait', async () => {
        const { result, driver } = await runOp(carrying.series(1), ctx => deposit(ctx, LOGS));
        expect(result).toEqual({
            ok: false,
            reason: 'timeout',
            amountDeposited: 0,
            message: 'Timeout waiting for Logs to be deposited',
        });
        expect(driver.state().tick).toBe(TRANSFER_ATTEMPTS * BANK_TRANSFER_WAIT_TICKS);
    });

    test('a refused send is send-failed', async () => {
        const { result, driver } = await runOp(carrying.series(1), ctx => deposit(ctx, LOGS), { respond: refuse });
        expect(result).toEqual({ ok: false, reason: 'send-failed', amountDeposited: 0, message: 'not connected' });
        expect(driver.ticksElapsed).toBe(0);
    });
});

describe('withdraw', () => {
    test('sends the bank slot and succeeds once the item arrives', async () => {
        const { result, sends } = await runOp([opened.build(), got(opened, 3)], ctx => withdraw(ctx, /^bones$/i, 3));
        expect(result).toMatchObject({ ok: true, amountWithdrawn: 3, message: 'Withdrew Bones x3' });
        expect(result.ok && result.item?.name).toBe('Bones');
        expect(sends).toEqual(
            Array.from({ length: 3 }, () => ({ type: 'bankWithdraw', slot: 0, amount: 1, reason: 'withdraw Bones' })),
        );
    });

    test("'all' asks for the whole stack; a slot number and a bank item work as targets", async () => {
        const byPattern = await runOp([opened.build(), got(opened, 5)], ctx => withdraw(ctx, /bones/i, 'all'));
        expect(byPattern.result).toMatchObject({ ok: true, amountWithdrawn: 5 });
        expect(byPattern.sends[0]).toMatchObject({ amount: -1 });
        const bySlot = await runOp([opened.build(), got(opened, 1)], ctx => withdraw(ctx, 0));
        expect(bySlot.sends[0]).toMatchObject({ slot: 0, amount: 1 });
        const byItem = await runOp([opened.build(), got(opened, 1)], ctx => withdraw(ctx, BANK, 1));
        expect(byItem.result.ok).toBe(true);
    });

    describe('one name in several bank slots (every grimy herb is "Herb")', () => {
        const herbs = idle.bank([
            { name: 'Herb', count: 6, id: 199 },
            { name: 'Herb', count: 10, id: 201 },
            { name: 'Herb', count: 10, id: 203 },
        ]);
        const run = (amount: number | 'all') =>
            runOp([herbs.build(), herbs.tick(1).build()], ctx => withdraw(ctx, /^herb$/i, amount), {
                react: bankWorld,
            });

        test('continues into the next slots until the amount is met', async () => {
            const { result, sends } = await run(25);
            expect(result).toMatchObject({ ok: true, amountWithdrawn: 25 });
            expect(sends.map(a => (a.type === 'bankWithdraw' ? [a.slot, a.amount] : null))).toEqual([
                // Every row's packets go together: all of the first two, then 9 of the third.
                [0, -1],
                [1, 10],
                [2, 5],
                [2, 1],
                [2, 1],
                [2, 1],
                [2, 1],
            ]);
        });

        test('a total short of the amount is partial-fill with the sum', async () => {
            const { result } = await run(100);
            expect(result).toMatchObject({ ok: false, reason: 'partial-fill', amountWithdrawn: 26 });
        });

        test("'all' takes every slot", async () => {
            const { result } = await run('all');
            expect(result).toMatchObject({ ok: true, amountWithdrawn: 26 });
        });

        test('a bank item keeps to its own id', async () => {
            const target = { slot: 1, id: 201, name: 'Herb', count: 10 };
            const { result, sends } = await runOp(
                [herbs.build(), herbs.tick(1).build()],
                ctx => withdraw(ctx, target, 10),
                { react: bankWorld },
            );
            expect(result).toMatchObject({ ok: true, amountWithdrawn: 10 });
            expect(sends.map(a => (a.type === 'bankWithdraw' ? [a.slot, a.amount] : null))).toEqual([[1, 10]]);
        });

        test('a later slot that stops delivering fails with the sum so far', async () => {
            const { result } = await runOp(
                [herbs.build(), herbs.tick(1).build()],
                ctx => withdraw(ctx, /^herb$/i, 25),
                { react: firstOnly },
            );
            expect(result).toMatchObject({ ok: false, reason: 'timeout', amountWithdrawn: 15 });
        });

        test('a note withdrawal runs across the slots too', async () => {
            const noted = herbs.bank(
                [
                    { name: 'Herb', count: 6, id: 199 },
                    { name: 'Herb', count: 10, id: 201 },
                ],
                true,
            );
            const { result, sends } = await runOp(
                [noted.build(), noted.tick(1).build()],
                ctx => withdraw(ctx, /^herb$/i, 12, { asNote: true }),
                { react: bankWorld },
            );
            expect(result).toMatchObject({ ok: true, amountWithdrawn: 12 });
            // Notes of both ids are counted by one name, so the rows go one at a time: all 6, then 5 and 1.
            expect(sends.filter(a => a.type === 'bankWithdraw')).toHaveLength(3);
        });
    });

    test('fewer than asked arriving is partial-fill', async () => {
        const { result } = await runOp([opened.build(), got(opened, 2)], ctx => withdraw(ctx, /bones/i, 4));
        expect(result).toEqual({
            ok: false,
            reason: 'partial-fill',
            amountWithdrawn: 2,
            message: 'Withdrew Bones x2 of 4 requested',
        });
    });

    test('an item that never arrives is a timeout after the wait', async () => {
        const { result, driver } = await runOp(opened.series(1), ctx => withdraw(ctx, /bones/i));
        expect(result).toEqual({
            ok: false,
            reason: 'timeout',
            amountWithdrawn: 0,
            message: 'Timeout waiting for Bones to be withdrawn',
        });
        expect(driver.state().tick).toBe(TRANSFER_ATTEMPTS * BANK_TRANSFER_WAIT_TICKS);
    });

    test('a note withdrawal flips the toggle first and counts the note by name', async () => {
        const note = opened.bank([{ name: 'Bones', count: 5 }], true);
        const arrived = note.inv('Bones', 3, { id: 527 }).tick(2).build();
        const { result, sends } = await runOp([opened.build(), note.tick(1).build(), arrived], ctx =>
            withdraw(ctx, /bones/i, 3, { asNote: true }),
        );
        expect(result).toMatchObject({ ok: true, amountWithdrawn: 3 });
        expect(sends.map(s => s.type)).toEqual(['clickComponent', 'bankWithdraw', 'bankWithdraw', 'bankWithdraw']);
        expect(sends[0]).toMatchObject({ componentId: NOTE_COMPONENT });
    });

    test('an item withdrawal turns note mode back off first', async () => {
        const noted = opened.bank([{ name: 'Bones', count: 5 }], true);
        const { sends } = await runOp([noted.build(), opened.tick(1).build(), got(opened, 1)], ctx =>
            withdraw(ctx, /bones/i),
        );
        expect(sends[0]).toMatchObject({ type: 'clickComponent', componentId: ITEM_COMPONENT });
    });

    test('a toggle that never registers is a timeout, and a refused one send-failed', async () => {
        const { result, driver, sends } = await runOp(opened.series(1), ctx =>
            withdraw(ctx, /bones/i, 1, { asNote: true }),
        );
        expect(result).toEqual({
            ok: false,
            reason: 'timeout',
            amountWithdrawn: 0,
            message: 'Bank note withdrawal toggle did not register',
        });
        expect(driver.state().tick).toBe(NOTE_TOGGLE_WAIT_TICKS);
        expect(sends).toHaveLength(1);
        const refused = await runOp(opened.series(1), ctx => withdraw(ctx, /bones/i, 1, { asNote: true }), {
            respond: refuse,
        });
        expect(refused.result).toMatchObject({ reason: 'send-failed' });
    });

    test('no match, a bad amount and a closed bank fail before any send', async () => {
        const none = await runOp(opened.series(1), ctx => withdraw(ctx, /gold/i));
        expect(none.result).toEqual({
            ok: false,
            reason: 'item-not-found',
            amountWithdrawn: 0,
            message: 'Bank item not found: /gold/i',
        });
        expect((await runOp(opened.series(1), ctx => withdraw(ctx, 9))).result).toMatchObject({
            reason: 'item-not-found',
        });
        expect((await runOp(opened.series(1), ctx => withdraw(ctx, /bones/i, 0))).result).toMatchObject({
            reason: 'invalid-amount',
        });
        const closed = await runOp(idle.series(1), ctx => withdraw(ctx, /bones/i));
        expect(closed.result).toEqual({
            ok: false,
            reason: 'bank-not-open',
            amountWithdrawn: 0,
            message: 'Bank is not open',
        });
        expect(none.sends.concat(closed.sends)).toEqual([]);
    });

    test('a refused send is send-failed', async () => {
        const { result } = await runOp(opened.series(1), ctx => withdraw(ctx, /bones/i), { respond: refuse });
        expect(result).toEqual({ ok: false, reason: 'send-failed', amountWithdrawn: 0, message: 'not connected' });
    });
});

describe('withBank', () => {
    test('opens, runs the body with the bank open, then closes and reports the close', async () => {
        const driver = asDriver([idle.build(), opened.tick(1).build()]);
        const r = await interpret(
            withBank(
                driver,
                (function* () {
                    yield* send({ type: 'none', reason: 'body' });
                    return 7;
                })(),
            ),
            { driver },
        );
        expect(r).toEqual({
            kind: 'returned',
            value: { ok: true, value: 7, closed: { ok: true, message: 'Bank closed' } },
        });
        expect(sendsOf(driver)).toEqual(['Bank Bank booth', 'body', 'close bank']);
    });

    test('a failed open skips the body and returns the failure', async () => {
        const driver = asDriver(world().series(1));
        const body = (function* () {
            yield* send({ type: 'none', reason: 'body' });
        })();
        const r = await interpret(withBank(driver, body), { driver });
        expect(r).toMatchObject({ kind: 'returned', value: { ok: false, reason: 'no-bank-found' } });
        expect(sendsOf(driver)).toEqual([]);
    });

    test('an abort while the deposit is still waiting closes the bank first, then the guard runs', async () => {
        // The deposit never lands, so HP drops while its wait is mid-flight: only withBank's finally can
        // close the bank. The guard's work (an eat, here a marker send) must come after the close, as the
        // open bank hides the inventory it would eat from.
        const driver = new TimelineDriver(
            [carrying.build(), carrying.tick(1).build(), hurt(carrying).tick(2).build()],
            {
                react: ignoresDeposits,
            },
        );
        const r = await interpret(withBank(driver, deposit(driver, LOGS)), { driver, guards: [lowHp] });
        expect(r).toEqual({ kind: 'aborted', by: 'low-hp', outcome: { fail: 'ate' } });
        expect(sendsOf(driver)).toEqual(['deposit Logs', 'close bank', 'eat']);
        expect(driver.state().bank.isOpen).toBe(false);
        expect(driver.state().inventory.some(i => i.name === 'Logs')).toBe(true);
    });

    test('a stop while the deposit is still waiting closes the bank too', async () => {
        const driver = new TimelineDriver([carrying.build()], { react: ignoresDeposits });
        const r = await interpret(withBank(driver, deposit(driver, LOGS)), {
            driver,
            onTick: s => (s.tick >= 2 ? 'time up' : null),
        });
        expect(r).toEqual({ kind: 'cancelled', reason: 'time up' });
        expect(sendsOf(driver)).toEqual(['deposit Logs', 'close bank']);
        expect(driver.state().bank.isOpen).toBe(false);
    });

    test('cancelled, a first close with no effect is sent again and lands inside the cleanup cap', async () => {
        expect(2 * CLEANUP_CLOSE_WAIT_TICKS + 1).toBeLessThanOrEqual(CLEANUP_TICKS);
        let closes = 0;
        const sentAt: [string, number][] = [];
        const driver: TimelineDriver = new TimelineDriver(
            [carrying.build(), carrying.tick(1).build(), hurt(carrying).tick(2).build()],
            {
                react: (a, s) =>
                    a.type === 'bankDeposit' || (a.type === 'closeModal' && ++closes === 1)
                        ? undefined
                        : bankWorld(a, s),
                respond: a => {
                    sentAt.push([a.reason, driver.state().tick]);
                    return undefined;
                },
            },
        );
        const r = await interpret(withBank(driver, deposit(driver, LOGS)), { driver, guards: [lowHp] });
        expect(r).toMatchObject({ kind: 'aborted', by: 'low-hp' });
        expect(sentAt).toEqual([
            ['deposit Logs', 0],
            ['close bank', 2],
            ['close bank (second attempt)', 2 + CLEANUP_CLOSE_WAIT_TICKS],
            ['eat', 3 + CLEANUP_CLOSE_WAIT_TICKS],
        ]);
        expect(driver.state().bank.isOpen).toBe(false);
        expect(logsOf(driver).filter(m => m.startsWith('cleanup'))).toEqual([]);
    });

    test('cancelled mid-open, a bank that opens late is closed before the guard runs', async () => {
        const states = idle.series(6, (w, i) => (i >= 3 ? hurt(w).bank([]) : i >= 1 ? hurt(w) : w));
        const driver = asDriver(states);
        const r = await interpret(withBank(driver, deposit(driver, LOGS)), { driver, guards: [lowHp] });
        expect(r).toMatchObject({ kind: 'aborted', by: 'low-hp' });
        expect(sendsOf(driver)).toEqual(['Bank Bank booth', 'close bank', 'eat']);
        expect(driver.state().bank.isOpen).toBe(false);
    });

    test('cancelled mid-open with no bank showing, one close is still sent', async () => {
        const driver = asDriver([idle.build(), hurt(idle).tick(1).build()]);
        const r = await interpret(withBank(driver, deposit(driver, LOGS)), { driver, guards: [lowHp] });
        expect(r).toMatchObject({ kind: 'aborted', by: 'low-hp' });
        expect(sendsOf(driver)).toEqual(['Bank Bank booth', 'close bank (open not confirmed)', 'eat']);
        expect(driver.state().tick).toBe(1 + CLEANUP_CLOSE_WAIT_TICKS);
    });

    test('a body that throws still closes the bank, and the error propagates', async () => {
        const driver = asDriver([opened.build()]);
        const body = (function* () {
            yield* send({ type: 'none', reason: 'body' });
            throw new Error('boom');
        })();
        await expect(interpret(withBank(driver, body), { driver })).rejects.toThrow('boom');
        expect(sendsOf(driver)).toEqual(['body', 'close bank']);
    });

    test('an open that timed out but landed late is still closed', async () => {
        // The bank shows two ticks after openBank gave up, inside the wait for a late open.
        const late = idle.series(OPEN_BANK_WAIT_TICKS + 3, (w, i) => (i > OPEN_BANK_WAIT_TICKS + 1 ? w.bank([]) : w));
        const driver = asDriver(late);
        const body = (function* () {})();
        const r = await interpret(withBank(driver, body), { driver });
        expect(r).toMatchObject({ kind: 'returned', value: { ok: false, reason: 'timeout' } });
        expect([...new Set(sendsOf(driver))]).toEqual(['Bank Bank booth', 'close bank']);
        expect(sendsOf(driver).at(-1)).toBe('close bank');
        expect(driver.state().bank.isOpen).toBe(false);
    });
});

describe('packetAmounts', () => {
    test('one press for a button amount, All for everything, else 10s, 5s and 1s, and X past ten packets', () => {
        expect(packetAmounts(5, 100)).toEqual([5]);
        expect(packetAmounts(7, 7)).toEqual([-1]);
        expect(packetAmounts(17, 100)).toEqual([10, 5, 1, 1]);
        expect(packetAmounts(700, 1000)).toEqual([700]);
    });
});

const tripMoves = (w: World) => {
    const s = w.build();
    return [
        { deposit: s.inventory.find(i => i.name === 'Logs')!, amount: 'all' as const },
        { deposit: s.inventory.find(i => i.name === 'Oak logs')!, amount: 'all' as const },
        { withdraw: s.bank.items.find(i => i.name === 'Bones')!, amount: 3 },
    ];
};

const fourOfEach = (w: World) => w.build().bank.items.map(row => ({ withdraw: row, amount: 4 }));

/** bankWorld, noting how many packets each tick was sent. */
const counting = (perTick: Map<number, number>, react = bankWorld): TimelineOptions['react'] => {
    return (a, st) => {
        perTick.set(st.tick, (perTick.get(st.tick) ?? 0) + 1);
        return react(a, st);
    };
};

/** bankWorld, with a walk click shutting the bank as it does in the game. */
const walkShuts: TimelineOptions['react'] = (a, s) =>
    bankWorld(a.type === 'walkTo' ? { type: 'closeModal', reason: a.reason } : a, s);

/** The bank world, but a hit shuts it on the withdrawal, `bones` of which came. */
const shutBy =
    (bones: number): TimelineOptions['react'] =>
    (a, s) =>
        a.type === 'bankWithdraw' ? st => world(st).inv('Bones', bones).bank(false).build() : bankWorld(a, s);
/** Five Bones asked for as the bank is shut so. */
const takeAsShut = async (bones: number) => {
    const driver = new TimelineDriver([opened.build()], { react: shutBy(bones) });
    const from = driver.state().tick;
    const ctx = { ...OP_ALONE, state: () => driver.state() };
    const run = await interpret(transfer(ctx, [{ withdraw: BANK, amount: 5 }]), { driver });
    if (run.kind !== 'returned') throw new Error(run.kind);
    return { result: run.value[0]!, ticks: driver.state().tick - from };
};

describe('transfer', () => {
    test('a bank something else shuts ends the wait two ticks on, with what had come by then', async () => {
        const none = await takeAsShut(0);
        expect(none.result.ok).toBe(false);
        expect(none.ticks).toBeLessThanOrEqual(3);
        expect((await takeAsShut(5)).result.ok).toBe(true);
    });
    test('a counted deposit over ten packets is one X press, which the client answers itself', async () => {
        const pack = idle.bank([]).inv('Coins', 5000);
        const coins = pack.build().inventory.find(i => i.name === 'Coins')!;
        const { sends } = await runOp(pack.series(1), ctx => transfer(ctx, [{ deposit: coins, amount: 777 }]), {
            react: bankWorld,
        });
        expect(sends[0]).toEqual({ type: 'bankDeposit', slot: coins.slot, amount: 777, reason: 'deposit Coins' });
        expect(sends.every(a => a.type === 'bankDeposit')).toBe(true);
    });
    test('a withdrawal that fills the pack is one All, deposits ahead of it making the room', async () => {
        const full = idle.bank([{ name: 'Copper ore', count: 100 }]);
        let pack = full.inv('Logs', 2);
        for (let i = 0; i < 4; i++) pack = pack.inv(`Junk ${i}`, 1, { id: 20_000 + i });
        const s = pack.build();
        const logs = s.inventory.find(i => i.name === 'Logs')!;
        const { sends } = await runOp(
            pack.series(1),
            ctx =>
                transfer(ctx, [
                    { deposit: logs, amount: 'all' },
                    { withdraw: s.bank.items[0]!, amount: 24 },
                ]),
            { react: bankWorld },
        );
        expect(sends.map(a => (a.type === 'bankWithdraw' || a.type === 'bankDeposit' ? a.amount : null))).toEqual([
            -1, -1,
        ]);
    });

    const trip = opened.inv('Logs', 3).inv('Oak logs', 1);
    test('sends every move and the close together, confirms once and records the bank', async () => {
        const noted: BankNote[] = [];
        const { result, sends, driver } = await runOp(
            trip.series(1),
            ctx =>
                transfer({ ...ctx, state: ctx.state.bind(ctx), noteBank: c => noted.push(c) }, tripMoves(trip), {
                    close: true,
                }),
            { react: bankWorld },
        );
        expect(result.map(r => r.ok)).toEqual([true, true, true]);
        expect(sends.map(a => a.type)).toEqual([
            'bankDeposit',
            'bankDeposit',
            'bankWithdraw',
            'bankWithdraw',
            'bankWithdraw',
            'closeModal',
        ]);
        expect(driver.state().tick).toBe(1);
        expect(driver.state().bank.isOpen).toBe(false);
        const counts = new Map(Object.entries({ Bones: 2, 'Copper ore': 20, Logs: 3, 'Oak logs': 1 }));
        expect(noted).toEqual(['moving', { counts, sure: true }]);
    });

    test('a stop on the state that first shows the pack emptied still records the deposit', async () => {
        // The plan `until` case: the close goes with the deposit, so no bank update ever comes.
        const full = opened.inv('Logs', 3);
        const memory = bankMemory();
        const driver = watchBank(new TimelineDriver([full.build(), opened.bank(false).tick(1).build()], {}), memory);
        const r = await interpret(
            transfer({ ...OP_ALONE, ...driver }, [{ deposit: full.build().inventory[0]!, amount: 'all' }], {
                close: true,
            }),
            { driver, onTick: s => (s.inventory.length === 0 ? 'plan until met' : null) },
        );
        expect(r.kind).toBe('cancelled');
        expect(memory.counts()?.get('Logs')).toBe(3);
    });

    test('a stop before the pack shows the moves leaves the bank not sure', async () => {
        const full = opened.inv('Logs', 3);
        const noted: BankNote[] = [];
        const driver = Object.assign(new TimelineDriver([full.build(), full.tick(1).build()], {}), {
            noteBank: (n: BankNote) => noted.push(n),
        });
        const r = await interpret(
            transfer(driver, [{ deposit: full.build().inventory[0]!, amount: 'all' }], { close: true }),
            { driver, onTick: s => (s.tick > 0 ? 'stopped' : null) },
        );
        expect(r.kind).toBe('cancelled');
        expect(noted).toEqual(['moving', expect.objectContaining({ sure: false })]);
    });

    test('a full pack that shows some of a stack leaves the bank not sure, of an item that does not stack sure', async () => {
        for (const [name, before, after, junk, sure] of [
            ['Coins', 5, 46, 27, false],
            ['Pot', 1, 3, 25, true],
        ] as [string, number, number, number, boolean][]) {
            const holding = (n: number) =>
                opened
                    .bank([{ name, count: 1000 }])
                    .inv('Junk', junk, { id: 500 })
                    .inv(name, n);
            const full = holding(before).build();
            const noted: BankNote[] = [];
            const driver = Object.assign(new TimelineDriver([full, holding(after).tick(1).build()], {}), {
                noteBank: (n: BankNote) => noted.push(n),
            });
            await interpret(transfer(driver, [{ withdraw: full.bank.items[0]!, amount: 44 }], { close: true }), {
                driver,
                onTick: s => (s.tick > 0 ? 'stopped' : null),
            });
            expect(noted).toEqual(['moving', expect.objectContaining({ sure })]);
        }
    });

    test('a bank update a tick after the pack update is not waited for, and the record holds the deposit', async () => {
        const full = opened.inv('Logs', 3);
        const memory = bankMemory();
        const stale = opened.tick(1).build();
        const updated = opened
            .bank([...opened.build().bank.items, { name: 'Logs', count: 3 }])
            .tick(2)
            .build();
        const timeline = new TimelineDriver([full.build(), stale, updated], {});
        const driver = watchBank(timeline, memory);
        const r = await interpret(
            transfer({ ...OP_ALONE, ...driver }, [{ deposit: full.build().inventory[0]!, amount: 'all' }]),
            {
                driver,
            },
        );
        expect(r.kind).toBe('returned');
        expect(timeline.state().tick).toBe(1);
        expect(memory.counts()?.get('Logs')).toBe(3);
        await driver.nextTick();
        expect(memory.counts()?.get('Logs')).toBe(3);
    });

    test('only what is missing is sent again, once the inventory stands still', async () => {
        let dropped = false;
        const { result, sends } = await runOp(trip.series(1), ctx => transfer(ctx, tripMoves(trip)), {
            react: (a, s) => {
                if (a.type === 'bankWithdraw' && !dropped) {
                    dropped = true;
                    return undefined;
                }
                return bankWorld(a, s);
            },
        });
        expect(result.map(r => r.ok)).toEqual([true, true, true]);
        expect(sends.slice(5).map(a => a.reason)).toEqual(['withdraw Bones']);
    });

    // Six withdrawals of four ones: 24 packets, so five moves in the first send and the sixth with the close.
    const rows = Array.from({ length: 6 }, (_, i) => ({ name: `Ore ${i}`, id: 30_000 + i, count: 100 }));
    const many = idle.bank(rows);
    test('over BATCH_PACKETS packets go in two sends, the close only with the last', async () => {
        const perTick = new Map<number, number>();
        const { result, sends, driver } = await runOp(
            many.series(1),
            ctx => transfer(ctx, fourOfEach(many), { close: true }),
            { react: counting(perTick) },
        );
        expect(result.map(r => r.ok)).toEqual(Array(6).fill(true));
        expect(sends).toHaveLength(25);
        expect(sends.findIndex(a => a.type === 'closeModal')).toBe(24);
        expect([...perTick.values()]).toEqual([20, 5]);
        expect(driver.state().tick).toBe(2);
    });

    test('what goes behind the last packet takes the place of the close, and its packets of the send', async () => {
        const walk: BotAction = { type: 'walkTo', x: 3200, z: 3430, running: true, reason: 'walk out' };
        const perTick = new Map<number, number>();
        const { result, sends } = await runOp(
            many.series(1),
            ctx =>
                transfer(ctx, fourOfEach(many), { close: true, behind: () => Array.from({ length: 5 }, () => walk) }),
            { react: counting(perTick, walkShuts) },
        );
        expect(result.map(r => r.ok)).toEqual(Array(6).fill(true));
        // Five behind leave 15 a send: three moves of four in the first, three and the walks in the second.
        expect([...perTick.values()]).toEqual([12, 17]);
        expect(sends.slice(-5)).toEqual(Array.from({ length: 5 }, () => walk));
        expect(sends.some(a => a.type === 'closeModal')).toBe(false);
    });

    test('a send of what had not gone yet is not a resend: a lost packet is still sent once more', async () => {
        let dropped = false;
        const perTick = new Map<number, number>();
        const { result } = await runOp(many.series(1), ctx => transfer(ctx, fourOfEach(many)), {
            react: counting(perTick, (a, s) => {
                if (a.type === 'bankWithdraw' && !dropped) {
                    dropped = true;
                    return undefined;
                }
                return bankWorld(a, s);
            }),
        });
        expect(result.map(r => r.ok)).toEqual(Array(6).fill(true));
        expect([...perTick.values()]).toEqual([20, 4, 1]);
    });

    test('what was lost with the game client goes to the next one', async () => {
        let lost = 0;
        const { result } = await runOp(carrying.series(1), ctx => deposit(ctx, LOGS), {
            respond: a =>
                a.type === 'bankDeposit' && lost++ === 0
                    ? { success: false, message: 'Bot not connected: not sent', reason: 'disconnected' }
                    : undefined,
            react: bankWorld,
        });
        expect(result).toMatchObject({ ok: true });
        expect(lost).toBe(2);
    });

    test('a click whose answer alone was lost is not sent twice', async () => {
        const gone = carrying.inv('Logs', 0);
        const { result, sends } = await runOp(
            [carrying.build(), carrying.tick(1).build(), gone.tick(2).build(), gone.tick(3).build()],
            ctx => deposit(ctx, LOGS),
            {
                respond: a =>
                    a.type === 'bankDeposit'
                        ? { success: false, message: 'line lost', reason: 'disconnected' }
                        : undefined,
            },
        );
        expect(result).toMatchObject({ ok: true });
        expect(sends.filter(a => a.type === 'bankDeposit')).toHaveLength(1);
    });

    test('a move the game refuses is not sent again', async () => {
        const full = trip.tick(1).message("You don't have enough inventory space.");
        const { result, sends, driver } = await runOp([trip.build(), full.build()], ctx =>
            transfer(ctx, tripMoves(trip)),
        );
        expect(result.every(r => !r.ok && r.reason === 'timeout')).toBe(true);
        expect(sends).toHaveLength(5);
        expect(driver.state().tick).toBeLessThan(BANK_TRANSFER_WAIT_TICKS);
    });
});
