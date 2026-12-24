// Parts 6-9 of the fresh Iron Man route: the whole route ends every skill at 99, a leg stays met once a later leg has
// spent what it gathered, and the parts' own errand plans pick their phases from what is held and banked.
import { LEFT_BANKED } from '../lib/slayer/spots';
import { FOODS, foodHeal } from '../lib/food';
import { YARD_HP } from '../plans/yard-food';
import { stealHp } from '../plans/goutweed-food';
import { describe, expect, test } from 'bun:test';
import { type LegSpec } from '../lib/route';
import { nextLeg } from '../lib/route-start';
import { predicateReadsBank, routeView } from '../lib/route-view';
import type { PlanDef, PlanView } from '../lib/plan';
import { loadRoute } from '../lib/run-cli';
import { REPO_ROOT } from '../lib/env';
import { levelForXp, MAX_XP, xpForLevel } from '../lib/xp';
import { IRONMAN_COINS } from '../plans/knight-coins';
import { OPENING_COINS } from '../plans/knight-coins-opening';
import { RC_VISIT } from '../plans/guild-runes-rc';
import guildIronman, { FIRST_VISIT } from '../plans/guild-runes-ironman';
import {
    goutweedHp,
    GUILD_LAWS,
    IRONMAN_HP,
    LAW_TRIPS,
    MELEE_WEAPON,
    naturesRest,
    naturesWanted,
    oreNeed,
    runecraftRunes,
    SLAYER_FOOD_HP,
    slayerHp,
} from '../plans/lib/ironman';
import { STEEL_ARROWS } from '../plans/fletch-arrows';
import { GHAST_IRON, GHAST_STEEL } from '../plans/ghast-arrows';
import { runesShort } from '../plans/lib/guild-runes';
import plagueKit from '../plans/plague-kit';
import deathPlateau from '../plans/death-plateau';
import slayerSupplies from '../plans/slayer-supplies';
import bodyTalisman from '../plans/body-talisman';
import { isIntent, toTake } from '../lib/intents';
import { type World, world } from './world';

const SKILLS = [
    'Attack',
    'Defence',
    'Strength',
    'Hitpoints',
    'Ranged',
    'Prayer',
    'Magic',
    'Cooking',
    'Woodcutting',
    'Fletching',
    'Fishing',
    'Firemaking',
    'Crafting',
    'Smithing',
    'Mining',
    'Herblore',
    'Agility',
    'Thieving',
    'Slayer',
    'Runecraft',
];

const BLOCK_RUNES = { 'Law rune': 400, 'Air rune': 700, 'Earth rune': 150, 'Water rune': 80, 'Fire rune': 40 };
const SUPPLIED = { Rope: 20, 'Shantay pass': 20, 'Ball of wool': 1, ...BLOCK_RUNES };
const atMax = () =>
    SKILLS.reduce((w, s) => w.skill(s, 99, MAX_XP), world().quests({ zanaris: 'done', druidspirit: 'done' }));
const legNamed = (name: string) => def.legs.find(l => l.name === name)!;
const at = (w: World, skill: string, level: number) => w.skill(skill, level, xpForLevel(level));
const view = (w: World, banked: Record<string, number> = {}) =>
    routeView(w.build(), new Map(Object.entries({ Coins: 0, ...banked })));
const picks = (plan: PlanDef, w: World, banked: Record<string, number> = {}) =>
    plan.phases
        .filter(p => !p.when || p.when({ ...view(w, banked), runs: () => 0, timesDone: () => 0 }))
        .map(p => p.name);

const { def } = await loadRoute('ironman', REPO_ROOT);
const specs = new Map<string, LegSpec>(def.legs.map(l => [l.name, l]));
const met = (leg: string, w: World, banked: Record<string, number> = {}) => specs.get(leg)!.until(view(w, banked));

/** The coins a leg asks for of an account after part 5 that has `banked`. */
const coinsAsked = (leg: string, banked: Record<string, number>, from = { x: 2945, z: 3368 }) => {
    const { coins: asks } = specs.get(leg) as unknown as { coins: (v: PlanView) => number };
    return asks(view(afterPart5().player({ at: from }), banked));
};
test('the potion legs ask for the coins of the Vials and newts they buy next, begun or not', () => {
    const herbs = { 'Ranarr weed': 9, 'Snape grass': 10, 'Law rune': 50, 'Water rune': 50, 'Fire rune': 50 };
    expect(coinsAsked('herblore-to-slayer', {})).toBe(480);
    expect(coinsAsked('herblore-to-slayer', herbs)).toBe(100);
    expect(coinsAsked('herblore-to-slayer', { ...herbs, 'Vial of water': 30 })).toBe(0);
    expect(coinsAsked('herblore-to-slayer', { 'Irit leaf': 9, 'Vial of water': 30 })).toBe(100);
    // on a goutweed trip already
    expect(coinsAsked('herblore-to-slayer', herbs, { x: 2865, z: 10088 })).toBe(0);
});

test('Magic is trained before Lost City, which takes Magic 31 and the Guild door later takes 66', () => {
    const order = def.legs.map(l => l.name);
    expect(order.indexOf('magic-to-66-blast')).toBeLessThan(order.indexOf('lost-city'));
    expect(order.indexOf('magic-to-66-blast')).toBeGreaterThanOrEqual(0);
});

test('every one of the 20 skills has a leg that ends only at 99', () => {
    const unmetBelow = SKILLS.filter(
        skill => !def.legs.some(l => l.until(view(atMax())) && !l.until(view(at(atMax(), skill, 98)))),
    );
    expect(unmetBelow).toEqual([]);
});

/** The account parts 1-5 leave: combat at 99, the quests of parts 3 and 4 done. */
const afterPart5 = () =>
    ['Magic', 'Smithing', 'Mining', 'Herblore', 'Slayer', 'Runecraft'].reduce(
        (w, s) => at(w, s, { Magic: 66, Smithing: 87, Mining: 53, Herblore: 46 }[s] ?? 1),
        atMax(),
    );

/** Runecraft's Law runes less a few casts, with the altar. */
const RC_LAWS_SHORT = 38;

describe('what is still needed', () => {
    test('ore and natures follow the XP left', () => {
        const v = view(afterPart5());
        expect(oreNeed(v)).toBeGreaterThan(700);
        expect(naturesWanted(v)).toBe(oreNeed(v) + Math.ceil(oreNeed(v) / 5) + 10);
        expect(oreNeed(view(atMax()))).toBe(0);
    });
    test('the goutweed trips eat less fish the nearer Herblore is to 99', () => {
        expect(goutweedHp(view(afterPart5()))).toBe(2400);
        expect(goutweedHp(view(at(afterPart5(), 'Herblore', 95)))).toBeLessThan(1500);
        expect(goutweedHp(view(atMax()))).toBe(0);
    });
    test('goutweed-food counts the HP of every fish healing 10 or more', () => {
        expect(met('goutweed-food', afterPart5(), { Swordfish: 100, Tuna: 200 })).toBe(true);
        expect(met('goutweed-food', afterPart5(), { Tuna: 240 })).toBe(true);
        expect(met('goutweed-food', afterPart5(), { Tuna: 239, Trout: 300, Salmon: 300 })).toBe(false);
    });
    test('Slayer fish and Runecraft runes shrink as the XP arrives', () => {
        expect(slayerHp(view(afterPart5()))).toBe(SLAYER_FOOD_HP);
        expect(slayerHp(view(atMax()))).toBe(0);
        const whole = runecraftRunes(view(afterPart5()));
        expect(whole).toBeGreaterThanOrEqual(660);
        expect(runecraftRunes(view(at(afterPart5(), 'Runecraft', 90)))).toBeLessThan(whole / 1.5);
    });
});

const herblorePrep = (name: string) => legNamed('herblore-99').prep!.find(p => p.name === name)!;
const standing = (x: number, z: number) => view(afterPart5().player({ at: { x, z } }));

test('Zanaris is entered once: the bow and the bar before Lost City, the dagger from where it ends', () => {
    const names = def.legs.map(l => l.name);
    const from = names.indexOf('yew-alch');
    expect(names.slice(from, from + 13)).toEqual([
        'yew-alch',
        'ranged-bow',
        'knight-coins',
        'silver-bar',
        'plague-kit',
        'plague-city',
        'read-scroll',
        'food-stock',
        'guild-runes-early',
        'lost-city',
        'buy-dragon-dagger',
        'ranged-prep',
        'ghast-arrows',
    ]);
    const [, ladder, leave] = legNamed('ranged-prep').prep!;
    const inZanaris = at(afterPart5(), 'Ranged', 1).player({ at: { x: 3222, z: 9588 } });
    expect(leave!.until(view(inZanaris))).toBe(false);
    // the dagger is bought behind the Sturdy door, which only a walk inside Zanaris opens
    expect(ladder!.until(view(inZanaris.player({ at: { x: 3251, z: 9570 } })))).toBe(false);
    expect(ladder!.until(view(inZanaris))).toBe(true);
    expect(ladder!.until(standing(3202, 3173))).toBe(true);
    expect(leave!.until(standing(3202, 3173))).toBe(true);
});

describe('a restart after Lost City drew its fish and the bar its coins', () => {
    const from = def.legs.findIndex(l => l.name === 'knight-coins');
    const legs = def.legs.slice(
        from,
        def.legs.findIndex(l => l.name === 'ranged-prep'),
    );
    const dungeon = at(at(world(), 'Ranged', 1), 'Attack', 93).player({ at: { x: 2847, z: 9761 } });
    const bank = { Coins: IRONMAN_COINS - 1_000, 'Silver bar': 1, Swordfish: Math.ceil(IRONMAN_HP / 14) - 22 };
    const due = (w: World, banked: Record<string, number>) => nextLeg(legs, view(w, banked)).pending[0]?.name;

    test('goes on with the quest, whose dungeon has one way out', () => {
        expect(due(dungeon.quests({ elena: 'done', zanaris: 'started' }), bank)).toBe('lost-city');
        expect(due(dungeon.quests({ elena: 'done', zanaris: 'started' }), { Coins: 0, 'Silver bar': 1 })).toBe(
            'lost-city',
        );
        expect(due(dungeon.quests({ elena: 'done', zanaris: 'done' }), bank)).toBe('buy-dragon-dagger');
    });
    test('before the quest, and for more than it can have taken, the stock legs are due', () => {
        expect(due(dungeon, bank)).toBe('knight-coins');
        const ashore = dungeon.quests({ elena: 'done', zanaris: 'started' }).player({ at: { x: 3092, z: 3243 } });
        expect(due(ashore, bank)).toBe('lost-city');
        expect(due(ashore, { ...bank, Coins: 30_000 })).toBe('knight-coins');
        expect(due(ashore, { ...bank, Swordfish: 100 })).toBe('food-stock');
    });
});

test('a restart on a goutweed trip goes on with the leg the trip was for, though it took the last fish', () => {
    const legs = def.legs.slice(def.legs.findIndex(l => l.name === 'eadgars-ruse'));
    const start = (slayer: number, herblore: number, x: number, z: number, held: Record<string, number>) => {
        const w = ['Runecraft', 'Mining', 'Smithing', 'Magic'].reduce((a, s) => at(a, s, 99), afterPart5());
        const account = at(at(w, 'Slayer', slayer), 'Herblore', herblore).quests({
            druidspirit: 'done',
            eadgar: 'done',
        });
        const there = Object.entries(held).reduce(
            (a, [n, k]) => a.inv(n, k, { id: 1 }),
            account.player({ at: { x, z } }),
        );
        const v = view(there, { 'Pestle and mortar': 1, 'Dusty key': 1 });
        const [leg] = nextLeg(legs, v).pending;
        return [leg!.name, ...(leg!.prep ?? []).filter(p => !p.until(v)).map(p => p.name)];
    };
    // a trip wears the Staff of air, or the leg that buys one would be first
    const scales = { 'Law rune': 1, 'Water rune': 1, 'Dusty key': 1, 'Blue dragon scale': 3, 'Staff of air': 1 };
    for (const [x, z, held] of [
        [2858, 10074, { 'Law rune': 1, 'Water rune': 1, 'Staff of air': 1 }],
        [2906, 9803, scales],
    ] as const) {
        expect(start(1, 70, x, z, held)).toEqual(['herblore-to-slayer']);
        expect(start(99, 90, x, z, held)).toEqual(['herblore-99']);
    }
    // at home it fishes first
    expect(start(1, 70, 2945, 3368, scales)).toEqual(['goutweed-food']);
});

/** Whether buy-pickaxe's prep `n` has nothing to do at (x, z). */
const pickaxePrep = (n: string, x: number, z: number) =>
    legNamed('buy-pickaxe')
        .prep!.find(p => p.name === n)!
        .until(standing(x, z));

describe('the glass, last in part 5', () => {
    const names = def.legs.map(l => l.name);
    test('after the ghasts, before the coins of part 6 and the Slayer kit', () => {
        expect(names.indexOf('entrana-glass')).toBe(names.indexOf('ghast-ranged') + 1);
        expect(names.indexOf('buy-pickaxe')).toBe(names.indexOf('entrana-glass') + 1);
    });
    test('Crafting 99 made any other way leaves nothing to do', () => {
        const temple = afterPart5().player({ at: { x: 3503, z: 3316 } });
        expect(met('entrana-glass', at(temple, 'Crafting', 99))).toBe(true);
        expect(met('entrana-glass', at(temple, 'Crafting', 98))).toBe(false);
    });
    test('its plan strips only west of the Salve', () => {
        const [, first] = legNamed('entrana-glass').prep!;
        const from = (x: number, z: number) =>
            first!.until(view(at(afterPart5(), 'Crafting', 80).player({ at: { x, z } })));
        expect([from(3462, 3382), from(3425, 9890), from(3253, 3420), from(2807, 3383)]).toEqual([
            false,
            false,
            true,
            true,
        ]);
    });
    test('part 6 goes by Varrock only from Morytania, and round the Wilderness only from north of Falador', () => {
        expect([pickaxePrep('to-varrock', 3462, 3382), pickaxePrep('to-varrock', 3047, 3236)]).toEqual([false, true]);
        expect([pickaxePrep('round-wilderness', 3253, 3420), pickaxePrep('round-wilderness', 3093, 3243)]).toEqual([
            false,
            true,
        ]);
    });
});

describe('the Law talisman', () => {
    const [leg, preps] = [legNamed('law-talisman'), legNamed('law-talisman').prep!];
    test("Troll Stronghold's, held or banked, leaves nothing to do", () => {
        expect(met('law-talisman', afterPart5(), { 'Law talisman': 1 })).toBe(true);
        expect(met('law-talisman', afterPart5().inv('Law talisman', 1, { id: 1458 }))).toBe(true);
        expect(met('law-talisman', afterPart5())).toBe(false);
    });
    // Dunstan does not offer one to an account whose bank holds it: with the bank unread the route opens it first
    test('the route reads the bank before it asks Dunstan', () => expect(predicateReadsBank(leg.until)).toBe(true));
    test('the pack is banked before the walk, for the slot the talisman takes', () => {
        const pack = preps.find(p => p.name === 'talisman-pack')!;
        expect(pack.until(view(afterPart5().inv('Coins', 5, { id: 995 })))).toBe(true);
        expect(pack.until(view(afterPart5().inv('Tuna', 28, { id: 361 })))).toBe(false);
    });
});

test('the Bone Yard has its food and a lost pack of it before it starts, whatever Herblore still wants', async () => {
    const food = legNamed('bone-yard-prayer').prep!.find(p => p.name === 'yard-food')!;
    const w = at(at(afterPart5(), 'Prayer', 90), 'Herblore', 95);
    expect(food.until(view(w, { Tuna: 19 }))).toBe(false);
    // a restart in mid-yard with a few pieces eaten goes on there, and a pack lost to a death is fished for
    expect([food.until(view(w, { Tuna: 37 })), food.until(view(w, { Tuna: 14 }))]).toEqual([true, false]);
    // where the yard ends for want of food it is always due
    const most = Math.max(...FOODS.map(foodHeal));
    expect(9 * most).toBeLessThan(YARD_HP / 2);
    const brewed = at(w, 'Herblore', 99);
    expect([food.until(view(brewed, { Tuna: 9 })), food.until(view(brewed, { Tuna: 40 }))]).toEqual([false, true]);
    // its plan fishes on to twice that
    const plan = (await import('../plans/yard-food')).default;
    for (const tuna of [9, 39, 40]) {
        const v = view(brewed, { Coins: 1, Tuna: tuna });
        expect([plan.until!(v), food.until(v)]).toEqual([tuna === 40, tuna > 9]);
    }
    // kebabs are as good there (the skeletons hit little at 99 Hitpoints)
    expect(food.until(view(w, { Kebab: 40 }))).toBe(true);
});

test('the leaves already banked are not fished for again', () => {
    const w = at(afterPart5(), 'Herblore', 95);
    const leaves: Record<string, number> = { Kwuarm: 100, 'Dragon scale dust': 100 };
    expect(stealHp(view(w, leaves))).toBeLessThan(stealHp(view(w)));
});

const done = () => at(at(afterPart5(), 'Magic', 99), 'Smithing', 99);

describe('a leg stays met once a later leg has spent its stock', () => {
    test('the pickaxe, runes and ore once superheating is done', () => {
        for (const leg of ['buy-pickaxe', 'guild-runes', 'magic-smithing-99']) expect(met(leg, done())).toBe(true);
    });
    // a knights top-up on a restart in a later quest would bank that quest's items
    test('the opening coin top-up once fm-wc-99 has its axe, however few coins are left', () => {
        const w = at(world(), 'Firemaking', 1);
        expect(met('opening-coins', w, { Coins: OPENING_COINS - 1 })).toBe(false);
        expect(met('opening-coins', w, { Coins: OPENING_COINS })).toBe(true);
        // the opening has done the quest: it says nothing about the coins
        expect(met('opening-coins', w.quests({ waterfall: 'done' }))).toBe(false);
        expect(met('opening-coins', w, { 'Steel axe': 1 })).toBe(true);
        expect(met('opening-coins', at(world(), 'Firemaking', 30))).toBe(true);
    });
    test('a short bank earns the pickaxe before its coins are drawn, not at Nurmof', () => {
        const names = legNamed('buy-pickaxe').prep!.map(p => p.name);
        expect(names.indexOf('leg-coins')).toBeGreaterThan(names.indexOf('leave-danger'));
        expect(names.indexOf('leg-coins')).toBeLessThan(names.indexOf('pickaxe-coins'));
        expect(legNamed('buy-pickaxe').coins).toBe(32_000);
    });
    test('the herb legs once Herblore is 99', () => {
        const w = at(afterPart5(), 'Herblore', 99);
        for (const leg of ['goutweed-food', 'herblore-to-slayer', 'herblore-99']) expect(met(leg, w)).toBe(true);
    });
    test('Slayer runs between the goutweed herbs and the last of Herblore, and a resume in it steals no more', () => {
        const order = def.legs.map(l => l.name);
        const legs = ['eadgars-ruse', 'herblore-to-slayer', 'slayer-99', 'herblore-99', 'rc-runes'];
        expect(order.filter(n => legs.includes(n))).toEqual(legs);
        const mid = at(at(afterPart5(), 'Herblore', 96), 'Slayer', 40);
        for (const leg of ['goutweed-food', 'herblore-to-slayer']) expect(met(leg, mid)).toBe(true);
        expect(met('herblore-99', mid)).toBe(false);
    });
    test('the last Herblore leg gets out of the last Slayer dungeon, but not off a goutweed trip', () => {
        // hellhounds, Taverley Dungeon; the Troll Stronghold's storeroom
        expect(herblorePrep('walk-out').until(standing(2860, 9840))).toBe(false);
        for (const name of ['teleport-out', 'walk-out', 'herblore-food'])
            expect(herblorePrep(name).until(standing(2865, 10088))).toBe(true);
        expect(herblorePrep('herblore-food').until(standing(2946, 3368))).toBe(false);
    });
    test('a restart in the dragon room teleports out on the worn staff: a Herblore trip carries no Air runes', () => {
        const room = afterPart5()
            .player({ at: { x: 2906, z: 9803 } })
            .inv('Law rune', 1)
            .inv('Water rune', 1);
        expect(herblorePrep('teleport-out').until(view(room))).toBe(true);
        expect(herblorePrep('teleport-out').until(view(room.equipment({ name: 'Staff of air', id: 1381 })))).toBe(
            false,
        );
    });
    test('the last Herblore leg fishes for the goutweed still to steal, not for what the banked herbs brew', () => {
        const near = afterPart5().skill('Herblore', 98, MAX_XP - 110_000);
        const food = (banked: Record<string, number>) => herblorePrep('herblore-food').until(view(near, banked));
        expect(food({ Tuna: 9 })).toBe(false);
        expect(food({ Tuna: 44 })).toBe(true);
        expect(food({ Tuna: 9, Kwuarm: 40 })).toBe(true);
    });
    test('the last Herblore leg buys Law runes when Slayer cast them all, and not on a goutweed trip', () => {
        const laws = (w: World, n: number) => herblorePrep('herblore-laws').until(view(w, { 'Law rune': n }));
        const near = afterPart5().skill('Herblore', 98, MAX_XP - 130_000);
        expect(laws(near, 6)).toBe(false);
        expect(laws(near, 7)).toBe(true);
        expect(laws(near.player({ at: { x: 2865, z: 10088 } }), 0)).toBe(true);
        // its plan buys what all the rest takes
        expect(RC_VISIT['Law rune'](view(near))).toBeGreaterThanOrEqual(35);
    });
    test('Slayer food and supplies once Slayer is begun or done', () => {
        expect(met('slayer-food', atMax())).toBe(true);
        // under way: nothing is bought or fished again until half of it is out
        const mid = at(afterPart5(), 'Slayer', 2);
        expect(met('slayer-supplies', mid, { Rope: 1, 'Shantay pass': 1 })).toBe(true);
        expect(met('slayer-supplies', mid, { 'Shantay pass': 5 })).toBe(false);
        expect(met('slayer-food', mid, { Tuna: 70 })).toBe(true);
        expect(met('slayer-food', mid, { Tuna: 69 })).toBe(false);
        expect(met('slayer-food', mid, { Trout: 6, Kebab: 56 })).toBe(false);
        // at the start the goutweed trips' 2,400 HP of fish are left to them
        expect(met('slayer-food', afterPart5(), { Tuna: 380 })).toBe(true);
        expect(met('slayer-food', afterPart5(), { Tuna: 379 })).toBe(false);
        expect(met('slayer-food', afterPart5(), { Tuna: 240, Kebab: 130 })).toBe(true);
        expect(met('slayer-supplies', afterPart5())).toBe(false);
        expect(met('slayer-supplies', afterPart5(), { Rope: 20, 'Shantay pass': 20 })).toBe(false);
        expect(met('slayer-supplies', afterPart5(), SUPPLIED)).toBe(true);
        // runes cast while Slayer is still 1 do not send it back to the Guild; most of them gone does
        expect(met('slayer-supplies', afterPart5(), { ...SUPPLIED, 'Air rune': 255 })).toBe(true);
        expect(met('slayer-supplies', afterPart5(), { ...SUPPLIED, 'Air rune': 254 })).toBe(false);
        // the amulet made has used the wool up
        const { 'Ball of wool': _, ...strung } = SUPPLIED;
        expect(met('slayer-supplies', afterPart5(), strung)).toBe(false);
        expect(met('slayer-supplies', afterPart5(), { ...strung, 'Amulet of power': 1 })).toBe(true);
        // a shelf others emptied: waited for up to 60 Law runes, and then the block goes on with what there is
        const { enough, waitFor } = legNamed('slayer-supplies');
        const laws = (n: number) => view(afterPart5(), { ...SUPPLIED, 'Law rune': n });
        expect([0, 59, 60].map(n => [enough!(laws(n)), waitFor!(laws(n))])).toEqual([
            [true, false],
            [true, false],
            [true, true],
        ]);
        // asked before every phase, a gate on them would stop the block at its first casts
        expect(legNamed('slayer-99').requires).toBeUndefined();
    });
    test('a restart in the teleport loop does not go back to earn or buy runes', () => {
        // what the visit bought from Runecraft 1, `body` trips by casts and `law` trips on
        const bought = runecraftRunes(view(afterPart5()));
        const after = (body: number, law: number) => {
            const xp = body * 4_500 + law * 5_937;
            const w = afterPart5().skill('Runecraft', levelForXp(xp), xp);
            const left = {
                'Law rune': 40 - 3 * body + 23 * law,
                'Water rune': bought - 3 * body - law,
                'Air rune': bought + 3 * LAW_TRIPS - 3 * body - 6 * law,
                'Fire rune': LAW_TRIPS + 6 - law,
            };
            return { w, left };
        };
        for (const leg of ['rc-coins', 'rc-runes']) {
            for (const [body, law] of [
                [1, 0],
                [10, 0],
                [10, 12],
                [10, 24],
                [100, 24],
                [187, 24],
            ] as const) {
                const { w, left } = after(body, law);
                expect([leg, body, law, met(leg, w, left)]).toEqual([leg, body, law, true]);
            }
            // out of Water, as a loop that shared it with the potions ends: bought again
            const { w, left } = after(100, 24);
            expect(met(leg, w, { ...left, 'Water rune': 0 })).toBe(false);
        }
    });
    test('Runecraft XP from own-laws does not pass for the loop: its runes are still bought', () => {
        // c6fresh2 before rc-runes, with the XP own-laws gave when played
        const w = afterPart5().skill('Runecraft', 65, 100_325);
        const held = { 'Law rune': 41, 'Law talisman': 1, 'Water rune': 222, 'Air rune': 181, 'Fire rune': 60 };
        for (const leg of ['rc-coins', 'rc-runes']) expect([leg, met(leg, w, held)]).toEqual([leg, false]);
        // with no Law bought the law trips left make them all, a Fire rune each: 23 of the 24 do not do
        const rest = { 'Law talisman': 1, 'Water rune': 700, 'Air rune': 800 };
        const need = Math.ceil(runecraftRunes(view(w)) / 27);
        expect([need - 1, need].map(n => met('rc-runes', w, { ...rest, 'Fire rune': n }))).toEqual([false, true]);
        // but nobody goes shopping from the middle of a trip
        const mine = w.player({ at: { x: 2907, z: 4836 } }).inv('Rune essence', 24, { id: 1436 });
        expect(met('rc-runes', mine, held)).toBe(true);
    });
    test('a restart anywhere in the ore loop does not go back for natures', () => {
        const start = afterPart5();
        const natures = naturesWanted(view(start));
        const bought = { 'Law rune': 400, 'Water rune': 300, 'Air rune': 1500, 'Fire rune': 150, 'Earth rune': 150 };
        const loop = (casts: number, plates: number, alched: number) =>
            met(
                'guild-runes',
                start
                    .skill('Magic', 66, xpForLevel(66) + casts * 1325 + alched * 1625)
                    .skill('Smithing', 87, xpForLevel(87) + casts * 312.5 + plates * 3125),
                { ...bought, 'Nature rune': natures - casts - alched, 'Iron bar': casts - plates * 5 },
            );
        expect([loop(0, 0, 0), loop(12, 0, 0), loop(25, 0, 0), loop(25, 5, 0), loop(25, 5, 5)]).toEqual(
            Array(5).fill(true),
        );
    });
    test('with too few natures sold, part 6 is left at part 7 and finished at the end of the route', () => {
        const early = ['guild-runes', 'magic-smithing-99'];
        const late = ['guild-natures', 'magic-smithing-rest', 'smithing-furnace'];
        const w = afterPart5();
        const all = [...early, ...late];
        expect(all.map(l => met(l, w))).toEqual([false, false, false, false, false]);
        expect(all.map(l => met(l, w.quests({ death: 'started' })))).toEqual([true, true, false, false, false]);
        const need = naturesRest(view(w));
        expect(met('guild-natures', w, { 'Nature rune': need })).toBe(true);
        expect(met('guild-natures', w, { 'Nature rune': need - 1 })).toBe(false);
        expect(all.every(l => met(l, done()))).toBe(true);
        const order = def.legs.map(l => l.name);
        expect(order.indexOf('guild-natures')).toBeGreaterThan(order.indexOf('body-runecraft-99'));
        expect(def.legs.find(l => l.name === 'magic-smithing-99')!.deadEnds).toEqual(['no-natures', 'no-staff']);
    });
    test('a restart in the Guild store does not go back to earn what the runes bought cost', () => {
        const w = afterPart5().player({ at: { x: 2595, z: 3088, level: 1 } });
        const need = runecraftRunes(view(w));
        const elementals = { 'Water rune': need, 'Air rune': need };
        expect(met('rc-coins', w, { ...elementals, 'Law rune': 470, Coins: 90_000 })).toBe(true);
        expect(met('rc-coins', w, { Coins: 20_000 })).toBe(false);
        // the coins left must also cover the elemental runes not bought yet
        expect(met('rc-coins', w, { 'Law rune': 470, Coins: 10_000 })).toBe(false);
        // the teleports before the first XP
        const air = need + 3 * LAW_TRIPS;
        const all = { 'Water rune': need, 'Air rune': air, 'Fire rune': LAW_TRIPS + 6 };
        expect(met('rc-coins', w, { ...all, 'Law rune': RC_LAWS_SHORT })).toBe(true);
    });
    test('the potions block under way fishes again only with less than a trip of Swordfish', () => {
        expect(met('goutweed-food', afterPart5(), { Swordfish: 9, 'Prayer potion(3)': 9 })).toBe(true);
        // HP enough but fewer fish than the plan's bankNeeds asks for
        expect(met('goutweed-food', afterPart5(), { Shark: 5, 'Prayer potion(3)': 9 })).toBe(false);
        // jungle-potion's Vials are no potion trip yet
        expect(met('goutweed-food', afterPart5(), { Swordfish: 9, 'Vial of water': 20 })).toBe(false);
        // at bare shelves only the herbs of a trip tell: no potion, few Vials
        expect(met('goutweed-food', afterPart5(), { Swordfish: 9, 'Ranarr weed': 5, 'Irit leaf': 4 })).toBe(true);
        expect(met('goutweed-food', afterPart5(), { Swordfish: 9, 'Guam leaf': 3 })).toBe(false);
        expect(met('goutweed-food', afterPart5(), { Tuna: 8, 'Vial of water': 21 })).toBe(false);
    });
    test('the quests are stocked with fish first, and never fished for mid-quest', () => {
        const w = afterPart5().quests({ death: 'done' });
        expect(met('quest-food', w, { Tuna: 22 })).toBe(false);
        expect(met('quest-food', w, { Lobster: 12, Shark: 11 })).toBe(true);
        expect(met('quest-food', afterPart5().quests({ troll: 'started' }))).toBe(true);
        expect(met('quest-food', afterPart5().quests({ troll: 'done' }), { Tuna: 2 })).toBe(false);
        expect(met('quest-food', afterPart5().quests({ troll: 'done', eadgar: 'started' }))).toBe(true);
        const draw = legNamed('troll-stronghold').prep!.find(p => p.name === 'troll-food')!;
        expect(draw.until(view(w.inv('Lobster', 20, { id: 379 })))).toBe(true);
    });
    test('the law runes, the talisman and the quest kit once their work is done', () => {
        const w = at(afterPart5(), 'Runecraft', 99);
        for (const leg of ['rc-coins', 'rc-runes', 'body-talisman', 'body-runecraft-99'])
            expect(met(leg, w)).toBe(true);
        expect(met('plague-kit', afterPart5().quests({ elena: 'started' }))).toBe(true);
        expect(met('read-scroll', afterPart5().quests({ elena: 'done' }))).toBe(true);
        expect(met('read-scroll', afterPart5().quests({ elena: 'done' }).inv('A magic scroll', 1, { id: 1505 }))).toBe(
            false,
        );
    });
    test('a fresh account after part 5 starts part 6 at the pickaxe', () => {
        expect(met('magic-to-66-blast', afterPart5())).toBe(true);
        expect(met('buy-pickaxe', afterPart5())).toBe(false);
    });
});

test('the sword already held still has its pack banked before the Slayer block', () => {
    const [, ...prep] = legNamed('slayer-99').prep!;
    expect(prep.map(p => p.name)).toEqual([
        'bank-pack',
        'fetch-weapon',
        'wield-weapon',
        'wear-head',
        'wear-body',
        'wear-legs',
    ]);
    // the armour part 4 left banked is fetched and worn again
    const armed = afterPart5().inv('Dragon longsword', 1, { id: 1305 });
    expect(prep[1]!.until(view(armed, { 'Mithril platebody': 1 }))).toBe(false);
    expect(prep[1]!.until(view(armed))).toBe(true);
    const held = afterPart5().inv('Dragon longsword', 1, { id: 1305 });
    expect(prep[0]!.until(view(held))).toBe(true);
    expect(prep[0]!.until(view(held.inv('Coins', 5, { id: 995 })))).toBe(false);
    expect(prep[0]!.until(view(held.inv('Swordfish', 3, { id: 373 })))).toBe(false);
});

test('after a food trip in the middle of the block the shield and the gem come back with the weapon', () => {
    const fetch = legNamed('slayer-99').prep!.find(p => p.name === 'fetch-weapon')!;
    const armed = at(afterPart5(), 'Slayer', 94).inv('Dragon dagger', 1, { id: 1215 });
    expect(fetch.until(view(armed, { 'Mirror shield': 1 }))).toBe(false);
    expect(fetch.until(view(armed, { 'Enchanted gem': 1 }))).toBe(false);
    const kit = (fetch.params as { kit: { item: string; optional?: boolean }[] }).kit;
    for (const item of ['Mirror shield', 'Enchanted gem'])
        expect(kit).toContainEqual({ item: `^${item}$`, optional: true });
});

test('the spear the plan leaves in the bank is no reason for a trip on a restart: its next task fetches it', () => {
    const fetch = legNamed('slayer-99').prep!.find(p => p.name === 'fetch-weapon')!;
    const armed = at(afterPart5(), 'Slayer', 94).inv('Dragon dagger', 1, { id: 1215 });
    for (const item of LEFT_BANKED) expect(fetch.until(view(armed, { [item]: 1 }))).toBe(true);
});

test('Death Plateau starts with no more coins than it was written for: its dice stage is read off them', () => {
    const prep = legNamed('death-plateau').prep!.find(p => p.name === 'clear-pack')!;
    const rich = afterPart5().inv('Coins', 57_000, { id: 995 });
    expect(prep.until(view(rich))).toBe(false);
    expect(prep.until(view(afterPart5()))).toBe(true);
    expect(prep.until(view(afterPart5().inv('Tuna', 2, { id: 361 })))).toBe(false);
    expect(prep.until(view(rich.quests({ death: 'started' })))).toBe(true);
});

const arrowsBanked = (iron: number, steel: number, mithril = 0) => ({
    'Iron arrow': iron,
    'Steel arrow': steel,
    'Mithril arrow': mithril,
});
const arrowsNeeded = (ranged: number, banked: Record<string, number>, quests: { druidspirit?: 'started' } = {}) =>
    !met('ghast-arrows', at(afterPart5(), 'Ranged', ranged).quests(quests), banked);

describe('ghast arrows', () => {
    test('Iron below Ranged 50, and Steel or Mithril for the levels after', () => {
        expect(arrowsNeeded(40, arrowsBanked(GHAST_IRON, GHAST_STEEL))).toBe(false);
        expect(arrowsNeeded(40, arrowsBanked(GHAST_IRON - 1, GHAST_STEEL))).toBe(true);
        expect(arrowsNeeded(40, arrowsBanked(GHAST_IRON, GHAST_STEEL - 1))).toBe(true);
        expect(arrowsNeeded(40, arrowsBanked(GHAST_IRON, 450, 150))).toBe(false);
        expect(arrowsNeeded(50, arrowsBanked(0, GHAST_STEEL))).toBe(false);
    });
    test('a restart in Nature Spirit does not shop: the stock plan would bank the quest items', () => {
        expect(arrowsNeeded(40, arrowsBanked(0, 0))).toBe(true);
        expect(arrowsNeeded(40, arrowsBanked(0, 0), { druidspirit: 'started' })).toBe(false);
    });
    test("fletch-arrows' own leave no Steel to buy", () => {
        expect(STEEL_ARROWS).toBe(GHAST_STEEL);
    });
});

describe('guild runes', () => {
    test('only the shortfall is bought, and nothing once it is held', () => {
        const short = Object.fromEntries(
            runesShort(view(afterPart5(), { 'Law rune': 100 }), FIRST_VISIT).map(r => [r.item, r.count]),
        );
        expect(short['Law rune']).toBe(GUILD_LAWS - 100);
        expect(picks(guildIronman, afterPart5(), {})[0]).toBe('to-store');
        expect(picks(guildIronman, afterPart5(), { Coins: 200_000 })[0]).toBe('bank-coins');
    });
    test('in the store with coins it buys', () => {
        const w = afterPart5()
            .inv('Coins', 100_000, { id: 995 })
            .player({ at: { x: 2595, z: 3088, level: 1 } });
        expect(picks(guildIronman, w)[0]).toBe('buy');
    });
    test('one visit: what a short shelf did not sell is left, and the route goes on with enough', () => {
        const w = afterPart5().inv('Coins', 100_000, { id: 995 });
        const visited = { ...view(w, {}), runs: (phase: string) => (phase === 'buy' ? 1 : 0) };
        expect(guildIronman.until!({ ...view(w, {}), runs: () => 0 })).toBe(false);
        expect(guildIronman.until!(visited)).toBe(true);
        const enough = def.legs.find(l => l.name === 'guild-runes')!.enough!;
        // part 7's teleports: it makes the Law runes itself (own-laws), and nothing else buys the Fire runes
        expect(enough(view(w, { 'Fire rune': 100 }))).toBe(true);
        expect(enough(view(w, { 'Law rune': 150, 'Fire rune': 99 }))).toBe(false);
    });
});

describe('stock plans', () => {
    test('slayer-supplies withdraws coins, then buys at the shop, then banks', () => {
        const w = afterPart5();
        expect(picks(slayerSupplies, w, { Coins: 5000 })[0]).toBe('coins');
        const rich = w.inv('Coins', 2000, { id: 995 });
        expect(picks(slayerSupplies, rich)[0]).toBe('buy-rope');
        const bought = rich.inv('Rope', 1, { id: 954 });
        expect(picks(slayerSupplies, bought, { ...SUPPLIED, Rope: 19 })).toContain('stash');
        expect(slayerSupplies.until!(view(w, SUPPLIED))).toBe(true);
    });
    test('nothing banked twice: a banked count is never bought again', () => {
        expect(
            picks(slayerSupplies, afterPart5().inv('Coins', 2000, { id: 995 }), {
                ...BLOCK_RUNES,
                Rope: 20,
                'Ball of wool': 1,
            })[0],
        ).toBe('buy-shantay-pass');
    });
    test('a shop that sold short is not asked again, and the plan ends with what is banked', () => {
        const short = { ...BLOCK_RUNES, Rope: 7, 'Shantay pass': 20, 'Ball of wool': 1 };
        const w = view(afterPart5(), short);
        // 20 Ropes are two trips' worth of pack
        const asked = { ...w, count: (name: string) => (name === 'buy-rope' ? 2 : 0) };
        expect(slayerSupplies.until!({ ...w, runs: () => 0 })).toBe(false);
        expect(slayerSupplies.until!(asked)).toBe(true);
    });
});

describe('guild-runes-ironman', () => {
    test('buys the Law and Fire runes the route stops without before any Nature rune', () => {
        const { params } = guildIronman.phases.find(p => p.name === 'buy')!;
        const { buy } = (params as (v: PlanView) => { buy: { item: string }[] })(
            view(afterPart5().inv('Coins', 47_600, { id: 995 }), {}),
        );
        const order = [...new Set(buy.map(b => b.item))];
        expect(order).toEqual(['Law rune', 'Fire rune', 'Water rune', 'Air rune', 'Nature rune']);
    });
});

describe('death-plateau', () => {
    test('takes what bread is banked, and the baker is asked for the rest only', () => {
        const w = afterPart5();
        expect(picks(deathPlateau, w, { Bread: 10 })).toContain('banked-bread');
        expect(picks(deathPlateau, w, { Bread: 3 })).toContain('banked-bread');
        expect(picks(deathPlateau, w, {})).not.toContain('banked-bread');
        const { params } = deathPlateau.phases.find(p => p.name === 'buy-bread')!;
        expect((params as (v: PlanView) => unknown)(view(w.inv('Bread', 3)))).toMatchObject({
            buy: [{ item: 'Bread', count: 7, minCount: 1 }],
        });
        const without = deathPlateau.phases.find(p => p.name === 'buy-bread')!;
        expect(without.onFail).toBe('continue');
        expect(without.counts!({ status: 'failed' } as never, view(w))).toEqual(['no-bread']);
    });
    test('the banked bread is taken before the walk north, from the bank the supplies came from', () => {
        const names = picks(deathPlateau, afterPart5(), { Bread: 10 });
        expect(names.indexOf('banked-bread')).toBeLessThan(names.indexOf('to-denulth'));
    });
});

describe('gathering plans', () => {
    test('body-talisman banks without food and kills guards with it', () => {
        expect(picks(bodyTalisman, afterPart5())[0]).toBe('bank');
        const armed = afterPart5().equipment({ name: 'Dragon dagger', id: 1215 });
        expect(picks(bodyTalisman, armed.inv('Tuna', 8, { id: 361 }))[0]).toBe('guards');
        const guards = bodyTalisman.phases.find(p => p.name === 'guards')!.params as (v: PlanView) => object;
        const pious = view(armed.skill('Prayer', 60));
        expect(guards(pious)).toMatchObject({ flick: 'Ultimate Strength' });
        const spent = { ...pious.state, prayers: { ...pious.state.prayers, prayerPoints: 0 } };
        expect(guards({ ...pious, state: spent })).not.toHaveProperty('flick');
    });
    test('body-talisman takes one banked melee weapon when a staff or nothing is left worn, food held or not', () => {
        const bare = afterPart5().inv('Tuna', 8, { id: 361 });
        expect(picks(bodyTalisman, bare)[0]).toBe('bank');
        const worn = bare.equipment({ name: 'Staff of fire', id: 1387 });
        expect(picks(bodyTalisman, worn)[0]).toBe('bank');
        const { params } = bodyTalisman.phases[0]!;
        const p = (typeof params === 'function' ? params(view(worn)) : params) as {
            withdraw: unknown[];
        };
        const weapon = p.withdraw.find(isIntent)!;
        const w = view(worn, { [MELEE_WEAPON.name]: 1, 'Mithril scimitar': 1 });
        expect(toTake(weapon, w)).toBe(MELEE_WEAPON.name);
        expect(picks(bodyTalisman, worn.inv('Dragon longsword', 1, { id: 1305 }))[0]).toBe('guards');
    });
    test('plague-kit fetches first, then shops for what is short', () => {
        expect(picks(plagueKit, afterPart5())[0]).toBe('fetch');
        const paid = afterPart5().inv('Coins', 500, { id: 995 });
        expect(picks(plagueKit, paid)).toEqual(expect.arrayContaining(['buckets', 'groceries', 'rope', 'snape']));
    });
});
