// What a plan started afresh does first in a state a recorded run of it really was in: at every boundary between two
// phase runs the plan is taken as lost, with the client or without, and the plan runner itself (needs, requires, until,
// the selection) says what comes next. No game is modelled, so it holds for any plan with recordings.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ActionResult, BotWorldState } from '../../sdk/types';
import { EmptyRecordingError, readRecording, recordingFile, StateDecoder } from '../core/drivers/recording';
import type { Driver } from '../core/interpret';
import { ticks } from '../core/op';
import { bankReached } from '../lib/banks';
import type { PlanDef } from '../lib/plan';
import { shortNeeds } from '../lib/plan/kit';
import { runPlan } from '../lib/plan/runner';
import { JOURNAL_INTERFACE } from '../lib/journal-memory';
import { type Looks, shelfMemory } from '../lib/shelf-memory';
import type { TaskDef } from '../lib/task';
import { theftMemory, type Thefts } from '../lib/theft-memory';
import { botRunDirs } from '../tools/lib/history';
import { OPEN } from './rehearse';

/** A recorded boundary: the state a phase run started in, and the phases that ran before and there. */
export interface Boundary {
    run: string;
    before: string;
    next: string;
    state: BotWorldState;
    /** The quest journal open: in the phase run that starts here, else the last before, else the next after. */
    journal: BotWorldState | null;
    /** What the run had seen by then of thefts and shelves, which a live process keeps for the next one. */
    thefts: Thefts | undefined;
    shelves: Looks;
}

/** A recording's records; none of one that a run has only just begun. */
function recordsOf(file: string) {
    try {
        return readRecording(file).records;
    } catch (e) {
        if (e instanceof EmptyRecordingError) return [];
        throw e;
    }
}

/** The boundaries of every recorded run of `plan` under `root`. */
export function boundariesOf(root: string, plan: string, only?: (run: string) => boolean): Boundary[] {
    const out: Boundary[] = [];
    for (const { bot, dir } of botRunDirs(root))
        // other agents' worktrees come and go meanwhile
        for (const log of (existsSync(dir) ? readdirSync(dir) : []).filter(f => f.endsWith(`-plan-${plan}.ndjson`))) {
            const run = `${bot} ${log.slice(0, 19)}`;
            if (only && !only(run)) continue;
            const phases: (Pick<Boundary, 'journal' | 'thefts' | 'shelves'> & {
                phase: string;
                first: BotWorldState;
            })[] = [];
            let robbed: Thefts | undefined;
            const thefts = theftMemory(undefined, kept => (robbed = kept));
            const looks: Looks = new Map();
            const shelves = shelfMemory(looks);
            for (const line of readFileSync(join(dir, log), 'utf8').split('\n')) {
                if (!line.includes('"phase-start"')) continue;
                const e = JSON.parse(line) as { type: string; runId: string; phase: string };
                const file = recordingFile(join(dir, `${e.runId}.ndjson`));
                if (e.type !== 'phase-start' || !existsSync(file)) continue;
                const decoder = new StateDecoder();
                const before = { thefts: robbed, shelves: structuredClone(looks) };
                let first: BotWorldState | undefined;
                let journal: BotWorldState | null = null;
                for (const r of recordsOf(file)) {
                    if (r.k !== 'p') continue;
                    const s = decoder.decode(r.d, r.x);
                    if (!s.player) continue;
                    first ??= s;
                    thefts.observe(s);
                    shelves.observe(s);
                    if (s.interface.isOpen && s.interface.interfaceId === JOURNAL_INTERFACE) journal = s;
                }
                if (first) phases.push({ phase: e.phase, first, journal, ...before });
            }
            for (let i = 1; i < phases.length; i++)
                out.push({
                    run,
                    before: phases[i - 1]!.phase,
                    next: phases[i]!.phase,
                    state: phases[i]!.first,
                    thefts: phases[i]!.thefts,
                    shelves: phases[i]!.shelves,
                    journal:
                        phases[i]!.journal ??
                        phases.slice(0, i).findLast(p => p.journal)?.journal ??
                        phases.slice(i).find(p => p.journal)?.journal ??
                        null,
                });
        }
    return out;
}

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
    const thefts = theftMemory(b.thefts);
    let shown = lost;
    let n = 1;
    const at = (s: BotWorldState): BotWorldState => ({ ...s, tick: b.state.tick + n });
    let pending: Promise<BotWorldState> | null = null;
    const driver: Driver = {
        state: () => at(shown),
        midTick: async () => false,
        noteBank() {},
        robbed: owner => thefts.robbed(owner),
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
    const short = shortNeeds(b.state, plan.kit ?? []).length > 0 && bankReached(b.state);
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
        pathfinder: OPEN,
        thefts,
        shelves: shelfMemory(structuredClone(b.shelves)),
        state: driver.state,
        nextTick: driver.nextTick,
        newPhaseRun: () => ({ driver, sinks, runId: 'phase', logFile: 'resume.ndjson' }),
    });
    const then = first ?? `ends ${result.status}: ${result.reason}`;
    return short ? `kit, then ${then}` : then;
}
