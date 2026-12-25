// The fresh Iron Man routes (conductor/routes/ironman*.ts): every leg names a committed plan that loads, the routes lint
// without errors, and a check of a fresh account with an empty bank starts at the first leg.
import { FOODS } from '../lib/food';
import { type Intent, isIntent, PICKAXE, tiers } from '../lib/intents';
import { isTeleportRune } from '../lib/teleport-kit';
import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/env';
import { shortNeeds } from '../lib/plan/kit';
import type { PlanView } from '../lib/plan';
import { type Leg, type LegSpec } from '../lib/route';
import { routeCheck } from '../lib/route-check';
import { nextLeg } from '../lib/route-start';
import { routeView } from '../lib/route-view';
import { lintRoute, loadRoute, loadRoutePlans } from '../lib/run-cli';
import bank from '../tasks/bank';
import dkPrep, { dkReady } from '../plans/dk-prep';
import { IRONMAN_COINS } from '../plans/knight-coins';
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

/** What a leg leaves that neither its plan nor its `until` shows. */
const SUPPLIES: Record<string, Supply> = {
    // the opening (saves/opening-after-knights.json: 22,118 held at its end)
    'knights-99': { items: { Coins: 22_000 }, source: 'opening-after-knights, 2026-12-22' },
    // Zaff's two, when his shelf holds them (the plan takes what is there; zaff-fire and zaff-air back it up)
    'magic-kit': { items: { 'Staff of air': 1, 'Staff of fire': 1 }, source: 'plan magic-kit' },
    // its until is also met by part 3 begun, which the walk would take over the level
    'magic-to-66-blast': { levels: { Magic: 66 }, source: 'plan magic-paladins' },
    'harpoon-99': { items: { Swordfish: 106, Tuna: 108 }, source: 'c5tick 2026-12-22T17-08-39-769Z, from Fishing 92' },
    'waterfall-rush': {
        items: { Diamond: 2, 'Gold bar': 2 },
        // beside the Attack its until reads
        levels: { Strength: 83 },
        source: 'quest_waterfall.rs2, waterfall_quest_complete; saves/opening-after-knights.json',
    },
    'fm-wc-99': { levels: { Woodcutting: 95 }, source: 'the willows chopped for Firemaking 99 leave 224,000 XP short' },
    'merlins-crystal': { items: { Excalibur: 1 }, source: "the quest's Excalibur is kept (quest_arthur)" },
    'elemental-workshop': {
        items: { 'Elemental shield': 1 },
        // the essence, ore and coal of Priest in Peril, The Knight's Sword and this leg: the Rune pickaxe takes 41
        levels: { Mining: 47 },
        source: "the quest ends by making it; Mining from c6fresh1's before-merlins-crystal save, 2026-12-22",
    },
    'entrana-buckets': {
        items: { Tinderbox: 1 },
        upTo: { Bucket: 10 },
        source: 'plan entrana-buckets: bought up to 10 and banked, with a spare Tinderbox',
    },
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
    'serum-diary': { begins: ['mortton'], source: "the diary's last page starts Shades of Mort'ton" },
    'ghast-ranged': {
        levels: { Ranged: 99, Hitpoints: 85 },
        source: 'its until; Ranged 40 to 99 pays about 327,000 Hitpoints XP (c5time5: Hitpoints 68 to 87)',
    },
    'troll-stronghold': { items: { 'Law talisman': 1 }, source: 'quest_troll.rs2, troll_quest_complete' },
    'dusty-key': { items: { 'Dusty key': 1 }, source: "Velrak's key, plan dusty-key" },
    'slayer-supplies': {
        items: { 'Ball of wool': 1, 'Earth rune': 150 },
        source: "plan slayer-supplies: the Amulet of power's wool, SLAYER_RUNES",
    },
    'guild-runes': {
        upTo: {
            'Nature rune': 800,
            'Law rune': 350,
            'Water rune': 80,
            'Fire rune': 130,
        },
        source: 'plan guild-runes-ironman: tops up to these',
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
    'knights-sword/ks-prep: pack room for shop-containers': 'its clear-pack prep banks all but the kit first',
    'elemental-workshop/ew-prep: pack room for shop-hammer': 'no bank phase before the buy',
    'elemental-workshop/ew-prep: pack room for shop-needle-thread': 'no bank phase before the buy',
    // a second pie, after the first was lost: `pie-room` goes ahead of them and frees what they take
    'knights-sword: pack room for pie-groceries': 'pie-room banks what is in the way first',
    'knights-sword: pack room for pie-jug': 'pie-room, as for the groceries',
    'knights-sword: pack room for pie-dish': 'pie-room, as for the groceries',
    // Parts 6, 7 and 9: one slot or three, and the leg before leaves them in a real pack.
    'mortton-temple: pack room for vial':
        "quest-gear banked the pack for Nature Spirit; the plan sheds that quest's leftovers",
    'buy-pickaxe: pack room for rune': 'the coins leg leaves coins and at most 24 fish',
    'buy-pickaxe: pack room for adamant': 'as for the Rune one',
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

    test("every leg between Death Plateau and Herblore's own casts leaves the Law runes Herblore needs", () => {
        const from = def.legs.findIndex(l => l.name === 'death-plateau');
        const to = def.legs.findIndex(l => l.name === 'herblore-to-slayer');
        expect(from).toBeGreaterThan(0);
        const free = def.legs
            .slice(from, to)
            .filter(l => l.spells !== false && !(l.spells as { keep?: unknown })?.keep);
        expect(free.map(l => l.name)).toEqual([]);
    });

    test('every leg is walked, with every item its until reads', () => {
        // A leg whose until already holds has none of its needs checked. A prep's may hold: it then does not run either.
        // skip-tutorial is met in the walk's Lumbridge view, which is past the island.
        // quest-food and slayer-food are met by the fish parts 2 and 5 leave banked: they run only when an account is short.
        // knight-coins is met by the yews' coins since the Dragon dagger: a backstop for a short yew run.
        // rc-coins is a backstop: it runs only when the coins came up short. law-talisman only once Troll Stronghold's is lost,
        // ghast-arrows only when Hickton was short for fletch-arrows.
        // entrana-glass is the fallback of mortton-temple: its own walk is below.
        // poison-dagger runs only with a Weapon poison banked, which the walk brews none of.
        expect(
            walk.unrun.filter(
                id =>
                    !id.includes('/') &&
                    ![
                        'skip-tutorial',
                        'quest-food',
                        'rc-coins',
                        // Lost City's spares are banked
                        'dramen-staff',
                        // for an account that lost its Druid pouch: the ghasts train Ranged otherwise
                        'ranged-dragons',
                        // the same: the ghasts do the rest of Prayer
                        'bone-yard-prayer',
                        'slayer-food',
                        'law-talisman',
                        'ghast-arrows',
                        // harpoon-99 banked its fish: only what other legs ate of them
                        'goutweed-food',
                        'poison-dagger',
                        // Druidic Ritual bought it
                        'buy-pestle',
                        // only with part 6's Adamant one
                        'better-pickaxe',
                        'entrana-glass',
                        'knight-coins',
                        // the Guild's shelf held every Nature rune
                        'guild-natures',
                        'magic-smithing-rest',
                        'smithing-furnace',
                        // nor was its Law shelf bare
                        'own-laws',
                        'magic-casts',
                        // part 2's magic leg again, only when it was put off for want of runes
                        'magic-kit-late',
                        'magic-to-66',
                        'magic-to-66-giants',
                        'magic-to-66-rest',
                        // the staves' backstop
                        'zaff-fire',
                        'zaff-air',
                    ].includes(id),
            ),
        ).toEqual([]);
        expect(walk.unnamed).toEqual([]);
    });

    test('no leg needs something no earlier leg supplies', () => {
        expect([...found].filter(([k]) => !(k in KNOWN_GAPS)).map(([, line]) => line)).toEqual([]);
    });

    test('Eadgar has a Tinderbox, whether or not Catherby had a spare one', () => {
        const to = (leg: string, supplies = SUPPLIES) => {
            const legs = def.legs.slice(0, def.legs.findIndex(l => l.name === leg) + 1);
            return walkRoute({ ...def, legs }, plans, FRESH, supplies);
        };
        const boxesAfter = (leg: string) => to(leg).account.items.get('Tinderbox');
        // the temple drops one only with another banked, which the walk does not tell from held
        expect(boxesAfter('mortton-temple')).toBeGreaterThanOrEqual(1);
        const bucketsOnly = { ...SUPPLIES['entrana-buckets']!, items: {} };
        const short = to('eadgars-ruse', { ...SUPPLIES, 'entrana-buckets': bucketsOnly });
        expect(short.gaps.map(gapKey)).not.toContainEqual(expect.stringMatching(/^eadgars-ruse: kit .*Tinderbox/));
    }, 60_000); // three walks: 2 s alone, over 5 with the other suites beside it

    test('the glass has what it needs after a temple that ran out of work', () => {
        const legs = def.legs.filter(l => l.name !== 'mortton-temple');
        const fallback = walkRoute({ ...def, legs }, plans, FRESH, SUPPLIES);
        expect(fallback.walked).toContain('entrana-glass');
        expect(fallback.gaps.map(gapKey).filter(k => !(k in KNOWN_GAPS))).toEqual([]);
    }, 30_000); // walks the whole route: 4 to 5 s on a busy machine

    test('every known gap is still a gap', () => {
        expect(Object.keys(KNOWN_GAPS).filter(k => !found.has(k))).toEqual([]);
    });

    test('every declared supply belongs to a leg the walk runs, and every buy has a price', () => {
        expect(Object.keys(SUPPLIES).filter(k => !walk.walked.includes(k))).toEqual([]);
        expect(walk.unpriced).toEqual([]);
    });

    test('every ironman part is in the route', async () => {
        const parts = readdirSync(join(REPO_ROOT, 'conductor/routes')).filter(f => /^ironman-.*\.ts$/.test(f));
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
        // what reads the plans' text only warns: lib/plan-coverage.test.ts asks it of every plan
        expect(lintRoute(def, plans, { live: true }).errors).toEqual([]);
        for (const s of specs) {
            expect(s.draft).toBeUndefined();
            if (s.plan) expect(existsSync(join(REPO_ROOT, 'conductor/plans', `${s.plan}.ts`))).toBe(true);
        }
    });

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
const PART4 = 'ironman-4-unlocks';
const PART5 = 'ironman-5-ranged-prayer';
const ID: Record<string, number> = {
    'Jail key': 1591,
    'Dusty key': 1590,
    'Dragon longsword': 1305,
    'Dragon dagger': 1215,
    Swordfish: 373,
    Shark: 385,
    'Dramen staff': 772,
    'Steel scimitar': 1325,
};
const WIELD = [{ text: 'Wield', opIndex: 2 }];
const held = (w: World, name: string, count = 1) => w.inv(name, count, { id: ID[name] });
/** A bot with the levels the route's predicates read. */
const low = () => fighter(1).quests({}).skill('Ranged', 1).skill('Fishing', 1).skill('Cooking', 1);
/** One that can wield the Dragon weapons. */
const fighter = (level = 85) => world().skill('Attack', level).skill('Strength', level).quests({ zanaris: 'done' });

describe('a leg stays met once a later leg has spent its stock', () => {
    test('knight-coins: the sword money withdrawn, held beside what stays banked, or with the staff', async () => {
        const w = low();
        const short = { Coins: IRONMAN_COINS - 10_000 };
        expect(await met(PART4, 'knight-coins', w, short)).toBe(false);
        expect(await met(PART4, 'knight-coins', w.inv('Coins', 30_000), short)).toBe(true);
        // past the sturdy door, with the staff: the sword leg has begun
        const inZanaris = held(w.inv('Coins', 30_000), 'Dramen staff').player({ at: { x: 3240, z: 9560 } });
        expect(await met(PART4, 'knight-coins', inZanaris)).toBe(true);
        expect(await met(PART4, 'knight-coins', w.inv('Coins', 30_000))).toBe(false);
    });

    test('food-stock: 12 withdrawn after it, with the sword got', async () => {
        const short = { Swordfish: 188 };
        expect(await met(PART4, 'food-stock', low(), short)).toBe(false);
        expect(
            await met(
                PART4,
                'food-stock',
                held(fighter().skill('Ranged', 1).skill('Fishing', 1).skill('Cooking', 1), 'Dragon dagger'),
                short,
            ),
        ).toBe(true);
        expect(await met(PART4, 'food-stock', low(), { Shark: 200 })).toBe(true);
    });

    test('fly-85: its fish eaten and its logs burnt by the harpoon legs', async () => {
        const w = low().skill('Fishing', 88).skill('Cooking', 70);
        expect(await met('ironman-1-start', 'fly-85', w, { Trout: 100 })).toBe(false);
        expect(await met('ironman-1-start', 'fly-85', w, { Trout: 60, Salmon: 40, Logs: 10 })).toBe(true);
        // the leg itself buys the Harpoon: it says so only west of the mountain, or with the next leg's scimitar
        const harpoon = w.inv('Harpoon', 1, { id: 311 });
        expect(await met('ironman-1-start', 'fly-85', harpoon.player({ at: { x: 3239, z: 3245 } }))).toBe(false);
        expect(await met('ironman-1-start', 'fly-85', harpoon.player({ at: { x: 2840, z: 3436 } }))).toBe(true);
        expect(await met('ironman-1-start', 'fly-85', w, { 'Mithril scimitar': 1 })).toBe(true);
        expect(await met('ironman-1-start', 'fly-85', w.skill('Fishing', 99))).toBe(true);
    });

    test('harpoon-99: not on the levels alone, and met once Agility eats its fish', async () => {
        const w = low().skill('Fishing', 99).skill('Cooking', 99).skill('Agility', 1).skill('Herblore', 1);
        const leg = ['ironman-2-fishing', 'harpoon-99'] as const;
        expect(await met(...leg, w, { Swordfish: 100, Tuna: 99 })).toBe(false);
        expect(await met(...leg, w, { Swordfish: 100, Tuna: 100 })).toBe(true);
        expect(await met(...leg, w.skill('Agility', 52))).toBe(true);
        expect(await met(...leg, w.skill('Fishing', 98), { Swordfish: 200, Tuna: 200 })).toBe(false);
    });

    test('serum-diary: met by the diary read, whatever became of the book', async () => {
        const leg = ['ironman-5-ranged-prayer', 'serum-diary'] as const;
        expect(await met(...leg, world().quests({ druidspirit: 'done' }).inv('Diary', 1, { id: 3395 }))).toBe(false);
        expect(await met(...leg, world().quests({ druidspirit: 'done', mortton: 'started' }))).toBe(true);
    });

    test('priest-kit: a pickaxe worn and none in the pack counts as fetched', async () => {
        const leg = ['ironman-3-quests-crafting', 'priest-in-peril/priest-kit'] as const;
        const kit = low().inv('Pot').inv('Coins', 300).inv('Swordfish', 10, { id: 373 });
        expect(await met(...leg, kit)).toBe(false);
        expect(await met(...leg, kit.inv('Bronze pickaxe'))).toBe(true);
        expect(await met(...leg, kit.equipment({ name: 'Bronze pickaxe', id: 1265 }))).toBe(true);
        // The coins of jungle-potion's cures too, as far as the bank has them.
        expect(await met(...leg, kit.inv('Bronze pickaxe'), { Coins: 5000 })).toBe(false);
    });

    test('mithril-scimitar: worn, not only bought; banked by a later leg, or left behind for Excalibur', async () => {
        const id = 1329;
        const leg = ['ironman-1-start', 'mithril-scimitar'] as const;
        expect(await met(...leg, low().inv('Mithril scimitar', 1, { id }))).toBe(false);
        expect(await met(...leg, low().equipment({ name: 'Mithril scimitar', id }))).toBe(true);
        expect(await met(...leg, low(), { 'Mithril scimitar': 1 })).toBe(true);
        expect(await met(...leg, low().inv('Excalibur', 1, { id: 35 }))).toBe(true);
    });
});

const questStarted = (quest: string) => world().quests({ [quest]: 'started' });

// The route stops a prep's run as soon as its `until` holds, mid-run too. Its withdrawals follow the deposits, so with
// none of them in yet and something still to deposit it must not hold.
test('no bank prep is met while the pack still holds what it deposits', async () => {
    const { def } = await loadRoute('ironman', REPO_ROOT);
    const early = def.legs
        .flatMap(l => l.prep ?? [])
        // rune-kit is there for its withdrawals, and is met away from a bank
        .filter(p => p.task?.name === 'bank' && p.name !== 'rune-kit')
        .filter(p => {
            const kept = (p.params as { depositAllExcept?: (string | Intent)[] }).depositAllExcept?.map(k =>
                isIntent(k) ? tiers(k)[0]! : k,
            );
            if (!kept) return false;
            let w = fighter(99)
                .skill('Defence', 99)
                .skill('Ranged', 99)
                .skill('Fletching', 1)
                .skill('Runecraft', 1)
                .skill('Magic', 1)
                .inv('Junk', 1, { id: 1 });
            // at Catherby: `crossing-fish` is left out east of White Wolf Mountain
            w = w.player({ at: { x: 2807, z: 3441 } });
            // the teleport runes are left out: every kept name at once would not fit a pack
            // and all pickaxes and foods but one
            const others = [...tiers(PICKAXE).slice(1), ...FOODS.filter(f => f !== 'Swordfish')];
            kept.filter(n => !isTeleportRune(n) && !others.includes(n)).forEach(
                (name, i) => (w = w.inv(name, 1, { id: i + 2 })),
            );
            return p.until(routeView(w.build(), new Map()));
        });
    expect(early.map(p => p.name)).toEqual([]);
});

/** The account as magic-to-66-blast leaves it. */
const staff = () => fighter().quests({}).equipment({ name: 'Staff of air', id: 1381 });

describe('a prep is left out once its quest has begun', () => {
    test.each([
        ['ironman-3-quests-crafting', 'priest-in-peril/priest-kit', 'priestperil'],
        ['ironman-4-unlocks', 'knights-sword/clear-pack', 'squire'],
        ['ironman-4-unlocks', 'knights-sword/ks-prep', 'squire'],
        ['ironman-4-unlocks', 'holy-grail/grail-prep', 'grail'],
        ['ironman-4-unlocks', 'lost-city/knife-prep', 'zanaris'],
    ])('%s %s', async (route, prep, quest) => {
        // Oak logs: clear-pack's own end holds on a pack with none of what it banks
        expect(await met(route, prep, world().quests({}).inv('Oak logs'))).toBe(false);
        expect(await met(route, prep, questStarted(quest).inv('Oak logs'))).toBe(true);
    });

    test('the scimitar the Staff of air took the place of is wielded again before the quests that fight or cut', async () => {
        const id = 1329;
        for (const [route, leg, quest] of [
            ['ironman-3-quests-crafting', 'priest-in-peril', 'priestperil'],
            ['ironman-4-unlocks', 'elemental-workshop', 'elemental_workshop'],
        ] as const) {
            const take = [route, `${leg}/take-weapon`] as const;
            const wield = [route, `${leg}/wield-weapon`] as const;
            expect(await met(...take, staff(), { 'Mithril scimitar': 1 })).toBe(false);
            expect(await met(...take, staff(), { 'Mithril scimitar': 0 })).toBe(true);
            expect(await met(...take, staff().inv('Mithril scimitar', 1, { id }), {})).toBe(true);
            expect(await met(...take, questStarted(quest), { 'Mithril scimitar': 1 })).toBe(true);
            expect(await met(...wield, staff().inv('Mithril scimitar', 1, { id }))).toBe(false);
            expect(await met(...wield, fighter().equipment({ name: 'Mithril scimitar', id }))).toBe(true);
        }
    });

    test('bare out of agility-99, the pickaxe of its kit held, Priest in Peril draws the scimitar and wields it', async () => {
        const bare = fighter().quests({}).inv('Bronze pickaxe', 1, { id: 1265 });
        const banked = { 'Mithril scimitar': 1, 'Staff of air': 1 };
        const armed = bare.inv('Mithril scimitar', 1, { id: 1329 });
        const leg = ['ironman-3-quests-crafting', 'priest-in-peril/take-weapon'] as const;
        expect(await met(...leg, bare, banked)).toBe(false);
        expect(await met(...leg, armed, banked)).toBe(true);
        expect(await met('ironman-3-quests-crafting', 'priest-in-peril/wield-weapon', armed)).toBe(false);
    });

    test('ew-prep runs again when a death took the tools before the key was cut, and not past it', async () => {
        const prep = 'elemental-workshop/ew-prep';
        const begun = questStarted('elemental_workshop');
        expect(await met('ironman-4-unlocks', prep, begun)).toBe(false);
        expect(await met('ironman-4-unlocks', prep, begun.inv('Battered key', 1, { id: 2887 }))).toBe(true);
        expect(await met('ironman-4-unlocks', prep, begun.player({ at: { x: 2716, z: 9888 } }))).toBe(true);
    });

    test('knights-sword/clear-pack leaves what ks-prep has made, and still banks the leg before', async () => {
        const prep = 'knights-sword/clear-pack';
        const made = world().quests({}).inv('Redberry pie', 1, { id: 2325 }).inv('Iron bar', 1, { id: 2351 });
        expect(await met('ironman-4-unlocks', prep, made)).toBe(true);
        expect(await met('ironman-4-unlocks', prep, made.inv('Oak logs', 1, { id: 1521 }))).toBe(false);
    });

    test('knights-sword/clear-pack takes the teleport runes back out of the bank, unless the pack has no room', async () => {
        const leg = ['ironman-4-unlocks', 'knights-sword/clear-pack'] as const;
        const w = world().quests({}).inv('Coins', 100, { id: 995 });
        expect(await met(...leg, w, { 'Law rune': 12 })).toBe(false);
        expect(await met(...leg, w, { 'Law rune': 0 })).toBe(true);
        expect(await met(...leg, held(w, 'Swordfish', 24), { 'Law rune': 12 })).toBe(true);
        const { def } = await loadRoute('ironman-4-unlocks', REPO_ROOT);
        const prep = def.legs.find(l => l.name === 'knights-sword')!.prep!.find(p => p.name === 'clear-pack')!;
        const r = await simulate(bank, {
            params: prep.params as Record<string, unknown>,
            timeline: w
                .player({ at: { x: 2655, z: 3283 } })
                .inv('Oak logs', 1, { id: 1521 })
                .loc('Bank booth', 2656, 3283, { options: ['Use-quickly'] })
                .bank([{ name: 'Law rune', count: 12, id: 563 }])
                .series(60),
            react: bankReact([{ name: 'Law rune', count: 12, id: 563 }]),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ 'Law rune': 12, 'Oak logs': -1 });
    });

    test('merlins-prep: Excalibur held, not the quest begun or the repellent', async () => {
        const prep = 'merlins-crystal/merlins-prep';
        const w = questStarted('arthur');
        expect(await met('ironman-4-unlocks', prep, w)).toBe(false);
        expect(await met('ironman-4-unlocks', prep, w.inv('Insect repellent', 1, { id: 28 }))).toBe(false);
        expect(await met('ironman-4-unlocks', prep, w.inv('Excalibur', 1, { id: 35 }))).toBe(true);
    });
});

/** Levels of an account that never got the ghasts' Hitpoints: a death took its Druid pouch. */
const weak = () => world().skill('Herblore', 46).skill('Slayer', 1).skill('Ranged', 40).skill('Hitpoints', 68);

describe('an account under the goutweed levels', () => {
    test('leaves Herblore, which asks for Hitpoints 85, until Slayer has given them', async () => {
        const leg = ['ironman-7-herblore', 'herblore-to-slayer'] as const;
        expect(await met(...leg, weak())).toBe(true);
        const fit = weak().skill('Hitpoints', 85).skill('Defence', 85).inv('Law rune', 3, { id: 563 });
        expect(await met(...leg, fit)).toBe(false);
        // the need itself, whatever left the account short of it: a clean run a level under after the ghasts too
        expect(await met(...leg, fit.skill('Ranged', 99).skill('Hitpoints', 84))).toBe(true);
        expect(await met(...leg, fit.skill('Defence', 84))).toBe(true);
    });

    test('the Slayer plan says once that Herblore was put off, and only then', async () => {
        const { alerts } = (await import('../plans/slayer-chaeldar')).default;
        const says = (w: World) =>
            Object.entries(alerts!)
                .filter(([text, on]) => text.startsWith('Herblore put off') && on(routeView(w.build(), new Map())))
                .map(([text]) => text);
        expect(says(weak())).toHaveLength(1);
        expect(says(weak().skill('Slayer', 2))).toEqual([]);
        expect(says(weak().skill('Hitpoints', 85).skill('Defence', 85))).toEqual([]);
    });

    test('part 9 holds Law runes and fish for all of a Herblore put off, and what its plans can reach', async () => {
        const xp = xpForLevel(46);
        const after = weak().skill('Herblore', 46, xp).skill('Hitpoints', 99).skill('Runecraft', 1, 0);
        const laws = ['ironman-9-runecraft', 'herblore-99/herblore-laws'] as const;
        // what is held is cast first: the shelf may be bare
        expect(await met(...laws, after, { 'Law rune': 6 })).toBe(false);
        expect(await met(...laws, after, { 'Law rune': 7 })).toBe(true);
        const { VISIT } = await import('../plans/guild-runes-rc');
        const wanted = VISIT['Law rune'](routeView(after.build(), new Map()));
        expect(wanted).toBeGreaterThanOrEqual(150);
        // leaves that lack Snape grass are none once the plan does without it, and a trip's herbs pay less
        const leaves = new Map([['Ranarr weed', 60]]);
        const given = new Map([['poor-grass-late', 2]]);
        const lawsFor = (counted?: Map<string, number>) =>
            VISIT['Law rune'](routeView(after.skill('Slayer', 99).build(), leaves, undefined, counted));
        expect(lawsFor(given)).toBeGreaterThan(lawsFor() + 60);
        // where plan goutweed-food stops: 2,400 HP, 172 Swordfish
        const food = ['ironman-9-runecraft', 'herblore-99/herblore-food'] as const;
        expect(await met(...food, after, { Swordfish: 172 })).toBe(true);
        expect(await met(...food, after, { Swordfish: 100 })).toBe(false);
    });
});

test('a new Dramen staff is cut only when the account has none: the last one may be worn', async () => {
    const leg = ['ironman-8-slayer', 'dramen-staff'] as const;
    const account = world().skill('Slayer', 1).quests({ zanaris: 'done' });
    expect(await met(...leg, account)).toBe(false);
    expect(await met(...leg, account, { 'Dramen staff': 1 })).toBe(true);
    expect(await met(...leg, account.equipment({ name: 'Dramen staff', id: 772 }))).toBe(true);
});

test('a restart after the carving finishes the way out before Slayer goes on', async () => {
    const leg = ['ironman-8-slayer', 'dramen-staff'] as const;
    const staffed = held(world().skill('Slayer', 1).quests({ zanaris: 'done' }), 'Dramen staff');
    // at the tree, at the Magic door, and in the Wilderness it lands in
    for (const [x, z] of [
        [2860, 9737],
        [2873, 9750],
        [3250, 3772],
    ] as const)
        expect(await met(...leg, staffed.player({ at: { x, z } }))).toBe(false);
    // out, and a Slayer resume among the Taverley black demons, as far north as the dungeon the staff is cut in
    for (const [x, z] of [
        [3202, 3171],
        [2861, 9775],
        [2900, 9750],
    ] as const)
        expect(await met(...leg, staffed.player({ at: { x, z } }))).toBe(true);
});

describe('an account that lost its Druid pouch', () => {
    test('ends the quest that cannot be finished, and the ghasts', async () => {
        const quest = (await loadRoute(PART5, REPO_ROOT)).def.legs.find(l => l.name === 'nature-spirit') as Leg;
        const enough = (w: World, banked: Record<string, number> = {}) =>
            quest.enough!(routeView(w.build(), new Map(Object.entries({ 'Druid pouch': 0, ...banked }))));
        const lost = questStarted('druidspirit').skill('Ranged', 40).skill('Prayer', 60);
        const pouch = lost.inv('Druid pouch', 1, { id: 2958 });
        expect(enough(lost)).toBe(true);
        expect(enough(pouch)).toBe(false);
        expect(await met(PART5, 'ghast-ranged', lost, { 'Druid pouch': 0 })).toBe(true);
        expect(await met(PART5, 'ghast-ranged', lost, { 'Druid pouch': 1 })).toBe(false);
        expect(await met(PART5, 'ghast-ranged', pouch, { 'Druid pouch': 0 })).toBe(false);
    });

    test('changes nothing for an account the ghasts took to Ranged 99, whose bank need not be read', async () => {
        const view = routeView(weak().skill('Ranged', 99).build(), null);
        for (const [route, name] of [
            [PART5, 'ghast-ranged'],
            ['ironman-8-slayer', 'ranged-dragons'],
        ] as const) {
            const leg = (await loadRoute(route, REPO_ROOT)).def.legs.find(l => l.name === name)!;
            expect(nextLeg([leg], view).pending).toEqual([]);
        }
    });

    test('trains Ranged on the dragons after Slayer, before the rest of Prayer, and fetches a lost Dusty key first', async () => {
        const legs = await legNames('ironman-8-slayer');
        const at = legs.indexOf('ranged-dragons');
        expect([legs[at - 1], legs[at + 1]]).toEqual(['slayer-99', 'ghast-prayer']);
        const key = ['ironman-8-slayer', 'ranged-dragons/dragons-key'] as const;
        expect(await met(...key, weak())).toBe(false);
        expect(await met(...key, weak(), { 'Dusty key': 1 })).toBe(true);
        expect(await met(...key, weak().skill('Ranged', 99))).toBe(true);
        // the Jailer cannot be fought with the bow the ghasts left wielded
        const kit = ['ironman-8-slayer', 'ranged-dragons/dragons-key-kit'] as const;
        const bow = weak().equipment({ name: 'Magic shortbow', id: 861 });
        expect(await met(...kit, bow, { 'Dragon longsword': 1, Swordfish: 20 })).toBe(false);
        expect(await met(...kit, bow, { 'Dusty key': 1 })).toBe(true);
        // a restart among the dragons is not teleported out
        const out = ['ironman-8-slayer', 'ranged-dragons/walk-out'] as const;
        const there = weak().player({ at: { x: 2898, z: 9768 } });
        expect(await met(...out, there)).toBe(false);
        expect(await met(...out, held(there, 'Dusty key'))).toBe(true);
    });

    test('the restock takes the Dusty key the Slayer block left banked, and no second one', async () => {
        const phases = (await import('../plans/ranged-dragons')).default.phases;
        const restock = phases.find(p => p.name === 'restock')!;
        const stock = [
            { name: 'Dusty key', count: 1, id: ID['Dusty key'] },
            { name: 'Oak shortbow', count: 1, id: 843 },
            { name: 'Iron arrow', count: 300, id: 884 },
            { name: 'Swordfish', count: 30, id: ID.Swordfish },
            { name: 'Coins', count: 500, id: 995 },
        ];
        const banked = new Map(stock.map(s => [s.name, s.count]));
        const play = async (start: World) => {
            const w = start
                .player({ at: { x: 2946, z: 3367 } })
                .loc('Bank booth', 2946, 3366, { options: ['Use-quickly'] })
                .bank(stock);
            const params = (restock.params as (v: ReturnType<typeof routeView>) => Record<string, unknown>)(
                routeView(w.build(), banked),
            );
            return (await simulate(bank, { params, timeline: w.series(60), react: bankReact(stock) })).result;
        };
        const fetched = await play(weak());
        expect(fetched.status).toBe('done');
        expect(fetched.inventoryDelta).toMatchObject({ 'Dusty key': 1, 'Oak shortbow': 1, 'Iron arrow': 300 });
        expect((await play(held(weak(), 'Dusty key'))).inventoryDelta).not.toHaveProperty('Dusty key');
    });

    test('a Magic shortbow alone is no bow at Ranged 40: Lowe sells one', async () => {
        const phases = (await import('../plans/ranged-dragons')).default.phases;
        const toDragons = phases.find(p => p.name === 'to-dragons')!;
        const w = held(weak(), 'Swordfish', 12).inv('Iron arrow', 300, { id: 884 });
        const go = (x: World) => toDragons.when!(routeView(x.build(), new Map()));
        expect(go(w.inv('Magic shortbow', 1, { id: 861, options: WIELD }))).toBe(false);
        expect(go(w.inv('Magic shortbow', 1, { id: 861, options: WIELD }).skill('Ranged', 50))).toBe(true);
        expect(go(w.inv('Oak shortbow', 1, { id: 843, options: WIELD }))).toBe(true);
    });
});

// A death with every coin in the pack left none for the gem that names the live task (slayer-99 drill, 2026-12-22).
test('Slayer starts with its coins banked, so a death leaves the price of a new gem', async () => {
    const leg = ['ironman-8-slayer', 'slayer-99/bank-pack'] as const;
    const w = held(fighter().skill('Slayer', 1), 'Dragon longsword').inv('Coins', 33_720, { id: 995 });
    expect(await met(...leg, w)).toBe(false);
    expect(await met(...leg, held(fighter().skill('Slayer', 1), 'Dragon longsword'))).toBe(true);
    const { def } = await loadRoute('ironman-8-slayer', REPO_ROOT);
    const prep = def.legs.find(l => l.name === 'slayer-99')!.prep!.find(p => p.name === 'bank-pack')!;
    const { result } = await simulate(bank, {
        params: prep.params as Record<string, unknown>,
        timeline: w
            .player({ at: { x: 2655, z: 3283 } })
            .loc('Bank booth', 2656, 3283, { options: ['Use-quickly'] })
            .bank([])
            .series(60),
        react: bankReact([]),
    });
    expect(result.status).toBe('done');
    expect(result.inventoryDelta).toEqual({ Coins: -33_720 });
});

describe('a restart in the middle of the Slayer block', () => {
    // Slayer 85 in the Tower: the Nose peg worn, the bot's own armour and sword in the pack.
    const inTower = world()
        .skill('Slayer', 85)
        .skill('Attack', 99)
        .skill('Strength', 99)
        .skill('Defence', 99)
        .skill('Crafting', 99)
        .skill('Magic', 99)
        .player({ at: { x: 3420, z: 3560, level: 2 } })
        .equipment({ name: 'Nose peg', id: 4168 })
        .inv('Adamant full helm', 1, { id: 1161 })
        .inv('Mithril scimitar', 1, { id: 1329 });

    test('runs no prep, so the plan goes on where the bot stands', async () => {
        const { def } = await loadRoute('ironman-8-slayer', REPO_ROOT);
        const leg = def.legs.find(l => l.name === 'slayer-99')!;
        const view = routeView(held(inTower, 'Swordfish', 7).build(), null);
        // the preps that put kit on: none takes off what the plan wears
        for (const prep of leg.prep!.filter(p => p.name !== 'fetch-weapon')) expect(prep.until(view)).toBe(true);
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
        const fed = held(fighter(), 'Swordfish', 8);
        expect(dkPhases(fed)).toEqual(['bank-staff']);
        expect(dkReady(routeView(held(fed, 'Dragon longsword').build(), null))).toBe(true);
        expect(dkReady(routeView(held(world(), 'Jail key').build(), null))).toBe(true);
    });

    test('with a bank of Shark only, it takes sharks and is ready', async () => {
        const stock = [{ name: 'Shark', count: 20, id: ID.Shark }];
        const start = held(fighter().player({ at: { x: 3153, z: 9578 } }), 'Dragon longsword')
            .loc('Bank booth', 3154, 9578, { options: ['Use-quickly'] })
            .bank(stock);
        const r = await simulate(bank, {
            params: bankParams(start) as Record<string, unknown>,
            timeline: start.series(30),
            react: bankReact(stock),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.inventoryDelta).toEqual({ Shark: 12 });
        const fedOnShark = held(held(fighter(), 'Dragon longsword'), 'Shark', 8);
        expect(dkReady(routeView(fedOnShark.build(), null))).toBe(true);
    });
});

/** An account of level 40 Magic with these in the bank. */
const holding = (banked: Record<string, number>) =>
    routeView(world().skill('Magic', 40, xpForLevel(40)).build(), new Map(Object.entries(banked)));

/** The runes of the law trips, but for the Laws. */
const LAW_RUNES = { 'Fire rune': 60, 'Water rune': 200, 'Air rune': 100 };
const IDS: Record<string, number> = {
    'Rune essence': 1436,
    'Law talisman': 1458,
    'Law rune': 563,
    'Fire rune': 554,
    'Water rune': 555,
    'Air rune': 556,
};
/** At part 7 with Herblore and Slayer to do. */
const lawless = (runecraft: number) =>
    world()
        .skill('Herblore', 46, xpForLevel(46))
        .skill('Slayer', 1, 0)
        .skill('Hitpoints', 85, xpForLevel(85))
        .skill('Defence', 85, xpForLevel(85))
        .skill('Runecraft', runecraft, xpForLevel(runecraft));
/** Whether a leg that makes Law runes has none to make, with this many banked and the Law talisman. */
const lawsServe = ({ until }: Leg, laws: number, talismans = 1, runes: Record<string, number> = {}, runecraft = 60) =>
    until(
        routeView(
            lawless(runecraft).build(),
            new Map(Object.entries({ ...LAW_RUNES, ...runes, 'Law rune': laws, 'Law talisman': talismans })),
        ),
    );

/** After the Buckets, at this Magic level. */
const mage = (level: number, at: { x: number; z: number; level?: number }) =>
    world()
        .player({ at })
        .skill('Magic', level, level === 1 ? 0 : xpForLevel(level))
        .skill('Agility', 1, 0)
        .skill('Firemaking', 1, 0)
        .skill('Fletching', 1, 0)
        .quests({})
        .skill('Thieving', 99, xpForLevel(99))
        .skill('Fishing', 99, xpForLevel(99))
        .skill('Cooking', 99, xpForLevel(99));
const mageView = (w: World, banked: Record<string, number> = {}) =>
    routeView(w.build(), new Map(Object.entries({ Coins: 0, 'Air rune': 19, 'Mind rune': 15, ...banked })));

describe('the Magic legs', async () => {
    const { def } = await loadRoute('ironman', REPO_ROOT);
    const leg = (name: string) => def.legs.find(l => l.name === name)!;
    const names = def.legs.map(l => l.name);
    const AIR = 'Staff of air';
    const coins = (name: string, v: PlanView) => {
        const c = leg(name).coins;
        return typeof c === 'function' ? c(v) : (c ?? 0);
    };
    const AL_KHARID = { x: 3269, z: 3167 };
    const CATHERBY = { x: 2809, z: 3441 };
    const HALL = { x: 2585, z: 3289, level: 1 };
    const LUMBRIDGE = { x: 3221, z: 3218 };
    const magicLegs = ['magic-kit', 'magic-to-66-blast', 'guild-runes-teleport'].map(leg);
    const next = (v: PlanView, legs = magicLegs) => nextLeg(legs, v).pending[0]?.name;

    test('the kit is bought between Al Kharid and Catherby, and cast right after the Buckets', () => {
        const from = names.indexOf('mithril-scimitar');
        expect(names.slice(from, from + 6)).toEqual([
            'mithril-scimitar',
            'magic-kit',
            'harpoon-99',
            'entrana-buckets',
            'magic-to-66-blast',
            'guild-runes-teleport',
        ]);
        expect(leg('magic-to-66-blast').plan).toBe('magic-paladins');
        expect((leg('magic-to-66-blast').prep ?? []).map(p => p.name)).toEqual(['way-out', 'leg-coins']);
    });

    test('its coins: 5,865 before the shops, none after; the Paladins ask only for the Guild runes', () => {
        const before = mageView(mage(1, AL_KHARID));
        const after = mageView(mage(1, AL_KHARID), { [AIR]: 1 });
        const trained = mageView(mage(66, CATHERBY));
        expect([before, after, trained].map(v => coins('magic-kit', v))).toEqual([5_865, 0, 0]);
        expect([before, after, trained].map(v => coins('magic-to-66-blast', v))).toEqual([17_064, 17_064, 0]);
        expect(coins('guild-runes-teleport', trained)).toBe(17_064);
    });

    test('an empty Guild shelf is waited for while its Laws are worth it, and never holds the route up', () => {
        const visit = leg('guild-runes-teleport');
        const fresh = ['Agility', 'Firemaking', 'Fletching'].reduce((w, skill) => w.skill(skill, 1, 0), world());
        const with66 = fresh.skill('Magic', 66, xpForLevel(66)).build();
        const laws = (n: number) => routeView(with66, new Map([['Law rune', n]]));
        for (const [n, worth] of [
            [0, false],
            [33, false],
            [34, true],
        ] as const) {
            expect([visit.until(laws(n)), visit.waitFor!(laws(n)), visit.enough!(laws(n))]).toEqual([
                worth,
                worth,
                true,
            ]);
        }
    });

    test('part 7 begins with no Law rune at all, once the waits for a bare shelf are used up: it makes them', () => {
        const visit = leg('guild-runes');
        const says = [0, 129, 130].map(n => [
            visit.enough!(holding({ 'Law rune': n, 'Fire rune': 130 })),
            visit.waitFor!(holding({ 'Law rune': n, 'Fire rune': 130 })),
        ]);
        expect(says).toEqual([
            [true, false],
            [true, false],
            [true, true],
        ]);
        expect(visit.enough!(holding({ 'Law rune': 150, 'Fire rune': 99 }))).toBe(false);
    });

    test('Laws are made before Herblore only when the shelf gave too few', () => {
        // what the Guild's full shelf and its waits leave: nothing is played
        expect([20, 130].map(n => lawsServe(leg('own-laws'), n))).toEqual([false, true]);
        // no talisman: the legs go on with what there is
        expect(lawsServe(leg('own-laws'), 0, 0)).toBe(true);
        // nor with a rune of the law trips gone
        for (const rune of ['Fire rune', 'Water rune', 'Air rune'])
            expect([rune, lawsServe(leg('own-laws'), 20, 1, { [rune]: 0 })]).toEqual([rune, true]);
    });

    test('under the 3 Laws its plan asks for, Herblore is left to part 9, but not in the middle of a trip', () => {
        const { until } = leg('herblore-to-slayer');
        expect([2, 3].map(n => until(routeView(lawless(60).build(), new Map([['Law rune', n]]))))).toEqual([
            true,
            false,
        ]);
        const north = lawless(60).player({ at: { x: 2860, z: 10_090 } });
        expect(until(routeView(north.build(), new Map([['Law rune', 0]])))).toBe(false);
    });

    test('a law trip cut off by a kill is gone on with, however many Laws are held, and no prep leads away from it', () => {
        const laden = { 'Rune essence': 25, 'Law talisman': 1, 'Fire rune': 1, 'Air rune': 3 };
        const spots = {
            entrana: [{ x: 2850, z: 3340 }, laden],
            mine: [
                { x: 2907, z: 4836 },
                { 'Law rune': 1, 'Air rune': 6, 'Water rune': 1 },
            ],
            temple: [
                { x: 2464, z: 4830 },
                { 'Law rune': 25, 'Law talisman': 1 },
            ],
        } as const;
        for (const name of ['own-laws'])
            for (const [spot, [at, pack]] of Object.entries(spots)) {
                const w = Object.entries(pack).reduce(
                    (x, [item, n]) => x.inv(item, n, { id: IDS[item]! }),
                    lawless(60).player({ at }),
                );
                const v = routeView(w.build(), new Map(Object.entries({ ...LAW_RUNES, 'Law rune': 100 })));
                const { until, prep = [] } = leg(name);
                const ways = prep.filter(p => p.name === 'teleport-out' || p.name === 'walk-out');
                expect([name, spot, until(v), ways.map(p => p.until(v))]).toEqual([name, spot, false, [true, true]]);
            }
    });

    test('the Runecraft visit buys the Natures part 6 went without, not at the cost of a Herblore still to do', async () => {
        const natures = (await import('../plans/guild-runes-rc')).VISIT['Nature rune'];
        const at = (herblore: number, magic: number) => {
            const w = world().skill('Herblore', herblore).skill('Magic', magic).skill('Smithing', magic);
            return natures(routeView(w.build(), new Map()));
        };
        expect([at(99, 99), at(80, 80)]).toEqual([0, 0]);
        expect(at(99, 80)).toBeGreaterThan(100);
    });

    test('bare shelves: the route goes on, and over the mountain nothing walks back to them', () => {
        expect(leg('magic-kit').enough!(mageView(mage(1, AL_KHARID)))).toBe(true);
        expect(next(mageView(mage(1, AL_KHARID)))).toBe('magic-kit');
        expect(next(mageView(mage(1, CATHERBY)))).toBe('magic-to-66-blast');
        // the shore east of the bank, and Entrana
        for (const at of [
            { x: 2859, z: 3426 },
            { x: 2846, z: 3370 },
        ])
            expect(leg('magic-kit').until(mageView(mage(1, at)))).toBe(true);
        expect(leg('magic-to-66-blast').deadEnds).toEqual(['no-cast']);
        // the Guild's door is shut below 66
        expect(leg('guild-runes-teleport').until(mageView(mage(1, CATHERBY)))).toBe(true);
    });

    test('a restart in the middle of the Paladins goes on with them, also from among them at 66', () => {
        const casting = mage(45, HALL).inv(AIR, 1, { id: 1381 }).inv('Chaos rune', 90, { id: 562 });
        expect(next(mageView(casting))).toBe('magic-to-66-blast');
        expect(next(mageView(casting.skill('Magic', 66, xpForLevel(66))))).toBe('magic-to-66-blast');
        expect(next(mageView(mage(66, { x: 2618, z: 3332 }).inv(AIR, 1, { id: 1381 })))).toBe('guild-runes-teleport');
    });

    test('a death there: the leg runs again, with the staff kept and no second round of the shops', () => {
        expect(leg('magic-to-66-blast').restartsOnDeath).toBe(1);
        const dead = mageView(mage(45, LUMBRIDGE).inv(AIR, 1, { id: 1381 }), { 'Air rune': 0, 'Mind rune': 0 });
        expect(next(dead)).toBe('magic-to-66-blast');
        expect(coins('magic-kit', dead)).toBe(0);
    });

    test('put off, a restart in the middle of part 3 does not walk back to it', () => {
        const restarted = mageView(mage(40, { x: 3100, z: 3490 }).skill('Agility', 99, xpForLevel(99)));
        const legs = ['magic-kit', 'magic-to-66-blast', 'guild-runes-teleport', 'agility-99', 'priest-in-peril'];
        expect(next(restarted, legs.map(leg))).toBe('priest-in-peril');
    });

    test('put off, the kit is asked for again before the coins are made, then the Paladins, then the giants', () => {
        const at = names.indexOf('opening-coins');
        expect(names.slice(at - 5, at)).toEqual([
            'magic-kit-late',
            'magic-to-66',
            'magic-to-66-giants',
            'magic-to-66-rest',
            // whichever of them got to 66
            'guild-runes-teleport-late',
        ]);
        expect(names.indexOf('zaff-fire')).toBe(names.indexOf('yew-alch') - 1);
        expect(names.indexOf('zaff-air')).toBe(names.indexOf('own-laws') - 1);
        expect(names.indexOf('own-laws')).toBe(names.indexOf('herblore-to-slayer') - 1);
        const late = ['magic-kit-late', 'magic-to-66', 'magic-to-66-giants'].map(leg);
        const open = (v: PlanView) => nextLeg(late, v).pending.map(l => l.name);
        const away = mage(1, { x: 2660, z: 3300 }).skill('Agility', 99, xpForLevel(99));
        expect(open(mageView(away))).toEqual(['magic-kit-late', 'magic-to-66', 'magic-to-66-giants']);
        expect(open(mageView(away.skill('Magic', 66, xpForLevel(66))))).toEqual([]);
    });

    test('Magic short of 66 with the kit bought at the giants: the Paladins again, in the same run', () => {
        const kit = mageView(mage(30, { x: 3254, z: 3420 }).skill('Agility', 99, xpForLevel(99)), { [AIR]: 1 });
        const legs = ['magic-to-66-giants', 'magic-to-66-rest', 'guild-runes-teleport-late'].map(leg);
        expect(next(kit, legs)).toBe('magic-to-66-rest');
        expect(leg('magic-to-66-rest').plan).toBe('magic-paladins');
        expect(leg('magic-to-66-rest').deadEnds).toEqual(['no-cast']);
    });

    test('the giants only while the kit will not do, and their coins only then', () => {
        const away = mage(1, { x: 2660, z: 3300 }).skill('Agility', 99, xpForLevel(99));
        const giants = leg('magic-to-66-giants');
        expect(giants.plan).toBe('magic-blast-giants');
        for (const [banked, plays] of [
            [{}, true],
            [{ 'Staff of fire': 1 }, true],
            [{ [AIR]: 1 }, false],
            [{ 'Air rune': 600 }, false],
        ] as [Record<string, number>, boolean][])
            expect(giants.until(mageView(away, banked))).toBe(!plays);
        expect(coins('magic-to-66-giants', mageView(away))).toBe(17_000);
        expect(coins('magic-to-66-giants', mageView(away, { [AIR]: 1 }))).toBe(0);
    });
});

describe('a restart with what the bot wears: it is not fetched again', async () => {
    const { def } = await loadRoute('ironman', REPO_ROOT);
    const pending = (w: World, ...names: string[]) =>
        nextLeg(
            names.map(n => def.legs.find(l => l.name === n)!),
            routeView(w.build(), new Map()),
        ).pending[0]?.name;
    const skills = [
        'Attack',
        'Defence',
        'Strength',
        'Hitpoints',
        'Ranged',
        'Prayer',
        'Agility',
        'Fletching',
        'Woodcutting',
        'Herblore',
        'Slayer',
        'Fishing',
        'Cooking',
    ];
    // fit for a goutweed trip, so only the staff decides
    const fit = ['Attack', 'Defence', 'Hitpoints'];
    const bare = skills.reduce(
        (w, s) => (fit.includes(s) ? w.skill(s, 90, xpForLevel(90)) : w.skill(s, 1, 0)),
        world().skill('Magic', 66, xpForLevel(66)),
    );

    test('the Staff of fire worn through yew-alch', () => {
        expect(pending(bare.equipment({ name: 'Staff of fire', id: 1387 }), 'zaff-fire', 'yew-alch')).toBe('yew-alch');
        expect(pending(bare, 'zaff-fire', 'yew-alch')).toBe('zaff-fire');
    });

    test('the Staff of air worn on a Troll trip', () => {
        const laws = bare.inv('Law rune', 3, { id: 563 });
        expect(pending(laws.equipment({ name: 'Staff of air', id: 1381 }), 'zaff-air', 'herblore-to-slayer')).toBe(
            'herblore-to-slayer',
        );
        expect(pending(laws, 'zaff-air', 'herblore-to-slayer')).toBe('zaff-air');
    });

    test('the scimitar worn after the fly fishing fish are eaten', () => {
        const fished = bare.skill('Fishing', 90, xpForLevel(90)).skill('Cooking', 70, xpForLevel(70));
        const at = fished.player({ at: { x: 3200, z: 3400 } });
        expect(pending(at.equipment({ name: 'Mithril scimitar', id: 1329 }), 'fly-85', 'harpoon-99')).toBe(
            'harpoon-99',
        );
    });

    test('a Steel scimitar worn counts as the Mithril one does', () => {
        const fished = bare.skill('Fishing', 90, xpForLevel(90)).skill('Cooking', 70, xpForLevel(70));
        const at = fished.player({ at: { x: 3200, z: 3400 } });
        expect(pending(at.equipment({ name: 'Steel scimitar', id: 1325 }), 'fly-85', 'harpoon-99')).toBe('harpoon-99');
        expect(pending(at, 'fly-85', 'harpoon-99')).toBe('fly-85');
    });

    test('a staff lost when nothing needs it any more', () => {
        const done = bare
            .skill('Fletching', 99, xpForLevel(99))
            .skill('Woodcutting', 99, xpForLevel(99))
            .skill('Slayer', 50, xpForLevel(50));
        expect(pending(done, 'zaff-fire', 'agility-99')).toBe('agility-99');
        expect(pending(done, 'zaff-air', 'agility-99')).toBe('agility-99');
    });
});
