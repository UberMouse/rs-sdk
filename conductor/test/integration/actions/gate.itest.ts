import { expect, test } from 'bun:test';
import { GNOME_GATE, passGate } from '../../../actions/gate';
import { dialogGuard } from '../../../lib/interrupts';
import { itestTimeout, withFixtureBot } from '../harness';
import { guardOn, runLive } from './live';

// Just south of the Gnome Stronghold gate; only the travel smoke (east of it, x 2506) is near.
const STAND = GNOME_GATE.stand;
const BODY_MS = 60_000;

test(
    'passGate opens the Gnome gate (declining Femi if he asks) and ends through it',
    async () => {
        await withFixtureBot({ position: STAND }, async ({ sdk }) => {
            const guard = guardOn(dialogGuard, sdk).guard;
            const r = await runLive(sdk, ctx => passGate(ctx, GNOME_GATE), [guard]);
            expect(r, JSON.stringify(r)).toEqual({ ok: true });
            const p = sdk.getState()!.player!;
            expect(p.worldZ).toBeGreaterThanOrEqual(GNOME_GATE.throughZ);
            // Already through: nothing to do.
            const again = await runLive(sdk, ctx => passGate(ctx, GNOME_GATE), [guard]);
            expect(again).toEqual({ ok: true });
        });
    },
    itestTimeout({ extraMs: BODY_MS }),
);
