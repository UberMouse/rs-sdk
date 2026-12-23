// nature-spirit: a death leaves the bot in Lumbridge, west of the Salve, with the quest begun and three items.
import { describe, expect, test } from 'bun:test';
import { planView } from '../../lib/plan/view';
import { toWield } from '../../lib/intents';
import plan from '../../plans/nature-spirit';
import { against } from '../../plans/lib/weapon';
import { ended } from '../view';
import { type World, world } from '../world';

const viewOf = (w: World, ran: string[] = [], text?: string) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, ended(ran.includes(p.name) ? 1 : 0)])),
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
/** It wields the Dragon dagger, whose quest is Lost City. */
const fighter = () => world().skill('Attack', 85).skill('Strength', 85);
const dead = fighter()
    .player({ at: LUMBRIDGE })
    .quests({ priestperil: 'done', zanaris: 'done', druidspirit: 'started' });

/** The world with that many prayer points left. */
const low = (w: World, points = 10): World => {
    const { build } = w;
    return Object.assign(Object.create(w) as World, {
        build: () => {
            const s = build.call(w);
            return { ...s, prayers: { ...s.prayers, prayerPoints: points } };
        },
    });
};

describe('nature-spirit after a death', () => {
    test('the bank, the amulet, a new sickle, and back to the holy barrier', () => {
        expect(picks(dead)).toBe('refit');
        const coins = dead.inv('Coins', 400);
        expect(picks(coins, ['refit', 'arm'])).toBe('amulet');
        const amulet = coins.equipment(AMULET);
        expect(picks(amulet, ['refit', 'arm'])).toBe('bar');
        expect(picks(amulet.inv('Silver bar', 1, { id: 2355 }), ['refit', 'arm'])).toBe('mould');
        expect(picks(amulet.inv(...SICKLE), ['refit', 'arm'])).toBe('back-to-barrier');
        // from a dungeon of the mainland too (Taverley's)
        const taverley = amulet.inv(...SICKLE).player({ at: { x: 2884, z: 9798 } });
        expect(picks(taverley, ['refit', 'arm'])).toBe('back-to-barrier');
        expect(picks(amulet.inv(...SICKLE).player({ at: { x: 3438, z: 9888 } }))).toBe('pass');
    });

    test('without its bar the plan has nothing left to do but end at the counter, where the route may wait logged out', () => {
        const at = dead
            .inv('Coins', 400)
            .equipment(AMULET)
            .player({ at: { x: 2658, z: 3316 } });
        const v = viewOf(at, ['refit', 'arm'], 'I need to look for Filliman Tarlock');
        const others = plan.phases.filter(p => p.name !== 'bar' && (!p.when || p.when(v)) && !p.until?.(v));
        expect(others.map(p => p.name)).toEqual([]);
    });

    test('an amulet lost in an earlier quest is fetched before this one starts', () => {
        const fresh = fighter()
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

    test('the prayer points are topped up after the sickle is made, on the way to Drezel, once', () => {
        const fresh = fighter().skill('Prayer', 83).quests({ priestperil: 'done' }).equipment(AMULET);
        const errand = fresh.player({ at: LUMBRIDGE }).inv('Silver bar', 1, { id: 2355 });
        expect(picks(low(errand))).toBe('mould');
        const made = fresh.player({ at: { x: 3274, z: 3184 } }).inv(...SICKLE);
        expect(picks(low(made))).toBe('to-altar');
        expect(picks(low(made.player({ at: { x: 3415, z: 3488 } })))).toBe('pray');
        expect(picks(low(made, 80))).toBe('start');
    });

    test('the fight with a visible ghast ends with it: the next is unseen until the pouch is used', () => {
        const { until } = plan.phases.find(p => p.name === 'ghasts')!;
        const swamp = dead.player({ at: { x: 3440, z: 3349 } });
        const ghast = (options: string[]) => viewOf(swamp.npc('Ghast', 3441, 3350, { options }));
        expect(until!(ghast(['Attack']))).toBe(false);
        expect(until!(ghast([]))).toBe(true);
    });

    test('one charge left is used, and an empty pouch, of the same name, is filled again', () => {
        const swamp = dead
            .player({ at: { x: 3440, z: 3349 } })
            .inv('Silver sickle(b)', 1, { id: 2963 })
            .equipment({ name: 'Dragon dagger', id: 1215 })
            .npc('Ghast', 3441, 3350, { id: 1052, options: [] })
            .message("That's two Ghasts, 1 more to kill.");
        expect(picks(swamp.inv('Druid pouch', 1, { id: 2958 }))).toBe('reveal');
        expect(picks(swamp.inv('Druid pouch', 1, { id: 2957 }))).toBe('cast-sickle');
    });

    test('a ghast made visible at the edge of the swamp is fought where it stands', () => {
        const { params } = plan.phases.find(p => p.name === 'ghasts')!;
        const { area } = params as { area: { x: number; z: number; radius: number } };
        // where one was lost at 20% health (conductor4w9, 2026-12-23)
        expect(Math.max(Math.abs(3455 - area.x), Math.abs(3359 - area.z))).toBeLessThan(area.radius);
    });

    const BOW = { name: 'Shortbow', id: 841 };
    const DAGGER = ['Dragon dagger', 1, { id: 1215 }] as const;

    test('back with the bow wielded and the dagger in the pack, it is wielded before a ghast is made visible', () => {
        const ready = dead
            .player({ at: { x: 3440, z: 3349 } })
            .inv('Silver sickle(b)', 1, { id: 2963 })
            .inv('Druid pouch', 3, { id: 2958 });
        const armed = ready.inv('Mithril scimitar', 1, { id: 1329 }).inv(...DAGGER);
        for (const w of [armed, armed.equipment(BOW)]) {
            expect(picks(w)).toBe('wield');
            const { params } = plan.phases.find(p => p.name === 'wield')!;
            expect(params).toEqual({ equip: [against('ghast_vis')] });
            expect(toWield(against('ghast_vis'), viewOf(w))).toBe('Dragon dagger');
        }
        expect(picks(ready.equipment({ name: 'Dragon dagger', id: 1215 }))).not.toBe('wield');
        // none at all: it goes on with what is worn
        expect(picks(ready.equipment(BOW))).not.toBe('wield');
    });

    test('with the dagger only in the bank, one bank visit takes it before the way back', () => {
        const bow = dead.equipment(BOW);
        expect(picks(bow, ['refit'])).toBe('arm');
        const { params } = plan.phases.find(p => p.name === 'arm')!;
        expect((params as { withdraw: unknown[] }).withdraw).toEqual([against('ghast_vis')]);
        expect(picks(bow, ['refit', 'arm'])).toBe('amulet');
        expect(picks(bow.inv(...DAGGER), ['refit'])).toBe('amulet');
    });
});
