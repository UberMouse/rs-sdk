// The Waterfall Quest from nothing at 10 Hitpoints (conductor/docs/route-342k.md, Part I): the prayer in each hostile place, the runes
// left outside the tomb, and the 18 runes on the pillars before the amulet (a wrong statue costs 20 Hitpoints).
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/waterfall-rush';
import { world } from '../world';

const phaseOf = (name: string) => plan.phases.find(p => p.name === name)!;
const names = plan.phases.map(p => p.name);
const before = (a: string, b: string) => expect(names.indexOf(a)).toBeLessThan(names.indexOf(b));

describe('waterfall-rush', () => {
    test('Protect from Melee goes on first in the cellar, the tomb, the falls and on the mountain', () => {
        before('cellar-on', 'cellar-crate');
        before('tomb-on', 'tomb-lid');
        before('mountain-on', 'mountain');
        expect(phaseOf('tomb-on').params).toMatchObject({ on: ['Protect from Melee'] });
    });

    test('every walk through a hostile place flicks it: unflicked the falls emptied the points', () => {
        for (const name of [
            'mountain',
            'cellar-crate',
            'gate-in',
            'tomb-lid',
            'tomb-urn',
            'key-crate',
            'door1',
            'door2',
        ])
            expect(phaseOf(name).params).toMatchObject({ flick: 'Protect from Melee' });
    });

    test('from the book to the falls it stays on: giants stand by the ladder and the tombstone', () => {
        before('surface-on', 'to-tomb');
        before('surface-on', 'cellar-down');
        before('surface-on', 'to-raft');
        for (const name of ['cellar-down', 'to-tomb', 'to-raft'])
            expect(phaseOf(name).params).toMatchObject({ flick: 'Protect from Melee' });
    });

    test('the walk to the Draynor bank passes the jail guards behind it', () => {
        before('jail-on', 'past-jail');
        before('past-jail', 'start-bank');
        expect(phaseOf('past-jail').params).toMatchObject({ flick: 'Protect from Melee' });
    });

    test('it goes on again in the chalice room, before the walk out: that walk is a single phase', () => {
        const done = world()
            .player({ at: { x: 2603, z: 9912 } })
            .quests({ waterfall: 'done' });
        const view = planView(done.build(), {
            def: plan,
            summaries: new Map(),
            last: null,
            bank: null,
            journal: { text: () => null, age: () => null } as never,
            slayer: undefined,
        });
        expect(plan.phases.find(p => !p.when || p.when(view))?.name).toBe('out-protect');
        before('out-protect', 'out');
        expect(phaseOf('out').params).toMatchObject({ flick: 'Protect from Melee' });
    });

    test('the tomb refuses runes: they are dropped at the tombstone and taken back', () => {
        before('tombstone', 'drop-runes');
        expect(phaseOf('drop-runes').params).toMatchObject({
            drop: [{ item: '^Air rune$' }, { item: '^Earth rune$' }, { item: '^Water rune$' }],
        });
        expect(phaseOf('take-runes').params).toMatchObject({ ignoreAttackers: true });
    });

    test('six pillars take an Air, an Earth and a Water rune each', () => {
        const pillars = plan.phases.filter(p => p.name!.startsWith('pillar-'));
        // a phase a rune, so that a pillar half done takes only what it lacks
        expect(pillars.map(p => p.name)).toEqual(
            [1, 2, 3, 4, 5, 6].flatMap(n => ['air', 'earth', 'water'].map(r => `pillar-${n}-${r}`)),
        );
    });

    test('the uses among monsters hand a fight on: waited out, the unflicked prayer drained 24 points', () => {
        for (const name of ['tombstone', 'statue', 'pillar-1-air', 'chalice'])
            expect(phaseOf(name).params).toMatchObject({ handOver: true, flick: 'Protect from Melee' });
    });
});
