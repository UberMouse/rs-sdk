import { describe, expect, test } from 'bun:test';
import type { TimelineOptions } from '../../core/drivers/timeline';
import drink from '../../tasks/drink';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const DRINK = {
    options: [
        { text: 'Drink', opIndex: 1 },
        { text: 'Empty', opIndex: 4 },
    ],
};
const params = { potions: ['Super strength', 'Super attack'] };
/** A dose drunk: (3) becomes (2), the last leaves a Vial. */
const doses: TimelineOptions['react'] = action => {
    if (action.type !== 'useInventoryItem') return undefined;
    return s => ({
        ...s,
        inventory: s.inventory.map(i => {
            const m = /^(.*)\((\d)\)$/.exec(i.name);
            if (i.slot !== action.slot || !m) return i;
            const left = Number(m[2]) - 1;
            return { ...i, id: i.id + 1000, name: left > 0 ? `${m[1]}(${left})` : 'Vial' };
        }),
    });
};
const run = (w: World, react: TimelineOptions['react'] = doses, p: object = params) =>
    simulate(drink, { params: p, timeline: [w.build()], react });
const names = (r: Awaited<ReturnType<typeof run>>) => r.driver.state().inventory.map(i => i.name);

describe('drink', () => {
    test('drinks one dose of each potion, the opened one first', async () => {
        const w = world()
            .inv('Super strength(3)', 1, { id: 1, ...DRINK })
            .inv('Super strength(1)', 1, { id: 2, ...DRINK })
            .inv('Super attack(2)', 1, { id: 3, ...DRINK });
        const r = await run(w);
        expect(r.result.status).toBe('done');
        expect(names(r)).toEqual(['Super strength(3)', 'Vial', 'Super attack(1)']);
    });

    test('skips one that is not held; a longer name is not taken for it', async () => {
        const r = await run(
            world()
                .inv('Super attack(3)', 1, { id: 3, ...DRINK })
                .inv('Attack potion(3)', 1, { id: 4, ...DRINK }),
        );
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toEndWith('drank Super attack');
        expect(names(r)).toEqual(['Super attack(2)', 'Attack potion(3)']);
    });

    test('starts with a monster on the bot, and does not wait for the fight to end', async () => {
        const w = world()
            .inv('Super strength(3)', 1, { id: 1, ...DRINK })
            .npc('Hellhound', 3222, 3219, { index: 5, options: ['Attack'], combatLevel: 122 })
            .fighting(5);
        const r = await run(w);
        expect(r.driver.state().tick - w.build().tick).toBeLessThan(10);
        expect(r.result.status).toBe('done');
        expect(names(r)).toEqual(['Super strength(2)']);
    });

    test('poisoned and low with no food, in combat: the dose is still drunk', async () => {
        const w = world()
            .inv('Antipoison(3)', 1, { id: 1, ...DRINK })
            .player({ hp: 3, maxHp: 80, inCombat: true })
            .message('You have been poisoned!');
        const r = await run(w, doses, { potions: ['Antipoison'] });
        expect(r.result.status).toBe('done');
        expect(names(r)).toEqual(['Antipoison(2)']);
    });

    test('with none held it refuses at preflight', async () => {
        const r = await run(world().inv('Vial', 1, { id: 229 }));
        expect(r.result.status).not.toBe('done');
        expect(r.result.reason).toContain('none of Super strength, Super attack in the inventory');
        expect(r.sends).toEqual([]);
    });

    test('a drink that never lands is tried again, then fails', async () => {
        const r = await run(world().inv('Super attack(3)', 1, { id: 3, ...DRINK }), () => undefined);
        expect(r.result.status).toBe('failed');
        expect(r.sends).toHaveLength(4);
    });
});
