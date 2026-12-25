import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotSDK } from '../../../sdk/index';
import type { ActionResult, BotWorldState, ConnectionState, NearbyLoc } from '../../../sdk/types';
import { z } from 'zod/v4';
import { LiveDriver, nextPinned, pinnedStates } from '../../core/drivers/live';
import { parseRecording, Recorder } from '../../core/drivers/recording';
import { interpret, TickStall } from '../../core/interpret';
import { type Op, send, ticks as wait } from '../../core/op';
import { withdraw } from '../../actions/bank';
import { COMBAT_FLAG_TICKS } from '../../lib/combat-flag';
import { recordThefts, theftsOf } from '../../lib/theft-memory';
import { outageLimit, outageOf } from '../../lib/outage';
import { mayStillSave, openShopLedger, resetShopLedger, savedSoFar, serverSum } from '../../lib/shop-ledger';
import { executeTask } from '../../lib/engine';
import { defineTask, type Sinks } from '../../lib/task';
import { world, worldState } from '../world';

const OK: ActionResult = { success: true, message: 'ok' };

/** The slice of BotSDK the driver uses, with state and connection changes pushed by the test. */
class FakeSdk {
    state: BotWorldState | null = worldState(0);
    connection: ConnectionState = 'connected';
    readonly calls: unknown[][] = [];
    private readonly stateListeners = new Set<(s: BotWorldState) => void>();
    private readonly connectionListeners = new Set<(c: ConnectionState) => void>();

    getState() {
        return this.state;
    }
    getConnectionState() {
        return this.connection;
    }
    onStateUpdate(l: (s: BotWorldState) => void) {
        this.stateListeners.add(l);
        return () => this.stateListeners.delete(l);
    }
    onConnectionStateChange(l: (c: ConnectionState) => void) {
        this.connectionListeners.add(l);
        return () => this.connectionListeners.delete(l);
    }
    publish(s: BotWorldState) {
        this.state = s;
        for (const l of this.stateListeners) l(s);
    }
    get listeners() {
        return { state: this.stateListeners.size, connection: this.connectionListeners.size };
    }
    disconnect() {
        this.link('disconnected');
    }
    link(c: ConnectionState) {
        this.connection = c;
        for (const l of this.connectionListeners) l(c);
    }
    async sendTogglePrayer(...args: unknown[]) {
        this.calls.push(['sendTogglePrayer', ...args]);
        return OK;
    }
    async sendWalk(...args: unknown[]) {
        this.calls.push(['sendWalk', ...args]);
        return OK;
    }
    async sendPickup(...args: unknown[]) {
        this.calls.push(['sendPickup', ...args]);
        return OK;
    }
    async sendSpellOnGroundItem(...args: unknown[]) {
        this.calls.push(['sendSpellOnGroundItem', ...args]);
        return OK;
    }
    async sendShopBuy(...args: unknown[]) {
        this.calls.push(['sendShopBuy', ...args]);
        return OK;
    }
    async sendSpecialAttack(...args: unknown[]) {
        this.calls.push(['sendSpecialAttack', ...args]);
        return OK;
    }
    async sendSpellOnLoc(...args: unknown[]) {
        this.calls.push(['sendSpellOnLoc', ...args]);
        return OK;
    }
    async scanNearbyLocs(...args: unknown[]) {
        this.calls.push(['scanNearbyLocs', ...args]);
        return [];
    }
    async sendUseItem(...args: unknown[]) {
        this.calls.push(['sendUseItem', ...args]);
        return OK;
    }
}

/** The bot with another player in view. */
const near = () =>
    world()
        .player({ at: { x: 3203, z: 3205 } })
        .otherPlayer('Bob', 2, { x: 3206, z: 3206 });

const toggle = (reason: string) => send({ type: 'togglePrayer', prayerIndex: 14, reason });
function* flick(): Op<ActionResult[]> {
    const off = yield* toggle('off');
    const on = yield* toggle('on');
    yield* wait(1);
    return [off, on, yield* toggle('off')];
}
const WALK = { type: 'walkTo', x: 1, z: 2, running: true, reason: 'test' } as const;

const sinks = (): Sinks & { events: Record<string, unknown>[] } => {
    const events: Record<string, unknown>[] = [];
    return { events, event: e => events.push(e), print: () => {}, screenshot: async () => null };
};

function driverOn(fake: FakeSdk, stallMs = 1000) {
    // Only the methods the tests reach are faked.
    return new LiveDriver(fake as unknown as BotSDK, sinks(), stallMs);
}

/** The timer `midTick` sets on a driver that saw `ticks` ticks of `tickMs`, `since` ms after the last; `newRun`: on the next run's. */
async function hold(tickMs: number, ticks: number, since: number, recorder?: Recorder, newRun = false) {
    let now = 1000;
    const clock = spyOn(performance, 'now').mockImplementation(() => now);
    const fake = new FakeSdk();
    let d = new LiveDriver(fake as unknown as BotSDK, sinks(), 1000, recorder);
    for (let t = 1; t <= ticks; t++) {
        now += tickMs;
        fake.publish(worldState(t));
    }
    now += since;
    if (newRun) {
        d.close();
        d = driverOn(fake);
    }
    const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void) => f()) as never);
    await d.midTick();
    const asked = timers.mock.calls.map(c => c[1]);
    timers.mockRestore();
    clock.mockRestore();
    d.close();
    return asked;
}

/** The kinds of the records a driver writes on a 400 ms server, asked to hold `since` ms after the state. */
async function recordedAfterHold(since: number) {
    const chunks: Uint8Array[] = [];
    const run = { task: 'test', bot: 'b', runId: 'r', logFile: 'l', params: {}, stops: [] };
    const recorder = new Recorder({ write: b => chunks.push(b), close: () => {} }, run, () => {});
    await hold(400, 8, since, recorder);
    recorder.close();
    return parseRecording(Buffer.concat(chunks)).records.map(r => r.k);
}

describe('LiveDriver', () => {
    // Public server, 2026-12-23: a beat sent on arrival of the state had 45 ms to spare, and 60 of 324 came a tick late
    describe('midTick', () => {
        test('waits until half a tick after the state came', async () => {
            expect(await hold(400, 8, 3)).toEqual([197]);
        });

        test('does not wait past it, on a fast clock, or before it knows the tick', async () => {
            expect(await hold(400, 8, 250)).toEqual([]);
            expect(await hold(100, 8, 0)).toEqual([]);
            expect(await hold(400, 3, 0)).toEqual([]);
        });

        test('a new game client counts from 0: the clock starts afresh and holds again once it knows the tick', async () => {
            let now = 1000;
            const clock = spyOn(performance, 'now').mockImplementation(() => now);
            const fake = new FakeSdk();
            const publish = (tick: number) => {
                now += 400;
                fake.publish(worldState(tick));
            };
            const before = driverOn(fake);
            for (let t = 9000; t <= 9008; t++) publish(t);
            before.close();
            now += 60_000;
            fake.publish(worldState(0));
            const d = driverOn(fake);
            const timers = spyOn(globalThis, 'setTimeout').mockImplementation(((f: () => void) => f()) as never);
            const held: boolean[] = [];
            for (let t = 1; t <= 6; t++) {
                publish(t);
                held.push(await d.midTick());
            }
            const asked = timers.mock.calls.map(c => c[1]);
            timers.mockRestore();
            clock.mockRestore();
            d.close();
            expect(held).toEqual([false, false, false, false, true, true]);
            expect(asked).toEqual([200, 200]);
        });

        test('the end of a hold is recorded, and nothing when there was none', async () => {
            expect((await recordedAfterHold(3)).at(-1)).toBe('m');
            expect(await recordedAfterHold(250)).not.toContain('m');
        });
    });

    test('overlapping nextTick callers all get the next state whose tick advanced', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        const a = d.nextTick();
        const b = d.nextTick();
        expect(b).toBe(a);
        fake.publish(worldState(0, { hp: 9 })); // same tick: not a new tick
        fake.publish(worldState(1));
        expect((await a).tick).toBe(1);
        expect((await b).tick).toBe(1);
        const c = d.nextTick();
        expect(c).not.toBe(a);
        fake.publish(worldState(2));
        expect((await c).tick).toBe(2);
        d.close();
    });

    test('a disconnect rejects the pending caller and every later one', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        const pending = d.nextTick();
        fake.disconnect();
        await expect(pending).rejects.toThrow('the SDK disconnected');
        await expect(d.nextTick()).rejects.toThrow('the SDK disconnected');
        d.close();
    });

    test('no tick within the stall limit rejects with TickStall, at once for later callers', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake, 20);
        await expect(d.nextTick()).rejects.toBeInstanceOf(TickStall);
        // The stall is remembered, not recomputed from clocks: later callers are rejected at once.
        for (let i = 0; i < 3; i++) {
            // Rejected within a few microtasks, so no timer is involved.
            let outcome: unknown = 'pending';
            d.nextTick().then(
                () => (outcome = 'resolved'),
                (e: unknown) => (outcome = e),
            );
            for (let j = 0; j < 5; j++) await Promise.resolve();
            expect(outcome).toBeInstanceOf(TickStall);
            expect((outcome as TickStall).message).toBe('client stopped publishing ticks for 0.02s');
        }
        // A new tick clears the stall.
        fake.publish(worldState(1));
        const next = d.nextTick();
        fake.publish(worldState(2));
        expect((await next).tick).toBe(2);
        d.close();
    });

    test('a stalled driver rejects later callers until a tick arrives, then recovers', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake, 10);
        await expect(d.nextTick()).rejects.toBeInstanceOf(TickStall);
        await expect(d.nextTick()).rejects.toBeInstanceOf(TickStall);
        fake.publish(worldState(1));
        const next = d.nextTick(); // pending again, not rejected
        fake.publish(worldState(2));
        expect((await next).tick).toBe(2);
        d.close();
    });

    test('close rejects a pending caller and stops listening to the SDK', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        expect(fake.listeners).toEqual({ state: 4, connection: 2 });
        const pending = d.nextTick();
        d.close();
        await expect(pending).rejects.toThrow('driver closed');
        expect(fake.listeners).toEqual({ state: 3, connection: 1 });
    });

    test('a closed driver refuses send and scan without reaching the SDK', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        d.close();
        await expect(d.send({ type: 'walkTo', x: 1, z: 2, reason: 'test' })).rejects.toThrow('driver closed');
        await expect(d.scan(5)).rejects.toThrow('driver closed');
        expect(fake.calls).toEqual([]);
    });

    test('a poisoning message once published stays in the states after the buffer drops it', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        const poisoned = { type: 0, text: 'You have been poisoned!', tick: 1, sender: '', fromSelf: false };
        fake.publish({ ...worldState(1), gameMessages: [poisoned] });
        const next = d.nextTick();
        fake.publish(worldState(2));
        expect((await next).gameMessages).toEqual([poisoned]);
        expect(d.state().gameMessages).toEqual([poisoned]);
        d.close();
    });

    test('a combat flag held up only by a hit more than COMBAT_FLAG_TICKS old reads as down', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        const stale = world().player({ inCombat: true, lastDamageTick: 100 - COMBAT_FLAG_TICKS - 1 });
        fake.publish(stale.tick(100).build());
        expect(d.state().player!.combat.inCombat).toBe(false);
        const next = d.nextTick();
        fake.publish(stale.tick(101).build());
        expect((await next).player!.combat.inCombat).toBe(false);
        d.close();
    });

    test("send refuses to take or telegrab what may be another player's, and what the client says nothing of", async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        const herb = { x: 3205, z: 3205 };
        const take = (itemId: number) => d.send({ type: 'pickupItem', ...herb, itemId, reason: 'test' });
        for (const origin of ['revealed', 'unseen', 'public', undefined] as const) {
            fake.state = world().ground('Grimy ranarr weed', herb.x, herb.z, 1, { id: 207, origin }).build();
            expect(await take(207)).toMatchObject({ success: false });
            expect(
                await d.send({ type: 'spellOnGroundItem', ...herb, itemId: 207, spellComponent: 1, reason: 'test' }),
            ).toMatchObject({ success: false });
        }
        expect(fake.calls).toEqual([]);
        d.close();
        const alone = new FakeSdk();
        const own = driverOn(alone);
        const weed = (t: number) =>
            world().tick(t).ground('Grimy ranarr weed', herb.x, herb.z, 1, { id: 207, origin: 'own' }).build();
        const takeOwn = () => own.send({ type: 'pickupItem', ...herb, itemId: 207, reason: 'test' });
        for (let t = 0; t <= 101; t++) alone.publish(weed(t));
        // who dropped what before this process began is not known
        expect(await takeOwn()).toMatchObject({ success: false, message: expect.stringContaining('(unwatched)') });
        for (let t = 102; t <= 110; t++) alone.publish(weed(t));
        expect(await takeOwn()).toEqual(OK);
        expect(alone.calls).toEqual([['sendPickup', herb.x, herb.z, 207]]);
        own.close();
    });

    test("send refuses the bot's own bones while another's hidden drop on the tile is due to open, over two runs", async () => {
        const fake = new FakeSdk();
        const tile = { x: 3205, z: 3205 };
        const own = () => near().ground('Bones', tile.x, tile.z, 1, { id: 526, origin: 'own' });
        const take = (d: LiveDriver) => d.send({ type: 'pickupItem', ...tile, itemId: 526, reason: 'test' });
        // Bob's cow dies on tick 111, and what it leaves opens on 210
        const show = (from: number, to: number) => {
            for (let t = from; t <= to; t++) {
                const w = t < 111 ? near().npc('Cow', tile.x, tile.z, { index: 7 }) : t < 180 ? near() : own();
                fake.publish(w.tick(t).build());
            }
        };
        const first = driverOn(fake);
        show(1, 105);
        first.close();
        // no driver listens, and the watch goes on
        show(106, 150);
        const d = driverOn(fake);
        show(151, 203);
        expect(await take(d)).toEqual(OK);
        show(204, 209);
        expect(await take(d)).toMatchObject({ success: false, message: expect.stringContaining('(made)') });
        show(210, 213);
        expect(await take(d)).toEqual(OK);
        expect(fake.calls).toHaveLength(2);
        d.close();
    });

    test('send refuses to take what no longer lies there, and anything with no state at all', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        const bones = { type: 'pickupItem', x: 3205, z: 3205, itemId: 526, reason: 'test' } as const;
        expect(await d.send(bones)).toMatchObject({ success: false, message: expect.stringContaining('any more') });
        fake.state = null;
        expect(await d.send(bones)).toMatchObject({ success: false, message: 'no world state from client' });
        expect(fake.calls).toEqual([]);
        d.close();
    });

    test('after an outage nothing is sent before a state newer than the one held is there', async () => {
        const fake = new FakeSdk();
        fake.publish(worldState(7));
        const d = driverOn(fake);
        fake.link('reconnecting');
        let settled = false;
        const sent = d.send(WALK).finally(() => (settled = true));
        fake.link('connected');
        // the gateway's word of before: the state held, or one that came to it after the line was down
        for (const tick of [7, 8]) fake.publish(worldState(tick));
        await Bun.sleep(5);
        expect(settled).toBe(false);
        // down once more: again its first word proves nothing
        fake.link('reconnecting');
        fake.link('connected');
        for (const tick of [9, 9]) fake.publish(worldState(tick));
        await Bun.sleep(5);
        expect(settled).toBe(false);
        fake.publish(worldState(30));
        expect(await sent).toMatchObject({ success: false, reason: 'disconnected' });
        expect(fake.calls).toEqual([]);
        expect(await d.send(WALK)).toEqual(OK);
        d.close();
    });

    test('an outage between two runs counts for the next, and one that lasts is waited for no longer than a stall', async () => {
        const fake = new FakeSdk();
        driverOn(fake).close();
        fake.link('reconnecting');
        fake.link('connected');
        const d = driverOn(fake, 20);
        expect(await d.send(WALK)).toMatchObject({ success: false, reason: 'disconnected' });
        expect(fake.calls).toEqual([]);
        d.close();
    });

    test('an outage is timed from its start, over a line that comes back for a moment, with new states or without', () => {
        let now = 0;
        const clock = spyOn(performance, 'now').mockImplementation(() => now);
        const fake = new FakeSdk();
        const outage = outageOf(fake as unknown as BotSDK);
        let tick = 7;
        const back = (states: number) => {
            fake.link('connected');
            for (let i = 0; i < states; i++) fake.publish(worldState(tick++));
        };
        fake.publish(worldState(tick++));
        for (const states of [0, 1, 2, 3]) {
            fake.link('reconnecting');
            now += 1000;
            back(states);
            now += 200;
        }
        expect(outage.ms).toBe(0);
        fake.link('reconnecting');
        expect(outage.ms).toBe(4800);
        // the line held: the next one is another
        back(2);
        now += 3000;
        expect(outage.ms).toBe(0);
        fake.link('reconnecting');
        now += 500;
        expect(outage.ms).toBe(500);
        clock.mockRestore();
    });

    test('one that reaches its limit rejects, and one that ends before does not', async () => {
        const fake = new FakeSdk();
        const limit = outageLimit(fake as unknown as BotSDK, 100);
        let hit = false;
        limit.reached.catch(() => (hit = true));
        fake.link('reconnecting');
        await Bun.sleep(40);
        fake.link('connected');
        for (const tick of [8, 9]) fake.publish(worldState(tick));
        await Bun.sleep(150);
        expect(hit).toBe(false);
        fake.link('reconnecting');
        await Bun.sleep(150);
        expect(hit).toBe(true);
        limit.stop();
    });

    test('the on of a prayer flick does not follow an off lost in an outage', async () => {
        const fake = new FakeSdk();
        fake.publish(worldState(7));
        const d = driverOn(fake);
        fake.link('reconnecting');
        const run = interpret(flick(), { driver: d });
        fake.link('connected');
        for (const tick of [30, 31, 32]) {
            fake.publish(worldState(tick));
            await Bun.sleep(5);
        }
        const r = await run;
        expect(r.kind === 'returned' && r.value.map(x => x.success)).toEqual([false, false, true]);
        expect(fake.calls).toEqual([['sendTogglePrayer', 14]]);
        d.close();
    });

    test('send refuses a purchase that counts against an Iron Man, and one in a shop it does not know', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        const jatix = [
            { name: 'Vial', id: 229, count: 800 },
            { name: 'Pestle and mortar', id: 233, count: 3 },
            { name: 'Eye of newt', id: 221, count: 800 },
        ];
        const buy = (slot: number) => d.send({ type: 'shopBuy', slot, amount: 1, reason: 'test' });
        fake.state = world()
            .shop([...jatix, { name: 'Hammer', id: 2347, count: 1 }], {}, "Jatix's Herblore Shop.")
            .build();
        expect(await buy(3)).toMatchObject({ success: false });
        expect(await buy(0)).toEqual(OK);
        fake.state = world().shop(jatix.slice(1)).build();
        expect(await buy(0)).toMatchObject({ success: false });
        expect(fake.calls).toEqual([['sendShopBuy', 0, 1]]);
        d.close();
    });
});

describe('a purchase that saves coins', () => {
    afterEach(resetShopLedger);
    const NEWT = 221;
    const TITLE = "Jatix's Herblore Shop.";
    /** Eyes of newt at 60 coins, `over` more than the shop's own 800: 3% cheaper for each, counted from 10% on. */
    const shelf = (over: number) => {
        const s = world()
            .shop(
                [
                    { name: 'Vial', id: 229, count: 800 },
                    { name: 'Pestle and mortar', id: 233, count: 3 },
                    { name: 'Eye of newt', id: NEWT, count: 800 + over, buyPrice: 60 },
                ],
                {},
                TITLE,
            )
            .build();
        const shopConfig = { buyMultiplier: 600, sellMultiplier: 1000, haggle: 10 };
        return { ...s, shop: { ...s.shop, shopConfig } };
    };
    const shopping = (over: number) => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        fake.state = shelf(over);
        const buy = async () => (await d.send({ type: 'shopBuy', slot: 2, amount: 1, reason: 'test' })).success;
        return { fake, d, buy };
    };

    test('is counted as it is sent, each packet behind those already sent on the state', async () => {
        const { fake, d, buy } = shopping(6);
        serverSum(0);
        // 11 and 9; the third saves 8 more, over the visit's 25
        expect([await buy(), await buy(), await buy()]).toEqual([true, true, false]);
        expect(savedSoFar()).toBe(20);
        // they never landed: sent again they count again
        fake.state = shelf(6);
        expect(await buy()).toBe(false);
        // the shelf is back within what costs the normal price
        fake.state = shelf(2);
        expect(await buy()).toBe(true);
        expect([savedSoFar(), fake.calls.length]).toEqual([20, 3]);
        d.close();
    });

    test('needs an open shop with that slot: nothing goes out unjudged', async () => {
        const { fake, d, buy } = shopping(0);
        expect((await d.send({ type: 'shopBuy', slot: 9, amount: 1, reason: 'test' })).success).toBe(false);
        fake.state = world().build();
        expect(await buy()).toBe(false);
        expect(fake.calls).toEqual([]);
        d.close();
    });

    test('needs the count on disk first: without it nothing goes out', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'ledger-'));
        try {
            writeFileSync(join(dir, 'bot'), 'a file where the folder goes');
            openShopLedger({ path: join(dir, 'bot', 'l.json'), server: 'game', warn: () => {} });
            const { fake, d, buy } = shopping(12);
            serverSum(0);
            expect(mayStillSave(TITLE, NEWT)).toBe(25);
            expect(await buy()).toBe(false);
            expect(fake.calls).toEqual([]);
            d.close();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

const fighter = (tick: number, hp: number, fish = 5) => {
    const w = world().tick(tick).player({ hp, maxHp: 95 });
    return (fish ? w.inv('Lobster', fish, { id: 379 }) : w).build();
};
const healthy = () => world().player({ hp: 90, maxHp: 95 });
const waiter = defineTask({
    name: 'waiter',
    description: 'stands and waits',
    params: z.object({}),
    steps: [
        {
            name: 'wait',
            when: () => true,
            *run() {
                yield* wait(400);
            },
        },
    ],
});
const macrotask = () => new Promise<void>(r => setTimeout(r, 1));
const run = (fake: FakeSdk) =>
    executeTask(waiter, {
        driver: driverOn(fake),
        sinks: sinks(),
        botName: 'tester',
        runId: 'run-1',
        logFile: '/logs/run-1.ndjson',
        rawParams: {},
        stops: [{ kind: 'ticks', ticks: 40 }],
    });
const eats = (fake: FakeSdk) => fake.calls.filter(c => c[0] === 'sendUseItem').length;

/** The turns from an answer until who asked for it hears it. */
async function turns(ask: (answer: Promise<NearbyLoc[]>) => Promise<unknown>): Promise<number> {
    const answer = Promise.withResolvers<NearbyLoc[]>();
    let n = 0;
    let heard = -1;
    void ask(answer.promise).then(() => (heard = n));
    await macrotask();
    answer.resolve([]);
    for (; n < 20; n++) await Promise.resolve();
    return heard;
}

describe('another game client in the middle of a run', () => {
    test('a bot at low HP eats on its first state, and the run goes on', async () => {
        const fake = new FakeSdk();
        fake.state = fighter(82, 90);
        const done = run(fake);
        await macrotask();
        fake.publish(fighter(83, 90));
        await macrotask();
        expect(eats(fake)).toBe(0);
        fake.publish(fighter(2, 25));
        await macrotask();
        expect(eats(fake)).toBe(1);
        for (let t = 3; t < 60; t++) {
            fake.publish(fighter(t, 90, 4));
            await macrotask();
        }
        expect(await done).toMatchObject({ status: 'done', reason: 'reached 40 ticks' });
    });

    test('a late state of the same client at low HP does not make it eat', async () => {
        const fake = new FakeSdk();
        fake.state = fighter(80, 25);
        const d = driverOn(fake);
        for (const t of [81, 82]) fake.publish(fighter(t, 25));
        fake.publish(fighter(83, 90));
        d.close();
        const done = run(fake);
        await macrotask();
        fake.publish(fighter(82, 25));
        await macrotask();
        expect(eats(fake)).toBe(0);
        for (let t = 84; t < 130; t++) {
            fake.publish(fighter(t, 90));
            await macrotask();
        }
        expect(await done).toMatchObject({ status: 'done', reason: 'reached 40 ticks' });
        expect(eats(fake)).toBe(0);
    });

    test('what the last client never answered is given up, as sent or not', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        fake.publish(worldState(9));
        fake.sendWalk = () => new Promise(() => {});
        fake.scanNearbyLocs = () => new Promise(() => {});
        const sent = d.send(WALK);
        const scanned = d.scan(5);
        fake.publish(worldState(10));
        await macrotask();
        expect(await Promise.race([sent, 'open'])).toBe('open');
        fake.publish(worldState(2));
        expect(await sent).toMatchObject({ success: false, reason: 'disconnected' });
        expect(await scanned).toEqual([]);
        d.close();
    });

    test('one hunted at low HP with no food ends its run on the first state, for the plan to get it out: no click of the job', async () => {
        const fake = new FakeSdk();
        const at = { x: 3200, z: 3200 };
        const hunted = (tick: number) =>
            world()
                .tick(tick)
                .player({ hp: 12, maxHp: 95, at, inCombat: true, lastDamageTick: tick })
                .npc('Troll', 3201, 3200, { attacking: true })
                .build();
        fake.state = healthy().tick(80).build();
        const walker = defineTask({
            name: 'walker',
            description: 'clicks every tick',
            params: z.object({}),
            steps: [
                {
                    name: 'walk',
                    when: () => true,
                    *run() {
                        yield* send(WALK);
                        yield* wait(1);
                    },
                },
            ],
        });
        const done = executeTask(walker, {
            driver: driverOn(fake),
            sinks: sinks(),
            botName: 'tester',
            runId: 'run-1',
            logFile: '/logs/run-1.ndjson',
            rawParams: {},
            stops: [{ kind: 'ticks', ticks: 40 }],
        });
        for (const t of [81, 82, 83]) {
            await macrotask();
            fake.publish(healthy().tick(t).build());
        }
        await macrotask();
        const before = fake.calls.length;
        expect(before).toBeGreaterThan(0);
        for (let t = 2; t < 60; t++) {
            fake.publish(hunted(t));
            await macrotask();
        }
        expect(await done).toMatchObject({ status: 'failed', code: 'low-hp' });
        expect(fake.calls.slice(before).filter(c => c[0] === 'sendWalk')).toEqual([]);
    });

    test('an eat the last client had in hand is judged by HP afresh: once more while it is low, none when it is not', async () => {
        for (const [hp, more] of [
            [25, 1],
            [90, 0],
        ] as const) {
            const fake = new FakeSdk();
            fake.state = fighter(80, 25);
            fake.sendUseItem = async (...args) => {
                fake.calls.push(['sendUseItem', ...args]);
                return eats(fake) === 1 ? new Promise(() => {}) : OK;
            };
            const done = run(fake);
            await macrotask();
            fake.publish(fighter(81, 25));
            await macrotask();
            expect(eats(fake)).toBe(1);
            for (let t = 2; t < 60; t++) {
                fake.publish(fighter(t, t < 4 ? hp : 90, 4));
                await macrotask();
            }
            expect(await done).toMatchObject({ status: 'done' });
            expect(eats(fake)).toBe(1 + more);
        }
    });

    test('the on of a prayer flick does not follow an off the last client never sent', async () => {
        const fake = new FakeSdk();
        fake.publish(worldState(80));
        const d = driverOn(fake);
        const good = fake.sendTogglePrayer.bind(fake);
        fake.sendTogglePrayer = async () => ({ success: false, message: 'Bot not connected', reason: 'disconnected' });
        const flicked = interpret(flick(), { driver: d });
        await macrotask();
        fake.sendTogglePrayer = good;
        for (const tick of [2, 3, 4]) {
            fake.publish(worldState(tick));
            await macrotask();
        }
        const r = await flicked;
        expect(r.kind === 'returned' && r.value.map(x => x.success)).toEqual([false, false, true]);
        expect(fake.calls).toEqual([['sendTogglePrayer', 14]]);
        d.close();
    });

    test('a bank that was open is not used on: the server shut it, and the rest is not sent', async () => {
        const fake = new FakeSdk();
        const asked: number[] = [];
        Object.assign(fake, {
            sendBankWithdraw: (slot: number) => (asked.push(slot), new Promise(() => {})),
        });
        fake.state = healthy().tick(80).build();
        const open = healthy()
            .tick(81)
            .bank([
                { name: 'Bones', count: 5 },
                { name: 'Copper ore', count: 20 },
            ])
            .build();
        const said: string[] = [];
        const banker = defineTask({
            name: 'banker',
            description: 'withdraws two things',
            params: z.object({}),
            steps: [
                {
                    name: 'withdraw',
                    when: () => true,
                    *run(ctx) {
                        yield* wait(1);
                        for (const item of [/^bones$/i, /^copper ore$/i]) {
                            const r = yield* withdraw(ctx, item);
                            said.push(r.ok ? 'ok' : r.reason);
                        }
                        yield* wait(400);
                    },
                },
            ],
        });
        const done = executeTask(banker, {
            driver: driverOn(fake),
            sinks: sinks(),
            botName: 'tester',
            runId: 'run-1',
            logFile: '/logs/run-1.ndjson',
            rawParams: {},
            stops: [{ kind: 'ticks', ticks: 40 }],
        });
        await macrotask();
        // open once the run is under way: it shuts what it finds open at its start
        fake.publish(open);
        await macrotask();
        expect(asked).toHaveLength(1);
        for (let t = 2; t < 60; t++) {
            fake.publish(healthy().tick(t).build());
            await macrotask();
        }
        expect(await done).toMatchObject({ status: 'done' });
        expect(asked).toHaveLength(1);
        expect(said).toEqual([expect.any(String), 'bank-not-open']);
        expect(said[0]).not.toBe('ok');
    });

    test('one at the very tick and number of the last is noticed too', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        fake.publish({ ...worldState(82), revision: 80 });
        fake.publish({ ...worldState(2), revision: 1 });
        fake.sendWalk = () => new Promise(() => {});
        const sent = d.send(WALK);
        fake.publish({ ...worldState(2, { hp: 9 }), revision: 1 });
        expect(await sent).toMatchObject({ success: false, reason: 'disconnected' });
        d.close();
    });

    test('what the gateway had no client for is lost with the line, said on a newer state', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        fake.publish(worldState(9));
        fake.sendWalk = async () => ({ success: false, message: 'Bot not connected', reason: 'error' });
        const sent = d.send(WALK);
        await macrotask();
        expect(await Promise.race([sent, 'open'])).toBe('open');
        fake.publish(worldState(2));
        expect(await sent).toMatchObject({
            success: false,
            reason: 'disconnected',
            message: expect.stringContaining('not sent'),
        });
        d.close();
    });

    test('an answer reaches the caller in the turns one await takes, as in a replay', async () => {
        const fake = new FakeSdk();
        const d = driverOn(fake);
        const scanned = await turns(answer => {
            fake.scanNearbyLocs = () => answer as Promise<never[]>;
            return d.scan(5);
        });
        expect(scanned).toBe(await turns(async answer => await answer));
        d.close();
    });

    test('a theft known to the process and the plan runs out on time', () => {
        const fake = new FakeSdk();
        const sdk = fake as unknown as BotSDK;
        const path = join(mkdtempSync(join(tmpdir(), 'thefts-')), 'thefts.json');
        recordThefts(sdk, pinnedStates(sdk), { path, server: 'a', warn: () => {} });
        const thefts = theftsOf(sdk)!;
        /** The process hears it, then the plan observes the state it reads. */
        const seen = (tick: number, text?: string) => {
            const said = text ? [{ type: 0, text, sender: '', tick, fromSelf: false }] : [];
            fake.publish({ ...worldState(tick), gameMessages: said });
            thefts.observe(pinnedStates(sdk).getState()!);
        };
        seen(100, 'You steal some bread.');
        for (let t = 2; t < 1400; t++) seen(t);
        expect(thefts.robbed('Baker')).toBe(true);
        for (let t = 1400; t < 1600; t++) seen(t);
        expect(thefts.robbed('Baker')).toBe(false);
    });

    test('the plan between two phases goes on with it too', async () => {
        const fake = new FakeSdk();
        fake.state = worldState(9);
        const next = nextPinned(fake as unknown as BotSDK, 1000);
        fake.publish(worldState(9, { hp: 9 }));
        fake.publish(worldState(2));
        expect((await next).tick).toBeGreaterThan(9);
        await expect(nextPinned(fake as unknown as BotSDK, 5)).rejects.toThrow('no tick from the client');
    });
});
