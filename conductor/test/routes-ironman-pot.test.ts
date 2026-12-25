// Priest in Peril with its Pot or its pickaxe gone: an ordinary death can take the tutorial's, and no bank holds another.
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod/v4';
import { definePlan, phase, type PlanResult } from '../lib/plan';
import { restockBook } from '../lib/restock';
import { defineRoute, type Leg } from '../lib/route';
import { type RouteDeps, runRoute } from '../lib/route-run';
import { defineTask } from '../lib/task';
import route from '../routes/ironman-3-quests-crafting';
import { type World, world } from './world';

const PRIEST = route.legs.find(l => l.name === 'priest-in-peril')!;
const OTHER: Leg = { name: 'other', plan: 'other', until: v => v.level('Cooking') >= 10 };
const fresh = () =>
    ['Attack', 'Strength', 'Defence', 'Ranged', 'Magic', 'Prayer', 'Mining', 'Cooking'].reduce(
        (w, skill) => w.skill(skill, skill === 'Cooking' ? 1 : 60),
        world()
            .player({ at: { x: 3200, z: 3400 } })
            .quests({}),
    );
const withPot = (w: World) => w.inv('Pot', 1, { id: 1931 });
const withPick = (w: World) => w.inv('Bronze pickaxe', 1, { id: 1265 });
const BANK = { Coins: 5000 };

const stub = defineTask({
    name: 'stub',
    description: 'stands for what a leg or prep runs',
    params: z.object({}),
    steps: [],
});

const dir = mkdtempSync(join(tmpdir(), 'pot-'));
afterAll(() => rmSync(dir, { recursive: true }));

interface Setup {
    bank?: Record<string, number>;
    /** The bank has not been seen: the route has to open it. */
    unseen?: boolean;
    legs?: Leg[];
    /** A death in the leg's first run, before the quest is begun, takes the pack. */
    dies?: boolean;
    soldOut?: boolean;
}

/** The route, each run doing what it is for: what ran, and how it ended. */
async function play(start: World, { bank = BANK, unseen, legs = [PRIEST], dies, soldOut }: Setup = {}) {
    let at = start;
    const ran: string[] = [];
    let opened = 0;
    const runLeg: RouteDeps['runLeg'] = async lr => {
        const name = lr.leg.name;
        ran.push(name);
        const end = { status: 'done', reason: 'stub', runId: name, phases: [], recent: [], xpGained: {} };
        if (soldOut && name === 'pot-again') {
            const lacks = [{ shop: 'Shop keeper', item: 'Pot', short: 1, each: 10 }];
            return { ...end, status: 'failed', soldOut: lacks, atCounter: true } as unknown as PlanResult;
        }
        if (dies && name === 'priest-in-peril' && ran.filter(r => r === name).length === 1) {
            at = fresh();
            return { ...end, status: 'failed', code: 'died' } as unknown as PlanResult;
        }
        if (name === 'kit-coins') at = at.inv('Coins', 10, { id: 995 });
        if (name === 'pickaxe-again') at = withPick(at);
        if (name === 'pot-again') at = withPot(at);
        if (name === 'priest-kit')
            at = withPick(withPot(at)).inv('Coins', 100_000, { id: 995 }).inv('Swordfish', 10, { id: 373 });
        if (name === 'priest-in-peril') at = at.quests({ priestperil: 'done' });
        if (name === 'other') at = at.skill('Cooking', 10);
        return end as unknown as PlanResult;
    };
    const record = new Map(Object.entries(bank));
    const result = await runRoute(defineRoute({ name: 'pot', legs }), {
        bot: 'tester',
        stops: [],
        plan: spec => definePlan({ name: spec.name, phases: [phase(stub, {})] }),
        readState: () => at.build(),
        runLeg,
        runPrep: runLeg,
        appendJournal: () => {},
        wallNow: () => 0,
        goOn: { restocks: restockBook({ path: join(dir, `${Math.random()}.json`), warn: () => {}, now: () => 0 }) },
        ...(unseen ? { openBank: async () => (opened++, { bank: record }) } : { bank: record }),
    } as RouteDeps);
    return { ran, opened, result };
}

const AS_EVER = ['priest-kit', 'priest-in-peril'];
const BOTH = ['kit-coins', 'pickaxe-again', 'pot-again', ...AS_EVER];

describe('priest-in-peril with its Pot or pickaxe gone', () => {
    test('neither anywhere: a coin is fetched, both are bought, then the kit', async () => {
        expect((await play(fresh())).ran).toEqual(BOTH);
    });

    test.each([
        ['pot-again', withPick(fresh()), BANK],
        ['pot-again', fresh(), { ...BANK, 'Rune pickaxe': 1 }],
        ['pickaxe-again', withPot(fresh()), BANK],
        ['pickaxe-again', fresh(), { ...BANK, Pot: 1 }],
    ])('only %s is missing: only it is bought', async (bought, start, bank) => {
        expect((await play(start, { bank })).ran).toEqual(['kit-coins', bought, ...AS_EVER]);
    });

    test.each([
        ['banked', fresh(), { ...BANK, Pot: 1, 'Bronze pickaxe': 1 }],
        ['held', withPick(withPot(fresh())), BANK],
        ['worn', withPot(fresh()).equipment({ name: 'Bronze pickaxe', id: 1265 }), BANK],
    ])('both %s: the leg plays as before', async (_, start, bank) => {
        expect((await play(start, { bank })).ran).toEqual(AS_EVER);
    });

    test('with no bank record the bank is read before anything is bought', async () => {
        const gone = await play(fresh(), { unseen: true });
        expect([gone.opened > 0, gone.ran]).toEqual([true, BOTH]);
        const banked = await play(fresh(), { unseen: true, bank: { ...BANK, Pot: 1, 'Bronze pickaxe': 1 } });
        expect(banked.ran).toEqual(AS_EVER);
    });

    test('a death before the Roald talk: both are bought again when the leg is played again', async () => {
        const { ran } = await play(fresh(), { legs: [PRIEST, OTHER], dies: true });
        expect(ran.slice(0, BOTH.length)).toEqual(BOTH);
        expect(ran.slice(BOTH.length).filter(r => r !== 'other')).toEqual(BOTH);
    });

    test('a sold-out Pot: the route waits for the shelf, the leg is not put off', async () => {
        const { result } = await play(withPick(fresh()), { soldOut: true });
        expect(result.stop.kind).toBe('restock');
    });
});
