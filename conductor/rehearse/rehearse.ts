// Runs a plan on the modelled game (game.ts) through the real plan runner and engine: its phases' tasks keep their schemas,
// preflights, start rules and the engine's guards, and only what they do is the model's. The plan can be killed after any phase
// and started again with an empty memory, as live runs are.
import { pattern } from '../lib/intents';
import type { ActionResult, BotAction, BotWorldState } from '../../sdk/types';
import type { Driver } from '../core/interpret';
import type { Pathfinder } from '../actions/paths';
import { ticks } from '../core/op';
import type { PlanDef, PlanResult, Predicate } from '../lib/plan';
import { keptNames } from '../lib/plan/kit';
import { KIT_SHOPS } from '../lib/plan/kit-shops';
import type { RunPlanOptions } from '../lib/plan/run';
import { runPlan } from '../lib/plan/runner';
import type { ShelfLack } from '../lib/restock';
import { routeView } from '../lib/route-view';
import type { TaskDef } from '../lib/task';
import { type At, objName, objNamed } from './data';
import type { Game } from './game';

export class GameDriver implements Driver {
    private seen: BotWorldState;
    private pending: Promise<BotWorldState> | null = null;
    constructor(
        readonly game: Game,
        private n = 1,
    ) {
        this.seen = game.state(this.n);
    }
    state = () => this.seen;
    /** Publishes the world as it is now. */
    publish(): void {
        this.seen = this.game.state(this.n);
    }
    async midTick(): Promise<boolean> {
        return false;
    }
    /** The model holds the bank itself. */
    noteBank(): void {}
    /** The model steals nothing and has no guards to call: not known here. */
    robbed(): null {
        return null;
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

/** Open ground: the modelled tasks do not walk by it, and the runner wants one. */
export const OPEN: Pathfinder = {
    findPath: (from, to) => ({ success: true, reachedDestination: true, waypoints: [{ ...to, level: from.level }] }),
    doorsAlong: () => [],
    doorAt: () => undefined,
    walkable: () => true,
    canStep: () => true,
};

/** The shop task as it is, at the rehearsal's shelves: only the way to the shop is the model's. Selling is not played. */
function atShelves(task: TaskDef, game: Game): TaskDef {
    return {
        ...task,
        steps: [
            {
                name: 'modelled-walk',
                when: ctx => ctx.memory !== game.walked,
                *run(ctx) {
                    const p = ctx.params as { npc: string; at?: At; buy: { item: string }[] };
                    game.walked = ctx.memory;
                    game.wants = p.buy.map(b => b.item);
                    const why = game.toShop(p);
                    yield* ticks(1);
                    if (why) return { fail: why };
                },
            },
            ...task.steps,
        ],
    };
}

/** `task` with its insides replaced by the model's. */
function modelled(phase: string, task: TaskDef, game: Game): TaskDef {
    const { guards: _g, guardsFor: _f, onEnd: _o, diagnostics: _d, memory: _m, ...kept } = task;
    if (task.name === 'stop') return task;
    if (task.name === 'shop' && game.shelves) return atShelves(task, game);
    const { rng } = game;
    return {
        ...kept,
        steps: [
            {
                name: 'modelled',
                when: () => true,
                *run(ctx) {
                    yield* ticks(1 + Math.floor(rng() * 3));
                    const act = () => game.run(task.name, ctx.params as Record<string, unknown>, phase);
                    let why: string | null = null;
                    while ((why = act()) === null && game.unfinished) yield* ticks(1);
                    yield* ticks(1);
                    if (game.shows !== 'dialog') game.shows = null;
                    yield* ticks(1);
                    if (why !== null) return { fail: why };
                    const kills = (ctx.params as { kills?: number }).kills;
                    return { done: 'ok', ...(kills !== undefined && { code: 'kills' }) };
                },
            },
        ],
    } as TaskDef;
}

export interface PhaseRow {
    phase: string;
    status: string;
    reason: string;
    /** The pack as the phase left it, and the quest's stage. */
    holds: string;
    stage: number;
}
export interface Rehearsal {
    status: string;
    reason: string;
    phases: PhaseRow[];
    /** The quest is done, or the leg's goal holds. */
    met: boolean;
}

/** A prep leg of a route: skipped whenever its goal already holds, at the start and after every stop. */
export interface Prep {
    plan: PlanDef;
    until: Predicate;
}

export interface Opts {
    preps?: readonly Prep[];
    /** What the leg is for, when no quest is: it is read when the plan has ended. */
    goal?: Predicate;
    /** Kill the plan and the client right after this many phase runs. */
    restartAfter?: number;
    /** The bot dies at that kill, and starts again from what a death leaves. */
    die?: boolean;
}

/**
 * A required kit item the account has none of is bought, as lib/plan/kit.ts does when there are coins for it: it
 * appears in the bank, for the model's kit run to fetch. The walk to the shop is not played. What was sold out.
 */
function buyKit(game: Game, kit: readonly { item: string; optional: boolean }[]): ShelfLack[] {
    const lacks: ShelfLack[] = [];
    for (const k of kit) {
        const is = new RegExp(k.item, 'i');
        const banked = [...game.bank].flatMap(([o, n]) => (n > 0 ? [o] : []));
        if (k.optional || [...game.held.keys(), ...game.worn, ...banked].some(o => is.test(objName(o)))) continue;
        const shop = KIT_SHOPS.find(s => is.test(s.item));
        if (!shop || (game.held.get('coins') ?? 0) + (game.bank.get('coins') ?? 0) < shop.price) continue;
        if (!game.shelves) game.bank.set(objNamed(shop.item)!, 1);
        // the runner's own run of the shop task: it waits its 200 ticks at the counter
        else if (!game.toShop(shop)) {
            const lack = game.buyOne(shop.npc, shop.item, shop.price, KIT_PATIENCE);
            if (lack) lacks.push(lack);
        }
    }
    return lacks;
}

const MAX_TICKS = 20_000;
/** What the shop task waits at a counter where a plan does not say (tasks/shop.ts PATIENCE_TICKS). */
const KIT_PATIENCE = 200;

/** The end of a plan whose kit could not be had. */
export interface KitEnd {
    why: string;
    soldOut: ShelfLack[];
}

/** Plays a plan once through the real runner, its tasks the model's. */
export async function playPlan(
    plan: PlanDef,
    driver: GameDriver,
    {
        ended = () => {},
        ...given
    }: Partial<Omit<RunPlanOptions, 'sinks' | 'newPhaseRun' | 'state' | 'nextTick'>> & {
        ended?(row: PhaseRow): void;
    } = {},
): Promise<PlanResult | KitEnd> {
    const { game } = driver;
    const def: PlanDef = {
        ...plan,
        phases: plan.phases.map(f => ({ ...f, task: modelled(f.name, f.task as TaskDef, game) })),
    };
    const kit = (def.kit ?? []).map(k => ({
        item: pattern(k.item).source,
        count: k.least ?? k.count ?? 1,
        optional: k.optional === true,
    }));
    // The runner's own kit run is the real bank task, which needs a real bank screen.
    const { inventory, equipment } = driver.state();
    const held = [...inventory, ...equipment];
    const short = kit.some(k => {
        const is = new RegExp(k.item, 'i');
        return held.filter(i => is.test(i.name)).reduce((n, i) => n + i.count, 0) < k.count;
    });
    const soldOut = short ? buyKit(game, kit) : [];
    const why = short && game.run('bank', { kit, keep: keptNames(def) });
    game.shows = null;
    driver.publish();
    if (why) return { why: `plan kit: ${why}`, soldOut };
    const nothing = { print: () => {}, screenshot: async () => null };
    return runPlan(def, {
        botName: 'rehearsal',
        runId: 'run',
        logFile: 'rehearsal.ndjson',
        stops: [{ kind: 'ticks', ticks: MAX_TICKS }],
        pathfinder: OPEN,
        ...given,
        sinks: {
            ...nothing,
            event: e => {
                if (e.type !== 'phase-end') return;
                ended({
                    phase: String(e.phase),
                    status: String(e.status),
                    reason: String(e.reason),
                    stage: game.stage,
                    holds: [...game.held].map(([o, n]) => (n > 1 ? `${n} ${o}` : o)).join(', '),
                });
            },
        },
        state: driver.state,
        nextTick: () => driver.nextTick(),
        newPhaseRun: () => ({
            driver,
            sinks: { ...nothing, event: () => {} },
            runId: 'phase',
            logFile: 'rehearsal.ndjson',
        }),
    });
}

/**
 * Runs the plan until it ends by itself, killed and started afresh once if `restartAfter` says so.
 * `preps` run before it as a route runs them (route-run.ts runRoute): a prep that ends with its goal unmet fails the leg.
 */
export async function rehearse(
    plan: PlanDef,
    game: Game,
    { preps = [], goal, restartAfter, die = false }: Opts = {},
): Promise<Rehearsal> {
    const phases: PhaseRow[] = [];
    const driver = new GameDriver(game);
    const quest = { def: plan, until: undefined };
    const before = preps.map(p => ({ def: p.plan, until: p.until }));
    const ended = (status: string, reason: string): Rehearsal => ({ status, reason, phases, met: met() });
    const banked = () => new Map([...game.bank].map(([o, n]) => [objName(o), n]));
    const now = () => routeView(driver.state(), banked());
    const met = () => (goal ? goal(now()) : game.stage >= game.facts.complete);
    let cut = false;
    for (let first = true; ; first = false) {
        const view = now();
        // As a route does: a leg whose goal holds is not begun again.
        if (!first && goal?.(view)) return ended('done', 'the goal holds');
        const { def, until } = before.find(p => !p.until(view)) ?? quest;
        const cutting: PlanDef = { ...def, until: v => cut || (def.until?.(v) ?? false) };
        const result = await playPlan(cutting, driver, {
            // a route hands each leg the bank as it knows it
            ...(goal && { bank: banked() }),
            ended: row => {
                if (phases.push(row) === restartAfter) cut = true;
            },
        });
        if ('why' in result) return ended('failed', `${until ? `prep ${def.name}: ` : ''}${result.why}`);
        if (cut) {
            cut = false;
            if (die) game.killed();
            game.restarted();
            driver.publish();
            continue;
        }
        if (until && result.status === 'done' && until(now())) continue;
        return until
            ? ended('failed', `prep ${def.name} ended ${result.status}: ${result.reason}`)
            : ended(result.status, result.reason);
    }
}

/** Why a rehearsal that ended is a failure, or null: only the quest done, with no death on the way, is a good end. */
export function failure(r: Rehearsal, game: Game): { phase: string; reason: string } | null {
    if (r.status === 'done' && r.met && !game.deaths) return null;
    const attacked = r.phases.find(p => /handle the attacker first/.test(p.reason));
    if (attacked && !game.deaths) return { phase: attacked.phase, reason: 'started under attack' };
    const bad = r.phases.findLast(p => p.status !== 'done');
    const phase = (r.status === 'done' ? undefined : bad?.phase) ?? r.phases.at(-1)?.phase ?? 'start';
    const at = Number.isFinite(game.facts.complete) ? `(stage ${game.stage})` : '(goal unmet)';
    if (game.deaths) return { phase, reason: `died ${at}` };
    if (r.reason.startsWith('reached')) return { phase, reason: `never ended ${at}` };
    if (r.status === 'done') return { phase, reason: `ended done before its goal was met ${at}` };
    return { phase, reason: `${r.reason} ${at}` };
}
