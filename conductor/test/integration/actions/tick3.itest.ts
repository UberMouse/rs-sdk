import { expect, test } from 'bun:test';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { beat, beatItems } from '../../../actions/tick3';
import { LiveDriver } from '../../../core/drivers/live';
import { interpret } from '../../../core/interpret';
import { ticks } from '../../../core/op';
import { TICK_STALL_MS } from '../../../lib/engine';
import type { Sinks } from '../../../lib/task';
import { countItems } from '../../../lib/util';
import { itestTimeout, withFixtureBot } from '../harness';

const SINKS: Sinks = { event: () => {}, print: () => {}, screenshot: async () => null };

test(
    'a beat with nothing to click drops the cut: the log is not used',
    async () => {
        await withFixtureBot(
            {
                position: { x: 3220, z: 3228 },
                skills: { Fletching: 1 },
                inventory: [
                    { id: Items.KNIFE, count: 1 },
                    { id: Items.LOGS, count: 1 },
                ],
            },
            async ({ sdk }) => {
                const driver = new LiveDriver(sdk, SINKS, TICK_STALL_MS);
                try {
                    const items = beatItems(driver.state());
                    expect(items).not.toBeNull();
                    await interpret(
                        beat(items!, () => null),
                        { driver },
                    );
                    // A cut lands 2 ticks after its menu is answered; 6 is past it.
                    await interpret(ticks(6), { driver });
                } finally {
                    driver.close();
                }
                expect(countItems(sdk.getState()!, /^logs$/i)).toBe(1);
                expect(countItems(sdk.getState()!, /arrow shaft/i)).toBe(0);
            },
        );
    },
    itestTimeout({ extraMs: 30_000 }),
);
