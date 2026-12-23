// How much of an order goes out on one state (buyPackets), and what stops the rest of it: another player may sell to the
// shelf in the ticks between the state and the purchase.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { type Buying, buyAll, buyPackets, dumpAdvantage } from '../../actions/shop';
import { configId } from '../../lib/packs';
import { resetShopLedger, serverSum } from '../../lib/shop-ledger';
import { shopLayouts } from '../../lib/shop-stock';
import { world } from '../world';
import { runOp } from './harness';

const PRICES = { buyMultiplier: 600, sellMultiplier: 1000, haggle: 10 };
const COST: Record<string, number> = { lawrune: 40, naturerune: 20, airrune: 4, staff_of_air: 1500 };
const idOf = (obj: string) => configId('obj', obj)!;

/** The Magic Guild's rune shop open, `over` of the named items more on the shelf than its own stock. */
function guild(over: Record<string, number> = {}, tick = 0): BotWorldState {
    const layout = shopLayouts().find(l => l.name === 'magicguildshop')!;
    const names = new Map(Object.keys(COST).map(n => [idOf(n), n]));
    const lines = layout.stock.map(({ id, count }) => {
        const name = names.get(id) ?? `other ${id}`;
        return { name, id, count: count + (over[name] ?? 0), buyPrice: COST[name] ?? 5 };
    });
    const s = world().tick(tick).inv('Coins', 100_000).shop(lines, {}, 'Magic Guild Store').build();
    return { ...s, shop: { ...s.shop, shopConfig: PRICES } };
}
const order = (obj: string, requested: number): Buying => ({
    id: idOf(obj),
    name: obj,
    requested,
    before: 0,
    refusedSend: null,
    refusal: null,
});
const packets = (s: BotWorldState, ...orders: Buying[]) =>
    buyPackets(s, orders, 20).map(p => [p.b.name, p.action.type === 'shopBuy' ? p.action.amount : 0] as const);
const units = (s: BotWorldState, ...orders: Buying[]) => packets(s, ...orders).reduce((n, [, u]) => n + u, 0);
const lineOf = (s: BotWorldState, obj: string) => s.shop.shopItems.find(i => i.id === idOf(obj))!;
const worst = (s: BotWorldState, obj: string, sent: number[]) =>
    dumpAdvantage(
        s.shop,
        lineOf(s, obj),
        sent.map((u, at) => ({ at, units: u })),
        2,
    );

beforeEach(() => {
    resetShopLedger();
    serverSum(0);
});
afterEach(resetShopLedger);

describe('buyPackets', () => {
    test('cheap runes still go by the dozen packets', () => {
        expect(units(guild(), order('airrune', 500))).toBeGreaterThanOrEqual(150);
    });

    test('of dear ones only as many as a shelf filled up meanwhile cannot make too much of', () => {
        const s = guild();
        for (const obj of ['lawrune', 'naturerune']) {
            const sent = packets(s, order(obj, 500)).map(([, u]) => u);
            expect(sent.length).toBeLessThan(20);
            expect(worst(s, obj, sent)).toBeLessThanOrEqual(500);
            expect(worst(s, obj, [...sent, 10])).toBeGreaterThan(500);
        }
        expect(units(s, order('naturerune', 500))).toBeGreaterThan(units(s, order('lawrune', 500)));
    });

    test('however empty the shelf, never what could end the status should others fill it', () => {
        expect(units(guild({ lawrune: -250 }), order('lawrune', 450))).toBe(27);
    });

    test('less goes out as less may be saved in all, but no order crawls', () => {
        const full = units(guild(), order('lawrune', 500));
        serverSum(300);
        const some = units(guild(), order('lawrune', 500));
        expect(some).toBeLessThan(full);
        serverSum(500);
        expect(packets(guild(), order('lawrune', 500))).toEqual([
            ['lawrune', 1],
            ['lawrune', 1],
        ]);
        expect(units(guild(), order('naturerune', 500))).toBe(5);
        expect(some).toBeGreaterThan(1);
    });

    test('one single dear item goes at once, and with nothing left to risk by itself', () => {
        expect(packets(guild(), order('staff_of_air', 1), order('airrune', 10))).toEqual([['staff_of_air', 1]]);
        expect(packets(guild(), order('airrune', 10), order('staff_of_air', 1))).toEqual([['airrune', 10]]);
    });

    test('the items of a send share what may be saved: one behind others gets less', () => {
        const s = guild();
        const behind = packets(s, order('airrune', 150), order('lawrune', 500)).filter(([n]) => n === 'lawrune');
        expect(behind.reduce((n, [, u]) => n + u, 0)).toBeLessThan(units(s, order('lawrune', 500)));
    });
});

/** Each purchase lands on the next tick, and with the first of them `dumped` more Law runes are on the shelf. */
const selling = (dumped: number) => {
    let bought = 0;
    return (a: BotAction) => {
        if (a.type !== 'shopBuy') return undefined;
        bought += a.amount;
        const total = bought;
        return (s: BotWorldState): BotWorldState => {
            const next = guild({ lawrune: dumped - total }, s.tick);
            const inventory = world()
                .inv('Coins', 100_000)
                .inv('Law rune', total, { id: idOf('lawrune') })
                .build();
            return { ...next, inventory: inventory.inventory };
        };
    };
};

const run = (dumped: number) =>
    runOp(
        Array.from({ length: 60 }, (_, t) => guild({}, t)),
        ctx => buyAll(ctx, [{ target: /^lawrune$/i, amount: 150 }]),
        { react: selling(dumped) },
    );

describe('buyAll while others sell', () => {
    test('an order larger than one send arrives in full', async () => {
        const { result, sends } = await run(0);
        expect(result[0]).toMatchObject({ ok: true, amountBought: 150 });
        expect(sends.length).toBe(20);
    });

    test('the state that shows a surplus stops the rest: overstocked, with what had arrived', async () => {
        const { result, sends } = await run(100);
        const first = units(guild(), order('lawrune', 150));
        expect(result[0]).toMatchObject({ ok: false, reason: 'overstocked', amountBought: first });
        expect(sends.reduce((n, a) => n + (a.type === 'shopBuy' ? a.amount : 0), 0)).toBe(first);
    });
});
