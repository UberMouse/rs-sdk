// What the Iron Man route's legs spend and make of the stocks more than one leg shares, walked in route order from a fresh
// account. The supply walk (route-supply.ts) already checks that every item has an earlier source; this one counts them:
// no balance goes below zero and little is left over. The Magic Guild's Nature and Law runes are priced by the visit:
// each rune the store is short adds 1% of base (to six times base), and one comes back in 300 ticks. Prices and amounts
// are c5time5's real purchases where it has made them (its runs, 2026-12-22); "guess" marks the others. A leg that is not listed moves none of these.
import { describe, expect, test } from 'bun:test';
import { routeView } from '../lib/route';
import { IRONMAN_COINS } from '../plans/knight-coins';
import {
    AXE_COAL,
    GUILD_LAWS,
    MELEE_WEAPON,
    naturesWanted,
    oreNeed,
    runecraftRunes,
    runePrice,
    SLAYER_LAWS,
    SLAYER_RUNES,
    SLAYER_VISIT_LAWS,
    YEW_BOWS,
    YEW_KIT_LAWS,
} from '../plans/lib/ironman';
import { FIRST_VISIT } from '../plans/guild-runes-ironman';
import route from '../routes/ironman';
import { xpForLevel } from '../lib/xp';
import { world } from './world';

/** The account at part 6: c5time5's levels after the yews (before-ranged-40 save). */
const atPart6 = routeView(
    world().skill('Magic', 90, xpForLevel(90)).skill('Smithing', 87, xpForLevel(87)).build(),
    new Map(),
);
const GUILD_NATURES = naturesWanted(atPart6);
const ORE = oreNeed(atPart6);
/** Plates forged of the ore, five bars each, all alched. */
const PLATES = Math.floor(ORE / 5);
/** Laws cast: goutweed's trips (plans/goutweed-potions.ts), then the block's teleports. */
const HERBLORE_LAWS = 200;
const RC_LAWS = runecraftRunes(routeView(world().skill('Runecraft', 1, 0).build(), new Map()));

type Rune = 'Nature rune' | 'Law rune';
const BASE: Record<Rune, number> = { 'Nature rune': 20, 'Law rune': 40 };
const RESTOCK_TICKS = 300;
/** `buys` of a rune, one amount a visit, the visits `gaps` ticks apart: what the store takes for them. */
function price(rune: Rune, buys: number[], gaps: number[]): number {
    let short = 0;
    return buys.reduce((coins, count, visit) => {
        if (visit > 0) short = Math.max(0, short - Math.floor(gaps[visit - 1]! / RESTOCK_TICKS));
        for (let n = 0; n < count; n++) coins += runePrice(BASE[rune], short++);
        return coins;
    }, 0);
}

/** The visits: yew-kit, guild-runes, slayer-supplies, rc-runes. Ticks between them: under the doc's estimates. */
const GAPS = [45_000, 60_000, 75_000];
const LAW_VISITS = [
    YEW_KIT_LAWS,
    GUILD_LAWS - YEW_KIT_LAWS,
    SLAYER_VISIT_LAWS - (GUILD_LAWS - HERBLORE_LAWS),
    RC_LAWS - (SLAYER_VISIT_LAWS - SLAYER_LAWS),
];
const NATURE_VISITS = [YEW_BOWS, GUILD_NATURES, 0, 0];
/** Law runes cast after each visit and before the next. */
const LAWS_CAST = [0, HERBLORE_LAWS, SLAYER_LAWS, RC_LAWS];
/** What one visit's `buys` cost after the visits before it. */
const visitCost = (rune: Rune, buys: number[], visit: number) =>
    price(rune, buys.slice(0, visit + 1), GAPS) - price(rune, buys.slice(0, visit), GAPS);
const law = (visit: number) => visitCost('Law rune', LAW_VISITS, visit);
const nature = (visit: number) => visitCost('Nature rune', NATURE_VISITS, visit);
/** 300 Water and 130 Fire for the goutweed trips. */
const GUILD_ELEMENTALS = 3_900;
/** c5time5: 700 Air, 150 Earth and 80 Water, 12,363. */
const BLOCK_ELEMENTALS = 12_400;
/** 675 Water and 675 Air from a full store: about 22k, with margin. */
const RC_ELEMENTALS = 27_000;

type Stock = 'Coins' | 'Nature rune' | 'Law rune' | 'Bow string' | 'Coal';
type Flow = Partial<Record<Stock, number>>;
/** `topUp`: the leg earns until that many are held, and nothing when they already are. */
const LEDGER: Record<string, { flow?: Flow; topUp?: Flow }> = {
    crafting80: { flow: { 'Bow string': 619 } }, // conductor5
    // its ew-prep mines the quest's 4 and the axe's bar; the quest takes 4
    'elemental-workshop': { flow: { Coal: AXE_COAL } },
    // net of everything before it: c5time5 held 39,689 banked
    'lost-city': { flow: { Coins: 39_689 } },
    'yew-kit': {
        flow: {
            'Nature rune': YEW_BOWS,
            'Law rune': YEW_KIT_LAWS,
            Coins: -nature(0) - law(0),
            Coal: -AXE_COAL,
        },
    },
    'fletch-70': { flow: { 'Bow string': -57 } },
    // 768 coins a High Alch
    'yew-alch': { flow: { 'Bow string': -YEW_BOWS, 'Nature rune': -YEW_BOWS, Coins: YEW_BOWS * 768 } },
    'knight-coins': { topUp: { Coins: IRONMAN_COINS } },
    'buy-dragon-longsword': { flow: { Coins: -MELEE_WEAPON.price } },
    'silver-bar': { flow: { Coins: -150 } },
    // Lowe's price from 12, 1% of base more for each sold: an estimate for 600 bought 200 at a time
    'ghast-arrows': { flow: { Coins: -27_500 } },
    // the Shortbow and 500 Iron arrows: c5time5 paid 29,300 for these and its 550 Steel together
    'ranged-prep': { flow: { Coins: -5_300 } },
    'ranged-bow': { flow: { 'Bow string': -2 } },
    'buy-pickaxe': { flow: { Coins: -32_000 } },
    'guild-runes': {
        flow: {
            'Nature rune': GUILD_NATURES,
            'Law rune': LAW_VISITS[1]!,
            Coins: -nature(1) - law(1) - GUILD_ELEMENTALS,
        },
    },
    'superheat-magic-smithing-99': { flow: { 'Nature rune': -ORE } },
    'alch-platebodies': { flow: { 'Nature rune': -PLATES, Coins: PLATES * 336 } },
    // the faster Herblore plan's model: Vials of water, Eyes of newt and a pestle
    'buy-pestle': { flow: { Coins: -5_000, 'Law rune': -HERBLORE_LAWS } },
    // 20 Ropes and Shantay passes: 597
    'slayer-supplies': { flow: { 'Law rune': LAW_VISITS[2]!, Coins: -law(2) - BLOCK_ELEMENTALS - 600 } },
    // c5time5 earned about 8,500 over its upkeep (a Mirror shield with it) in 21,400 ticks, levels 1 to 80: a careful
    // figure for the whole block
    'slayer-99': { flow: { Coins: 20_000, 'Law rune': -SLAYER_LAWS } },
    'rc-runes': { flow: { Coins: -law(3) - RC_ELEMENTALS, 'Law rune': LAW_VISITS[3]! } },
    'body-runecraft-99': { flow: { 'Law rune': -RC_LAWS } },
};

/** More left at the end than this was earned for nothing. */
const SURPLUS: Record<Stock, number> = { Coins: 30_000, 'Nature rune': 80, 'Law rune': 50, 'Bow string': 300, Coal: 4 };

function walk() {
    const held: Record<Stock, number> = { Coins: 0, 'Nature rune': 0, 'Law rune': 0, 'Bow string': 0, Coal: 0 };
    const short: string[] = [];
    for (const leg of route.legs) {
        const entry = LEDGER[leg.name];
        for (const [stock, n] of Object.entries(entry?.topUp ?? {}) as [Stock, number][])
            held[stock] = Math.max(held[stock], n);
        for (const [stock, n] of Object.entries(entry?.flow ?? {}) as [Stock, number][]) {
            held[stock] += n;
            if (held[stock] < 0) short.push(`${leg.name}: ${stock} ${held[stock]}`);
        }
    }
    return { held, short };
}

describe('the Iron Man route ledger', () => {
    test('every entry names a leg of the route', () => {
        const names = new Set(route.legs.map(l => l.name));
        expect(Object.keys(LEDGER).filter(n => !names.has(n))).toEqual([]);
    });

    test('no stock runs out', () => expect(walk().short).toEqual([]));

    test('little is left over', () => {
        const { held } = walk();
        expect(Object.entries(held).filter(([stock, n]) => n > SURPLUS[stock as Stock])).toEqual([]);
    });

    test('guild-runes tops up to the Law and Nature runes its visit prices', () => {
        expect(FIRST_VISIT['Law rune']()).toBe(GUILD_LAWS);
        expect(FIRST_VISIT['Nature rune'](atPart6)).toBe(GUILD_NATURES);
    });

    // Moving runes between two visits, as far as every cast still has its rune, never makes them cheaper.
    test.each([
        ['Law rune', LAW_VISITS, LAWS_CAST],
        ['Nature rune', NATURE_VISITS, [YEW_BOWS, GUILD_NATURES, 0, 0]],
    ] as [Rune, number[], number[]][])('%s: no other split over the visits is cheaper', (rune, buys, cast) => {
        const enough = (split: number[]) => {
            let held = 0;
            return split.every((n, visit) => (held += n - cast[visit]!) >= 0 && n >= 0);
        };
        const best = price(rune, buys, GAPS);
        const cheaper: string[] = [];
        for (let from = 0; from < buys.length; from++)
            for (let to = 0; to < buys.length; to++)
                for (const n of [10, 25, 50, 100]) {
                    const split = buys.map((b, i) => b + (i === to ? n : 0) - (i === from ? n : 0));
                    if (from !== to && enough(split) && price(rune, split, GAPS) < best)
                        cheaper.push(`${n} from visit ${from} to ${to}`);
                }
        expect(cheaper).toEqual([]);
    });

    // the yews' coins cover them: what is left of earlier visits' runes has restocked in the store
    test('the Runecraft coin leg is skipped with the ledger coins and the runes left over', () => {
        const before = world()
            .skill('Runecraft', 1, 0)
            .inv('Coins', 98_000)
            .inv('Law rune', 200)
            .inv('Water rune', 250)
            .build();
        const leg = route.legs.find(l => l.name === 'rc-coins')!;
        expect(leg.until(routeView(before, new Map()))).toBe(true);
    });

    test('the elemental runes the Guild visit buys are the ones priced', () =>
        expect([FIRST_VISIT['Water rune'](), FIRST_VISIT['Fire rune']()]).toEqual([300, 130]));

    test('the elemental runes the block buys are the ones priced', () =>
        expect(SLAYER_RUNES).toEqual({ 'Air rune': 700, 'Earth rune': 150, 'Water rune': 80 }));
});
