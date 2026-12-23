import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActionResult, BotWorldState, GameMessage } from '../../../sdk/types';
import { type BuyResult, buyAll } from '../../actions/shop';
import { LiveDriver } from '../../core/drivers/live';
import { interpret } from '../../core/interpret';
import type { IronmanStatus } from '../../lib/ironman-status';
import { configId } from '../../lib/packs';
import { auditPurchases, savedByPaid } from '../../lib/shop-audit';
import {
    answerMissed,
    buyingStopped,
    forgetStops,
    heldBack,
    keepPrices,
    leftInAll,
    leftInLife,
    openShopLedger,
    resetShopLedger,
    savedSoFar,
    serverSum,
    stopBuying,
    strayMayLand,
} from '../../lib/shop-ledger';
import { shopLayouts } from '../../lib/shop-stock';
import { world } from '../world';

const TITLE = 'Magic Guild Store';
const COST: Record<string, number> = { lawrune: 40, naturerune: 20, airrune: 4, waterrune: 4, staff_of_air: 1500 };
const NAME: Record<string, string> = {
    lawrune: 'Law rune',
    naturerune: 'Nature rune',
    airrune: 'Air rune',
    waterrune: 'Water rune',
    staff_of_air: 'Staff of air',
};
const idOf = (obj: string) => configId('obj', obj)!;
const GUILD = shopLayouts().find(l => l.name === 'magicguildshop')!;
const objOf = new Map(Object.keys(COST).map(n => [idOf(n), n]));

/** shop.rs2: the price of the next unit with `over` too many on the shelf; the Guild's step is 10. */
const priceOf = (cost: number, over: number) =>
    Math.max(1, Math.trunc((cost * Math.max(100, 1000 - Math.min(1000, Math.max(-5000, over * 10)))) / 1000));

/** What others do to the shelves before (or `after`) the bot's packets of a tick are read. */
type Others = (tick: number, queued: string[]) => { obj: string; units: number; after?: boolean }[];

/** The Guild's rune shop as the server runs it, five packets a tick, and the bot's client on it. */
class Guild {
    /** What the server has counted: shop.rs2 buy_item, Player.ironmanShopBuy. */
    saved = 0;
    asks = 0;
    answers = true;
    /** The client shuts the shop on this tick, behind that tick's packets. */
    shutsAt = Infinity;
    /** The client shows an empty state with the tick set back on this one: a new login. */
    relogsAt = Infinity;
    private tick = 1;
    private coins = 1_000_000;
    /** Ticks a packet takes longer than it should. */
    late: () => number = () => 0;
    /** Packets leave the client and never arrive. */
    loses = false;
    ironman = true;
    source: IronmanStatus['source'] = 'live';
    /** The ticks of the last order. */
    took = 0;
    /** Prices asked for, and what the server has said of them. */
    prices = 0;
    private said: GameMessage[] = [];
    private readonly over = new Map<string, number>();
    private readonly held = new Map<string, number>();
    /** In order, whatever each is; `units` 0 asks for the price. */
    private queue: { obj: string; units: number; from: number }[] = [];
    readonly sent: { obj: string; units: number; from: number }[] = [];
    private readonly listeners = new Set<(s: BotWorldState) => void>();
    state: BotWorldState = this.build();
    readonly sdk = {
        getState: () => this.state,
        getConnectionState: () => 'connected',
        onStateUpdate: (l: (s: BotWorldState) => void) => (this.listeners.add(l), () => this.listeners.delete(l)),
        onConnectionStateChange: () => () => {},
        sendShopBuy: async (slot: number, units: number): Promise<ActionResult> => {
            const packet = { obj: objOf.get(GUILD.stock[slot]!.id)!, units, from: this.tick + this.late() };
            if (!this.loses) this.queue.push(packet);
            this.sent.push(packet);
            return { success: true, message: 'ok' };
        },
        sendClickComponentWithOption: async (
            component: number,
            option: number,
            slot: number,
        ): Promise<ActionResult> => {
            expect([component, option]).toEqual([3900, 1]);
            this.prices++;
            const obj = objOf.get(GUILD.stock[slot]!.id) ?? `other ${GUILD.stock[slot]!.id}`;
            if (!this.loses) this.queue.push({ obj, units: 0, from: this.tick + this.late() });
            return { success: true, message: 'ok' };
        },
    };

    constructor(private readonly others: Others = () => []) {
        this.audit();
    }

    have = (obj: string) => this.held.get(obj) ?? 0;

    /** A run starts on this client. */
    audit() {
        this.listeners.clear();
        const read = async (): Promise<IronmanStatus> => {
            this.asks++;
            if (!this.answers) throw new Error('HTTP 502');
            const none = { ironman: this.ironman, reason: 'none', pvpXp: 0, pvpXpLimit: 10_000, source: this.source };
            return { ...none, shopAdvantageGp: this.saved, shopAdvantageGpLimit: 1_000 };
        };
        auditPurchases(this.sdk, { read, warn: () => {} });
    }

    private build(): BotWorldState {
        const lines = GUILD.stock.map(({ id, count }) => {
            const obj = objOf.get(id) ?? '';
            return {
                name: obj || `other ${id}`,
                id,
                count: count + (this.over.get(obj) ?? 0),
                buyPrice: COST[obj] ?? 5,
            };
        });
        let w = world().tick(this.tick).inv('Coins', this.coins);
        for (const [obj, n] of this.held) w = w.inv(NAME[obj]!, n, { id: idOf(obj) });
        const s = w.shop(this.tick >= this.shutsAt ? false : lines, {}, TITLE).build();
        const shopConfig = { buyMultiplier: 600, sellMultiplier: 1000, haggle: 10 };
        return {
            ...s,
            gameMessages: this.said,
            tickEnd: true,
            shop: s.shop.isOpen ? { ...s.shop, shopConfig } : s.shop,
        };
    }

    private say(text: string) {
        const m = { type: 0, text, sender: '', tick: this.tick, observationId: this.said.length + 1, fromSelf: false };
        this.said = [m, ...this.said];
    }

    async pass(ticks: number) {
        for (let i = 0; i < ticks; i++) {
            this.step();
            await new Promise(r => setImmediate(r));
        }
    }

    /** The shelves as the shop has them again. */
    rest() {
        this.over.clear();
        this.step();
    }

    fill(obj: string, units: number) {
        this.over.set(obj, (this.over.get(obj) ?? 0) + units);
    }

    step() {
        this.tick++;
        const theirs = this.others(
            this.tick,
            this.queue.map(q => q.obj),
        );
        for (const o of theirs) if (!o.after) this.fill(o.obj, o.units);
        // one that is late holds up all behind it
        const waits = this.queue.findIndex(q => q.from >= this.tick);
        for (const { obj, units } of this.queue.splice(0, Math.min(5, waits < 0 ? 5 : waits))) {
            if (!units)
                this.say(
                    `${obj[0]!.toUpperCase()}${obj.slice(1)}: currently costs ${priceOf(COST[obj] ?? 5, this.over.get(obj) ?? 0)}gp.`,
                );
            for (let i = 0; i < units; i++) {
                const cost = COST[obj]!;
                const paid = priceOf(cost, this.over.get(obj) ?? 0);
                if (paid <= cost * 0.9) this.saved += cost - paid;
                this.coins -= paid;
                this.fill(obj, -1);
                this.held.set(obj, (this.held.get(obj) ?? 0) + 1);
            }
        }
        for (const o of theirs) if (o.after) this.fill(o.obj, o.units);
        if (this.tick >= this.shutsAt) this.queue = [];
        this.state = this.build();
        if (this.tick === this.relogsAt) this.state = { ...world().tick(0).build(), tickEnd: true };
        for (const l of this.listeners) l(this.state);
    }

    async buy(...orders: [string, number][]): Promise<BuyResult[]> {
        const driver = new LiveDriver(
            this.sdk as never,
            { event() {}, print() {}, screenshot: async () => null } as never,
            60_000,
        );
        let done: BuyResult[] | null = null;
        const op = buyAll(
            { state: () => driver.state() } as never,
            orders.map(([obj, amount]) => ({ target: new RegExp(`^${obj}$`, 'i'), amount })),
        );
        void interpret(op, { driver }).then(r => (done = r.kind === 'returned' ? r.value : []));
        const from = this.tick;
        for (let i = 0; i < 400; i++) {
            await new Promise(r => setImmediate(r));
            await new Promise(r => setImmediate(r));
            if (done) break;
            this.step();
        }
        this.took = this.tick - from;
        // whatever is under way lands
        for (let i = 0; i < 12; i++) this.step();
        await new Promise(r => setImmediate(r));
        driver.close();
        return done!;
    }
}

let dir: string;
const start = () => openShopLedger({ path: join(dir, 'l.json'), server: 'game', warn: () => {} });
/** Another account: nothing on disk, and the server has said it counted nothing (or, `answered` false, nothing). */
function clean(answered = true) {
    resetShopLedger();
    rmSync(join(dir, 'l.json'), { force: true });
    start();
    if (answered) serverSum(0);
}
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'audit-'));
    resetShopLedger();
    start();
    serverSum(0);
});
afterEach(() => {
    resetShopLedger();
    rmSync(dir, { recursive: true, force: true });
});

describe('what a purchase really saved', () => {
    test('an order arrives in full whatever is left to save', async () => {
        const g = new Guild();
        // with 300 and with nothing left the sends get smaller, one packet each at last: the order still arrives
        for (const sum of [300, 500]) {
            serverSum(sum);
            expect(await g.buy(['lawrune', 150])).toMatchObject([{ ok: true, amountBought: 150 }]);
        }
        expect(g.saved).toBe(0);
    });

    test('fifty Natures a tick, whole ticks each send; and never more than the shelf holds', async () => {
        const g = new Guild();
        g.fill('naturerune', -528);
        g.step();
        const from = g.sent.length;
        const r = await g.buy(['naturerune', 549], ['lawrune', 51]);
        expect(r).toMatchObject([
            { ok: false, reason: 'partial-fill', amountBought: 472 },
            { ok: true, amountBought: 51 },
        ]);
        const natures = g.sent.slice(from).filter(q => q.obj === 'naturerune');
        expect(natures.reduce((n, q) => n + q.units, 0)).toBe(472);
        const perSend = Map.groupBy(natures, q => q.from).values();
        expect([...perSend].slice(0, -1).every(q => q.length % 5 === 0)).toBe(true);
        expect([savedSoFar(), leftInLife()]).toEqual([0, 1000]);
    });

    test('and nothing is counted for a normal order', async () => {
        const g = new Guild();
        expect((await g.buy(['naturerune', 250], ['lawrune', 60])).every(r => r.ok)).toBe(true);
        expect([g.saved, savedSoFar(), leftInAll(), g.asks]).toEqual([0, 0, 500, 1]);
    });

    test('a dump between two packets is counted at once and stops the rest, for the other item too', async () => {
        let left = 100;
        const g = new Guild((tick, queued) => {
            if (!queued.length || !left) return [];
            left -= 50;
            return [{ obj: queued[0]!, units: 50 }];
        });
        const r = await g.buy(['naturerune', 70], ['lawrune', 150]);
        expect(r[0]).toMatchObject({ ok: false, reason: 'overstocked' });
        expect(g.saved).toBeGreaterThan(100);
        expect(savedSoFar()).toBe(g.saved);
        expect(g.saved).toBeLessThanOrEqual(500);
    });

    test('a seller at each of 36 orders in a row, on time and a tick late: never the 1,000', async () => {
        for (const late of [0, 1]) {
            resetShopLedger();
            rmSync(join(dir, 'l.json'), { force: true });
            start();
            serverSum(0);
            const g = new Guild((_, queued) => (queued.length ? [{ obj: queued[0]!, units: 50 }] : []));
            g.late = () => late;
            const objs = ['lawrune', 'naturerune', 'airrune', 'waterrune'];
            for (let i = 0; i < 36; i++) {
                await g.buy([objs[i % 4]!, 200]);
                g.rest();
            }
            expect(g.saved).toBeGreaterThan(300);
            expect(g.saved).toBeLessThanOrEqual(1000);
            expect(savedSoFar()).toBeGreaterThanOrEqual(g.saved);
        }
    });

    test('dumps on purpose, however large and from wherever the shelf was: one order never ends the status', async () => {
        for (const units of [100, 500, 5000])
            for (const below of [0, 600]) {
                resetShopLedger();
                rmSync(join(dir, 'l.json'), { force: true });
                start();
                serverSum(0);
                const g = new Guild((_, queued) => [...new Set(queued)].map(obj => ({ obj, units })));
                for (const obj of ['lawrune', 'waterrune', 'airrune']) g.fill(obj, -below);
                g.step();
                await g.buy(['lawrune', 150], ['waterrune', 200], ['airrune', 130]);
                if (!below) expect(g.saved).toBeGreaterThan(400);
                expect(g.saved).toBeLessThanOrEqual(1000);
            }
    });

    test('too little of a life left for one unit: nothing goes out, and the route is told', async () => {
        serverSum(970);
        const g = new Guild();
        g.saved = 970;
        expect(await g.buy(['lawrune', 5])).toMatchObject([{ ok: false, reason: 'status-at-risk', amountBought: 0 }]);
        expect(buyingStopped()).toContain('still an Iron Man');
        // and a silent server makes no difference to what is known
        g.answers = false;
        await g.pass(200);
        expect(buyingStopped()).not.toBeNull();
        // cheaper ones still fit
        expect(await g.buy(['naturerune', 5])).toMatchObject([{ ok: true }]);
        expect(g.saved).toBe(970);
    });

    test('a shop that shuts between packets: what had landed is counted', async () => {
        const g = new Guild((_, queued) => (queued.length ? [{ obj: queued[0]!, units: 50 }] : []));
        g.shutsAt = 2;
        const r = await g.buy(['lawrune', 150]);
        expect(r[0]!.ok).toBe(false);
        expect(g.saved).toBeGreaterThan(100);
        expect(savedSoFar()).toBe(g.saved);
    });

    test('a restart right after the dump, before its state: the worst is held back until the server has answered', async () => {
        const g = new Guild();
        const driver = new LiveDriver(g.sdk as never, { event() {}, print() {} } as never, 60_000);
        const slot = GUILD.stock.findIndex(l => l.id === idOf('lawrune'));
        await driver.send({ type: 'shopBuy', slot, amount: 10, reason: 'test' });
        driver.close();
        start();
        // ten Laws at a tenth of 40 coins each
        expect([savedSoFar(), leftInAll()]).toEqual([0, 140]);
        // once more before the answer: still held back
        start();
        expect(leftInAll()).toBe(140);
        // nor does an answer settle it that may come before the packets land
        serverSum(0);
        expect(leftInAll()).toBe(140);
        // a new run asks by itself once they have
        const next = new Guild();
        next.saved = 260;
        next.late = () => 15;
        await next.pass(9);
        expect([next.asks, leftInAll()]).toEqual([1, 0]);
        // the price asked for has come: whatever the last process sent is dealt with
        await next.pass(20);
        expect([next.asks, savedSoFar(), leftInAll()]).toEqual([2, 260, 240]);
        start();
        expect([savedSoFar(), leftInAll()]).toEqual([260, 240]);
    });

    test('a run asks at its start, whatever it runs, and once', async () => {
        start();
        const g = new Guild();
        g.saved = 480;
        for (let i = 0; i < 30; i++) g.step();
        await new Promise(r => setImmediate(r));
        expect([g.asks, savedSoFar(), leftInAll()]).toEqual([1, 480, 20]);
    });

    test('a new login with packets under way: held back, and the server asked once they have landed', async () => {
        for (const answers of [true, false]) {
            resetShopLedger();
            start();
            serverSum(0);
            const g = new Guild((_, queued) => (queued.length ? [{ obj: queued[0]!, units: 50 }] : []));
            g.step();
            await new Promise(r => setImmediate(r));
            const asks = g.asks;
            g.answers = answers;
            g.relogsAt = 3;
            await g.buy(['naturerune', 200]);
            expect(g.saved).toBeGreaterThan(0);
            expect(500 - leftInAll()).toBeGreaterThanOrEqual(g.saved);
            expect(g.asks).toBeGreaterThan(asks);
            if (answers) expect(savedSoFar()).toBe(g.saved);
            rmSync(join(dir, 'l.json'), { force: true });
        }
    });

    test('packets that land after ten ticks, on a flooded shelf: all are counted', async () => {
        for (const late of [8, 13, 20, 22, 23, 30, 45, 70, 100]) {
            clean();
            const g = new Guild((_, queued) => [...new Set(queued)].map(obj => ({ obj, units: 5000 })));
            let n = 0;
            g.late = () => (n++ < 20 ? late : 0);
            g.fill('lawrune', -300);
            g.step();
            for (let i = 0; i < 2; i++) {
                await g.buy(['lawrune', 150]);
                await g.pass(late + 30);
                g.rest();
            }
            expect(g.saved).toBeGreaterThan(300);
            expect(g.saved).toBeLessThanOrEqual(1000);
            expect(savedSoFar()).toBeGreaterThanOrEqual(g.saved);
        }
    });

    test('a question that failed is asked again, and what had stopped the buying is over', async () => {
        const g = new Guild();
        g.answers = false;
        g.loses = true;
        expect(await g.buy(['staff_of_air', 1])).toMatchObject([{ ok: false }]);
        g.loses = false;
        await g.pass(12);
        expect(leftInLife()).toBe(0);
        // the server answers in the middle of the next order's wait
        const asks = g.asks;
        const order = g.buy(['airrune', 50]);
        g.answers = true;
        expect(await order).toMatchObject([{ ok: true, amountBought: 50 }]);
        expect(g.asks).toBeGreaterThan(asks);
        expect([leftInLife(), buyingStopped()]).toEqual([1000, null]);
    });

    test('silent for the whole wait: the order fails, nothing is stopped, and the next try after an answer buys', async () => {
        const g = new Guild();
        g.answers = false;
        g.loses = true;
        await g.buy(['staff_of_air', 1]);
        g.loses = false;
        const silent = await g.buy(['airrune', 50], ['staff_of_air', 1]);
        expect(silent).toMatchObject([
            { ok: false, reason: 'status-in-doubt', amountBought: 0 },
            { ok: false, reason: 'status-in-doubt', amountBought: 0 },
        ]);
        expect(buyingStopped()).toBeNull();
        // the route's next try, in a new process
        start();
        const again = new Guild();
        expect(await again.buy(['airrune', 50], ['staff_of_air', 1])).toMatchObject([{ ok: true }, { ok: true }]);
        expect(leftInLife()).toBe(1000);
    });

    test('a dear item is not sent again while one is under way', async () => {
        for (const late of [0, 5, 12, 20, 22, 25, 40, 60]) {
            clean();
            const g = new Guild();
            g.late = () => late;
            const r = await g.buy(['staff_of_air', 1], ['airrune', 20]);
            await g.pass(30);
            expect(g.sent.filter(q => q.obj === 'staff_of_air').length).toBe(1);
            expect(r[0]!.ok).toBe(true);
        }
    });

    test('an order on time asks for no price; one that lost a packet asks for one with the next, and waits for nothing', async () => {
        const g = new Guild();
        await g.buy(['lawrune', 60]);
        expect(g.prices).toBe(0);
        g.loses = true;
        await g.buy(['airrune', 1]);
        g.loses = false;
        await g.buy(['naturerune', 100]);
        expect(leftInLife()).toBe(1000);
        expect(g.sent.filter(q => q.obj === 'naturerune')).toHaveLength(10);
    });

    test('a price said before the packet given up was sent proves nothing', async () => {
        const g = new Guild((_, queued) => [...new Set(queued)].map(obj => ({ obj, units: 5000 })));
        // given up, and its price asked for and held up; then another is sent and given up behind it
        g.late = () => 25;
        await g.buy(['airrune', 20]);
        for (let i = 0; i < 3; i++) {
            await g.buy(['naturerune', 200]);
            expect(leftInLife()).toBeLessThanOrEqual(1000 - g.saved);
        }
        await g.pass(120);
        expect(savedSoFar()).toBe(g.saved);
        expect(g.saved).toBeLessThanOrEqual(1000);
    });

    test('with coins in doubt on file an order asks for the price first, a tick, and is as fast as ever then', async () => {
        const took: number[] = [];
        for (const doubt of [0, 300, 504, 900]) {
            resetShopLedger();
            const account = { sum: 0, visits: {}, doubt, underWay: 0, seen: true };
            writeFileSync(join(dir, 'l.json'), JSON.stringify({ game: account }));
            start();
            const g = new Guild();
            expect(await g.buy(['naturerune', 200])).toMatchObject([{ ok: true }]);
            expect(leftInLife()).toBe(1000);
            took.push(g.took);
        }
        expect(Math.max(...took)).toBeLessThanOrEqual(took[0]! + 3);
    });

    test('late packets of an item bought again are not taken for the new ones, which stay held back', async () => {
        // the first order is given up in this process, or in one that ended before it landed
        for (const restart of [false, true]) {
            clean();
            const g = new Guild();
            let late = 25;
            g.late = () => late;
            g.fill('lawrune', -100);
            g.step();
            const slot = GUILD.stock.findIndex(l => l.id === idOf('lawrune'));
            const buys = async (amount: number) => {
                const d = new LiveDriver(g.sdk as never, { event() {}, print() {} } as never, 60_000);
                await d.send({ type: 'shopBuy', slot, amount, reason: 'test' });
                d.close();
            };
            await buys(10);
            if (restart) {
                start();
                g.audit();
                serverSum(0);
            } else await g.pass(12);
            // bought again just before they land
            await g.pass(restart ? 17 : 8);
            late = 40;
            await buys(5);
            await g.pass(1);
            // the ten land, and the price asked for behind them is said; the five are still on their way
            while (g.have('lawrune') < 10) await g.pass(1);
            for (let i = 0; i < 20; i++) {
                expect(1000 - leftInLife()).toBeGreaterThanOrEqual(5 * 36);
                await g.pass(1);
            }
            expect(g.have('lawrune')).toBe(10);
            g.fill('lawrune', 5000);
            await g.pass(60);
            expect(g.saved).toBe(5 * 36);
            expect(1000 - leftInLife()).toBeGreaterThanOrEqual(g.saved);
        }
    });

    test('the answer to a price an earlier process asked for proves nothing of what it sent after', async () => {
        const g = new Guild();
        g.fill('lawrune', -100);
        g.step();
        const slot = GUILD.stock.findIndex(l => l.id === idOf('lawrune'));
        const buys = async () => {
            const d = new LiveDriver(g.sdk as never, { event() {}, print() {} } as never, 60_000);
            await d.send({ type: 'shopBuy', slot, amount: 5, reason: 'test' });
            d.close();
        };
        // five given up and a price asked for behind them, then five more, and the process ends
        g.late = () => 25;
        await buys();
        await g.pass(12);
        expect(g.prices).toBe(1);
        g.late = () => 60;
        await buys();
        start();
        g.audit();
        serverSum(0);
        // the old price is said, with the second five still on their way
        while (g.have('lawrune') < 5) await g.pass(1);
        for (let i = 0; i < 25; i++) {
            await g.pass(1);
            expect(g.have('lawrune')).toBe(5);
            expect(1000 - leftInLife()).toBeGreaterThanOrEqual(5 * 36);
        }
        g.fill('lawrune', 5000);
        // the new one's own price, behind them, settles it
        await g.pass(150);
        expect(g.saved).toBe(5 * 36);
        expect([savedSoFar(), leftInLife()]).toEqual([g.saved, 1000 - g.saved]);
    });

    test('a run that starts with no state yet takes no old answer in the chat for that of a price still open', async () => {
        const g = new Guild();
        g.fill('lawrune', -100);
        g.step();
        const slot = GUILD.stock.findIndex(l => l.count > 0);
        const name = g.state.shop.shopItems.find(i => i.count > 0)!.name;
        await g.sdk.sendClickComponentWithOption(3900, 1, slot);
        await g.pass(3);
        expect(g.state.gameMessages.some(m => m.text.startsWith(`${name}: currently costs `))).toBe(true);
        // asked again, and five sent behind it
        g.late = () => 20;
        keepPrices([name]);
        await g.sdk.sendClickComponentWithOption(3900, 1, slot);
        g.late = () => 60;
        const d = new LiveDriver(g.sdk as never, { event() {}, print() {} } as never, 60_000);
        const law = GUILD.stock.findIndex(l => l.id === idOf('lawrune'));
        await d.send({ type: 'shopBuy', slot: law, amount: 5, reason: 'test' });
        d.close();
        start();
        const { getState } = g.sdk;
        g.sdk.getState = () => null as never;
        g.audit();
        g.sdk.getState = getState;
        for (let i = 0; i < 50; i++) {
            await g.pass(1);
            expect(1000 - leftInLife()).toBeGreaterThanOrEqual(5 * 36);
        }
    });

    test('what an earlier process sent at the lowest price is not taken for what this one sends of the same', async () => {
        const g = new Guild();
        g.fill('naturerune', 5000);
        await g.pass(3);
        const slot = GUILD.stock.findIndex(l => l.id === idOf('naturerune'));
        const buys = async () => {
            const d = new LiveDriver(g.sdk as never, { event() {}, print() {} } as never, 60_000);
            await d.send({ type: 'shopBuy', slot, amount: 1, reason: 'test' });
            d.close();
        };
        g.late = () => 6;
        await buys();
        // all it can save is counted, and nothing held back
        expect([savedSoFar(), heldBack()]).toEqual([18, 0]);
        start();
        g.audit();
        serverSum(0);
        expect(strayMayLand()).toBe(true);
        g.fill('naturerune', -5100);
        g.step();
        g.late = () => 40;
        await buys();
        while (g.have('naturerune') < 1) await g.pass(1);
        await g.pass(2);
        expect([g.have('naturerune'), 1000 - leftInLife()]).toEqual([1, 36]);
        await g.pass(100);
        expect([g.have('naturerune'), heldBack(), strayMayLand()]).toEqual([2, 0, false]);
    });

    test('nothing on disk and no answer: nothing is bought until the server says', async () => {
        for (const back of [false, true]) {
            clean(false);
            const g = new Guild();
            g.answers = false;
            g.saved = 950;
            g.fill('lawrune', -300);
            g.step();
            const order = g.buy(['lawrune', 150], ['staff_of_air', 1]);
            if (back) g.saved = 0;
            if (back) g.answers = true;
            const r = await order;
            if (back) expect(r).toMatchObject([{ ok: true }, { ok: true }]);
            else expect(r.map(o => !o.ok && o.reason)).toEqual(['status-in-doubt', 'status-in-doubt']);
            expect(answerMissed()).toBe(!back);
            if (!back) expect(g.sent).toEqual([]);
        }
    });

    test('a server that answers from its database: no word that there is no status, and nothing is settled', async () => {
        clean(false);
        const g = new Guild();
        g.source = 'database';
        g.ironman = false;
        expect(await g.buy(['lawrune', 60])).toMatchObject([{ ok: false, reason: 'status-in-doubt' }]);
        g.source = 'live';
        g.ironman = true;
        g.saved = 940;
        expect(await g.buy(['lawrune', 60])).toMatchObject([{ ok: true }]);
        expect(leftInLife()).toBe(60);
    });

    test('what kept one leg from buying does not end a later one', () => {
        serverSum(700);
        stopBuying('not one Khazard bought', 390);
        expect(buyingStopped()).toContain('Khazard');
        forgetStops();
        expect(buyingStopped()).toBeNull();
        // nor once there is room for it
        stopBuying('not one Law bought', 36);
        expect(buyingStopped()).toBeNull();
    });

    test('a ledger of a run that never had an answer: no more than 100 coins at stake, in the next run too', async () => {
        clean(false);
        writeFileSync(join(dir, 'l.json'), JSON.stringify({ game: { sum: 0, visits: {}, doubt: 0, underWay: 0 } }));
        start();
        for (let run = 0; run < 2; run++) {
            const g = new Guild((_, queued) => [...new Set(queued)].map(obj => ({ obj, units: 5000 })));
            g.answers = false;
            g.fill('lawrune', -300);
            g.step();
            const before = savedSoFar();
            await g.buy(['lawrune', 150]);
            expect(before + g.saved).toBeLessThanOrEqual(100);
            await g.pass(30);
            start();
            expect(leftInLife()).toBeLessThanOrEqual(100);
        }
    });

    test('an account without the status, by the server or by the command line, buys on whatever was counted', async () => {
        for (const said of [true, false]) {
            resetShopLedger();
            rmSync(join(dir, 'l.json'), { force: true });
            openShopLedger({ path: join(dir, 'l.json'), server: 'game', noStatus: !said, warn: () => {} });
            const g = new Guild();
            g.saved = 1500;
            g.ironman = !said;
            g.answers = said;
            await g.pass(2);
            expect(await g.buy(['airrune', 200], ['staff_of_air', 1], ['lawrune', 60])).toMatchObject([
                { ok: true },
                { ok: true },
                { ok: true },
            ]);
            expect(buyingStopped()).toBeNull();
        }
    });

    test('two sellers between two states leave it open: the worst is held back, then the server says', async () => {
        // both shelves of one tick filled up, and sold to again behind us: nothing the states show fits the coins
        const g = new Guild((tick, queued) =>
            tick === 2 && queued.length
                ? ['airrune', 'waterrune'].flatMap(obj => [
                      { obj, units: 37 },
                      { obj, units: 23, after: true },
                  ])
                : [],
        );
        await g.buy(['airrune', 20], ['waterrune', 20]);
        expect(g.asks).toBe(1);
        expect(savedSoFar()).toBe(g.saved);
        expect(leftInAll()).toBe(500 - g.saved);
    });

    test('the same with a server that does not answer: it stays held back', async () => {
        const g = new Guild((tick, queued) =>
            tick === 2 && queued.length
                ? ['airrune', 'waterrune'].flatMap(obj => [
                      { obj, units: 37 },
                      { obj, units: 23, after: true },
                  ])
                : [],
        );
        g.answers = false;
        await g.buy(['airrune', 20], ['waterrune', 20]);
        expect(500 - leftInAll()).toBeGreaterThanOrEqual(g.saved);
        start();
        expect(500 - leftInAll()).toBeGreaterThanOrEqual(g.saved);
    });
});

describe('any mix of sellers', () => {
    test('never saves over 600, and what is counted or held back is never less than the server counted', async () => {
        let seed = 7;
        const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
        const objs = Object.keys(COST);
        for (let run = 0; run < 40; run++) {
            resetShopLedger();
            start();
            serverSum(0);
            const g = new Guild((_, queued) =>
                queued.length && rnd(3) === 0
                    ? [{ obj: queued[rnd(queued.length)]!, units: 10 * (1 + rnd(5)), after: rnd(2) === 0 }]
                    : [],
            );
            for (let i = 0; i < 3; i++) await g.buy([objs[rnd(4)]!, 10 + rnd(150)]);
            expect(500 - leftInAll()).toBeGreaterThanOrEqual(Math.min(500, g.saved));
            expect(g.saved).toBeLessThanOrEqual(600);
        }
    });
});

const law = (count: number, units: number, after: number | null) => ({
    line: { id: 563, count, baseCost: 40 },
    base: 1000,
    units,
    after,
});
const paidFrom = (over: number, units: number) =>
    Array.from({ length: units }, (_, i) => priceOf(40, over - i)).reduce((a, b) => a + b, 0);

describe('savedByPaid', () => {
    const PRICES = [{ sellMultiplier: 1000, haggle: 10 }];
    test('a surplus that the dearer units behind it hide in the sum of the coins', () => {
        const paid = paidFrom(20, 50);
        expect(paid).toBeGreaterThan(50 * 40);
        const saved = Array.from({ length: 50 }, (_, i) => 40 - priceOf(40, 20 - i)).filter(n => n >= 4);
        expect(savedByPaid([law(1000, 50, 970)], paid, PRICES)).toEqual([saved.reduce((a, b) => a + b, 0)]);
        // with others behind us, or the shop shut, the coins say it by themselves
        expect(savedByPaid([law(1000, 50, 990)], paid, PRICES)).toEqual([saved.reduce((a, b) => a + b, 0)]);
        expect(savedByPaid([law(1000, 50, null)], paid, PRICES)).toEqual([saved.reduce((a, b) => a + b, 0)]);
    });

    test('a unit restocked meanwhile is no surprise', () => {
        expect(savedByPaid([law(900, 10, 891)], paidFrom(-99, 10), PRICES)).toEqual([0]);
    });

    test('coins that no shelf explains tell nothing', () => {
        expect(savedByPaid([law(1000, 10, 990)], 3, PRICES)).toBeNull();
        expect(savedByPaid([law(1000, 10, 990)], paidFrom(0, 10), [])).toBeNull();
    });
});
