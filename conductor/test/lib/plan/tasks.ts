// The tasks, plans and worlds the tests of the plan runner (lib/plan/) play: each task does one thing, and `plant` is the world's
// answer to its sends.
import { z } from 'zod/v4';
import type { BotAction, BotWorldState } from '../../../../sdk/types';
import type { Effect } from '../../../core/drivers/timeline';
import { send, wait } from '../../../core/op';
import { definePlan, type Phase, phase, type PlanDef, type PlanResult, type Predicate } from '../../../lib/plan';
import type { PhaseRun } from '../../../lib/plan/run';
import { defineTask, type Outcome } from '../../../lib/task';
import { countItems, TICK_MS } from '../../../lib/util';
import { act } from '../../core/fixtures';
import { type PlanSimulation, simulatePlan, type SimulatePlanOptions } from '../../simulate';
import { LUMBRIDGE, world } from '../../world';

export const LOGS = /^Logs$/;

export const logs = (s: BotWorldState) => countItems(s, LOGS);

/** 24 slots of Bones leave 4 free, so a producer fills the inventory in 4 sends. */
export const BASE = world().skill('Woodcutting', 1, 0).skill('Firemaking', 1, 0).inv('Bones', 24);

export const gainXp = (s: BotWorldState, skill: string, xp: number): BotWorldState => ({
    ...s,
    skills: s.skills.map(k => (k.name === skill ? { ...k, experience: k.experience + xp } : k)),
});

/** The test world's answer to the fake tasks' sends: a chop adds a log, a burn takes one, each with XP. */
export function plant(action: BotAction): Effect | undefined {
    switch (action.reason) {
        case 'chop':
            return s =>
                gainXp(
                    world(s)
                        .inv('Logs', logs(s) + 1)
                        .build(),
                    'Woodcutting',
                    25,
                );
        case 'burn':
            return s =>
                gainXp(
                    world(s)
                        .inv('Logs', logs(s) - 1)
                        .build(),
                    'Firemaking',
                    40,
                );
        case 'train':
            return s => gainXp(s, 'Woodcutting', 10);
        case 'move east':
        case 'move west':
            return s =>
                world(s)
                    .player({ at: { x: SPOTS[action.reason === 'move east' ? 'east' : 'west'], z: LUMBRIDGE.z } })
                    .build();
        case 'rest':
            return s =>
                world(s)
                    .player({ hp: (s.player?.hp ?? 0) - 1 })
                    .build();
    }
    return undefined;
}

/** Where `move` goes: west is where the bot starts. */
export const SPOTS = { east: LUMBRIDGE.x + 8, west: LUMBRIDGE.x };

/** A producer: a log a send until the inventory is full. */
export const chop = defineTask({
    name: 'chop',
    description: 'plan test producer',
    params: z.object({ tree: z.enum(['tree', 'oak']).default('tree') }),
    steps: [
        { name: 'full', when: ctx => ctx.inventoryFull(), run: () => ({ done: 'inventory full' }) },
        {
            name: 'chop',
            when: () => true,
            *run(ctx) {
                const n = logs(ctx.state());
                yield* send(act('chop'));
                const w = yield* wait('a log', s => logs(s) > n, 5);
                if (w.kind === 'timeout') return { fail: 'no log' };
            },
        },
    ],
});

/** A consumer: a log a send until none are left. */
export const burn = defineTask({
    name: 'burn',
    description: 'plan test consumer',
    params: z.object({}),
    steps: [
        { name: 'out', when: ctx => logs(ctx.state()) === 0, run: () => ({ done: 'no logs left' }) },
        {
            name: 'burn',
            when: () => true,
            *run(ctx) {
                const n = logs(ctx.state());
                yield* send(act('burn'));
                const w = yield* wait('a fire', s => logs(s) < n, 5);
                if (w.kind === 'timeout') return { fail: 'no fire' };
            },
        },
    ],
});

/** Gains 10 Woodcutting XP and ends. */
export const train = defineTask({
    name: 'train',
    description: 'plan test progress',
    params: z.object({}),
    steps: [
        {
            name: 'train',
            when: () => true,
            *run(ctx) {
                const xp = ctx.state().skills[0]!.experience;
                yield* send(act('train'));
                yield* wait('xp', s => s.skills[0]!.experience > xp, 5);
                return { done: 'trained' };
            },
        },
    ],
});

/** Waits for nothing: only an external stop (or the watchdog) ends it. */
export const watch = defineTask({
    name: 'watch',
    description: 'plan test open-ended',
    params: z.object({}),
    steps: [
        {
            name: 'watch',
            when: () => true,
            *run() {
                yield* send(act('watch'));
                yield* wait('never', () => false, 1000);
            },
        },
    ],
});

/** A task named `name` whose runs end with `outcomes` in turn, the last repeating; it changes nothing. */
export function scripted(name: string, outcomes: Outcome[]) {
    let run = 0;
    return defineTask({
        name,
        description: 'plan test scripted outcome',
        params: z.object({}),
        steps: [{ name: 'try', when: () => true, run: () => outcomes[Math.min(run++, outcomes.length - 1)] }],
    });
}

export const failing = (name: string) => scripted(name, [{ fail: 'cannot' }]);

/** An `observes` task that looks at nothing and ends done. */
export const glance = { ...scripted('glance', [{ done: 'looked' }]), observes: true as const };

export const plan = (phases: Phase[], until?: Predicate): PlanDef => definePlan({ name: 'test-plan', phases, until });

export const sim = (def: PlanDef, opts: Partial<SimulatePlanOptions> = {}) =>
    simulatePlan(def, { timeline: [BASE.build()], react: plant, ...opts });

/** The phases selection chose, in order (null for "none applies"). */
export const selected = (r: PlanSimulation) => r.events.filter(e => e.type === 'select').map(e => e.phase);

/** The tick the first phase run's external stop fired at. */
export const stoppedAt = (r: PlanSimulation) => r.runs[0]!.events.find(e => e.type === 'external-stop')?.tick;

/** The tick the first phase run ended at: its duration, as the scripted runs start at tick 0. */
export const settledAt = (r: PlanSimulation) => r.runs[0]!.result.durationMs / TICK_MS;

/** Burns a full inventory of logs, else chops: the consumer above the producer. */
export const chopBurn = (until?: Predicate) =>
    plan([phase(burn, {}, { when: v => v.full && v.inv('Logs') > 0 }), phase(chop, {})], until);

/** A phase task that always fails. */
export const busy = () => scripted('primary', [{ fail: 'busy' }]);

/** A one-phase plan of `train` with `requires`. */
export const needs = (requires: Record<string, Predicate>, until?: Predicate) =>
    definePlan({ name: 'test-plan', phases: [phase(train, {})], requires, until });

/** simulatePlan options that call `onTick` with the plan's kill function after each tick of phase run `runId`. */
export const killable = (runId: string, onTick: (kill: (reason: string) => PlanResult) => void) => {
    let kill: ((reason: string) => PlanResult) | null = null;
    return {
        onKillable: (k: (reason: string) => PlanResult) => {
            kill = k;
        },
        phaseRun: (run: PhaseRun): PhaseRun => {
            if (run.runId !== runId) return run;
            const d = run.driver;
            return {
                ...run,
                driver: {
                    state: () => d.state(),
                    nextTick: async () => {
                        const s = await d.nextTick();
                        onTick(kill!);
                        return s;
                    },
                    midTick: () => d.midTick(),
                    noteBank: n => d.noteBank(n),
                    robbed: o => d.robbed(o),
                    send: a => d.send(a),
                    scan: r => d.scan(r),
                    log: (m, x) => d.log(m, x),
                    screenshot: l => d.screenshot(l),
                    now: () => d.now(),
                },
            };
        },
    };
};

export const { x: LX, z: LZ } = LUMBRIDGE;

export const reasons = (r: PlanSimulation) => r.events.filter(e => e.type === 'phase-end').map(e => e.reason as string);
