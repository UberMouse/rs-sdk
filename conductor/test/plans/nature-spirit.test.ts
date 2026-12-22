// nature-spirit: a death leaves the bot in Lumbridge, west of the Salve, with the quest begun and three items.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/nature-spirit';
import { type World, world } from '../world';

const viewOf = (w: World, ran: string[] = [], text?: string) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: ran.includes(p.name) ? 1 : 0 }])),
        last: null,
        bank: null,
        journal: { text: () => text, age: () => (text === undefined ? undefined : 1) } as never,
        slayer: undefined,
    });
const picks = (w: World, ran: string[] = [], text = 'I need to look for Filliman Tarlock') => {
    const v = viewOf(w, ran, text);
    return plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
};
const LUMBRIDGE = { x: 3222, z: 3218 };
const AMULET = { name: 'Ghostspeak amulet', id: 552 };
const SICKLE = ['Silver sickle', 1, { id: 2961 }] as const;
const dead = world().player({ at: LUMBRIDGE }).quests({ priestperil: 'done', druidspirit: 'started' });

describe('nature-spirit after a death', () => {
    test('the bank, the amulet, a new sickle, and back to the holy barrier', () => {
        expect(picks(dead)).toBe('refit');
        const coins = dead.inv('Coins', 400);
        expect(picks(coins, ['refit'])).toBe('amulet');
        const amulet = coins.equipment(AMULET);
        expect(picks(amulet, ['refit'])).toBe('bar');
        expect(picks(amulet.inv('Silver bar', 1, { id: 2355 }), ['refit'])).toBe('mould');
        expect(picks(amulet.inv(...SICKLE), ['refit'])).toBe('back-to-barrier');
        expect(picks(amulet.inv(...SICKLE).player({ at: { x: 3438, z: 9888 } }))).toBe('pass');
    });

    test('an amulet lost in an earlier quest is fetched before this one starts', () => {
        const fresh = world()
            .player({ at: LUMBRIDGE })
            .quests({ priestperil: 'done' })
            .inv('Coins', 100)
            .inv('Silver bar', 1, { id: 2355 });
        expect(picks(fresh)).toBe('amulet');
        expect(picks(fresh.equipment(AMULET))).toBe('mould');
    });

    test('in the swamp it goes on, sickle or not', () => {
        const swamp = dead.player({ at: { x: 3440, z: 3400 } }).equipment(AMULET);
        expect(picks(swamp.inv(...SICKLE))).toBe('to-bank');
    });

    test('the pouch lost after the blessing ends the plan: nobody gives another', () => {
        const blessed = 'Filliman has blessed the silver sickle for me.';
        expect(plan.until!(viewOf(dead, [], blessed))).toBe(true);
        expect(plan.until!(viewOf(dead.inv('Druid pouch', 1, { id: 2957 }), [], blessed))).toBe(false);
        expect(plan.until!(viewOf(dead, [], 'I need to look for Filliman Tarlock'))).toBe(false);
        expect(plan.until!(viewOf(dead))).toBe(false);
    });

    test('the ghasts are fought with the best weapon held, a bow in the hand or none', () => {
        const { params } = plan.phases.find(p => p.name === 'ghasts')!;
        const weapon = (w: World) => (typeof params === 'function' ? params(viewOf(w)) : params).weapon;
        const armed = dead.inv('Mithril scimitar', 1, { id: 1329 }).inv('Dragon dagger', 1, { id: 1215 });
        expect(weapon(armed)).toBe('Dragon dagger');
        expect(weapon(armed.equipment({ name: 'Shortbow', id: 841 }))).toBe('Dragon dagger');
        expect(weapon(dead)).toBeUndefined();
    });
});
