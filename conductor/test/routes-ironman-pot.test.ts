// Priest in Peril with its Pot gone: an ordinary death can take the tutorial's one, and no bank holds another.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { definePlan, phase, type PlanResult } from '../lib/plan';
import { defineRoute } from '../lib/route';
import { type RouteDeps, runRoute } from '../lib/route-run';
import { defineTask } from '../lib/task';
import route from '../routes/ironman-3-quests-crafting';
import { type World, world } from './world';

const PRIEST = route.legs.find(l => l.name === 'priest-in-peril')!;
const fresh = () =>
    ['Attack', 'Strength', 'Defence', 'Ranged', 'Magic', 'Prayer'].reduce(
        (w, skill) => w.skill(skill, 60),
        world()
            .player({ at: { x: 3200, z: 3400 } })
            .quests({}),
    );
const withPot = (w: World) => w.inv('Pot', 1, { id: 1931 });

const stub = defineTask({
    name: 'stub',
    description: 'stands for what a leg or prep runs',
    params: z.object({}),
    steps: [],
});

/** The leg alone, each run doing what it is for: what ran, and what was in the bank's record when it did. */
async function play(start: World, bank: Record<string, number>, seen = true) {
    let at = start;
    const ran: string[] = [];
    let opened = 0;
    const runLeg: RouteDeps['runLeg'] = async lr => {
        const name = lr.leg.name;
        ran.push(name);
        if (name === 'pot-coins') at = at.inv('Coins', 10, { id: 995 });
        if (name === 'pot-again') at = withPot(at);
        if (name === 'priest-kit')
            at = withPot(at).inv('Coins', 100_000, { id: 995 }).inv('Swordfish', 10, { id: 373 }).inv('Bronze pickaxe');
        if (name === 'priest-in-peril') at = at.quests({ priestperil: 'done' });
        return {
            status: 'done',
            reason: 'stub',
            runId: name,
            phases: [],
            recent: [],
            xpGained: {},
        } as unknown as PlanResult;
    };
    const record = new Map(Object.entries(bank));
    const result = await runRoute(defineRoute({ name: 'pot', legs: [PRIEST] }), {
        bot: 'tester',
        stops: [],
        plan: spec => definePlan({ name: spec.name, phases: [phase(stub, {})] }),
        readState: () => at.build(),
        runLeg,
        runPrep: runLeg,
        appendJournal: () => {},
        ...(seen ? { bank: record } : { openBank: async () => (opened++, { bank: record }) }),
    } as RouteDeps);
    return { ran, opened, result };
}

const BOUGHT = ['pot-coins', 'pot-again', 'priest-kit', 'priest-in-peril'];
const AS_EVER = ['priest-kit', 'priest-in-peril'];

describe('priest-in-peril and the Pot', () => {
    test('none in the pack or the bank: one is bought, with a coin fetched first, then the kit', async () => {
        expect((await play(fresh(), { Coins: 5000 })).ran).toEqual(BOUGHT);
    });

    test('with 10 coins and a free slot already, only the shop is added', async () => {
        const { ran } = await play(fresh().inv('Coins', 40, { id: 995 }), { Coins: 5000 });
        expect(ran.filter(r => r.startsWith('pot-'))).toEqual(['pot-again']);
    });

    test('with no bank record the bank is read before anything is bought', async () => {
        const gone = await play(fresh(), { Coins: 5000 }, false);
        expect([gone.opened > 0, gone.ran]).toEqual([true, BOUGHT]);
        const banked = await play(fresh(), { Coins: 5000, Pot: 1 }, false);
        expect(banked.ran).toEqual(AS_EVER);
    });

    test.each([
        ['the bank holds one', fresh(), { Coins: 5000, Pot: 1 }],
        ['the pack holds one', withPot(fresh()), { Coins: 5000 }],
    ])('%s: the leg plays as before', async (_, start, bank) => {
        expect((await play(start, bank)).ran).toEqual(AS_EVER);
    });
});
