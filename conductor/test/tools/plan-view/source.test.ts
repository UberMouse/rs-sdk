import { describe, expect, test } from 'bun:test';
import { phaseConditions } from '../../../tools/plan-view/source';

const PLAN = `import { definePlan, phase } from '@conductor/lib/plan';

const cooked = /^(shrimps|anchovies)$/i;

export default definePlan({
    name: 'fish-cook-bank',
    until: v => v.bank('Shrimps') >= 25,
    phases: [
        phase(
            bank,
            { area: { x: 3092, z: 3243, radius: 3 }, until: 'not an option' },
            { name: 'bank-cooked', when: v => v.inv(cooked) > 0 && v.inv(/^raw (?:[)]|it's)/i) === 0 },
        ),
        phase(cooking, { food: 'Raw shrimps, "x"' }, {
            name: 'cook-shrimps',
            // a comment, with a comma
            when: (v) => {
                return v.inv('Raw shrimps') > 0;
            },
            until: v => v.free === 28,
            onFail: 'continue',
        }),
        phase(fishMore, { method: 'net' }),
        phase(
            fletching,
            { product: 'arrow shaft' },
            { when: v => v.inv('Logs') > 0 },
        ),
        hunt('chicken', 'Chicken'),
    ],
});
`;
const PHASES = [
    { phase: 'bank-cooked', task: 'bank' },
    { phase: 'cook-shrimps', task: 'cooking' },
    { phase: 'fish-more', task: 'fish-more' },
    { phase: 'fletching', task: 'fletching' },
    { phase: 'chicken', task: 'bank' },
    { phase: 'gone', task: 'gone' },
];

describe('phaseConditions', () => {
    const c = phaseConditions(PLAN, PHASES);

    test('multi-line options: a block-bodied arrow on one line, until and onFail, comments skipped', () => {
        expect(c['cook-shrimps']).toEqual({
            when: "{ return v.inv('Raw shrimps') > 0; }",
            until: 'v.free === 28',
            onFail: "'continue'",
        });
    });

    test("one not found is null, not another phase's call of its task", () => {
        // chicken is a bank phase built by a helper: bank-cooked's phase(bank, ...) is not it
        expect(c.chicken).toBeNull();
        expect(c.gone).toBeNull();
    });
});

const BUILT = `import { definePlan, phase } from '@conductor/lib/plan';
import { F, at, ladderUp, openLoc as door, walk } from '@conductor/plans/lib/phases';

const search = (name: string) => phase(interact, { target: 'loc', name, option: '^Search$' }, { name: 'own' });

export default definePlan({
    name: 'built',
    phases: [
        phase(interact, { target: 'loc', name: '^Crate$', option: '^Search$' }, { name: 'crate' }),
        door('cell-door', '^Door$', at(2515, 9577), v => v.inv('Pebble') > 0, { maxFails: 4, until: v => v.free === 0 }),
        ladderUp(
            // up the ladder
            'cellar-up',
            at(2533, 9556),
            (v) => v.inv('Pebble') > 0 && v.runs('cell-door') > 0,
        ),
        walk('settle', { x: 1, z: 2 }, undefined, F(2), { tolerance: 1 }),
        search('stash'),
    ],
});
`;

describe('builder-made phases (conductor/plans/lib/phases.ts)', () => {
    const tasks = [
        { phase: 'crate', task: 'interact' },
        { phase: 'cell-door', task: 'interact' },
        { phase: 'cellar-up', task: 'interact' },
        { phase: 'settle', task: 'travel' },
        { phase: 'interact', task: 'interact' },
        { phase: 'stash', task: 'interact' },
    ];
    const c = phaseConditions(BUILT, tasks);

    test("an imported builder's when, and its options' until and onFail; an alias is the builder", () => {
        expect(c['cell-door']).toEqual({ when: "v.inv('Pebble') > 0", until: 'v.free === 0', onFail: null });
        expect(c['cellar-up']).toEqual({
            when: "v.inv('Pebble') > 0 && v.runs('cell-door') > 0",
            until: null,
            onFail: null,
        });
        expect(c.settle).toEqual({ when: null, until: null, onFail: "'continue'" });
    });
});
