// The ranged-prep phase choice: shoot chickens while there are arrows, buy a bow and arrows first when there are none.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { countItems, exactName, heldCount } from '../../lib/items';
import type { PlanView } from '../../lib/plan';
import plan from '../../plans/ranged-prep';

const match = (item: string | RegExp) => (typeof item === 'string' ? exactName(item) : item);

const view = (
    items: Record<string, number>,
    ranged = 1,
    free = 10,
    unstrung = false,
    bank = {} as Record<string, number>,
): PlanView => {
    const state = {
        player: { combatLevel: 120 },
        equipment: [],
        inventory: Object.entries(items).map(([name, n], slot) => ({
            slot,
            name,
            count: n,
            optionsWithIndex: /bow$/i.test(name) && !unstrung ? [{ text: 'Wield', opIndex: 2 }] : [],
        })),
    };
    return {
        state,
        inv: (item: string | RegExp) => countItems(state as unknown as BotWorldState, match(item)),
        held: (item: string | RegExp) => heldCount(state as unknown as BotWorldState, match(item)),
        bank: (item: string) => bank[item] ?? 0,
        runs: () => 0,
        level: () => ranged,
        free,
    } as unknown as PlanView;
};
const names = (v: PlanView) => plan.phases.filter(p => !p.when || p.when(v)).map(p => p.name);

describe('ranged-prep', () => {
    test('with a bow and arrows it shoots chickens', () => {
        expect(names(view({ Shortbow: 1, 'Iron arrow': 200 }))).toEqual(['ranged']);
    });

    test('with a bow and almost no arrows it buys more at Lowe, not the starter pair', () => {
        expect(names(view({ Shortbow: 1, 'Iron arrow': 10, Coins: 600 }))).toEqual(['more-arrows']);
    });

    // A death leaves the bow and takes the arrows and the coins: Lowe refuses a purse of none, twice, and the plan ends.
    test('with a bow, few arrows and no coins it fetches the banked ones first', () => {
        const banked = { Coins: 9_000 };
        expect(names(view({ Shortbow: 1 }, 1, 10, false, banked))).toEqual(['coins']);
        expect(names(view({ Shortbow: 1, Coins: 20 }, 1, 10, false, banked))).toEqual(['coins']);
        expect(names(view({ Shortbow: 1, Coins: 9_000 }))).toEqual(['more-arrows']);
        // the last coins there are buy what they can
        expect(names(view({ Shortbow: 1, Coins: 200 }))).toEqual(['more-arrows']);
        expect(names(view({ Shortbow: 1 }))).toEqual([]);
        expect(plan.phases.find(p => p.name === 'coins')!.params).toMatchObject({ withdraw: [{ upTo: true }] });
    });

    test('with no bow it buys the starter pair when it has the coins, else fetches coins', () => {
        expect(names(view({ Coins: 5000 }))).toEqual(['starter']);
        expect(names(view({ Coins: 100 }))).toEqual(['coins']);
    });

    test('a banked bow and arrows are fetched before anything is bought', () => {
        const stock = { Shortbow: 1, 'Iron arrow': 250 };
        expect(names(view({ Coins: 5000 }, 1, 10, false, stock))).toEqual(['fetch']);
        expect(names(view({ Coins: 5000 }, 1, 10, false, { Shortbow: 1 }))).toEqual(['starter']);
    });

    test('an unstrung Shortbow (same name, no Wield option) is no bow', () => {
        expect(names(view({ Shortbow: 1, 'Iron arrow': 200, Coins: 5000 }, 1, 10, true))).toEqual(['starter']);
    });

    test('it ends at Ranged 40', () => {
        expect(plan.until!(view({}, 39))).toBe(false);
        expect(plan.until!(view({}, 40))).toBe(true);
    });
});
