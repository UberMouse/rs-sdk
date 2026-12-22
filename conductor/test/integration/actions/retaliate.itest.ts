import { expect, test } from 'bun:test';
import { setAutoRetaliate } from '../../../actions/retaliate';
import { TICK_MS } from '../../../lib/util';
import { itestTimeout, withFixtureBot } from '../harness';
import { runLive } from './live';

const LOGIN_SETTLE_TICKS = 5;

test(
    'auto retaliate goes off and on again',
    async () => {
        const out = await withFixtureBot({ position: { x: 3222, z: 3218 } }, async ({ sdk }) => {
            await sdk.waitForTicks(LOGIN_SETTLE_TICKS);
            const off = await runLive(sdk, () => setAutoRetaliate(false));
            const whileOff = sdk.getState()?.autoRetaliateEnabled;
            const on = await runLive(sdk, () => setAutoRetaliate(true));
            return { off, whileOff, on, after: sdk.getState()?.autoRetaliateEnabled };
        });
        expect(out, JSON.stringify(out)).toEqual({ off: { ok: true }, whileOff: false, on: { ok: true }, after: true });
    },
    itestTimeout({ extraMs: LOGIN_SETTLE_TICKS * TICK_MS + 15_000 }),
);
