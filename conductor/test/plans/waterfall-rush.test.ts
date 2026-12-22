// The Waterfall Quest from nothing at 10 Hitpoints (conductor/docs/route-342k.md, Part I): the prayer in each hostile place, the runes
// left outside the tomb, and the 18 runes on the pillars before the amulet (a wrong statue costs 20 Hitpoints).
import { describe, expect, test } from 'bun:test';
import plan from '../../plans/waterfall-rush';

const phaseOf = (name: string) => plan.phases.find(p => p.name === name)!;
const names = plan.phases.map(p => p.name);
const before = (a: string, b: string) => expect(names.indexOf(a)).toBeLessThan(names.indexOf(b));

describe('waterfall-rush', () => {
    test('Protect from Melee goes on first in the cellar, the tomb, the falls and on the mountain', () => {
        before('cellar-on', 'cellar-crate');
        before('tomb-on', 'tomb-lid');
        before('ledge-on', 'ledge');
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

    test('it goes off on the surface ahead of the walks with the amulet, which would drain it', () => {
        before('surface-off', 'take-runes');
        before('surface-off', 'to-raft');
        before('surface-off', 'altar-ardougne');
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
        expect(pillars).toHaveLength(6);
        for (const p of pillars) expect((p.params as { use: { items: string[] } }).use.items).toHaveLength(3);
    });
});
