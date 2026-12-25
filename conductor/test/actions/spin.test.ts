import { describe, expect, test } from 'bun:test';
import type { BotAction } from '../../../sdk/types';
import { SPIN_STALL_TICKS, spin } from '../../actions/spin';
import { type World, world } from '../world';
import { levelUp } from '../stops';
import { runOp } from './harness';

/** The wheel's menu: Wool then Flax, each Make X, Make 10, Make 5 and the product's own button (label after a literal "\n\n\n\n"). */
const MENU = ['Wool', 'Flax'].flatMap(p => ['Make X', 'Make 10', 'Make 5', `\\n\\n\\n\\n${p}`]);
const wheel = world().loc('Spinning wheel', 3209, 3213, { id: 2644, options: ['Spin', 'Examine'] });
const target = wheel.build().nearbyLocs[0]!;
const kit = wheel.skill('Crafting', 35, 0).inv('Flax', 10).tick(1);
const menu = (w: World) => w.dialog({ options: MENU });

const spinSend: BotAction = {
    type: 'interactLoc',
    x: 3209,
    z: 3213,
    locId: 2644,
    optionIndex: 1,
    reason: 'Spin Spinning wheel',
};
const click = (optionIndex: number, reason: string): BotAction => ({ type: 'clickDialogOption', optionIndex, reason });
const count = (value: number): BotAction => ({ type: 'submitCountDialog', value, reason: `spin ${value} flax` });

/**
 * Spin sent at tick 1, menu at ticks 2-3, the queue starting at tick 6 and spinning one every 2 ticks,
 * `n` of them at most (the strings are Bow strings, 375 xp each).
 */
const timeline = (n: number, held = 10, extra: (w: World, i: number) => World = w => w) =>
    Array.from({ length: 60 }, (_, k) => {
        const i = k;
        const done = i < 6 ? 0 : Math.min(Math.floor((i - 6) / 2) + 1, n);
        const w = kit
            .tick(i)
            .inv('Flax', held - done)
            .skill('Crafting', 35, 375 * done);
        return extra(i === 2 || i === 3 ? menu(w) : w, i).build();
    });

describe('spin', () => {
    test('Make X on the flax group, then the count, waits until all are spun', async () => {
        const { result, sends, driver } = await runOp(timeline(10), ctx => spin(ctx, target, 'flax'));
        expect(result).toEqual({ ok: true, spun: 10, xpGained: 3750 });
        // Flax is the second product: its group starts at option 4, so Make X is option 4 and its own button 7.
        expect(sends).toEqual([spinSend, click(4, 'spin flax (Make X)'), count(10)]);
        // The tenth lands at tick 6 + 2 * 9.
        expect(driver.state().tick).toBe(24);
    });

    test('one item clicks the product button and sends no count', async () => {
        const { result, sends } = await runOp(timeline(1, 1), ctx => spin(ctx, target, 'flax', 1));
        expect(result).toMatchObject({ ok: true, spun: 1 });
        expect(sends).toEqual([spinSend, click(7, 'spin flax')]);
    });

    test('a batch that stops early ends after SPIN_STALL_TICKS with the xp so far', async () => {
        const { result, driver } = await runOp(timeline(3), ctx => spin(ctx, target, 'flax'));
        expect(result).toEqual({ ok: true, spun: 3, xpGained: 1125 });
        expect(driver.state().tick).toBe(10 + SPIN_STALL_TICKS);
    });

    test('a level-up ends the batch at once', async () => {
        const { result, driver } = await runOp(
            timeline(10, 10, (w, i) => (i >= 9 ? levelUp(w.skill('Crafting', 36, 1000 + 375 * 2)) : w)),
            ctx => spin(ctx, target, 'flax'),
        );
        expect(result).toMatchObject({ ok: true });
        expect(driver.state().tick).toBe(9);
    });
});
