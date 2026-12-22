// The fresh Iron Man routes (conductor/routes/ironman*.ts): every leg names a committed plan that loads, the routes lint
// without errors, and a check of a fresh account with an empty bank starts at the first leg.
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { shortNeeds } from '../lib/plan/kit';
import { type Leg, type LegSpec, routeCheck, routeView } from '../lib/route';
import { lintRoute, loadRoute, loadRoutePlans } from '../lib/run-cli';
import bank from '../tasks/bank';
import dkPrep, { dkReady } from '../plans/dk-prep';
import { IRONMAN_COINS } from '../plans/knight-coins';
import { COINS_AFTER } from '../plans/thieving-40';
import { xpForLevel } from '../lib/xp';
import { bankReact } from './react';
import { type Account, gapKey, type Supply, walkRoute } from './route-supply';
import { simulate } from './simulate';
import { type World, world } from './world';

const PARTS = [
    'ironman-1-start',
    'ironman-2-fishing',
    'ironman-3-quests-crafting',
    'ironman-4-unlocks',
    'ironman-5-ranged-prayer',
    'ironman-6-magic-smithing',
    'ironman-7-herblore',
    'ironman-8-slayer',
    'ironman-9-runecraft',
];

/** A new account off Tutorial Island (server/content/scripts/tutorial/scripts/tutorial.rs2, `tutorial_complete`). */
const FRESH: Account = {
    xp: { Hitpoints: xpForLevel(10) },
    items: new Map(
        Object.entries({
            'Bronze axe': 1,
            Tinderbox: 1,
            'Small fishing net': 1,
            Shrimps: 1,
            Bucket: 1,
            Pot: 1,
            Bread: 1,
            'Bronze pickaxe': 1,
            'Bronze dagger': 1,
            'Bronze sword': 1,
            'Wooden shield': 1,
            Shortbow: 1,
            'Bronze arrow': 25,
            'Air rune': 25,
            'Mind rune': 15,
            'Water rune': 6,
            'Earth rune': 4,
            'Body rune': 2,
            Coins: 25,
        }),
    ),
    quests: new Set(),
    questPoints: 0,
};

/** What a leg leaves that neither its plan nor its `until` shows. Amounts marked c5fresh are that run's bank deltas. */
const C5FRESH = 'measured on c5fresh, 2026-12-21';
const SUPPLIES: Record<string, Supply> = {
    'thieving-40': {
        // the coins its plan ends with (the leg's until takes the scimitar instead), and the feathers it has banked
        upTo: { Coins: COINS_AFTER, Feather: 135 },
        source: `plan thieving-40's COINS_AFTER; the feathers ${C5FRESH}`,
    },
    thieving99: { items: { Coins: 60_000 }, source: C5FRESH },
    'catherby-swordfish': { items: { Swordfish: 104 }, source: C5FRESH },
    waterfall: { items: { Diamond: 2 }, source: 'quest_waterfall.rs2, waterfall_quest_complete' },
    'fm-wc-99': { levels: { Woodcutting: 95 }, source: 'the willows chopped for Firemaking 99 leave 224,000 XP short' },
    'merlins-crystal': { items: { Excalibur: 1 }, source: "the quest's Excalibur is kept (quest_arthur)" },
    'elemental-workshop': { items: { 'Elemental shield': 1 }, source: 'the quest ends by making it' },
    'knight-coins': { upTo: { Coins: IRONMAN_COINS }, source: 'IRONMAN_COINS (plans/knight-coins.ts)' },
    'entrana-buckets': { upTo: { Bucket: 10 }, source: 'plan entrana-buckets: bought up to 10 and banked' },
    'yew-kit': {
        items: { 'Adamant axe': 1 },
        upTo: { 'Nature rune': 300 },
        source: 'plan yew-kit: the axe smithed, a rune a bow bought',
    },
    'fletch-arrows': { items: { 'Steel arrow': 600 }, source: 'plan fletch-arrows: STEEL_ARROWS tipped first' },
    'yew-alch': {
        levels: { Fletching: 99 },
        upTo: { Coins: 177_000 },
        source: 'YEW_BOWS alchs at 768 (test/routes-ironman-ledger.test.ts)',
    },
    'restless-ghost': { items: { 'Ghostspeak amulet': 1 }, source: "Father Aereck's quest amulet, kept" },
    'priest-in-peril': { items: { Wolfbane: 1 }, source: "quest_priestperil: Drezel's reward" },
    'ranged-bow': { items: { 'Magic shortbow': 1 }, source: 'plan ranged-bow: chopped, cut and strung' },
    'nature-spirit': {
        items: { 'Silver sickle(b)': 1, 'Druid pouch': 1 },
        source: 'the quest blesses the sickle and gives the pouch (plans/nature-spirit.ts)',
    },
    'ghast-ranged': {
        levels: { Ranged: 99, Hitpoints: 85 },
        source: 'its until; Ranged 99 alone pays 4.3M Hitpoints XP',
    },
    'troll-stronghold': { items: { 'Law talisman': 1 }, source: 'quest_troll.rs2, troll_quest_complete' },
    'dusty-key': { items: { 'Dusty key': 1 }, source: "Velrak's key, plan dusty-key" },
    'guild-runes': {
        upTo: {
            'Nature rune': 800,
            'Law rune': 350,
            'Water rune': 80,
            'Fire rune': 130,
        },
        source: 'plan guild-runes-ironman: tops up to these',
    },
    'iron-ore-khazard': { upTo: { 'Iron ore': 700 }, source: 'plan iron-ore-ironman: the ore still to superheat' },
    'superheat-magic-smithing-99': {
        upTo: { 'Iron platebody': 120 },
        source: 'the platebodies the ore is forged into',
    },
    'rc-runes': {
        upTo: { 'Law rune': 600, 'Water rune': 600, 'Air rune': 600 },
        source: 'plan guild-runes-rc: tops up to the trips left',
    },
    'plague-kit': {
        items: { Bucket: 4, 'Bucket of milk': 1, 'Chocolate dust': 1, 'Snape grass': 1, Rope: 1 },
        source: 'plan plague-kit: shops and the Snape grass spawns',
    },
    'plague-city': { items: { 'A magic scroll': 1 }, source: "the quest's reward, read in the next leg" },
};

/** Gaps being fixed, by `<leg>: <need>`, with why each is still here. Remove an entry once the route supplies it. */
const KNOWN_GAPS: Record<string, string> = {
    // Part 4, not yet looked at against a real pack: each prep is one shop plan with no bank phase.
    'elemental-workshop/ew-prep: pack room for shop-hammer': 'no bank phase before the buy',
    'elemental-workshop/ew-prep: pack room for shop-needle-thread': 'no bank phase before the buy',
    // No account stops here: the walk does not model the runner freeing a slot (test/lib/plan-room.test.ts).
    'melee40: pack room for scimitar': "the runner drops or eats one of thieving-40's fish (lib/plan/room.ts)",
    // Parts 6, 7 and 9: one slot or three, and the leg before leaves them in a real pack.
    'nature-spirit: pack room for mould': 'quest-gear banks all but its few coins just before',
    'buy-pickaxe: pack room for shop': 'the coins leg leaves coins and at most 24 fish',
    'buy-pestle: pack room for shop': 'troll-stronghold leaves coins, what is left of 23 fish, and boots worn',
    'plague-city: pack room for collect': 'plague-kit banks all but the coins and its kit',
    // The walk models one log left of the woodcutting legs; c5time5 held 17. No leg chops for Eadgar's two.
    'eadgars-ruse: bankNeeds 2 Willow logs (held 1, bank 0)':
        'fm-wc-99 leaves its spare Willow logs, which the next bank stop banks',
};

describe('a fresh account is supplied for every leg of the route', async () => {
    const { def } = await loadRoute('ironman', REPO_ROOT);
    const { plans } = await loadRoutePlans(def, REPO_ROOT);
    const walk = walkRoute(def, plans, FRESH, SUPPLIES);
    const found = new Map(walk.gaps.map(g => [gapKey(g), `${gapKey(g)} [plan ${g.plan}] held: ${g.held}`]));

    test('every leg is walked, with every item its until reads', () => {
        // A leg whose until already holds has none of its needs checked. A prep's may hold: it then does not run either.
        // skip-tutorial is met in the walk's Lumbridge view, which is past the island.
        // quest-food and slayer-food are met by the fish parts 2 and 5 leave banked: they run only when an account is short.
        // rc-coins is a backstop: it runs only when the coins came up short. law-talisman only once Troll Stronghold's is lost,
        // ghast-arrows only when Hickton was short for fletch-arrows.
        expect(
            walk.unrun.filter(
                id =>
                    !id.includes('/') &&
                    ![
                        'skip-tutorial',
                        'quest-food',
                        'rc-coins',
                        'slayer-food',
                        'law-talisman',
                        'ghast-arrows',
                    ].includes(id),
            ),
        ).toEqual([]);
        expect(walk.unnamed).toEqual([]);
    });

    test('no leg needs something no earlier leg supplies', () => {
        expect([...found].filter(([k]) => !(k in KNOWN_GAPS)).map(([, line]) => line)).toEqual([]);
    });

    test('every known gap is still a gap', () => {
        expect(Object.keys(KNOWN_GAPS).filter(k => !found.has(k))).toEqual([]);
    });

    test('every declared supply belongs to a leg the walk runs, and every buy has a price', () => {
        expect(Object.keys(SUPPLIES).filter(k => !walk.walked.includes(k))).toEqual([]);
        expect(walk.unpriced).toEqual([]);
    });

    test('every ironman part is in the route', async () => {
        const parts = readdirSync(join(REPO_ROOT, 'conductor/routes')).filter(f =>
            // the opening is a route of its own until it takes part 1's place
            /^ironman-(?!opening).*\.ts$/.test(f),
        );
        const legs = def.legs.map(l => l.name);
        for (const part of parts)
            for (const leg of (await loadRoute(part, REPO_ROOT)).def.legs) expect(legs).toContain(leg.name);
    });
});

describe.each([...PARTS, 'ironman'])('%s', async name => {
    const { def } = await loadRoute(name, REPO_ROOT);
    const { plans, errors } = await loadRoutePlans(def, REPO_ROOT);
    const specs = def.legs.flatMap(l => [l, ...(l.prep ?? [])]);

    test('every leg and prep runs a committed plan or a task, and the route lints without errors', () => {
        expect(errors).toEqual([]);
        expect(lintRoute(def, plans).errors).toEqual([]);
        for (const s of specs) {
            expect(s.draft).toBeUndefined();
            if (s.plan) expect(existsSync(join(REPO_ROOT, 'conductor/plans', `${s.plan}.ts`))).toBe(true);
        }
    }, 30_000); // lints every plan of the route: 10-11 s on a loaded machine, past the 5 s default

    test('a check from a fresh account with an empty bank names the first leg as next', () => {
        const check = routeCheck(def, {
            bot: 'fresh',
            // where a brand-new account starts, Tutorial Island
            state: world()
                .player({ at: { x: 3094, z: 3107 } })
                .build(),
            plan: spec => plans.get(spec)!.def,
            shortOf: shortNeeds,
        });
        expect(check.legs[0]).toMatchObject({ leg: def.legs[0]!.name, status: 'pending' });
    });
});

const legNames = async (name: string): Promise<string[]> =>
    (await loadRoute(name, REPO_ROOT)).def.legs.map((l: Leg) => l.name);

test('the tutorial leg is met anywhere off Tutorial Island', async () => {
    expect(await met('ironman-1-start', 'skip-tutorial', world())).toBe(true);
    expect(await met('ironman-1-start', 'skip-tutorial', world().player({ at: { x: 3094, z: 3107 } }))).toBe(false);
});

test('ironman is the nine parts in order', async () => {
    expect(await legNames('ironman')).toEqual((await Promise.all(PARTS.map(legNames))).flat());
});

/** A part's leg (or `<leg>/<prep>`)'s `until` on a world with that bank. */
async function met(route: string, name: string, w: World, banked: Record<string, number> = {}): Promise<boolean> {
    const legs = (await loadRoute(route, REPO_ROOT)).def.legs;
    const specs = new Map<string, LegSpec>(
        legs.flatMap(l => [[l.name, l], ...(l.prep ?? []).map(p => [`${l.name}/${p.name}`, p] as const)]),
    );
    return specs.get(name)!.until(routeView(w.build(), new Map(Object.entries(banked))));
}
const PART5 = 'ironman-5-ranged-prayer';
const ID: Record<string, number> = {
    'Jail key': 1591,
    'Dusty key': 1590,
    'Dragon longsword': 1305,
    Swordfish: 373,
    Shark: 385,
    'Dramen staff': 772,
    'Steel scimitar': 1325,
};
const held = (w: World, name: string, count = 1) => w.inv(name, count, { id: ID[name] });
/** A bot with the levels the route's predicates read. */
const low = () => world().skill('Ranged', 1).skill('Attack', 1).skill('Fishing', 1).skill('Cooking', 1);

describe('a leg stays met once a later leg has spent its stock', () => {
    test('knight-coins: the sword money withdrawn, held beside what stays banked, or with the staff', async () => {
        const w = low();
        expect(await met(PART5, 'knight-coins', w, { Coins: 200_000 })).toBe(false);
        expect(await met(PART5, 'knight-coins', w.inv('Coins', 100_000), { Coins: 200_000 })).toBe(true);
        // past the sturdy door, with the staff: the sword leg has begun
        const inZanaris = held(w.inv('Coins', 100_000), 'Dramen staff').player({ at: { x: 3240, z: 9560 } });
        expect(await met(PART5, 'knight-coins', inZanaris)).toBe(true);
        expect(await met(PART5, 'knight-coins', w.inv('Coins', 100_000))).toBe(false);
    });

    test('food-stock: 12 withdrawn after it, with the sword got', async () => {
        const short = { Swordfish: 188 };
        expect(await met(PART5, 'food-stock', low(), short)).toBe(false);
        expect(await met(PART5, 'food-stock', held(low(), 'Dragon longsword'), short)).toBe(true);
        expect(await met(PART5, 'food-stock', low(), { Shark: 200 })).toBe(true);
    });

    test('tools-food: the fish eaten by thieving99', async () => {
        const w = low().skill('Fishing', 60).skill('Cooking', 55);
        expect(await met('ironman-1-start', 'tools-food', w.skill('Thieving', 48))).toBe(false);
        expect(await met('ironman-1-start', 'tools-food', w.skill('Thieving', 50))).toBe(true);
    });

    test('thieving99: 2,000 of its coins in the pack for the Harpoon and the Buckets of part 2', async () => {
        const w = low().skill('Thieving', 99).skill('Agility', 1);
        // c5time5 at the sharks: a restart walked back to the knights
        expect(await met('ironman-1-start', 'thieving99', w.inv('Coins', 1_995), { Coins: 58_071 })).toBe(true);
        expect(await met('ironman-1-start', 'thieving99', w, { Coins: 52_000 })).toBe(false);
        // not banked yet: the later legs take what they need from the bank
        expect(await met('ironman-1-start', 'thieving99', w.inv('Coins', 60_000))).toBe(false);
    });

    test('thieving-40: the coins spent on the scimitar', async () => {
        const w = low().skill('Thieving', 41).skill('Fishing', 20).skill('Cooking', 25).inv('Coins', 300);
        expect(await met('ironman-1-start', 'thieving-40', w)).toBe(false);
        expect(
            await met(
                'ironman-1-start',
                'thieving-40',
                w.equipment({ name: 'Steel scimitar', id: ID['Steel scimitar'] }),
            ),
        ).toBe(true);
    });
});

const questStarted = (quest: string) => world().quests({ [quest]: 'started' });

// The route stops a prep's run as soon as its `until` holds, mid-run too. Its withdrawals follow the deposits, so with
// none of them in yet and something still to deposit it must not hold.
test('no bank prep is met while the pack still holds what it deposits', async () => {
    const { def } = await loadRoute('ironman', REPO_ROOT);
    const early = def.legs
        .flatMap(l => l.prep ?? [])
        .filter(p => p.task?.name === 'bank')
        .filter(p => {
            const kept = (p.params as { depositAllExcept?: string[] }).depositAllExcept;
            if (!kept) return false;
            let w = world().skill('Fletching', 1).skill('Runecraft', 1).inv('Junk', 1, { id: 1 });
            kept.forEach((name, i) => (w = w.inv(name, 1, { id: i + 2 })));
            return p.until(routeView(w.build(), new Map()));
        });
    expect(early.map(p => p.name)).toEqual([]);
});

describe('a prep is left out once its quest has begun', () => {
    test.each([
        ['ironman-3-quests-crafting', 'priest-in-peril/priest-kit', 'priestperil'],
        ['ironman-4-unlocks', 'waterfall/to-falador', 'waterfall'],
        ['ironman-4-unlocks', 'waterfall/waterfall-armour', 'waterfall'],
        ['ironman-4-unlocks', 'knights-sword/clear-pack', 'squire'],
        ['ironman-4-unlocks', 'knights-sword/ks-prep', 'squire'],
        ['ironman-4-unlocks', 'elemental-workshop/ew-prep', 'elemental_workshop'],
        ['ironman-4-unlocks', 'holy-grail/grail-prep', 'grail'],
        ['ironman-4-unlocks', 'lost-city/knife-prep', 'zanaris'],
    ])('%s %s', async (route, prep, quest) => {
        // Oak logs: clear-pack's own end holds on a pack with none of what it banks
        expect(await met(route, prep, world().quests({}).inv('Oak logs'))).toBe(false);
        expect(await met(route, prep, questStarted(quest).inv('Oak logs'))).toBe(true);
    });

    test('waterfall-armour: not without the Mithril scimitar, whatever other one is worn', async () => {
        const prep = 'waterfall/waterfall-armour';
        const bought = world()
            .quests({})
            .inv('Adamant full helm', 1, { id: 1161 })
            .inv('Mithril platebody', 1, { id: 1121 })
            .inv('Mithril platelegs', 1, { id: 1071 })
            .inv('Steel scimitar', 1, { id: 1325 });
        expect(await met('ironman-4-unlocks', prep, bought)).toBe(false);
        expect(await met('ironman-4-unlocks', prep, bought.inv('Mithril scimitar', 1, { id: 1329 }))).toBe(true);
    });

    test('knights-sword/clear-pack leaves what ks-prep has made, and still banks the leg before', async () => {
        const prep = 'knights-sword/clear-pack';
        const made = world().quests({}).inv('Redberry pie', 1, { id: 2325 }).inv('Iron bar', 1, { id: 2351 });
        expect(await met('ironman-4-unlocks', prep, made)).toBe(true);
        expect(await met('ironman-4-unlocks', prep, made.inv('Oak logs', 1, { id: 1521 }))).toBe(false);
    });

    test('merlins-prep: Excalibur held, not the quest begun or the repellent', async () => {
        const prep = 'merlins-crystal/merlins-prep';
        const w = questStarted('arthur');
        expect(await met('ironman-4-unlocks', prep, w)).toBe(false);
        expect(await met('ironman-4-unlocks', prep, w.inv('Insect repellent', 1, { id: 28 }))).toBe(false);
        expect(await met('ironman-4-unlocks', prep, w.inv('Excalibur', 1, { id: 35 }))).toBe(true);
    });
});

describe('ranged-bow kit', () => {
    test('keeps the Dusty key when it banks the pack', async () => {
        const kit = (await import('../plans/ranged-bow')).default.phases.find(p => p.name === 'kit')!;
        const r = await simulate(bank, {
            params: kit.params as Record<string, unknown>,
            timeline: held(held(world().player({ at: { x: 2726, z: 3495 } }), 'Dusty key'), 'Swordfish')
                .loc('Bank booth', 2727, 3495, { options: ['Use-quickly'] })
                .bank([{ name: 'Knife', count: 1 }])
                .series(30),
            react: bankReact([{ name: 'Knife', count: 1 }]),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).not.toHaveProperty('Dusty key');
        expect(r.result.inventoryDelta).toHaveProperty('Swordfish');
    });
});

const dkPhases = (w: World) =>
    dkPrep.phases.filter(p => !p.when || p.when(routeView(w.build(), new Map()))).map(p => p.name);
const bankParams = (w: World) =>
    (dkPrep.phases.at(-1)!.params as (v: ReturnType<typeof routeView>) => { area?: unknown })(
        routeView(w.build(), new Map()),
    );

describe('dk-prep', () => {
    test('from Taverley Dungeon it banks at the nearest bank, not Zanaris', () => {
        const dungeon = world().player({ at: { x: 2925, z: 9700 } });
        expect(dkPhases(dungeon)).toEqual(['bank-staff']);
        expect(bankParams(dungeon).area).toBeUndefined();
        expect(bankParams(world().player({ at: { x: 3212, z: 9551 } })).area).toBeDefined();
    });

    test('a banked sword is fetched, and the Jail key leaves nothing to prepare', () => {
        const fed = held(world(), 'Swordfish', 8);
        expect(dkPhases(fed)).toEqual(['bank-staff']);
        expect(dkReady(routeView(held(fed, 'Dragon longsword').build(), null))).toBe(true);
        expect(dkReady(routeView(held(world(), 'Jail key').build(), null))).toBe(true);
    });

    test('with a bank of Shark only, it takes sharks and is ready', async () => {
        const stock = [{ name: 'Shark', count: 20, id: ID.Shark }];
        const start = held(world().player({ at: { x: 3153, z: 9578 } }), 'Dragon longsword')
            .loc('Bank booth', 3154, 9578, { options: ['Use-quickly'] })
            .bank(stock);
        const r = await simulate(bank, {
            params: bankParams(start) as Record<string, unknown>,
            timeline: start.series(30),
            react: bankReact(stock),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ Shark: 12 });
        const fedOnShark = held(held(world(), 'Dragon longsword'), 'Shark', 8);
        expect(dkReady(routeView(fedOnShark.build(), null))).toBe(true);
    });
});
