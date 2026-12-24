// Legs of a route at the shelves other players leave (shelves.ts), through the real route runner: its waits logged out, its
// ledger, what it puts off and passes at a dead end, and the processes a supervisor would start one after another. What a leg
// does is the rehearsal's (rehearse.ts); the counters are the real shop task's.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BotWorldState } from '../../sdk/types';
import type { QuestFacts } from '../../wiki/world/quest-facts/types';
import { exactName } from '../lib/items';
import type { PlanDef, PlanResult, PlanView } from '../lib/plan';
import { seededRng } from '../lib/plan-literals';
import { type ShelfLack, restockBook } from '../lib/restock';
import { shelfMemory } from '../lib/shelf-memory';
import { type FailureLedger, type LegFailure } from '../lib/leg-failures';
import { type Leg, type LegSpec, type RouteDef, taskLegPlan } from '../lib/route';
import { type RouteResult } from '../lib/route-result';
import { type LegRun, runRoute } from '../lib/route-run';
import { routeView } from '../lib/route-view';
import { IDLE_RETRY_MS, PUT_OFF_TRIES } from '../lib/supervise';
import { TICK_MS } from '../lib/util';
import { objName } from './data';
import { Game, type Learned, NO_QUEST, type Shape } from './game';
import { GameDriver, type KitEnd, type PhaseRow, playPlan } from './rehearse';
import type { Shelves } from './shelves';

/** One run of a leg or a prep. */
export interface ShelfRun {
    /** `<leg>` or `<leg>/<prep>`. */
    row: string;
    status: string;
    reason: string;
    /** The plan's end code, or its dead end. */
    code?: string;
    /** Game time in the world, walks and recorded runs included. */
    ticks: number;
    soldOut: readonly ShelfLack[];
    phases: PhaseRow[];
}
export interface ShelfRoute {
    runs: ShelfRun[];
    /** Each wait logged out, as the route said it. */
    waits: { leg: string; ms: number }[];
    /** The processes started. */
    processes: number;
    /** The last one's end. */
    end: RouteResult;
    game: Game;
}
export interface ShelfOpts {
    route: RouteDef;
    start: Shape;
    shelves: Shelves;
    plan(spec: LegSpec): PlanDef;
    source?(spec: LegSpec): string | undefined;
    facts?(leg: Leg): QuestFacts;
    learned?(leg: Leg): Promise<Learned>;
    /** Stands in for a run the model cannot play to its end; `play` rehearses it. */
    instead?(name: string, run: LegRun, game: Game, play: () => Promise<PlanResult>): Promise<PlanResult>;
    /** Whether a process that starts so has no bank to read (behind a paid door): the route then has an old record of it alone. */
    unread?(state: BotWorldState): boolean;
    /** The processes after which it is not started again. */
    most?: number;
}

/** A supervisor gives a route that ends so many times with nothing done up until its code changes, but for a look now and then. */
const FUTILE = PUT_OFF_TRIES;

/** Plays the route from `start` until it is complete, has nothing left to play, or `most` processes have run. */
export async function playAtShelves(o: ShelfOpts): Promise<ShelfRoute> {
    const { route, shelves, most = 40 } = o;
    const dir = mkdtempSync(join(tmpdir(), 'shelves-'));
    const records: Record<string, LegFailure> = {};
    const ledger: FailureLedger = {
        records,
        set: (row, rec) => {
            if (rec) records[row] = rec;
            else delete records[row];
        },
    };
    let game = new Game(NO_QUEST, o.start, seededRng(1), undefined, shelves);
    let driver = new GameDriver(game);
    const now = () => game.clock * TICK_MS;
    const seen = shelfMemory(undefined, now);
    const stages = new Map<string, number>();
    /** The game goes on with the facts of the leg's quest. */
    const turnTo = async (leg: Leg) => {
        const facts = o.facts?.(leg) ?? NO_QUEST;
        stages.set(game.facts.id, game.stage);
        const { clock } = game;
        const from = { ...game.shape(leg.name), stage: stages.get(facts.id) ?? 0 };
        const learned = await o.learned?.(leg);
        const shown = learned && atTheCounter(learned, () => waresOf(leg, o.plan, routeView(driver.state(), banked())));
        game = new Game(facts, from, seededRng(1), shown, shelves);
        game.clock = clock;
        driver = new GameDriver(game, driver.tick + 1);
    };
    const banked = () => new Map([...game.bank].map(([obj, n]) => [objName(obj), n]));
    const runs: ShelfRun[] = [];
    const waits: ShelfRoute['waits'] = [];
    const legOf = (run: LegRun) => route.legs.find(l => l.name === (run.prepFor ?? run.leg.name))!;
    const play = async (run: LegRun): Promise<PlanResult> => {
        await turnTo(legOf(run));
        const row = run.prepFor ? `${run.prepFor}/${run.leg.name}` : run.leg.name;
        const from = game.clock;
        const phases: PhaseRow[] = [];
        const { bank } = run;
        const rehearsed = async () => {
            const end = await playPlan(run.def, driver, {
                ...(bank && { bank }),
                ...(run.waitsOut && { waitsOut: run.waitsOut }),
                purse: run.purse,
                shelves: seen,
                stops: run.stops,
                ended: p => phases.push(p),
            });
            return 'why' in end ? kitEnd(row, end) : end;
        };
        const r = await (o.instead?.(row, run, game, rehearsed) ?? rehearsed());
        driver.publish();
        const code = r.deadEnd ?? r.code;
        runs.push({
            row,
            status: r.status,
            reason: r.reason,
            ...(code !== undefined && { code }),
            ticks: game.clock - from,
            soldOut: r.soldOut ?? [],
            phases,
        });
        return r;
    };
    try {
        for (let processes = 1, futile = 0; ; processes++) {
            const before = runs.length;
            const end = await runRoute(route, {
                bot: 'rehearsal',
                stops: [],
                plan: spec => (spec.task ? taskLegPlan(spec) : o.plan(spec)),
                readState: () => driver.state(),
                ...(o.unread?.(driver.state()) ? { bank: null, oldBank: banked() } : { bank: banked() }),
                runLeg: play,
                runPrep: play,
                appendJournal: () => {},
                failures: { ...ledger, records: { ...records } },
                fingerprintOf: spec => spec.name,
                wallNow: now,
                tickMs: TICK_MS,
                goOn: {
                    ...(o.source && { source: o.source }),
                    restocks: restockBook({ path: join(dir, 'restocks.json'), warn: () => {}, now }),
                },
            });
            const { kind, leg, waitMs = 0 } = end.stop;
            const met = end.legs.some(l => l.goalMet);
            futile = kind === 'restock' || met ? 0 : futile + 1;
            const over = kind === 'complete' || futile >= FUTILE || processes >= most;
            if (over) return { runs, waits, processes, end, game };
            if (runs.length === before) game.clock += Math.ceil(IDLE_RETRY_MS / TICK_MS);
            if (kind !== 'restock') continue;
            waits.push({ leg: leg ?? '', ms: waitMs });
            // logged out: the shelves come back, the bot stands still
            game.clock += Math.ceil(waitMs / TICK_MS);
            driver.publish();
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** What the shop phases of the leg's plans ask for, as the account stands. */
function waresOf(leg: Leg, plan: ShelfOpts['plan'], view: PlanView): RegExp[] {
    return [leg, ...(leg.prep ?? [])]
        .flatMap(spec => (spec.task ? taskLegPlan(spec) : plan(spec)).phases)
        .filter(p => p.task.name === 'shop')
        .flatMap(p => {
            try {
                const params = typeof p.params === 'function' ? p.params(view) : p.params;
                return (params as { buy?: { item: string }[] }).buy ?? [];
            } catch {
                // params only worked out once the phase is due
                return [];
            }
        })
        .map(b => exactName(b.item));
}

/**
 * Recorded runs, without what they bought on the side: the runner may buy between two phases, and the record then counts
 * the wares to the one before. Here they come off a shelf or not at all.
 */
const atTheCounter =
    (learned: Learned, wares: () => RegExp[]): Learned =>
    (task, params, game, phase) => {
        const effect = learned(task, params, game, phase);
        if (!effect?.loses.coins || task === 'shop') return effect;
        const sold = wares();
        const gains = Object.entries(effect.gains).filter(([obj]) => !sold.some(w => w.test(objName(obj))));
        return { ...effect, gains: Object.fromEntries(gains) };
    };

const kitEnd = (row: string, { why, soldOut }: KitEnd): PlanResult =>
    ({
        task: `plan:${row}`,
        runId: row,
        status: 'failed',
        reason: why,
        code: 'plan-kit',
        ...(soldOut.length && { soldOut, atCounter: true }),
        xpGained: {},
        phases: [],
        recent: [],
    }) as unknown as PlanResult;
