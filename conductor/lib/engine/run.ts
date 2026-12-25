// What the pieces of the engine share of one task run: what it was given, the context its steps act through, and what it
// has counted so far. Built by reading the first state; nothing here acts.
import type { WalkSpells } from '../../actions/context';
import { HeldQueue, type HeldRecipe } from '../../actions/held-queue';
import type { Pathfinder } from '../../actions/paths';
import { prayerIndex } from '../../actions/prayer';
import { watched } from '../../core/drivers/watched';
import type { Driver } from '../../core/interpret';
import type { BotWorldState } from '../../../sdk/types';
import { type BankMemory, bankMemory, watchBank } from '../bank-memory';
import { calm } from '../calm';
import { guardLabel, GUARDS, type TaskGuard } from '../interrupts';
import { onClock, type OwedPrayer, OwedPrayers } from '../owed-prayers';
import { playerAttackGuard, playerDefenceGuard } from '../player-guard';
import { flickedBefore } from '../prayer-flick';
import { Ran } from '../ran';
import { type RunLedger, runLedger, tickRateLog } from '../run-ledger';
import type { SettleProtection } from '../settle-protect';
import type { StopCondition } from '../stop';
import { DEFAULT_STUCK_AFTER_MS, taskStuckWindowMs } from '../stuck-window';
import {
    checkOutcomes,
    type EndedRun,
    type Outcome,
    type Sinks,
    type Step,
    stepBudgetTicks,
    type TaskContext,
    type TaskDef,
} from '../task';
import type { TickRateSource } from '../tick-rate';
import { distance, errMessage, INVENTORY_SLOTS, mapCounter } from '../util';
import type { WalkWorld } from '../walk-graph';
import { type Way, wayGuards } from '../way';
import { type End, ended, type ExternalEnd } from './end';
import type { RunGuards } from './guards';

export const DEFAULT_STEP_TIMEOUT_MS = 120_000;
/**
 * The HP floor of `TaskDef.holdsDialog`: the hold widens the low-hp eat window from 50% of max HP down to
 * max(HOLD_HP_FLOOR_MIN, HOLD_HP_FLOOR_FRACTION of max), never to death. At or below it the guard eats even if the
 * eat closes the dialog.
 */
export const HOLD_HP_FLOOR_MIN = 8;
export const HOLD_HP_FLOOR_FRACTION = 0.25;

/** The sends that act on something, whose reason names the target a refusal was for. */
const TARGETED_SEND = /^(interact|useItemOn|spellOn|talk|pickup)/;

/**
 * Held by the caller for its whole process (run-task.ts: a task, a plan or a route) and handed to every task run of it:
 * `pending` until the first of them gets past its preflight, which switches off the prayers found on.
 */
export interface RunStart {
    pending: boolean;
}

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
    /**
     * Given when the epilogue looks after the bot once this run is over: whether it stands in `s` where its protection prayers
     * must stay on. Then the run does not switch them off, and names them (TaskResult.prayersKept).
     */
    unsafeEnd?: (s: BotWorldState) => boolean;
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
    /**
     * As `TaskDef.handsOver`, from outside: the caller acts on a fight this run ends in, so it is not settled. Asked at the run's end
     * and at every tick of the wait for the fight's end, `waited` ticks into it.
     */
    handsOver?: (end: EndedRun, waited: number) => boolean;
    /** The runId of the plan this run is a phase of; copied into the result. */
    partOf?: string;
    /** Where the run counts what acted (TaskResult.ran), for a caller that reports it of a killed one; default its own. */
    ran?: Ran;
}

/** Any task, whatever its memory type: the engine only creates its memory and hands it to the steps. */
export type AnyTaskDef = TaskDef<TaskDef['params'], object>;
type AnyStep = Step<unknown, object>;

/** The bank memory's count of an item by name, case aside: 0 for one it does not hold. */
const bankCount =
    (bank: BankMemory) =>
    (item: string): number => {
        const name = item.toLowerCase();
        let n = 0;
        for (const [k, count] of bank.counts() ?? []) if (k.toLowerCase() === name) n += count;
        return n;
    };

export class TaskRun {
    readonly def: AnyTaskDef;
    readonly opts: ExecuteOptions;
    /** The run's own driver under `view`: the client, with the bank memory watching it. */
    readonly driver: Driver;
    /** What ops run on: their log and screenshot commands land in this run's log and result like the context's own. */
    readonly view: Driver;
    readonly ctx: TaskContext<unknown, object>;
    readonly now: () => number;
    readonly startedAt: number;
    readonly initial: BotWorldState;
    /** The params as parsed; unset when they did not parse. */
    readonly parsed: ReturnType<AnyTaskDef['params']['safeParse']>;
    readonly ledger: RunLedger;
    readonly rateLog: ReturnType<typeof tickRateLog>;

    readonly ways: ReturnType<typeof wayGuards>;
    /** The owed prayers the run was given, on its own clock. */
    readonly given: OwedPrayer[];
    readonly owed: OwedPrayers;
    /** The guards of the loop; null until the start checks have passed. */
    guards: RunGuards | null = null;
    /** What protects the wait for a fight's end (finish.ts), once there is one. */
    protection: SettleProtection | null = null;

    /** Where the run may stand in the Wilderness (TaskDef.allowWilderness). */
    readonly wilderness: boolean | 'leaves';
    /** Against another player's attack there (lib/player-guard.ts). */
    readonly playerGuards: readonly TaskGuard[];
    /** The guards the params ask for: the task's own, the ways' and the owed prayers'. */
    readonly paramGuards: readonly TaskGuard[];
    /** Every guard the run could have, the shared ones it turns off included. */
    readonly allGuards: readonly TaskGuard[];

    readonly stuckAfterMs: number = DEFAULT_STUCK_AFTER_MS;
    readonly stepTimeoutMs: number;
    readonly stepBudgetTicks: number;
    /** What is wrong with the task's `silent` or `outcomes`, for a def built without defineTask. */
    readonly badDeclaration: string | null = null;

    readonly ran: Ran;
    readonly stepRuns: Record<string, number> = {};
    readonly screenshots: string[] = [];
    loops = 0;
    lastStep: string | null = null;
    /** Walks that left a better teleport out for want of its runes (actions/walk/hops.ts logs each). */
    teleportsLeftOut = 0;
    /** What the last targeted send was for (its `reason`): what a refusal names. */
    lastTarget: string | null = null;
    /** The tick the op in progress started at, which its tick budget counts from; null between ops. */
    opStartTick: number | null = null;
    /** One per run, so the dialog guard fires at most once a tick even across consecutive steps. */
    readonly firedAt = new Map<string, number>();

    /** The step whose `run` is in progress; it owns the streaks `ctx.streak` returns. */
    running: AnyStep | null = null;
    /** Each step's streak counts, dropped when its `when` is checked false. */
    readonly streaks = new Map<AnyStep, Map<string, number>>();
    private readonly counters = new Map<string, number>();
    private readonly taskCodes: ReadonlySet<string>;
    private readonly guardCodes: ReadonlyMap<string, ReadonlySet<string>>;

    constructor(def: AnyTaskDef, opts: ExecuteOptions) {
        this.def = def;
        this.opts = opts;
        // The bank from the plan's record on, as last seen open: what the run's own banking shows replaces it, so a
        // later walk does not detour for an item the run has withdrawn or found missing.
        const bankSeen = opts.bank && bankMemory(new Map(Object.entries(opts.bank)));
        const memory = def.memory?.() ?? {};
        const sees = def.sees && ((s: BotWorldState) => def.sees!(memory, s));
        const driver = bankSeen
            ? watchBank(opts.driver, bankSeen, sees)
            : sees
              ? watched(opts.driver, sees)
              : opts.driver;
        this.driver = driver;
        this.now = opts.now ?? (() => driver.now());
        this.startedAt = this.now();
        this.parsed = def.params.safeParse(opts.rawParams ?? {});
        const { parsed } = this;
        this.initial = driver.state();
        this.ledger = runLedger(this.initial);
        this.ran = opts.ran ?? new Ran();
        this.rateLog = tickRateLog(opts.tickRate, this.emit);

        const { prayers: kept = [] } = (parsed.success ? parsed.data : {}) as { prayers?: string[] };
        this.ways = wayGuards(opts.ways ?? [], kept, {
            yields: (index, s) => this.owed.yields(index, s),
            settling: (index, s) => this.owed.settling(index, s),
        });
        this.given = onClock(opts.owedPrayers ?? [], this.initial.tick);
        const held = (parsed.success ? def.holdsPrayers?.(parsed.data) : undefined) ?? [];
        this.owed = new OwedPrayers(this.given, {
            held,
            others: s => [...this.ways.left(s), ...(this.protection?.left(s) ?? [])],
            goesOn: !!opts.prayersGoOn,
            ...(opts.unsafeEnd && { unsafe: opts.unsafeEnd }),
            replacing: s => this.ways.replacing(s),
        });
        this.paramGuards = [
            ...(parsed.success ? (def.guardsFor?.(parsed.data) ?? []) : []),
            ...this.ways.guards,
            ...(this.given.length > 0 ? [this.owed.guard] : []),
        ];
        // A flick of a prayer whose last clicks may still be landing goes by them as by its own.
        const lastClicks = this.given.filter(o => held.some(name => prayerIndex(name) === prayerIndex(o.name)));
        if (lastClicks.length > 0) flickedBefore(parsed.data as object, Math.max(...lastClicks.map(o => o.at)));

        this.wilderness = parsed.success ? (def.allowWilderness?.(parsed.data) ?? false) : false;
        this.playerGuards = [
            ...(this.wilderness ? [playerDefenceGuard] : []),
            ...(this.wilderness === true
                ? [playerAttackGuard(s => def.whenAttacked?.(this.ctx.params, s) ?? 'ends')]
                : []),
        ];
        // The params' own guards count with the task's: their names and outcome codes are checked and mapped alike.
        this.allGuards = [...GUARDS, ...this.playerGuards, ...(def.guards ?? []), ...this.paramGuards];
        try {
            this.stuckAfterMs = taskStuckWindowMs(def);
            checkOutcomes(`task "${def.name}"`, def.outcomes);
            for (const g of this.allGuards) checkOutcomes(`guard "${g.name}" of task "${def.name}"`, g.outcomes);
        } catch (e) {
            this.badDeclaration = errMessage(e);
        }
        this.taskCodes = new Set(Object.keys(def.outcomes ?? {}));
        this.guardCodes = new Map(
            this.allGuards.map(g => [guardLabel(g.name), new Set(Object.keys(g.outcomes ?? {}))]),
        );
        this.stepTimeoutMs = def.stepTimeoutMs ?? DEFAULT_STEP_TIMEOUT_MS;
        this.stepBudgetTicks = stepBudgetTicks(this.stepTimeoutMs);
        this.ctx = this.newContext(memory, bankSeen);
        this.view = this.newView();
    }

    readonly emit = (event: Record<string, unknown>): void => this.opts.sinks.event(event);
    readonly say = (msg: string): void => this.opts.sinks.print(`[task:${this.def.name}] ${msg}`);

    /** The end `outcome` of a step (the task's codes) or a guard, by its label (the guard's own), makes; null for none. */
    endOf(name: string, outcome: Outcome): End | null {
        const own = this.guardCodes.get(name);
        return own ? ended(name, outcome, own, 'guard') : ended(name, outcome, this.taskCodes, 'step');
    }

    /** The state, or null once it cannot be read. */
    stateOrNull(): BotWorldState | null {
        try {
            return this.driver.state();
        } catch {
            return null;
        }
    }

    /** Best-effort screenshot into this run's log and result; null where the client does not render. */
    readonly takeScreenshot = async (label: string): Promise<string | null> => {
        try {
            const path = await this.opts.sinks.screenshot(`${this.def.name}-${label}`);
            if (!path) return null;
            this.screenshots.push(path);
            this.emit({ type: 'screenshot', label, path });
            return path;
        } catch {
            return null;
        }
    };

    /** The run is the healing (TaskDef.healsItself), and nothing hurries it. */
    healing(s: BotWorldState): boolean {
        return this.parsed.success && !!this.def.healsItself?.(s, this.parsed.data) && calm(s);
    }

    /** A dialog the run keeps open for the next phase, which an eat would close: only above the HP floor. */
    holdsDialog(s: BotWorldState): boolean {
        const p = s.player;
        return (
            this.parsed.success &&
            !!p &&
            p.hp > Math.max(HOLD_HP_FLOOR_MIN, Math.ceil(HOLD_HP_FLOOR_FRACTION * p.maxHp)) &&
            !!this.def.holdsDialog?.(this.ctx.params, s)
        );
    }

    /** A guard or step starts: logged when it differs from the last. */
    begin(name: string): void {
        if (name !== this.lastStep) this.emit({ type: 'step', step: name });
        this.lastStep = name;
    }

    private readonly robbed = (owner: string): boolean | null => {
        const known = this.driver.robbed(owner);
        if (known) this.ran.add('robbed');
        else if (known === null) this.ran.add('robbed not known');
        return known;
    };

    private newContext(memory: object, bankSeen: BankMemory | undefined): TaskContext<unknown, object> {
        const { def, opts, driver, parsed, owed } = this;
        return {
            botName: opts.botName,
            params: parsed.success ? parsed.data : undefined,
            state: () => driver.state(),
            log: (msg, data) => {
                if (data?.teleportLeftOut !== undefined) {
                    this.teleportsLeftOut++;
                    this.ran.add('teleport left out');
                }
                this.say(msg);
                this.emit({ type: 'log', msg, data });
            },
            startTick: this.initial.tick,
            tally: name => this.ran.add(name),
            task: { name: def.name, ...(def.silent && { silent: def.silent }), stuckAfterMs: this.stuckAfterMs },
            memory,
            previousPos: null,
            counter: name => mapCounter(this.counters, name),
            streak: name => {
                if (!this.running) throw new Error(`ctx.streak("${name}") called outside a step's run`);
                let counts = this.streaks.get(this.running);
                if (!counts) {
                    counts = new Map();
                    this.streaks.set(this.running, counts);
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
            robbed: this.robbed,
            ...(opts.carry && { carry: new HeldQueue(opts.carry) }),
            stepTicksLeft: () =>
                this.opStartTick === null ? undefined : this.opStartTick + this.stepBudgetTicks - driver.state().tick,
            inventoryFull: () => driver.state().inventory.length >= INVENTORY_SLOTS,
            distanceTo: (x, z) => {
                const p = driver.state().player;
                return p ? distance({ x: p.worldX, z: p.worldZ }, { x, z }) : Infinity;
            },
        };
    }

    private newView(): Driver {
        const { driver, ran } = this;
        return {
            state: () => driver.state(),
            nextTick: () => driver.nextTick(),
            midTick: async () => {
                const held = await driver.midTick();
                ran.add(held ? 'held' : 'not held');
                return held;
            },
            send: async action => {
                if (TARGETED_SEND.test(action.type)) this.lastTarget = action.reason;
                const sent = await driver.send(action);
                if (!sent.success) ran.add(`refused:${sent.reason ?? action.type}`);
                else if (action.type === 'togglePrayer') this.owed.sent(action.prayerIndex, driver.state().tick);
                return sent;
            },
            scan: radius => driver.scan(radius),
            log: this.ctx.log,
            screenshot: this.takeScreenshot,
            noteBank: note => driver.noteBank(note),
            robbed: this.robbed,
            now: () => driver.now(),
        };
    }
}
