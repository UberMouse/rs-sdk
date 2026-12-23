// New Dramen staffs after a death took the last one: Lost City's trip, begun from the mainland with the quest done.
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/recut-dramen';
import { planView } from '../../lib/plan/view';
import { world } from '../world';

interface At {
    at: { x: number; z: number; level?: number };
    held?: string[];
    worn?: string[];
}
const viewOf = ({ at, held = ['Knife'], worn = [] }: At) =>
    planView(
        [...new Set(held)]
            .reduce(
                (w, name, i) => w.inv(name, held.filter(h => h === name).length, { id: 10 + i }),
                world()
                    .player({ at })
                    .quests({ zanaris: 'done' })
                    .equipment(...worn.map((name, i) => ({ name, id: 100 + i }))),
            )
            .build(),
        {
            def: plan,
            summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
            last: null,
            bank: null,
            slayer: undefined,
            journal: { text: () => undefined, age: () => undefined },
        },
    );
const next = (o: At) => plan.phases.find(p => !p.when || p.when(viewOf(o)))?.name;

const LUMBRIDGE = { x: 3222, z: 3218 };
const TREE = { x: 2860, z: 9737 };
const FISH = Array<string>(22).fill('Swordfish');
const KEBABS = Array<string>(22).fill('Kebab');

describe('recut-dramen', () => {
    test.each([
        ['what is worn comes off', { at: LUMBRIDGE, worn: ['Dragon longsword'] }, 'strip'],
        ['the pack is banked', { at: LUMBRIDGE, held: ['Knife', 'Dragon longsword'] }, 'stash'],
        ['food for the zombies', { at: LUMBRIDGE }, 'stock'],
        ['the ship', { at: LUMBRIDGE, held: ['Knife', ...FISH] }, 'board'],
        ['the ship, with what food the Slayer block leaves', { at: LUMBRIDGE, held: ['Knife', ...KEBABS] }, 'board'],
        ['down the ladder', { at: { x: 2830, z: 3360 }, held: ['Knife', ...FISH] }, 'ladder'],
        ['an axe off the zombies', { at: { x: 2840, z: 9765 } }, 'get-axe'],
        ['the tree', { at: TREE, held: ['Knife', 'Bronze axe'] }, 'chop-dramen'],
        ['the spares', { at: TREE, held: ['Knife', 'Bronze axe', 'Dramen staff'] }, 'chop-dramen'],
        ['out', { at: { x: 2873, z: 9750 }, held: ['Knife', 'Dramen staff'] }, 'magic-door'],
        ['south', { at: { x: 3250, z: 3772 }, held: ['Knife', 'Dramen staff'] }, 'wild-out'],
    ] as [string, At, string][])('%s', (_name, o, step) => {
        expect(plan.until!(viewOf(o))).toBe(false);
        expect(next(o)).toBe(step);
    });

    test('it ends on the mainland with a staff', () => {
        expect(plan.until!(viewOf({ at: { x: 3202, z: 3173 }, held: ['Dramen staff'] }))).toBe(true);
    });
});
