import { expect, test } from 'bun:test';
import { legName, sectionsOf } from '../../../tools/plan-view/split-sections';

test('a leg nobody listed goes with its neighbour in the route, else with the leg played before it', () => {
    const home = sectionsOf(['harpoon-99', 'by-hand', 'new-leg'], ['agility-99', 'new-leg', 'harpoon-99']);
    expect([...home].map(([leg, s]) => [leg, s.id])).toEqual([
        ['harpoon-99', 'fishing'],
        ['by-hand', 'fishing'],
        ['new-leg', 'agility'],
    ]);
    expect(legName('new-leg')).toBe('Extra work');
});
