// Part 5 when the temple of Mort'ton cannot finish Crafting: the route goes on to the ghasts and Entrana glass, and stops
// for anything that is not one of the temple's dead ends.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from '../lib/env';
import { definePlan, phase, type PlanResult } from '../lib/plan';
import wait from '../tasks/wait';
import { defineRoute, type LegRun, runRoute } from '../lib/route';
import { loadRoute } from '../lib/run-cli';
import { world } from './world';

const { def } = await loadRoute('ironman', REPO_ROOT);
const legs = def.legs.filter(l => ['mortton-temple', 'ghast-ranged', 'entrana-glass'].includes(l.name));

const result = (over: Partial<PlanResult>): PlanResult => ({
    task: 'plan',
    bot: 'tester',
    runId: 'run',
    status: 'done',
    reason: 'plan until met',
    params: {},
    durationMs: 0,
    loops: 0,
    stepRuns: {},
    lastStep: null,
    xpGained: {},
    levelsGained: {},
    inventoryDelta: {},
    finalPos: null,
    hp: null,
    inCombat: null,
    screenshots: [],
    logFile: '/logs/run.ndjson',
    phases: [],
    recent: [],
    ...over,
});
const OUT_OF_WORK = result({ status: 'failed', reason: 'nothing left to do', code: 'plan-idle', ranOut: true });
const DIED = result({ status: 'failed', reason: 'died', code: 'died' });

/** In Mort'ton with the quest under way: Crafting 82, nothing banked but `bank`. */
const inTown = () =>
    world()
        .player({ at: { x: 3490, z: 3290 } })
        .skill('Crafting', 82)
        .skill('Ranged', 40)
        .skill('Prayer', 83)
        .quests({ mortton: 'started', druidspirit: 'done', priestperil: 'done' });

const TO: Record<string, (s: BotWorldState) => BotWorldState> = {
    'ghast-ranged': s => world(s).skill('Ranged', 99).build(),
    'leave-morytania': s =>
        world(s)
            .player({ at: { x: 3093, z: 3243 } })
            .build(),
    'entrana-glass': s =>
        world(s)
            .skill('Crafting', 99)
            .player({ at: { x: 3047, z: 3236 } })
            .build(),
};

async function play(start: BotWorldState, temple: PlanResult, bank: Record<string, number> = {}) {
    let state = start;
    const ran: string[] = [];
    const runLeg = async (lr: LegRun) => {
        if (!lr.prepFor) ran.push(lr.leg.name);
        state = { ...(TO[lr.leg.name]?.(state) ?? state), tick: state.tick + 50 };
        return lr.leg.name === 'mortton-temple' ? temple : result({});
    };
    const r = await runRoute(defineRoute({ name: 'r', legs }), {
        bot: 'tester',
        tickMs: 200,
        stops: [],
        plan: spec => definePlan({ name: spec.plan ?? 'task', phases: [phase(wait, { ticks: 1 })] }),
        readState: () => state,
        bank: new Map(Object.entries({ Bucket: 10, ...bank })),
        runLeg,
        runPrep: runLeg,
        appendJournal: () => {},
        epilogue: () => {},
    });
    return { stop: r.stop, ran };
}

const ALL = ['mortton-temple', 'ghast-ranged', 'entrana-glass'];

describe("the temple of Mort'ton out of work", () => {
    test('with the serum gone, the glass finishes Crafting', async () => {
        const r = await play(inTown().inv('Coins', 34_000, { id: 995 }).build(), OUT_OF_WORK);
        expect(r).toMatchObject({ stop: { kind: 'complete' }, ran: ALL });
    });
    test('with the quest done and no coins for a set, the glass finishes Crafting', async () => {
        const w = inTown().quests({ mortton: 'done', druidspirit: 'done', priestperil: 'done' });
        const broke = await play(w.inv('Flamtaer hammer', 1, { id: 3678 }).build(), OUT_OF_WORK, { Coins: 100 });
        expect(broke).toMatchObject({ stop: { kind: 'complete' }, ran: ALL });
    });
    test('for no reason the plan knows, the route stops there', async () => {
        const w = inTown().inv('Coins', 34_000, { id: 995 }).inv('Serum 207 (3)', 1, { id: 3412 });
        const r = await play(w.inv('Ashes', 1, { id: 592 }).build(), OUT_OF_WORK);
        expect(r).toMatchObject({ stop: { kind: 'leg-incomplete', leg: 'mortton-temple' }, ran: ALL.slice(0, 1) });
    });
    test('two deaths are played on from, a third stops the route', async () => {
        const r = await play(inTown().inv('Coins', 34_000, { id: 995 }).build(), DIED);
        expect(r.ran).toEqual(['mortton-temple', 'mortton-temple', 'mortton-temple']);
        expect(r.stop).toMatchObject({ leg: 'mortton-temple', code: 'died' });
    });
});
