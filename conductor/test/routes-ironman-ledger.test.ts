// What the Iron Man route's legs spend and make of the stocks more than one leg shares, walked in route order from a fresh
// account. The supply walk (route-supply.ts) already checks that every item has an earlier source; this one counts them:
// no balance goes below zero and little is left over. The Magic Guild's Nature and Law runes are priced by the visit:
// each rune the store is short adds 1% of base (to six times base), and one comes back in 300 ticks. Every flow names
// the run it was measured in, or says it is modelled. The order of parts 7 and 8 does not change the sums. A leg that is
// not listed moves none of these.
import { RC_VISIT, VISIT as GUILD_VISIT } from '../plans/guild-runes-rc';
import { describe, expect, test } from 'bun:test';
import { type Leg, type LegSpec, taskLegPlan } from '../lib/route';
import { holdings, pursePlanned } from '../lib/route-coins';
import { routeView } from '../lib/route-view';
import { ALSO_GIVES, EATERS, waitsFor } from '../lib/route-needs';
import { loadRoutePlans } from '../lib/run-cli';
import type { PlanView } from '../lib/plan';
import { IRONMAN_COINS } from '../plans/knight-coins';
import { KIT_COINS } from '../plans/magic-kit';
import { runesCostEmpty } from '../plans/lib/guild-runes';
import { TELEPORT_VISIT } from '../plans/guild-runes-teleport';
import { OPENING_COINS } from '../plans/knight-coins-opening';
import { STARTER_ARROWS } from '../plans/ranged-prep';
import {
    AXE_COAL,
    barsShort,
    GUILD_LAWS,
    HERBLORE_HOME_LAWS,
    MELEE_WEAPON,
    EARLY_NATURES,
    naturesWanted,
    oreNeed,
    runecraftLaws,
    LAW_TRIPS,
    runePrice,
    SLAYER_LAWS,
    SLAYER_RUNES,
    SLAYER_VISIT_LAWS,
    YEW_BOWS,
    YEW_KIT_LAWS,
} from '../plans/lib/ironman';
import { FIRST_VISIT } from '../plans/guild-runes-ironman';
import route from '../routes/ironman';
import { MAX_XP, xpForLevel } from '../lib/xp';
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
/** c5time5's saves of 2026-12-22, from the yews to Slayer 80. */
const C5 = 'c5time5 2026-12-22';
/** Law runes of the goutweed trips: 108 measured for 697,000 XP (c5time5), with a margin. */
const HERBLORE_LAWS = 130;
/** Of Slayer XP 1 to 99, the part c5time5 had done at Slayer 80. */
const SLAYER_PART = 267_620 / 998_458;
/** Each rune c5time5 cast from Slayer 1 to 80, scaled to the whole block. */
const slayerUse = (used: number) => Math.round(used / SLAYER_PART);
/** Law runes UberBot3 cast from Slayer 1 to 99. */
const SLAYER_LAWS_CAST = 79;
/** The account at part 9, and the body altar trips of 4,500 XP left after what the Law trips pay. */
const RC_START = routeView(world().skill('Runecraft', 1, 0).build(), new Map());
const BODY_TRIPS = Math.ceil((MAX_XP - LAW_TRIPS * 5_937) / 4_500);
const RC_LAWS = runecraftLaws(routeView(world().skill('Runecraft', 1, 0).build(), new Map()));

/**
 * The amounts the route provides for, against what a run used: a constant above FACTOR times its row buys or earns what
 * nothing spends.
 */
const FACTOR = 2;
const MEASURED: { name: string; constant: number; used: number; run: string }[] = [
    // more than c5time5's 168: it is the use the block was short for
    {
        name: 'Slayer Air runes',
        constant: SLAYER_RUNES['Air rune'],
        used: Math.round((205 * 998_458) / 735_670),
        run: 'c6fresh1, 1 to 94, 2026-12-23',
    },
    { name: 'Slayer Earth runes', constant: SLAYER_RUNES['Earth rune'], used: slayerUse(8), run: C5 },
    { name: 'Slayer Water runes', constant: SLAYER_RUNES['Water rune'], used: slayerUse(2), run: C5 },
    { name: 'Slayer Law runes', constant: SLAYER_LAWS, used: SLAYER_LAWS_CAST, run: 'UberBot3, 1 to 99, 2026-12-25' },
    // No single run used it: put together for no arrow coming back. 124 shot at the chickens (c6fresh2), and 77 the ghasts cost
    // conductor4w8 with others picked up, about what arrowsToGo (plans/lib/arrow-trip.ts) gives for Ranged 40 to 50 with none back (75).
    {
        name: 'Iron arrows (Hickton)',
        constant: STARTER_ARROWS,
        used: 201,
        run: 'c6fresh2, 2026-12-23, and conductor4w8, 2026-12-22',
    },
    { name: 'Yew longbows', constant: YEW_BOWS, used: 228, run: C5 },
];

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
    Math.max(0, SLAYER_VISIT_LAWS - (GUILD_LAWS - HERBLORE_LAWS)),
    Math.max(0, RC_LAWS - (SLAYER_VISIT_LAWS - SLAYER_LAWS)),
];
const NATURE_VISITS = [YEW_BOWS + EARLY_NATURES, GUILD_NATURES - EARLY_NATURES, 0, 0];
/** Law runes cast after each visit and before the next: Slayer cast 58 (c6fresh2) and 84 (c6fresh3), Herblore after it 12. */
const LAWS_CAST = [0, HERBLORE_LAWS, SLAYER_LAWS + HERBLORE_HOME_LAWS, RC_LAWS];
/** What one visit's `buys` cost after the visits before it. */
const visitCost = (rune: Rune, buys: number[], visit: number) =>
    price(rune, buys.slice(0, visit + 1), GAPS) - price(rune, buys.slice(0, visit), GAPS);
const law = (visit: number) => visitCost('Law rune', LAW_VISITS, visit);
const nature = (visit: number) => visitCost('Nature rune', NATURE_VISITS, visit);
/** 300 Water and 130 Fire for the goutweed trips, 100 Air of the Slayer block's. */
const GUILD_ELEMENTALS = 4_500;
/** 150 Air, 40 Earth and 15 Water: c5time5 paid about 9 an Air rune for 250. */
const BLOCK_ELEMENTALS = 2_100;
/** 675 Water and 675 Air from a full store: about 22k, with margin. */
const RC_ELEMENTALS = 27_000;

type Elemental = 'Water rune' | 'Air rune' | 'Fire rune';
type Stock = 'Coins' | 'Nature rune' | 'Law rune' | 'Bow string' | 'Coal' | Elemental;
type Flow = Partial<Record<Stock, number>>;
/** `topUp`: the leg earns until that many are held, and nothing when they already are. */
const LEDGER: Record<string, { flow?: Flow; topUp?: Flow; run: string }> = {
    'knights-99': { flow: { Coins: 22_000 }, run: 'saves/opening-after-knights.json' },
    'fly-85': { flow: { Coins: -3_400 }, run: 'model: 500 Feathers were 3,205, and the rod and net' },
    'mithril-scimitar': { flow: { Coins: -1_040 }, run: 'model: the shop price' },
    // both staffs and the Air and Fire runes, at a full shelf
    'magic-kit': { flow: { Coins: -KIT_COINS }, run: 'model: the store price curve' },
    // 80 a pocket, from 62 pockets on
    'magic-to-66-blast': { flow: { Coins: 5_000 }, run: 'rsrc1, public-stock save, 2026-12-23' },
    // 50 Law, 150 Air and the other elementals for the quest legs' teleports
    'guild-runes-teleport': { flow: { Coins: -3_100 }, run: 'model: the store price curve' },
    crafting80: { flow: { 'Bow string': 310 }, run: 'model: the leg stops at 310' },
    // its ew-prep mines the quest's 4 and the axe's bar; the quest takes 4
    'elemental-workshop': { flow: { Coal: AXE_COAL }, run: 'conductor5' },
    'opening-coins': { topUp: { Coins: OPENING_COINS }, run: 'its plan target' },
    // 72 at Lost City and 550 before it
    'lost-city': { flow: { Coins: -622 }, run: C5 },
    'yew-kit': {
        flow: {
            'Nature rune': YEW_BOWS + EARLY_NATURES,
            'Law rune': YEW_KIT_LAWS,
            Coins: -nature(0) - law(0),
            Coal: -AXE_COAL,
        },
        run: 'model: the store price curve',
    },
    // 600 Steel and 159 Mithril arrowtips measured at 18,300; the 759 Feathers at 6,360 with none banked, by the price curve
    // and the Shortbow and 250 Iron arrows, 1,614 by the price curve
    'fletch-arrows': { flow: { Coins: -26_700 }, run: 'c5quest2 2026-12-23' },
    // 768 coins a High Alch
    'yew-alch': {
        flow: { 'Bow string': -YEW_BOWS, 'Nature rune': -YEW_BOWS, Coins: YEW_BOWS * 768 },
        run: C5,
    },
    'knight-coins': { topUp: { Coins: IRONMAN_COINS }, run: 'its plan target' },
    'buy-dragon-dagger': { flow: { Coins: -MELEE_WEAPON.price }, run: C5 },
    // and Death Plateau's ten Bread
    'silver-bar': { flow: { Coins: -300 }, run: 'model: the shop prices' },
    'ranged-bow': { flow: { 'Bow string': -2 }, run: C5 },
    // 13,000 the hammer, the rest 64 sets, from Crafting 82
    // 150 Iron at most, 3 to 8 coins each
    'ghast-arrows': { flow: { Coins: -800 }, run: 'model: the store price curve' },
    'mortton-temple': { flow: { Coins: -31_671 }, run: 'conductor4w8 2026-12-22T21-34-28-728Z' },
    'buy-pickaxe': { flow: { Coins: -32_000 }, run: C5 },
    'guild-runes': {
        flow: {
            'Nature rune': GUILD_NATURES - EARLY_NATURES,
            'Law rune': LAW_VISITS[1]!,
            Coins: -nature(1) - law(1) - GUILD_ELEMENTALS,
        },
        run: 'model: the store price curve',
    },
    // one a cast and one a platebody
    'magic-smithing-99': { flow: { 'Nature rune': -ORE - PLATES, Coins: PLATES * 336 }, run: 'model' },
    // the faster Herblore plan's model: Vials of water, Eyes of newt and a pestle
    'buy-pestle': { flow: { Coins: -8 }, run: 'model' },
    'herblore-to-slayer': { flow: { Coins: -4_992, 'Law rune': -HERBLORE_LAWS }, run: 'model' },
    // 20 Ropes and Shantay passes: 597
    'slayer-supplies': {
        flow: { 'Law rune': LAW_VISITS[2]!, Coins: -law(2) - BLOCK_ELEMENTALS - 600 },
        run: 'model: the store price curve',
    },
    // Coins: what c6fresh1 picked up from Pyrefiends (14,090) is left lying now (lib/slayer/spots.ts SPARE_LOOT_KINDS)
    'slayer-99': { flow: { Coins: -15_000, 'Law rune': -SLAYER_LAWS_CAST }, run: `${C5}, Laws UberBot3 2026-12-25` },
    'rc-runes': {
        flow: { Coins: -law(3) - RC_ELEMENTALS, 'Law rune': LAW_VISITS[3]! },
        // every elemental the loop casts, bought here whatever the potions left of the earlier visit's
        topUp: {
            'Water rune': RC_VISIT['Water rune'](RC_START),
            'Air rune': RC_VISIT['Air rune'](RC_START),
            'Fire rune': RC_VISIT['Fire rune']!(RC_START),
        },
        run: 'model: the store price curve',
    },
    'body-runecraft-99': {
        flow: {
            'Law rune': -RC_LAWS,
            'Water rune': -(3 * BODY_TRIPS + LAW_TRIPS),
            'Air rune': -(3 * BODY_TRIPS + 6 * LAW_TRIPS),
            'Fire rune': -LAW_TRIPS,
        },
        run: 'model: 3 Water and 3 Air a body trip, 1 Water, 6 Air and 1 Fire a Law trip',
    },
};

/** Coins left at guild-runes, where the route has fewest: prices and drops differ from run to run. */
const COIN_FLOOR = 5_000;
/** More left at the end than this was earned for nothing. */
const SURPLUS: Record<Stock, number> = {
    Coins: 30_000,
    'Nature rune': 80,
    'Law rune': 50,
    'Bow string': 300,
    Coal: 4,
    'Water rune': 100,
    'Air rune': 100,
    'Fire rune': 10,
};

/** An account under the goutweed walk's levels at part 7 (`belowGoutweed`): all of Herblore falls to part 9. */
function putOffLedger(): typeof LEDGER {
    const at9 = routeView(world().skill('Herblore', 46, xpForLevel(46)).skill('Runecraft', 1, 0).build(), new Map());
    // Part 6's runes last through Slayer, whose own visit then buys none.
    const kept = GUILD_LAWS - SLAYER_LAWS_CAST;
    const bought = GUILD_VISIT['Law rune'](at9) - kept;
    const used = Math.ceil(((MAX_XP - xpForLevel(46)) / 697_000) * 108);
    const rcBuy = Math.max(0, RC_LAWS - (kept + bought - used));
    const rcCost = price('Law rune', [bought + rcBuy], []) + RC_ELEMENTALS;
    const run = 'model: 108 Law runes for 697,000 XP (c5time5)';
    return {
        ...LEDGER,
        'herblore-to-slayer': { flow: {}, run },
        'slayer-supplies': { flow: { Coins: -BLOCK_ELEMENTALS - 600 }, run },
        'herblore-99': { flow: { 'Law rune': bought - used, Coins: -price('Law rune', [bought], []) - 5_000 }, run },
        // The leg steals what the runes cost beyond the coins held, just before them (routes/ironman-9-runecraft.ts): 4,601 here.
        'rc-coins': { topUp: { Coins: rcCost }, run: 'its until' },
        'rc-runes': { ...LEDGER['rc-runes']!, flow: { 'Law rune': rcBuy, Coins: -rcCost } },
    };
}

/**
 * A Guild shelf that holds only `shelf` Nature runes at part 6, its Law runes at every visit from then on as dear (300 of
 * them come back between two at most: priced as if none did). The Natures go on ore first, the platebodies are alched with
 * what is over, and part 9 buys the rest at an emptied shelf's price with what coins are left.
 */
function shortShelfLedger(shelf: number): typeof LEDGER {
    const run = 'model: the store price curve';
    const gone = 1_000 - shelf;
    const dear = (rune: Rune, count: number) =>
        Array.from({ length: count }, (_, n) => runePrice(BASE[rune], gone + n)).reduce((a, b) => a + b, 0);
    const natures = Math.min(shelf, GUILD_NATURES - EARLY_NATURES);
    const held = EARLY_NATURES + natures;
    const bars = barsShort(atPart6);
    const casts = Math.min(held, bars);
    const alchs = Math.min(held - casts, bars / 5);
    return {
        ...LEDGER,
        'guild-runes': {
            flow: {
                'Nature rune': natures,
                'Law rune': LAW_VISITS[1]!,
                Coins: -dear('Nature rune', natures) - dear('Law rune', LAW_VISITS[1]!) - GUILD_ELEMENTALS,
            },
            run,
        },
        'magic-smithing-99': { flow: { 'Nature rune': -casts - alchs, Coins: alchs * 336 }, run: 'model' },
        'slayer-supplies': {
            flow: { 'Law rune': LAW_VISITS[2]!, Coins: -dear('Law rune', LAW_VISITS[2]!) - BLOCK_ELEMENTALS - 600 },
            run,
        },
        'rc-runes': {
            ...LEDGER['rc-runes']!,
            flow: { Coins: -dear('Law rune', LAW_VISITS[3]!) - RC_ELEMENTALS, 'Law rune': LAW_VISITS[3]! },
        },
    };
}

function walk(legs: readonly Leg[] = route.legs, ledger = LEDGER) {
    const held = Object.fromEntries(Object.keys(SURPLUS).map(k => [k, 0])) as Record<Stock, number>;
    const short: string[] = [];
    for (const leg of legs) {
        const entry = ledger[leg.name];
        for (const [stock, n] of Object.entries(entry?.topUp ?? {}) as [Stock, number][])
            held[stock] = Math.max(held[stock], n);
        for (const [stock, n] of Object.entries(entry?.flow ?? {}) as [Stock, number][]) {
            held[stock] += n;
            if (held[stock] < 0) short.push(`${leg.name}: ${stock} ${held[stock]}`);
        }
    }
    return { held, short };
}

const { plans } = await loadRoutePlans(route);
const sources = {
    plan: (s: LegSpec) => plans.get(s)?.def ?? taskLegPlan(s),
    source: (s: LegSpec) => plans.get(s)?.source,
};
const SKILLS = (
    'Attack Defence Strength Hitpoints Ranged Prayer Magic Cooking Woodcutting Fletching Fishing Firemaking ' +
    'Crafting Smithing Mining Herblore Agility Thieving Slayer Runecraft'
).split(' ');
const fresh = SKILLS.reduce((w, skill) => w.skill(skill, 1), world().quests({}));
/** A new account with those coins, and `banked` in the bank. */
function accountWith(coins: number, banked: Record<string, number> = {}) {
    const w = fresh.inv('Coins', Math.max(1, coins), { id: 995 });
    return routeView(w.build(), new Map([['Rope', 1], ...Object.entries(banked)]));
}
/** Who still waits for `blocked`, put off, on that view, and for what. */
function waiting(blocked: Leg, view: ReturnType<typeof accountWith>) {
    const from = route.legs.slice(route.legs.indexOf(at(blocked.name))).filter(l => l.skip === undefined);
    return Object.fromEntries(
        from.slice(1).flatMap(l => {
            const why = waitsFor(l, blocked, sources, holdings(from, l, view));
            return why === null ? [] : [[l.name, why]];
        }),
    );
}
/** Who waits for knights-99 with those coins held. */
const knightsOff = (coins: number) => waiting(at('knights-99'), accountWith(coins));
const bothOwned: Leg['until'] = v => ['Staff of air', 'Staff of fire'].every(i => v.held(i) + v.bank(i)! > 0);
const shops = (l: Leg) =>
    [l, ...(l.prep ?? [])].some(p => sources.plan(p).phases.some(({ task }) => task.name === 'shop'));
const silent = (l: Leg) => !l.refills && l.coins === undefined && l.spends === undefined;
/** The leg `name` with another `until`. */
function changed(name: string, until: Leg['until']): Leg {
    const one: Leg = { ...at(name), until };
    plans.set(one, plans.get(at(name))!);
    return one;
}
/** Every reason a later leg has to wait for the leg `name`, whatever the account holds. */
function reasons(name: string): string {
    const later = route.legs.slice(route.legs.indexOf(at(name)) + 1).filter(l => l.skip === undefined);
    return later.map(l => waitsFor(l, at(name), sources) ?? '').join(' ');
}
const needed = new Map<string, boolean>();
/** Whether `l` needs anything of `e` at all: read once, as the route does. */
function ever(l: Leg, e: Leg): boolean {
    const key = `${l.name} < ${e.name}`;
    if (!needed.has(key)) needed.set(key, waitsFor(l, e, sources) !== null);
    return needed.get(key)!;
}
const orders = new Map<string, Leg[]>();
/** The order `--go-on` plays the route in with `blocked` failing: what it can play past it, then it, then the rest. */
function goOnOrder(blocked: Leg, coins?: number): readonly Leg[] {
    const key = `${blocked.name} ${coins}`;
    if (!orders.has(key)) orders.set(key, playedPast(blocked, coins));
    return orders.get(key)!;
}
function playedPast(blocked: Leg, coins?: number): Leg[] {
    const open = route.legs.filter(l => l.skip === undefined);
    const order = open.splice(0, open.indexOf(blocked));
    for (;;) {
        const view = accountWith(coins ?? walk(order).held.Coins);
        const next = open.find((l, i) => {
            if (l === blocked) return false;
            const inTheWay = open.slice(0, i).filter(e => ever(l, e));
            // the same for each of them, and dear
            const has = inTheWay.length ? holdings(open, l, view) : undefined;
            return inTheWay.every(e => waitsFor(l, e, sources, has) === null);
        });
        if (!next) return [...order, ...open];
        order.push(...open.splice(open.indexOf(next), 1));
    }
}

/** The coins the route has at `leg` when part 6's shelf held `shelf` Natures. */
const coinsBefore = (leg: string, shelf: number) =>
    walk(route.legs.slice(0, route.legs.indexOf(at(leg))), shortShelfLedger(shelf)).held.Coins;

const plenty = () => 1e6;
/** The gates of `l` and its plan that fail for a level under 99 in a skill not in `trained`, all else being there. */
function lacksLevels(l: Leg, trained: ReadonlySet<string>): string[] {
    const view = {
        ...accountWith(1e6),
        inv: plenty,
        held: plenty,
        worn: plenty,
        bank: plenty,
        level: (s: string) => (trained.has(s.toLowerCase()) ? 99 : 1),
        quest: () => 'done',
        questDone: () => true,
        questStarted: () => true,
    } as unknown as PlanView;
    const gates = Object.entries({ ...sources.plan(l).requires, ...l.requires });
    return gates.filter(([, holds]) => !holds(view)).map(([gate]) => `${l.name}: ${gate}`);
}
/** Those gates over `order`, each leg with what the ones before it trained. */
function gatesMissed(order: readonly Leg[]): string[] {
    const trained = new Set<string>();
    return order.flatMap(l => {
        const missed = lacksLevels(l, trained);
        for (const s of GAINED[l.name]?.split(' ') ?? []) trained.add(s.toLowerCase());
        return missed;
    });
}

const at = (name: string) => route.legs.find(l => l.name === name)!;

/** Skills each leg gained over 10,000 XP in when c6fresh1 played the route (2026-12-22, its run records), less where it says so. */
const GAINED: Record<string, string> = {
    'first-coins': 'Thieving', // 800, all there is to do
    'restless-ghost': 'Prayer',
    'waterfall-rush': 'Attack Strength',
    'fight-arena': 'Attack Strength Thieving',
    'knights-99': 'Thieving',
    'fly-85': 'Fishing Cooking',
    'harpoon-99': 'Fishing Cooking',
    'magic-to-66-blast': 'Magic Hitpoints Thieving',
    'agility-99': 'Agility',
    'shantay-shopping': 'Smithing', // 1,875, to level 15
    'priest-in-peril': 'Prayer',
    'druidic-ritual': 'Herblore', // 6,250
    'jungle-potion': 'Herblore',
    crafting80: 'Crafting',
    'opening-coins': 'Thieving',
    'knights-sword': 'Smithing',
    'elemental-workshop': 'Smithing Crafting Mining',
    'holy-grail': 'Defence Prayer',
    'yew-kit': 'Thieving',
    'fm-wc-99': 'Firemaking Woodcutting',
    'fletch-arrows': 'Fletching Woodcutting',
    'yew-alch': 'Woodcutting Fletching Magic',
    'lost-city': 'Strength',
    'ranged-prep': 'Ranged',
    'nature-spirit': 'Crafting Hitpoints Defence Attack',
    'mortton-temple': 'Crafting Herblore Strength',
    'ghast-ranged': 'Ranged Hitpoints Prayer',
    'magic-smithing-99': 'Magic Smithing Mining',
    'death-plateau': 'Attack',
    'troll-stronghold': 'Strength Hitpoints',
    'eadgars-ruse': 'Herblore',
    'goutweed-food': 'Cooking Fishing',
    'herblore-to-slayer': 'Herblore Magic',
    'power-amulet': 'Strength',
    'slayer-99': 'Strength Hitpoints Defence Slayer Attack Magic Prayer Ranged Herblore',
    'bone-yard-prayer': 'Prayer',
    'herblore-99': 'Herblore Magic',
    'body-talisman': 'Strength Hitpoints',
    'plague-city': 'Mining',
    'body-runecraft-99': 'Runecraft Mining Magic',
    // not played there: the plan of a leg that was, or its one task
    'magic-to-66': 'Magic',
    'magic-to-66-giants': 'Magic',
    'magic-to-66-rest': 'Magic',
    'entrana-glass': 'Crafting',
    'ranged-dragons': 'Ranged',
    'ghast-prayer': 'Prayer',
    'magic-smithing-rest': 'Magic Smithing',
    'smithing-furnace': 'Smithing Mining',
    'mining-99': 'Mining',
};

/** Legs that leave fewer than five others to play when put off, by why: nearly each one after them is on the same thread. */
const FEW_PLAY = new Set(
    Object.values({
        'after it only the furnace, which waits for Magic 99, and Mining': 'magic-casts',
        'first coins, Prayer 43 and Attack 83 come before any fight or theft that pays':
            'skip-tutorial first-coins restless-ghost waterfall-rush fight-arena knights-99',
        'its fish are the food of the quests and fights after it':
            'fly-85 harpoon-99 food-stock quest-food slayer-food',
        'one quest opens the next: Zanaris, Nature Spirit, the temple, the ghasts':
            'lost-city buy-dragon-dagger nature-spirit serum-diary mortton-temple',
        'its Ranged is what the later fights are fought with': 'ranged-prep ghast-ranged',
        'its axe, runes and Smithing go into the platebodies, and those into Death Plateau':
            'buy-pickaxe guild-runes magic-smithing-99',
        "Death Plateau, Troll Stronghold and Eadgar's Ruse open the goutweed, all of Herblore":
            'death-plateau troll-stronghold buy-pestle eadgars-ruse goutweed-food dusty-key zaff-air herblore-to-slayer',
        'Slayer to 99 is one block, and what it wears, casts and carries comes before it':
            'slayer-supplies dramen-staff poison-dagger power-amulet slayer-99',
        'the end of the route: few are left':
            'ranged-dragons ghast-prayer bone-yard-prayer herblore-99 law-talisman rc-coins rc-runes body-talisman body-runecraft-99 guild-natures magic-smithing-rest smithing-furnace',
    }).flatMap(names => names.split(' ')),
);

describe('the Iron Man route ledger', () => {
    test('every entry names a leg of the route', () => {
        const names = new Set(route.legs.map(l => l.name));
        expect(Object.keys(LEDGER).filter(n => !names.has(n))).toEqual([]);
    });

    test('no stock runs out', () => expect(walk().short).toEqual([]));

    test('coins are left at guild-runes, with the yews and with no more than the knights top up to', () => {
        const end = route.legs.indexOf(at('guild-runes')) + 1;
        expect(walk(route.legs.slice(0, end)).held.Coins).toBeGreaterThanOrEqual(COIN_FLOOR);
        const spent = walk(route.legs.slice(route.legs.indexOf(at('knight-coins')) + 1, end)).held.Coins;
        expect(IRONMAN_COINS + spent).toBeGreaterThanOrEqual(COIN_FLOOR);
    });

    test('no stock runs out with all of Herblore put off to part 9', () =>
        expect(walk(route.legs, putOffLedger()).short).toEqual([]));

    // with the platebodies not alched: 70,894 coins at death-plateau from a bare shelf, 42,814 from a half-full one
    test('a short Guild shelf at part 6 leaves the coins of every leg up to rc-runes, which steals its own', () => {
        expect([0, 500].map(shelf => coinsBefore('death-plateau', shelf))).toEqual([70_894, 42_814]);
        for (let shelf = 0; shelf <= 700; shelf += 50) {
            expect(coinsBefore('death-plateau', shelf)).toBeGreaterThan(5_000);
            expect(coinsBefore('slayer-supplies', shelf)).toBeGreaterThan(5_000);
            // Slayer buys with what there is, and rc-coins comes before the runes
            const short = walk(route.legs, shortShelfLedger(shelf)).short.map(l => l.split(':')[0]!);
            expect(short.filter(l => !['slayer-supplies', 'slayer-99', 'rc-runes'].includes(l))).toEqual([]);
        }
    });
    test('no stock runs out on any order --go-on plays with one leg put off', () => {
        const short = route.legs
            .filter(l => l.skip === undefined)
            .flatMap(b => walk(goOnOrder(b)).short.map(s => `${b.name} put off: ${s}`));
        // a leg earns the coins it cannot do without and goes on with fewer of the others
        expect(short.filter(s => !s.includes(': Coins '))).toEqual([]);
    }, 30_000);

    test('every leg the needs tables name is one of the route', () => {
        const names = new Set(route.legs.map(l => l.name));
        expect([...Object.keys(ALSO_GIVES), ...EATERS].filter(n => !names.has(n))).toEqual([]);
        expect(route.legs.flatMap(l => l.insteadOf ?? []).filter(n => !names.has(n))).toEqual([]);
    });

    // The table shows a leg that would stop much of the route before it does (zaff-staves held back 32 of 46).
    test('a leg put off holds others back for a level only if it trains that skill', () => {
        const legs = route.legs.filter(l => l.skip === undefined);
        const wrong: string[] = [];
        const few: string[] = [];
        const table = legs.slice(0, -1).map((blocked, i) => {
            const why = legs.slice(i + 1).flatMap(l => waitsFor(l, blocked, sources) ?? []);
            for (const skill of new Set(why.flatMap(w => /^(\w+) levels$/.exec(w)?.[1] ?? [])))
                if (!GAINED[blocked.name]?.split(' ').includes(skill)) wrong.push(`${blocked.name}: ${skill}`);
            const later = legs.length - i - 1;
            const now = Object.keys(waiting(blocked, accountWith(900_000))).length;
            const plays = goOnOrder(blocked).indexOf(blocked) - i;
            if (plays < Math.min(5, later) && !FEW_PLAY.has(blocked.name)) few.push(`${blocked.name}: ${plays}`);
            return `${blocked.name.padEnd(22)} ${now} of ${later} wait for it, ${plays} play`;
        });
        console.log(`Put off alone, all coins held, nothing else owned:\n${table.join('\n')}`);
        expect(wrong).toEqual([]);
        expect(few).toEqual([]);
    }, 30_000);
    test('no leg plays past a put-off one that trains a level its plan asks for', () => {
        const legs = route.legs.filter(l => l.skip === undefined);
        // the combat levels, which the view does not raise
        const inOrder = new Set(gatesMissed(legs));
        expect([...inOrder].filter(g => !g.includes(': combat level '))).toEqual([]);
        const wrong = legs.flatMap(b => {
            // with coins for all the most legs play
            const order = goOnOrder(b, 900_000);
            return gatesMissed(order.slice(0, order.indexOf(b))).flatMap(g =>
                inOrder.has(g) ? [] : `${b.name} put off: ${g}`,
            );
        });
        expect(wrong).toEqual([]);
    }, 60_000);
    test('knight-coins alchs longbows only when there are some', () => {
        for (const l of ['fletch-arrows', 'yew-alch'])
            expect(waiting(at(l), accountWith(900_000))['knight-coins']).toBeUndefined();
    });
    test("coins earned for Herblore's Laws are spent on nothing else", () => {
        const laws = at('herblore-99').prep!.find(p => p.name === 'herblore-laws')!;
        const buy = sources.plan(laws).phases.find(p => p.name === 'buy')!.params as (v: PlanView) => {
            buy: { item: string }[];
        };
        expect(new Set(buy(accountWith(5_280)).buy.map(b => b.item))).toEqual(new Set(['Law rune']));
    });
    test('the late teleport runes are saved for by nobody', () => {
        const late = at('guild-runes-teleport-late');
        const v = routeView(
            world().quests({}).inv('Coins', 19_698, { id: 995 }).skill('Magic', 66).skill('Agility', 1).build(),
            new Map([['Coins', 0]]),
        );
        const planned = (legs: readonly Leg[]) => pursePlanned(legs, at('guild-runes-teleport'), v);
        expect(planned(route.legs)).toEqual(planned(route.legs.filter(l => l !== late)));
    });
    test('knight-coins spends what runes there are, whoever else would', () => {
        for (const coins of [500, 20_000, 70_000])
            expect(waiting(at('yew-kit'), accountWith(coins))['knight-coins']).toBeUndefined();
        expect(Object.values(waiting(at('knight-coins'), accountWith(900_000)))).not.toContain('Nature rune to spend');
    });
    test('with the logs put off the fish are caught all the same, and Lost City waits for its Woodcutting', () => {
        const held = waiting(at('fm-wc-99'), accountWith(900_000));
        expect(held['lost-city']).toBe('Woodcutting levels');
        for (const l of ['food-stock', 'quest-food', 'goutweed-food', 'nature-spirit']) expect(held[l]).toBeUndefined();
    });
    test('every leg that shops states its coins', () => {
        expect(route.legs.filter(l => l.skip === undefined && shops(l) && silent(l)).map(l => l.name)).toEqual([]);
    });
    test('ranged-prep states no coins for a Shortbow banked or worn', () => {
        const cost = at('ranged-prep').coins as (v: PlanView) => number;
        const worn = { ...accountWith(1), held: (i: unknown) => (i === 'Shortbow' ? 1 : 0) };
        expect([accountWith(1), accountWith(1, { Shortbow: 1 }), worn].map(cost)).toEqual([3_100, 0, 0]);
    });
    test('no leg takes the coins a put-off one is counted on to have', () => {
        const dagger = at('buy-dragon-dagger');
        const itsPrice = accountWith(30_300, { Shortbow: 1, 'Iron arrow': 173 });
        expect(waiting(dagger, itsPrice)['mortton-temple']).toBe('Coins to spend');
        expect(waiting(dagger, accountWith(300_000))['mortton-temple']).toBeUndefined();
        expect(waiting(dagger, itsPrice)['ghast-ranged']).toBeUndefined();
    });
    test('an errand its leg wants no more after a level or a quest gives neither', () => {
        for (const errand of [
            'zaff-air',
            'dusty-key',
            'slayer-supplies',
            'buy-pickaxe',
            'law-talisman',
            'guild-runes',
            'entrana-buckets',
            'read-scroll',
        ])
            expect(reasons(errand)).not.toMatch(/levels|quest |not known/);
        expect(reasons('plague-city')).toMatch(/quest elena/);
    });

    // alch coins are counted on, and the essence ends Mining: neither is in the leg's until
    test.each([
        ['magic-smithing-99', 'death-plateau'],
        ['body-runecraft-99', 'mining-99'],
        ['herblore-to-slayer', 'body-runecraft-99'],
        ['fight-arena', 'knights-99'],
        ['fly-85', 'harpoon-99'],
        ['herblore-to-slayer', 'slayer-food'],
        ['slayer-99', 'herblore-99'],
        ['slayer-99', 'ghast-prayer'],
    ])('%s put off holds %s back', (first, then) => {
        expect(waitsFor(at(then), at(first), sources)).not.toBeNull();
    });

    describe('a leg that failed at an empty shelf', () => {
        const fire = at('zaff-fire');
        const FIRE = Object.fromEntries(
            ['yew-alch', 'magic-smithing-99', 'magic-smithing-rest'].map(l => [l, 'item Staff of fire']),
        );
        const AIR = Object.fromEntries(['herblore-to-slayer', 'herblore-99'].map(l => [l, 'item Staff of air']));

        test('zaff-fire holds back the three legs that need the fire staff alone, zaff-air the two of the air staff', () => {
            expect(waiting(fire, accountWith(900_000, { 'Staff of air': 1 }))).toEqual(FIRE);
            expect(waiting(at('zaff-air'), accountWith(900_000, { 'Staff of fire': 1 }))).toEqual(AIR);
        });
        test('a leg for both staves holds back only those of the one that is missing', () => {
            const both = changed('zaff-fire', bothOwned);
            expect(waiting(both, accountWith(900_000, { 'Staff of air': 1 }))).toEqual(FIRE);
            expect(waiting(both, accountWith(900_000, { 'Staff of fire': 1 }))).toMatchObject(AIR);
            expect(waiting(both, accountWith(900_000, { 'Staff of fire': 1 }))).not.toHaveProperty('yew-alch');
        });
        test('a worn staff is owned', () => {
            const held = changed('zaff-fire', v => v.held('Staff of fire') + (v.bank('Staff of fire') ?? 0) > 0);
            const worn = { ...accountWith(900_000), held: (i: unknown) => (i === 'Staff of fire' ? 1 : 0) };
            expect(waiting(held, accountWith(900_000))).toEqual(FIRE);
            expect(waiting(held, worn)).toEqual({});
        });
        test('an unseen bank may hold no staff: they wait as they did', () => {
            const both = changed('zaff-fire', bothOwned);
            const seen = { ...accountWith(900_000), held: (i: unknown) => (i === 'Staff of air' ? 1 : 0) };
            expect(waiting(both, seen)).toEqual(FIRE);
            expect(waiting(both, { ...seen, bank: () => undefined })).toMatchObject({ ...FIRE, ...AIR });
        });
        test('its coins hold back nobody, however few there are: it earns them before it starts', () => {
            expect(waiting(fire, accountWith(1, { 'Staff of air': 1 }))).toEqual(FIRE);
        });
        // Public server, 2026-12-23: Zeke had none, and with 19,665 coins held every later leg waited for his.
        test('mithril-scimitar put off holds back what needs the scimitar, and harpoon-99 plays', () => {
            const held = waiting(at('mithril-scimitar'), accountWith(19_665));
            expect(held).not.toHaveProperty('harpoon-99');
            expect(held).toMatchObject({ 'priest-in-peril': 'item Mithril scimitar' });
            expect(Object.values(waiting(at('mithril-scimitar'), accountWith(1)))).not.toContain('Coins to spend');
        });
    });

    // guild-runes-teleport counts as done until Magic 66: its runes were missed at leg 6 and earned at leg 12, 559 ticks
    test('with the Magic leg put off, the first leg that needs Magic comes after magic-to-66 and its runes', () => {
        const blast = at('magic-to-66-blast');
        const needsIt = route.legs
            .slice(route.legs.indexOf(blast) + 1)
            // the visits count as done below Magic 66
            .filter(l => l.skip === undefined && !l.onlySaves && waitsFor(l, blast, sources) === 'Magic levels')
            .map(l => l.name);
        const order = route.legs.map(l => l.name);
        expect(order.indexOf('guild-runes-teleport-late')).toBe(order.indexOf('magic-to-66-rest') + 1);
        expect(needsIt[0]).toBe('yew-kit');
        expect(order.indexOf('yew-kit')).toBeGreaterThan(order.indexOf('guild-runes-teleport-late'));
    });

    test('the knights of leg 6 hear of all that legs 7 to 21 pay at emptied shelves', () => {
        const view = accountWith(1);
        const { keep } = pursePlanned(route.legs, at('knights-99'), view);
        expect(keep).toBeGreaterThanOrEqual(6_150 + 1_100 + KIT_COINS + runesCostEmpty(view, TELEPORT_VISIT));
        // what comes off opening-coins, no more than that leg fills up to
        expect(keep).toBeLessThan(OPENING_COINS);
    });

    test('knights-99 put off holds back only the legs whose coins are not there', () => {
        expect(knightsOff(6_149)).toMatchObject({ 'fly-85': 'item Coins' });
        expect(knightsOff(6_150)).not.toHaveProperty('fly-85');
        expect(knightsOff(7_249)).toMatchObject({ 'mithril-scimitar': 'item Coins' });
        expect(knightsOff(7_250)).not.toHaveProperty('mithril-scimitar');
    });

    test('little is left over', () => {
        const { held } = walk();
        expect(Object.entries(held).filter(([stock, n]) => n > SURPLUS[stock as Stock])).toEqual([]);
    });

    test('guild-runes tops up to the Law and Nature runes its visit prices', () => {
        expect(FIRST_VISIT['Law rune']()).toBe(GUILD_LAWS);
        expect(FIRST_VISIT['Nature rune'](atPart6)).toBe(GUILD_NATURES);
    });

    // Moving runes between two visits, as far as every cast still has its rune, never saves more than pocket change.
    test.each([
        ['Law rune', LAW_VISITS, LAWS_CAST],
        // the yews' visit also buys for part 6, so that the store is never asked for more than it holds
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
                    if (from !== to && enough(split) && price(rune, split, GAPS) < best - 1_000)
                        cheaper.push(`${n} from visit ${from} to ${to}`);
                }
        expect(cheaper).toEqual([]);
    });

    // the yews' coins cover them: what is left of earlier visits' runes has restocked in the store
    test('the Runecraft coin leg is skipped with the ledger coins and the runes left over', () => {
        const before = world().skill('Runecraft', 1, 0).inv('Coins', 47_000).inv('Law rune', 71).build();
        const leg = route.legs.find(l => l.name === 'rc-coins')!;
        expect(leg.until(routeView(before, new Map()))).toBe(true);
    });

    test('the elemental runes the Guild visit buys are the ones priced', () =>
        expect([FIRST_VISIT['Water rune'](), FIRST_VISIT['Fire rune']()]).toEqual([300, 130]));

    test('no visit asks the store for more than it holds', () =>
        expect(Math.max(...NATURE_VISITS, ...LAW_VISITS)).toBeLessThan(1_000));

    test.each(MEASURED)('$name is within FACTOR of what a run used', ({ constant, used }) =>
        expect(constant).toBeLessThanOrEqual(used * FACTOR),
    );
});
