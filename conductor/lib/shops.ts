// The shops an item can be bought at, and which of them to go to when others have emptied the one a plan names. What each
// sells, how much of it and how fast it comes back is the server's own data (the world index and lib/shop-stock.ts); by
// hand is only which keepers may be used at all, and what of them the data does not tell (KEEPERS).
import { type Account, accountOf, currentLevel, meetsSet } from './account';
import { CONNECTORS, MAX_HOPS } from './connectors';
import { configName, objInfo } from './packs';
import type { PlanView } from './plan';
import { costAt, shelfNow, shopLayouts, stocks } from './shop-stock';
import { nearestWay, type Way, worldGraph } from './walk-graph';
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
    buy?: { item: string; ids?: readonly number[]; count: number; minCount?: number; patience?: number }[];
    patience?: number;
    /** Coins that stay: at another shop the toll of the way back is added to them. */
    keepCoins?: number;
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
    /** The obj ids of the same: some shops sell two things of one name. */
    ids: ReadonlySet<number>;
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
            const ids = new Set(layout.stock.filter(l => l.count > 0).map(l => l.id));
            read.push({ npc: f.name!, inv: layout.name, title, at: f.tile, serves, stock: new Map(stock), ids });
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

const titles = new Map<string, string[]>();
/** The titles of the shops a keeper of that name has there, by the server's configs. */
function titlesAt(npc: string, at: At): string[] {
    const key = `${npc}@${at.x},${at.z}`;
    const known = titles.get(key);
    if (known) return known;
    const layouts = new Map(shopLayouts().map(l => [l.name, l]));
    const out = WORLD.sites.flatMap(s =>
        s.features
            .map(i => WORLD.features[i]!)
            .filter(f => f.kind === 'shop' && f.name === plain(npc) && crow(f.tile, at) <= SHOP_RADIUS)
            .flatMap(f => [...(layouts.get(f.subtype ?? '')?.titles.keys() ?? [])]),
    );
    titles.set(key, out);
    return out;
}
/**
 * What `amount` of `item` cost there: the price rises with each one the shelf is short of. The shelf is as `v` last saw it, else
 * full. Undefined where the configs have no such shop or line.
 */
export function priceThere(v: PlanView, npc: string, at: At, item: string, amount: number): number | undefined {
    const costs = titlesAt(npc, at)
        .filter(title => stocks(title, item))
        .map(title => {
            const seen = v.shelf(title, item);
            return costAt(title, item, amount, seen && shelfNow(title, item, seen));
        });
    return costs.length ? Math.max(...costs) : undefined;
}

/** A walk back and forth is worth it up to a wait logged out, in ticks: RESTOCK_MIN_MS and RESTOCK_MAX_MS (lib/restock.ts). */
const LEAST_WAIT = 750;
const MOST_WAIT = 2_250;
/** The most a unit may cost at another shop, against what the first one asks. */
const PRICE_LIMIT = 3;
/** Ticks a purchase waits at the counter for what is sold out, unless its plan says otherwise: every cheap tool is back in 100 to 200. */
export const PATIENCE_TICKS = 200;
/** A bot runs two tiles a tick. */
const RUN = 2;
/** Not gone on for: with Harry's Harpoon sold the plan catches lobsters and asks him again, for the pot too (plans/food-stock.ts). */
const STAY = new Set(['harpoon', 'lobster pot']);
/** Shops a purchase goes on to at most: with a general store's and two more shelves bare, others are buying that item everywhere. */
const MOST_OTHERS = 2;
/**
 * White Wolf Mountain, the wolves' roam and hunt range (wiki/world.json npcSpawns): 13 of them, up to level 73, which no combat level
 * keeps off. A bot of 31 Hitpoints and Defence 1 without food failed all of four crossings for a Harpoon. A purchase goes on
 * over it only with an account that takes their hits (`hardy`): the plan brings neither food nor prayer for it.
 */
const WOLVES = { x1: 2839, z1: 3433, x2: 2877, z2: 3527 };
const wolves = (t: At) => !t.level && t.x >= WOLVES.x1 && t.x <= WOLVES.x2 && t.z >= WOLVES.z1 && t.z <= WOLVES.z2;

const hardy = (a: Account) => (a.levels.defence ?? 1) >= 60 && currentLevel(a, 'hitpoints') >= 50;

/**
 * Worth the walk back over it even so: without Shears the route stands still, no shop west of the mountain has other ones, and the way
 * to Falador's is not over it. 22 trips played at Defence 1: hit in 8 of them, for 4 Hitpoints at most.
 * With the runes in the pack it teleports, and this is the way without them.
 */
const BACK_ANYWAY = new Set(['shears']);

interface Walk {
    ticks: number;
    /** The coins its gates take. */
    toll: number;
}
/** What the gates on `way` take off `account`: nothing where it gets through without. */
const tollOf = (way: Way, account: Account): number =>
    way.hops.reduce((sum, { requires }) => {
        const sets = requires
            .filter(set => meetsSet(account, set))
            .map(set => set.reduce((n, r) => n + Number(/^coins:(\d+)$/.exec(r)?.[1] ?? 0), 0));
        return sum + (sets.length ? Math.min(...sets) : 0);
    }, 0);
const ways = new Map<string, Walk | undefined>();
/** Run ticks and tolls from `from` to where `to` is traded with; undefined where no walk gets there, or it is over the mountain and not for this account. */
function walkThere(from: At, to: At, account: Account, anyway = hardy(account)): Walk | undefined {
    const { bankable, tokens } = worldGraph();
    const key = JSON.stringify([
        from,
        to,
        account.levels,
        anyway,
        // no toll is dearer (875, wiki/world.json): what a purse has over it opens no other way
        Math.min(account.coins, 875),
        // of what is carried and worn, what some door or crossing asks for
        bankable.map(obj => account.held?.get(obj) ?? 0),
        [...(account.worn ?? [])].filter(obj => tokens.has(`item:${obj}:worn`)),
        [...(account.met ?? [])].filter(t => !t.startsWith('category:') || tokens.has(t)),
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
    let start: (typeof near)[number] | undefined;
    let way: Way | undefined;
    for (start of near) {
        way = nearestWay(start, around(to, 2), search);
        if (way) break;
    }
    // the bot walks the shortest way: a longer one around the wolves is not what it would take
    const past = !anyway && Math.min(from.x, to.x) <= WOLVES.x2 && Math.max(from.x, to.x) >= WOLVES.x1;
    if (past && way) {
        const round = nearestWay(start!, around(to, 2), { ...search, shut: wolves })?.runTicks;
        if (round !== way.runTicks) way = undefined;
    }
    const walk = way && { ticks: way.runTicks, toll: tollOf(way, account) };
    ways.set(key, walk);
    return walk;
}

export interface Look {
    /** Whether a visit of this run found `item` gone there. */
    bare: (npc: string, item: string, at?: At) => boolean;
    /** Whether one visit alone did. */
    once?: Look['bare'];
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

/** The account after `visit`, with the coins left for the way there and on; undefined where they do not pay for the least it is for. */
const affords = (s: Source, visit: Visit, account: Account): Account | undefined => {
    const cost = visit.buy!.reduce(
        (n, b) => n + (sells(s, b.item) ? costAt(s.title, b.item, Math.max(1, b.minCount ?? b.count)) : 0),
        0,
    );
    const left = account.coins - cost - (visit.keepCoins ?? 0);
    return left >= 0 ? { ...account, coins: left } : undefined;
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
    const been = (item: string) => sources().filter(s => s !== first && bare(s.npc, item, s.at)).length;
    const wanted = visit.buy!.filter(b => !STAY.has(b.item.toLowerCase()) && been(b.item) < MOST_OTHERS);
    return sources().flatMap(s => {
        if (s === first || !s.serves(account)) return [];
        const isThere = (b: (typeof wanted)[number]) => sells(s, b.item) && (b.ids?.some(id => s.ids.has(id)) ?? true);
        const buy = wanted.filter(b => isThere(b) && !bare(s.npc, b.item, s.at) && !dear(s, first, b.item));
        return buy.length ? [{ s, buy, least: (crow(from, s.at) + crow(s.at, on)) / RUN }] : [];
    });
}

/** The shop of `left`, nearest first, that is there and on in the fewest ticks, under `limit`. */
function nearest(left: ReturnType<typeof others>, visit: Visit, { from, onward, account: a }: Look, limit: number) {
    let best: { s: Source; buy: NonNullable<Visit['buy']>; ticks: number; toll: number } | undefined;
    for (const { s, buy, least } of left.toSorted((p, q) => p.least - q.least)) {
        if (least >= limit) break;
        const account = affords(s, { ...visit, buy }, a);
        const there = account && walkThere(from, s.at, account);
        const anyway = hardy(a) || buy.every(b => BACK_ANYWAY.has(b.item.toLowerCase()));
        const back =
            there && there.ticks < limit
                ? walkThere(s.at, onward ?? visit.at!, { ...account, coins: account.coins - there.toll }, anyway)
                : undefined;
        if (!back || there!.ticks + back.ticks >= limit) continue;
        limit = there!.ticks + back.ticks;
        best = { s, buy, ticks: limit, toll: back.toll };
    }
    return best;
}

/**
 * The next shop for what `visit` wants and its own counter is out of, there and on in the fewest ticks; undefined where none
 * is left, or the way is longer than what the shelf's own refill would have the bot wait logged out.
 */
export function nextShop(visit: Visit, look: Look): Visit | undefined {
    if (!visit.at) return undefined;
    const next = nearest(others(visit, look), visit, look, limitOf(visit));
    if (!next) return undefined;
    const { keepCoins: keep } = visit;
    return {
        ...visit,
        npc: next.s.npc,
        at: next.s.at,
        buy: next.buy,
        ...(keep !== undefined && { keepCoins: keep + next.toll }),
    };
}

/** The counter a visit goes to now, and the longest it is worth waiting at: no longer than the way to the next shop and on. */
export function counterFor(visit: Visit, look: Look): Visit {
    if (!visit.at || !visit.buy?.length) return visit;
    const here = visit.buy.filter(b => !look.bare(visit.npc, b.item, visit.at));
    const now = here.length ? { ...visit, buy: here } : nextShop(visit, look);
    // none is left: as the plan has it
    if (!now) return visit;
    const there: Look = {
        ...standingAt(now, look),
        bare: (...line) => sameLine(now, ...line) || look.bare(...line),
    };
    const left = others(visit, there);
    return {
        ...now,
        buy: now.buy!.map(b => {
            const have = left.filter(o => o.buy.some(x => x.item === b.item));
            const most = b.patience ?? Math.max(visit.patience ?? 0, PATIENCE_TICKS);
            // no walk is looked up for a shop too far off even as the crow flies
            const next = nearest(have, { ...visit, buy: [b] }, there, limitOf(visit));
            return next ? { ...b, patience: Math.floor(Math.min(next.ticks, most)) } : b;
        }),
    };
}

/** Whether another shop is left once the visit to `now` found `gone` out of stock, or the plan's own is worth a second look. */
export const shopLeft = (visit: Visit, now: Visit, gone: readonly string[], look: Look): boolean =>
    nextShop(visit, {
        ...standingAt(now, look),
        bare: (npc, item, tile) =>
            (gone.includes(item) && sameLine(now, npc, item, tile)) || look.bare(npc, item, tile),
    }) !== undefined || refilled(visit, now, gone, look);

/** The plan's own shelf, found empty once, has filled up again by the time the bot is back from `now`. */
function refilled(visit: Visit, now: Visit, gone: readonly string[], look: Look): boolean {
    const first = sourceOf(visit);
    const short = visit.buy!.filter(b => gone.includes(b.item));
    if (!first || sourceOf(now) === first) return false;
    if (!short.length || !short.every(b => sells(first, b.item) && look.once?.(visit.npc, b.item, visit.at)))
        return false;
    const [there, back] = [walkThere(first.at, now.at!, look.account), walkThere(now.at!, first.at, look.account)];
    if (!there || !back) return false;
    return short.every(b => (b.minCount || b.count) * sells(first, b.item)!.rate <= there.ticks + back.ticks);
}

const standingAt = (now: Visit, look: Look): Look => ({ ...look, from: now.at! });
const sameLine = (now: Visit, npc: string, item: string, tile?: At) =>
    bareLine(npc, item, tile) === bareLine(now.npc, item, now.at);

export const lookOf = (v: PlanView, onward?: At): Look => ({
    bare: (npc, item, at) => v.count(bareLine(npc, item, at)) > 0,
    once: (npc, item, at) => v.count(bareLine(npc, item, at)) === 1,
    from: { x: v.x, z: v.z, level: v.floor },
    account: accountOf(v.state),
    ...(onward && { onward }),
});
