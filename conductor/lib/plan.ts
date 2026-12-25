// A plan composes catalog tasks: an ordered list of phases, each a whole executeTask run, chosen
// from the world state every time one ends (design: conductor/docs/plans.md). Choosing from state
// rather than from a position in a list is what lets a plan resume on any inventory.
//
// This is what a plan is written against: the phases and the plan (`phase`, `definePlan`), the view `v` its predicates
// read, and the result a run of it gives. What runs one is plan/runner.ts.
import type { Way } from './way';
import type { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import type { HeldRecipe } from '../actions/held-queue';
import type { FloorResult } from './floor-check';
import { type NO_GAIN_CODE, NO_GAIN_TICKS } from './gain-watch';
import type { Intent, ItemSpec } from './intents';
import { unknownParamsReason } from './param-keys';
import type { Area } from './area';
import type { CrowdSeen } from './crowd-feed';
import type { Crowd, PaceSpec } from './pace';
import type { QuestProgress } from './quests';
import type { ShelfLack } from './restock';
import type { ShelfSeen } from './shelf-memory';
import type { StallOwner } from './theft-memory';
import type { SlayerTask } from './slayer';
import type { EndedRun, TaskDef, TaskResult, TaskStatus } from './task';
import type { TimeShare, TimeShareResult } from './time-share';

/** What a plan's predicates read: the world now, plus what the plan has seen and done so far. */
export interface PlanView {
    state: BotWorldState;
    /** Inventory count; a string is an exact item name (case-insensitive), an intent (lib/intents.ts) counts every item that serves it. */
    inv(item: ItemSpec): number;
    full: boolean;
    /** Free inventory slots. */
    free: number;
    /** Bank count as last seen open during this plan; undefined until the bank has been seen open. */
    bank(item: ItemSpec): number | undefined;
    /**
     * A shelf this plan ends short at is waited for logged out (RunPlanOptions.waitsOut): it waits little itself. `again`: the leg
     * comes back from such a wait, and a shelf still bare is left at once.
     */
    waitsOut?: boolean | 'again';
    /**
     * A shop's line as last seen with the shop open, in this run or an earlier one (lib/shelf-memory.ts); undefined until it
     * has been, and always in a route's own predicates. `shop` is the title it opens under. Others buy too: for sizing coins and picking a shop.
     */
    shelf(shop: string, item: string): ShelfSeen | undefined;
    /**
     * This market owner still knows the bot stole from his stall, in this run or an earlier one (lib/theft-memory.ts): talked
     * to or traded with he sets the guards on it. Always false in a route's own predicates.
     */
    robbed(owner: StallOwner): boolean;
    /** Base level; throws on an unknown skill. */
    level(skill: string): number;
    /**
     * A quest's progress as the quest tab shows it: 'none' (red), 'started' (yellow) or 'done' (green). The id is the
     * `questlist:` name of lib/quests.ts; throws on an unknown id. A state with no quest tab reads 'none'.
     */
    quest(id: string): QuestProgress;
    /** Whether the quest tab shows the quest complete (green). */
    questDone(id: string): boolean;
    /** Hit points; `{ current: 0, max: 0 }` in a state with no player (the client is not in game). */
    hp: { current: number; max: number };
    /**
     * How often that phase was tried in this plan: its finished runs, the failed ones too. For a bound on the tries, or for
     * what is asked for once. Whether it was DONE is `timesDone`. Throws on a name the plan has no phase for.
     */
    runs(phase: string): number;
    /** How often that phase ended `done` in this plan. Throws on a name the plan has no phase for. */
    timesDone(phase: string): number;
    /**
     * How often a phase's `counts` named `name` so far in this plan run; 0 for a name nobody has counted. The plan's
     * memory for what the runs of phases cannot say (a fight lost, a task parked): a name a phase counts, kept by
     * the plan, never reset (a later count above an earlier one says "since").
     */
    count(name: string): number;
    /** Counts, once a selection, that a fallback named `name` did what it is for (TaskResult.ran). */
    tally(name: string): void;
    /**
     * The previous phase run, or null before the first has ended. `code` and `endedBy` are its result's
     * (TaskResult.code, TaskResult.endedBy), absent where the result has none: branch on `code`, not on `reason`.
     */
    last: { phase: string; status: TaskStatus; reason: string; code?: string; endedBy?: string } | null;
    /** The player's `worldX`; 0 in a state with no player. */
    x: number;
    /** The player's `worldZ`; 0 in a state with no player. */
    z: number;
    /** The player's floor (`level`, 0 the surface); 0 in a state with no player. */
    floor: number;
    /**
     * Whether the player stands within `radius ?? tolerance ?? 0` tiles (Chebyshev, as walkTo counts them) of
     * (`x`, `z`) and, when `level` is given, on that floor: an `area` or an `at` param as tasks take them, so a phase
     * can ask `v.within(AREA)`. False in a state with no player.
     */
    within(spot: { x: number; z: number; radius?: number; tolerance?: number; level?: number }): boolean;
    /** Count in the pack plus worn, `item` as `inv` takes it; unlike `inv`, an unstrung bow (no Wield) is not counted. */
    held(item: ItemSpec): number;
    /** Count worn, `item` as `inv` takes it. */
    worn(item: ItemSpec): number;
    /**
     * Nearby NPCs of that name (a string is an exact name, case-insensitive), at most `within` tiles away by their
     * reported `distance` when given.
     */
    npcs(name: string | RegExp, within?: number): number;
    /** The NPCs of that name (as `npcs` takes it) that are attacking the bot now, close enough to hit it. */
    attackedBy(name: string | RegExp): number;
    /** Nearby locs of that name, as `npcs` counts them. */
    locs(name: string | RegExp, within?: number): number;
    /** Ground item piles of that name, as `npcs` counts them: piles, not the items stacked in them. */
    ground(item: string | RegExp, within?: number): number;
    /**
     * Whether `pattern` matches a line of a recent dialog page, a whole page with its lines joined by single spaces
     * (for text the client wraps across lines), the open dialog's text, or a game message (not player chat). With
     * `sinceTicks`, only pages and messages from at most that many ticks before `state.tick`; the open dialog is
     * always current, so it is not filtered.
     */
    said(pattern: RegExp, sinceTicks?: number): boolean;
    /** The previous phase run ended `done` and, when names are given, was one of them; throws on an unknown name. */
    lastDone(...names: string[]): boolean;
    /** The previous phase run ended `failed` or `stuck` and, when names are given, was one of them; throws as `lastDone`. */
    lastFailed(...names: string[]): boolean;
    /** The player's combat level; 0 in a state with no player. */
    combatLevel: number;
    /** Coins in the pack. */
    coins: number;
    /**
     * What the route says of the coins, pack and bank together (lib/purse.ts reads it): `need` is what the leg asks at
     * its start, `keep` what the legs after it still need up to the next one that earns. Fixed for a leg run; both 0
     * outside a route. `ahead` is all that it and the legs after it may take, at emptied shelves (lib/pack-worth.ts):
     * absent outside a route, where nobody knows. `others`: of that, what the other legs may take. `upTo`: a leg that earns is played out of its turn, for another that
     * lacks coins, and ends once this much is owned (lib/route-choice.ts).
     */
    purse: { need: number; keep: number; ahead?: number; others?: number; upTo?: number };
    /** Whether the quest tab shows the quest started (yellow); throws on an unknown id, as `quest` does. */
    questStarted(id: string): boolean;
    /**
     * Whether `pattern` matches the quest's journal text as last seen open in this plan run (its lines joined by
     * single spaces, so a phrase the journal wraps across lines matches); undefined before this plan run has seen it.
     * Throws on an unknown id, as `quest` does.
     */
    journalSays(id: string, pattern: RegExp): boolean | undefined;
    /** That text itself; what lib/quest-stage.ts reads the quest's stage from. Throws on an unknown id, as `quest` does. */
    journalText(id: string): string | undefined;
    /**
     * Acting phase runs (of tasks without `observes`) that ended since the quest's journal was last seen open: 0 right
     * after a read; undefined before this plan run has seen it. Throws on an unknown id, as `quest` does.
     */
    journalAge(id: string): number | undefined;
    /**
     * The Slayer task as the game last said it in a state this plan run read (a master's assignment, the Enchanted
     * gem's report, the completion message), as `{ name, key, count, left }`: `key` is the name lower-cased, what a
     * phase compares (`v.slayer?.key === 'hill giants'`). `null` when it said there is no task (finished, or the gem
     * had none); `undefined` before it has said anything, so a plan that starts mid-task reads the gem first.
     * `left` is the number said, not counted down by kills: the completion message is what ends a task.
     */
    slayer: SlayerTask | null | undefined;
    /**
     * Why other players make a spot hopeless, by what the runs of phases with a `pace` measured there (lib/pace.ts), or undefined.
     * Kept over a restart of the process and, for CROWD_KEPT_MS, over the end of the Slayer task it was found on.
     */
    outpaced(spec: PaceSpec): Crowd | undefined;
    /** A phase held to `spec` has worked at its spot for the present Slayer task, so the bot goes by what it saw there. */
    workedAt(spec: PaceSpec): boolean;
    /**
     * The other players in an area, near or far, by the world feed (lib/crowd-feed.ts); undefined on a server of ours, for an area the
     * feed does not count, and when its last count is over 5 minutes old. A plan must do without it: it decides then as if none were asked.
     */
    crowdAt(area: Area): CrowdSeen | undefined;
}

/** Pure: no I/O, no clock, no state of its own, so every phase choice re-derives from the states. */
export type Predicate = (v: PlanView) => boolean;
/**
 * What a `failed` or `stuck` run means: 'fail' ends the plan; 'continue' skips the phase at the next selection, so
 * another takes the turn; 'retry' leaves it eligible at once, and its failure stays out of the idle rail.
 */
export type OnFailDecision = 'fail' | 'continue' | 'retry';
/** A function decides from the run's result and the view of the selection that chose the phase. */
export type OnFail = OnFailDecision | ((r: TaskResult, v: PlanView) => OnFailDecision);

/** Any task, whatever its params and memory types: the runner only hands it to executeTask. */
type AnyTaskDef = TaskDef<TaskDef['params'], object>;

export interface Phase {
    /** Unique in the plan; the task's name unless given. */
    name: string;
    task: AnyTaskDef;
    /**
     * Raw params, parsed against the task's schema before the plan acts. A function computes them from the view at the
     * selection that chose the phase (`phase(fight, v => ({ target: spotOf(v).target }), ...)`), so one phase can serve
     * every task or skill instead of one declared phase each; its result is parsed by the task when the phase starts,
     * so a bad one ends that run `error`, and nothing checks it beforehand (the plan's lints see the phase as computed).
     */
    params: unknown;
    /**
     * Names to count once a run of this phase has ended (any status), for `PlanView.count`. Given the result, the view
     * of the selection that chose the phase and, once the run is over, the view right after it, before any settle; a throw ends the plan `error`. Also asked when a run ends in a fight, before
     * its result has `diagnostics` and `tickMs` (plan/fight-on.ts): no side effects.
     */
    counts?: (r: EndedRun, v: PlanView, now?: PlanView) => string[];
    /** Whether the phase may start; default always. */
    when?: Predicate;
    /** What the phase's work at one spot should pay, measured while it runs there for `PlanView.outpaced`; asked as a run starts. */
    pace?: (v: PlanView) => PaceSpec | undefined;
    /** A trip so long that what `pace` measured before it says nothing of the spots after it, crowds found included. */
    forgetsPace?: boolean;
    /** Ends the phase `done`, checked at every tick of it; a phase whose `until` holds is not started. */
    until?: Predicate;
    /**
     * Whether this phase is the way out of where the bot stands. A plan that would end `done` (a stop, its `until`) while
     * the bot is fighting there runs the phase once first, whatever its `when` says (lib/plan/runner.ts `endPlan`).
     */
    atStop?: Predicate;
    /**
     * Whether this phase is due at once, for one that only leaves or that takes no part in a fight (a drink): the fight is else waited out
     * first (lib/plan/fight-on.ts), which among several monsters goes on for as long as one more joins.
     */
    atOnce?: Predicate;
    /** What a `failed` or `stuck` run means for the plan; default the plan's `defaults`, else 'fail'. */
    onFail?: OnFail;
    /**
     * Names the phase's `bank` run keeps in the pack (its `depositAllExcept`), for a phase whose `params` is a function: the kit run
     * reads them without a view, so it does not deposit them to make room. A static `depositAllExcept` needs no declaring.
     */
    keeps?: readonly string[];
    /**
     * Whether a run that failed is to be made again at another place (the next shop, lib/shops.ts): it is neither handed to
     * `onFail` nor counted for `maxFails`. Asked after `counts`, with the view of the selection that chose the phase.
     */
    elsewhere?: (r: EndedRun, v: PlanView) => boolean;
    /**
     * Consecutive failures of this phase that fail the plan even under 'continue' or 'retry'. Default the plan's
     * `defaults`, else DEFAULT_MAX_FAILS (plan/rails.ts).
     */
    maxFails?: number;
    /**
     * The phase walks after something that moves (an NPC), so its runs going to and fro are no stall: one that ends done
     * is left out of the idle rail and counted as a wait (TaskDef.waits), bounded by the same maxWaits in a row.
     */
    follows?: true;
    /**
     * The server has one of what the phase works on (a quest's boss, a crystal somebody broke), so another player may
     * have it. A run that got nowhere for want of it, failed or ended by `until`, is no failure and not idle: the plan
     * goes on choosing, for LONE_WAIT_TICKS without progress while players are about, LONE_RESPAWN_TICKS with none
     * (lib/plan/rails.ts), and then ends saying so. A failure of no known kind lets the phases below go first
     * under `onFail: 'continue'`.
     */
    lone?: true;
    /** Whether the runner settles after this phase's runs (see `PlanDef.settle`); default the plan's. */
    settle?: boolean;
    /**
     * Items this phase gets or makes (bought, spun, carved) that its params do not name, for the `assumed-items`
     * warning (lib/plan-warnings.ts): a bank phase that withdraws one is then not assumed to find it in the bank.
     * The runner frees a pack slot for one before a talk or an interaction, and has combat make room for one it loots
     * (lib/plan/room.ts).
     */
    obtains?: (string | Intent)[];
    /**
     * Items this phase withdraws or wields only when they are there, the plan doing without or using another in their
     * place (one bow of several, armour worn if held). The `assumed-items` warning asks for no declaration of them.
     * Documentation to the lint only; the runner does not read it.
     */
    optionalItems?: string[];
    /**
     * Item actions the phase's run does while it walks, at no cost in ticks (`cleaning()` and `brewing(pairs)` of the
     * herblore task, `stringing(...)` of the fletching task). Any task that walks takes them; a `bank` phase also
     * finishes what the walk was too short for before it opens the bank. Another task leaves the rest in the pack, so a
     * plan carrying on a `travel` keeps a phase that works them standing.
     */
    carry?: readonly HeldRecipe[];
    /**
     * Gathering spots the phase's `area` holds only part of on purpose (dangerous, or too far to pay), by their world
     * index site id, each with why. The area check (conductor/tools/lib/area-spots.ts) fails on a part-held spot not
     * named here, and on an entry that no longer names one. The runner does not read it.
     */
    leftOut?: readonly { site: string; reason: string }[];
    /** This phase's walks stay on foot although the plan's may cast (PlanDef.spells): leaving undoes the step. */
    spells?: false;
}

/** Runes a later leg casts (name -> count), counted at each phase's start. */
export type RunesKept = (v: PlanView) => Record<string, number>;
/** Whether a plan's walks may cast teleports, and what for a cast must leave runes, held or banked. */
export type SpellLeave = false | { keep?: readonly RunesKept[] };

/** A phase's optional fields, as `phase()` takes them. */
export type PhaseOptions = Partial<
    Pick<
        Phase,
        | 'name'
        | 'when'
        | 'until'
        | 'atStop'
        | 'atOnce'
        | 'onFail'
        | 'maxFails'
        | 'elsewhere'
        | 'follows'
        | 'lone'
        | 'settle'
        | 'obtains'
        | 'optionalItems'
        | 'counts'
        | 'keeps'
        | 'carry'
        | 'leftOut'
        | 'spells'
        | 'pace'
        | 'forgetsPace'
    >
>;

const PLAN_NAME = /^[a-z0-9-]+$/;
/** A registered symbol, so the brand doesn't depend on the plan and the CLI sharing one copy of this module. */
const PLAN_BRAND = Symbol.for('conductor.plan');

/** Params a function computes that has them written down too: what the plan names, before the view changes any (a shop's next counter). */
export type NamedParams<P> = ((v: PlanView) => P) & {
    named?: P;
    /** What the plan asks for on this view, before a next counter is looked for: that search loads the world's walks. */
    asked?: (v: PlanView) => P;
};
/** A phase's params as data: `{}` for a computed phase (a function of the view) that names none, as they cannot be read before it runs. */
export const staticParams = (p: { params: unknown }): unknown =>
    (typeof p.params === 'function' ? (p.params as NamedParams<unknown>).named : p.params) ?? {};

/** A phase of `task`; `params` (or the function that computes them from the view) are type-checked against the task's schema input. */
export function phase<S extends z.ZodType, M extends object>(
    task: TaskDef<S, M>,
    params: z.input<S> | ((v: PlanView) => z.input<S>),
    opts: PhaseOptions = {},
): Phase {
    return { ...opts, name: opts.name ?? task.name, task, params };
}

/** An item a plan needs at its start: an exact name (case-insensitive) or a pattern, `count` of them (default 1). */
export interface PlanNeed {
    item: ItemSpec;
    count?: number;
    /** What the failure reason calls it; default the name, or the pattern's source. */
    label?: string;
    /** For `bankNeeds`: not needed (any more) while this holds, as what it goes into is made. */
    unless?: Predicate;
    /**
     * For `kit`: fetched when the bank holds it, skipped when the bank has none of it. For `bankNeeds`: what a whole run
     * takes and a route should bank before it; a short bank is a warning, not an end. Either way the plan still starts.
     */
    optional?: boolean;
    /** For `kit`: with this many of `count` the plan starts all the same, once the bank has no more. */
    least?: number;
    /**
     * `bankNeeds` only: asked for while this holds, and again after every visit to a bank, for a plan that knows what it has
     * used up. A death in the middle then ends it with all it lacks, before it pays for anything.
     */
    when?: Predicate;
}

/** A `requires` entry to spread into it: the player's combat level is at least `n`. */
export const combatAtLeast = (n: number): Record<string, Predicate> => ({
    [`combat level ${n}+`]: v => v.combatLevel >= n,
});

/** A `requires` entry to spread into it: the base level of `skill` is at least `n` (`Smithing 30+`). */
export const levelAtLeast = (skill: string, n: number): Record<string, Predicate> => ({
    [`${skill.charAt(0).toUpperCase()}${skill.slice(1)} ${n}+`]: v => v.level(skill) >= n,
});

export interface PlanDef {
    name: string;
    description?: string;
    phases: Phase[];
    /** Ends the whole plan `done`. Without it a plan runs until a stop or a failure. */
    until?: Predicate;
    /**
     * Why the plan can get no further, by name: asked in order when its phases change nothing any more, and the first that
     * holds ends it out of work with the name in `PlanResult.deadEnd`. A route's leg says which of them it goes on after.
     */
    deadEnds?: Record<string, Predicate>;
    /**
     * Names of `Phase.counts` that outlive the run: `PlanView.count` of every plan and of the route starts from where the
     * account's last run left them (lib/pace-record.ts), so no two plans may mean different things by one.
     */
    keptCounts?: readonly string[];
    /** Whether the bot may be logged out for a sold-out shelf (lib/restock.ts), where a logout loses something. Absent, it may. */
    mayLogOut?: Predicate;
    /**
     * Where the plan is on the way to its goal, as a short string or number, read at every selection and logged on the
     * `select` event as `progress`. `watchdog.ts` treats a signature it has not seen before as progress and flags a plan
     * whose phases repeat without one (a quest plan returns its stage, so fishing XP cannot pass for a step). Without it
     * the watchdog falls back on the `until`'s reads (`planReads`). Pure, like a `when`.
     *
     * The runner's idle rail (lib/plan/rails.ts) reads it too, as part of the state: it must change only on real
     * progress, as a value that rises on every run would keep a looping plan alive.
     */
    progress?: (v: PlanView) => string | number;
    /**
     * What the plan needs throughout, each keyed by what it needs (`'combat level 5+'`): checked
     * before every phase choice, and one that does not hold ends the plan `failed` with
     * `plan requires <key>`. A `when` on every phase would refuse the same, but as `no phase applies`.
     */
    requires?: Record<string, Predicate>;
    /**
     * What it is short of and no phase of it can fetch, all of it at once and each with where it comes from: checked with
     * `requires`, and any ends the plan `failed` with `plan needs <a>, <b>`. For a plan that a death set back, whose needs
     * (`needsUnless`) are not checked any more. Asked before the first phase too, when a route may know the bank already
     * and the plan nothing of its quest: empty while the bank was not seen, or the stage is not known (`questSteps` sees
     * to the stage: it asks none of a quest begun before its journal was read).
     */
    lacks?: (v: PlanView) => readonly string[];
    /** What it still wants, for the reason of an end where no phase applies: that end names nothing by itself. */
    missing?: (v: PlanView) => readonly string[];
    /** `onFail` and `maxFails` for every phase that sets none of its own. */
    defaults?: Pick<Phase, 'onFail' | 'maxFails'>;
    /**
     * Whether, after a phase run the plan goes on from, the runner reads ticks (at most PHASE_SETTLE_READS) until
     * two states in a row have the same idleSignature before it selects again: a task can end before the move or
     * pickup it caused is published. The first read is compared with the run's end state, so a boundary costs 1 to
     * PHASE_SETTLE_READS (5) ticks. HP is not part of the comparison, so a fight that changes only HP settles at
     * once. Default: true, except after a run that ended done by itself in a task whose end state is already settled
     * under tick-end publishing (ENDS_SETTLED in lib/plan/settle.ts). A phase's own `settle` overrides it after that phase's runs.
     */
    settle?: boolean;
    /**
     * Phase runs in a row that change nothing before the plan is idle and ends (default the runner's 3): raise it for a
     * plan whose story runs several talks on one tile.
     */
    maxIdlePhases?: number;
    /**
     * For a plan that can go longer than NO_GAIN_TICKS without a gain (lib/gain-watch.ts) and is right to: the ticks after which
     * a run of it is ended all the same, and why it takes that long. There is no way to have no limit.
     */
    noGain?: { ticks: number; why: string };
    /**
     * Set, every walk of every phase may cast a spellbook teleport with runes the pack holds (lib/teleport-kit.ts), but
     * for a phase that says `spells: false`. A route sets it on its legs' plans (RouteDef.spells), so a plan says it only to
     * refuse: `false` where a cast would undo the work. Absent, a plan run by itself walks.
     */
    spells?: SpellLeave;
    /**
     * Below half its Hitpoints at a bank it stands at, the bot eats up from the bank before the next phase (lib/plan/feed.ts),
     * whatever food lies there but `reservedFood` and what `bankNeeds` ask for. A plan whose phases count ticks or food (a
     * quest's) says how low is low enough, as a share of its Hitpoints (`below`; else half), and one that asks for more food than
     * its `bankNeeds` what must stay in the pack and the bank. Before a fetch that leaves it no food to spare it rests.
     */
    healAtBank?: true | { below?: number; leave: PlanNeed[] | ((v: PlanView) => PlanNeed[]) };
    /**
     * The dangerous stretches its walks may go through (lib/way.ts): every phase run prays through them and eats up before
     * them, in or out.
     */
    ways?: readonly Way[];
    /**
     * Items the plan expects held when it starts and does not fetch itself (pack plus worn). Checked once, before any
     * phase: a short one ends the plan `failed` with `plan needs 1 Pot (held 0), 12 Nails (held 0)`. Not `requires`,
     * as the plan consumes them. `needsUnless` is the restart gate: when it holds at the start (the quest already
     * started: a resumed plan has used some needs up), the needs are not checked.
     */
    needs?: PlanNeed[];
    needsUnless?: Predicate;
    /**
     * Items the plan expects to find in the bank (gear a `bank` phase withdraws that no earlier phase obtains), counted
     * over the pack, what is worn and the bank. The bank is not known until a phase has opened it, so this is checked at
     * the first loop after it has been seen open (the plan's first bank phase), before any later phase is chosen: a
     * short one ends the plan `failed` with `plan needs 1 Rune scimitar (held 0, bank 0)`. Named here, `assumed-items`
     * (lib/plan-warnings.ts) takes the item as declared. `needsUnless` skips this check too. A plan that never opens
     * the bank is never checked. The bank record is the last list seen open, so items withdrawn in the last open tick
     * count in both held and bank: a count-based need (Coins 1600, food) can pass when slightly short; a single-item
     * need is exact. An entry with `when` counts only while that holds, and is judged after every sight of the bank.
     */
    bankNeeds?: PlanNeed[];
    /**
     * Items, by exact name, the plan can do without: what the runner drops, a slot at a time, when a phase finds the pack
     * full and there is no spare food, bones, vial or jug to give up first (lib/plan/room.ts).
     */
    expendable?: string[];
    /**
     * What to say loudly, once, the first time it holds (a supply run dry), keyed by the message. Listed in the
     * result's `warnings`; the plan goes on.
     */
    alerts?: Record<string, Predicate>;
    /**
     * The tools and coins the plan's tasks need and no phase fetches (an axe, a knife, 200 Coins), held pack plus worn.
     * Resolved before `needs` and the first phase: when one is held short of its count, the runner runs a `bank` task
     * (nearest bank) that withdraws what is missing, depositing other pack items (never a kit item, a `needs` item or a phase's `depositAllExcept` name) to
     * make room; a plan whose bank lacks it ends `failed` with `plan kit: <why>`. Nothing is run when the kit is held.
     * A `bank` phase's `depositAllExcept` keeps the kit items in the pack implicitly. Declare it for every tool the
     * phases' tasks refuse to start without (plan-lint warns `kit-assumed` where none is declared).
     */
    kit?: PlanNeed[];
    /**
     * When it holds, the kit is not fetched: what it was for is behind the bot, and the trip would cost more than ticks (the
     * knights-sword's food, once the ore is out of the cave). Where no walk reaches a bank the plan starts with what it
     * holds instead, and the kit is fetched between two phases, once a bank is reached.
     */
    kitUnless?: Predicate;
    /**
     * The training method it runs: a method id of wiki/world/methods.ts, whose record lists this plan in its `plans`
     * (conductor/test/plans.test.ts checks both ways). `stats.ts --methods` sets its runs beside the method's floor.
     * Named only when the plan's whole run IS that method's cycle: a plan that does more (smelts or smiths what it
     * mines) names none, as its whole-run XP/hr measures another activity.
     */
    method?: string;
    /**
     * The skill (display name, e.g. 'Prayer') the plan's goal trains, which the run watchdog's `lowrate` signal holds to
     * the `method`'s measured XP/h for that skill. Default the method's own skill: name it when the goal is another
     * skill of a method that trains several (baby blue dragons are an `attack` method; prayer-99 is Prayer).
     */
    rateSkill?: string;
}

/** A plan result's `params`: each phase's task and params. */
export interface PlanParams {
    plan: string;
    phases: { phase: string; task: string; params: unknown }[];
}

/** A phase with its params parsed against its task's schema. */
export interface ParsedPhase {
    phase: Phase;
    result: ReturnType<AnyTaskDef['params']['safeParse']>;
}
/** What a computed phase's params parse to before it runs: nothing to check, shown as this word. */
const COMPUTED = { success: true, data: 'computed' } as ReturnType<AnyTaskDef['params']['safeParse']>;

/** Each phase's params parsed against its task's schema, in plan order: the one parse a plan run reads. */
export function parsePhases(def: PlanDef): ParsedPhase[] {
    return def.phases.map(p => ({
        phase: p,
        result: typeof p.params === 'function' ? COMPUTED : p.task.params.safeParse(p.params ?? {}),
    }));
}

/**
 * Why each phase whose params do not parse against its task's schema, or hold a top-level key it does not
 * take, is refused, in plan order.
 */
export function invalidParams(def: PlanDef, parsed: ParsedPhase[] = parsePhases(def)): string[] {
    return parsed.flatMap(({ phase: p, result: r }) => {
        if (!r.success)
            return [
                `phase "${p.name}" has invalid params: ${r.error.issues.map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`,
            ];
        const unknown = typeof p.params === 'function' ? null : unknownParamsReason(p.task, p.params ?? {});
        return unknown ? [`phase "${p.name}" has ${unknown}`] : [];
    });
}

/** A plan result's params from its parsed phases. */
export function paramsOf(def: PlanDef, parsed: ParsedPhase[]): PlanParams {
    return {
        plan: def.name,
        phases: parsed.map(({ phase: p, result: r }) => ({
            phase: p.name,
            task: p.task.name,
            params: r.success ? r.data : p.params,
        })),
    };
}

/**
 * The params a plan result carries, parsed against each task's schema (raw where they don't parse),
 * so the plan keys one stats variant whether it ran, failed its params check or was never run.
 */
export function planParams(def: PlanDef): PlanParams {
    return paramsOf(def, parsePhases(def));
}

/** Checks the plan's shape and brands it, so the CLI can tell a plan module's default export. */
export function definePlan(def: PlanDef): PlanDef {
    if (!PLAN_NAME.test(def.name)) throw new Error(`plan name "${def.name}" must match ${PLAN_NAME}`);
    if (!def.phases.length) throw new Error(`plan "${def.name}" has no phases`);
    const names = def.phases.map(p => p.name);
    const dups = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
    if (dups.length)
        throw new Error(
            `plan "${def.name}": phase name(s) used twice: ${dups.join(', ')}; give a repeated task a distinct \`name\``,
        );
    const { noGain } = def;
    if (noGain && !(Number.isFinite(noGain.ticks) && noGain.ticks > NO_GAIN_TICKS && noGain.why.trim()))
        throw new Error(`plan "${def.name}": noGain takes more than ${NO_GAIN_TICKS} ticks and says why`);
    return Object.defineProperty({ ...def }, PLAN_BRAND, { value: true });
}

export function isPlan(x: unknown): x is PlanDef {
    return typeof x === 'object' && x !== null && (x as Record<symbol, unknown>)[PLAN_BRAND] === true;
}

/** One phase's runs in a plan, added up. */
export interface PhaseSummary {
    phase: string;
    task: string;
    runs: number;
    statuses: Partial<Record<TaskStatus, number>>;
    durationMs: number;
    /** Game ticks its runs took (the wall-clock `durationMs` stretches over a VM suspend; this does not). */
    ticks: number;
    /** `ticks` by what they were spent on (lib/time-share.ts). */
    timeShare: TimeShare;
    xpGained: Record<string, number>;
    lastReason: string | null;
}

/** One phase run, pointing at its log. */
export interface PhaseRunRef {
    phase: string;
    runId: string;
    logFile: string;
    status: TaskStatus;
    reason: string;
    /** The phase's own RESULT warnings (a task's advice, e.g. loot left for a full pack), absent when it had none. */
    warnings?: string[];
}

/**
 * A plan's result, read like any task's: `stepRuns` and `lastStep` are by phase, the totals run from
 * the plan's first state to its last. Apart from `screenshots` (one per phase run that did not end
 * `done`), its size grows with the plan's phases, not with its runs.
 */
export interface PlanResult extends TaskResult {
    /** One entry per phase, in plan order, run or not. */
    phases: PhaseSummary[];
    /**
     * The bank's change over the plan: as last seen open, less as first seen open (it changes only
     * while open, so that is the bank the plan started with). Absent when the plan never saw it open.
     */
    bankDelta?: Record<string, number>;
    /** The last RECENT_RUNS phase runs, oldest first. */
    recent: PhaseRunRef[];
    /** Where the plan's game ticks went: work, travel, bank, idle (lib/time-share.ts). */
    timeShare?: TimeShareResult;
    /** A plan naming a training `method`: its XP/h against the method's floor, when it fell short (lib/floor-check.ts). */
    floorCheck?: FloorResult;
    /** Why the runner itself ended or refused the plan (PlanEndCode); absent on any other end. */
    code?: PlanEndCode;
    /** The phase an escape.ts end is about, which `recent` may not hold: a run refused under attack is left out. */
    failedPhase?: string;
    /** A `plan-idle` end with the plan's `until` unmet where the phases ran out of work, not one that stalled. */
    ranOut?: true;
    /** The plan's own `deadEnds` entry that held as it ran out. */
    deadEnd?: string;
    /** What was sold out in the phase run that ended the plan, or in any phase's last run where it ended done or out of work. */
    soldOut?: ShelfLack[];
    /** With it, what the shop phases bought, by lower-case item name. */
    bought?: Record<string, number>;
    /** Its last phase run was such a purchase: the bot stands in the shop. */
    atCounter?: true;
}

/** The prep gaps, a plan's ends before (or between) its phases' own: what a route's ledger records in place of a phase. */
export const PREP_END_CODES = ['plan-requires', 'plan-needs', 'plan-kit'] as const;

/**
 * The codes the plan runner's own ends carry on PlanResult.code. The prep gaps (PREP_END_CODES): `plan-requires` a
 * `requires` predicate is false; `plan-needs` the start is short of `needs` or the bank of `bankNeeds`; `plan-kit` the
 * bank run fetching `kit` did not end done. The rest: `plan-idle` the phases ran out of work, or kept running and got
 * nowhere, with the plan's `until` unmet (rails.ts); `no-phase` no phase applies; `repeat-fail` a phase failed
 * `maxFails` times in a row; `preflight` a phase was refused at preflight and that ended the plan; `under-attack` a
 * phase stayed refused under attack, or the bot could not be got out (escape.ts); `old-trade` a trade a killed run left
 * open would not close, or its goods did not come back (old-trade.ts); `died`;
 * `no-gain` nothing was gained for too long (gain-watch.ts).
 */
export type PlanEndCode =
    | (typeof PREP_END_CODES)[number]
    | 'plan-idle'
    | 'no-phase'
    | 'repeat-fail'
    | 'preflight'
    | 'under-attack'
    | 'old-trade'
    // its runs gained nothing for too long (lib/gain-watch.ts)
    | typeof NO_GAIN_CODE
    | 'died';
