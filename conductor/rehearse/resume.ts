// What a plan started afresh does first in a state a recorded run of it really was in: at every boundary between two
// phase runs the plan is taken as lost, with the client or without, and the plan runner itself (needs, requires, until,
// the selection) says what comes next. No game is modelled, so it holds for any plan with recordings.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ActionResult, BotWorldState } from '../../sdk/types';
import type { Pathfinder } from '../actions/paths';
import { readRecording, recordingFile, StateDecoder } from '../core/drivers/recording';
import type { Driver } from '../core/interpret';
import { ticks } from '../core/op';
import type { PlanDef } from '../lib/plan';
import { runPlan } from '../lib/plan/runner';
import { JOURNAL_INTERFACE } from '../lib/journal-memory';
import type { TaskDef } from '../lib/task';
import { botRunDirs } from '../tools/lib/history';

/** A recorded boundary: the state a phase run started in, and the phases that ran before and there. */
export interface Boundary {
    run: string;
    before: string;
    next: string;
    state: BotWorldState;
    /** The quest journal open: in the phase run that starts here, else the last before, else the next after. */
    journal: BotWorldState | null;
}

/** The boundaries of every recorded run of `plan` under `root`. */
export function boundariesOf(root: string, plan: string, only?: (run: string) => boolean): Boundary[] {
    const out: Boundary[] = [];
    for (const { bot, dir } of botRunDirs(root))
        for (const log of readdirSync(dir).filter(f => f.endsWith(`-plan-${plan}.ndjson`))) {
            const run = `${bot} ${log.slice(0, 19)}`;
            if (only && !only(run)) continue;
            const phases: { phase: string; first: BotWorldState; journal: BotWorldState | null }[] = [];
            for (const line of readFileSync(join(dir, log), 'utf8').split('\n')) {
                if (!line.includes('"phase-start"')) continue;
                const e = JSON.parse(line) as { type: string; runId: string; phase: string };
                const file = recordingFile(join(dir, `${e.runId}.ndjson`));
                if (e.type !== 'phase-start' || !existsSync(file)) continue;
                const decoder = new StateDecoder();
                let first: BotWorldState | undefined;
                let journal: BotWorldState | null = null;
                for (const r of readRecording(file).records) {
                    if (r.k !== 'p') continue;
                    const s = decoder.decode(r.d, r.x);
                    if (!s.player) continue;
                    first ??= s;
                    if (s.interface.isOpen && s.interface.interfaceId === JOURNAL_INTERFACE) journal = s;
                }
                if (first) phases.push({ phase: e.phase, first, journal });
            }
            for (let i = 1; i < phases.length; i++)
                out.push({
                    run,
                    before: phases[i - 1]!.phase,
                    next: phases[i]!.phase,
                    state: phases[i]!.first,
                    journal:
                        phases[i]!.journal ??
                        phases.slice(0, i).findLast(p => p.journal)?.journal ??
                        phases.slice(i).find(p => p.journal)?.journal ??
                        null,
                });
        }
    return out;
}

const STILL: Pathfinder = {
    findPath: (from, to) => ({ success: true, reachedDestination: true, waypoints: [{ ...to, level: from.level }] }),
    doorsAlong: () => [],
    doorAt: () => undefined,
    walkable: () => true,
    canStep: () => true,
};

/**
 * What a fresh start does first: a phase's name (`kit, then ...` when it fetches its kit before), or the reason the plan
 * ends without one. The client starts afresh, too, unless `history`: then the dialog and message history are still there.
 */
export async function firstOf(plan: PlanDef, b: Boundary, history = false): Promise<string> {
    const lost: BotWorldState = {
        ...b.state,
        ...(!history && { recentDialogs: [], gameMessages: [] }),
        dialog: { isOpen: false, options: [], isWaiting: false },
        interface: { isOpen: false, interfaceId: -1, options: [] },
        modalOpen: false,
    };
    let shown = lost;
    let n = 1;
    const at = (s: BotWorldState): BotWorldState => ({ ...s, tick: b.state.tick + n });
    let pending: Promise<BotWorldState> | null = null;
    const driver: Driver = {
        state: () => at(shown),
        nextTick: () =>
            (pending ??= Promise.resolve().then(() => {
                pending = null;
                n++;
                return at(shown);
            })),
        send: async (): Promise<ActionResult> => ({ success: true, message: 'ok' }),
        scan: async () => [],
        log() {},
        screenshot: async () => null,
        now: () => n * 400,
    };
    let first: string | null = null;
    /** Records its phase; a look shows the journal, and the choice after it is the one that counts. */
    const stub = (phase: string, task: TaskDef): TaskDef => {
        const { guards: _g, guardsFor: _f, preflight: _p, onEnd: _o, diagnostics: _d, memory: _m, ...kept } = task;
        const looks = task.observes === true && b.journal !== null;
        return {
            ...kept,
            steps: [
                {
                    name: 'stub',
                    when: () => true,
                    *run() {
                        if (looks) {
                            shown = { ...lost, interface: b.journal!.interface };
                            yield* ticks(2);
                            shown = lost;
                        } else first ??= phase;
                        yield* ticks(1);
                        return { done: 'stub' };
                    },
                },
            ],
        } as TaskDef;
    };
    const names = [...b.state.inventory, ...b.state.equipment];
    const short = (plan.kit ?? []).some(k => {
        const is = typeof k.item === 'string' ? new RegExp(`^${k.item}$`, 'i') : k.item;
        return names.filter(i => is.test(i.name)).reduce((m, i) => m + i.count, 0) < (k.count ?? 1);
    });
    const { kit: _kit, ...rest } = plan;
    const def: PlanDef = {
        ...rest,
        until: v => first !== null || (plan.until?.(v) ?? false),
        phases: plan.phases.map(p => ({ ...p, task: stub(p.name, p.task as TaskDef) })),
    };
    const sinks = { event: () => {}, print: () => {}, screenshot: async () => null };
    const result = await runPlan(def, {
        botName: 'resume',
        runId: 'run',
        logFile: 'resume.ndjson',
        sinks,
        stops: [{ kind: 'ticks', ticks: 200 }],
        pathfinder: STILL,
        state: driver.state,
        nextTick: driver.nextTick,
        newPhaseRun: () => ({ driver, sinks, runId: 'phase', logFile: 'resume.ndjson' }),
    });
    const then = first ?? `ends ${result.status}: ${result.reason}`;
    return short ? `kit, then ${then}` : then;
}
