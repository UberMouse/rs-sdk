// The goutweed plan's choice of phase round the trip: steal, leave, exchange, restock, teleport back, walk in.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/goutweed';

const STOCK = { 'Law rune': 30, 'Water rune': 30, 'Fire rune': 30, Swordfish: 6 };
const view = (
    x: number,
    z: number,
    held: Record<string, number> = {},
    extra: { full?: boolean; code?: string; phase?: string; attacked?: boolean } = {},
): PlanView =>
    ({
        floor: 0,
        full: extra.full ?? false,
        state: {
            tick: 100,
            player: {
                worldX: x,
                worldZ: z,
                level: 0,
                combat: { inCombat: !!extra.attacked, lastDamageTick: extra.attacked ? 100 : -1 },
            },
            nearbyNpcs: [],
            nearbyPlayers: [],
            gameMessages: [],
        },
        inv: (n: string) => held[n] ?? 0,
        last: extra.phase || extra.code ? { phase: extra.phase ?? '', code: extra.code } : null,
    }) as unknown as PlanView;
const levelled = (level: number) => ({ level: () => level }) as unknown as PlanView;
const next = (v: PlanView) => plan.phases.find(p => !p.when || p.when(v))?.name;

describe('goutweed: a trip', () => {
    test('steals in the storeroom until full or out of food, then teleports out', () => {
        expect(next(view(2865, 10088))).toBe('steal');
        expect(next(view(2865, 10088, {}, { full: true }))).toBe('leave');
        expect(next(view(2865, 10088, {}, { code: 'low-hp' }))).toBe('leave');
    });

    test('swaps at Sanfew, restocks once, goes back by Trollheim and walks in', () => {
        expect(next(view(2965, 3378, { Goutweed: 20 }))).toBe('exchange');
        expect(next(view(2897, 3426, { Herb: 20 }))).toBe('restock');
        expect(next(view(2945, 3368, STOCK))).toBe('to-trollheim');
        expect(next(view(2890, 3679, STOCK))).toBe('walk-in');
    });

    test('out of food up north and out of the storeroom teleports out, goutweed or not', () => {
        const runes = { 'Law rune': 3, 'Water rune': 1, 'Fire rune': 2 };
        expect(next(view(2890, 3679, runes))).toBe('leave');
        expect(next(view(2837, 10090, { ...runes, Goutweed: 3 }))).toBe('leave');
        expect(next(view(2865, 10088, runes))).toBe('steal');
    });

    test('north is Trollheim and the stronghold, not the rest of the underground', () => {
        // Taverley dungeon: short of stock it restocks, stocked it teleports; it is never walked in from.
        expect(next(view(2896, 9767))).toBe('restock');
        expect(next(view(2896, 9767, STOCK))).toBe('to-trollheim');
        expect(next(view(2837, 10090, STOCK))).toBe('walk-in');
        expect(next(view(2890, 3679, STOCK))).toBe('walk-in');
    });

    test('the walk in ends once out of food and clear of attackers', () => {
        const walk = plan.phases.find(p => p.name === 'walk-in')!;
        const north = { x: 2837, z: 10090 };
        expect(walk.until!(view(north.x, north.z, { Swordfish: 1 }))).toBeFalse();
        expect(walk.until!(view(north.x, north.z))).toBeTrue();
        // Under fire it walks on: ending there would stand in the fight until it settled.
        expect(walk.until!(view(north.x, north.z, {}, { attacked: true }))).toBeFalse();
        expect(next(view(north.x, north.z, {}, { attacked: true }))).toBe('leave');
    });

    test('requires Hitpoints 85 and Defence 85', () => {
        for (const need of ['Hitpoints 85', 'Defence 85']) {
            expect(plan.requires![need]!(levelled(84))).toBeFalse();
            expect(plan.requires![need]!(levelled(85))).toBeTrue();
        }
    });

    test('a bank that could not stock the trip leaves no phase rather than looping', () => {
        expect(next(view(2945, 3368, { 'Law rune': 1 }, { phase: 'restock' }))).toBeUndefined();
    });
});
