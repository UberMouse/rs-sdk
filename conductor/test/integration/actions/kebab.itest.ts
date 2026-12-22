import { expect, test } from 'bun:test';
import { buyKebabs, KEBAB, kebabMemory, SELLER } from '../../../actions/kebab';
import { LiveDriver } from '../../../core/drivers/live';
import { interpret } from '../../../core/interpret';
import { TICK_STALL_MS } from '../../../lib/engine';
import type { Sinks } from '../../../lib/task';
import { countItems } from '../../../lib/util';
import { itestTimeout, withFixtureBot } from '../harness';

// Inside the Al Kharid kebab shop, beside the seller's spawn. The smoke test starts at the bank and only buys from him
// too; he sells without limit.
const SHOP = { x: 3273, z: 3180 };
const COINS = 995;
const SINKS: Sinks = { event: () => {}, print: () => {}, screenshot: async () => null };

test(
    'buyKebabs buys several kebabs for a coin each',
    async () => {
        await withFixtureBot({ position: SHOP, inventory: [{ id: COINS, count: 10 }] }, async ({ sdk }) => {
            const ready = await sdk.waitForCondition(s => s.nearbyNpcs.some(n => SELLER.test(n.name)), 20_000);
            const seller = ready.nearbyNpcs.find(n => SELLER.test(n.name))!;
            const driver = new LiveDriver(sdk, SINKS, TICK_STALL_MS);
            try {
                const r = await interpret(buyKebabs(driver, seller.index, 4, kebabMemory()), { driver });
                expect(r).toEqual({ kind: 'returned', value: { ok: true, bought: 4 } });
            } finally {
                driver.close();
            }
            const after = sdk.getState()!;
            expect(countItems(after, KEBAB)).toBe(4);
            expect(countItems(after, /^coins$/i)).toBe(6);
        });
    },
    itestTimeout({ extraMs: 60_000 }),
);
