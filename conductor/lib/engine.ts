// Runs one task to its TaskResult. Preflight runs first, then the close of a modal an earlier run left
// open (closeLeftover), then the loop. Each loop the first guard (the shared ones in lib/interrupts.ts,
// then the task's own) whose `when()` holds runs, else the first of the task's steps whose `when()`
// passes. A generator step is interpreted (core/interpret.ts) with the same guards and the stops,
// watchdog and step budget as `onTick`, so they act at every tick of its waits.
// All I/O goes through the injected driver and sinks, so tests run a task on a TimelineDriver.
import { calm } from './calm';
import type { BotWorldState } from '../../sdk/types';
import { type Driver, type Guard, guardsUnder, interpret, type Interpretation, TickStall } from '../core/interpret';
import type { ActionContext, WalkSpells } from '../actions/context';
import { HeldQueue, type HeldRecipe } from '../actions/held-queue';
import type { Pathfinder } from '../actions/paths';
import { Ran } from './ran';
import type { WalkWorld } from './walk-graph';
import { clearStrayChoice, dismiss, leftoverModal, strayChoice } from '../actions/dismiss';
import { eat } from '../actions/eat';
import { declineTrade, tradeClosed } from '../actions/decline-trade';
import { closeModalUntil } from '../actions/modal';
import { prayerActive, prayerIndex, PRAYERS, setPrayer } from '../actions/prayer';
import { type Command, log, type Op, ticks, wait } from '../core/op';
import { type BankMemory, bankMemory, watchBank } from './bank-memory';
import { sleep } from './env';
import { NO_GAIN_CODE } from './gain-watch';
import {
    deathGuard,
    findFood,
    guardLabel,
    type GuardRun,
    GUARDS,
    inDanger,
    inFight,
    isAttacked,
    lowHpGuard,
    retaliateGuard,
    type TaskGuard,
    wildernessGuard,
} from './interrupts';
import { onClock, type OwedPrayer, OwedPrayers } from './owed-prayers';
import { unknownParamsReason } from './param-keys';
import { flickedBefore, PRAYER_FLICK } from './prayer-flick';
import { playerAttack, playerAttackGuard, playerDefenceGuard } from './player-guard';
import { refusedRail } from './refused';
import { defenceless, type SettleProtection, settleProtection } from './settle-protect';
import { endWorld, gainsSince, inventoryCounts, runLedger, tickRateLog } from './run-ledger';
import { rateForResult, tickRateFields, type TickRateSource } from './tick-rate';
import { playersNear } from './run-rate';
import { checkStops, describeStop, validateStops, type StopCondition } from './stop';
import {
    checkOutcomes,
    type EndedRun,
    type Outcome,
    type Sinks,
    type Step,
    stepBudgetTicks as budgetTicksOf,
    type TaskContext,
    type TaskDef,
    type TaskResult,
    type TaskStatus,
} from './task';
import { isLowHp } from './threat';
import { distance, errMessage, INVENTORY_SLOTS, mapCounter, totalXp, xpGainedSince } from './util';
import { LANDING_TICKS, type Way, WAY_PRAYER, wayGuards, wayPrayerAt } from './way';
import { DEFAULT_STUCK_AFTER_MS, taskStuckWindowMs } from './stuck-window';

/** The client must publish a new tick within this long, else the run is `stuck`. */
/** How a refusal by a task's preflight (or its params) starts the result's reason; the plan runner matches on it. */
export const PREFLIGHT_REASON = 'preflight: ';

export const TICK_STALL_MS = 30_000;
/** Consecutive loops with no applicable step before the run fails (covers mid-animation gaps). */
const MAX_IDLE_LOOPS = 20;
/**
 * Step completions (of any steps) that end on the tick they started on with the progress signature unchanged,
 * all on one tick, before the run is stuck. A guard run, an idle loop, a tick advance or a signature change
 * resets the count. A real step waits (the tick advances) or changes something; several cheap steps
 * resolving in one tick are a handful, so 50 is far above any legitimate chain and trips in well under a
 * second of a step that returns at once forever. The watchdog cannot: it is wall-clock and sized to the
 * task's longest legitimate silence (minutes), while such a loop spins hundreds of times a tick.
 */
export const MAX_NO_EFFECT_STEPS = 50;
export { DEFAULT_STUCK_AFTER_MS } from './stuck-window';
export const DEFAULT_STEP_TIMEOUT_MS = 120_000;
const DEFAULT_PROGRESS_EVERY_MS = 30_000;
/**
 * Commands other than waits a generator step may yield within one tick before the run fails: it
 * bounds a loop of commands that settle without a tick passing, which guards and stops never see.
 */
export const MAX_STEP_COMMANDS = 1000;

/** Wall ms the result waits for a failure screenshot still in flight. */
export const SCREENSHOT_GRACE_MS = 250;

/** What the run-start close of a leftover modal is reported as, in `stepRuns` and the step events. */
export const LEFTOVER_STEP = 'close-leftover';
/** What the run-start switching off of leftover prayers is reported as. */
export const LEFTOVER_PRAYERS_STEP = 'leftover-prayers';

/**
 * Held by the caller for its whole process (run-task.ts: a task, a plan or a route) and handed to every task run of it:
 * `pending` until the first of them gets past its preflight, which switches off the prayers found on.
 */
export interface RunStart {
    pending: boolean;
}
/** TaskResult.code of a run refused because a trade found open would not close, or its goods did not come back. */
export const OLD_TRADE_CODE = 'old-trade';
/** Ticks the run-start close waits for the first of its two closes (closeModalUntil). */
export const LEFTOVER_CLOSE_TICKS = 5;

/**
 * Ticks a `done` run that ends in a fight waits for it to end (60 s: long enough for one slow kill).
 */
export const SETTLE_TICKS = 100;
/** Ticks a run with none after it waits for its prayers to go off: the click, and two more where it did not take. */
const OWED_TICKS = 12;

/**
 * The HP floor of `TaskDef.holdsDialog`: the hold widens the low-hp eat window from 50% of max HP down to
 * max(HOLD_HP_FLOOR_MIN, HOLD_HP_FLOOR_FRACTION of max), never to death. At or below it the guard eats even if the
 * eat closes the dialog.
 */
export const HOLD_HP_FLOOR_MIN = 8;
export const HOLD_HP_FLOOR_FRACTION = 0.25;

/** What a choice dialog found open at the start is called, when the task does not drive dialogs itself. */
const STRAY_CHOICE = 'choice dialog';

/**
 * Closes `what` (leftoverModal), found open before the run's first step. A modal blocks loc and NPC
 * interaction, and no guard closes an op's own interface, a bank, a shop or a skill menu, so one left by
 * a killed run or a failed close would strand every later task. Bounded by closeModalUntil: two closes,
 * LEFTOVER_CLOSE_TICKS + 1 ticks. A stray choice dialog is declined or closed via clearStrayChoice instead.
 * One that stays open is logged and the run goes on.
 *
 * It runs after preflight, which therefore sees the modal still open, and under the critical guards
 * only (death, the Wilderness, and any task guard marked critical): the others act through the game,
 * which the open modal blocks (the low-HP guard's eat is refused under it, the interface guard would
 * race this close), and they get their turn at the first loop, at most LEFTOVER_CLOSE_TICKS + 1 ticks
 * later.
 */
function* closeLeftover(ctx: ActionContext, what: string): Op<Outcome> {
    yield* log(`${what} left open before the run: clearing it`);
    if (what === STRAY_CHOICE) {
        const c = yield* clearStrayChoice(ctx);
        if (!c.ok) yield* log(`${what} left open before the run did not clear: ${c.message}`);
        return;
    }
    const r = yield* closeModalUntil(ctx, what, s => !leftoverModal(s), LEFTOVER_CLOSE_TICKS);
    if (!r.ok) yield* log(`${what} left open before the run did not close: ${r.message}`);
}

/** A prayer that keeps something off the bot: left on under attack. */
const isProtect = (name: string) => name.startsWith('Protect');

/**
 * Switches off the prayers found on when the process's first task run starts. A run killed or crashed mid-fight leaves
 * its prayers on, and they drain the points to nothing while the next one walks or banks, with no altar in places
 * (Morytania). Under attack the protection prayers stay until a later task run starts in the clear: a run that flees
 * may turn nothing back on. All of them otherwise, the ones this task uses too: a task switches on what it wants itself, and `combat` then
 * switches off at its end what it switched on. Clicks as the epilogue and combat's cleanup do (setPrayer).
 */
function* dropLeftoverPrayers(ctx: ActionContext, on: string[]): Op<Outcome> {
    yield* log(`${on.join(', ')} left on before the run: switching off`);
    for (const name of on) {
        const r = yield* setPrayer(ctx, name, false);
        if (!r.ok) yield* log(`${name} left on before the run did not switch off: ${r.message}`);
    }
}

/**
 * Eats once if HP is still low, after clearing a dialog or informational modal that would swallow the
 * eat (as bot.eatFood's dismissBlockingUI does). The caller skips it under a bank or shop, which this
 * leaves open.
 */
function* eatBeforeLeaving(ctx: ActionContext): Op<void> {
    yield* dismiss(ctx);
    const s = ctx.state();
    const food = isLowHp(s) ? findFood(s) : undefined;
    if (food) yield* eat(ctx, food);
}

/** The sends that act on something, whose reason names the target a refusal was for. */
const TARGETED_SEND = /^(interact|useItemOn|spellOn|talk|pickup)/;

/** A zero-tick wait: a point where the interpreter calls `onTick`, which then cancels the step. */
const CHECKPOINT: Command = { type: 'wait', label: 'command cap', until: () => false, ticks: 0 };

export interface ExecuteOptions {
    driver: Driver;
    sinks: Sinks;
    /**
     * The engine's tick length (lib/tick-rate.ts), which may still be measuring when the run starts: logged in the
     * start event when known then, else in a `tick-rate` event once it is; the result waits for it, except that of
     * a failed run left in danger (rateForResult).
     */
    tickRate?: TickRateSource;
    /** Wall-clock milliseconds for the watchdog, `minutes:` stops and progress lines. Default `driver.now()`. */
    now?: () => number;
    /** Routes for the walkTo op (TaskContext.pathfinder); default the SDK's collision data. */
    pathfinder?: Pathfinder;
    /** Where the walkTo op plans its way (TaskContext.walkWorld); default the world index's. */
    walkWorld?: WalkWorld;
    /**
     * The bank as the plan last saw it open before this run, item name -> count (TaskContext.bank, which the run's
     * own states showing the bank open update); absent when no plan has seen it. Recorded with the run's inputs, so
     * a replay plans as the run did.
     */
    bank?: Readonly<Record<string, number>>;
    /** Item actions the run does while it walks (TaskContext.carry); recorded with the run's inputs, as `bank` is. */
    carry?: readonly HeldRecipe[];
    /** ActionContext.walkSpells; recorded with the run's inputs, as `bank` is. */
    walkSpells?: WalkSpells;
    /** The plan's dangerous ways (PlanDef.ways): their guards run beside the task's; recorded with the run's inputs, as `bank` is. */
    ways?: readonly Way[];
    /** The prayers the plan's runs before this one left to be switched off (lib/owed-prayers.ts); recorded with the run's inputs, as `bank` is. */
    owedPrayers?: readonly OwedPrayer[];
    /** Another run sees to the prayers this one owes (TaskResult.prayersOwed); without it the run waits for them at its end. */
    prayersGoOn?: boolean;
    /** The process's run start, still pending or not (RunStart); recorded with the run's inputs, as `bank` is. */
    runStart?: RunStart;
    botName: string;
    runId: string;
    /** Where the event sink writes; reported in the result. */
    logFile: string;
    rawParams: unknown;
    stops: StopCondition[];
    /** Print a progress line this often. Default DEFAULT_PROGRESS_EVERY_MS. */
    progressEveryMs?: number;
    /**
     * A stop from outside the task (a plan's `until` and its own stops), checked after `stops` at the
     * same points. A non-null return ends the run: a string `done` with it as the reason, an ExternalEnd
     * `stuck` with its code.
     */
    externalStop?: (s: BotWorldState) => string | ExternalEnd | null;
    /** As `TaskDef.handsOver`, from outside: the caller acts on a fight this run ends in, so it is not settled. */
    handsOver?: (end: EndedRun) => boolean;
    /** The runId of the plan this run is a phase of; copied into the result. */
    partOf?: string;
    /** Where the run counts what acted (TaskResult.ran), for a caller that reports it of a killed one; default its own. */
    ran?: Ran;
}

/** The bank memory's count of an item by name, case aside: 0 for one it does not hold. */
const bankCount =
    (bank: BankMemory) =>
    (item: string): number => {
        const name = item.toLowerCase();
        let n = 0;
        for (const [k, count] of bank.counts() ?? []) if (k.toLowerCase() === name) n += count;
        return n;
    };

/**
 * TaskResult.code for the engine's own refusals and ends, which no task declares: a reader (tools/failure-patterns.ts)
 * classes a run by it where the reason may be reworded.
 */
export type EngineCode =
    | 'invalid-params'
    | 'bad-declaration'
    | 'bad-stop'
    | 'under-attack'
    | typeof OLD_TRADE_CODE
    | 'preflight'
    | 'threw'
    | 'async'
    | 'no-step'
    | 'no-effect-loop'
    | 'no-change'
    | 'tick-stall'
    | 'step-timeout'
    | 'command-cap'
    | 'refused'
    | 'unexpected';

/** An external stop for a run that got nowhere: it ends `stuck`, so no fight is waited out. */
export interface ExternalEnd {
    reason: string;
    code: string;
}

/** An End the engine makes itself. */
const engineEnd = (status: TaskStatus, code: EngineCode, reason: string): End => ({ status, reason, code });

/** `by` is the step or guard that ended the run (TaskResult.endedBy), `code` its outcome's (TaskResult.code). */
type End = { status: TaskStatus; reason: string; by?: string; code?: string };

/**
 * What the watchdog compares: any change in XP, position, inventory counts or HP (regeneration) counts as
 * progress. `hp: false` leaves HP out, for comparisons where regeneration is not progress (a plan's idle rail);
 * `skipItems` leaves those item ids out of the inventory; `quests: true` adds the quest tab (name and colour).
 */
export function progressSignature(
    s: BotWorldState,
    {
        hp = true,
        pos = true,
        skipItems = [],
        quests = false,
    }: { hp?: boolean; pos?: boolean; skipItems?: number[]; quests?: boolean } = {},
): string {
    const xp = totalXp(s);
    const p = s.player;
    const inv = s.inventory
        .filter(i => !skipItems.includes(i.id))
        .map(i => `${i.id}x${i.count}`)
        .join(',');
    let base = `${xp}|${pos ? `${p?.worldX},${p?.worldZ},${p?.level}` : ''}|${inv}`;
    if (quests) base += `|${(s.questTab ?? []).map(q => `${q.name}:${q.colour}`).join(',')}`;
    return hp ? `${base}|${p?.hp}` : base;
}

const posOf = (s: BotWorldState) => (s.player ? { x: s.player.worldX, z: s.player.worldZ } : null);

const isOp = (x: unknown): x is Op<Outcome> => typeof x === 'object' && x !== null && 'next' in x;

/**
 * An `async` step, guard or preflight (from a cast or plain JS, as the types allow none) returns a
 * promise that would run on unobserved, out of reach of the guards and stops. True for one, whose
 * rejection is then handled.
 */
function strayPromise(x: unknown): boolean {
    if (!(x instanceof Promise)) return false;
    x.catch(() => {});
    return true;
}

/**
 * A guard's `run` returned a promise. Thrown from the guard wrapper, so it ends the run whether the
 * guard fired between steps or inside an interpreted wait; its message is the run's reason.
 */
class AsyncGuard extends Error {
    override name = 'AsyncGuard';
}

/**
 * The end `outcome` makes of the run, from the step or guard `name` that may end it with the codes in `declared`.
 * A code it does not declare ends the run `error`: a plan could not look it up.
 */
function ended(name: string, outcome: Outcome, declared: ReadonlySet<string>, who: 'step' | 'guard'): End | null {
    if (!outcome || !('fail' in outcome || 'done' in outcome)) return null;
    const { code } = outcome;
    if (code !== undefined && !declared.has(code)) {
        return engineEnd(
            'error',
            'bad-declaration',
            `${who} "${name}" ended with outcome code "${code}", which it does not declare`,
        );
    }
    const end: End =
        'fail' in outcome
            ? { status: 'failed', reason: `${name}: ${outcome.fail}`, by: name }
            : { status: 'done', reason: `${name}: ${outcome.done}`, by: name };
    return code === undefined ? end : { ...end, code };
}

const unexpected = (name: string, r: Interpretation<Outcome>): End =>
    engineEnd('error', 'unexpected', `step "${name}" ended unexpectedly: ${JSON.stringify(r)}`);

/**
 * Delegates to `op`, counting each command other than a wait with `count`. When `count` reports the
 * cap just passed, it yields a zero-tick wait in place of that command, where `onTick` reports the
 * overrun and the interpreter cancels the step, running its `finally` blocks. Hand-rolled because
 * `yield*` can't count.
 */
function* capped<T>(op: Op<T>, count: () => boolean): Op<T> {
    let resume: { value: unknown } | { error: unknown } = { value: undefined };
    for (;;) {
        const r: IteratorResult<Command, T> = 'error' in resume ? op.throw(resume.error) : op.next(resume.value);
        if (r.done) return r.value;
        const cmd: Command = r.value;
        if (cmd.type !== 'wait' && cmd.type !== 'critical' && count()) {
            try {
                yield CHECKPOINT;
            } catch (error) {
                resume = { error };
                continue;
            }
        }
        try {
            resume = { value: yield cmd };
        } catch (error) {
            resume = { error };
        }
    }
}

/** Any task, whatever its memory type: the engine only creates its memory and hands it to the steps. */
type AnyTaskDef = TaskDef<TaskDef['params'], object>;

export async function executeTask(def: AnyTaskDef, opts: ExecuteOptions): Promise<TaskResult> {
    const { sinks, botName, runId, logFile, stops } = opts;
    // The bank from the plan's record on, as last seen open: what the run's own banking shows replaces it, so a
    // later walk does not detour for an item the run has withdrawn or found missing.
    const bankSeen = opts.bank && bankMemory(new Map(Object.entries(opts.bank)));
    const driver = bankSeen ? watchBank(opts.driver, bankSeen) : opts.driver;
    const now = opts.now ?? (() => driver.now());
    const startedAt = now();
    const screenshots: string[] = [];

    const emit = (event: Record<string, unknown>) => sinks.event(event);
    const say = (msg: string) => sinks.print(`[task:${def.name}] ${msg}`);

    const parsed = def.params.safeParse(opts.rawParams ?? {});
    const initial = driver.state();
    const ledger = runLedger(initial);
    const { xpBefore } = ledger;

    // A def built without defineTask is sized and its outcome codes checked here too; a bad `silent` or
    // `outcomes` fails the run once it has started.
    let stuckAfterMs = DEFAULT_STUCK_AFTER_MS;
    let badDeclaration: string | null = null;
    // The params' own guards count with the task's: their names and outcome codes are checked and mapped alike.
    const { prayers: kept = [] } = (parsed.success ? parsed.data : {}) as { prayers?: string[] };
    const ways = wayGuards(opts.ways ?? [], kept, {
        yields: (index, s) => owed.yields(index, s),
        settling: (index, s) => owed.settling(index, s),
    });
    let protection: SettleProtection | null = null;
    const given = onClock(opts.owedPrayers ?? [], initial.tick);
    const heldPrayers = (parsed.success ? def.holdsPrayers?.(parsed.data) : undefined) ?? [];
    const owed = new OwedPrayers(given, {
        held: heldPrayers,
        others: s => [...ways.left(s), ...(protection?.left(s) ?? [])],
        goesOn: !!opts.prayersGoOn,
        replacing: s => ways.replacing(s),
    });
    const paramGuards = [
        ...(parsed.success ? (def.guardsFor?.(parsed.data) ?? []) : []),
        ...ways.guards,
        ...(given.length > 0 ? [owed.guard] : []),
    ];
    // A flick of a prayer whose last clicks may still be landing goes by them as by its own.
    const lastClicks = given.filter(o => heldPrayers.some(name => prayerIndex(name) === prayerIndex(o.name)));
    if (lastClicks.length > 0) flickedBefore(parsed.data as object, Math.max(...lastClicks.map(o => o.at)));
    // Where the run may stand in the Wilderness: another player's attack (lib/player-guard.ts), ahead of the low-HP guard.
    const wilderness = parsed.success ? (def.allowWilderness?.(parsed.data) ?? false) : false;
    const playerGuards = [
        ...(wilderness ? [playerDefenceGuard] : []),
        ...(wilderness === true ? [playerAttackGuard(s => def.whenAttacked?.(ctx.params, s) ?? 'ends')] : []),
    ];
    const allGuards = [...GUARDS, ...playerGuards, ...(def.guards ?? []), ...paramGuards];
    try {
        stuckAfterMs = taskStuckWindowMs(def);
        checkOutcomes(`task "${def.name}"`, def.outcomes);
        for (const g of allGuards) checkOutcomes(`guard "${g.name}" of task "${def.name}"`, g.outcomes);
    } catch (e) {
        badDeclaration = errMessage(e);
    }
    const taskCodes = new Set(Object.keys(def.outcomes ?? {}));
    const guardCodes = new Map(allGuards.map(g => [guardLabel(g.name), new Set(Object.keys(g.outcomes ?? {}))]));
    /** `ended` for a step (the task's codes) or a guard, by its label (the guard's own). */
    const endOf = (name: string, outcome: Outcome): End | null => {
        const own = guardCodes.get(name);
        return own ? ended(name, outcome, own, 'guard') : ended(name, outcome, taskCodes, 'step');
    };
    const stepTimeoutMs = def.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
    const stepBudgetTicks = budgetTicksOf(stepTimeoutMs);
    const progressEveryMs = opts.progressEveryMs ?? DEFAULT_PROGRESS_EVERY_MS;

    const counters = new Map<string, number>();
    /** Each step's streak counts, dropped when its `when` is checked false. */
    const streaks = new Map<Step<unknown, object>, Map<string, number>>();
    /** The step whose `run` is in progress; it owns the streaks `ctx.streak` returns. */
    let running: Step<unknown, object> | null = null;
    /** The tick the op runOp is interpreting started at, which its tick budget counts from; null between ops. */
    let opStartTick: number | null = null;
    /** Best-effort screenshot into this run's log and result; null where the client does not render. */
    const takeScreenshot = async (label: string): Promise<string | null> => {
        try {
            const path = await sinks.screenshot(`${def.name}-${label}`);
            if (!path) return null;
            screenshots.push(path);
            emit({ type: 'screenshot', label, path });
            return path;
        } catch {
            return null;
        }
    };
    /** Walks that left a better teleport out for want of its runes (actions/walk/hops.ts logs each). */
    let teleportsLeftOut = 0;
    const ran = opts.ran ?? new Ran();
    const robbed = (owner: string): boolean | null => {
        const known = driver.robbed(owner);
        if (known) ran.add('robbed');
        else if (known === null) ran.add('robbed not known');
        return known;
    };
    const ctx: TaskContext<unknown, object> = {
        botName,
        params: parsed.success ? parsed.data : undefined,
        state: () => driver.state(),
        log: (msg, data) => {
            if (data?.teleportLeftOut !== undefined) {
                teleportsLeftOut++;
                ran.add('teleport left out');
            }
            say(msg);
            emit({ type: 'log', msg, data });
        },
        startTick: initial.tick,
        tally: name => ran.add(name),
        task: { name: def.name, ...(def.silent && { silent: def.silent }), stuckAfterMs },
        memory: def.memory?.() ?? {},
        previousPos: null,
        counter: name => mapCounter(counters, name),
        streak: name => {
            if (!running) throw new Error(`ctx.streak("${name}") called outside a step's run`);
            let counts = streaks.get(running);
            if (!counts) {
                counts = new Map();
                streaks.set(running, counts);
            }
            return mapCounter(counts, name);
        },
        ...(opts.pathfinder && { pathfinder: opts.pathfinder }),
        ...(opts.walkWorld && { walkWorld: opts.walkWorld }),
        ...(opts.walkSpells && { walkSpells: opts.walkSpells }),
        ...(bankSeen && { bank: bankCount(bankSeen) }),
        noteBank: note => driver.noteBank(note),
        prayerLanding: index => owed.landing(index, driver.state()),
        prayerClicked: index => owed.clicked(index, driver.state()),
        robbed,
        ...(opts.carry && { carry: new HeldQueue(opts.carry) }),
        stepTicksLeft: () => (opStartTick === null ? undefined : opStartTick + stepBudgetTicks - driver.state().tick),
        inventoryFull: () => driver.state().inventory.length >= INVENTORY_SLOTS,
        distanceTo: (x, z) => {
            const p = driver.state().player;
            return p ? distance({ x: p.worldX, z: p.worldZ }, { x, z }) : Infinity;
        },
    };
    let currentPos = posOf(initial);

    /** What the last targeted send was for (its `reason`): what a refusal names. */
    let lastTarget: string | null = null;
    // Ops' log and screenshot commands land in this run's log and result like the context's own.
    const view: Driver = {
        state: () => driver.state(),
        nextTick: () => driver.nextTick(),
        midTick: async () => {
            const held = await driver.midTick();
            ran.add(held ? 'held' : 'not held');
            return held;
        },
        send: async action => {
            if (TARGETED_SEND.test(action.type)) lastTarget = action.reason;
            const sent = await driver.send(action);
            if (!sent.success) ran.add(`refused:${sent.reason ?? action.type}`);
            else if (action.type === 'togglePrayer') owed.sent(action.prayerIndex, driver.state().tick);
            return sent;
        },
        scan: radius => driver.scan(radius),
        log: ctx.log,
        screenshot: takeScreenshot,
        noteBank: note => driver.noteBank(note),
        robbed,
        now: () => driver.now(),
    };

    const stepRuns: Record<string, number> = {};
    let loops = 0;
    let lastStep: string | null = null;

    const stateOrNull = (): BotWorldState | null => {
        try {
            return driver.state();
        } catch {
            return null;
        }
    };

    /** The run is the healing (TaskDef.healsItself), and nothing hurries it. */
    const healing = (s: BotWorldState) => parsed.success && !!def.healsItself?.(s, parsed.data) && calm(s);

    /**
     * Best effort, once: leave the bot above the low-HP line when food is at hand. A run can end on the
     * tick HP drops (a stop, the watchdog, a step's `done`, another guard's `fail`) before the low-HP
     * guard acts. Runs with no guards or stops, bounded by the ops' own tick limits and by TickStall.
     * Skipped under an open bank or shop: the game refuses the eat there, so it would only delay the
     * result. Never throws.
     */
    const eatIfHurt = async () => {
        try {
            const s = stateOrNull();
            if (!s || s.bank.isOpen || s.shop.isOpen) return;
            if (isLowHp(s) && findFood(s) && !healing(s)) await interpret(eatBeforeLeaving(ctx), { driver: view });
        } catch {
            // The result still reports the HP and combat state the bot was left in.
        }
    };

    // A dialog the run keeps open for the next phase: the eat would close it. Only above the HP floor: the hold
    // widens the low-hp eat window from 50% down to the floor, never to death; below it the guard eats even if
    // that closes the dialog.
    const holdsDialog = (s: BotWorldState) => {
        const p = s.player;
        return (
            parsed.success &&
            !!p &&
            p.hp > Math.max(HOLD_HP_FLOOR_MIN, Math.ceil(HOLD_HP_FLOOR_FRACTION * p.maxHp)) &&
            !!def.holdsDialog?.(ctx.params, s)
        );
    };

    /**
     * The task's `onEnd` cleanup, once, best effort: under no guards and no stops (the stop that ended the run
     * would fire again). Skipped when the params never parsed. Never throws; a failure is logged.
     */
    const runCleanup = async (hook: 'beforeSettle' | 'onEnd', fightTaken = false) => {
        const cleanup = def[hook];
        if (!cleanup || !parsed.success) return;
        try {
            await interpret(cleanup(ctx, { fightTaken, prayers: owed }), { driver: view });
        } catch (e) {
            say(`${hook} failed: ${errMessage(e)}`);
        }
    };

    /** One per run, so the dialog guard fires at most once a tick even across consecutive steps. */
    const firedAt = new Map<string, number>();

    /**
     * A `done` run that ends in a fight (`inFight`; not one of a task that `handsOver`, nor one a plan's next phase takes) waits up to SETTLE_TICKS for it to end,
     * under the shared guards only and with no stops (the stop that ended the run would fire again);
     * TickStall still ends it. An abort guard that ends without an outcome (an eat) resumes the wait on
     * what is left of the budget; one that fails makes the run `failed`. The wait is protected (settle-protect.ts), and
     * an eat with no Prayer points left ends it while the attack goes on: the next phase fights on or gets away, and a plan
     * whose next phase is refused under attack disengages (plan/escape.ts).
     */
    const settle = async (end: End): Promise<End> => {
        const from = driver.state().tick;
        const settled = (s: BotWorldState): End => ({
            ...end,
            reason: inFight(s)
                ? `${end.reason}; still in combat after ${SETTLE_TICKS} ticks`
                : `${end.reason}; fight settled in ${s.tick - from} ticks`,
        });
        const start = driver.state();
        const handed = [...ways.left(start), ...owed.notHeld(start, true)];
        protection = settleProtection(
            start,
            paramGuards.some(g => g.name === PRAYER_FLICK),
            opts.ways?.length || handed.length > 0 ? handed : null,
            owed.notHeld(start, false),
            (index, s) => owed.settling(index, s),
        );
        const { left: ours } = protection;
        // The run's own flick stands back for the protection's: two of them would click the same prayer.
        const { guards: protecting } = protection;
        // One clicker for the ways' prayer: with the protection at work it is that one, which flicks it.
        const mine = protecting.length > 0 ? paramGuards.filter(g => !g.name.startsWith(WAY_PRAYER)) : paramGuards;
        const own = [...shared, ...mine].map(g =>
            g.name === PRAYER_FLICK
                ? { ...g, when: (s: BotWorldState, run: GuardRun) => ours(s).length === 0 && g.when(s, run) }
                : g,
        );
        const active = [...own, ...protecting].map(wrap);
        try {
            for (;;) {
                const left = SETTLE_TICKS - (driver.state().tick - from);
                if (left <= 0) return settled(driver.state());
                const r = await interpret(
                    wait('settle fight', s => !inFight(s), left),
                    { driver: view, guards: active, firedAt },
                );
                if (r.kind === 'returned') return settled(r.value.state);
                if (r.kind === 'cancelled') return unexpected('settle fight', r);
                const e = endOf(r.by, r.outcome);
                if (e) return { ...e, reason: `${end.reason}; ${e.reason}` };
                const s = driver.state();
                if (r.by === guardLabel(lowHpGuard.name) && defenceless(s))
                    return {
                        ...end,
                        reason: `${end.reason}; still in combat after ${s.tick - from} ticks, left at hp ${s.player?.hp}/${s.player?.maxHp} with no Prayer points`,
                    };
            }
        } catch (e) {
            if (e instanceof TickStall) return engineEnd('stuck', 'tick-stall', `${end.reason}; ${e.message}`);
            return engineEnd('error', 'threw', `${end.reason}; settle fight threw: ${errMessage(e)}`);
        }
    };

    /** Waits for a way's prayer click still landing, best effort: whoever clicks next reads the state it makes. */
    const landWayClick = async () => {
        try {
            for (let n = 0; n < LANDING_TICKS && ways.landing(driver.state()); n++)
                await interpret(ticks(1), { driver: view });
        } catch (e) {
            say(`could not wait for the prayer: ${errMessage(e)}`);
        }
    };

    /**
     * With no run after this one: waits until the prayers it owes are off, under the shared guards, as the bot may still be
     * attacked (a low one eats). Best effort: never throws.
     */
    const landOwed = async () => {
        const start = stateOrNull();
        owed.taskOver();
        const done = (s: BotWorldState) => !s.inGame || owed.left(s).every(o => o.kept);
        if (!start || done(start)) return;
        try {
            const active = [...shared, owed.guard].map(wrap);
            for (;;) {
                const left = OWED_TICKS - (driver.state().tick - start.tick);
                if (left <= 0 || done(driver.state())) break;
                const r = await interpret(wait('prayers off', done, left), { driver: view, guards: active, firedAt });
                if (r.kind !== 'aborted' || endOf(r.by, r.outcome)) break;
            }
        } catch (e) {
            say(`could not wait for the prayers to go off: ${errMessage(e)}`);
        }
        const s = stateOrNull();
        const on = s ? owed.left(s).filter(o => !o.kept && prayerActive(s, prayerIndex(o.name)!)) : [];
        if (on.length > 0) ctx.log(`prayers still on after the run: ${on.map(o => o.name).join(', ')}`);
    };

    /** Switches the wait's protection off, best effort: never throws. */
    const dropProtection = async (p: SettleProtection) => {
        try {
            await interpret(p.off(ctx, !!ctx.allowed?.includes('dialog')), { driver: view });
        } catch (e) {
            say(`could not end the protection: ${errMessage(e)}`);
        }
    };

    /** The task's diagnostics hook, best effort: a throw is logged and the result carries none. */
    const readDiagnostics = (): { diagnostics?: Record<string, unknown>; warnings?: string[] } => {
        try {
            return def.diagnostics?.(ctx) ?? {};
        } catch (e) {
            say(`diagnostics failed: ${errMessage(e)}`);
            return {};
        }
    };

    const rateLog = tickRateLog(opts.tickRate, emit);
    const finish = async (
        endStatus: TaskStatus,
        endReason: string,
        endBy?: string,
        endCode?: string,
    ): Promise<TaskResult> => {
        await landWayClick();
        const atStop = stateOrNull();
        const keepsDialog = endStatus === 'done' && !!atStop && holdsDialog(atStop);
        const asked: End = { status: endStatus, reason: endReason, by: endBy, code: endCode };
        const done = endStatus === 'done';
        const fightOn = (done || endCode === NO_GAIN_CODE) && !!atStop && inFight(atStop) && !keepsDialog;
        const ownHandOver = fightOn && !!def.handsOver?.(ctx);
        const fightTaken =
            fightOn &&
            !ownHandOver &&
            !!opts.handsOver?.({
                status: endStatus,
                reason: endReason,
                ...(endCode !== undefined && { code: endCode }),
                ...(endBy !== undefined && { endedBy: endBy }),
                ...gainsSince(ledger, atStop),
            });
        // one that gained nothing waits for no fight: the plan chooses again or gets the bot away
        const settles = done && fightOn && !ownHandOver && !fightTaken;
        if (settles) await runCleanup('beforeSettle');
        const { status, reason, by, code } = settles ? await settle(asked) : asked;
        // Not awaited here: a client with no canvas answers only by timing out, which must not hold up the eat, the
        // result or a plan's next phase. It joins `screenshots` when it lands; the process settles it before it exits.
        const shot = status !== 'done' ? takeScreenshot(status) : undefined;
        // Eating first: a slow onEnd must not delay it at low HP.
        if (by !== guardLabel(deathGuard.name) && !keepsDialog) await eatIfHurt();
        // A run that failed in the wait and is still attacked is in danger: its protection stays on for what gets the bot
        // out (`prayersLeftOn`).
        const danger = status !== 'done' && !!stateOrNull() && isAttacked(driver.state());
        if (protection && !danger) await dropProtection(protection);
        await runCleanup('onEnd', fightTaken);
        const end = stateOrNull();
        if (end && wilderness) owed.handOn(end, playerAttack(ctx).leftOn(end));
        if (!opts.prayersGoOn) await landOwed();
        // A failed run that leaves the bot in danger waits for nothing more: the epilogue starts only after the result.
        const left = stateOrNull();
        const urgent = status !== 'done' && !!left && inDanger(left);
        const rate = await rateForResult(opts.tickRate, urgent);
        rateLog.note();
        // A rendering client answers well inside this, so the result still names its screenshot.
        if (shot && !urgent) await Promise.race([shot, sleep(SCREENSHOT_GRACE_MS)]);
        const s = stateOrNull();
        const gains = gainsSince(ledger, s);
        const prayersLeftOn = s ? [...new Set([...(protection?.left(s) ?? []), ...ways.left(s)])] : [];
        const prayersOwed = s ? owed.handed(s) : given;
        const extra = parsed.success ? readDiagnostics() : {};
        if (teleportsLeftOut) extra.diagnostics = { ...extra.diagnostics, teleportsLeftOut };
        const result: TaskResult = {
            task: def.name,
            bot: botName,
            runId,
            ...(opts.partOf !== undefined && { partOf: opts.partOf }),
            ...tickRateFields(rate),
            status,
            reason,
            ...(by !== undefined && { endedBy: by }),
            ...(code !== undefined && { code }),
            params: ctx.params ?? opts.rawParams,
            durationMs: now() - startedAt,
            loops,
            stepRuns,
            lastStep,
            ...gains,
            ...endWorld(s),
            screenshots,
            logFile,
            ran: ran.report(),
            ...(extra.diagnostics && Object.keys(extra.diagnostics).length > 0 && { diagnostics: extra.diagnostics }),
            ...(extra.warnings && extra.warnings.length > 0 && { warnings: extra.warnings }),
            ...(keepsDialog && { holdsDialog: true as const }),
            ...(prayersLeftOn.length > 0 && { prayersLeftOn }),
            ...(prayersOwed.length > 0 && { prayersOwed: [...prayersOwed] }),
        };
        for (const w of extra.warnings ?? []) say(`warning: ${w}`);
        emit({ type: 'result', ...result });
        say(`${status}: ${reason}`);
        return result;
    };

    const refuse = (status: TaskStatus, code: EngineCode, reason: string) => finish(status, reason, undefined, code);

    emit({
        type: 'start',
        task: def.name,
        bot: botName,
        params: opts.rawParams,
        stops,
        ...tickRateFields(opts.tickRate?.get()),
    });
    rateLog.started();

    if (!parsed.success) {
        return refuse(
            'error',
            'invalid-params',
            `invalid params: ${parsed.error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`,
        );
    }
    if (badDeclaration) return refuse('error', 'bad-declaration', badDeclaration);
    try {
        validateStops(stops, initial);
    } catch (e) {
        return refuse('error', 'bad-stop', errMessage(e));
    }
    // A task built without defineTask (a cast, JSON) bypasses the AllowableGuard type.
    // `allowGuards` counts too: it must not be a way round the refusal.
    const allowed: readonly string[] = [...(def.allow ?? []), ...(def.allowGuards?.(ctx.params) ?? [])];
    ctx.allowed = allowed;
    const critical = GUARDS.filter(g => g.critical && allowed.includes(g.name)).map(g => g.name);
    if (critical.length)
        return refuse('error', 'bad-declaration', `task allows critical guard(s): ${critical.join(', ')}`);
    // Guards share episodes, step counts and the suspend bookkeeping by name.
    const names = allGuards.map(g => g.name);
    const clashes = names.filter((n, i) => names.indexOf(n) !== i);
    if (clashes.length)
        return refuse('error', 'bad-declaration', `task guard name(s) taken: ${[...new Set(clashes)].join(', ')}`);
    // A plain `z.object` drops a key it does not have, so a misspelt or stale param would run on its default.
    const unknown = unknownParamsReason(def, opts.rawParams ?? {});
    if (unknown) return refuse('failed', 'invalid-params', `${PREFLIGHT_REASON}${unknown}`);
    say(`start ${JSON.stringify(ctx.params)}${stops.length ? ` until ${stops.map(describeStop).join(' | ')}` : ''}`);

    // Nothing owns a trade at a run's start: a run that was killed left it, and the server holds what it had offered. Before
    // the preflight, which counts the pack.
    if (!tradeClosed(initial)) {
        say('a trade was left open before the run: declining it');
        ran.add('old trade declined');
        try {
            const r = await interpret(declineTrade(ctx), { driver: view });
            if (r.kind !== 'returned') return refuse('error', 'unexpected', 'the old trade was not declined');
            if (!r.value.ok)
                return refuse('failed', OLD_TRADE_CODE, `a trade was left open before the run: ${r.value.message}`);
        } catch (e) {
            return refuse('error', 'threw', `declining the old trade threw: ${errMessage(e)}`);
        }
        ledger.invBefore = inventoryCounts(driver.state());
    }

    // Read again only where the old trade took ticks to see off: nothing else since the first read waits, and a replay of a
    // recording has one read for it.
    const started = tradeClosed(initial) ? initial : driver.state();
    const start = started.player;
    // The client's inCombat flag outlasts a fight: only an attacker or a recent hit refuses the start.
    if (start && isAttacked(started) && !def.startInCombat?.(ctx.params, started))
        return refuse(
            'failed',
            'under-attack',
            `in combat at (${start.worldX},${start.worldZ}); handle the attacker first`,
        );
    try {
        const refused: unknown = def.preflight?.(ctx);
        if (strayPromise(refused))
            return refuse('error', 'async', 'preflight returned a promise: async preflights are not supported');
        if (refused) return refuse('failed', 'preflight', `${PREFLIGHT_REASON}${String(refused)}`);
    } catch (e) {
        emit({ type: 'exception', message: errMessage(e), stack: e instanceof Error ? e.stack : undefined });
        return refuse('error', 'threw', `preflight threw: ${errMessage(e)}`);
    }

    // Each guard's episode state, from when it first runs until its `when` is next checked false.
    const episodes = new Map<string, object>();
    const inWilderness = !!wilderness;
    ctx.entersWilderness = wilderness === true;
    const retaliatesOff = !!def.retaliatesOff?.(ctx.params);
    const shared: TaskGuard[] = GUARDS.filter(
        g =>
            !allowed.includes(g.name) &&
            !(inWilderness && g.name === wildernessGuard.name) &&
            !(retaliatesOff && g.name === retaliateGuard.name),
    );
    const beforeLowHp = shared.findIndex(g => g.name !== deathGuard.name && g.name !== wildernessGuard.name);
    shared.splice(beforeLowHp, 0, ...playerGuards);
    const enabled = [...shared, ...(def.guards ?? []), ...paramGuards];
    // At low HP with no food a task that keeps going holds the guard off, in a fight or not: out of combat the guard would
    // wait in place for HP to regenerate (re-firing every loop and aborting the walk), where the task's own walk
    // reaches somewhere it can regenerate or bank. `when` is pure, so food is read here.
    const goesOnWithoutFood = !!def.keepGoingWithoutFood?.(ctx.params);
    /** The guards whose last check held but had to wait (`TaskGuard.waits`): that check ends no episode. */
    const waiting = new Set<string>();
    const wrap = (g: (typeof enabled)[number]): Guard => ({
        name: guardLabel(g.name),
        policy: g.policy,
        critical: g.critical,
        urgent: g.urgent,
        yieldsToUrgent: g.yieldsToUrgent,
        when: s => {
            const holds =
                g.when(s, ctx) &&
                !(goesOnWithoutFood && g.name === lowHpGuard.name && !findFood(s)) &&
                !(g.name === lowHpGuard.name && healing(s)) &&
                !(g.name === lowHpGuard.name && holdsDialog(s)) &&
                // A player's attack has one that eats and one that clicks prayers.
                !(wilderness && (g.name === lowHpGuard.name || g.clicksPrayer) && playerAttack(ctx).on(s));
            const waits = holds && !!g.waits?.(s);
            if (waits && !waiting.has(g.name)) ran.add(`${guardLabel(g.name)} put off`);
            if (waits) waiting.add(g.name);
            else waiting.delete(g.name);
            return holds && !waits;
        },
        cleared: () => {
            if (!waiting.has(g.name)) episodes.delete(g.name);
        },
        run: s => {
            const label = guardLabel(g.name);
            stepRuns[label] = (stepRuns[label] ?? 0) + 1;
            ran.add(label);
            let episode = episodes.get(g.name);
            if (!episode) {
                episode = g.episode();
                episodes.set(g.name, episode);
            }
            const out: unknown = g.run(s, ctx, episode);
            if (strayPromise(out))
                throw new AsyncGuard(`guard "${label}" returned a promise: async guards are not supported`);
            return out as ReturnType<Guard['run']>;
        },
    });
    const guards = enabled.map(wrap);

    let signature = progressSignature(initial);
    let lastProgressAt = now();
    let lastTick = initial.tick;
    /** Game ticks since the run started (a `ticks:` stop). */
    let elapsedTicks = 0;
    let lastTickAt = now();
    let lastReportAt = now();
    let idleLoops = 0;
    /**
     * Step completions (across different steps) with no tick advance and no signature change, all on the
     * tick `noEffectTick` (MAX_NO_EFFECT_STEPS); guards, idle loops and a new tick reset it.
     */
    let noEffectSteps = 0;
    let noEffectTick = -1;
    const refusals = refusedRail(initial);
    /** Calls of `opts.externalStop` so far: the one that fires is recorded, for the replay to fire on. */
    let externalChecks = 0;

    /**
     * Watchdog, stops (the task's, then the external one) and progress lines. Runs between steps and
     * on every check of a generator step's waits, often several times a tick: everything here
     * compares against the last change, so a repeat call on the same state changes nothing. A stop
     * ends the run, so the external one fires (and is emitted) at most once.
     */
    const checkRun = (s: BotWorldState): End | null => {
        const t = now();
        // Watchdog: the client must keep ticking, and the bot must keep changing something.
        if (s.tick !== lastTick) {
            // The client's counter restarts with the client: a drop rebases instead of rewinding the run.
            elapsedTicks += Math.max(0, s.tick - lastTick);
            lastTick = s.tick;
            lastTickAt = t;
        } else if (t - lastTickAt > TICK_STALL_MS) {
            return engineEnd('stuck', 'tick-stall', `client stopped publishing ticks for ${TICK_STALL_MS / 1000}s`);
        }
        rateLog.note();
        const sig = progressSignature(s);
        if (sig !== signature) {
            signature = sig;
            lastProgressAt = t;
        } else if (t - lastProgressAt > stuckAfterMs) {
            return engineEnd(
                'stuck',
                'no-change',
                `no XP, position, HP or inventory change for ${Math.round(stuckAfterMs / 1000)}s (last step: ${lastStep})`,
            );
        }
        const stop = checkStops(stops, s, xpBefore, t - startedAt, elapsedTicks);
        if (stop) return { status: 'done', reason: stop };
        const refused = refusals(s);
        if (refused) {
            const after = lastTarget ? ` (last target: ${lastTarget})` : '';
            return engineEnd(
                'failed',
                'refused',
                `refused ${refused.times} times with no XP or inventory change: "${refused.message}"${after}`,
            );
        }
        if (opts.externalStop) {
            const check = ++externalChecks;
            const external = opts.externalStop(s);
            if (external !== null) {
                const end: End =
                    typeof external === 'string'
                        ? { status: 'done', reason: external }
                        : { status: 'stuck', ...external };
                const { reason, code } = end;
                // The recorder writes this as the record a replay stops at (core/drivers/recording.ts).
                emit({ type: 'external-stop', reason, ...(code !== undefined && { code }), tick: s.tick, check });
                return end;
            }
        }
        if (t - lastReportAt >= progressEveryMs) {
            lastReportAt = t;
            const gained = Object.entries(xpGainedSince(s, xpBefore))
                .map(([n, d]) => `${n} +${d}`)
                .join(', ');
            say(
                `progress ${Math.round((t - startedAt) / 1000)}s: ${gained || 'no xp yet'}; steps ${JSON.stringify(stepRuns)}`,
            );
            // `players`: others near the bot, for the watchdog's `crowded` signal (lib/run-rate.ts)
            const others = playersNear(s.nearbyPlayers);
            // `tick` and `pos` are what the run watchdog's detour signal measures a leg by (lib/detour.ts): game ticks, not wall time.
            emit({
                type: 'progress',
                stepRuns,
                gained,
                inventory: inventoryCounts(s),
                tick: s.tick,
                ...(others.length > 0 && { players: others }),
                ...(s.player && { pos: { x: s.player.worldX, z: s.player.worldZ, level: s.player.level } }),
            });
        }
        return null;
    };

    /**
     * Interprets one step or guard op under `active`, with the stops, watchdog, tick budget and command
     * cap as `onTick`: the first of them to end the run cancels the op at its next check. No wall-clock
     * limit: a client that stops ticking is TickStall, and every command the live driver forwards is
     * bounded by the SDK's own timeouts.
     */
    const runOp = async (name: string, op: Op<Outcome>, active: readonly Guard[]): Promise<End | null> => {
        const startTick = driver.state().tick;
        let ending: End | null = null;
        let overrun: End | null = null;
        let countedTick = startTick;
        let commandsThisTick = 0;

        const onTick = (s: BotWorldState): string | null => {
            if (s.tick !== countedTick) {
                countedTick = s.tick;
                commandsThisTick = 0;
            }
            if (!ending) {
                const e =
                    checkRun(s) ??
                    overrun ??
                    (s.tick - startTick > stepBudgetTicks
                        ? engineEnd(
                              'stuck',
                              'step-timeout',
                              `step "${name}" ran over ${stepBudgetTicks} ticks (${stepTimeoutMs / 1000}s)`,
                          )
                        : null);
                if (e) ending = e;
            }
            return ending?.reason ?? null;
        };
        /** Counts one command; true for the first past the cap this tick. */
        const count = () => {
            if (++commandsThisTick !== MAX_STEP_COMMANDS + 1) return false;
            overrun = engineEnd(
                'failed',
                'command-cap',
                `step "${name}" yielded over ${MAX_STEP_COMMANDS} commands in one tick (a loop that never waits?)`,
            );
            return true;
        };

        opStartTick = startTick;
        let r: Interpretation<Outcome>;
        try {
            r = await interpret(capped(op, count), { driver: view, guards: active, onTick, firedAt });
        } finally {
            opStartTick = null;
        }
        switch (r.kind) {
            case 'returned':
                return endOf(name, r.value);
            case 'aborted':
                return endOf(r.by, r.outcome);
            case 'cancelled':
                return ending ?? unexpected(name, r);
        }
    };

    /**
     * Of the prayers on in `s`, those the opening step switches off. Under attack a protection stays, and the rest are not waited
     * for where the plan has them in hand (`owed`): its guard clicks them off beside whatever the run does. In a dangerous stretch
     * a protection stays too: it is the stretch's own, or the way clicks that one over it.
     */
    const leftoverPrayers = (s: BotWorldState): string[] => {
        const inStretch = !!opts.ways?.length && wayPrayerAt(s) !== null;
        const found = PRAYERS.filter((n, i) => prayerActive(s, i) && !(inStretch && isProtect(n)));
        if (!isAttacked(s)) return found;
        const inHand = owed.left(s).flatMap(o => (o.kept || o.found ? [] : [o.name]));
        return found.filter(n => !isProtect(n) && !inHand.includes(n));
    };

    /** A guard or step starts this loop: logged when it differs from the last. */
    const begin = (name: string) => {
        idleLoops = 0;
        if (name !== lastStep) emit({ type: 'step', step: name });
        lastStep = name;
    };

    try {
        const opening = driver.state();
        const leftover =
            leftoverModal(opening) ?? (strayChoice(opening) && !allowed.includes('dialog') ? STRAY_CHOICE : null);
        if (leftover) {
            begin(LEFTOVER_STEP);
            stepRuns[LEFTOVER_STEP] = 1;
            const criticalGuards = guards.filter(g => g.critical);
            const end = await runOp(LEFTOVER_STEP, closeLeftover(ctx, leftover), criticalGuards);
            if (end) return finish(end.status, end.reason, end.by, end.code);
        }
        let leftovers = !!opts.runStart?.pending;
        for (;;) {
            loops++;
            const s = driver.state();
            ctx.previousPos = currentPos;
            currentPos = posOf(s);

            const end = checkRun(s);
            if (end) return finish(end.status, end.reason, end.by, end.code);

            let stepEnd: End | null;
            const guard = guards.find(g => {
                if (g.when(s)) return true;
                g.cleared?.();
                return false;
            });
            // The prayers a process before this one left on, ahead of all but what keeps the bot alive: the clicks are waited for.
            if (leftovers && !guard?.critical && guard?.name !== guardLabel(lowHpGuard.name)) {
                leftovers = false;
                const on = leftoverPrayers(s);
                opts.runStart!.pending = isAttacked(s) && PRAYERS.some((n, i) => prayerActive(s, i) && isProtect(n));
                if (on.length) {
                    begin(LEFTOVER_PRAYERS_STEP);
                    stepRuns[LEFTOVER_PRAYERS_STEP] = 1;
                    const criticalGuards = guards.filter(g => g.critical);
                    const over = await runOp(LEFTOVER_PRAYERS_STEP, dropLeftoverPrayers(ctx, on), criticalGuards);
                    if (over) return finish(over.status, over.reason, over.by, over.code);
                    continue;
                }
            }
            if (guard) {
                begin(guard.name);
                noEffectSteps = 0;
                const out = guard.run(s);
                stepEnd = isOp(out) ? await runOp(guard.name, out, guardsUnder(guards, guard)) : endOf(guard.name, out);
            } else {
                // Every step's `when`, so a step that stopped applying loses its streaks even in a loop
                // where an earlier step runs.
                const applies = def.steps.map(st => st.when(ctx));
                for (const [i, st] of def.steps.entries()) if (!applies[i]) streaks.delete(st);
                const step = def.steps[applies.indexOf(true)];
                if (!step) {
                    noEffectSteps = 0;
                    // Nothing applicable can be a transient state (mid-animation); give it a few ticks.
                    if (++idleLoops > MAX_IDLE_LOOPS)
                        return refuse('failed', 'no-step', 'no step applies to the current state');
                    await driver.nextTick();
                    continue;
                }
                begin(step.name);
                stepRuns[step.name] = (stepRuns[step.name] ?? 0) + 1;
                running = step;
                try {
                    const out = step.run(ctx);
                    // A generator is an op, anything else is the outcome of a step that only decided. That
                    // value is trusted to be an Outcome: an object without fail/done is read as no outcome,
                    // and a string or number makes `'fail' in x` throw, which surfaces as the step having
                    // thrown.
                    if (strayPromise(out))
                        return refuse(
                            'error',
                            'async',
                            `step "${step.name}" returned a promise: async steps are not supported`,
                        );
                    stepEnd = isOp(out) ? await runOp(step.name, out, guards) : endOf(step.name, out);
                } finally {
                    running = null;
                }
                if (!stepEnd) {
                    const after = driver.state();
                    if (after.tick === s.tick && progressSignature(after) === progressSignature(s)) {
                        if (s.tick !== noEffectTick) noEffectSteps = 0;
                        noEffectTick = s.tick;
                        if (++noEffectSteps > MAX_NO_EFFECT_STEPS)
                            return refuse(
                                'stuck',
                                'no-effect-loop',
                                `step ${step.name} completed ${noEffectSteps} times with no tick or state change`,
                            );
                    } else noEffectSteps = 0;
                }
            }

            // Yield to the macrotask queue: a step that returns without awaiting I/O (e.g. a
            // dialog guard that stays applicable) would otherwise loop on microtasks only
            // and starve the watchdog and websocket frames.
            await sleep(0);

            if (stepEnd) return finish(stepEnd.status, stepEnd.reason, stepEnd.by, stepEnd.code);
        }
    } catch (e) {
        if (e instanceof TickStall) return refuse('stuck', 'tick-stall', e.message);
        if (e instanceof AsyncGuard) return refuse('error', 'async', e.message);
        emit({ type: 'exception', message: errMessage(e), stack: e instanceof Error ? e.stack : undefined });
        return refuse('error', 'threw', `${lastStep ?? 'setup'} threw: ${errMessage(e)}`);
    }
}
