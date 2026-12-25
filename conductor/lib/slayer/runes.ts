// The teleport runes of the Slayer block, bought again in the middle of it: between two tasks, at the shop that has what runs out.
// A cast saves about 170 ticks of walking and takes one Law rune (three runs' recordings, conductor/docs/slayer-rate.md "Teleport
// runes"); the detour to the Magic Guild's store takes about 140 with casts, up to 520 on foot, and a planned trip took 367.
import { TELEPORTS } from '../../actions/teleport';
import type { PlanView } from '../plan';
import type { EndedRun } from '../task';
import { findSkill } from '../util';
import { MAX_XP } from '../xp';
import { COINS, LEAF_BLADED_SPEAR, SLAYER_GEAR } from './spots';

/**
 * The runes of the teleports the walk casts toward the master and the spot (Lumbridge: earth, air, law, back to the
 * Zanaris shed; Camelot: air, law, to the Fremennik cave; Falador: water, air, law, the walk from the Zanaris shed to Turael's
 * reroll, 226 run ticks on foot against ~95; Varrock: fire, air, law, to the Slayer Tower's barrier, 108 run ticks from there against 190
 * from Lumbridge). `count` is what each restock fills the pack to (runes stack: some 8 casts of
 * each), `block` what Slayer 1 to 99 takes: the most of four runs' use (Law 80, Air 275, Earth 35, Water 25, Fire 17)
 * with a margin. `price` is the most a shop asks, on an emptied shelf (six times the cost). The bank may hold none: the restock
 * then skips them and every walk stays on foot.
 */
export const TELEPORT_RUNES = [
    { item: 'Law rune', count: 30, block: 90, price: 240 },
    { item: 'Air rune', count: 150, block: 300, price: 24 },
    { item: 'Earth rune', count: 20, block: 40, price: 24 },
    { item: 'Water rune', count: 15, block: 30, price: 24 },
    { item: 'Fire rune', count: 10, block: 20, price: 24 },
] as const;
type Rune = (typeof TELEPORT_RUNES)[number];

interface RuneStore {
    npc: string;
    /** The shop's title, by which the shelves are remembered (lib/shelf-memory.ts). */
    title: string;
    at: { x: number; z: number; level?: number };
    /** A bank on the way there, for the coins. */
    bank: 'varrock-east-bank' | 'yanille-bank';
    sells: readonly Rune['item'][];
    /** The Magic level its door asks. */
    magic?: number;
}
/** The nearest first: 27 ticks with a cast to Aubury, 126 to the Guild. */
export const RUNE_STORES: readonly RuneStore[] = [
    {
        npc: 'Aubury',
        title: "Aubury's Rune Shop.",
        at: { x: 3253, z: 3401 },
        bank: 'varrock-east-bank',
        sells: ['Air rune', 'Earth rune', 'Water rune', 'Fire rune'],
    },
    {
        npc: 'Magic Store owner',
        title: 'Magic Guild Store',
        at: { x: 2595, z: 3088, level: 1 },
        bank: 'yanille-bank',
        sells: TELEPORT_RUNES.map(r => r.item),
        magic: 66,
    },
];

/** Under this share of what a restock fills the pack to, pack and bank together, a rune runs out: enough for the trip's own casts. */
const LOW_SHARE = 0.4;
/** The casts a trip must bring to be made: 1,020 ticks saved, over 300 more than the dearest way there and back. */
export const LEAST_CASTS = 6;
/**
 * Ticks after which a shelf seen short is worth another look: 40 Law runes come back in them where nobody buys. Doubled by each
 * visit after the first that found it short.
 */
export const SHELF_BACK_TICKS = 12_000;
/** Coins left to the block's fares: two trips to the Brimhaven Dungeon with its fee, a boat each way and a new gem. */
export const FARE_COINS = 3_000;
/**
 * Coins no rune is bought with: the fares, and the gear not owned yet at an emptied shelf. The spear's and the later legs' come on top.
 * 15,000 were kept to the end before: UberBot3 stood with some 17,000 and 7 Law runes, and bought none (2026-12-25).
 */
export const blockCoins = (v: PlanView): number =>
    SLAYER_GEAR.filter(g => g !== LEAF_BLADED_SPEAR && v.held(g.item) + (v.bank(g.item) ?? 0) === 0).reduce(
        (sum, g) => sum + (g.atEmpty ?? g.cost),
        FARE_COINS,
    );
/** Trips that failed (no way there, no shopkeeper), after which the run makes none. */
const TRIP_TRIES = 2;
export const RUNE_TRIP_LOST = 'runeTripLost';
/** Counted once a trip took its coins from the bank: what it did not spend goes back. */
export const RUNE_COINS_TAKEN = 'runeCoinsTaken';
/** Counted when a visit found less than a lot of the rune. */
export const shortKey = (item: string) => `runeShort:${item}`;
/** Counted when a visit brought none although the shelf showed enough (players overfilled it): no second one in the run. */
export const bareKey = (item: string) => `runeBare:${item}`;
/** The counts a restart keeps (`PlanDef.keptCounts`): the coins still to bank, and how long a short shelf is left alone. */
export const RUNE_KEPT_COUNTS: readonly string[] = [RUNE_COINS_TAKEN, ...TELEPORT_RUNES.map(r => shortKey(r.item))];
/** Coins kept in the pack after a trip: the vines' fee and both fares. */
const PACK_COINS = 1_500;

const owned = (v: PlanView, item: string) => v.inv(item) + (v.bank(item) ?? 0);
/** What one cast takes of it, at least. */
const aCast = (r: Rune) =>
    Math.min(
        ...Object.values(TELEPORTS).flatMap(t =>
            t.runes.filter(x => x.name === r.item && x.count > 0).map(x => x.count),
        ),
    );
/**
 * What the rest of the block takes over what is owned, with a trip's least on top (no more than the rest itself): casts do not fall evenly
 * over the XP, UberBot3 made 30 of its 79 in the last fifth. None where the Slayer XP or the bank is not known.
 */
function lacking(r: Rune, v: PlanView): number {
    const xp = findSkill(v.state, 'Slayer')?.experience;
    if (xp === undefined || v.bank(r.item) === undefined) return 0;
    const rest = (r.block * Math.max(0, MAX_XP - xp)) / MAX_XP;
    return Math.max(0, Math.ceil(rest + Math.min(lot(r), rest)) - owned(v, r.item));
}
/** The least of it worth a trip. */
const lot = (r: Rune) => LEAST_CASTS * aCast(r);

/**
 * The Slayer spear's price on an emptied shelf until it is owned. None while it could not be bought anyway: a poor account
 * would walk the whole block for a spear it cannot pay.
 */
function spearCoins(coins: number, v: PlanView): number {
    const { item, cost, atEmpty = cost } = LEAF_BLADED_SPEAR;
    return v.held(item) + (v.bank(item) ?? 0) > 0 || coins < cost ? 0 : atEmpty;
}

/** What a visit to `store` asks for, the cheap runes first so that no Law rune is left without its Air. */
export function runeOrder(store: RuneStore, v: PlanView): { item: string; count: number; price: number }[] {
    let coins = v.inv(COINS) + (v.bank(COINS) ?? 0) - v.purse.keep;
    coins -= blockCoins(v) + spearCoins(coins, v);
    return TELEPORT_RUNES.filter(r => store.sells.includes(r.item))
        .toSorted((a, b) => a.price - b.price)
        .flatMap(r => {
            const count = Math.min(lacking(r, v), Math.floor(Math.max(0, coins) / r.price));
            coins -= count * r.price;
            return count > 0 ? [{ item: r.item, count, price: r.price }] : [];
        });
}
/** As last seen it held a lot, or that was long ago, or it was never seen. */
const stocked = (store: RuneStore, r: Rune, v: PlanView) => {
    const seen = v.shelf(store.title, r.item);
    const wait = SHELF_BACK_TICKS * 2 ** Math.max(0, v.count(shortKey(r.item)) - 1);
    return !seen || seen.count >= lot(r) || seen.ago >= wait;
};
/**
 * The shop a trip is worth now: a rune runs out before the block ends, and a shop that may have it sells the coins' worth of
 * LEAST_CASTS or more. Whether the moment suits is the caller's.
 */
export function runeStoreFor(v: PlanView): RuneStore | undefined {
    if (v.count(RUNE_TRIP_LOST) >= TRIP_TRIES) return undefined;
    for (const r of TELEPORT_RUNES) {
        if (owned(v, r.item) >= LOW_SHARE * r.count || lacking(r, v) < lot(r) || v.count(bareKey(r.item)) > 0) continue;
        const store = RUNE_STORES.find(
            s =>
                s.sells.includes(r.item) &&
                v.level('Magic') >= (s.magic ?? 0) &&
                stocked(s, r, v) &&
                runeOrder(s, v).some(o => o.item === r.item && o.count >= lot(r)),
        );
        if (store) return store;
    }
    return undefined;
}
/** Coins the pack is to hold for the visit. */
export const runeCoins = (store: RuneStore, v: PlanView) =>
    runeOrder(store, v).reduce((n, o) => n + o.count * o.price, 0);

/** The pack has no slot for a rune of the order that has no stack in it: the counter would refuse it. */
export const runeRoomShort = (store: RuneStore, v: PlanView) =>
    runeOrder(store, v).filter(o => v.inv(o.item) === 0).length > v.free;

/** What a visit counts: each rune still lacking that the shelf was short of or did not give, or the visit itself where it failed. */
export const runeCounts = (store: RuneStore | undefined, res: EndedRun, v: PlanView): string[] => {
    if (res.status !== 'done') return [RUNE_TRIP_LOST];
    if (!store) return [];
    return TELEPORT_RUNES.filter(r => runeOrder(store, v).some(o => o.item === r.item)).flatMap(r => {
        const got = res.inventoryDelta[r.item] ?? 0;
        // no slot for it says nothing of the shelf
        if (got >= lot(r) || (v.inv(r.item) === 0 && v.free === 0)) return [];
        if (!stocked(store, r, v)) return [shortKey(r.item)];
        return got > 0 ? [] : [bareKey(r.item)];
    });
};

/** Coins of runes over what the pack carries that are worth a deposit. */
const WORTH_BANKING = 2_000;
/** What a trip left in the pack over what it carries: a restock banks it, as a death would take it. */
export const spareRunes = (v: PlanView) => [
    ...TELEPORT_RUNES.flatMap(({ item, count, price }) =>
        (v.inv(item) - count) * price >= WORTH_BANKING ? [{ item, count: v.inv(item) - count }] : [],
    ),
    ...(v.count(RUNE_COINS_TAKEN) > 0 && v.inv(COINS) > 2 * PACK_COINS
        ? [{ item: COINS, count: v.inv(COINS) - PACK_COINS }]
        : []),
];
