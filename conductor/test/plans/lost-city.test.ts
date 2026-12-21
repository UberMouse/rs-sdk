// lost-city on the route's start: the kit comes from the bank, and the boat leg banks the axe and every worn item (the Entrana
// monk refuses them) before it boards; lost-city-law-rune ends only with a Law rune and the air and earth runes.
import { describe, expect, test } from 'bun:test';
import type { PlanView } from '../../lib/plan';
import lostCity from '../../plans/lost-city';
import lawRune from '../../plans/lost-city-law-rune';

interface Held {
    inv?: string[];
    worn?: string[];
    x?: number;
    z?: number;
    said?: string[];
}
/** A view on the mainland (Port Sarim side) after Shamus has spoken, holding `inv` and wearing `worn`. */
const view = ({ inv = [], worn = [], x = 3100, z = 3240, said = ['Dramenwood staffs'] }: Held): PlanView =>
    ({
        state: {
            player: { worldX: x, worldZ: z, level: 0, combat: { inCombat: false } },
            inventory: inv.map(name => ({ name })),
            equipment: worn.map(name => ({ name })),
            recentDialogs: [{ text: said }],
            gameMessages: [],
            nearbyNpcs: [],
        },
        inv: (item: string | RegExp) =>
            inv.filter(h => (typeof item === 'string' ? h.toLowerCase() === item.toLowerCase() : item.test(h))).length,
        runs: () => 0,
        quest: () => 'started',
        questDone: () => false,
    }) as unknown as PlanView;

const phase = (plan: typeof lostCity, name: string) => plan.phases.find(p => p.name === name)!;
const KIT = ['Knife', 'Shark', 'Shark', 'Air rune', 'Earth rune', 'Law rune'];

describe('lost-city boat leg', () => {
    test('with the axe in the pack the gear is banked first, not dropped', () => {
        const v = view({ inv: [...KIT, 'Bronze axe'], worn: ['Rune scimitar'] });
        expect(phase(lostCity, 'stash').when!(v)).toBe(true);
        expect(phase(lostCity, 'strip').when!(v)).toBe(false);
        expect(phase(lostCity, 'board').when!(v)).toBe(false);
        expect(lostCity.phases.some(p => p.name === 'drop-axe')).toBe(false);
    });

    test('with a clean pack the worn gear is taken off, then banked, then the boat', () => {
        const v = view({ inv: KIT, worn: ['Rune scimitar', 'Rune platebody'] });
        expect(phase(lostCity, 'strip').when!(v)).toBe(true);
        expect(phase(lostCity, 'board').when!(v)).toBe(false);
        const stripped = view({ inv: [...KIT, 'Rune scimitar', 'Rune platebody'] });
        expect(phase(lostCity, 'stash').when!(stripped)).toBe(true);
        expect(phase(lostCity, 'strip').when!(stripped)).toBe(false);
    });

    test('bare with the kit it first fills the pack with food, then boards', () => {
        const light = view({ inv: KIT });
        expect(phase(lostCity, 'stock').when!(light)).toBe(true);
        expect(phase(lostCity, 'board').when!(light)).toBe(false);
        const full = view({ inv: [...KIT, ...Array(20).fill('Shark')] });
        expect(phase(lostCity, 'stock').when!(full)).toBe(false);
        expect(phase(lostCity, 'board').when!(full)).toBe(true);
        expect(phase(lostCity, 'stash').when!(full)).toBe(false);
    });

    test('before Shamus has spoken none of the three applies', () => {
        const v = view({ inv: [...KIT, 'Bronze axe'], worn: ['Rune scimitar'], said: [] });
        for (const n of ['stash', 'strip', 'board']) expect(phase(lostCity, n).when!(v)).toBe(false);
    });

    test('the stash bank keeps the kit, nothing else', () => {
        expect(phase(lostCity, 'stash').params).toMatchObject({
            depositAllExcept: ['Knife', 'Shark', 'Swordfish', 'Air rune', 'Earth rune', 'Law rune'],
        });
    });

    test('the kit holds the knife, food and teleport runes; the axe is fetched by a phase, never a kit item', () => {
        expect(lostCity.kit!.map(k => k.label)).toEqual([
            'Knife',
            'Shark or Swordfish',
            'Air rune',
            'Earth rune',
            'Law rune',
        ]);
        const fetch = phase(lostCity, 'fetch-axe');
        expect(fetch.when!(view({ inv: KIT, said: [] }))).toBe(true);
        expect(fetch.when!(view({ inv: [...KIT, 'Rune axe'], said: [] }))).toBe(false);
        expect(fetch.when!(view({ inv: KIT }))).toBe(false);
    });
});

const atTree = (npcs: { name: string; targetIndex: number; distance: number }[]) => {
    const v = view({ x: 2860, z: 9738 }) as unknown as { state: Record<string, any> };
    // Demons and zombies can all be attacked (lib/interrupts.ts `attackers`).
    v.state.nearbyNpcs = npcs.map(n => ({ ...n, options: ['Attack'] }));
    return v as unknown as PlanView;
};
const PLAYER_TARGET = 32768;

describe('lost-city at the Dramen tree', () => {
    test('a Greater demon on the bot is run from; one that merely stands in view is not', () => {
        const dodge = phase(lostCity, 'dodge-demon');
        expect(dodge.when!(atTree([{ name: 'Greater demon', targetIndex: PLAYER_TARGET + 1, distance: 1 }]))).toBe(
            true,
        );
        expect(dodge.when!(atTree([{ name: 'Greater demon', targetIndex: -1, distance: 10 }]))).toBe(false);
        expect(dodge.when!(atTree([{ name: 'Zombie', targetIndex: PLAYER_TARGET + 1, distance: 1 }]))).toBe(false);
    });
});

const rune = (inv: string[]) => view({ inv });

describe('lost-city-law-rune', () => {
    test('it is done only with a law rune and the air and earth runes out of the dungeon', () => {
        const all = ['Law rune', 'Air rune', 'Air rune', 'Air rune', 'Earth rune', 'Knife', ...Array(14).fill('Shark')];
        expect(lawRune.until!(rune(all))).toBe(true);
        expect(lawRune.until!(rune(['Law rune']))).toBe(false);
        expect(lawRune.until!(rune(all.slice(1)))).toBe(false);
        expect(lawRune.until!(rune(all.filter(i => i !== 'Knife')))).toBe(false);
        expect(lawRune.until!(rune(all.slice(0, -1)))).toBe(false);
    });

    test('with the law rune and no air runes it buys them, with none it keeps hunting', () => {
        expect(phase(lawRune as never, 'runes').when!(rune(['Law rune']))).toBe(true);
        expect(phase(lawRune as never, 'runes').when!(rune([]))).toBe(false);
    });
});
