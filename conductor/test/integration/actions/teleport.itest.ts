import { expect, test } from 'bun:test';
import { countItems } from '../../../lib/util';
import { castWhenFree, TELEPORTS } from '../../../actions/teleport';
import { itestTimeout, withFixtureBot } from '../harness';
import { runLive } from './live';

const LOGIN_SETTLE_TICKS = 5;
const LAWS = 5;

test(
    'castWhenFree spends one cast however often it clicks',
    async () => {
        const out = await withFixtureBot(
            {
                // Inside the essence mine, where nothing blocks a teleport.
                position: { x: 2907, z: 4836 },
                skills: { Magic: 37 },
                inventory: [
                    { id: 563, count: LAWS },
                    { id: 555, count: 5 },
                    { id: 556, count: 15 },
                ],
            },
            async ({ sdk }) => {
                await sdk.waitForTicks(LOGIN_SETTLE_TICKS);
                const r = await runLive(sdk, ctx => castWhenFree(ctx, TELEPORTS.falador));
                return { r, laws: countItems(sdk.getState()!, /^law rune$/i) };
            },
        );
        expect(out.r.ok, JSON.stringify(out)).toBe(true);
        expect(out.laws).toBe(LAWS - 1);
    },
    itestTimeout({ taskMinutes: 1 }),
);
