// The Edgeville dungeon herblore plan with every stocked potion, and the supplies plan that banks Limpwurt and Snape grass.
import { describe, expect, test } from 'bun:test';
import { invalidParams, type PlanView } from '../../lib/plan';
import full from '../../plans/herblore-edgeville-full';
import supplies from '../../plans/herblore-supplies';

interface Opts {
    inv?: Record<string, number>;
    bank?: Record<string, number>;
    x?: number;
    z?: number;
    free?: number;
    last?: string;
    inCombat?: boolean;
    herblore?: number;
    worn?: string[];
    /** Obj id of the grimy herbs held (default guam, 199). */
    grimy?: number;
    lastStatus?: 'done' | 'failed';
    eggFails?: number;
}
const EGGS = "Red spiders' eggs";
const view = ({
    inv = {},
    bank = {},
    x = 3094,
    z = 3491,
    free = 23,
    last,
    inCombat = false,
    herblore = 61,
    worn = [],
    grimy = 199,
    lastStatus = 'done',
    eggFails = 0,
}: Opts): PlanView =>
    ({
        state: {
            player: { worldX: x, worldZ: z, level: 0, combatLevel: 125, combat: { inCombat } },
            inventory: Object.entries(inv).map(([name, count]) => ({ name, count, id: name === 'Herb' ? grimy : 1 })),
            equipment: worn.map(name => ({ name })),
        },
        inv: (n: string) => inv[n] ?? 0,
        bank: (n: string) => bank[n],
        level: () => herblore,
        free,
        z,
        x,
        runs: () => 1,
        count: (n: string) => (n === 'eggs-failed' ? eggFails : 0),
        within: (a: { x: number; z: number; radius?: number }) =>
            Math.max(Math.abs(a.x - x), Math.abs(a.z - z)) <= (a.radius ?? 0),
        last: last ? { phase: last, status: lastStatus, reason: '' } : null,
        lastFailed: (...n: string[]) => !!last && lastStatus !== 'done' && (n.length === 0 || n.includes(last)),
    }) as unknown as PlanView;
const names = (plan: typeof full, v: PlanView) => plan.phases.filter(p => !p.when || p.when(v)).map(p => p.name);
const first = (plan: typeof full, v: PlanView) => names(plan, v)[0];
const stocked = { 'Vial of water': 30, 'Eye of newt': 30 };
const pack = { Swordfish: 4 };

describe('herblore-edgeville-full: the batches', () => {
    test('the group with the most potions to make is withdrawn first', () => {
        const bank = { Kwuarm: 5, 'Limpwurt root': 5, Avantoe: 14, 'Snape grass': 14, 'Guam leaf': 8, ...stocked };
        expect(first(full, view({ inv: pack, bank }))).toBe('batch-snape');
    });

    test('a group needs its secondary banked: leaves without one are left', () => {
        const bank = { Kwuarm: 40, Ranarr: 9, 'Guam leaf': 30, ...stocked };
        expect(first(full, view({ inv: pack, bank }))).toBe('batch-newt');
    });

    test('Eye of newt is bought, so Irit and Guam leaves count without any banked', () => {
        const bank = { 'Irit leaf': 30, 'Vial of water': 30, 'Eye of newt': 30 };
        expect(first(full, view({ inv: pack, bank }))).toBe('batch-newt');
    });

    test('fewer than 3 potions to make is not a batch', () => {
        expect(names(full, view({ inv: pack, bank: { Kwuarm: 2, 'Limpwurt root': 9, ...stocked } }))).not.toContain(
            'batch-limpwurt',
        );
    });

    test('with too few Vials of water banked it shops before withdrawing', () => {
        const bank = { Kwuarm: 30, 'Limpwurt root': 30, 'Vial of water': 3 };
        expect(first(full, view({ inv: { Swordfish: 4, Coins: 400 }, bank, free: 28 }))).toBe('buy');
    });

    test('a pack holding leaves with their secondary and Vials of water brews', () => {
        expect(first(full, view({ inv: { Tarromin: 3, 'Limpwurt root': 3, 'Vial of water': 3 } }))).toBe('brew');
        expect(first(full, view({ inv: { Ranarr: 3, 'Snape grass': 3, 'Vial of water': 3 } }))).not.toBe('brew');
        expect(first(full, view({ inv: { 'Ranarr weed': 3, 'Snape grass': 3 } }))).not.toBe('brew');
        expect(first(full, view({ inv: { Tarromin: 3, 'Snape grass': 3, 'Vial of water': 3 } }))).not.toBe('brew');
    });

    test("a batch shares 9 leaves between a group's herbs, with 9 Vials and 9 secondaries: 27 slots", () => {
        const batches = full.phases.filter(ph => ph.name.startsWith('batch-'));
        expect(batches.map(ph => ph.name)).toEqual(['batch-limpwurt', 'batch-snape', 'batch-newt', 'batch-eggs']);
        for (const ph of batches) {
            const params = (
                ph.params as (v: PlanView) => { withdraw: { count: number; fillTo?: { count: number } }[] }
            )(view({ herblore: 99 }));
            const w = params.withdraw;
            const leaves = w.slice(0, -2);
            expect(leaves.every(i => i.count === 9)).toBe(true);
            expect(leaves.slice(1).every(i => i.fillTo?.count === 9)).toBe(true);
            expect(w.slice(-2).map(i => i.count)).toEqual([9, 9]);
        }
    });
});

describe('herblore-edgeville-full: the eggs and the druids', () => {
    const below = { z: 9936, x: 3110, inv: pack };
    test('arriving at the druids with few eggs banked takes eggs first, then walks back', () => {
        expect(first(full, view({ ...below, last: 'to-druids', bank: { [EGGS]: 2 } }))).toBe('eggs');
        expect(first(full, view({ ...below, last: 'eggs', bank: { [EGGS]: 2 } }))).toBe('from-eggs');
        expect(first(full, view({ ...below, last: 'from-eggs', bank: { [EGGS]: 2 } }))).toBe('fight');
    });

    test('with enough eggs it goes straight to the druids, and banks when the pack is full', () => {
        expect(first(full, view({ ...below, last: 'to-druids', bank: { [EGGS]: 9 } }))).toBe('fight');
        expect(first(full, view({ ...below, free: 1 }))).toBe('to-bank');
    });

    test('a pack of 8 Swordfish does not send the bot to the bank twice in a row', () => {
        expect(names(full, view({ inv: { Swordfish: 8 }, free: 20, last: 'bank' }))).not.toContain('bank');
    });

    test('the food and the Coins kit held do not send the bot to the bank again after it banked', () => {
        expect(names(full, view({ inv: { Swordfish: 4, Coins: 332 }, free: 23, last: 'bank' }))).toEqual(['to-druids']);
    });

    test('it ends at Herblore 99', () => {
        expect(full.until!(view({ herblore: 98 }))).toBe(false);
        expect(full.until!(view({ herblore: 99 }))).toBe(true);
    });
});

const ok = (v: PlanView) => Object.values(full.requires!).every(p => p(v));

describe('herblore-edgeville-full: the Herblore level', () => {
    const bank = {
        'Ranarr weed': 20,
        'Snape grass': 20,
        Avantoe: 20,
        'Irit leaf': 20,
        Kwuarm: 20,
        'Limpwurt root': 20,
        ...stocked,
    };
    test('at 28 only the leaves whose potion is makeable count: Ranarr (Prayer 38) and the rest wait', () => {
        // Limpwurt without Tarromin or Kwuarm 55, Snape without Ranarr 38 or Avantoe 50, Irit (Super attack 45) not yet.
        expect(names(full, view({ inv: pack, bank, herblore: 28, last: 'brew' }))).not.toContain('batch-snape');
        expect(names(full, view({ inv: pack, bank, herblore: 28, last: 'brew' }))).not.toContain('batch-limpwurt');
        expect(names(full, view({ inv: pack, bank, herblore: 28, last: 'brew' }))).not.toContain('batch-newt');
        expect(names(full, view({ inv: pack, bank: { ...bank, Tarromin: 9 }, herblore: 28, last: 'brew' }))).toContain(
            'batch-limpwurt',
        );
    });

    test('at 42 Ranarr counts for Prayer, Irit and Avantoe do not', () => {
        const v = view({
            inv: pack,
            bank: { 'Irit leaf': 20, Avantoe: 20, 'Snape grass': 20, ...stocked },
            herblore: 42,
        });
        expect(names(full, v)).not.toContain('batch-newt');
        expect(names(full, v)).not.toContain('batch-snape');
        const ranarr = view({
            inv: pack,
            bank: { 'Ranarr weed': 9, 'Snape grass': 9, ...stocked },
            herblore: 42,
            last: 'brew',
        });
        expect(first(full, ranarr)).toBe('batch-snape');
    });

    test('at 49 Irit counts for Super attack, Avantoe does not, and the Snape batch withdraws Ranarr only', () => {
        const v = view({
            inv: pack,
            bank: { 'Irit leaf': 9, Avantoe: 20, 'Snape grass': 20, ...stocked },
            herblore: 49,
            last: 'brew',
        });
        expect(first(full, v)).toBe('batch-newt');
        const snape = full.phases.find(ph => ph.name === 'batch-snape')!;
        const w = (snape.params as (v: PlanView) => { withdraw: { item: string }[] })(v).withdraw;
        expect(w.map(i => i.item)).toEqual(['Ranarr weed', 'Vial of water', 'Snape grass']);
    });

    test('a pack of leaves the level cannot brew does not start a brew', () => {
        const inv = { Avantoe: 3, 'Snape grass': 3, 'Vial of water': 3 };
        expect(names(full, view({ inv, herblore: 49 }))).not.toContain('brew');
        expect(names(full, view({ inv, herblore: 50 }))).toContain('brew');
    });

    test('a grimy herb above the level is not cleaned (the clean run would be refused)', () => {
        expect(names(full, view({ inv: { Herb: 5 }, herblore: 20, grimy: 207 }))).not.toContain('clean');
        expect(names(full, view({ inv: { Herb: 5 }, herblore: 25, grimy: 207 }))).toContain('clean');
    });

    test('it needs Herblore 3 and only cheap gear worn', () => {
        expect(ok(view({ worn: ['Iron scimitar', 'Leather body', 'Coif'] }))).toBe(true);
        expect(ok(view({ worn: ['Rune scimitar'] }))).toBe(false);
        expect(ok(view({ worn: ['Amulet of glory'] }))).toBe(false);
        expect(ok(view({ herblore: 2 }))).toBe(false);
    });
});

describe('herblore-edgeville-full: the bank and the flee', () => {
    test('a stray item beyond food and Coins is banked once before the trip', () => {
        const inv = { Swordfish: 4, Coins: 332, 'Clean marrentill': 1 };
        expect(names(full, view({ inv, free: 23, last: 'clean' }))).toContain('bank');
        expect(names(full, view({ inv, free: 23, last: 'bank' }))).not.toContain('bank');
    });

    test('with no food left in the bank, 3 food goes on to the druids instead of banking again', () => {
        const v = view({ inv: { Swordfish: 3 }, free: 25, last: 'bank', bank: { Swordfish: 0 } });
        expect(names(full, v)).not.toContain('bank');
        expect(first(full, v)).toBe('to-druids');
        expect(names(full, view({ inv: { Swordfish: 3 }, free: 25, last: 'brew', bank: { Swordfish: 9 } }))).toContain(
            'bank',
        );
    });

    test('a failed egg run flees to the bank, not to the druids', () => {
        const below = { z: 9950, x: 3120, inv: pack, last: 'eggs', lastStatus: 'failed' as const };
        expect(first(full, view(below))).toBe('to-bank');
        expect(names(full, view(below))).not.toContain('fight');
        expect(first(full, view({ ...below, lastStatus: 'done' }))).toBe('from-eggs');
    });

    test('the eggs run takes them from the six spawn tiles only', () => {
        const eggs = full.phases.find(ph => ph.name === 'eggs')!;
        expect((eggs.params as { spawns: unknown[] }).spawns).toHaveLength(5);
    });
});

describe('herblore-edgeville-full: the eggs detour and the gear', () => {
    const below = { z: 9936, x: 3110, inv: pack, last: 'to-druids', bank: { [EGGS]: 2 } };
    test('after two failed visits the eggs are given up and the druids go on', () => {
        expect(first(full, view({ ...below, eggFails: 1 }))).toBe('eggs');
        expect(first(full, view({ ...below, eggFails: 2 }))).toBe('fight');
    });
    test('a failed visit counts toward it, a done one does not', () => {
        const eggs = full.phases.find(ph => ph.name === 'eggs')!;
        const r = (status: string) => eggs.counts!({ status } as never, view({}));
        expect(r('failed')).toEqual(['eggs-failed']);
        expect(r('done')).toEqual([]);
    });
    test('below Herblore 22 the eggs are not fetched', () => {
        expect(first(full, view({ ...below, herblore: 21 }))).toBe('fight');
    });
    test('back from the eggs with no food flees to the bank instead of the druid walk', () => {
        const v = view({ z: 9950, x: 3120, inv: {}, last: 'eggs' });
        expect(names(full, v)).not.toContain('from-eggs');
        expect(first(full, v)).toBe('to-bank');
    });
    test('dragonhide and other costly names are not cheap gear even with a cheap prefix', () => {
        expect(ok(view({ worn: ["Black d'hide body"] }))).toBe(false);
        expect(ok(view({ worn: ['Black mask'] }))).toBe(false);
        expect(ok(view({ worn: ['Black platebody', 'Studded chaps', 'Wooden shield'] }))).toBe(true);
    });
});

describe('the plans parse', () => {
    test('every phase of both plans has valid params', () => {
        expect(invalidParams(full)).toEqual([]);
        expect(invalidParams(supplies)).toEqual([]);
    });
});

describe('herblore-supplies', () => {
    const bankSpot = { x: 2947, z: 3368 };
    const camp = { x: 2908, z: 3290 };
    test('at the bank with food it goes to the Hobgoblins', () => {
        expect(first(supplies, view({ ...bankSpot, inv: { Swordfish: 5 }, free: 23, last: 'bank' }))).toBe(
            'to-hobgoblins',
        );
    });

    test('far from both it walks to the bank first', () => {
        expect(first(supplies, view({ x: 3094, z: 3491, inv: { Swordfish: 4 } }))).toBe('to-bank');
    });

    test('after a root it takes the grass; another root after 3 grass', () => {
        expect(first(supplies, view({ ...camp, inv: { Swordfish: 2, 'Limpwurt root': 1 }, last: 'fight' }))).toBe(
            'grass',
        );
        const held = { Swordfish: 2, 'Limpwurt root': 1, 'Snape grass': 3 };
        expect(first(supplies, view({ ...camp, inv: held, last: 'grass' }))).toBe('fight');
        expect(first(supplies, view({ ...camp, inv: { ...held, 'Limpwurt root': 2 }, last: 'fight' }))).toBe('grass');
    });

    test('a fight that failed with the food eaten goes to the bank, and the fight carries onFail continue', () => {
        const v = view({ ...camp, inv: {}, free: 28, last: 'fight', lastStatus: 'failed' });
        expect(first(supplies, v)).toBe('to-bank');
        expect(supplies.phases.find(p => p.name === 'fight')!.onFail).toBe('continue');
    });

    test('a full pack goes to the bank', () => {
        expect(first(supplies, view({ ...camp, inv: { Swordfish: 2 }, free: 1 }))).toBe('to-bank');
    });

    test('after a failed grass run it fights for one more root, then tries the grass again', () => {
        const held = { Swordfish: 2, 'Limpwurt root': 1 };
        expect(first(supplies, view({ ...camp, inv: held, last: 'grass', lastStatus: 'failed' }))).toBe('fight');
        expect(
            first(
                supplies,
                view({ ...camp, inv: { ...held, 'Limpwurt root': 2 }, last: 'grass', lastStatus: 'failed' }),
            ),
        ).toBe('grass');
    });

    test('it ends with the grass banked', () => {
        expect(supplies.until!(view({ bank: { 'Snape grass': 99 } }))).toBe(false);
        expect(supplies.until!(view({ bank: { 'Snape grass': 70 }, inv: { 'Snape grass': 30 } }))).toBe(true);
    });
});
