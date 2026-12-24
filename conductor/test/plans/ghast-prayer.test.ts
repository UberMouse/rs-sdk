// The ghast-prayer plan's legs: hunting, the walk to the Canifis bank and the bank visit.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { shortBankNeeds } from '../../lib/plan/kit';
import { against, STRONG } from '../../plans/lib/weapon';
import { type Fill, type ItemSpec, pattern, toFill } from '../../lib/intents';
import { MELEE_WEAPON } from '../../plans/lib/ironman';
import { xpForLevel } from '../../lib/xp';
import plan, { ARROWS_HELD, canHunt, foodHeld, west } from '../../plans/ghast-prayer';
import { MAGIC_SHORTBOW as MAGIC_BOW } from '../../plans/lib/named';
import { PLANT_SLOTS } from '../../tasks/ghasts';
import { world } from '../world';

const SWAMP = { x: 3462, z: 3382 };
const BANK = { x: 3512, z: 3480 };
const SWORD = MELEE_WEAPON.name;
const STARTER_BOW = 'Shortbow';
const [BRONZE, IRON, STEEL, MITHRIL] = ['Bronze arrow', 'Iron arrow', 'Steel arrow', 'Mithril arrow'] as const;
/** A trip's fish with nothing on the body. */
const BARE = 8;
/** A bank seen, and what it holds. */
const SEEN = { Coins: 1 };

/** A view with only what the plan reads. `items` are held, `banked` is what the bank is known to hold. */
function view({
    at = SWAMP,
    free = 20,
    herbs = 0,
    food = { Shark: BARE } as Record<string, number>,
    level = 60,
    ranged = 99,
    items = [SWORD] as string[],
    banked = undefined as Record<string, number> | undefined,
    worn = [] as string[],
    quests = ['druidspirit', 'zanaris'],
} = {}): PlanView {
    const able = {
        level: (skill: string) => (skill.toLowerCase() === 'ranged' ? ranged : level),
        questDone: (id: string) => quests.includes(id),
    };
    const sum = (of: Record<string, number>, item: ItemSpec) =>
        Object.entries(of).reduce((n, [name, count]) => n + (pattern(item, able).test(name) ? count : 0), 0);
    return {
        free,
        floor: 0,
        x: at.x,
        z: at.z,
        state: {
            player: { worldX: at.x, worldZ: at.z, level: 0 },
            skills: [
                { name: 'Ranged', baseLevel: ranged, experience: xpForLevel(ranged) },
                { name: 'Prayer', baseLevel: level, experience: xpForLevel(level) },
            ],
            inventory: Array.from({ length: 28 - free }, (_, i) => ({ id: 199, name: i < herbs ? 'Herb' : 'Junk' })),
        },
        inv: (item: ItemSpec) => sum({ Herb: herbs, ...food }, item),
        held: (item: ItemSpec) => [...items, ...worn].filter(i => pattern(item, able).test(i)).length + sum(food, item),
        worn: (item: ItemSpec) => worn.filter(i => pattern(item, able).test(i)).length,
        bank: (item: ItemSpec) => banked && sum(banked, item),
        coins: 0,
        purse: { need: 0, keep: 0 },
        lastFailed: () => false,
        lastDone: () => false,
        ...able,
    } as unknown as PlanView;
}

const picked = (v: PlanView) => plan.phases.find(p => p.when?.(v) ?? true)?.name;
/** What the bank visit keeps and takes. */
const visit = (v: PlanView) => {
    const { params } = plan.phases.find(p => p.name === 'restock')!;
    const p = (params as (v: PlanView) => { depositAllExcept: unknown[]; withdraw: unknown[] })(v);
    const fills = p.withdraw.filter((w): w is Fill => typeof w === 'object' && w !== null && 'fill' in w);
    return { ...p, takes: fills.flatMap(f => toFill(f, v)) };
};
const huntParams = (v: PlanView) => {
    const { params } = plan.phases.find(p => p.name === picked(v))!;
    return (params as (v: PlanView) => { weapon: string; ammo?: string })(v);
};
const arrows = (v: PlanView) => visit(v).takes.filter(t => t.item.endsWith('arrow'));
/** The food a visit packs from that bank, by kind; each line of it counts what the ones before took. */
const packed = (banked: Record<string, number>) => {
    const { depositAllExcept, takes } = visit(view({ food: {}, banked }));
    expect(depositAllExcept).toHaveLength(3);
    return Object.fromEntries((takes as { item: string; count: number }[]).toReversed().map(t => [t.item, t.count]));
};
const unmet = (v: PlanView) =>
    Object.entries(plan.requires ?? {})
        .filter(([, holds]) => !holds(v))
        .map(([need]) => need);

describe('ghast-prayer', () => {
    test('above Ranged 99 the longsword or the poisoned dagger serves as well as the plain dagger', () => {
        for (const weapon of ['Dragon longsword', 'Dragon dagger(p)', 'Dragon dagger']) {
            const v = view({ items: [weapon] });
            expect(picked(v)).toBe('hunt');
            const hunt = plan.phases.find(p => p.name === 'hunt')!.params;
            expect((typeof hunt === 'function' ? hunt(v) : hunt).weapon).toBe(weapon);
            expect(unmet(v)).toEqual([]);
        }
    });

    test('hunts with room in the pack and food held', () => {
        expect(picked(view())).toBe('hunt');
    });

    test('walks to the bank when the Herbs fill the pack, and banks there', () => {
        expect(picked(view({ free: PLANT_SLOTS, herbs: 18 }))).toBe('to-bank');
        expect(picked(view({ at: BANK, free: PLANT_SLOTS, herbs: 18 }))).toBe('restock');
    });

    test("a pack with no room for a refill's plants is a bank trip, whatever fills it", () => {
        expect(picked(view({ free: 3 }))).toBe('hunt');
        expect(picked(view({ free: 2 }))).toBe('to-bank');
        expect(picked(view({ at: BANK, free: 0 }))).toBe('restock');
    });

    test("the bank visit deposits the food too and takes a trip's, the best first and Sharks last: a death keeps the sickle", () => {
        expect(packed({ Tuna: 50, Swordfish: 4 })).toEqual({ Swordfish: 4, Tuna: BARE - 4 });
        expect(packed({ Tuna: 2, Swordfish: 4, Shark: 50 })).toEqual({ Swordfish: 4, Tuna: 2, Shark: BARE });
        expect(packed({ Shark: 50 })).toEqual({ Shark: BARE });
    });

    test('can hunt with all of its kit held or known to be banked, and not on an unread bank', () => {
        const kit = { 'Druid pouch': 19, 'Silver sickle(b)': 1, [SWORD]: 1 };
        const bare = { items: [], food: {} };
        expect(canHunt(view({ ...bare, banked: kit }))).toBe(true);
        expect(canHunt(view({ items: ['Druid pouch', 'Silver sickle(b)', SWORD] }))).toBe(true);
        expect(canHunt(view(bare))).toBe(false);
        for (const missing of Object.keys(kit))
            expect(canHunt(view({ ...bare, banked: { ...kit, [missing]: 0 } }))).toBe(false);
        expect(canHunt(view({ ...bare, banked: kit, quests: ['druidspirit'] }))).toBe(false);
        expect(canHunt(view({ ...bare, banked: kit, level: 59 }))).toBe(false);
    });

    test('needs Lost City and Attack 60 for the Dragon longsword', () => {
        expect(unmet(view())).toEqual([]);
        expect(unmet(view({ quests: ['druidspirit'] }))).toEqual(['Lost City done']);
        expect(unmet(view({ level: 59 }))).toEqual(['Attack 60+']);
    });

    test('out of arrows with none banked walks to the bank and ends the plan there', () => {
        const spent = { ranged: 40, items: [STARTER_BOW], banked: SEEN };
        expect(unmet(view(spent))).toEqual([]);
        expect(picked(view(spent))).toBe('to-bank');
        expect(unmet(view({ ...spent, at: BANK }))).toEqual([expect.stringContaining('arrows it shoots')]);
        // A bank not seen yet may hold them: the visit goes ahead.
        expect(unmet(view({ ...spent, at: BANK, banked: undefined }))).toEqual([]);
    });

    test('out of fish with none banked it walks to the bank and ends no-fish there', () => {
        const none = { food: {}, banked: { Kebab: 50 } };
        expect(picked(view(none))).toBe('to-bank');
        expect(plan.deadEnds!['no-fish']!(view(none))).toBe(false);
        const there = view({ ...none, at: BANK });
        expect(unmet(there)).toEqual([expect.stringContaining('food healing 10 or more')]);
        expect(plan.deadEnds!['no-fish']!(there)).toBe(true);
        expect(plan.deadEnds!['no-fish']!(view({ ...none, at: BANK, banked: { Tuna: 1 } }))).toBe(false);
    });

    test('west of the Salve, where a death leaves it, goes back by the holy barrier', () => {
        for (const at of [
            { x: 3222, z: 3218 },
            { x: 3373, z: 3378 },
            { x: 3423, z: 3478 },
        ])
            expect(picked(view({ at }))).toBe('to-barrier');
        expect(picked(view({ at: { x: 3440, z: 9887 } }))).toBe('barrier');
        // out of the barrier, and at the bloom spot in the swamp
        expect(picked(view({ at: { x: 3423, z: 3485 } }))).toBe('hunt');
        expect(picked(view({ at: { x: 3406, z: 3390 } }))).toBe('hunt');
    });

    test('a dungeon of the mainland is west of the Salve too, and one in Morytania is not', () => {
        // Taverley dungeon, the Edgeville dungeon, the Varrock sewers, Zanaris
        for (const [x, z] of [
            [2884, 9798],
            [3097, 9868],
            [3237, 9858],
            [2412, 4434],
        ] as const) {
            const at = { x, z };
            expect(west(view({ at }))).toBe(true);
            expect(picked(view({ at, food: {} }))).toBe('to-barrier');
        }
        // the grotto in the swamp, the cave under Fenkenstrain's castle, the Shade catacombs
        for (const [x, z] of [
            [3442, 9738],
            [3504, 9970],
            [3492, 9720],
        ] as const) {
            const at = { x, z };
            expect(west(view({ at }))).toBe(false);
            expect(picked(view({ at, food: {} }))).toBe('to-bank');
        }
        // the barrier's own dungeon goes through it
        expect(west(view({ at: { x: 3405, z: 9895 } }))).toBe(false);
        expect(picked(view({ at: { x: 3405, z: 9895 }, food: {} }))).toBe('barrier');
    });

    test('out of food is a bank trip', () => {
        expect(picked(view({ food: {} }))).toBe('to-bank');
    });

    test('Swordfish or Tuna are food: hunted on, and a bank of only those is accepted', () => {
        for (const fish of ['Swordfish', 'Tuna']) {
            expect(picked(view({ food: { [fish]: 1 } }))).toBe('hunt');
            const at = view({ at: BANK, food: {}, banked: { [fish]: 95 } });
            expect(unmet(at)).toEqual([]);
            expect(picked(at)).toBe('restock');
        }
    });

    test('no food held or banked ends at the bank, saying so', () => {
        const none = { food: {}, banked: SEEN };
        expect(unmet(view(none))).toEqual([]);
        expect(picked(view(none))).toBe('to-bank');
        expect(unmet(view({ ...none, at: BANK }))).toEqual(['food healing 10 or more held or banked']);
    });

    test('the bank gives the best arrows the bow shoots, made up with the next best', () => {
        const banked = { [STEEL]: 550, [MITHRIL]: 159, [IRON]: 85, [BRONZE]: 25, 'Rune arrow': 0 };
        const at = { at: BANK, ranged: 70, items: [MAGIC_BOW], banked };
        expect(picked(view(at))).toBe('restock');
        expect(arrows(view(at))).toEqual([
            { item: MITHRIL, count: 159 },
            { item: STEEL, count: ARROWS_HELD - 159 },
        ]);
        // those of the bow before, still worn, are none of them
        expect(arrows(view({ ...at, worn: [IRON] })).reduce((n, t) => n + t.count, 0)).toBe(ARROWS_HELD);
        // a Shortbow shoots nothing over Iron
        const below = view({ ...at, ranged: 45, items: [STARTER_BOW] });
        expect(arrows(below).map(t => t.item)).toEqual([IRON, BRONZE]);
        expect(unmet(below)).toEqual([]);
    });

    test('each kind of arrow gone, the next hunt shoots the best that is left, with no trip', () => {
        const items: string[] = [MAGIC_BOW, BRONZE, IRON, STEEL, MITHRIL];
        for (const ammo of [MITHRIL, STEEL, IRON, BRONZE]) {
            const v = view({ ranged: 70, items, banked: { [MITHRIL]: 100 } });
            expect(picked(v)).toBe('hunt-bow');
            expect(huntParams(v)).toMatchObject({ weapon: MAGIC_BOW, ammo });
            items.splice(items.indexOf(ammo), 1);
        }
        expect(picked(view({ ranged: 70, items, banked: { [MITHRIL]: 100 } }))).toBe('to-bank');
    });

    test('a hunt is left to pick its arrows up: only a better bow or Ranged 99 stops it', () => {
        const hunt = plan.phases.find(p => p.name === 'hunt-bow')!;
        expect(hunt.until?.(view({ ranged: 70, items: [MAGIC_BOW], banked: SEEN }))).toBe(false);
        expect(hunt.until?.(view({ ranged: 50, items: [STARTER_BOW], banked: { [MAGIC_BOW]: 1 } }))).toBe(true);
        expect(hunt.until?.(view({ ranged: 49, items: [STARTER_BOW], banked: { [MAGIC_BOW]: 1 } }))).toBe(false);
        expect(hunt.until?.(view({ ranged: 99 }))).toBe(true);
    });

    test('every arrow gone ends at the bank, saying what was looked for', () => {
        const spent = { ranged: 70, items: [MAGIC_BOW], banked: SEEN };
        expect(picked(view(spent))).toBe('to-bank');
        expect(unmet(view({ ...spent, at: BANK }))).toEqual([expect.stringContaining('or the coins for them at Lowe')]);
    });

    test('six fish banked are enough to start, though a trip takes eight', () => {
        const state = world().skill('Attack', 85).skill('Strength', 85).quests({ zanaris: 'done' }).build();
        const short = (fish: number) =>
            shortBankNeeds(
                state,
                new Map([
                    ['Tuna', fish],
                    [SWORD, 1],
                    [MAGIC_BOW, 1],
                ]),
                plan.bankNeeds!,
            ).filter(line => !line.includes('arrows'));
        expect(short(6)).toEqual([]);
        expect(short(5)).toHaveLength(1);
        expect(packed({ Tuna: 50 })).toEqual({ Tuna: BARE });
        expect(packed({ Tuna: 7 })).toEqual({ Tuna: 7 });
    });

    test('in body armour a trip takes six fish: the Herbs fill the pack before more are eaten', () => {
        expect(foodHeld(view({ worn: ['Amulet of power', 'Mirror shield'] }))).toBe(BARE);
        expect(foodHeld(view({ worn: ['Mithril platebody'] }))).toBe(6);
    });

    test('550 Steel and 500 Iron arrows are enough to start', () => {
        const state = world().skill('Attack', 85).skill('Strength', 85).quests({ zanaris: 'done' }).build();
        const bank = new Map([
            ['Swordfish', 95],
            ['Tuna', 159],
            [SWORD, 1],
            [MAGIC_BOW, 1],
            [STEEL, 550],
            [IRON, 500],
        ]);
        expect(shortBankNeeds(state, bank, plan.bankNeeds!)).toEqual([]);
        bank.delete(IRON);
        expect(shortBankNeeds(state, bank, plan.bankNeeds!)).toEqual([expect.stringContaining('600 arrows')]);
    });

    test('ends at Prayer 99', () => {
        expect(plan.until?.(view({ level: 98 }))).toBe(false);
        expect(plan.until?.(view({ level: 99 }))).toBe(true);
    });

    test('below Ranged 99 the kills are by bow: the Shortbow to 50, then the Magic shortbow', () => {
        const items = [STARTER_BOW, IRON, MAGIC_BOW, STEEL];
        expect(huntParams(view({ ranged: 40, items }))).toMatchObject({ weapon: STARTER_BOW, ammo: IRON });
        expect(huntParams(view({ ranged: 50, items }))).toMatchObject({ weapon: MAGIC_BOW, ammo: STEEL });
        expect(picked(view({ ranged: 99, items: [...items, SWORD] }))).toBe('hunt');
    });

    test('a weapon or arrows the bank may hold are a bank trip', () => {
        expect(picked(view({ ranged: 99, items: [MAGIC_BOW] }))).toBe('to-bank');
        expect(picked(view({ ranged: 60, items: [MAGIC_BOW], banked: SEEN }))).toBe('to-bank');
        expect(picked(view({ ranged: 60, items: [MAGIC_BOW], banked: { [STEEL]: 900, [MAGIC_BOW]: 1 } }))).toBe(
            'to-bank',
        );
    });

    test('the declared needs are checked only for a start without the bow and arrows below Ranged 99', () => {
        expect(plan.needsUnless?.(view({ ranged: 40, items: [STARTER_BOW, IRON] }))).toBe(false);
        expect(plan.needsUnless?.(view({ ranged: 70, items: [MAGIC_BOW, STEEL] }))).toBe(true);
        expect(plan.needsUnless?.(view({ ranged: 70, items: [MAGIC_BOW, IRON] }))).toBe(true);
        expect(plan.needsUnless?.(view({ ranged: 99, items: [] }))).toBe(true);
    });
});

const atLevel = (level: number) => ({ level: () => level }) as unknown as PlanView;

describe('ghast-ranged', () => {
    test('ends at Ranged 99 and asks the bank for no sword', async () => {
        const ranged = (await import('../../plans/ghast-ranged')).default;
        expect(ranged.until!(atLevel(98))).toBe(false);
        expect(ranged.until!(atLevel(99))).toBe(true);
        expect(ranged.bankNeeds!.map(n => n.item)).not.toContain(SWORD);
        expect(plan.bankNeeds!.map(n => n.item)).toContainEqual(against('ghast_vis', { where: STRONG }));
    });
});
