import { describe, expect, test } from 'bun:test';
import { RETALIATE_TRIES, RETALIATE_WAIT_TICKS, setAutoRetaliate } from '../../actions/retaliate';
import { world } from '../world';
import { runOp } from './harness';

const off = world().autoRetaliate(false);
const on = world().autoRetaliate(true);

describe('setAutoRetaliate', () => {
    test('clicks the on button and succeeds once the state reports it', async () => {
        const { result, sends } = await runOp([off.build(), on.tick(1).build()], () => setAutoRetaliate(true));
        expect(result).toEqual({ ok: true });
        expect(sends).toEqual([{ type: 'clickComponent', componentId: 150, reason: 'auto retaliate on' }]);
    });

    test('clicks the off button', async () => {
        const { result, sends } = await runOp([on.build(), off.tick(1).build()], () => setAutoRetaliate(false));
        expect(result).toEqual({ ok: true });
        expect(sends[0]).toMatchObject({ componentId: 151 });
    });

    test('a value that never changes is a timeout, after its tick budget', async () => {
        const { result, driver } = await runOp(on.series(1), () => setAutoRetaliate(false));
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
        expect(driver.state().tick).toBe(RETALIATE_WAIT_TICKS);
    });

    test('a click the server ignores (the player delayed) is sent once more', async () => {
        const states = [...on.series(RETALIATE_WAIT_TICKS / RETALIATE_TRIES + 1), off.tick(5).build()];
        const { result, sends } = await runOp(states, () => setAutoRetaliate(false));
        expect(result).toEqual({ ok: true });
        expect(sends).toHaveLength(RETALIATE_TRIES);
    });

    test('a refused click is send-failed, with nothing waited for', async () => {
        const { result, driver } = await runOp(on.series(1), () => setAutoRetaliate(false), {
            respond: () => ({ success: false, message: 'no client' }),
        });
        expect(result).toEqual({ ok: false, reason: 'send-failed', message: 'no client' });
        expect(driver.ticksElapsed).toBe(0);
    });
});
