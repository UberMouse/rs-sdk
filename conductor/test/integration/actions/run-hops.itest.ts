import { expect, test } from 'bun:test';
import { runHops } from '../../../actions/run-hops';
import { LOOP_ALTARS } from '../../../lib/runecraft-loop';
import { itestTimeout, withFixtureBot } from '../harness';
import { runLive } from './live';

// The Falador Teleport landing: the way to the Body ruins leaves the first loaded scene on the way.
const FALADOR = { x: 2965, z: 3378 };
const LOGIN_SETTLE_TICKS = 5;

test(
    'runHops runs from Falador to the last hop by the Body ruins',
    async () => {
        const { hops } = LOOP_ALTARS.body;
        const last = hops.at(-1)!;
        const out = await withFixtureBot({ position: FALADOR }, async ({ sdk }) => {
            await sdk.waitForTicks(LOGIN_SETTLE_TICKS);
            return runLive(sdk, ctx =>
                runHops(ctx, hops, s => s.player?.worldX === last.x && s.player.worldZ === last.z),
            );
        });
        expect(out.ok, JSON.stringify(out)).toBe(true);
    },
    itestTimeout({ taskMinutes: 2 }),
);
