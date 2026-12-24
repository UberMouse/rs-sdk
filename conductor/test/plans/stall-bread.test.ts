// Where the bread of Death Plateau and Merlin's Crystal comes from: the Baker, then the stall beside him, never back.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readRecording, StateDecoder } from '../../core/drivers/recording';
import { definePlan, type PlanView } from '../../lib/plan';
import { planView } from '../../lib/plan/view';
import { type StallOwner, theftMemory } from '../../lib/theft-memory';
import deathPlateau from '../../plans/death-plateau';
import { breadToHold } from '../../plans/lib/stall-bread';
import merlinsPrep from '../../plans/merlins-prep';
import { simulatePlan } from '../simulate';
import { type World, world } from '../world';

const plan = definePlan({
    name: 'bread',
    description: 'ten Bread',
    until: v => v.inv('Bread') >= 10,
    phases: breadToHold(10, () => true),
});
interface Seen {
    robbed?: StallOwner[];
    sold?: number;
}
const view = (w: World, { robbed = [], sold = 0 }: Seen = {}): PlanView => {
    const thefts = theftMemory({ robbed: Object.fromEntries(robbed.map(o => [o, 0])), last: null });
    return planView(w.build(), {
        def: plan,
        summaries: new Map(plan.phases.map(p => [p.name, { runs: 0 }])),
        last: null,
        bank: new Map(),
        thefts,
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
        counted: new Map([['no-bread', sold]]),
    } as never);
};
const pick = (w: World, seen?: Seen) => plan.phases.find(p => !p.when || p.when(view(w, seen)))?.name;
const square = world()
    .player({ at: { x: 2656, z: 3312 } })
    .skill('Thieving', 70);
const market = square.inv('Coins', 1000, { id: 995 });
const beside = market.player({ at: { x: 2670, z: 3310 } });
const full = beside.loc("Baker's stall", 2667, 3310, { options: ['Steal from'] });
/** The next phase with the thefts given up. */
const without = (w: World, seen: Seen) =>
    plan.phases.find(p => p.name !== 'steal-bread' && (!p.when || p.when(view(w, seen))))?.name;

describe('bread of the market', () => {
    test('is bought of the Baker, and stolen beside him once he has none or the coins are short', () => {
        expect(pick(market)).toBe('buy-bread');
        expect(pick(market, { sold: 1 })).toBe('to-stall');
        expect(pick(square.inv('Coins', 50, { id: 995 }))).toBe('to-stall');
        expect(pick(full, { sold: 1 })).toBe('steal-bread');
        expect(pick(beside, { sold: 1 })).toBe('stall-refill');
    });

    test('a new process that knows of a theft goes to the stall, not back to the Baker', () => {
        const robbed: Seen = { robbed: ['Baker'] };
        expect(pick(market, robbed)).toBe('to-stall');
        expect(pick(full, robbed)).toBe('steal-bread');
        expect(pick(beside, robbed)).toBe('stall-refill');
        // the silver merchant's grudge is his own
        expect(pick(market, { robbed: ['Silver merchant'] })).toBe('buy-bread');
    });

    test('nobody robbed is ever talked to: no thief finds the Baker in any phase, whatever else holds', () => {
        const buy = plan.phases.find(p => p.name === 'buy-bread')!;
        for (const w of [market, beside, full, market.skill('Thieving', 1)])
            for (const sold of [0, 1]) expect(buy.when!(view(w, { robbed: ['Baker'], sold }))).toBe(false);
    });

    test('nor once the stall itself failed him: neither theft given up on leads back to the shop', () => {
        const poor = square.player({ at: { x: 2670, z: 3310 } }).loc("Baker's stall", 2667, 3310);
        for (const [w, seen] of [
            [full, { sold: 1 }],
            [full, { robbed: ['Baker'] }],
            [poor.inv('Coins', 50, { id: 995 }), {}],
        ] as [World, Seen][])
            expect(without(w, seen)).not.toBe('buy-bread');
    });

    test('no other plan asks the Baker: each of these two holds back after a theft, by its own test', () => {
        const plans = join(import.meta.dir, '../../plans');
        const asking = [...new Bun.Glob('**/*.ts').scanSync(plans)].filter(f =>
            /'\^?Baker\$?'/.test(readFileSync(join(plans, f), 'utf8').replace(/robbed\('Baker'\)/g, '')),
        );
        expect(asking.toSorted()).toEqual(['lib/baker.ts', 'lib/stall-bread.ts']);
    });

    // the thefts of test/plans/fresh-knights.test.ts: another thief in step has the loot every time
    test('a theft another thief was first at is tried again, as long as he stays', async () => {
        const states = ['lost-theft', 'lost-theft-after'].flatMap(name => {
            const dec = new StateDecoder();
            const file = join(import.meta.dir, `../fixtures/${name}.ticks.ndjson.gz`);
            return readRecording(file).records.flatMap(r => (r.k === 'p' ? [dec.decode(r.d, r.x)] : []));
        });
        const first = states[0]!;
        let clicks = 0;
        const { result } = await simulatePlan(plan, {
            timeline: [first],
            react: (a, clicked) => {
                if (a.type !== 'interactLoc') return undefined;
                clicks++;
                return s => ({ ...states.findLast(r => r.tick - first.tick <= s.tick - clicked.tick)!, tick: s.tick });
            },
            stops: [{ kind: 'ticks', ticks: 400 }],
        });
        expect([result.status, result.code]).toEqual(['done', undefined]);
        expect(clicks).toBeGreaterThan(30);
    });

    test('no theft under attack, which the stall refuses', () => {
        const guard = full
            .npc('Guard', 2670, 3311, { inCombat: true, attacking: true, combatLevel: 21 })
            .player({ at: { x: 2670, z: 3310 }, inCombat: true });
        expect(pick(guard, { sold: 1 })).toBe('stall-refill');
    });

    test('Death Plateau and the crystal take it this way', () => {
        for (const def of [deathPlateau, merlinsPrep])
            expect(def.phases.map(p => p.name)).toEqual(
                expect.arrayContaining(['to-stall', 'steal-bread', 'stall-refill', 'buy-bread']),
            );
    });
});
