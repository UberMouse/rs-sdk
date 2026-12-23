// The ranged-dragons phase choice: the best bow and arrows held, the bank before Lowe's, no walk back with nothing to shoot.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { type ItemSpec, pattern } from '../../lib/intents';
import { countItems, heldCount } from '../../lib/items';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/ranged-dragons';

interface Held {
    items?: Record<string, number>;
    ranged?: number;
    z?: number;
    runs?: Record<string, number>;
    free?: number;
    last?: string;
    banked?: Record<string, number>;
    /** The bows in `items` are unstrung: no Wield option. */
    unstrung?: boolean;
}
const view = ({
    items = {},
    ranged = 80,
    z = 9768,
    runs = {},
    free = 10,
    last,
    unstrung,
    banked = {},
}: Held): PlanView => {
    const state = {
        player: { worldX: 2898, worldZ: z, combat: { inCombat: false } },
        equipment: [],
        inventory: Object.entries(items).map(([name, n], slot) => ({
            slot,
            name,
            count: n,
            optionsWithIndex: /bow$/i.test(name) && !unstrung ? [{ text: 'Wield', opIndex: 2 }] : [],
        })),
    };
    const able = { level: () => ranged, questDone: () => true };
    return {
        ...able,
        state,
        inv: (item: ItemSpec) => countItems(state as unknown as BotWorldState, pattern(item, able)),
        held: (item: ItemSpec) => heldCount(state as unknown as BotWorldState, pattern(item, able)),
        bank: (item: ItemSpec) =>
            Object.entries(banked).reduce((n, [name, c]) => n + (pattern(item, able).test(name) ? c : 0), 0),
        runs: (name: string) => runs[name] ?? 0,
        free,
        last: last ? { phase: last, status: 'done', reason: '' } : null,
    } as unknown as PlanView;
};
const phaseNames = (v: PlanView) => plan.phases.filter(p => !p.when || p.when(v)).map(p => p.name);
const FOOD = { Swordfish: 12, 'Dusty key': 1 };

/** The bow and the arrows the fight that applies is given. */
const shoots = (v: PlanView) => {
    expect(phaseNames(v)).toEqual(['fight']);
    const { params } = plan.phases.find(p => p.name === 'fight')!;
    const { weapon, ammo, loot } = (params as (v: PlanView) => { weapon: string; ammo: string; loot: string[] })(v);
    expect(loot).toEqual([ammo]);
    return [weapon, ammo];
};

describe('ranged-dragons: what applies', () => {
    test('the best bow with the best arrows is what fights', () => {
        const items = { ...FOOD, 'Magic shortbow': 1, 'Willow shortbow': 1, 'Iron arrow': 300 };
        expect(shoots(view({ items }))).toEqual(['Magic shortbow', 'Iron arrow']);
        expect(
            shoots(view({ items: { ...FOOD, 'Willow shortbow': 1, 'Steel arrow': 100, 'Iron arrow': 300 } })),
        ).toEqual(['Willow shortbow', 'Steel arrow']);
        // a Shortbow shoots nothing over Iron, whatever else is held
        const plain = { ...FOOD, Shortbow: 1, 'Iron arrow': 300 };
        expect(shoots(view({ items: { ...plain, 'Steel arrow': 100 } }))).toEqual(['Shortbow', 'Iron arrow']);
        expect(phaseNames(view({ items: { ...FOOD, Shortbow: 1, 'Steel arrow': 100 } }))).toEqual(['leave']);
    });

    test("an unstrung bow (the strung one's name, no Wield option) is not a bow held", () => {
        const items = { ...FOOD, 'Magic shortbow': 1, 'Iron arrow': 300 };
        expect(phaseNames(view({ items, unstrung: true }))).not.toContain('fight');
        expect(phaseNames(view({ items }))).toContain('fight');
    });

    test('a bow the Ranged level cannot wield is not named, the next one is', () => {
        const items = { ...FOOD, 'Magic shortbow': 1, 'Willow shortbow': 1, 'Iron arrow': 300 };
        expect(shoots(view({ items, ranged: 49 }))).toEqual(['Willow shortbow', 'Iron arrow']);
    });

    test('the fight flicks no prayer: the loop has no recharge', () => {
        const { params } = plan.phases.find(p => p.name === 'fight')!;
        const v = view({ items: { ...FOOD, 'Magic shortbow': 1, 'Iron arrow': 300 } });
        expect((params as (v: PlanView) => object)(v)).not.toHaveProperty('flick');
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
        expect(phaseNames(view({ ...top, runs: { restock: 4, fight: 4 }, last: 'leave' }))).toContain('restock');
        expect(phaseNames(view({ ...top, runs: { restock: 4 }, last: 'fight' }))).toContain('restock');
        expect(phaseNames(view({ ...top, runs: { restock: 4 }, last: 'restock' }))).not.toContain('restock');
        expect(phaseNames(view({ ...top, runs: { restock: 4, lowes: 1 }, last: 'lowes' }))).not.toContain('restock');
    });

    test('the food eaten ends the fight done, so only one trip of arrows running out counts towards the limit', () => {
        const fight = plan.phases.find(p => p.name === 'fight')!;
        const items = { 'Dusty key': 1, 'Magic shortbow': 1, 'Iron arrow': 300 };
        expect(fight.until!(view({ items: { ...items, Swordfish: 1 } }))).toBe(false);
        expect(fight.until!(view({ items }))).toBe(true);
        expect(phaseNames(view({ items }))).toEqual(['leave']);
        expect(fight.maxFails).toBeGreaterThan(6);
    });

    test('a better bow in the bank is fetched from the surface, and changes no fight before', () => {
        const items = { ...FOOD, Shortbow: 1, 'Iron arrow': 300, 'Steel arrow': 300 };
        const banked = { 'Magic shortbow': 1 };
        expect(shoots(view({ items, banked }))).toEqual(['Shortbow', 'Iron arrow']);
        expect(phaseNames(view({ items, banked, z: 3370 }))).toContain('restock');
        expect(phaseNames(view({ items, banked, z: 3370, ranged: 49 }))).not.toContain('restock');
    });

    test('at Ranged 99 no fight applies', () => {
        expect(phaseNames(view({ items: { ...FOOD, 'Magic shortbow': 1, 'Iron arrow': 300 }, ranged: 99 }))).toEqual(
            [],
        );
    });
});
