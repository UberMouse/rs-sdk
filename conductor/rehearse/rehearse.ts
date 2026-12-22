// Runs a plan on the modelled game (game.ts) through the real plan runner and engine: its phases' tasks keep their schemas,
// preflights, start rules and the engine's guards, and only what they do is the model's. Acts are dropped at random, results
// misreported, and the plan is killed and started again with an empty memory, as live runs are.
import type { ActionResult, BotAction, BotWorldState } from '../../sdk/types';
import type { Driver } from '../core/interpret';
import type { Pathfinder } from '../actions/paths';
import { ticks } from '../core/op';
import type { PlanDef } from '../lib/plan';
import { keptNames } from '../lib/plan/kit';
import { runPlan } from '../lib/plan/runner';
import type { TaskDef } from '../lib/task';
import type { Game } from './game';

class GameDriver implements Driver {
    private n = 1;
    private seen: BotWorldState;
    private pending: Promise<BotWorldState> | null = null;
    constructor(readonly game: Game) {
        this.seen = game.state(this.n);
    }
    state = () => this.seen;
    /** Publishes the world as it is now. */
    publish(): void {
        this.seen = this.game.state(this.n);
    }
    nextTick(): Promise<BotWorldState> {
        this.pending ??= Promise.resolve().then(() => {
            this.pending = null;
            this.n++;
            this.game.tick();
            this.publish();
            return this.seen;
        });
        return this.pending;
    }
    async send(action: BotAction): Promise<ActionResult> {
        this.game.sent(action);
        return { success: true, message: 'ok' };
    }
    scan = async () => [];
    log(): void {}
    screenshot = async () => null;
    now = () => this.n * 400;
    get tick() {
        return this.n;
    }
}

export interface Faults {
    /** The chance that an act does nothing (half of those runs still report done). */
    drop: number;
    /** The chance that an act works and its run reports failed. */
    misreport: number;
    /** The chance that a talk which would make a step is cut short just before the server saves it. */
    cut: number;
    /** The chance that a quest item the quest gives again is gone after an act. */
    lose: number;
}
export const NO_FAULTS: Faults = { drop: 0, misreport: 0, cut: 0, lose: 0 };

/** Open ground: the modelled tasks do not walk by it, and the runner wants one. */
export const OPEN: Pathfinder = {
    findPath: (from, to) => ({ success: true, reachedDestination: true, waypoints: [{ ...to, level: from.level }] }),
    doorsAlong: () => [],
    doorAt: () => undefined,
    walkable: () => true,
    canStep: () => true,
};

/**
 * `task` with its insides replaced by the model's. A fault is never put on two acts in a row: every plan that gives a
 * phase one more try gets past it, so a plan that ends on one has a fault of its own.
 */
function modelled(task: TaskDef, game: Game, faults: Faults, last: { faulted: boolean; hit: boolean }): TaskDef {
    const { guards: _g, guardsFor: _f, onEnd: _o, diagnostics: _d, memory: _m, ...kept } = task;
    if (task.name === 'stop') return task;
    const { rng } = game;
    return {
        ...kept,
        steps: [
            {
                name: 'modelled',
                when: () => true,
                *run(ctx) {
                    yield* ticks(1 + Math.floor(rng() * 3));
                    const looks = task.observes === true;
                    const roll = rng();
                    const may = !looks && !last.faulted;
                    const dropped = may && roll < faults.drop;
                    const misread = may && !dropped && roll < faults.drop + faults.misreport;
                    const at = roll - faults.drop - faults.misreport;
                    game.cuts = may && at >= 0 && at < faults.cut;
                    const why = dropped ? null : game.run(task.name, ctx.params as Record<string, unknown>);
                    const cut = game.cut;
                    const lost = may && at >= faults.cut && at < faults.cut + faults.lose && game.lose();
                    if (!looks) last.faulted = dropped || misread || cut || lost;
                    yield* ticks(1);
                    if (game.shows !== 'dialog') game.shows = null;
                    yield* ticks(1);
                    last.hit = dropped || cut || lost || (misread && why === null);
                    if (dropped) return rng() < 0.5 ? { done: 'done, though nothing happened' } : { fail: 'no effect' };
                    if (cut) return { fail: 'the dialog was cut short' };
                    if (why !== null) return { fail: why };
                    return misread ? { fail: 'no effect seen, though it worked' } : { done: 'ok' };
                },
            },
        ],
    } as TaskDef;
}

export interface PhaseRow {
    /** The run was given a fault, and did nothing or reported failed for it. */
    faulted: boolean;
    phase: string;
    status: string;
    reason: string;
}
export interface Rehearsal {
    status: string;
    reason: string;
    /** Plan runs: 1 and one per kill. */
    runs: number;
    /** The phases one fault of which ended the plan early; it was then started again, as a route does. */
    stopped: string[];
    /** Plan ticks, all runs together: what a kill is drawn from. */
    ticks: number;
    phases: PhaseRow[];
}

const MAX_TICKS = 20_000;
/** Stops on a fault that a rehearsal starts again from. */
const MAX_STOPS = 8;

/** Runs the plan until it ends by itself; `kills` are the plan ticks after which it is killed and started afresh. */
export async function rehearse(
    plan: PlanDef,
    game: Game,
    faults: Faults = NO_FAULTS,
    kills: readonly number[] = [],
): Promise<Rehearsal> {
    const phases: PhaseRow[] = [];
    const last = { faulted: false, hit: false };
    const stopped: string[] = [];
    const driver = new GameDriver(game);
    const def: PlanDef = {
        ...plan,
        phases: plan.phases.map(p => ({ ...p, task: modelled(p.task as TaskDef, game, faults, last) })),
    };
    const ended = (status: string, reason: string, runs: number): Rehearsal => ({
        status,
        reason,
        runs,
        stopped,
        ticks: driver.tick,
        phases,
    });
    const kit = (plan.kit ?? []).map(k => ({
        item: typeof k.item === 'string' ? `^${k.item}$` : k.item.source,
        count: k.count ?? 1,
        optional: k.optional === true,
    }));
    const left = [...kills];
    for (let runs = 1; ; runs++) {
        const kill = left.shift() ?? null;
        // The runner's own kit run is the real bank task, which needs a real bank screen.
        const { inventory, equipment } = driver.state();
        const held = [...inventory, ...equipment];
        const short = kit.some(k => {
            const is = new RegExp(k.item, 'i');
            return held.filter(i => is.test(i.name)).reduce((n, i) => n + i.count, 0) < k.count;
        });
        const why = short && game.run('bank', { kit, keep: keptNames(plan) });
        game.shows = null;
        driver.publish();
        if (why) return ended('failed', `plan kit: ${why}`, runs);
        const result = await runPlan(def, {
            botName: 'rehearsal',
            runId: 'run',
            logFile: 'rehearsal.ndjson',
            sinks: {
                event: e => {
                    if (e.type === 'phase-start') last.hit = false;
                    if (e.type === 'phase-end')
                        phases.push({
                            faulted: last.hit,
                            phase: String(e.phase),
                            status: String(e.status),
                            reason: String(e.reason),
                        });
                },
                print: () => {},
                screenshot: async () => null,
            },
            stops: [{ kind: 'ticks', ticks: kill ?? MAX_TICKS }],
            pathfinder: OPEN,
            state: driver.state,
            nextTick: () => driver.nextTick(),
            newPhaseRun: () => ({
                driver,
                sinks: { event: () => {}, print: () => {}, screenshot: async () => null },
                runId: 'phase',
                logFile: 'rehearsal.ndjson',
            }),
        });
        const killed = kill !== null && result.reason.startsWith('reached');
        // An end within two phase runs of a fault is the fault's; the next start has to get past it.
        const hit = phases.slice(-2).findLast(p => p.faulted);
        const early = game.stage < game.facts.complete && hit !== undefined && stopped.length < MAX_STOPS;
        if (!killed && !early) return ended(result.status, result.reason, runs);
        if (!killed && early) stopped.push(hit.phase);
        // Half of the time the client goes with the plan, and with it the dialog lines it still showed.
        if (game.rng() < 0.5) game.said = [];
    }
}

/** Why a rehearsal that ended is a failure, or null: only the quest done, with no death on the way, is a good end. */
export function failure(r: Rehearsal, game: Game): { phase: string; reason: string } | null {
    if (r.status === 'done' && game.stage >= game.facts.complete && !game.deaths) return null;
    const attacked = r.phases.find(p => /handle the attacker first/.test(p.reason));
    if (attacked && !game.deaths) return { phase: attacked.phase, reason: 'started under attack' };
    const bad = r.phases.findLast(p => p.status !== 'done');
    const phase = (r.status === 'done' ? undefined : bad?.phase) ?? r.phases.at(-1)?.phase ?? 'start';
    const at = `(stage ${game.stage})`;
    if (game.deaths) return { phase, reason: `died ${at}` };
    if (r.reason.startsWith('reached')) return { phase, reason: `never ended ${at}` };
    if (r.status === 'done') return { phase, reason: `ended done before the quest was ${at}` };
    return { phase, reason: `${r.reason} ${at}` };
}
