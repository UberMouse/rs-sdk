// Part 8 when other players have the Bone Yard: the ghasts do the rest of Prayer, and nothing of them runs otherwise.
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from '../lib/env';
import { definePlan, phase, type PlanResult } from '../lib/plan';
import { defineRoute, type LegRun, routeView, runRoute } from '../lib/route';
import { loadRoute } from '../lib/run-cli';
import wait from '../tasks/wait';
import { world } from './world';

const { def } = await loadRoute('ironman', REPO_ROOT);
const YARD = 'bone-yard-prayer';
const GHASTS = 'ghast-prayer';
const legs = def.legs.filter(l => [YARD, GHASTS].includes(l.name));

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
const idle = (deadEnd?: string) =>
    result({ status: 'failed', reason: 'idle', code: 'plan-idle', ranOut: true, ...(deadEnd && { deadEnd }) });

/** Plays the two legs; `yard` is how the yard's plan ends each time, the last for good. A plan that ends done has Prayer 99. */
async function play(...yard: PlanResult[]) {
    let state: BotWorldState = world()
        .player({ at: { x: 3094, z: 3492 } })
        .skill('Prayer', 92)
        .skill('Herblore', 93)
        .build();
    const ran: string[] = [];
    const runLeg = async (lr: LegRun) => {
        ran.push(lr.leg.name);
        const r = lr.leg.name === YARD ? (yard.length > 1 ? yard.shift()! : yard[0]!) : result({});
        const next = r.status === 'done' ? world(state).skill('Prayer', 99).build() : state;
        state = { ...next, tick: state.tick + 50 };
        return r;
    };
    const r = await runRoute(defineRoute({ name: 'r', legs }), {
        bot: 'tester',
        tickMs: 200,
        stops: [],
        plan: spec => definePlan({ name: spec.plan ?? 'task', phases: [phase(wait, { ticks: 1 })] }),
        readState: () => state,
        bank: new Map([['Swordfish', 100]]),
        runLeg,
        runPrep: runLeg,
        appendJournal: () => {},
        epilogue: () => {},
    });
    return { stop: r.stop, ran };
}

const at = (x: number, z: number, pouch: boolean) => {
    const w = world().player({ at: { x, z } }).skill('Prayer', 92);
    return (pouch ? w.inv('Druid pouch', 5, { id: 2958 }) : w).build();
};

describe('the Bone Yard leg', () => {
    test('finished there, the ghasts are met', async () => {
        expect(await play(result({}))).toMatchObject({ stop: { kind: 'complete' }, ran: [YARD] });
    });
    test('crowded, the ghasts do the rest', async () => {
        expect(await play(idle('crowded'))).toMatchObject({ stop: { kind: 'complete' }, ran: [YARD, GHASTS] });
    });
    test('a death on the way out is played on from', async () => {
        const died = result({ status: 'failed', reason: 'died', code: 'died' });
        const r = await play(died, idle('crowded'));
        expect(r).toMatchObject({ stop: { kind: 'complete' }, ran: [YARD, YARD, GHASTS] });
    });
    test('out of work for no reason the plan knows stops the route', async () => {
        expect((await play(idle())).stop).toMatchObject({ kind: 'leg-incomplete', leg: YARD });
    });
});

describe('a restart in the middle of the hunt', () => {
    const out = legs[0]!.prep!.find(p => p.name === 'walk-out')!;
    test('is not walked out of the swamp first; a Slayer kill in Morytania is', () => {
        expect(out.until(routeView(at(3462, 3382, true), new Map()))).toBe(true);
        expect(out.until(routeView(at(3462, 3382, false), new Map()))).toBe(false);
        expect(out.until(routeView(at(2900, 9766, true), new Map()))).toBe(false);
    });
});
