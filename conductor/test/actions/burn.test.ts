import { describe, expect, test } from 'bun:test';
import type { BotAction } from '../../../sdk/types';
import { burn } from '../../actions/burn';
import { type World, world } from '../world';
import { runOp } from './harness';

const LOGS = /^logs$/i;
const kit = world().skill('Firemaking', 1, 0).inv('Tinderbox', 1).inv('Logs', 2).tick(1);
/** The fire caught: one log gone, 40 xp. */
const lit = (w: World) => w.inv('Logs', 1).skill('Firemaking', 1, 40);
const light: BotAction = { type: 'useItemOnItem', sourceSlot: 0, targetSlot: 1, reason: 'light Logs' };

describe('burn', () => {
    test('uses the tinderbox on the logs and succeeds on Firemaking xp', async () => {
        const { result, sends } = await runOp([kit.build(), kit.tick(2).build(), lit(kit.tick(5)).build()], ctx =>
            burn(ctx, LOGS),
        );
        expect(result).toEqual({ ok: true, xpGained: 40 });
        expect(sends).toEqual([light]);
    });

    test("a refused tile is cant-light-here, with the game's message", async () => {
        const refused = kit.tick(3).message("You can't light a fire here.");
        const { result, driver } = await runOp([kit.build(), refused.build()], ctx => burn(ctx, LOGS));
        expect(result).toMatchObject({ ok: false, reason: 'cant-light-here' });
        expect(driver.state().tick).toBe(3);
    });

    test('a refusal from before the light does not count', async () => {
        const old = kit.message("You can't light a fire here.");
        const { result } = await runOp([old.build(), lit(old.tick(4)).build()], ctx => burn(ctx, LOGS));
        expect(result).toEqual({ ok: true, xpGained: 40 });
    });

    test('too low a level is level-too-low', async () => {
        const oak = world().skill('Firemaking', 1, 0).inv('Tinderbox', 1).inv('Oak logs', 1).tick(1);
        const msg = 'You need a Firemaking level of 15 to burn Oak logs.';
        const { result } = await runOp([oak.build(), oak.tick(2).message(msg).build()], ctx =>
            burn(ctx, /^oak logs$/i),
        );
        expect(result).toEqual({ ok: false, reason: 'level-too-low', message: msg });
    });
});
