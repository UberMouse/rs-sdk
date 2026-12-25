import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { brewPotion, cleanHerb, HERB_WAIT_TICKS } from '../../actions/herblore';
import { TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { world } from '../world';
import { runOp } from './harness';

const GRIMY = 205;
const CLEAN = 255;
const VIAL = 227;
const UNF = 97;
const CHOCOLATE = 1975;
const ENERGY = 3010;
const IDENTIFY = [{ text: 'Identify', opIndex: 1 }];
const kit = world().skill('Herblore', 30, 0).inv('Grimy harralander', 1, { id: GRIMY, options: IDENTIFY });
const herb = kit.build().inventory[0]!;

const brewing = world()
    .skill('Herblore', 30, 0)
    .inv('Unfinished potion', 1, { id: UNF })
    .inv('Chocolate dust', 1, { id: CHOCOLATE });
const unf = brewing.build().inventory[0]!;
const dust = brewing.build().inventory[1]!;

const runClean = (states: BotWorldState[], opts: TimelineOptions = {}) =>
    runOp(states, ctx => cleanHerb(ctx, herb), opts);

const runBrew = (states: BotWorldState[], opts: TimelineOptions = {}) =>
    runOp(states, ctx => brewPotion(ctx, dust, unf, ENERGY), opts);

describe('cleanHerb', () => {
    test('sends the Identify option on the herb and succeeds once it is gone', async () => {
        const { result, driver } = await runClean(
            kit.series(10, (w, i) =>
                i >= 2
                    ? w.inv('Grimy harralander', 0).inv('Harralander', 1, { id: CLEAN }).skill('Herblore', 30, 157)
                    : w,
            ),
        );
        expect(result).toEqual({ ok: true, xpGained: 157 });
        expect(driver.commands).toEqual([
            {
                type: 'send',
                action: { type: 'useInventoryItem', slot: 0, optionIndex: 1, reason: 'Identify Grimy harralander' },
            },
        ]);
    });

    test("the game's level refusal ends the wait at once", async () => {
        const { result, driver } = await runClean(
            kit.series(20, (w, i) => (i >= 2 ? w.message('You cannot identify this herb.') : w)),
        );
        expect(result).toMatchObject({ ok: false, reason: 'level-too-low' });
        expect(driver.state().tick).toBe(2);
    });

    test('a message from before the send is not an answer', async () => {
        const stale = kit.message('You cannot identify this herb.');
        const { result } = await runClean(stale.series(HERB_WAIT_TICKS + 2));
        expect(result.ok === false && result.reason).toBe('timeout');
    });
});

const made = (w: ReturnType<typeof world>) =>
    w
        .inv('Unfinished potion', 0)
        .inv('Chocolate dust', 0)
        .inv('Energy potion(3)', 1, { id: ENERGY })
        .skill('Herblore', 30, 1687);

describe('brewPotion', () => {
    test('uses the item on the target and succeeds once the potion arrives', async () => {
        const { result, driver } = await runBrew(brewing.series(10, (w, i) => (i >= 2 ? made(w) : w)));
        expect(result).toEqual({ ok: true, xpGained: 1687 });
        expect(driver.commands).toEqual([
            {
                type: 'send',
                action: {
                    type: 'useItemOnItem',
                    sourceSlot: 1,
                    targetSlot: 0,
                    reason: 'use Chocolate dust on Unfinished potion',
                },
            },
        ]);
    });

    test('an unfinished potion pays no xp but is a success', async () => {
        const herbs = world()
            .skill('Herblore', 30, 0)
            .inv('Harralander', 1, { id: CLEAN })
            .inv('Vial of water', 1, { id: VIAL });
        const [h, v] = herbs.build().inventory as [BotWorldState['inventory'][0], BotWorldState['inventory'][0]];
        const driver = new TimelineDriver(
            herbs.series(10, (w, i) =>
                i >= 2 ? w.inv('Harralander', 0).inv('Vial of water', 0).inv('Unfinished potion', 1, { id: UNF }) : w,
            ),
        );
        const r = await interpret(brewPotion(driver, h, v, UNF), { driver });
        expect(r).toEqual({ kind: 'returned', value: { ok: true, xpGained: 0 } });
    });

    test('the level message box (a dialog page) is level-too-low', async () => {
        const { result } = await runBrew(
            brewing.series(10, (w, i) =>
                i >= 2 ? w.recentDialog(['You need a Herblore level of at least 26 to make this potion.']) : w,
            ),
        );
        expect(result).toMatchObject({ ok: false, reason: 'level-too-low' });
    });

    test('a product already held does not count: one more must arrive', async () => {
        const holding = brewing.inv('Energy potion(3)', 1, { id: ENERGY });
        const { result } = await runBrew(holding.series(HERB_WAIT_TICKS + 2));
        expect(result.ok === false && result.reason).toBe('timeout');
    });
});
