// What the shelf does to a visit: units players sold to it, a line sold out, and what an Iron Man may not buy.
import { beforeEach, describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { forgetSurplusWaits } from '../../actions/shop';
import { TimelineDriver, type TimelineOptions } from '../../core/drivers/timeline';
import { configId } from '../../lib/packs';
import { lacksIn, lacksToWaitFor, othersSpoiled } from '../../lib/restock';
import { shopLayouts } from '../../lib/shop-stock';
import { resetShopLedger, serverSum } from '../../lib/shop-ledger';
import shop from '../../tasks/shop';
import { shopReact } from '../react';
import { simulate, type Simulation, logged } from '../simulate';
import { world } from '../world';
import { KEEPER, OPEN, CLOSE, react, carrying, NPC } from '../shop-visit';

describe('shop: what an Iron Man may not buy', () => {
    const JATIX = [
        { name: 'Vial', id: 229, count: 50 },
        { name: 'Pestle and mortar', id: 233, count: 3 },
        { name: 'Eye of newt', id: 221, count: 50 },
    ];
    const visit = (lines: typeof JATIX, item: string) =>
        simulate(shop, {
            params: { ...NPC, buy: [{ item, count: 1 }] },
            timeline: carrying.series(30),
            react: shopReact(lines, {}),
        });

    test('an item a player sold to the shop ends the run at once, the shop closed and nothing bought', async () => {
        const r = await visit([...JATIX, { name: 'Hammer', id: 2347, count: 5 }], 'Hammer');
        expect(r.result).toMatchObject({ status: 'failed', code: 'unstocked' });
        expect(r.sends.filter(s => s.startsWith('buy'))).toEqual([]);
        expect(r.sends.at(-1)).toBe(CLOSE);
        expect(r.sends.filter(s => s === OPEN)).toHaveLength(1);
    });

    test('nothing of the status left to risk fails the run, however little would have done', async () => {
        serverSum(1000);
        try {
            const r = await simulate(shop, {
                params: { ...NPC, buy: [{ item: 'Pestle and mortar', count: 1, minCount: 0 }] },
                timeline: carrying.series(30),
                react: (action, state) => {
                    const effect = shopReact(
                        JATIX.map(l => ({ ...l, buyPrice: 40 })),
                        {},
                    )(action, state);
                    const shopConfig = { buyMultiplier: 600, sellMultiplier: 1000, haggle: 10 };
                    return effect && (st => ({ ...effect(st), shop: { ...effect(st).shop, shopConfig } }));
                },
            });
            expect(r.result).toMatchObject({ status: 'failed', code: 'status-at-risk' });
            expect(r.sends.filter(s => s.startsWith('buy'))).toEqual([]);
        } finally {
            resetShopLedger();
        }
    });

    test('nor is it forgotten when a guard cuts the close and the shelf is empty after it', async () => {
        serverSum(1000);
        try {
            let closed: number | undefined;
            const r = await simulate(shop, {
                params: { ...NPC, patience: 0, buy: [{ item: 'Pestle and mortar', count: 1, minCount: 0 }] },
                timeline: carrying.inv('Shrimps', 5).series(1),
                stops: [{ kind: 'ticks', ticks: 200 }],
                react: (action, { tick }) => {
                    if (action.type === 'closeShop') closed ??= tick;
                    const again = closed !== undefined;
                    const lines = JATIX.map(l => ({ ...l, buyPrice: 40, count: again && l.id === 233 ? 0 : l.count }));
                    const effect = shopReact(lines, {})(action, world().build());
                    const shopConfig = { buyMultiplier: 600, sellMultiplier: 1000, haggle: 10 };
                    return st => {
                        const next = typeof effect === 'function' ? effect(st) : st;
                        const hurt = closed !== undefined && st.tick > closed && st.tick < closed + 4;
                        const s = world(next)
                            .player({ hp: hurt ? 3 : 10 })
                            .build();
                        return { ...s, shop: { ...s.shop, shopConfig } };
                    };
                },
            });
            expect(r.sends.filter(x => x === OPEN)).toHaveLength(2);
            expect(r.result).toMatchObject({ status: 'failed', code: 'status-at-risk' });
        } finally {
            resetShopLedger();
        }
    });

    test("a shelf players filled past the shop's own stock ends it the same way", async () => {
        const r = await visit([JATIX[0]!, { ...JATIX[1]!, count: 90 }, JATIX[2]!], 'Pestle and mortar');
        expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        // which of them, for a plan that goes on to another shop
        expect(r.result.diagnostics?.overstocked).toHaveLength(1);
        expect(r.sends.filter(s => s.startsWith('buy'))).toEqual([]);
    });
});

const took = (r: Simulation) => r.driver.state().tick;
const bought = (r: Simulation) => r.sends.filter(s => s.startsWith('buy')).length;
const waits = (r: Simulation) => logged(r).filter(l => l.includes('waiting up to')).length;

describe('shop: a shelf players overfilled', () => {
    beforeEach(forgetSurplusWaits);
    /** Eyes of newt: 50 of the shop's own, a unit over them gone every 20 ticks. */
    const NEWT = 'Eye of newt';
    /** A shop with `over` too many on its shelf, which drain as in the game unless players `keepSelling`. */
    const overfilled =
        (over: number, keepSelling = false): NonNullable<TimelineOptions['react']> =>
        (action, state) => {
            if (action.type !== 'interactNpc') return shopReact([])(action, state);
            return s => {
                if (s.shop.isOpen) return s;
                const left = keepSelling ? over : Math.max(0, over - Math.floor(s.tick / 20));
                return world(s)
                    .shop([
                        { name: 'Vial', id: 229, count: 50 },
                        { name: 'Pestle and mortar', id: 233, count: 3 },
                        { name: NEWT, id: 221, count: 50 + left },
                    ])
                    .build();
            };
        };
    const buyNewt = (over: number, opts: { keepSelling?: boolean; from?: number; hurtAt?: number } = {}) =>
        simulate(shop, {
            params: { ...NPC, buy: [{ item: NEWT, count: 1 }] },
            timeline: carrying
                .tick(opts.from ?? 0)
                .series(600, (w, i) =>
                    w.player({ hp: opts.hurtAt !== undefined && i >= opts.hurtAt && i < opts.hurtAt + 2 ? 3 : 10 }),
                ),
            react: overfilled(over, opts.keepSelling),
        });

    test('waits for a surplus that is soon gone, the shop open, and buys', async () => {
        const r = await buyNewt(5);
        expect(r.result.status).toBe('done');
        expect([waits(r), bought(r)]).toEqual([1, 1]);
        expect(took(r)).toBeGreaterThan(90);
        expect(took(r)).toBeLessThan(110);
        expect(r.sends.filter(s => s === OPEN)).toHaveLength(1);
    });

    test('a normal shelf costs no tick', async () => {
        const plain = await buyNewt(0);
        expect(plain.result.status).toBe('done');
        expect(waits(plain)).toBe(0);
        expect(took(plain)).toBeLessThan(6);
    });

    test('one that takes too long is refused at once: 15 units are 300 ticks, 16 are not waited for', async () => {
        const r = await buyNewt(16, { keepSelling: true });
        expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        expect(waits(r)).toBe(0);
        expect(took(r)).toBeLessThan(6);
        expect(waits(await buyNewt(15))).toBe(1);
    });

    test('while others sell on it waits once, and a new run at the same shelf not again', async () => {
        const r = await buyNewt(3, { keepSelling: true });
        expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        expect([waits(r), bought(r)]).toEqual([1, 0]);
        expect(took(r)).toBeLessThan(75);
        const again = await buyNewt(3, { keepSelling: true, from: 100 });
        expect(again.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        expect(waits(again)).toBe(0);
        expect(took(again) - 100).toBeLessThan(6);
        expect(waits(await buyNewt(3, { keepSelling: true, from: 1100 }))).toBe(1);
    });

    test('low HP cuts the wait: the shop is closed for the bite, and the rest of the wait goes on', async () => {
        const r = await buyNewt(5, { hurtAt: 30 });
        expect(r.result.status).toBe('done');
        expect(r.sends.filter(s => s.startsWith('Eat'))).toHaveLength(1);
        expect(r.sends.indexOf(CLOSE)).toBeLessThan(r.sends.indexOf('Eat Shrimps'));
        expect([waits(r), bought(r)]).toEqual([2, 1]);
        expect(took(r)).toBeLessThan(110);
    });
});

const openings = (r: { sends: string[] }) => r.sends.filter(x => x === 'Trade Bob').length;

describe('shop: a sold-out line comes back', () => {
    /** Bob's, by its real layout: its rates are read from it. */
    const AXES = shopLayouts().find(l => l.name === 'axeshop')!;
    const PICK = { name: 'Bronze pickaxe', id: configId('obj', 'bronze_pickaxe')! };
    const bob = world()
        .player({ at: KEEPER })
        .npc('Bob', KEEPER.x, KEEPER.z + 1, { index: 4, options: ['Talk-to', 'Trade'] })
        .inv('Coins', 100);
    const axes = (pickaxes: number) =>
        AXES.stock.map(l => ({
            name: l.id === PICK.id ? PICK.name : `Axe ${l.id}`,
            id: l.id,
            count: l.id === PICK.id ? pickaxes : l.count,
            buyPrice: 1,
        }));
    /** The shop with its pickaxes at `shelf(tick)`. */
    const restocking =
        (shelf: (tick: number) => number): TimelineOptions['react'] =>
        (action, state) => {
            if (action.type === 'interactNpc')
                return s =>
                    s.shop.isOpen
                        ? s
                        : world(s)
                              .shop(axes(shelf(s.tick)), {}, "Bob's Brilliant Axes")
                              .build();
            return react(action, state);
        };
    const run = (shelf: (tick: number) => number, more: object = {}, count = 1) =>
        simulate(shop, {
            params: { npc: 'Bob', buy: [{ item: PICK.name, count }], ...more },
            timeline: bob.series(1),
            react: restocking(shelf),
        });

    test('one back within the patience is waited for at the counter and bought as it comes', async () => {
        const r = await run(t => (t >= 90 ? 1 : 0));
        expect(r.result.status).toBe('done');
        expect(r.driver.state().tick).toBeLessThan(100);
        expect(r.driver.state().shop.isOpen).toBe(false);
    });

    test('what stayed sold out is told with the shop and the time one takes, and nothing once it came', async () => {
        const soldOut = [{ shop: 'Bob', item: PICK.name, short: 1, each: expect.any(Number) }];
        const count = async (minCount?: number) => {
            const r = await simulate(shop, {
                params: {
                    npc: 'Bob',
                    buy: [{ item: PICK.name, count: 1, ...(minCount !== undefined && { minCount }) }],
                    patience: 0,
                },
                timeline: bob.series(100),
                react: restocking(() => 0),
            });
            return r.result;
        };
        expect(await count()).toMatchObject({ status: 'failed', diagnostics: { soldOut } });
        expect(await count(0)).toMatchObject({ status: 'done', diagnostics: { soldOut } });
        expect((await run(t => (t >= 90 ? 1 : 0))).result.diagnostics).toBeUndefined();
    });

    const OTHER_AXE = `Axe ${AXES.stock.find(l => l.id !== PICK.id)!.id}`;
    /** A visit to Bob for `buy`, with so many pickaxes on his shelf. */
    const visit = async (buy: object[], pickaxes = 0, coins = 100) => {
        const { result, sends } = await simulate(shop, {
            params: { npc: 'Bob', patience: 0, buy },
            timeline: bob.inv('Coins', coins).series(1),
            react: restocking(() => pickaxes),
        });
        return { ...result, sends };
    };

    /** Two lines, `count` of the other axe and `picks` pickaxes on the shelf at 9 coins each; sent purchases land unless `dead`. */
    const twoLines = (count: number, picks: number, dead: boolean, buy: object[]) => {
        const shelf = axes(picks).map(l =>
            l.name === OTHER_AXE ? { ...l, count, buyPrice: 9 } : { ...l, buyPrice: 9 },
        );
        return simulate(shop, {
            params: { npc: 'Bob', patience: 0, buy: buy.map(b => ({ count: 1, ...b })) },
            timeline: bob.series(1),
            react: (action, state) => {
                if (action.type === 'interactNpc')
                    return s => (s.shop.isOpen ? s : world(s).shop(shelf, {}, "Bob's Brilliant Axes").build());
                return dead && action.type === 'shopBuy' ? undefined : react(action, state);
            },
        });
    };

    describe('told of a visit to several lines', () => {
        const each = expect.any(Number);

        test('an empty line that is the last, behind one bought and the shop closed', async () => {
            const r = await visit([
                { item: OTHER_AXE, count: 1 },
                { item: PICK.name, count: 1 },
            ]);
            expect(r.sends.filter(s => s.startsWith('buy'))).toEqual([`buy ${OTHER_AXE}`]);
            expect(r).toMatchObject({
                status: 'failed',
                code: 'sold-out',
                diagnostics: { soldOut: [{ shop: 'Bob', item: PICK.name, short: 1, each }] },
            });
        });

        test('an empty line behind one that ends the run', async () => {
            const open = restocking(() => 0);
            const r = await simulate(shop, {
                params: {
                    npc: 'Bob',
                    buy: [
                        { item: OTHER_AXE, count: 1 },
                        { item: PICK.name, count: 1 },
                    ],
                },
                timeline: bob.series(1),
                // nothing of the first one ever arrives
                react: (action, state) => (action.type === 'shopBuy' ? undefined : open!(action, state)),
            });
            expect(r.result.reason).toContain(`buy ${OTHER_AXE} x1 failed (timeout`);
            expect(r.result.diagnostics?.soldOut).toMatchObject([{ item: PICK.name }]);
        });

        test('no shelf wait for a visit that another reason ended, though the empty line is told', async () => {
            const over = (await twoLines(5_000, 0, false, [{ item: OTHER_AXE }, { item: PICK.name }])).result;
            expect(over).toMatchObject({ status: 'failed', code: 'overstocked' });
            const late = (await twoLines(1, 0, true, [{ item: OTHER_AXE }, { item: PICK.name }])).result;
            expect(late.reason).toContain('timeout');
            for (const r of [over, late]) {
                expect(lacksIn(r.diagnostics)).toMatchObject([{ item: PICK.name }]);
                expect(lacksToWaitFor(r)).toEqual([]);
            }
            const bare = await visit([{ item: PICK.name, count: 1 }]);
            expect(lacksToWaitFor(bare)).toHaveLength(1);
            const dear = (await twoLines(1, 5, false, [{ item: PICK.name, maxUnitPrice: 5 }])).result;
            expect(dear.code).toBeUndefined();
            expect(lacksToWaitFor(dear)).toHaveLength(1);
        });

        test('a refusal that keeps the status is the one told, also behind a purchase that timed out', async () => {
            const { result } = await twoLines(5_000, 5, true, [{ item: PICK.name }, { item: OTHER_AXE }]);
            expect(result).toMatchObject({ status: 'failed', code: 'overstocked' });
            expect(result.diagnostics?.timedOut).toBeUndefined();
            expect(othersSpoiled(result)).toBe(true);
        });

        test('others spoiled it: a purchase that timed out, not one that failed otherwise', async () => {
            // nothing comes of a send, though the shelf shows some
            const late = (await twoLines(1, 5, true, [{ item: OTHER_AXE }])).result;
            expect(late).toMatchObject({ status: 'failed', diagnostics: { timedOut: true } });
            expect(late.code).toBeUndefined();
            expect(othersSpoiled(late)).toBe(true);
            // out of stock, and over its price
            const bare = await visit([{ item: PICK.name, count: 1 }]);
            const dear = (await twoLines(1, 5, false, [{ item: PICK.name, maxUnitPrice: 5 }])).result;
            for (const r of [bare, dear]) {
                expect(r.status).toBe('failed');
                expect(r.diagnostics?.timedOut).toBeUndefined();
                expect(othersSpoiled(r)).toBe(false);
            }
        });

        const TWO = [{ item: OTHER_AXE }, { item: PICK.name }];

        test('a refusal stands though the shop shut before the other line was bought, and its shelf is empty since', async () => {
            const layout = shopLayouts().find(l => l.name === 'magicshop')!;
            const [other, runes] = ['eye_of_newt', 'airrune'].map(o => configId('obj', o)!);
            const [title] = layout.titles.keys();
            // the shop as it is at every tick, over what the sends did to it before
            let open = false;
            let shut: number | undefined;
            let runesHeld = 0;
            const now = (s: BotWorldState): BotWorldState => {
                const lines = layout.stock.map(l => ({
                    ...l,
                    name: l.id === runes ? 'Air rune' : `Line ${l.id}`,
                    count: l.id !== other ? l.count : shut === undefined ? 5_000 : 0,
                    buyPrice: 1,
                }));
                const w = runesHeld ? world(s).inv('Air rune', runesHeld, { id: runes! }) : world(s);
                return (open ? w.shop(lines, {}, title) : w.shop(false)).build();
            };
            const r = await simulate(shop, {
                params: {
                    npc: 'Bob',
                    patience: 0,
                    buy: [
                        { item: `Line ${other}`, count: 1 },
                        { item: 'Air rune', count: 900 },
                    ],
                },
                timeline: bob.inv('Coins', 100_000).series(1),
                react: (action, { tick }) => {
                    if (action.type === 'interactNpc') open = true;
                    if (action.type === 'closeShop') open = false;
                    if (action.type === 'shopBuy') {
                        // an NPC's hit shuts the shop before anything of the first send is bought
                        if (shut === undefined) [open, shut] = [false, tick];
                        else if (tick > shut) runesHeld = Math.min(900, runesHeld + action.amount);
                    }
                    return now;
                },
            });
            expect(r.sends.filter(x => x === 'Trade Bob')).toHaveLength(2);
            expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
            expect(lacksToWaitFor(r.result)).toEqual([]);
        });

        test('a refusal does not outlive the purchase it was for: bought at the counter later, the other empty line is waited for', async () => {
            const layout = shopLayouts().find(l => l.name === 'magicshop')!;
            const [a, b, c] = ['eye_of_newt', 'airrune', 'mindrune'].map(o => configId('obj', o)!) as [
                number,
                number,
                number,
            ];
            const nameOf = (id: number) => (id === b ? 'Air rune' : `Line ${id}`);
            let open = false;
            let shut: number | undefined;
            const held = new Map<number, number>();
            // overstocked until the hit, then empty, and one back at tick 90
            const first = (tick: number) => (shut === undefined ? 5_000 : tick < 90 || held.has(a) ? 0 : 1);
            const now = (s: BotWorldState): BotWorldState => {
                const lines = layout.stock.map(l => ({
                    ...l,
                    name: nameOf(l.id),
                    count: l.id === a ? first(s.tick) : l.id === c ? 0 : l.count,
                    buyPrice: 1,
                }));
                let w = world(s);
                for (const [id, n] of held) w = w.inv(nameOf(id), n, { id });
                return (open ? w.shop(lines, {}, [...layout.titles.keys()][0]!) : w.shop(false)).build();
            };
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [a, b, c].map(id => ({ item: nameOf(id), count: id === b ? 900 : 1 })) },
                timeline: bob.inv('Coins', 100_000).series(1),
                react: (action, { tick }) => {
                    if (action.type === 'interactNpc') open = true;
                    if (action.type === 'closeShop') open = false;
                    if (action.type === 'shopBuy') {
                        if (shut === undefined) [open, shut] = [false, tick];
                        else if (tick > shut) {
                            const { id } = layout.stock[action.slot]!;
                            held.set(id, (held.get(id) ?? 0) + action.amount);
                        }
                    }
                    return now;
                },
            });
            expect([...held.keys()].toSorted()).toEqual([a, b].toSorted());
            expect(r.result).toMatchObject({ status: 'failed', code: 'sold-out' });
            expect(lacksToWaitFor(r.result)).toMatchObject([{ item: `Line ${c}` }]);
        });

        /** Betty's counter, asked for one `A`, 900 Air runes and one `C`: `shelf` says what lies there of A and C, `buys` what a send of a line does. */
        const [A, AIR, C] = ['eye_of_newt', 'airrune', 'mindrune'].map(o => configId('obj', o)!) as [
            number,
            number,
            number,
        ];
        const nameOf = (id: number) => (id === AIR ? 'Air rune' : `Line ${id}`);
        const atBettys = async (
            shelf: (id: number, tick: number, held: ReadonlyMap<number, number>) => number,
            buys: (id: number, tick: number) => 'sold' | 'shut',
            hurt: (tick: number, held: ReadonlyMap<number, number>) => boolean = () => false,
        ) => {
            const layout = shopLayouts().find(l => l.name === 'magicshop')!;
            const [title] = layout.titles.keys();
            const held = new Map<number, number>();
            let open = false;
            const now = (st: BotWorldState): BotWorldState => {
                const lines = layout.stock.map(l => ({
                    ...l,
                    name: nameOf(l.id),
                    count: l.id === A || l.id === C ? shelf(l.id, st.tick, held) : l.count,
                    buyPrice: 1,
                }));
                let w = world(st).player({ hp: hurt(st.tick, held) ? 3 : 10 });
                for (const [id, n] of held) w = w.inv(nameOf(id), n, { id });
                return (open ? w.shop(lines, {}, title) : w.shop(false)).build();
            };
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [A, AIR, C].map(id => ({ item: nameOf(id), count: id === AIR ? 900 : 1 })) },
                timeline: bob.inv('Shrimps', 5).inv('Coins', 100_000).series(1),
                stops: [{ kind: 'ticks', ticks: 600 }],
                react: (action, { tick }) => {
                    if (action.type === 'interactNpc') open = true;
                    if (action.type === 'closeShop') open = false;
                    if (action.type === 'shopBuy' && open) {
                        const { id } = layout.stock[action.slot]!;
                        if (buys(id, tick) === 'shut') open = false;
                        else held.set(id, (held.get(id) ?? 0) + action.amount);
                    }
                    return now;
                },
            });
            return { ...r, held };
        };

        test('a refused line bought in a later visit does not answer for the one the shop shuts on each time', async () => {
            // the runes shut it every time; A is overstocked in the first visit and sold in the last
            for (const from of [2, 3]) {
                let visits = 0;
                let last = -1;
                const r = await atBettys(
                    id => (id === C ? 1 : visits + 1 < from ? 5_000 : 300),
                    (id, tick) => {
                        if (id !== AIR) return 'sold';
                        if (tick !== last) visits++;
                        last = tick;
                        return 'shut';
                    },
                );
                expect(visits).toBe(3);
                expect(r.held.get(A)).toBe(1);
                expect(r.result.status).toBe('failed');
                expect(r.result.code).toBeUndefined();
                expect(r.result.reason).toContain('cut off 3 times');
            }
        });

        test('nor does one whose last unit lands as a guard cuts its purchase at the counter', async () => {
            let shut = false;
            let landed = Infinity;
            const r = await atBettys(
                (id, tick, held) => (id === C ? 0 : !shut ? 5_000 : tick < 90 || held.has(A) ? 0 : 1),
                (id, tick) => {
                    if (id === AIR && !shut) {
                        shut = true;
                        return 'shut';
                    }
                    if (id === A) landed = tick;
                    return 'sold';
                },
                tick => tick > landed && tick < landed + 3,
            );
            expect(r.sends.some(x => /eat/i.test(x))).toBe(true);
            expect(r.held.get(A)).toBe(1);
            expect(r.result).toMatchObject({ status: 'failed', code: 'sold-out' });
            expect(lacksToWaitFor(r.result)).toMatchObject([{ item: nameOf(C) }]);
        });

        test('a refusal at the counter stands though the shop will not close', async () => {
            const open = restocking(t => (t >= 40 ? 5_000 : 0));
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
                timeline: bob.series(1),
                react: (action, state) => (action.type === 'closeShop' ? undefined : open!(action, state)),
            });
            expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        });

        test('no shelf wait for a run its phase ends as the shop closes, once another reason ended the visit', async () => {
            let closing = false;
            const open = restocking(() => 0);
            const full = Array.from({ length: 27 }, (_, i) => `Thing ${i}`).reduce(
                (w, n) => w.inv(n, 1, { id: 9_000 + Number(n.slice(6)) }),
                bob,
            );
            const r = await simulate(shop, {
                params: { npc: 'Bob', patience: 0, buy: TWO.toReversed().map(b => ({ count: 1, ...b })) },
                timeline: full.series(1),
                react: (action, state) => {
                    closing ||= action.type === 'closeShop';
                    return action.type === 'closeShop' ? undefined : open!(action, state);
                },
                externalStop: () => (closing ? 'phase until' : null),
            });
            expect(r.result.status).toBe('done');
            expect(lacksIn(r.result.diagnostics)).toMatchObject([{ item: PICK.name }]);
            expect(lacksToWaitFor(r.result)).toEqual([]);
        });

        test('all that is still wanted, and once the minimum arrived as a wish alone', async () => {
            const lack = async (minCount: number) =>
                (await visit([{ item: PICK.name, count: 5, minCount }], 2)).diagnostics?.soldOut;
            expect(await lack(3)).toEqual([{ shop: 'Bob', item: PICK.name, short: 3, each }]);
            expect(await lack(2)).toEqual([{ shop: 'Bob', item: PICK.name, short: 3, each, optional: true }]);
        });
    });

    test('a last one that another player took first is a sold-out shelf', async () => {
        let taken = false;
        const open = restocking(() => (taken ? 0 : 1));
        const r = await simulate(shop, {
            params: { npc: 'Bob', patience: 0, buy: [{ item: PICK.name, count: 1 }] },
            timeline: bob.series(1),
            react: (action, state) => {
                if (action.type !== 'shopBuy') return open!(action, state);
                taken = true;
                return s => world(s).shop(axes(0), {}, "Bob's Brilliant Axes").build();
            },
        });
        expect(r.result).toMatchObject({ status: 'failed', code: 'sold-out' });
        expect(r.result.diagnostics?.soldOut).toHaveLength(1);
    });

    test('one that came back and went to another player is waited for on, though the next is there already', async () => {
        const open = restocking(t => (t >= 90 ? 1 : 0));
        const buying = (text: string) => {
            let asked = 0;
            return simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
                timeline: bob.series(1),
                react: (action, state) => {
                    if (action.type !== 'shopBuy' || asked++ > 0) return open!(action, state);
                    let at: number | undefined;
                    return s => {
                        at ??= s.tick;
                        const said = { type: 0, text, sender: '', tick: at, fromSelf: false };
                        return { ...s, gameMessages: [...s.gameMessages, said] };
                    };
                },
            });
        };
        const quicker = await buying('The shop has run out of stock.');
        expect(quicker.result.status).toBe('done');
        expect(quicker.driver.state().tick).toBeLessThan(120);
        // no wait brings coins or room
        for (const text of ["You don't have enough coins.", "You don't have enough inventory space."]) {
            const r = await buying(text);
            expect(r.result.status).toBe('failed');
            expect(lacksToWaitFor(r.result)).toEqual([]);
        }
    });

    test('one that comes back overstocked is refused as that, not as sold out', async () => {
        const r = await run(t => (t >= 40 ? 5_000 : 0));
        expect(r.result).toMatchObject({ status: 'failed', code: 'overstocked' });
        expect(lacksToWaitFor(r.result)).toEqual([]);
    });

    test('a guard that cuts the wait leaves it on, with what is left of the patience', async () => {
        const hungry = bob.inv('Shrimps', 1);
        const r = await simulate(shop, {
            params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
            timeline: hungry.series(400, (w, i) => w.player({ hp: i >= 40 && i < 43 ? 3 : 10 })),
            react: restocking(t => (t >= 120 ? 1 : 0)),
        });
        expect(r.sends.some(x => /eat/i.test(x))).toBe(true);
        expect(r.result.status).toBe('done');
        expect(r.driver.state().tick).toBeLessThan(135);
    });

    test('a guard that cuts the last tick of the patience ends the wait', async () => {
        for (let cut = 196; cut <= 206; cut++) {
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
                timeline: bob
                    .inv('Shrimps', 1)
                    .series(400, (w, i) => w.player({ hp: i >= cut && i < cut + 3 ? 3 : 10 })),
                react: restocking(() => 0),
                stops: [{ kind: 'ticks', ticks: 300 }],
            });
            expect({ cut, code: r.result.code }).toEqual({ cut, code: 'sold-out' });
        }
    });

    test('the last one landing as a guard cuts the last tick of the patience is bought', async () => {
        for (let back = 196; back <= 204; back++) {
            let sent = Infinity;
            const open = restocking(t => (t >= back ? 1 : 0));
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }] },
                timeline: bob.inv('Shrimps', 1).series(1),
                react: (action, state) => {
                    if (action.type !== 'shopBuy') return open!(action, state);
                    sent = Math.min(sent, state.tick);
                    return s => {
                        const lands = s.tick > sent;
                        const hurt = lands && s.tick < sent + 3;
                        const w = world(s).player({ hp: hurt ? 3 : 10 });
                        return (lands ? w.inv(PICK.name, 1, { id: PICK.id }) : w).build();
                    };
                },
                stops: [{ kind: 'ticks', ticks: 400 }],
            });
            expect({ back, status: r.result.status }).toEqual({ back, status: sent < Infinity ? 'done' : 'failed' });
        }
    });

    test('an owner the account stole from is not spoken to, by the task or by the open itself', async () => {
        class Thief extends TimelineDriver {
            asked = 0;
            constructor(private readonly unknown: number) {
                super(bob.series(400), { react: restocking(() => 1) });
            }
            override robbed(owner: string) {
                return owner === 'Bob' && ++this.asked > this.unknown;
            }
        }
        const params = { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }], patience: 0 };
        const known = await simulate(shop, { params, driver: new Thief(0) });
        expect(known.result.reason).toContain('Bob remembers a theft');
        expect(known.sends).toEqual([]);
        // found out between the start and the counter
        const late = await simulate(shop, { params, driver: new Thief(1) });
        expect(late.result.status).toBe('failed');
        expect(late.sends.filter(x => x === 'Trade Bob')).toHaveLength(0);
    });

    /** The shop opened before the hit is shut by it; one opened later stays. */
    const hit = (shelf: (tick: number) => number, timeline: BotWorldState[], patience = 200) => {
        const open = restocking(shelf);
        return simulate(shop, {
            params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }], patience },
            timeline,
            react: (action, state) => {
                const effect = open?.(action, state);
                if (action.type !== 'interactNpc' || state.tick >= 40) return effect;
                return s => (s.tick < 40 && typeof effect === 'function' ? effect(s) : s);
            },
        });
    };
    const struck = (until: number) =>
        bob.series(400, (w, i) => (i < 40 || i > until ? w : w.player({ inCombat: true, lastDamageTick: i })));

    describe('shut under the bot by a hit at tick 40', () => {
        test('it opens it again once nobody attacks, and waits on', async () => {
            const r = await hit(t => (t >= 120 ? 1 : 0), struck(50));
            expect(r.result.status).toBe('done');
            expect(openings(r)).toBe(2);
            expect(r.driver.state().tick).toBeLessThan(130);
        });

        test('under an attack that goes on it does not: the run fails as sold out', async () => {
            const r = await hit(t => (t >= 120 ? 1 : 0), struck(400));
            expect(r.result.status).toBe('failed');
            expect(openings(r)).toBe(1);
            expect(r.driver.state().tick).toBeLessThan(120);
        });

        test('the patience counts over the two openings', async () => {
            const r = await hit(() => 0, struck(45), 100);
            expect(r.result.status).toBe('failed');
            expect(r.driver.state().tick).toBeLessThan(125);
        });
    });

    test('the time spent waiting for an attacker to leave counts though a guard cuts it', async () => {
        const ends: number[] = [];
        for (const cut of [true, false]) {
            const open = restocking(() => 0);
            const r = await simulate(shop, {
                params: { npc: 'Bob', buy: [{ item: PICK.name, count: 1 }], patience: 150 },
                timeline: bob.inv('Shrimps', 5).series(400, (w, i) => {
                    const under = i < 40 || i > 85 ? w : w.player({ inCombat: true, lastDamageTick: i });
                    return under.player({ hp: cut && i >= 80 && i < 83 ? 3 : 10 });
                }),
                react: (action, state) => {
                    const effect = open!(action, state);
                    if (action.type !== 'interactNpc' || state.tick >= 40) return effect;
                    return s => (s.tick < 40 && typeof effect === 'function' ? effect(s) : s);
                },
            });
            expect(r.result.code).toBe('sold-out');
            ends.push(r.driver.state().tick);
        }
        // forty ticks had passed under attack before the cut
        expect(ends[0]! - ends[1]!).toBeLessThan(20);
    });

    test('a wait longer than a step goes on in the next one', async () => {
        const r = await run(t => (t >= 640 ? 1 : 0), { patience: 700 });
        expect(r.result.status).toBe('done');
        expect(r.driver.state().tick).toBeLessThan(660);
    });

    test('the run ends once the patience is over, and at once with none', async () => {
        const gone = await run(() => 0);
        expect(gone.result.reason).toContain('buy Bronze pickaxe x1 failed (out-of-stock, got 0)');
        expect(gone.result.code).toBe('sold-out');
        expect(gone.driver.state().tick).toBeGreaterThan(195);
        expect(gone.driver.state().tick).toBeLessThan(215);
        const none = await run(() => 0, { patience: 0 });
        expect(none.driver.state().tick).toBeLessThan(10);
    });

    test('nothing is waited for that the shelf cannot have in time, nor past the minCount', async () => {
        // 100 ticks a pickaxe: three take 300
        const three = await run(() => 0, {}, 3);
        expect(three.result.status).toBe('failed');
        expect(three.driver.state().tick).toBeLessThan(20);
        const enough = await run(() => 1, { buy: [{ item: PICK.name, count: 3, minCount: 1 }] });
        expect(enough.result.status).toBe('done');
        expect(enough.driver.state().tick).toBeLessThan(20);
    });

    test('a line with a patience of its own is not waited for beyond it', async () => {
        const near = await run(() => 0, { buy: [{ item: PICK.name, count: 1, patience: 50 }] });
        expect(near.result).toMatchObject({ status: 'failed', code: 'sold-out' });
        expect(near.driver.state().tick).toBeLessThan(60);
        expect(near.driver.state().shop.isOpen).toBe(false);
    });

    test('a line others take each refill of is given up at its own patience, not at the last of the purchase', async () => {
        // one is back in 100 ticks: the line may have it in time, so the wait begins
        const taken = await run(() => 0, { buy: [{ item: PICK.name, count: 1, patience: 120 }] });
        expect(taken.result).toMatchObject({ status: 'failed', code: 'sold-out' });
        expect(taken.driver.state().tick).toBeGreaterThan(115);
        expect(taken.driver.state().tick).toBeLessThan(135);
        expect(taken.driver.state().shop.isOpen).toBe(false);
    });

    test('a full shelf costs no tick more for the patience', async () => {
        const [patient, not] = [await run(() => 5), await run(() => 5, { patience: 0 })];
        expect(patient.result.status).toBe('done');
        expect(patient.driver.state().tick).toBe(not.driver.state().tick);
        expect(patient.sends).toEqual(not.sends);
    });
});
