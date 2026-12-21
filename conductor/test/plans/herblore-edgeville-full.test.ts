// The Edgeville dungeon herblore plan with every stocked potion, and the supplies plan that banks Limpwurt and Snape grass.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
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
}: Opts): PlanView =>
    ({
        state: { player: { worldX: x, worldZ: z, level: 0, combatLevel: 125, combat: { inCombat } } },
        inv: (n: string) => inv[n] ?? 0,
        bank: (n: string) => bank[n],
        level: () => herblore,
        free,
        z,
        x,
        runs: () => 1,
        within: (a: { x: number; z: number; radius?: number }) =>
            Math.max(Math.abs(a.x - x), Math.abs(a.z - z)) <= (a.radius ?? 0),
        last: last ? { phase: last, status: 'done', reason: '' } : null,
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
            const w = (ph.params as { withdraw: { count: number; fillTo?: { count: number } }[] }).withdraw;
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

describe('herblore-supplies', () => {
    const bankSpot = { x: 2947, z: 3368 };
    const camp = { x: 2908, z: 3290 };
    test('at the bank with food it goes to the Hobgoblins', () => {
        expect(first(supplies, view({ ...bankSpot, inv: { Swordfish: 2 }, free: 26, last: 'bank' }))).toBe(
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

    test('a full pack goes to the bank', () => {
        expect(first(supplies, view({ ...camp, inv: { Swordfish: 2 }, free: 1 }))).toBe('to-bank');
    });

    test('it ends with the grass banked', () => {
        expect(supplies.until!(view({ bank: { 'Snape grass': 99 } }))).toBe(false);
        expect(supplies.until!(view({ bank: { 'Snape grass': 70 }, inv: { 'Snape grass': 30 } }))).toBe(true);
    });
});
