// The ghast-prayer plan's legs: hunting, the walk to the Canifis bank and the bank visit.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import { shortBankNeeds } from '../../lib/plan/kit';
import { against, STRONG } from '../../plans/lib/weapon';
import plan, {
    BRONZE,
    FOOD_HELD,
    FOODS,
    IRON,
    MAGIC_BOW,
    MITHRIL,
    STARTER_BOW,
    STEEL,
    SWORD,
} from '../../plans/ghast-prayer';
import { PLANT_SLOTS } from '../../tasks/ghasts';
import { world } from '../world';

const SWAMP = { x: 3462, z: 3382 };
const BANK = { x: 3512, z: 3480 };

/** A view with only what the plan reads. `items` are held, `banked` is what the bank is known to hold. */
function view({
    at = SWAMP,
    free = 20,
    herbs = 0,
    food = { Shark: FOOD_HELD } as Record<string, number>,
    level = 60,
    ranged = 99,
    items = [SWORD] as string[],
    banked = {} as Record<string, number>,
    quests = ['druidspirit', 'zanaris'],
} = {}): PlanView {
    return {
        free,
        floor: 0,
        x: at.x,
        z: at.z,
        state: {
            player: { worldX: at.x, worldZ: at.z, level: 0 },
            inventory: Array.from({ length: 28 - free }, (_, i) => ({ id: 199, name: i < herbs ? 'Herb' : 'Junk' })),
        },
        inv: (name: string) => ({ Herb: herbs, ...food })[name] ?? 0,
        held: (re: RegExp | string) => items.filter(i => (typeof re === 'string' ? i === re : re.test(i))).length,
        bank: (name: string) => banked[name],
        level: (skill: string) => (skill === 'Ranged' ? ranged : level),
        questDone: (id: string) => quests.includes(id),
    } as unknown as PlanView;
}

const picked = (v: PlanView) => plan.phases.find(p => p.when?.(v) ?? true)?.name;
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
        expect(picked(view({ at: BANK, free: PLANT_SLOTS, herbs: 18 }))).toBe('bank-dragon');
    });

    test("a pack with no room for a refill's plants is a bank trip, whatever fills it", () => {
        expect(picked(view({ free: 3 }))).toBe('hunt');
        expect(picked(view({ free: 2 }))).toBe('to-bank');
        expect(picked(view({ at: BANK, free: 0 }))).toBe('bank-dragon');
    });

    test('the bank visit deposits the food too and takes FOOD_HELD', () => {
        const banks = plan.phases.filter(q => q.name.startsWith('bank-'));
        expect(banks).toHaveLength(7);
        const fillTo = { items: FOODS, count: FOOD_HELD };
        for (const p of banks) {
            const { depositAllExcept, withdraw } = p.params as { depositAllExcept: string[]; withdraw: unknown[] };
            expect(FOODS.filter(f => depositAllExcept.includes(f))).toEqual([]);
            // Best first, one shared total.
            expect(withdraw.slice(0, 3)).toEqual(FOODS.map(item => ({ item, count: FOOD_HELD, upTo: true, fillTo })));
        }
    });

    test('needs Lost City and Attack 60 for the Dragon longsword', () => {
        expect(unmet(view())).toEqual([]);
        expect(unmet(view({ quests: ['druidspirit'] }))).toEqual(['Lost City done']);
        expect(unmet(view({ level: 59 }))).toEqual(['Attack 60+']);
    });

    test('out of arrows with none banked walks to the bank and ends the plan there', () => {
        const spent = { ranged: 40, items: [STARTER_BOW], banked: { [IRON]: 0, [BRONZE]: 0, [STARTER_BOW]: 0 } };
        expect(unmet(view(spent))).toEqual([]);
        expect(picked(view(spent))).toBe('to-bank');
        expect(unmet(view({ ...spent, at: BANK }))).toEqual([expect.stringContaining(BRONZE)]);
        // A bank not seen yet may hold them: the visit goes ahead.
        expect(unmet(view({ ...spent, at: BANK, banked: {} }))).toEqual([]);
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

    test('out of food is a bank trip', () => {
        expect(picked(view({ food: {} }))).toBe('to-bank');
    });

    test('Swordfish or Tuna are food: hunted on, and a bank of only those is accepted', () => {
        for (const fish of ['Swordfish', 'Tuna']) {
            expect(picked(view({ food: { [fish]: 1 } }))).toBe('hunt');
            const at = view({ at: BANK, food: {}, banked: { Shark: 0, Swordfish: 0, Tuna: 0, [fish]: 95 } });
            expect(unmet(at)).toEqual([]);
            expect(picked(at)).toBe('bank-dragon');
        }
    });

    test('no food held or banked ends at the bank, saying so', () => {
        const none = { food: {}, banked: { Shark: 0, Swordfish: 0, Tuna: 0 } };
        expect(unmet(view(none))).toEqual([]);
        expect(picked(view(none))).toBe('to-bank');
        expect(unmet(view({ ...none, at: BANK }))).toEqual(['food held or banked (Shark, Swordfish, Tuna)']);
    });

    test('each arrow gone passes the bow to the next: Steel, Mithril, Iron, Bronze', () => {
        const at = { at: BANK, ranged: 70, items: [MAGIC_BOW] };
        const bank = { [STEEL]: 550, [MITHRIL]: 159, [IRON]: 85, [BRONZE]: 25 };
        const spent: Record<string, number> = {};
        for (const [arrow, suffix] of [
            [STEEL, ''],
            [MITHRIL, '-mithril'],
            [IRON, '-iron'],
            [BRONZE, '-bronze'],
        ] as const) {
            const banked = { ...bank, ...spent };
            expect(picked(view({ ...at, banked }))).toBe(`bank-magic${suffix}`);
            expect(unmet(view({ ...at, banked }))).toEqual([]);
            expect(picked(view({ ...at, at: SWAMP, items: [MAGIC_BOW, arrow], banked }))).toBe(`hunt-bow${suffix}`);
            spent[arrow] = 0;
        }
        // Steel still banked comes first, whatever else is held.
        expect(picked(view({ ...at, items: [MAGIC_BOW, IRON], banked: { [STEEL]: 550 } }))).toBe('bank-magic');
    });

    test('below 50 the Shortbow goes on with Bronze once the Iron is gone, never with Steel or Mithril', () => {
        const banked = { [IRON]: 0, [BRONZE]: 25, [STEEL]: 600, [MITHRIL]: 159 };
        const at = { at: BANK, ranged: 45, items: [STARTER_BOW], banked };
        expect(picked(view(at))).toBe('bank-shortbow-bronze');
        expect(unmet(view(at))).toEqual([]);
        expect(picked(view({ ...at, at: SWAMP, items: [STARTER_BOW, BRONZE] }))).toBe('hunt-starter-bronze');
    });

    test('a Steel hunt is left to pick its arrows up: only a change of weapon stops it', () => {
        const spent = view({ ranged: 70, items: [MAGIC_BOW], banked: { [STEEL]: 0 } });
        const steel = plan.phases.find(p => p.name === 'hunt-bow')!;
        expect(steel.until?.(spent)).toBe(false);
        expect(steel.until?.(view({ ranged: 99 }))).toBe(true);
    });

    test('every arrow gone ends at the bank, saying what was looked for', () => {
        const spent = { ranged: 70, items: [MAGIC_BOW], banked: { [STEEL]: 0, [MITHRIL]: 0, [IRON]: 0, [BRONZE]: 0 } };
        expect(picked(view(spent))).toBe('to-bank');
        expect(unmet(view({ ...spent, at: BANK }))).toEqual([expect.stringContaining('Lowe in Varrock sells arrows')]);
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
        expect(picked(view({ ranged: 40, items }))).toBe('hunt-starter');
        expect(picked(view({ ranged: 50, items }))).toBe('hunt-bow');
        expect(picked(view({ ranged: 99, items: [...items, SWORD] }))).toBe('hunt');
    });

    test('from Ranged 50 the Magic shortbow is required, the Shortbow no longer', () => {
        const at = { at: BANK, ranged: 70, items: [STARTER_BOW, IRON], banked: { [MAGIC_BOW]: 0 } };
        expect(picked(view(at))).toBe('bank-magic');
        expect(unmet(view(at))).toEqual([expect.stringContaining(MAGIC_BOW)]);
        expect(unmet(view({ at: BANK, ranged: 99, items: [SWORD], banked: { [STARTER_BOW]: 0 } }))).toEqual([]);
    });

    test('a weapon or arrows the bank may hold are a bank trip', () => {
        expect(picked(view({ ranged: 99, items: [MAGIC_BOW] }))).toBe('to-bank');
        expect(picked(view({ ranged: 60, items: [MAGIC_BOW], banked: { [MAGIC_BOW]: 0 } }))).toBe('to-bank');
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
