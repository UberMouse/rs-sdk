// Part 5 when the temple of Mort'ton cannot finish Crafting: the route goes on to the ghasts and Entrana glass, and stops
// for anything that is not one of the temple's dead ends.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import { REPO_ROOT } from '../lib/env';
import type { FailureLedger, LegFailure } from '../lib/leg-failures';
import { paceStore } from '../lib/pace-record';
import { definePlan, phase, type PlanResult } from '../lib/plan';
import wait from '../tasks/wait';
import { defineRoute } from '../lib/route';
import { type LegRun, runRoute } from '../lib/route-run';
import { loadRoute } from '../lib/run-cli';
import mortton, { MORTTON_DEAD_ENDS } from '../plans/mortton-temple';
import { simulatePlan } from './simulate';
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
const ranOut = (deadEnd?: string) =>
    result({
        status: 'failed',
        reason: 'nothing left to do',
        code: 'plan-idle',
        ranOut: true,
        ...(deadEnd && { deadEnd }),
    });
const DIED = result({ status: 'failed', reason: 'died', code: 'died' });

/** In Mort'ton with the quest under way: Crafting 82. */
const inTown = () =>
    world()
        .player({ at: { x: 3490, z: 3290 } })
        .skill('Crafting', 82)
        .skill('Ranged', 40)
        .skill('Prayer', 83)
        .inv('Druid pouch', 1, { id: 2958 }) // Nature Spirit's, without which there are no ghasts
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

async function play(
    start: BotWorldState,
    temple: PlanResult | (() => Promise<PlanResult>),
    more: Partial<Parameters<typeof runRoute>[1]> = {},
) {
    let state = start;
    const ran: string[] = [];
    const runLeg = async (lr: LegRun) => {
        if (!lr.prepFor) ran.push(lr.leg.name);
        state = { ...(TO[lr.leg.name]?.(state) ?? state), tick: state.tick + 50 };
        if (lr.leg.name !== 'mortton-temple') return result({});
        return typeof temple === 'function' ? temple() : temple;
    };
    const r = await runRoute(defineRoute({ name: 'r', legs }), {
        bot: 'tester',
        tickMs: 200,
        stops: [],
        plan: spec => definePlan({ name: spec.plan ?? 'task', phases: [phase(wait, { ticks: 1 })] }),
        readState: () => state,
        bank: new Map([['Bucket', 10]]),
        runLeg,
        runPrep: runLeg,
        appendJournal: () => {},
        epilogue: () => {},
        ...more,
    });
    return { stop: r.stop, ran };
}

/** Beside a sick Razmire with a holy dose for him, which never reaches him: no click of ours is answered. */
const outOfReach = () =>
    world(inTown().build())
        .player({ at: { x: 3488, z: 3296 }, hp: 60, maxHp: 67 })
        .skill('Herblore', 60)
        .inv('Coins', 20_000)
        .inv('Flamtaer hammer', 1, { id: 3678 })
        .inv('Serum 207(p) (1)', 1, { id: 3419 })
        .quests({ mortton: 'done', druidspirit: 'done', priestperil: 'done' })
        .npc('Afflicted(Razmire)', 3488, 3297, { options: ['Talk-to'] })
        .build();

const ALL = ['mortton-temple', 'ghast-ranged', 'entrana-glass'];

describe("the temple of Mort'ton out of work", () => {
    test.each(Object.keys(MORTTON_DEAD_ENDS))('%s: the glass finishes Crafting', async deadEnd => {
        const r = await play(inTown().build(), ranOut(deadEnd));
        expect(r).toMatchObject({ stop: { kind: 'complete' }, ran: ALL });
    });
    test('for no reason the plan knows, the route stops there', async () => {
        const r = await play(inTown().build(), ranOut());
        expect(r).toMatchObject({ stop: { kind: 'leg-incomplete', leg: 'mortton-temple' }, ran: ALL.slice(0, 1) });
    });
    test('two deaths are played on from, a third stops the route', async () => {
        const r = await play(inTown().build(), DIED);
        expect(r.ran).toEqual(['mortton-temple', 'mortton-temple', 'mortton-temple']);
        expect(r.stop).toMatchObject({ leg: 'mortton-temple', code: 'died' });
    });
});

/** The plan itself on its runner, its counts and the route's failures in what a new process reads. */
const setUp = () => {
    const dir = mkdtempSync(join(tmpdir(), 'temple-'));
    const records: Record<string, LegFailure> = {};
    const start = outOfReach();
    const runs: { phases: string[]; result: PlanResult }[] = [];
    const temple = async () => {
        const r = await simulatePlan(mortton, {
            timeline: [start],
            bank: new Map([['Coins', 90_000]]),
            // a store of its own each time, as in a new process
            pace: paceStore({ path: join(dir, 'pace.json'), server: 'here', xp: () => 1, warn: () => {} }),
        });
        runs.push({ phases: r.runs.map(x => x.phase), result: r.result });
        return r.result;
    };
    const process = () => {
        const failures: FailureLedger = {
            records: { ...records },
            set: (row, rec) => {
                if (rec) records[row] = rec;
                else delete records[row];
            },
        };
        return play(start, temple, { failures, fingerprintOf: () => 'same' });
    };
    return { process, runs, records, clean: () => rmSync(dir, { recursive: true }) };
};
const tries = (phases: string[]) => phases.filter(p => p === 'razmire-cure-holy').length;

describe("the temple of Mort'ton, Razmire never reached with the dose for him", () => {
    test('the first run fails, one of a new process tries again and is a dead end: the glass finishes Crafting', async () => {
        const g = setUp();
        const first = await g.process();
        expect(first).toMatchObject({ stop: { leg: 'mortton-temple' }, ran: ['mortton-temple'] });
        expect(g.runs[0]!.result).toMatchObject({ status: 'failed' });
        expect(g.runs[0]!.result.deadEnd).toBeUndefined();
        expect(g.runs[0]!.phases.at(-1)).toBe('razmire-untreated');
        const second = await g.process();
        expect(g.runs[1]!.result).toMatchObject({ status: 'failed', ranOut: true, deadEnd: 'razmire-untreated' });
        expect(g.runs.map(r => tries(r.phases))).toEqual([3, 3]);
        expect(second).toMatchObject({ stop: { kind: 'complete' }, ran: ALL });
        expect(g.records).toEqual({});
        g.clean();
    });
});
