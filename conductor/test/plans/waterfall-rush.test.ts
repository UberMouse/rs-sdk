// The Waterfall Quest from nothing at 10 Hitpoints (conductor/docs/route-342k.md, Part I): the prayer in each hostile place, the runes
// left outside the tomb, and the 18 runes on the pillars before the amulet (a wrong statue costs 20 Hitpoints).
import { describe, expect, test } from 'bun:test';
import { dropWatch } from '../../lib/hidden-drops';
import type { BotWorldState } from '../../../sdk/types';
import type { PlanView } from '../../lib/plan';
import type { WatchedItem } from '../../lib/ground-owner';
import { planView } from '../../lib/plan/view';
import plan from '../../plans/waterfall-rush';
import pickup from '../../tasks/pickup';
import { consume, type React } from '../react';
import { simulate } from '../simulate';
import { world, type World } from '../world';

const phaseOf = (name: string) => plan.phases.find(p => p.name === name)!;
const names = plan.phases.map(p => p.name);
const planOf = (w: World, summaries = new Map()) =>
    planView(w.build(), {
        def: plan,
        summaries,
        last: null,
        bank: null,
        journal: { text: () => null, age: () => null } as never,
        slayer: undefined,
    });
const runesParams = (v: PlanView) => (phaseOf('take-runes').params as (v: PlanView) => object)(v);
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
        expect(runesParams(planOf(world()))).toMatchObject({ ignoreAttackers: true, maxWaitTicks: 5 });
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

const DROP = { x: 2560, z: 3444 };
const RUNES = { 'Air rune': 556, 'Earth rune': 557, 'Water rune': 555 };
/** The tick of the drop, 10 after the bot came to the tombstone; it is below from 12 after it (c6fresh2, the public run). */
const DROPPED = 20;

/** A rune taken goes from the ground to the pack. */
const taking: React = (action, state) => {
    if (action.type !== 'pickupItem') return consume(action, state);
    const g = state.groundItems.find(i => i.id === action.itemId)!;
    return s =>
        world({ ...s, groundItems: s.groundItems.filter(i => i.id !== g.id) })
            .inv(g.name, g.count)
            .build();
};

/** The dropped runes looked for `back` ticks after the drop, Bob standing about; they lie there for `lie` ticks. */
async function runesTaken(back: number, lie = 300) {
    const scene = (tick: number): World => {
        if (tick >= DROPPED + 12 && tick < DROPPED + back) return world().player({ at: { x: 2554, z: 9844 } });
        const at = tick < DROPPED - 10 ? { x: 2566, z: 3396 } : DROP;
        let w = world().player({ at }).otherPlayer('Bob', 2, { x: 2565, z: 3450 });
        if (tick >= DROPPED && tick < DROPPED + lie)
            for (const [name, id] of Object.entries(RUNES))
                w = w.ground(name, DROP.x, DROP.z, 6, { id, origin: 'own' });
        return w;
    };
    const watch = dropWatch();
    const states = Array.from({ length: DROPPED + 340 }, (_, tick) => watch(scene(tick).tick(tick).build()));
    const timeline = states.slice(DROPPED + back);
    return simulate(pickup, { params: runesParams(planOf(world(timeline[0]!))), timeline, react: taking });
}

const after = (runs: number) => new Map([['take-runes', { runs }]]);

describe('the runes at the tombstone, another player in view', () => {
    const takes = ['take Air rune', 'take Earth rune', 'take Water rune'];

    // free from 92 to 104 ticks after the drop, and again once the bot has been back for 101
    test.each([88, 92, 98, 104, 120])('back %i ticks after the drop: taken, after a wait if need be', async back => {
        const r = await runesTaken(back);
        expect(r.result.reason).toBe('finish: holding every requested item');
        expect(r.sends).toEqual(takes);
    });

    test('none lying there is known in 5 ticks', async () => {
        const r = await runesTaken(120, 100);
        expect(r.result.reason).toContain('no Air rune appeared in the area within 2s');
    });

    test('new ones are fetched after two looks, but not while they lie there', () => {
        const twice = new Map([['take-runes', { runs: 2 }]]);
        const left = phaseOf('back-for-runes').when!;
        const there = world()
            .player({ at: DROP })
            .inv("Glarial's amulet", 1, { id: 295 })
            .inv("Glarial's urn", 1, { id: 296 });
        expect(left(planOf(there, twice))).toBe(true);
        const lying = there.ground('Air rune', DROP.x, DROP.z, 6, { id: 556, origin: 'own' });
        expect(left(planOf(lying, twice))).toBe(false);
    });

    test('three looks, and what lies there may still not be taken: new ones are fetched', () => {
        const left = (w: World, runs: number) => phaseOf('back-for-runes').when!(planOf(w, after(runs)));
        const looks = (w: World, runs: number) => phaseOf('take-runes').when!(planOf(w, after(runs)));
        const there = world()
            .player({ at: DROP })
            .inv("Glarial's amulet", 1, { id: 295 })
            .inv("Glarial's urn", 1, { id: 296 });
        const rune = (origin: 'own' | 'unseen' | 'revealed') =>
            there.ground('Water rune', DROP.x, DROP.z, 1, { id: 555, origin });
        // Bob stands on them; one rune is his; the bot logged in again and does not know its own
        const s = rune('own').build();
        const under = world({ ...s, groundItems: s.groundItems.map((g): WatchedItem => ({ ...g, hidden: 'made' })) });
        for (const w of [under, rune('revealed'), rune('unseen')]) {
            expect([left(w, 2), looks(w, 2)]).toEqual([false, true]);
            expect([left(w, 3), looks(w, 3)]).toEqual([true, false]);
        }
        // one that may be taken is looked for longer, not for good
        expect([left(rune('own'), 3), looks(rune('own'), 3)]).toEqual([false, true]);
        expect(left(rune('own'), 6)).toBe(true);
        expect(phaseOf('take-runes').maxFails).toBeGreaterThan(6);
    });

    test('the prayer is flicked through a wait', () => {
        const held = (w: World) => {
            const s = w.ground('Air rune', DROP.x, DROP.z, 6, { id: 556, origin: 'own' }).build();
            return world({ ...s, groundItems: s.groundItems.map((g): WatchedItem => ({ ...g, hidden: 'unwatched' })) });
        };
        const prayers = { activePrayers: [], prayerPoints: 40, prayerLevel: 47 } as BotWorldState['prayers'];
        prayers.activePrayers[14] = true;
        const praying = world({ ...world().player({ at: DROP }).build(), prayers });
        expect(runesParams(planOf(held(praying)))).toMatchObject({ maxWaitTicks: 110, protect: 'Protect from Melee' });
        expect(runesParams(planOf(held(world().player({ at: DROP }))))).not.toHaveProperty('protect');
    });
});

/** The first phase from the rune shop in Yanille, on that floor. */
const firstOn = (level: number) => {
    const w = world().player({ at: { x: 2595, z: 3088, level } });
    const v = planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
        last: null,
        bank: null,
        journal: { text: () => null, age: () => null } as never,
        slayer: undefined,
    });
    return plan.phases.find(p => !p.when || p.when(v))?.name;
};

test('it starts from an upper floor as from the ground', () => {
    expect(firstOn(0)).toBeDefined();
    expect(firstOn(1)).toBe(firstOn(0)!);
});
