// The shops an item can be bought at, and which of them to go to when others have emptied the one a plan names. What each
// sells, how much of it and how fast it comes back is the server's own data (the world index and lib/shop-stock.ts); by
// hand is only which keepers may be used at all, and what of them the data does not tell (KEEPERS).
import { type Account, accountOf, currentLevel } from './account';
import { CONNECTORS, MAX_HOPS } from './connectors';
import { configName, objInfo } from './packs';
import type { PlanView } from './plan';
import { costAt, shopLayouts } from './shop-stock';
import { nearestWay } from './walk-graph';
import { WORLD } from './world-index';

export interface At {
    x: number;
    z: number;
    level?: number;
}
/** A shop phase's params, as far as the choice of the counter goes. */
export interface Visit {
    npc: string;
    at?: At;
    buy?: { item: string; count: number; patience?: number }[];
    patience?: number;
}

/**
 * The keepers a purchase may go on to, by npc config, each with its script read (server/content/scripts): all sell to anybody
 * through a plain Trade, on a members world, but for what is said here. A keeper that is not listed is not used. The doors,
 * tolls and levels on the way are the walk's (lib/walk-graph.ts), which finds no way past one that is shut to the account.
 */
const KEEPERS: Readonly<Record<string, (a: Account) => boolean>> = Object.fromEntries(
    [
        'betty',
        'aubury',
        'generalshopkeeper1',
        'generalshopkeeper2',
        'generalshopkeeper3',
        'generalshopkeeper4',
        'generalshopkeeper5',
        'generalshopkeeper6',
        'khazard_shopkeeper',
        'arhein',
        'frenita',
        'wydin',
        'rommik',
        'dommik',
        'tailorp',
        'gnome_hudo',
        'gnome_heckelfunch',
        'aemad',
        'lowe',
        'gerrant',
        'shantay',
    ].map(npc => [npc, () => true]),
);
// their guilds' doors ask the level as it is now
const GUILDS: typeof KEEPERS = {
    fishguildshop: a => currentLevel(a, 'fishing') >= 68,
    ranging_guild_bow_salesman: a => currentLevel(a, 'ranged') >= 40,
};

export interface Source {
    npc: string;
    /** The inventory: two keepers of one sell from the same shelf. */
    inv: string;
    title: string;
    at: Required<At>;
    serves: (a: Account) => boolean;
    /** Its own stock, by item in lower case: how many, and the ticks in which one comes back. */
    stock: ReadonlyMap<string, { count: number; rate: number }>;
}

let read: Source[] | undefined;
/** Every shop of KEEPERS with stock of its own, outside the Wilderness. */
export function sources(): readonly Source[] {
    if (read) return read;
    read = [];
    const layouts = new Map(shopLayouts().map(l => [l.name, l]));
    for (const site of WORLD.sites) {
        if (site.wildernessLevel) continue;
        for (const f of site.features.map(i => WORLD.features[i]!)) {
            const layout = f.kind === 'shop' && f.subtype ? layouts.get(f.subtype) : undefined;
            const serves = KEEPERS[f.config] ?? GUILDS[f.config];
            if (!layout || !serves || read.some(s => s.inv === layout.name)) continue;
            const stock = layout.stock
                .filter(l => l.count > 0)
                .map(
                    l =>
                        [
                            objInfo(configName('obj', l.id)!)!.name.toLowerCase(),
                            { count: l.count, rate: l.rate },
                        ] as const,
                );
            const title = [...layout.titles.keys()][0]!;
            read.push({ npc: f.name!, inv: layout.name, title, at: f.tile, serves, stock: new Map(stock) });
        }
    }
    return read;
}

const sells = (s: Source, item: string) => s.stock.get(item.toLowerCase());
const plain = (npc: string) => npc.replace(/[\^$]/g, '');
/** The keeper stands this near to where a plan says his shop is. */
const SHOP_RADIUS = 12;
const crow = (a: At, b: At) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const sourceOf = ({ npc, at }: Visit): Source | undefined =>
    at && sources().find(s => s.npc === plain(npc) && crow(s.at, at) <= SHOP_RADIUS);

/**
 * What a visit that found the shelf's `item` gone is counted under. Many general stores have a keeper of one name: theirs has
 * the shop too.
 */
export const bareLine = (npc: string, item: string, at?: At): string => {
    const name = plain(npc);
    const twice = sources().filter(s => s.npc === name).length > 1;
    const shop = twice && at ? `${name}@${sourceOf({ npc, at })?.inv ?? `${at.x},${at.z}`}` : name;
    return `bare-${shop}-${item}`;
};

/** A walk back and forth is worth it up to a wait logged out, in ticks: RESTOCK_MIN_MS and RESTOCK_MAX_MS (lib/restock.ts). */
const LEAST_WAIT = 750;
const MOST_WAIT = 2_250;
/** The most a unit may cost at another shop, against what the first one asks. */
const PRICE_LIMIT = 3;
/** Ticks a purchase waits at the counter for what is sold out, unless its plan says otherwise: every cheap tool is back in 100 to 200. */
export const PATIENCE_TICKS = 200;
/** A bot runs two tiles a tick. */
const RUN = 2;

const ways = new Map<string, number | undefined>();
/** Run ticks from `from` to where `to` is traded with; undefined where no walk gets there. */
function walkTicks(from: At, to: At, account: Account): number | undefined {
    const key = JSON.stringify([
        from,
        to,
        account.levels,
        account.coins,
        [...(account.held ?? [])],
        [...(account.met ?? [])],
    ]);
    if (ways.has(key)) return ways.get(key);
    // within two tiles of it: he stands behind a counter, and a plan's tile may be his own
    const around = (t: At, r: number) =>
        [...Array((2 * r + 1) ** 2).keys()].map(i => ({
            x: t.x - r + (i % (2 * r + 1)),
            z: t.z - r + Math.floor(i / (2 * r + 1)),
            level: t.level ?? 0,
        }));
    const search = { account, connectors: CONNECTORS, maxHops: MAX_HOPS };
    const near = around(from, 2).sort((a, b) => crow(a, from) - crow(b, from));
    let ticks: number | undefined;
    for (const f of near) if ((ticks = nearestWay(f, around(to, 2), search)?.runTicks) !== undefined) break;
    ways.set(key, ticks);
    return ticks;
}

export interface Look {
    /** Whether a visit of this run found `item` gone there. */
    bare: (npc: string, item: string, at?: At) => boolean;
    from: At;
    account: Account;
    /** Where the plan goes on to; the counter it names, when that is not known. */
    onward?: At;
}

/** The longest way there and on that is worth it: what the shelf's own refill would have the bot wait logged out. */
function limitOf(visit: Visit): number {
    const first = sourceOf(visit);
    const refill = visit.buy!.map(b => b.count * ((first && sells(first, b.item)?.rate) ?? 0));
    return Math.min(MOST_WAIT, Math.max(LEAST_WAIT, ...refill));
}

/** What the account may still spend its coins on after `visit`: what the way there and on asks for. */
const affords = (s: Source, visit: Visit, account: Account): Account | undefined => {
    const cost = visit.buy!.reduce((n, b) => n + (sells(s, b.item) ? costAt(s.title, b.item, b.count) : 0), 0);
    return cost <= account.coins ? { ...account, coins: account.coins - cost } : undefined;
};

const dear = (s: Source, first: Source | undefined, item: string): boolean =>
    !!first && !!sells(first, item) && costAt(s.title, item, 1) > PRICE_LIMIT * costAt(first.title, item, 1);

/** The shops, but the one `visit` names, that sell some of what it is for and were not found out of it. */
function others(
    visit: Visit,
    { bare, account, onward, from }: Look,
): { s: Source; buy: NonNullable<Visit['buy']>; least: number }[] {
    const first = sourceOf(visit);
    const on = onward ?? visit.at!;
    return sources().flatMap(s => {
        if (s === first || !s.serves(account)) return [];
        const buy = visit.buy!.filter(b => sells(s, b.item) && !bare(s.npc, b.item, s.at) && !dear(s, first, b.item));
        return buy.length ? [{ s, buy, least: (crow(from, s.at) + crow(s.at, on)) / RUN }] : [];
    });
}

/**
 * The next shop for what `visit` wants and its own counter is out of, there and on in the fewest ticks; undefined where none
 * is left, or the way is longer than what the shelf's own refill would have the bot wait logged out.
 */
export function nextShop(visit: Visit, look: Look): Visit | undefined {
    if (!visit.at) return undefined;
    const on = look.onward ?? visit.at;
    let best: Visit | undefined;
    let limit = limitOf(visit);
    for (const { s, buy, least } of others(visit, look).sort((a, b) => a.least - b.least)) {
        if (least >= limit) break;
        const account = affords(s, { ...visit, buy }, look.account);
        const there = account && walkTicks(look.from, s.at, account);
        const back = there !== undefined && there < limit ? walkTicks(s.at, on, account!) : undefined;
        if (back === undefined || there! + back >= limit) continue;
        limit = there! + back;
        best = { ...visit, npc: s.npc, at: s.at, buy };
    }
    return best;
}

/** The counter a visit goes to now, and the longest it is worth waiting at: no longer than the next shop is away. */
export function counterFor(visit: Visit, look: Look): Visit {
    if (!visit.at || !visit.buy?.length) return visit;
    const here = visit.buy.filter(b => !look.bare(visit.npc, b.item, visit.at));
    const now = here.length ? { ...visit, buy: here } : nextShop(visit, look);
    // none is left: as the plan has it
    if (!now) return visit;
    const left = others(visit, {
        ...standingAt(now, look),
        bare: (...line) => sameLine(now, ...line) || look.bare(...line),
    }).filter(o => o.least < limitOf(visit));
    /** Run ticks to the next shop that has it, as the crow flies: no walk is looked up while the shelves are full. */
    const away = (item: string) =>
        Math.min(...left.filter(o => o.buy.some(b => b.item === item)).map(o => crow(now.at!, o.s.at) / RUN));
    return {
        ...now,
        buy: now.buy!.map(b => {
            const ticks = away(b.item);
            return ticks === Infinity ? b : { ...b, patience: Math.floor(Math.min(ticks, PATIENCE_TICKS)) };
        }),
    };
}

/** Whether another shop is left once the visit to `now` found `gone` out of stock. */
export const shopLeft = (visit: Visit, now: Visit, gone: readonly string[], look: Look): boolean =>
    nextShop(visit, {
        ...standingAt(now, look),
        bare: (npc, item, tile) =>
            (gone.includes(item) && sameLine(now, npc, item, tile)) || look.bare(npc, item, tile),
    }) !== undefined;

const standingAt = (now: Visit, look: Look): Look => ({ ...look, from: now.at! });
const sameLine = (now: Visit, npc: string, item: string, tile?: At) =>
    bareLine(npc, item, tile) === bareLine(now.npc, item, now.at);

export const lookOf = (v: PlanView, onward?: At): Look => ({
    bare: (npc, item, at) => v.count(bareLine(npc, item, at)) > 0,
    from: { x: v.x, z: v.z, level: v.floor },
    account: accountOf(v.state),
    ...(onward && { onward }),
});
