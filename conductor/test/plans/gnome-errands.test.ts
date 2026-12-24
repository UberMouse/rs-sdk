// gnome-errands: the Alco-chunks need both of Pete's answers, so a talk that failed is had again.
import { expect, test } from 'bun:test';
import plan from '../../plans/gnome-errands';
import { resumed } from './resumed';

const next = (ran: string[], failed?: string) =>
    resumed(plan, {
        quest: 'eadgar',
        at: { x: 2611, z: 3285 },
        held: {
            'Pineapple chunks': 1,
            Vodka: 1,
            'Bucket of milk': 1,
            'Chocolate dust': 1,
            Dwellberries: 1,
            Coins: 200,
        },
        ran: ['kit', 'groceries', ...ran],
        ...(failed && { failed }),
    });

test('a talk with Pete that failed is had again before the Alco-chunks, one that was had is not', () => {
    expect(next([])).toBe('pete');
    expect(next([], 'pete')).toBe('pete');
    expect(next(['pete'])).toBe('pete-b');
    expect(next(['pete'], 'pete-b')).toBe('pete-b');
    expect(next(['pete', 'pete-b'])).toBe('alco');
});

test("with no Vodka at Funch's the rest is fetched, and the parrot left to Eadgar's Ruse", () => {
    const rest = { 'Bucket of milk': 1, 'Chocolate dust': 1, Dwellberries: 1, Coins: 200, Pineapple: 1, Knife: 1 };
    const at = { quest: 'eadgar', at: { x: 2611, z: 3285 }, ran: ['kit', 'groceries'] };
    expect(resumed(plan, { ...at, held: rest })).toBe('wheat-in');
    // asked on the first visit only
    expect(resumed(plan, { ...at, ran: ['kit'], held: rest })).toBe('groceries');
    const all = { ...rest, Grain: 10, 'Vial of water': 1 };
    expect(resumed(plan, { ...at, held: all })).toBeUndefined();
});
