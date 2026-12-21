// The ranged-dragons phase choice: the best bow and arrows held, the bank before Lowe's, no walk back with nothing to shoot.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/ranged-dragons';

interface Held {
    items?: Record<string, number>;
    ranged?: number;
    z?: number;
    runs?: Record<string, number>;
    free?: number;
    last?: string;
}
const view = ({ items = {}, ranged = 80, z = 9768, runs = {}, free = 10, last }: Held): PlanView => {
    const count = (item: string | RegExp) =>
        Object.entries(items)
            .filter(([n]) => (typeof item === 'string' ? n.toLowerCase() === item.toLowerCase() : item.test(n)))
            .reduce((a, [, c]) => a + c, 0);
    return {
        state: { player: { worldX: 2898, worldZ: z, combat: { inCombat: false } }, equipment: [] },
        inv: count,
        held: count,
        level: () => ranged,
        runs: (name: string) => runs[name] ?? 0,
        free,
        last: last ? { phase: last, status: 'done', reason: '' } : null,
    } as unknown as PlanView;
};
const phaseNames = (v: PlanView) => plan.phases.filter(p => !p.when || p.when(v)).map(p => p.name);
const FOOD = { Swordfish: 12, 'Dusty key': 1 };

describe('ranged-dragons: what applies', () => {
    test('the best bow with the best arrows is what fights', () => {
        expect(
            phaseNames(view({ items: { ...FOOD, 'Magic shortbow': 1, 'Willow shortbow': 1, 'Iron arrow': 300 } })),
        ).toEqual(['fight-magic-iron']);
        expect(
            phaseNames(view({ items: { ...FOOD, 'Willow shortbow': 1, 'Steel arrow': 100, 'Iron arrow': 300 } })),
        ).toEqual(['fight-willow-steel']);
        expect(phaseNames(view({ items: { ...FOOD, 'Oak shortbow': 1, 'Iron arrow': 300 } }))).toEqual([
            'fight-oak-iron',
        ]);
    });

    test('a bow the Ranged level cannot wield is not named, the next one is', () => {
        const items = { ...FOOD, 'Magic shortbow': 1, 'Willow shortbow': 1, 'Iron arrow': 300 };
        expect(phaseNames(view({ items, ranged: 49 }))).toEqual(['fight-willow-iron']);
    });

    test('with no arrows left underground the bot leaves, and nothing fights', () => {
        expect(phaseNames(view({ items: { ...FOOD, 'Willow shortbow': 1 } }))).toEqual(['leave']);
    });

    test('on the surface the bank is visited first, and Lowe only when it had nothing', () => {
        const top = { z: 3370 };
        expect(phaseNames(view({ ...top, items: { ...FOOD } }))).toEqual(['restock']);
        const afterBank = view({ ...top, items: { ...FOOD }, runs: { restock: 1 } });
        expect(phaseNames(afterBank)).toEqual(['restock', 'lowes']);
        expect(phaseNames(view({ ...top, items: { ...FOOD, 'Magic shortbow': 1 }, runs: { restock: 1 } }))).toContain(
            'lowes-arrows',
        );
    });

    test('with a bow, arrows and food on the surface it walks down, and with no arrows it buys at Lowe again', () => {
        const top = { z: 3370 };
        expect(phaseNames(view({ ...top, items: { ...FOOD, 'Willow shortbow': 1, 'Iron arrow': 300 } }))).toEqual([
            'to-dragons',
        ]);
        // Lowe's buy is no longer once per run (the revision dropped the runs guard, 800 arrows a visit): with a
        // bow and no arrows after a bank visit it applies again, and nothing walks down.
        const none = phaseNames(
            view({
                ...top,
                items: { ...FOOD, 'Willow shortbow': 1 },
                runs: { restock: 3, 'lowes-arrows': 1 },
                last: 'lowes-arrows',
            }),
        );
        expect(none).toEqual(['lowes-arrows']);
    });

    test('a later restock applies after a fight, and none repeats back to back with nothing fetched', () => {
        const top = { z: 3370, items: { ...FOOD, 'Willow shortbow': 1 } };
        expect(phaseNames(view({ ...top, runs: { restock: 4, 'fight-willow-iron': 4 }, last: 'leave' }))).toContain(
            'restock',
        );
        expect(phaseNames(view({ ...top, runs: { restock: 4 }, last: 'fight-willow-iron' }))).toContain('restock');
        expect(phaseNames(view({ ...top, runs: { restock: 4 }, last: 'restock' }))).not.toContain('restock');
        expect(phaseNames(view({ ...top, runs: { restock: 4, lowes: 1 }, last: 'lowes' }))).not.toContain('restock');
    });

    test('at Ranged 99 no fight applies', () => {
        expect(phaseNames(view({ items: { ...FOOD, 'Magic shortbow': 1, 'Iron arrow': 300 }, ranged: 99 }))).toEqual(
            [],
        );
    });
});
