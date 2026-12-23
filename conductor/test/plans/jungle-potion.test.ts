// jungle-potion: a herb found in the Jogre cave is carried out before it is identified (Identify refuses in combat).
import { describe, expect, test } from 'bun:test';
import { planParams, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import plan, { CURES, JUNGLE_COINS } from '../../plans/jungle-potion';
import interact from '../../tasks/interact';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const CAVE = { x: 2866, z: 9517 };
const noJournal = { text: () => null, age: () => null };
const viewOf = (w: World, runs: Record<string, number> = {}) =>
    planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: runs[p.name] ?? 0 }])),
        last: null,
        bank: null,
        journal: noJournal as never,
        slayer: undefined,
    });
const picks = (v: PlanView) => plan.phases.find(p => (!p.when || p.when(v)) && !p.until?.(v))?.name;
const found = (at: { x: number; z: number }) =>
    world().player({ at, inCombat: true }).quests({ junglepotion: 'started' }).inv('Unidentified herb', 1, { id: 199 });

const params = (name: string) => planParams(plan).phases[plan.phases.findIndex(p => p.name === name)]?.params;

describe('jungle-potion: the cave herb', () => {
    test('underground it climbs out, as an escape, instead of identifying', () => {
        expect(picks(viewOf(found(CAVE)))).toBe('cave-out');
        const i = plan.phases.findIndex(p => p.name === 'cave-out');
        expect(planParams(plan).phases[i]?.params).toMatchObject({ escape: true });
    });

    const underground = world().player({ at: CAVE }).quests({ junglepotion: 'started' });

    test('with the darkness clue the wall is searched, as an escape a Jogre cannot refuse', () => {
        expect(picks(viewOf(underground.recentDialog(['It grows in darkness.'])))).toBe('cave-herb');
        expect(params('cave-herb')).toMatchObject({ escape: true });
    });

    test('with nothing to search for down there it climbs out: a herb held, or no clue after a restart', () => {
        const purse = underground.inv('Rogues purse', 1, { id: 1534 }).recentDialog(['It grows in darkness.']);
        expect(picks(viewOf(purse))).toBe('cave-out');
        expect(picks(viewOf(underground))).toBe('cave-out');
    });

    test('with no food and at most half HP it leaves the Jogres, and does not go back in', () => {
        const hurt = underground.player({ hp: 5 }).recentDialog(['It grows in darkness.']);
        expect(picks(viewOf(hurt))).toBe('cave-out');
        const above = hurt.player({ at: { x: 2824, z: 3117 } });
        expect(picks(viewOf(above))).toBeUndefined();
        expect(picks(viewOf(above.inv('Lobster', 1, { id: 379 })))).toBe('cave-in');
        expect(picks(viewOf(hurt.inv('Lobster', 1, { id: 379 })))).toBe('cave-herb');
    });

    test('the animation of a Jogre hit is not the search: done only once the herb shows', async () => {
        const wall = underground.player({ inCombat: true }).loc('Fungus covered Cavern wall', CAVE.x + 1, CAVE.z, {
            options: ['Search'],
        });
        const r = await simulate(interact, {
            params: params('cave-herb') as never,
            timeline: wall.series(30, (w, i) => {
                if (i >= 8) return w.recentDialog(['You find a herb.']);
                return i >= 2 ? w.player({ animId: 424 }) : w;
            }),
        });
        expect(r.result.status).toBe('done');
        expect(r.result.reason).toContain('You find a herb');
    });

    test('a failed climb or search is tried again', () => {
        for (const name of ['cave-herb', 'cave-out'])
            expect(plan.phases.find(p => p.name === name)).toMatchObject({ onFail: 'retry', maxFails: 4 });
    });

    test('above ground it is identified', () => {
        expect(picks(viewOf(found({ x: 2830, z: 3118 })))).toBe('identify');
    });
});

describe('jungle-potion: the cures for the Cave crawlers', () => {
    const out = world()
        .player({ at: { x: 2824, z: 3117 } })
        .quests({ junglepotion: 'started' })
        .recentDialog(['It grows in darkness.'])
        .inv('Rogues purse', 1, { id: 1534 });
    const rich = out.inv('Coins', JUNGLE_COINS);

    test('bought once with the last herb in hand, then it is handed in', () => {
        expect(picks(viewOf(rich))).toBe('cures');
        expect(params('cures')).toMatchObject({ npc: 'Jiminua', buy: [{ item: 'Antipoison(3)', count: CURES }] });
        expect(picks(viewOf(rich.inv('Antipoison(3)', 1, { id: 175 })))).toBe('hand-in');
    });

    test('without the coins, or after a shop that sold none, the quest goes on', () => {
        expect(picks(viewOf(out.inv('Coins', 300)))).toBe('hand-in');
        expect(picks(viewOf(rich, { cures: 1 }))).toBe('hand-in');
        expect(plan.phases.find(p => p.name === 'cures')?.onFail).toBe('continue');
    });

    test('not for an earlier herb', () => {
        const first = world()
            .player({ at: { x: 2809, z: 3086 } })
            .quests({ junglepotion: 'started' })
            .inv('Coins', JUNGLE_COINS)
            .inv('Snake weed', 1, { id: 1526 });
        expect(picks(viewOf(first.recentDialog(['kisses the ground'])))).toBe('hand-in');
    });
});

describe('jungle-potion: which herb counts', () => {
    const above = world()
        .player({ at: { x: 2809, z: 3086 } })
        .quests({ junglepotion: 'started' });
    const surplus = above.inv('Sito foil', 1, { id: 1528 });

    test('a surplus earlier herb with the next clue: it searches for the next one', () => {
        expect(picks(viewOf(surplus.recentDialog(['It clings to rocks for its existence.'])))).toBe('rock');
    });

    test('the herb asked for is handed in', () => {
        expect(picks(viewOf(surplus.recentDialog(['where the ground has been blackened'])))).toBe('hand-in');
    });

    test('with no clue in the history it asks Trufitus, herb held or not', () => {
        expect(picks(viewOf(surplus))).toBe('clue');
        expect(picks(viewOf(above))).toBe('clue');
    });
});

describe('jungle-potion: after a death on Karamja', () => {
    const dead = world()
        .player({ at: { x: 3222, z: 3218 } })
        .quests({ junglepotion: 'started' });

    test('it takes the fare from the bank, walks to the quay and sails back', () => {
        expect(picks(viewOf(dead))).toBe('refit');
        const paid = dead.inv('Coins', 300);
        expect(picks(viewOf(paid))).toBe('to-port-sarim');
        expect(picks(viewOf(paid.player({ at: { x: 3028, z: 3217 } })))).toBe('ship');
    });

    test('done, it goes nowhere', () => {
        expect(picks(viewOf(dead.quests({ junglepotion: 'done' })))).toBeUndefined();
    });
});
