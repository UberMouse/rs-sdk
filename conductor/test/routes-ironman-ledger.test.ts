// What the Iron Man route's legs spend and make of the stocks more than one leg shares, walked in route order from a fresh
// account. The supply walk (route-supply.ts) already checks that every item has an earlier source; this one counts them:
// no balance goes below zero, little is left over, and the Magic Guild's Nature runes cover what the route buys there. A
// leg that is not listed moves none of these. Amounts are measured where a comment says so.
import { describe, expect, test } from 'bun:test';
import { routeView } from '../lib/route';
import { IRONMAN_COINS } from '../plans/knight-coins';
import {
    AXE_COAL,
    naturesWanted,
    NATURES_FOR_ALCH,
    oreNeed,
    runecraftRunes,
    runePrice,
    YEW_BOWS,
} from '../plans/lib/ironman';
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
/** `count` Law runes bought with the store `sold` short: one price curve for the whole route. */
const lawCost = (sold: number, count: number) =>
    Array.from({ length: count }, (_, n) => runePrice(40, sold + n)).reduce((a, b) => a + b, 0);
/** Law runes: part 6 buys 400, part 7 casts 105 to 140 and part 8 the 200 it banks, part 9 buys the rest of its trips. */
const GUILD_LAWS = 400;
const LAWS_SPENT = { herblore: 140, slayer: 200 };
const RC_LAWS = runecraftRunes(routeView(world().skill('Runecraft', 1, 0).build(), new Map()));
const LAWS_BOUGHT_FOR_RC = RC_LAWS - (GUILD_LAWS - LAWS_SPENT.herblore - LAWS_SPENT.slayer);
/** The store still 150 short at part 9 (one back in 300 ticks); water and air for the same trips are about 27,000. */
const RC_COINS_NEEDED = lawCost(150, LAWS_BOUGHT_FOR_RC) + 27_000;
const natureCost = (count: number) =>
    Array.from({ length: count }, (_, n) => runePrice(20, n)).reduce((a, b) => a + b, 0);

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
        flow: { 'Nature rune': YEW_BOWS, Coins: 1_000 - natureCost(YEW_BOWS), Coal: -AXE_COAL },
    },
    'fletch-70': { flow: { 'Bow string': -57 } },
    // 768 coins a High Alch
    'yew-alch': { flow: { 'Bow string': -YEW_BOWS, 'Nature rune': -YEW_BOWS, Coins: YEW_BOWS * 768 } },
    'knight-coins': { topUp: { Coins: IRONMAN_COINS } },
    'buy-dragon-longsword': { flow: { Coins: -100_000 } },
    'ranged-prep': { flow: { Coins: -5_000 } },
    'ranged-bow': { flow: { 'Bow string': -2 } },
    'buy-pickaxe': { flow: { Coins: -32_000 } },
    // LegSweep: 166,000 for every rune of the visit
    'guild-runes': { flow: { Coins: -166_000, 'Nature rune': GUILD_NATURES, 'Law rune': GUILD_LAWS } },
    'superheat-magic-smithing-99': { flow: { 'Nature rune': -ORE } },
    'alch-platebodies': { flow: { 'Nature rune': -PLATES, Coins: PLATES * 336 } },
    // Ropes and Shantay passes; part 6's Law runes left over cover the 200 it wants, so none are bought
    'slayer-supplies': { flow: { Coins: -1_000 } },
    // conductor5's block: 3,546 coins fell to 48, none looted
    'slayer-99': { flow: { Coins: -3_500, 'Law rune': -LAWS_SPENT.slayer } },
    'buy-pestle': { flow: { Coins: -5_000, 'Law rune': -LAWS_SPENT.herblore } },
    'rc-coins': { topUp: { Coins: RC_COINS_NEEDED } },
    'rc-runes': { flow: { Coins: -RC_COINS_NEEDED, 'Law rune': LAWS_BOUGHT_FOR_RC } },
    'body-runecraft-99': { flow: { 'Law rune': -RC_LAWS } },
};

/** More left at the end than this was earned for nothing. */
const SURPLUS: Record<Stock, number> = { Coins: 40_000, 'Nature rune': 80, 'Law rune': 50, 'Bow string': 300, Coal: 4 };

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

    test('the Guild has the Nature runes: its 1,000, and one back each 300 ticks from the yews to part 6', () => {
        // parts 4 and 5 between the two visits: the estimates of docs/route-342k.md rows 25-36, rounded down
        const ticksBetween = 60_000;
        expect(YEW_BOWS + GUILD_NATURES).toBeLessThanOrEqual(1_000 + ticksBetween / 300);
        expect(GUILD_NATURES).toBe(ORE + NATURES_FOR_ALCH);
    });
});
