import { expect, test } from 'bun:test';
import { buyKebabs, KEBAB, kebabMemory, SELLER } from '../../../actions/kebab';
import { countItems } from '../../../lib/util';
import { itestTimeout, withFixtureBot } from '../harness';
import { runLive } from './live';

// Inside the Al Kharid kebab shop, beside the seller's spawn. The smoke test starts at the bank and only buys from him
// too; he sells without limit.
const SHOP = { x: 3273, z: 3180 };
const COINS = 995;

test(
    'buyKebabs buys several kebabs for a coin each',
    async () => {
        await withFixtureBot({ position: SHOP, inventory: [{ id: COINS, count: 10 }] }, async ({ sdk }) => {
            const ready = await sdk.waitForCondition(s => s.nearbyNpcs.some(n => SELLER.test(n.name)), 20_000);
            const seller = ready.nearbyNpcs.find(n => SELLER.test(n.name))!;
            const r = await runLive(sdk, ctx => buyKebabs(ctx, seller.index, 4, kebabMemory()));
            expect(r).toEqual({ ok: true, bought: 4 });
            const after = sdk.getState()!;
            expect(countItems(after, KEBAB)).toBe(4);
            expect(countItems(after, /^coins$/i)).toBe(6);
        });
    },
    itestTimeout({ extraMs: 60_000 }),
);
