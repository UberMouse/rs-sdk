// A counter as the server keeps it, for playing a purchase at a shelf others emptied: its own lines come back at the shop's
// rate, the price climbs with every unit under stock, and the client is told the full-shelf price all the while.
import type { ActionResult, BotAction, BotWorldState } from '../../sdk/types';
import { readConfigs } from '../../wiki/world/sources/configs';
import { TimelineDriver } from '../core/drivers/timeline';
import { orderCost, type Prices, shopLayouts } from '../lib/shop-stock';
import { configId } from '../lib/packs';
import { TICK_MS } from '../lib/util';
import { world } from './world';

type Layout = ReturnType<typeof shopLayouts>[number];
export interface Counter {
    npc: string;
    /** The option that opens it. */
    trade: string;
    layout: Layout;
    title: string;
    prices: Prices;
    names: ReadonlyMap<number, { name: string; cost: number }>;
}

/** What a purchase asks the shop task for. */
export interface Purchased {
    npc: string;
    at?: { x: number; z: number; level?: number };
    trade?: string;
    buy?: { item: string; count: number }[];
}

const NAMES = new Map(
    [...readConfigs('obj')].map(([obj, c]) => [
        configId('obj', obj) ?? -1,
        { name: c.name?.[0] ?? '', cost: Number(c.cost?.[0] ?? 1) },
    ]),
);

const plain = (pattern: string) => pattern.replace(/[\^$]/g, '');

/** The shops each NPC owns, by its name in lower case. */
const OWNED = new Map<string, Set<string>>();
for (const n of readConfigs('npc').values())
    for (const x of n.param ?? [])
        if (x.startsWith('owned_shop,')) {
            const name = n.name?.[0]?.toLowerCase() ?? '';
            OWNED.set(name, (OWNED.get(name) ?? new Set()).add(x.slice(11)));
        }

/** The shop's own counter, from the game's configs. */
export function counterOf(p: Purchased): Counter {
    const npc = plain(p.npc);
    const owned = OWNED.get(npc.toLowerCase()) ?? new Set<string>();
    const stocks = shopLayouts().filter(l =>
        p.buy!.every(b => l.stock.some(s => NAMES.get(s.id)?.name.toLowerCase() === b.item.toLowerCase())),
    );
    const layout = stocks.find(l => owned.has(l.name)) ?? stocks[0];
    if (!layout) throw new Error(`no shop has ${p.buy!.map(b => b.item).join(' and ')} (${npc})`);
    const [title, prices] = [...layout.titles][0]!;
    return { npc, trade: plain(p.trade ?? 'Trade'), layout, title, prices: prices[0]!, names: NAMES };
}

const COINS = { id: 995, name: 'Coins' };

type Shelf = { id: number; count: number; base: number; rate: number }[];

export class CounterDriver extends TimelineDriver {
    private s: BotWorldState;
    private shelf: Shelf;
    private readonly shops: { counter: Counter; shelf: Shelf; at: { x: number; z: number } }[];
    private readonly queue: BotAction[] = [];
    private next: Promise<BotWorldState> | null = null;
    spent = 0;

    /** `left`: what is on the shelf of a line, by its own stock. */
    constructor(
        at: { x: number; z: number; level?: number },
        private counter: Counter,
        left: (stock: number) => number,
        coins = 200_000,
        carrying = world(),
        /** Shops elsewhere: the bot gets there in one tick. */
        others: {
            at: { x: number; z: number; level?: number };
            counter: Counter;
            left: (stock: number) => number;
        }[] = [],
    ) {
        const start = carrying.player({ at }).inv(COINS.name, coins);
        const shelf = (c: Counter, of: (stock: number) => number): Shelf =>
            c.layout.stock.map(l => ({ id: l.id, count: of(l.count), base: l.count, rate: l.rate }));
        const shops = [{ at, counter, left }, ...others].map(o => ({ ...o, shelf: shelf(o.counter, o.left) }));
        const state = shops
            .reduce(
                (w, o, n) =>
                    w.npc(o.counter.npc, o.at.x, o.at.z + 1, { index: 4 + n, options: ['Talk-to', o.counter.trade] }),
                start,
            )
            .build();
        super([state]);
        this.s = state;
        this.shops = shops;
        this.shelf = shops[0]!.shelf;
    }

    override state(): BotWorldState {
        return this.s;
    }
    override now(): number {
        return this.s.tick * TICK_MS;
    }
    override nextTick(): Promise<BotWorldState> {
        this.next ??= Promise.resolve().then(() => {
            this.next = null;
            return this.step();
        });
        return this.next;
    }
    override async send(action: BotAction): Promise<ActionResult> {
        this.commands.push({ type: 'send', action });
        this.queue.push(action);
        return { success: true, message: 'ok' };
    }

    private nameOf(id: number): string {
        return this.counter.names.get(id)?.name ?? `obj ${id}`;
    }
    private costOf(id: number): number {
        return this.counter.names.get(id)?.cost ?? 1;
    }

    protected refill(tick: number): void {
        for (const l of this.shops.flatMap(o => o.shelf))
            if (l.rate > 0 && tick % l.rate === 0 && l.count < l.base) l.count++;
    }

    private step(): BotWorldState {
        const tick = this.s.tick + 1;
        this.refill(tick);
        let { isOpen } = this.s.shop;
        for (const a of this.queue.splice(0)) {
            if (a.type === 'interactNpc') {
                ({ counter: this.counter, shelf: this.shelf } = this.shops[a.npcIndex - 4]!);
                isOpen = true;
            } else if (a.type === 'walkTo')
                this.s = world(this.s)
                    .player({ at: { x: a.x, z: a.z } })
                    .build();
            else if (a.type === 'closeShop' || a.type === 'closeModal') isOpen = false;
            else if (a.type === 'shopBuy' && isOpen) this.sell(a.slot, a.amount, tick);
        }
        const base = world({ ...this.s, tick });
        this.s = isOpen
            ? base
                  .shop(
                      this.shelf.map(l => ({
                          name: this.nameOf(l.id),
                          id: l.id,
                          count: l.count,
                          buyPrice: orderCost(
                              { count: l.base, baseCost: this.costOf(l.id) },
                              l.base - 1,
                              1,
                              this.counter.prices,
                          ),
                      })),
                      {},
                      this.counter.title,
                  )
                  .build()
            : base.shop(false).build();
        return this.s;
    }

    private sell(slot: number, amount: number, tick: number): void {
        const line = this.shelf[slot]!;
        const count = (id: number) => this.s.inventory.find(i => i.id === id)?.count ?? 0;
        let coins = count(COINS.id);
        let sold = 0;
        let refusal = '';
        while (sold < amount) {
            const price = orderCost(
                { count: line.count, baseCost: this.costOf(line.id) },
                line.base,
                1,
                this.counter.prices,
            );
            if (line.count <= 0) refusal = 'The shop has run out of stock.';
            else if (coins < price) refusal = "You don't have enough coins.";
            if (refusal) break;
            coins -= price;
            this.spent += price;
            line.count--;
            sold++;
        }
        const options = { optionsWithIndex: [{ text: 'Use', opIndex: 1 }] };
        const rest = this.s.inventory.filter(i => i.id !== COINS.id && i.id !== line.id);
        const inventory = [
            ...rest,
            ...(coins ? [{ slot: 0, ...COINS, count: coins, ...options }] : []),
            ...(count(line.id) + sold
                ? [{ slot: 0, id: line.id, name: this.nameOf(line.id), count: count(line.id) + sold, ...options }]
                : []),
        ].map((i, n) => ({ ...i, slot: n }));
        const said = refusal ? [{ type: 0, text: refusal, sender: '', tick, fromSelf: false }] : [];
        this.s = { ...this.s, inventory, gameMessages: [...this.s.gameMessages, ...said] };
    }
}
