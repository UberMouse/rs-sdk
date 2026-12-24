// A route: legs (plans, drafts or single tasks) run back to back toward absolute goals, resumable at the first unmet
// leg. Pure: every effect (reading the world, running a leg, the journal, the epilogue) is injected, so run-task.ts
// supplies the live ones and a test a scripted world. Design: conductor/docs/route-runner-design.md, "A. Route runner".
import type { RouteBankOpen } from './route-bank';
import type { BotWorldState } from '../../sdk/types';
import { NO_BANK_REACHED } from './banks';
import { asAfterDeath, type DeathBook, memoryDeaths, ROUTE_DEATHS } from './deaths';
import { type Epilogue, needsEpilogue } from './epilogue';
import type { FloorResult } from './floor-check';
import { NO_GAIN_CODE } from './gain-watch';
import {
    definePlan,
    invalidParams,
    type Phase,
    type PlanDef,
    PREP_END_CODES,
    type PlanResult,
    type PlanView,
    type Predicate,
    type SpellLeave,
} from './plan';
import { planView, type Reads, recordReads } from './plan/view';
import { type Fingerprint, fingerprint } from './fingerprint';
import { planWarnings } from './plan-warnings';
import { predicateReads } from './predicate-reads';
import { COINS_PREP_NAME, coinsMissing, WAY_OUT_PREP_NAME } from './purse';
import { checkStops, describeStop, type StopCondition } from './stop';
import type { IronmanWatch } from './ironman-status';
import type { XpRateWatch } from './xp-rate';
import { DIGEST_STOP_KINDS, type StallDigest, stallDigest } from './stall-digest';
import type { TaskStatus } from './task';
import { lacksText, refillMs, LEFT_MS, RESTOCK_CODE, RESTOCK_TRIES, type RestockBook } from './restock';
import { type Holdings, gains, isQuest, midQuest, type LegSources, needsLost, waitsFor } from './route-needs';
import type { TimeShareResult } from './time-share';
import { BASE_TICK_MS, type TickRate, tickRateFields } from './tick-rate';
import { chebyshev, errMessage, findSkill, skillXpGained } from './util';
import { standsInWilderness } from './wilderness';

const ROUTE_NAME = /^[a-z0-9-]+$/;

/**
 * What a leg or a prep runs, exactly one of: `plan` a promoted plan's name (conductor/plans/<plan>.ts), `draft` a plan
 * file path (a leg under debug), or `task` with `params` (one catalog task, an errand).
 */
export interface LegSpec {
    /** Unique in the route; a task leg's plan takes it as its name. */
    name: string;
    plan?: string;
    draft?: string;
    task?: Phase['task'];
    params?: unknown;
    /**
     * The goal, absolute: true once the leg's work is done, and still true after later legs (a level, a bank count). The
     * plan's own end should imply it: a plan that ends done or runs out of work (`ranOut`) with it unmet stops the route
     * `leg-incomplete`, and one that ran out with it met is done. It ends only a plan with no `until`.
     */
    until: Predicate;
    /**
     * Overrides the route's `spells` for this leg: `false` for walks that must stay on foot, `keep` for the runes a later
     * leg casts. A prep without one has its leg's.
     */
    spells?: SpellLeave;
    /** Game ticks the leg may run: a `ticks:` stop on its plan; hitting it stops the route `cap`. */
    maxTicks?: number;
}

/** A leg run before its leg, in order, only when the leg is pending and the prep's own `until` is unmet. */
export type PrepLeg = LegSpec;

export interface Leg extends LegSpec {
    /** Route-level gates checked before the leg (and its preps) start; one unmet stops the route with the bot untouched. */
    requires?: Record<string, Predicate>;
    prep?: PrepLeg[];
    /**
     * Coins the leg needs at its start, pack and bank together: brews, both ways of a fare, tolls, quest payments, and
     * its purchases at the price of an emptied shelf where coming short of them stops the route. From the state where a
     * restart may find part of it paid; 0 for a leg whose plan names coins and spends none. The missing ones are earned
     * first (COINS_PREP). The legs before it that live off the same coins earn and keep them too (`PlanView.purse`), as far
     * as their plans read the purse; what a leg only `spends` is kept by none.
     */
    coins?: number | ((v: PlanView) => number);
    /**
     * Coins the leg may take at most beside `coins`, at an emptied shelf, and goes on with fewer: nothing is earned for
     * these, but `--go-on` lets no leg take them out of what a put-off one states as its `coins`. Every leg that shops
     * states one or both.
     */
    spends?: number | ((v: PlanView) => number);
    /**
     * The leg earns coins: what the legs after it need is not kept back before it, and it takes no COINS_PREP, as its
     * own plan earns.
     */
    refills?: true;
    /**
     * The skills the leg trains, where its plan's goal and tasks do not say (lib/route-needs.ts trained): XP a quest
     * rewards, or a plan without a goal. `--go-on` holds later legs back for these.
     */
    trains?: readonly string[];
    /** Items and skills its plan uses when it has them and goes on without: `--go-on` holds the leg back for none. */
    doesWithout?: readonly string[];
    /** What the leg brings only saves the later ones ticks (runes for walks): put off, it holds none of them back. */
    onlySaves?: true;
    /** The leg this one stands in for: only one of the two pays, so while that one is still to be done its coins cover both. */
    insteadOf?: string;
    /**
     * Enough of the leg's goal to go on: the route moves on when the plan ends done, or out of work, with `until` unmet
     * and this holds (a shop that sold short). A rerun runs the leg again, as `until` is still unmet.
     */
    enough?: Predicate;
    /**
     * What is worth the waits for a sold-out shelf (lib/restock.ts) though `enough` holds: until this does, they are used up
     * first. A wait costs some 50 ticks in the world. Absent, `enough` ends them.
     */
    waitFor?: Predicate;
    /**
     * Waits logged out this leg's shelves may have, in a row and in all, in place of RESTOCK_TRIES and RESTOCK_ALL: for a
     * purchase no later visit makes. Two in a row that bring nothing end them all the same.
     */
    waits?: number;
    /**
     * The plan's dead ends that say a supply is short, not that the leg is at fault: it is put off, and no failure is
     * recorded, so it is played again whenever the supply has come.
     */
    wants?: readonly string[];
    /**
     * An errand made once and no more (`--go-on`): when a leg of it ends with `made` (absent: however it ended), every leg of
     * that errand stays closed, in the processes after this one too, whatever has been used up since. For a purchase whose `until`
     * reads what the later legs spend. `ran`: the leg has just been played, not found done.
     */
    once?: { errand: string; made?: (v: PlanView, ran?: boolean) => boolean };
    /**
     * Played only while the leg `at` has used up its waits for `item` and found it sold out still (lib/restock.ts): for a dear way
     * to what a shop sells. A purchase that failed for another reason, too few coins or no way there, is no proof of it. `begun`: it is
     * under way, and is gone on with whatever the record says.
     */
    ifBare?: { at: string; item: string; begun?: Predicate };
    /**
     * The plan's dead ends (`PlanDef.deadEnds`) the route moves on after, `until` unmet: a later leg does the rest. A rerun
     * runs the leg again, but for `standIn`.
     */
    deadEnds?: readonly string[];
    /**
     * The later leg that does the rest after one of the `deadEnds`: until that one has reached its goal no `--go-on` process
     * plays this leg again. It waits for this one no longer than a retry of it can still come.
     */
    standIn?: string;
    /**
     * How many times a run of the leg that ends `died` is started again by itself (a plan whose death costs little and
     * whose restart is the whole recovery). Default none: a death stops the route.
     */
    restartsOnDeath?: number;
    /**
     * How a shadow run (RouteDeps.shadow, design section B) runs this leg: `full` (the default) as main does, `skip` not
     * at all (a `shadow skip` row), `{capTicks}` for at most that many game ticks, a `shadow-cap` stop when it ends there
     * with its until unmet. A main run ignores it.
     */
    shadow?: 'full' | { capTicks: number } | 'skip';
    /** Why the leg is never run: it is reported `skipped` with this reason and never stops the route (a placeholder). */
    skip?: string;
}

/** The prep defineRoute puts first on a leg with `coins`; a leg that has to do something before it lists it itself. */
export const COINS_PREP: PrepLeg = {
    name: COINS_PREP_NAME,
    plan: 'leg-coins',
    // a leg that pays nothing (more) leaves the later legs' coins to them
    until: v => v.purse.need === 0 || coinsMissing(v) === 0,
    maxTicks: 9_000, // 65,000 at 11.5 a tick are 5,700
};

export interface RouteDef {
    name: string;
    /**
     * Every walk of every leg and prep may cast a spellbook teleport that saves SPELL_MIN_SAVING_TICKS with runes in the
     * pack, or FETCH_MIN_SAVING_TICKS with runes it takes from a bank by the way. A leg's own `spells`, its plan's or a phase's can refuse it. defineRoute writes it on the legs, so they carry
     * it into a route made of routes.
     */
    spells?: true;
    legs: Leg[];
}

/** Checks the route's shape: names, one target per leg, distinct leg and prep names. */
export function defineRoute(def: RouteDef): RouteDef {
    if (!ROUTE_NAME.test(def.name)) throw new Error(`route name "${def.name}" must match ${ROUTE_NAME}`);
    if (!def.legs.length) throw new Error(`route "${def.name}" has no legs`);
    const names = new Set<string>();
    const check = (spec: LegSpec, where: string, needsTarget: boolean) => {
        if (!ROUTE_NAME.test(spec.name)) throw new Error(`${where}: name must match ${ROUTE_NAME}`);
        if (typeof spec.until !== 'function') throw new Error(`${where}: no until`);
        const targets = [spec.plan, spec.draft, spec.task].filter(t => t !== undefined).length;
        if (needsTarget ? targets !== 1 : targets > 1)
            throw new Error(`${where}: give exactly one of plan, draft or task`);
        if (spec.maxTicks !== undefined && !(spec.maxTicks > 0)) throw new Error(`${where}: maxTicks must be positive`);
    };
    for (const leg of def.legs) {
        const where = `route "${def.name}" leg "${leg.name}"`;
        if (names.has(leg.name)) throw new Error(`${where}: leg name used twice`);
        names.add(leg.name);
        // a placeholder leg may name nothing to run yet
        check(leg, where, leg.skip === undefined);
        const preps = new Set<string>();
        for (const p of leg.prep ?? []) {
            if (preps.has(p.name)) throw new Error(`${where}: prep name "${p.name}" used twice`);
            preps.add(p.name);
            check(p, `${where} prep "${p.name}"`, true);
        }
    }
    const earning = def.legs.map(leg =>
        leg.coins === undefined || leg.refills || leg.prep?.some(p => p.name === COINS_PREP_NAME)
            ? leg
            : { ...leg, prep: [COINS_PREP, ...(leg.prep ?? [])] },
    );
    if (!def.spells) return { ...def, legs: earning };
    const legs = earning.map(leg => {
        const spells = leg.spells ?? {};
        return { ...leg, spells, ...(leg.prep && { prep: leg.prep.map(p => ({ ...p, spells: p.spells ?? spells })) }) };
    });
    return { ...def, legs };
}

/** What a leg row's `plan` says it ran: the plan name, the draft path, `task:<name>`, or null for a placeholder. */
export const legTarget = (spec: LegSpec): string | null =>
    spec.plan ?? spec.draft ?? (spec.task ? `task:${spec.task.name}` : null);

/** A task leg as a one-phase plan named after the leg. */
export function taskLegPlan(spec: LegSpec): PlanDef {
    if (!spec.task) throw new Error(`leg "${spec.name}" is not a task leg`);
    return definePlan({
        name: spec.name,
        phases: [{ name: spec.task.name, task: spec.task, params: spec.params ?? {} }],
    });
}

/**
 * The plan a leg runs: its own, gated by the leg's `requires` as well, plus the leg's `maxTicks` as a `ticks:` stop.
 * A plan with an `until` of its own ends there and nowhere earlier: the leg's `until` is read after it, never cuts it,
 * since the phases after the leg's goal may be what gets the bot out of where the goal was reached (a locked cell, a
 * ship's deck). Only a plan with no `until` is ended `done` by the leg's (so settle and the result are the plan's own
 * end). `PlanDef` is not changed. Throws on a leg `requires` key the plan already has: one would silently replace the
 * other.
 */
export function effectivePlan(
    def: PlanDef,
    leg: LegSpec & { requires?: Record<string, Predicate> },
): {
    def: PlanDef;
    stops: StopCondition[];
} {
    const clash = Object.keys(leg.requires ?? {}).filter(k => k in (def.requires ?? {}));
    if (clash.length)
        throw new Error(
            `leg "${leg.name}" requires ${clash.map(k => `"${k}"`).join(', ')}, a key plan "${def.name}" requires too: rename the leg's`,
        );
    const own = def.until;
    return {
        def: definePlan({
            ...def,
            until: own ?? leg.until,
            // the plan's own refusal stands
            ...(leg.spells !== undefined && { spells: def.spells === false ? false : leg.spells }),
            requires: { ...def.requires, ...leg.requires },
        }),
        stops: leg.maxTicks === undefined ? [] : [{ kind: 'ticks', ticks: leg.maxTicks }],
    };
}

/** A plan with no phases: what the route's own view hands planView, so `runs()` of any phase name throws. */
const ROUTE_VIEW_DEF: PlanDef = { name: 'route', phases: [] };

/**
 * The view the route's predicates read between legs: the world now and the bank as the route last saw it open (null
 * before: `bank()` is then undefined), with no phase runs, journal or Slayer task of its own. `counted`: what plans keep
 * counted over their runs (`PlanDef.keptCounts`).
 */
export function routeView(
    state: BotWorldState,
    bank: ReadonlyMap<string, number> | null,
    purse?: PlanView['purse'],
    counted?: ReadonlyMap<string, number>,
): PlanView {
    return planView(state, {
        def: ROUTE_VIEW_DEF,
        summaries: new Map(),
        last: null,
        bank,
        journal: { text: () => undefined, age: () => undefined },
        slayer: undefined,
        ...(purse && { purse }),
        ...(counted && { counted }),
    });
}

/** What `leg` states it needs on this view. */
const statedCoins = (coins: Leg['coins'], view: PlanView): number =>
    Math.max(0, typeof coins === 'function' ? coins(view) : (coins ?? 0));

/**
 * `PlanView.purse` for a run of `leg` on this view: what it states, and the sum of what the other legs still to be done
 * state that live off the same coins, from the last leg that earned (`refills`) to the next that will. Before the one
 * that was to earn for `leg` is done (put off, `--go-on`) nothing is kept: it earns what the others need.
 */
export function pursePlanned(legs: readonly Leg[], leg: Leg, view: PlanView): PlanView['purse'] {
    const at = legs.indexOf(leg);
    const open = (l: Leg) => l.skip === undefined && known(l.until, view) !== true;
    const need = leg.refills ? 0 : statedCoins(leg.coins, view);
    const earner = legs.slice(0, at).findLastIndex(l => l.refills);
    if (earner >= 0 && open(legs[earner]!)) return { need, keep: 0 };
    /** The other of a pair that only one of pays. */
    const covered = (l: Leg) =>
        leg.insteadOf === l.name ||
        leg.name === l.insteadOf ||
        (l.insteadOf !== undefined && legs.some(o => o.name === l.insteadOf && open(o)));
    let keep = 0;
    for (const other of [...legs.slice(earner + 1, at), ...legs.slice(at + 1)]) {
        if ((other.coins === undefined && !other.refills) || !open(other)) continue;
        if (other.refills) break;
        if (!covered(other)) keep += statedCoins(other.coins, view);
    }
    return { need, keep };
}

/**
 * `leg`'s `until` with its own purse (`PlanView.purse`), as pursePlanned has it among `legs`: asked before the leg is played,
 * when the view's purse is still another leg's. Worked out only when the `until` reads it.
 */
export const untilOf =
    (legs: readonly Leg[], leg: Leg): Predicate =>
    v =>
        leg.until({
            ...v,
            get purse() {
                return pursePlanned(legs, leg, v);
            },
        });

/** What a leg takes at most, at emptied shelves. */
const takes = (leg: Leg, view: PlanView): number =>
    leg.refills ? 0 : statedCoins(leg.coins, view) + statedCoins(leg.spends, view);

/**
 * `PlanView.purse.ahead` for a run of `leg`: what it and every other leg still to be done may take, at emptied shelves. Those
 * before it too: put off (`--go-on`), they are played later.
 */
export const coinsAhead = (legs: readonly Leg[], leg: Leg, view: PlanView): number =>
    legs
        .filter(l => l === leg || (l.skip === undefined && known(l.until, view) !== true))
        .reduce((sum, l) => sum + takes(l, view), 0);

/** Whether a leg has the coins it takes and spares the legs before it theirs: then it waits for none of them to earn. */
export const hasItsCoins = (legs: readonly Leg[], leg: Leg, view: PlanView): boolean =>
    takes(leg, view) <= view.coins + (view.bank('Coins') ?? 0) && sparesCoins(legs, leg, view);

/**
 * Whether a leg leaves the legs before it still to be done the coins they cannot do without: those, in order, that pack
 * and bank reach to now. A leg they do not reach to has to earn in any case.
 */
export function sparesCoins(legs: readonly Leg[], leg: Leg, view: PlanView): boolean {
    const held = view.coins + (view.bank('Coins') ?? 0);
    let kept = 0;
    for (const l of legs.slice(0, legs.indexOf(leg))) {
        if (l.skip !== undefined || l.refills || l.name === leg.insteadOf || known(l.until, view) === true) continue;
        const need = statedCoins(l.coins, view);
        if (kept + need > held) break;
        kept += need;
    }
    return kept === 0 || kept + takes(leg, view) <= held;
}

/** The account as `--go-on` asks of it for `leg` (lib/route-needs.ts waitsFor); `legs` are those still to be done, in order. */
export const holdings = (legs: readonly Leg[], leg: Leg, view: PlanView): Holdings => ({
    view,
    coins: hasItsCoins(legs, leg, view),
    spares: sparesCoins(legs, leg, view),
});

/** A leg left out of a run, and why. */
export interface SkippedLeg {
    leg: Leg;
    reason: string;
}

export const UNTIL_MET = 'until met';

/**
 * Where a run starts: the first leg whose `until` is unmet (the resume rule), every leg before it skipped (`until met`,
 * or its `skip` reason), and from there on the legs in order. A `skip` leg never counts as unmet. `from` forces the
 * start leg (the conductor's override): the legs before it are skipped `before --from`. A route with every leg met has
 * nothing pending.
 */
export function nextLeg(legs: Leg[], view: PlanView, from?: string): { skipped: SkippedLeg[]; pending: Leg[] } {
    let start: number;
    if (from !== undefined) {
        start = legs.findIndex(l => l.name === from);
        if (start < 0) throw new Error(`no leg "${from}"; legs: ${legs.map(l => l.name).join(', ')}`);
    } else {
        // an until that hangs on an unread bank is not met: runRoute reads the bank before it judges the leg
        start = legs.findIndex(l => l.skip === undefined && decide(untilOf(legs, l), view) !== true);
        if (start < 0) start = legs.length;
    }
    const before = from !== undefined ? `before --from ${from}` : UNTIL_MET;
    const skipped = legs.slice(0, start).map(leg => ({ leg, reason: leg.skip ?? before }));
    return { skipped, pending: legs.slice(start) };
}

/** Every PlanView member, so a predicate's source text can be checked for the ones it names. */
const VIEW_KEYS = Object.keys({
    state: 1,
    inv: 1,
    full: 1,
    free: 1,
    bank: 1,
    shelf: 1,
    robbed: 1,
    level: 1,
    quest: 1,
    questDone: 1,
    hp: 1,
    runs: 1,
    timesDone: 1,
    count: 1,
    tally: 1,
    last: 1,
    x: 1,
    z: 1,
    floor: 1,
    within: 1,
    held: 1,
    worn: 1,
    npcs: 1,
    attackedBy: 1,
    locs: 1,
    ground: 1,
    said: 1,
    lastDone: 1,
    lastFailed: 1,
    combatLevel: 1,
    coins: 1,
    purse: 1,
    questStarted: 1,
    journalSays: 1,
    journalText: 1,
    journalAge: 1,
    slayer: 1,
    waitsOut: 1,
    outpaced: 1,
    workedAt: 1,
    crowdAt: 1,
} satisfies Record<keyof PlanView, 1>);

/** The PlanView members a predicate's source text names as words: every branch, but not what a helper reads. */
const textReads = (f: Predicate): Set<string> => {
    const text = f.toString();
    return new Set(VIEW_KEYS.filter(k => new RegExp(`\\b${k}\\b`).test(text)));
};

/**
 * Whether a pending leg's `until`, `requires` or a prep's `until` reads the bank: then the bank must be opened once
 * before selection and its record given to runRoute (`RouteDeps.bank`), as `PlanView.bank()` is undefined until it
 * has been seen open. A safety gate, so it takes either evidence: the recorded reads (helpers, destructuring) or the
 * source text (a branch the recording runs do not reach); a false positive only costs a bank open.
 */
export function routeReadsBank(route: RouteDef, view: PlanView, from?: string): boolean {
    const { pending } = nextLeg(route.legs, view, from);
    return pending.some(l => l.skip === undefined && legReadsBank(l));
}

/** Whether a predicate reads the bank, by either evidence (routeReadsBank). */
export const predicateReadsBank = (p: Predicate): boolean => predicateReads(p).has('bank') || textReads(p).has('bank');

/**
 * Whether a leg's `until`, `enough`, `requires` or a prep's `until` reads the bank. Not the prep that earns its coins: a
 * pack that holds them needs no look at the bank, and one that does not has it opened when that prep is judged.
 */
const legReadsBank = (l: Leg): boolean =>
    [
        l.until,
        l.enough ?? [],
        l.waitFor ?? [],
        Object.values(l.requires ?? {}),
        (l.prep ?? []).filter(p => p.name !== COINS_PREP_NAME).map(p => p.until),
    ]
        .flat()
        .some(predicateReadsBank);

/** One row of the route RESULT's `legs`: a leg or prep run, or a leg left out. */
export interface RouteLegRow {
    /** The leg's name; a prep's is `<leg>/<prep>`. */
    leg: string;
    plan: string | null;
    status: TaskStatus | 'skipped';
    ticks: number;
    /** Idle inside the leg is the plan's own (its timeShare); the route counts the gaps between legs. */
    ticksIdle: 0;
    runId: string | null;
    logFile: string | null;
    reason: string;
    /**
     * A `done` run's: whether the spec's `until` held after it. False: the route goes on short of the leg's goal (`enough`,
     * `deadEnds`). Absent when it could not be judged (the bank unread).
     */
    goalMet?: boolean;
    xpGained: Record<string, number>;
    timeShare: TimeShareResult | null;
    /** The plan's (TaskResult.ran); absent where it is not known, and for a leg left out. */
    ran?: Record<string, number>;
    floorCheck?: FloorResult;
    /** The plan's own prep end (PlanEndCode), when that ended it. */
    code?: string;
    /** A shadow run's (LegResult.stateAgeP95): how far past one tick the client's state was, p95 over the run, in ms. */
    stateAgeP95?: number;
}

export type RouteStopKind =
    | 'complete'
    | 'failed'
    | 'stuck'
    | 'requires-unmet'
    | 'leg-incomplete'
    | 'cap'
    | 'killed'
    | 'prep-failed'
    | 'repeat-failure'
    // `--go-on` only (RouteDeps.goOn): legs are put off or wait for one that is, and nothing else is left to play
    | 'put-off'
    // `--go-on` only: the code has changed (a put-off leg's plan, or someone asked), and a new process has to load it
    | 'reload'
    // `--go-on` only: the leg wants what a shelf has run out of, to be waited for logged out (lib/restock.ts)
    | 'restock'
    // `--go-on` only: the leg gained nothing for too long (lib/gain-watch.ts) and is to be tried once more after a new login
    | 'relog'
    // the account has lost its Iron Man status (RouteDeps.ironman): for good, so nothing is played on
    | 'ironman-lost'
    // it still has it, but what it has to buy next could cost it (RouteDeps.ironman): for a person to look at
    | 'ironman-at-risk'
    // the server never answers for the account from the live world (RouteDeps.ironman): nothing ran
    | 'ironman-not-live'
    // the game client runs without a setting the route is timed with (lib/client-settings.ts): nothing ran
    | 'client-settings'
    // a server elsewhere is played through a gateway that is not on this machine (lib/client-settings.ts): nothing ran
    | 'gateway'
    // the server pays XP at another rate than the plans count on (RouteDeps.xpRate): for good, like ironman-lost
    | 'xp-rate'
    // shadow runs only (RouteDeps.shadow): the one leg ran to its until, stop.leg is where the next run starts
    | 'shadow-leg'
    // shadow runs only: a leg's `shadow: {capTicks}` ended it with its until unmet; no failure, the shadow cannot go on
    | 'shadow-cap';

export type RouteStatus = TaskStatus | 'stopped';

/** A leg a `--go-on` route has put off: how its last try ended. */
export interface PutOffLeg {
    leg: string;
    kind: RouteStopKind;
    reason: string;
    code?: string;
    /** The times it ran in this process; 0 for one its ledger refused at the start. */
    tries: number;
}

/** The route RESULT: one per process, after every leg's own. */
export interface RouteResult extends TickRate {
    task: string;
    status: RouteStatus;
    bot: string;
    /** What the end-of-route safety step did (lib/epilogue.ts), when it did anything. */
    epilogue?: Epilogue;
    stop: {
        kind: RouteStopKind;
        leg: string | null;
        reason: string;
        /** The plan end code of the run that stopped the route (a prep gap), when it had one. */
        code?: string;
        resume: string;
        /** A `restock` stop's: how long the shelf takes. */
        waitMs?: number;
    };
    legs: RouteLegRow[];
    /** Game ticks from the first state read to the last. */
    ticks: number;
    /** Game ticks between one leg run's end and the next one's start (epilogue, selection, prep checks). */
    idleTicksBetweenLegs: number;
    /** Each leg's watchdog findings, prefixed with the leg's name. */
    watchdog: string[];
    /** The legs a `--go-on` route has put off and not done since, and those waiting for them; absent when none. */
    putOff?: PutOffLeg[];
    waiting?: { leg: string; for: string; why: string }[];
    /** The legs of a `--go-on` route this process ran that ended in a death; absent when none. */
    deaths?: number;
    /** What went wrong around the legs without stopping the route (a journal line not written); absent when none. */
    warnings?: string[];
    /**
     * A stall's end state (stop kind `cap`, `stuck` or `leg-incomplete`): the ground items in view and the pack as the
     * last state read had them (lib/stall-digest.ts); the shadow driver files it with its finding.
     */
    digest?: StallDigest;
}

/** What the route reports at each leg or prep start and end (RouteDeps.writeStatus; lib/route-status.ts writes it). */
export interface RouteStatusUpdate extends TickRate {
    route: string;
    /** The leg's index in the route's `legs`; a prep's is its leg's. */
    leg: number;
    /** The run's row name: the leg's, `<leg>/<prep>` for a prep. */
    legName: string;
    /** `running` from its start, then its plan's end status. */
    status: 'running' | TaskStatus;
    startTick: number;
    /** At its end only. */
    endTick?: number;
    /** The tick this update is as of. */
    updatedAtTick: number;
    /** At a leg's end (not a prep's) whose state was read: the account as the later legs name it (lib/fingerprint.ts). */
    fingerprint?: Fingerprint;
}

/**
 * The route's last status, once its RESULT is out (lib/route-status.ts writes it in place of the leg's): a reader tells
 * a route that has ended, however it ended (a kill included), from one whose leg still reads `running`.
 */
export interface RouteEndStatus extends TickRate {
    route: string;
    routeEnded: RouteStopKind;
    routeStatus: RouteStatus;
    /** The RESULT's `stop.leg` and `stop.reason`. */
    stopLeg: string | null;
    reason: string;
    /** The last leg or prep status written before the end, its fingerprint included; null when none ran. */
    lastLeg: RouteStatusUpdate | null;
}

/** The end status for a route's RESULT, given the last leg status the route wrote. */
export const routeEndStatus = (result: RouteResult, lastLeg: RouteStatusUpdate | null): RouteEndStatus => ({
    route: result.task.replace(/^route:/, ''),
    routeEnded: result.stop.kind,
    routeStatus: result.status,
    stopLeg: result.stop.leg,
    reason: result.stop.reason,
    ...tickRateFields(result),
    lastLeg,
});

/** What RouteDeps.runLeg hands back: the plan's result, plus what a shadow run measures around it. */
export type LegResult = PlanResult & {
    /**
     * Shadow runs only (lib/shadow.ts sampleStateAge): p95 over the run of how far the client's state was past one tick
     * old when sampled, in ms. 0 when every state came on time; a shadow finding is trusted only under half a tick.
     */
    stateAgeP95?: number;
};

/** One leg or prep to run: the effective plan and the stops it gets. */
export interface LegRun {
    leg: LegSpec;
    /** The leg a prep runs for; absent for a leg. */
    prepFor?: string;
    def: PlanDef;
    stops: StopCondition[];
    /** The bank as the route knows it at the run's start (RouteDeps.bank, moved on by each run's bankDelta); null unknown. */
    bank: ReadonlyMap<string, number> | null;
    /** `PlanView.purse` of the leg (a prep's is its leg's). */
    purse: PlanView['purse'];
    /** RunPlanOptions.handover: the run's own `until`, when the route has more to run after it. */
    handover?: Predicate;
    /** RunPlanOptions.waitsOut: the leg's waits for sold-out shelves are not used up. */
    waitsOut?: true;
}

/**
 * How a leg or prep last failed, kept across processes (lib/route-failures.ts) so a rerun of the identical command does
 * not repeat an identical failure: the task-runner reruns a failed route as it is, and resume is idempotent.
 */
export interface LegFailure {
    /** The run's row name: the leg's, `<leg>/<prep>` for a prep. */
    leg: string;
    /** The plan end code (a prep gap), else the phase of the plan's last phase run, else `plan`. */
    phase: string;
    /** The plan's reason, digit runs collapsed (failureReason). */
    reason: string;
    /** Identical failures in a row with no XP gained; a run that gained XP sets it to 1. 0 once `--retry` reset it. */
    count: number;
    /**
     * The identical failures in a row that gained XP: unlike `count`, progress does not reset it (only a `done` run,
     * another signature or plan, or `--retry` does), so a leg that gains a little XP each time still stops at
     * PROGRESS_CEILING. Absent in a record written before it existed: 0.
     */
    progressedRuns?: number;
    /**
     * Of a prep that ended `done` or out of work with its `until` unmet: what the pack held and the `until` read (`state`, a change
     * in which between two tries is progress), and the two as a RESULT reason says them (`detail`).
     */
    unmet?: { state: string; detail: string };
    /**
     * The leg or a prep of it has ended for want of a gain and had its new login for it: the next such end puts it off. Till the
     * leg is done or its plan changed. On the leg's own row, whatever ended.
     */
    relogged?: true;
    /** It failed at a counter for what is sold out there, its waits logged out used up: this once is enough to refuse it. */
    waitsUsed?: true;
    /**
     * Of a `--go-on` route's run that ended for want of what a shelf was out of in it, or of any gain (NO_GAIN_CODE): it is
     * refused till this time (wall clock, ms), LEFT_MS after it. The shelf may be full or the crowd gone by then, and nobody be there to change the plan. Longer than the pauses
     * between a supervisor's starts, or every other start would walk to the empty shelf again.
     */
    refusedTill?: number;
    /**
     * Of a run refused where the bot stood (a dead end its plan's `requires` name, or any of the way out's): the Hitpoints,
     * prayer points and pack it had (refusalState). In another state it is played again.
     */
    refusedOn?: string;
    /** RouteDeps.fingerprintOf of what the run ran: a fix to it is a fresh signature. */
    planFingerprint: string;
    lastRunId: string | null;
    /** Wall-clock ISO time of the last write, bookkeeping only: the file adds it, the route never reads it. */
    lastAt?: string;
}

/** The repeat-failure ledger of one route (lib/route-failures.ts writes it to conductor/runs/<bot>/route-failures.json). */
export interface FailureLedger {
    /** The route's records as read at the start, by row name. */
    records: Readonly<Record<string, LegFailure>>;
    /** Why the file could not be read (it is then taken as empty): a RESULT warning. */
    readWarning?: string;
    /** Stores one row's record, or clears it (null). A throw is kept as a RESULT warning, not raised. */
    set(row: string, record: LegFailure | null): void | Promise<void>;
}

/** The identical failures in a row that stop a route (`repeat-failure`), and refuse its rerun until fixed or `--retry`. */
export const REPEAT_FAILURES = 2;

/**
 * The identical failures in a row that gained XP that stop a route all the same: progress resets `count`, so without
 * this a leg that gains a point of XP and then fails the same way would be rerun forever. High enough that a leg making
 * real headway between failures (a death mid-grind) is rerun a few times.
 */
export const PROGRESS_CEILING = 5;

/** A failure's reason as a signature compares it: digit runs collapsed, so tick counts and amounts do not tell apart. */
export const failureReason = (reason: string): string => reason.replace(/\d+/g, '#');

/** What the RESULT says to do after a `repeat-failure`: the command as it is would fail the same way again. */
export const REPEAT_RESUME =
    'do not rerun the same command unchanged: fix the plan or task (a changed file gets a fresh try), or rerun with --retry';

/** The route's first and last look at the account's status wait for the answer: no leg is held up by it. */
const IRONMAN_START_WAIT_MS = 5_000;

export interface RouteDeps extends TickRate {
    bot: string;
    /** The plan a `plan` or `draft` leg names, as loaded and linted by the caller (task legs are built here). */
    plan(spec: LegSpec): PlanDef;
    /** The world now. The route reads it through routeView with the bank record it holds (`bank`). */
    readState(): BotWorldState;
    /** The counts plans keep over their runs (`PlanDef.keptCounts`), as they are now; none when absent. */
    keptCounts?(): ReadonlyMap<string, number>;
    /**
     * The bank as seen open before the route starts (the bank open the caller makes when routeReadsBank), null
     * when not opened. The route owns it from then on: after each run it adds the run's `bankDelta` (the bank changes
     * only while open, so the plan's first sight of it is this record), so a leg `until` on a bank count sees what the
     * leg banked. A bank first seen inside a run leaves it null: a delta is not a record. The record is only as exact
     * as the plan's bank memory (the list last seen open): a stack withdrawn in the tick the bank closed can still
     * read as banked.
     */
    bank?: ReadonlyMap<string, number> | null;
    /**
     * The bank open again, under `stops`: called while the record is null, before a leg that reads the bank and before
     * a predicate that hangs on it is judged (the open before the route found no bank within reach, or the route had no
     * leg reading it then).
     */
    openBank?(stops: StopCondition[]): Promise<RouteBankOpen>;
    /**
     * Why the open before the route read no bank from where the bot stands: not tried again until it has moved, and
     * said by a stop for a predicate that cannot be judged without it.
     */
    bankUnread?: string;
    /**
     * A bank seen once that may have changed since (lib/bank-record.ts `old`). It only answers a predicate that cannot
     * be judged otherwise, where no bank can be opened: a leg run a second time beats a route that stands still. No
     * plan is given it.
     */
    oldBank?: ReadonlyMap<string, number>;
    /**
     * Runs the leg's plan and returns its own result. A kill mid-leg is not returned here: the caller's signal path
     * prints `soFar` (onKillable) instead, since a plan result ended by a kill would stop the route `failed`.
     */
    runLeg(run: LegRun): Promise<LegResult>;
    runPrep(run: LegRun): Promise<LegResult>;
    /** Called at each leg or prep end, before anything else runs. A throw is kept as a RESULT warning, not raised. */
    appendJournal(row: RouteLegRow, result: PlanResult): void | Promise<void>;
    /** The safety epilogue: after a run that did not end `done`, or one that did with the bot under attack. */
    epilogue?(result: PlanResult): void | Promise<void>;
    underAttack?(): boolean;
    /** The route-level `--until`: game ticks and XP count from the route's start, levels are absolute. */
    stops: StopCondition[];
    /** Start at this leg (`--from`). */
    from?: string;
    /** Whether the process has been told to stop; checked between runs. */
    killed?(): boolean;
    /**
     * Called once, before the route acts, with a function that adds up the route so far as a `killed` stop, `current`
     * (the leg run in progress, as its own kill path reports it) counted as its last row. It emits nothing.
     */
    onKillable?(soFar: (reason: string, current?: { run: LegRun; result: PlanResult }) => RouteResult): void;
    /** Reports the run in progress at each leg or prep start and end. A throw is kept as a RESULT warning, not raised. */
    writeStatus?(status: RouteStatusUpdate): void | Promise<void>;
    /** The wall clock, for LegFailure.refusedTill (default: Date.now). */
    wallNow?(): number;
    /** The repeat-failure ledger; none keeps no record and refuses nothing. */
    failures?: FailureLedger;
    /** A fingerprint of what a leg or prep runs (its plan, draft or task file and params); '' when absent. */
    fingerprintOf?(spec: LegSpec): string;
    /** The account's Iron Man status, asked for at the start and after each leg: lost, the route stops. None: not checked. */
    ironman?: IronmanWatch;
    /** The server's XP rate as the first drops show it: another than the plans count on ends the leg and the route. */
    xpRate?: XpRateWatch;
    /** `--retry`: a leg the ledger blocks runs, its count reset to 0. */
    retry?: boolean;
    /**
     * `--go-on`: a leg that fails is put off and the route plays on with the legs after it that need nothing it gives
     * (lib/route-needs.ts). It is tried again after each leg done since, until its ledger record says PROGRESS_CEILING
     * failures. Absent, the first failed leg stops the route.
     */
    goOn?: {
        /** A plan's file text, for what it names beside its predicates. */
        source?(spec: LegSpec): string | undefined;
        /** Said each time a leg is put off. */
        onPutOff?(leg: PutOffLeg): void;
        /** Asked before each leg, with what the put-off ones run: why a new process has to take over now, else null. */
        reload?(putOff: LegSpec[]): string | null;
        /** The route's deaths, those of the processes before included; none: only its own count. */
        deaths?: DeathBook;
        /** The waits for sold-out shelves, over the processes; none: no leg waits for one. */
        restocks?: RestockBook;
    };
    /**
     * `--shadow`: the shadow lookahead's run (design section B). It runs one leg and stops `shadow-leg` before the
     * next would run, so its driver (tools/shadow.ts) decides at every boundary; each leg's `shadow` field applies.
     */
    shadow?: boolean;
    /**
     * Called at each leg boundary (not a prep's), before the leg's `requires` are read, once per leg run: the place to
     * keep the account's state as `before-<leg>` (run-task: tools/lib/leg-saves.ts), so a runner or the shadow can
     * restart the leg from its real predecessor state. A throw is kept as a RESULT warning, not raised.
     */
    saveBefore?(leg: string, index: number): void | Promise<void>;
}

/** The ends no leg caused and no new start mends (a gateway: only an edit of bot.env does): nothing is played on. */
export const ENDS_FOR_GOOD: readonly string[] = [
    'ironman-lost',
    'ironman-at-risk',
    'xp-rate',
    'gateway',
] satisfies RouteStopKind[];

/** The row reason of a leg a shadow run skips (`shadow: 'skip'`). */
export const SHADOW_SKIP = 'shadow skip';

/** What a refusal hangs on and the bot, or time, changes (LegFailure.refusedOn). */
const refusalState = (v: PlanView): string => {
    const pack = new Map<string, number>();
    for (const i of v.state.inventory) pack.set(i.name, (pack.get(i.name) ?? 0) + i.count);
    return JSON.stringify([v.hp.current, v.state.prayers?.prayerPoints ?? 0, [...pack].sort()]);
};

/** Whether a record has reached a stop: REPEAT_FAILURES with no progress, PROGRESS_CEILING with progress, or `waitsUsed`. */
const repeatsOut = (rec: LegFailure): boolean =>
    rec.count >= REPEAT_FAILURES || (rec.progressedRuns ?? 0) >= PROGRESS_CEILING || !!rec.waitsUsed;

/** A failure record that refuses its leg's run: repeated out (repeatsOut) on what is still the same plan, and not lapsed. */
const blocks = (rec: LegFailure | undefined, fp: string, now: number, v: PlanView): rec is LegFailure =>
    rec !== undefined &&
    repeatsOut(rec) &&
    rec.planFingerprint === fp &&
    (rec.refusedOn === undefined || rec.refusedOn === refusalState(v)) &&
    (rec.refusedTill === undefined || now < rec.refusedTill);

/** A record's signature as a RESULT reason says it. */
const signature = (rec: Pick<LegFailure, 'phase' | 'reason' | 'unmet'>) =>
    `${rec.phase}: ${rec.reason}${rec.unmet ? `; ${rec.unmet.detail}` : ''}`;

/** The `phase` of a prep's record when it ended, `done` or out of work, with its `until` unmet. */
const UNTIL_UNMET = 'until-unmet';
/** An epilogue's action that changed the bank (lib/epilogue.ts, takeRecovery). */
const BANK_ACTION = /^(deposited|withdrew) /;
/** Reads that move without the prep having got anywhere. */
const DRIFTING_READS = /^(x|z|hp|state\.)/;

/** A prep's unmet `until` against `v`: the pack's contents and what the predicate read, for LegFailure.unmet. */
export function unmetUntil(until: Predicate, v: PlanView): { state: string; detail: string } {
    const reads: Reads = {};
    // not `known`: its probing of the view would be noted as reads
    until(recordReads(v, reads));
    const counts = new Map<string, number>();
    for (const i of v.state.inventory) counts.set(i.name, (counts.get(i.name) ?? 0) + i.count);
    const holds =
        [...counts]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, n]) => `${n} ${name}`)
            .join(', ') || 'nothing';
    const read = Object.entries(reads).filter(([k]) => !DRIFTING_READS.test(k));
    // a level read moves only on a level-up: its skill's XP is progress towards it
    const xp = read.flatMap(([k]) => {
        const skill = /^level\('(.+)'\)$/.exec(k)?.[1];
        return skill === undefined ? [] : [findSkill(v.state, skill)?.experience ?? 0];
    });
    const said = read.map(([k, value]) => `${k} = ${JSON.stringify(value)}`).join(', ');
    const source = until.toString().replace(/\s+/g, ' ');
    return {
        state: JSON.stringify([holds, read, xp]),
        detail: `unmet: ${source}${said ? ` (${said})` : ''}; holds ${holds}`,
    };
}

/** A repeated-out record's RESULT reason, `sig` the failure as said. */
const repeatReason = (rec: LegFailure, sig: string) =>
    `leg ${rec.leg} failed ${
        rec.waitsUsed
            ? 'for a shelf that stayed sold out, its waits used up'
            : rec.count >= REPEAT_FAILURES
              ? `the same way ${rec.count} times in a row`
              : rec.phase === UNTIL_UNMET
                ? `the same way ${rec.progressedRuns} times in a row, the pack or what its until reads changing each time`
                : `the same way ${rec.progressedRuns} times in a row, gaining XP each time`
    } (${sig}); ${rec.refusedTill === undefined ? '' : `played again after ${new Date(rec.refusedTill).toISOString()}, or `}fix the plan or task and rerun, or pass --retry`;

export const RESUME = 'rerun the same command';
/** A `--go-on` route ends at this many failed legs with none done between: the bot is likelier at fault than they are. */
const FAILED_IN_A_ROW = 3;
/** How often a `--go-on` process runs one leg: the first run and one retry. */
const GO_ON_TRIES = 2;
/**
 * The stop code of a `--go-on` route that deaths ended: ROUTE_DEATHS of them since somebody looked, or fewer and no leg
 * left that they do not hold back.
 */
export const DEATHS_CODE = 'deaths';
/** The stop code of a `--go-on` route ended by FAILED_IN_A_ROW with legs still to play. */
export const FAILED_IN_A_ROW_CODE = 'failed-in-a-row';
/** The stop code of a `--go-on` route ended because the client stopped or left. */
export const CLIENT_GONE_CODE = 'client-gone';
/** The stop code of a leg that could not buy as the server did not say what earlier purchases saved: no fault of the leg. */
export const STATUS_IN_DOUBT_CODE = 'status-in-doubt';
/** The stops only the server can end, by an answer it does not give now: a new start is worth little for a while. */
export const NO_ANSWER_CODES: readonly string[] = [STATUS_IN_DOUBT_CODE, 'ironman-not-live' satisfies RouteStopKind];
/** What a run says that found no way from where the bot stood: the walk's `no-path` and `no-connector`, and no bank to walk to. */
const NO_WAY = /\bNo path to \(|\bNo connector from level /;
/** Of those the one that is the leg's own fault, a wrong target: no path leads to it from anywhere. */
const BLOCKED = 'destination tile is blocked';
const noWay = (reason: string) =>
    (NO_WAY.test(reason) && !reason.includes(BLOCKED)) || reason.includes(NO_BANK_REACHED);
/** How far a run that found none may have moved the bot: one that got further away than that found a way, and failed on it. */
const SAME_PLACE = 16;
/**
 * How long such a run may have taken, preps apart. Of the recorded ones with no phase done, those that found none at once took 1 to 61
 * ticks, on Entrana 1 to 5; from 103 on they had walked or waited. A long one that costs no failure is asked again in every
 * process, and passes for work done in the supervisor's eyes, which then never pauses.
 */
const NO_WAY_TICKS = 100;
const clientGone = (reason: string) => !needsEpilogue({ status: 'failed', reason }, true);
/** The resume of a `--go-on` route with nothing left to play. */
export const PUT_OFF_RESUME = 'fix the legs named (a changed plan is tried again), then rerun the same command';
/** The resume of a stop on an unread bank: the same command from where the bot stands would stop the same way. */
export const BANK_RESUME = 'move the bot within reach of a bank, then rerun';

/**
 * `bank` moved on by a run's bankDelta (its bank as last seen open less as first seen open), with the items that went
 * below 0: the record lacked what the run took out, so it was wrong before the run.
 */
function withDelta(
    bank: ReadonlyMap<string, number>,
    delta: Record<string, number>,
): { bank: ReadonlyMap<string, number>; negative: string[] } {
    const next = new Map(bank);
    const negative: string[] = [];
    for (const [item, d] of Object.entries(delta)) {
        const n = (next.get(item) ?? 0) + d;
        if (n < 0) negative.push(`${item} ${n}`);
        if (n > 0) next.set(item, n);
        else next.delete(item);
    }
    return { bank: next, negative };
}

/** A state read failed on the route's normal path (the client is gone): the route ends `failed` with its rows. */
class StateReadFailed extends Error {
    override name = 'StateReadFailed';
}

const skippedRow = (spec: LegSpec, reason: string): RouteLegRow => ({
    leg: spec.name,
    plan: legTarget(spec),
    status: 'skipped',
    ticks: 0,
    ticksIdle: 0,
    runId: null,
    logFile: null,
    reason,
    xpGained: {},
    timeShare: null,
});
const ranRow = (name: string, spec: LegSpec, r: LegResult, ticks: number): RouteLegRow => ({
    leg: name,
    plan: legTarget(spec),
    status: r.status,
    ticks,
    ticksIdle: 0,
    runId: r.runId,
    logFile: r.logFile,
    reason: r.reason,
    xpGained: r.xpGained,
    timeShare: r.timeShare ?? null,
    ...(r.ran && { ran: r.ran }),
    ...(r.floorCheck && { floorCheck: r.floorCheck }),
    ...(r.code !== undefined && { code: r.code }),
    ...(r.stateAgeP95 !== undefined && { stateAgeP95: r.stateAgeP95 }),
});
/** A run's row name: the leg's, `<leg>/<prep>` for a prep. */
export const rowName = (run: Pick<LegRun, 'leg' | 'prepFor'>) =>
    run.prepFor ? `${run.prepFor}/${run.leg.name}` : run.leg.name;
/** Whether the run ended on one of the stops it was given (a cap), not on its own end. */
const capped = (lr: LegRun, r: PlanResult) => lr.stops.some(c => r.reason === `reached ${describeStop(c)}`);
const tileOf = (s: BotWorldState) => `${s.player?.worldX},${s.player?.worldZ}`;
const failKind = (s: RouteStatus): RouteStopKind => (s === 'stopped' ? 'cap' : s === 'stuck' ? 'stuck' : 'failed');
const failReason = (r: PlanResult) => (r.code ? `${r.code}: ${r.reason}` : r.reason);
const prepGap = (code: PlanResult['code']) => PREP_END_CODES.find(c => c === code);
/** Where a failed plan failed, for its LegFailure: its prep gap's code, the phase it names, else its last phase run's. */
const failedPhase = (r: PlanResult) => prepGap(r.code) ?? r.failedPhase ?? r.recent.at(-1)?.phase ?? 'plan';

/** The plan ended in a dead end the leg goes on after. */
const passes = (leg: Leg, r: PlanResult) => r.deadEnd !== undefined && !!leg.deadEnds?.includes(r.deadEnd);

/** A plan's ran-out end as the route takes it when the leg goes on, for `why`: done, under no code. */
function legDone(r: PlanResult, why: string): PlanResult {
    const done: PlanResult = { ...r, status: 'done', reason: `${r.reason}; ${why}` };
    delete done.code;
    delete done.ranOut;
    return done;
}

/** Why the bank stays unread in a run with no way to open it. */
const NO_OPEN = 'this run cannot open it';

/** More of any item than a bank holds: the full side of decide's probe. */
const EVERYTHING = 1e9;

/**
 * A predicate's answer on a view. With the bank unread it is asked about an empty bank and about one holding
 * EVERYTHING: the answer when both agree, else undefined, as it hangs on what the bank holds.
 */
function decide(p: Predicate, view: PlanView): boolean | undefined {
    if (view.bank('') !== undefined) return !!p(view);
    const empty = !!p({ ...view, bank: () => 0 });
    return empty === !!p({ ...view, bank: () => EVERYTHING }) ? empty : undefined;
}

/** decide, with a throw also undefined. */
function known(p: Predicate, view: PlanView): boolean | undefined {
    try {
        return decide(p, view);
    } catch {
        return undefined;
    }
}

/** The leg a rerun is refused at, and the records (its own, its preps') that block it. */
export interface RepeatBlock {
    leg: string;
    rows: { row: string; rec: LegFailure }[];
}

/**
 * Whether a run starting now would be refused `repeat-failure`: the leg that would run, or a prep of it that would,
 * repeated out (REPEAT_FAILURES, or PROGRESS_CEILING with XP gained) and `fingerprintOf` still matches its record. Pure, so the CLI
 * calls it before the route's first bank open as well as runRoute after. With the view's bank unread an `until` that
 * hangs on it is unknown: a blocked leg's is taken as unmet (it was unmet at its last failures), an unblocked one's
 * ends the search (runRoute decides once the bank is read). A leg whose `requires` are unmet is not refused here: its
 * `requires-unmet` says more.
 */
export function repeatFailureBlock(
    route: RouteDef,
    view: PlanView,
    o: {
        from?: string;
        records: Readonly<Record<string, LegFailure>>;
        fingerprintOf(spec: LegSpec, row: string): string;
        /** The wall clock (default: now). */
        now?: number;
    },
): RepeatBlock | null {
    const now = o.now ?? Date.now();
    // an unknown --from is nextLeg's error to report
    if (o.from !== undefined && !route.legs.some(l => l.name === o.from)) return null;
    // from where the run would start: a leg passed over mid-way is neither run nor judged
    for (const leg of nextLeg(route.legs, view, o.from).pending) {
        if (leg.skip !== undefined) continue;
        const met = known(untilOf(route.legs, leg), view);
        if (met) continue;
        const rows = [
            ...(leg.prep ?? [])
                .filter(p => known(p.until, view) !== true)
                .map(p => ({ spec: p as LegSpec, row: `${leg.name}/${p.name}` })),
            { spec: leg as LegSpec, row: leg.name },
        ].flatMap(({ spec, row }) => {
            const rec = o.records[row];
            return blocks(rec, o.fingerprintOf(spec, row), now, view) ? [{ row, rec }] : [];
        });
        if (!rows.length) return null;
        if (Object.values(leg.requires ?? {}).some(p => known(p, view) === false)) return null;
        return { leg: leg.name, rows };
    }
    return null;
}

/** A `repeat-failure` refusal's reason: the first blocking record. */
export const repeatBlockReason = (b: RepeatBlock): string => repeatReason(b.rows[0]!.rec, signature(b.rows[0]!.rec));

/**
 * The RESULT of a route refused `repeat-failure` before it started (the CLI's check before the bank open): no leg run,
 * no row, as runRoute's own refusal.
 */
export function repeatRefusal(route: RouteDef, bot: string, block: RepeatBlock, rate?: TickRate): RouteResult {
    return {
        task: `route:${route.name}`,
        status: 'failed',
        bot,
        ...tickRateFields(rate),
        stop: { kind: 'repeat-failure', leg: block.leg, reason: repeatBlockReason(block), resume: REPEAT_RESUME },
        legs: [],
        ticks: 0,
        idleTicksBetweenLegs: 0,
        watchdog: [],
    };
}

/** The RESULT of a route refused for how it would be played (lib/client-settings.ts): no leg run. */
export function startRefusal(
    kind: 'client-settings' | 'gateway',
    route: RouteDef,
    bot: string,
    reason: string,
    rate?: TickRate,
): RouteResult {
    return {
        task: `route:${route.name}`,
        status: 'failed',
        bot,
        ...tickRateFields(rate),
        stop: { kind, leg: null, reason, resume: RESUME },
        legs: [],
        ticks: 0,
        idleTicksBetweenLegs: 0,
        watchdog: [],
    };
}

/** The route's `--until` as it applies to a leg starting now, or the reason one is already reached. */
function legStops(
    stops: StopCondition[],
    s: BotWorldState,
    xpBefore: Record<string, number>,
    elapsed: number,
): StopCondition[] | string {
    const hit = checkStops(stops, s, xpBefore, 0, elapsed);
    if (hit) return hit;
    return stops.map(c => {
        if (c.kind === 'ticks') return { ...c, ticks: c.ticks - elapsed };
        if (c.kind === 'xp') {
            const k = findSkill(s, c.skill);
            return { ...c, amount: c.amount - (k ? skillXpGained(k, xpBefore) : 0) };
        }
        return c;
    });
}

/**
 * Runs the route's pending legs in order and adds them up. Each leg: its `requires` (an unmet one stops the route
 * before anything acts), its preps whose `until` is unmet, then its plan; a leg whose `until` holds afterwards hands
 * over to the next. Any other end stops the route: a failed leg is never skipped (with `goOn`, it is put off).
 */
export async function runRoute(route: RouteDef, deps: RouteDeps): Promise<RouteResult> {
    if (deps.stops.some(c => c.kind === 'minutes'))
        throw new Error('route stops are game time: use ticks:<n>, not minutes');
    let bank: ReadonlyMap<string, number> | null = deps.bank ?? null;
    /** An epilogue moved things in or out of the bank, outside any run's bankDelta: no later leg is handed the record. */
    let bankStale = false;
    /** The tick of the last state read: what the kill path counts to when it cannot read one itself. */
    let lastSeen = 0;
    const readState = () => {
        let s: BotWorldState;
        try {
            s = deps.readState();
        } catch (e) {
            throw new StateReadFailed(errMessage(e), { cause: e });
        }
        lastSeen = s.tick;
        return s;
    };
    /** The purse of the leg being played (pursePlanned), as its start had it. */
    let purse: PlanView['purse'] = { need: 0, keep: 0 };
    const readView = () => routeView(readState(), bank, purse, deps.keptCounts?.());
    const first = readView();
    const startTick = first.state.tick;
    const xpBefore = Object.fromEntries(first.state.skills.map(k => [k.name, k.experience]));
    const rows: RouteLegRow[] = [];
    const watchdog: string[] = [];
    const warnings: string[] = [];
    if (deps.bankUnread !== undefined) warnings.push(`bank not read before the route: ${deps.bankUnread}`);
    let lastTick = startTick;
    let idle = 0;
    /** Where the previous run ended; null before the first. */
    let lastEnd: number | null = null;
    /** Where the run in progress started. */
    let runStart = startTick;

    const result = (
        kind: RouteStopKind,
        status: RouteStatus,
        leg: string | null,
        reason: string,
        code?: string,
        resume: string = kind === 'repeat-failure' ? REPEAT_RESUME : RESUME,
    ): RouteResult => ({
        task: `route:${route.name}`,
        status,
        bot: deps.bot,
        ...tickRateFields(deps),
        stop: {
            kind,
            leg,
            reason,
            ...(code !== undefined && { code }),
            resume,
        },
        legs: [...rows],
        ticks: lastTick - startTick,
        idleTicksBetweenLegs: idle,
        watchdog: [...watchdog],
        ...heldUp(),
        ...(warnings.length > 0 && { warnings: [...warnings] }),
        ...digestOf(kind),
    });
    /** The legs put off (RouteDeps.goOn), each with the count of legs done when it was; and those left to play. */
    const off = new Map<Leg, { said: PutOffLeg; at: number }>();
    const open: Leg[] = [];
    function heldUp(): Pick<RouteResult, 'putOff' | 'waiting'> {
        if (!off.size) return {};
        let waiting: NonNullable<RouteResult['waiting']> = [];
        try {
            waiting = open.flatMap(l => {
                const w = off.has(l) ? null : waitingFor(l);
                return w ? [{ leg: l.name, ...w }] : [];
            });
        } catch {
            // the state cannot be read: a RESULT without who waits beats none
        }
        return {
            putOff: [...off.values()].map(p => p.said),
            ...(waiting.length > 0 && { waiting }),
        };
    }
    const legSources: LegSources = {
        plan: spec => ownPlan(spec),
        ...(deps.goOn?.source && { source: deps.goOn.source }),
    };
    const waits = new Map<string, string | null>();
    /** The leg that does the rest of `leg` after a dead end (Leg.standIn), where this route has it. */
    /** Whether a leg's `until` holds, with the purse it would be played with; undefined when that is not known. */
    const isMet = (leg: Leg, view = readView()) => known(untilOf(pending, leg), view);
    const standInOf = (leg: Leg) => route.legs.find(l => l.name === leg.standIn);
    /** The first leg before `leg` still to be played, and not `besides`, that it may need something of, and what. */
    function waitingFor(leg: Leg, besides?: ReadonlySet<Leg>): { for: string; why: string } | null {
        let now: Holdings | undefined;
        for (const earlier of open) {
            if (earlier === leg) return null;
            // a placeholder is never played, so nothing is got from it to wait for
            if (earlier.skip !== undefined || besides?.has(earlier)) continue;
            if (isMet(earlier)) continue;
            const key = `${leg.name}\0${earlier.name}`;
            let why = waits.get(key);
            if (why === undefined) {
                why = waitsFor(leg, earlier, legSources);
                waits.set(key, why);
            }
            // what is needed at all is read once; whether it is there by now, each time
            if (why !== null) {
                now ??= holdings(open, leg, readView());
                why = waitsFor(leg, earlier, legSources, now);
            }
            if (why !== null) return { for: earlier.name, why };
        }
        return null;
    }
    /** A stall's digest (lib/stall-digest.ts) from the state as it stands; none when it cannot be read. */
    function digestOf(kind: RouteStopKind): { digest?: StallDigest } {
        if (!(DIGEST_STOP_KINDS as readonly string[]).includes(kind)) return {};
        try {
            return { digest: stallDigest(deps.readState()) };
        } catch {
            return {};
        }
    }

    deps.onKillable?.((reason, current) => {
        const r = result('killed', 'stopped', current ? (current.run.prepFor ?? current.run.leg.name) : null, reason);
        if (current) {
            // the signal path must print a RESULT whatever the client's state: fall back on the last tick read
            let now = lastSeen;
            try {
                now = Math.max(now, deps.readState().tick);
            } catch {
                // keep the last tick read
            }
            r.legs.push(ranRow(rowName(current.run), current.run.leg, current.result, Math.max(0, now - runStart)));
            r.ticks = Math.max(r.ticks, now - startTick);
        }
        return r;
    });

    /** Whether a status write has failed: the first failure is warned, the rest would only repeat it. */
    let statusFailed = false;
    const writeStatus = async (update: RouteStatusUpdate) => {
        if (!deps.writeStatus) return;
        try {
            await deps.writeStatus(update);
        } catch (e) {
            if (!statusFailed) warnings.push(`${update.legName}: route status not written: ${errMessage(e)}`);
            statusFailed = true;
        }
    };
    /** A spec's own plan, as the route builds it. */
    function ownPlan(spec: LegSpec): PlanDef {
        return spec.task ? taskLegPlan(spec) : deps.plan(spec);
    }

    const ledger = deps.failures;
    /** This process's view of the ledger: as read at the start, then as this route wrote it. */
    const records = new Map(Object.entries(ledger?.records ?? {}));
    if (ledger?.readWarning) warnings.push(`route failures not read: ${ledger.readWarning}`);
    const wallNow = () => deps.wallNow?.() ?? Date.now();
    const fingerprintOf = (spec: LegSpec, row: string): string => {
        try {
            return deps.fingerprintOf?.(spec) ?? '';
        } catch (e) {
            warnings.push(`${row}: plan fingerprint not taken: ${errMessage(e)}`);
            return '';
        }
    };
    /** The leg just played ended for want of a gain and has had no new login for it (LegFailure.relogged). */
    let relogs = false;
    /** Whether a ledger write has failed: the first failure is warned, the rest would only repeat it. */
    let ledgerFailed = false;
    const setRecord = async (row: string, rec: LegFailure | null) => {
        if (rec) records.set(row, rec);
        else records.delete(row);
        if (!ledger) return;
        try {
            await ledger.set(row, rec);
        } catch (e) {
            if (!ledgerFailed) warnings.push(`${row}: route failures not written: ${errMessage(e)}`);
            ledgerFailed = true;
        }
    };
    /** LegFailure.refusedTill of a failure of `r`. */
    const lapseOf = (r: PlanResult): number | undefined =>
        deps.goOn && r.soldOut?.length ? wallNow() + LEFT_MS : undefined;
    const legNamed = (name: string) => route.legs.find(l => l.name === name)!;
    /** Whether the leg `lr` is or prepares has had its one new login (LegFailure.relogged), with its plan as it is now. */
    const loginSpent = (lr: LegRun): boolean => {
        const leg = lr.prepFor === undefined ? lr.leg : legNamed(lr.prepFor);
        const rec = records.get(leg.name);
        return rec?.relogged === true && rec.planFingerprint === fingerprintOf(leg, leg.name);
    };
    /** Notes on the leg's own row the login that its prep asked for: the prep's row goes when it is done. */
    const spendLogin = async (leg: string, lastRunId: string) => {
        const none = { leg, phase: 'plan', reason: 'none yet', count: 0, lastRunId };
        const planFingerprint = fingerprintOf(legNamed(leg), leg);
        await setRecord(leg, { ...none, ...records.get(leg), planFingerprint, relogged: true });
    };
    /**
     * Records a run's end in the ledger and returns the failure record it leaves (null for none). A `done` run clears
     * its row. A failed, stuck or error run of the same signature and plan as the record adds 1 to `count`, or when it
     * gained XP sets `count` to 1 and adds 1 to `progressedRuns`; any other failure starts a record. One without a gain for
     * too long, after its new login, has repeated out at once. A kill, or a cap
     * the plan did not end `done`, is no failure: the record stays as it was. `waitsUsed`: LegFailure's.
     */
    const noteEnd = async (lr: LegRun, r: PlanResult, waitsUsed: boolean): Promise<LegFailure | null> => {
        const row = rowName(lr);
        if (r.status === 'done') {
            if (records.has(row)) await setRecord(row, null);
            return null;
        }
        if (deps.killed?.() || capped(lr, r)) return null;
        const phase = failedPhase(r);
        const reason = failureReason(r.reason);
        const planFingerprint = fingerprintOf(lr.leg, row);
        const refusedOn =
            r.deadEnd !== undefined && (r.code === 'plan-requires' || lr.leg.name === WAY_OUT_PREP_NAME)
                ? refusalState(readView())
                : undefined;
        const prev = records.get(row);
        const spent = loginSpent(lr);
        // what held it up (a crowd, a trap) may be gone by then, and nobody be there to look
        const refusedTill = lapseOf(r) ?? (deps.goOn && r.code === NO_GAIN_CODE ? wallNow() + LEFT_MS : undefined);
        const same =
            prev !== undefined &&
            prev.refusedOn === refusedOn &&
            prev.phase === phase &&
            prev.reason === reason &&
            // once over a shelf and once not are two failures, and only the first kind lapses
            (prev.refusedTill === undefined) === (refusedTill === undefined) &&
            prev.planFingerprint === planFingerprint;
        // a run that gained XP made progress: not the unproductive loop the cap is for
        const progressed = Object.values(r.xpGained).some(xp => xp > 0);
        // after its new login it is put off, whatever it gained: here, as a run that logged the bot out never reaches putOff
        const again = same && !progressed ? prev.count + 1 : 1;
        const count = r.code !== NO_GAIN_CODE ? again : spent ? REPEAT_FAILURES : 1;
        relogs = r.code === NO_GAIN_CODE && !spent;
        const progressedRuns = (same ? (prev.progressedRuns ?? 0) : 0) + (progressed ? 1 : 0);
        const rec: LegFailure = {
            leg: row,
            phase,
            reason,
            count,
            progressedRuns,
            ...(waitsUsed && { waitsUsed }),
            ...((relogs || spent) && !lr.prepFor && { relogged: true as const }),
            ...(refusedTill !== undefined && { refusedTill }),
            ...(refusedOn !== undefined && { refusedOn }),
            planFingerprint,
            lastRunId: r.runId,
        };
        await setRecord(row, rec);
        if (relogs && lr.prepFor) await spendLogin(lr.prepFor, r.runId);
        return rec;
    };
    /**
     * Records a prep that ended `done` with its `until` unmet (noteEnd cleared its row as done: `prev` is the record from
     * before the run). The same end with the pack and the `until`'s reads as they were counts as noteEnd's repeat; a
     * change in them is progress.
     */
    const noteUnmet = async (lr: LegRun, r: PlanResult, prev: LegFailure | undefined, v: PlanView) => {
        const row = rowName(lr);
        const planFingerprint = fingerprintOf(lr.leg, row);
        const refusedTill = lapseOf(r);
        const unmet = unmetUntil((lr.leg as PrepLeg).until, v);
        const same =
            prev?.phase === UNTIL_UNMET &&
            prev.planFingerprint === planFingerprint &&
            (prev.refusedTill === undefined) === (refusedTill === undefined)
                ? prev
                : undefined;
        const progressed = same !== undefined && same.unmet?.state !== unmet.state;
        const rec: LegFailure = {
            leg: row,
            phase: UNTIL_UNMET,
            reason: 'ended with its until unmet',
            unmet,
            count: same && !progressed ? same.count + 1 : 1,
            progressedRuns: (same?.progressedRuns ?? 0) + (progressed ? 1 : 0),
            ...(refusedTill !== undefined && { refusedTill }),
            planFingerprint,
            lastRunId: r.runId,
        };
        if (deps.ironman?.unanswered()) return { ...rec, count: 1, progressedRuns: 0 };
        await setRecord(row, rec);
        return rec;
    };
    /** The stop for a failed run whose record (noteEnd) has repeated out, else null. `unjudged` ends its reason. */
    const repeated = (lr: LegRun, r: PlanResult, rec: LegFailure | null, unjudged = ''): RouteResult | null =>
        rec && repeatsOut(rec)
            ? result(
                  'repeat-failure',
                  r.status,
                  lr.prepFor ?? lr.leg.name,
                  `${repeatReason(rec, `${failedPhase(r)}: ${r.reason}`)}${unjudged}`,
                  r.code,
              )
            : null;

    /**
     * The wait a run is to have for a shelf others emptied, counted; `used up` where it has had them all
     * (LegFailure.waitsUsed), null where none is due. One is when it ended short of its goal by the plan's own end, with
     * something sold out and not `enough` for the leg. Not in the Wilderness, nor in the middle of a quest but at the counter itself: nothing is played out there.
     */
    function restockWait(
        lr: LegRun,
        r: PlanResult,
        v: PlanView,
        leg: Leg,
    ): { ms: number; why: string } | 'used up' | null {
        const book = deps.goOn?.restocks;
        if (!book) return null;
        const row = rowName(lr);
        if (known(lr.leg.until, v) === true) {
            book.done(row);
            return null;
        }
        const { enough, waitFor, waits: limit } = lr.leg as Leg;
        const lacks = r.soldOut ?? [];
        book.looked(row, lacks);
        if (!lacks.length || capped(lr, r)) return null;
        // An `until` that hangs on a bank not read counts as unmet for a run that failed: behind a paid door no process
        // reads it, and the waits must end. One that ended done has the bank read next.
        if (r.status === 'done' && known(lr.leg.until, v) !== false) return null;
        const settled = enough && known(enough, v) === true && (!waitFor || known(waitFor, v) !== false);
        if (settled || (midQuest(leg, v) && !r.atCounter)) return null;
        if (standsInWilderness(v.state) || deps.killed?.()) return null;
        const nth = book.wait(row, { leg: leg.name, lacks, ...(r.bought && { bought: r.bought }) }, limit);
        // a lack from an earlier phase is not what it ended at; a wait that could not be written down is not used up
        if (nth === null) return r.atCounter && !book.left(row, limit) ? 'used up' : null;
        const ms = refillMs(lacks, tickRateFields(deps).tickMs ?? BASE_TICK_MS);
        return { ms, why: `sold out: ${lacksText(lacks)}; wait ${nth} of ${limit ?? RESTOCK_TRIES} logged out` };
    }

    /**
     * Runs one leg or prep (of `route.legs[index]`) and records it; returns its result and the view after it.
     * `unjudged`: it ran out of work and its `until` hangs on the unread bank, so it stays failed, and this ends the
     * stop's reason. Nothing is awaited between the run's end and its journal line, a bank open included.
     */
    const run = async (
        lr: LegRun,
        index: number,
    ): Promise<{ r: PlanResult; v: PlanView; failure: LegFailure | null; unjudged: string; restock?: RouteResult }> => {
        const { tick: before, player: from } = readState();
        runStart = before;
        if (lastEnd !== null) idle += Math.max(0, before - lastEnd);
        const name = rowName(lr);
        const status = {
            route: route.name,
            leg: index,
            legName: name,
            startTick: before,
            ...tickRateFields(deps),
        };
        await writeStatus({ ...status, status: 'running', updatedAtTick: before });
        let r = await (lr.prepFor ? deps.runPrep(lr) : deps.runLeg(lr));
        // asked at once, read when the next leg starts: the answer comes while this one is written down
        if (!lr.prepFor) deps.ironman?.ask();
        if (bank && r.bankDelta) {
            const moved = withDelta(bank, r.bankDelta);
            bank = moved.bank;
            if (moved.negative.length)
                warnings.push(
                    `${name}: bank record went below 0 (${moved.negative.join(', ')}): it was wrong before the run`,
                );
        }
        // the run's row and journal line are kept though the state after it cannot be read
        let v: PlanView | null = null;
        let lost: unknown = null;
        try {
            v = readView();
        } catch (e) {
            lost = e;
        }
        lastEnd = lastTick = v ? v.state.tick : before;
        // A plan with an `until` of its own that ran out of work has still done the leg's when that one holds.
        const met = v && r.ranOut ? known(lr.leg.until, v) : false;
        const unjudged =
            met === undefined && bank === null && r.status !== 'done'
                ? `; bank not read (${unreadWhy ?? NO_OPEN}): could not judge the until`
                : '';
        const { enough } = lr.leg as Leg;
        const due = v && restockWait(lr, r, v, route.legs[index]!);
        const refill = due === 'used up' ? null : due;
        if (refill) r = { ...legDone(r, refill.why), status: 'failed' };
        else if (met) r = legDone(r, "the leg's until holds");
        else if (passes(lr.leg, r)) r = legDone(r, 'the leg goes on after it');
        // a shop that sold short can leave its plan with nothing left to try
        else if (v && r.ranOut && enough && known(enough, v)) r = legDone(r, "the leg's enough holds");
        const row = ranRow(name, lr.leg, r, Math.max(0, lastEnd - before));
        const goalMet = r.status === 'done' && v ? known(lr.leg.until, v) : undefined;
        if (goalMet !== undefined) row.goalMet = goalMet;
        rows.push(row);
        for (const w of r.watchdog ?? []) watchdog.push(`${row.leg}: ${w}`);
        try {
            await deps.appendJournal(row, r);
        } catch (e) {
            warnings.push(`${row.leg}: journal line not written: ${errMessage(e)}`);
        }
        // `--go-on`: the client's silence is no failure of the leg, and two bad lines are not a repeat
        const { waits: limit, wants } = lr.leg as Leg;
        const forWant =
            (limit !== undefined && !!r.soldOut?.length) || (r.deadEnd !== undefined && wants?.includes(r.deadEnd));
        const to = v?.state.player;
        // nothing was done, and the bot stands where it stood: the place is at fault, and the leg may be sound
        misplaced =
            r.status !== 'done' &&
            noWay(r.reason) &&
            lastEnd - before <= NO_WAY_TICKS &&
            !r.phases.some(p => p.statuses.done) &&
            !!from &&
            !!to &&
            from.level === to.level &&
            chebyshev({ x: from.worldX, z: from.worldZ }, { x: to.worldX, z: to.worldZ }) <= SAME_PLACE;
        const faultless =
            refill || (deps.goOn && (forWant || misplaced || clientGone(r.reason))) || deps.ironman?.unanswered();
        const failure = r.status !== 'done' && faultless ? null : await noteEnd(lr, r, due === 'used up');
        let fp: Fingerprint | undefined;
        if (v && !lr.prepFor)
            try {
                fp = fingerprint(v, route, index, ownPlan);
            } catch (e) {
                warnings.push(`${name}: fingerprint not taken: ${errMessage(e)}`);
            }
        await writeStatus({
            ...status,
            status: r.status,
            endTick: lastEnd,
            updatedAtTick: lastEnd,
            ...(fp && { fingerprint: fp }),
        });
        if (!v) throw lost;
        if (r.status !== 'done' || deps.underAttack?.()) await deps.epilogue?.(r);
        bankStale ||= r.epilogue?.actions.some(a => BANK_ACTION.test(a)) ?? false;
        // logged out, or still poisoned or under attack
        fatal ||= r.code === 'died' || r.epilogue?.ended === 'died';
        // a prep that got done is no way into the quest
        if (book && isQuest(route.legs[index]!))
            book.did(lr.prepFor ? [] : r.phases.filter(p => p.statuses.done).map(p => p.phase));
        unfit = r.epilogue !== undefined && r.epilogue.ended !== 'safe' && r.epilogue.ended !== 'died';
        const restock =
            refill && result('restock', 'failed', lr.prepFor ?? lr.leg.name, refill.why, RESTOCK_CODE, RESUME);
        return {
            r,
            v,
            failure,
            unjudged,
            ...(restock && { restock: { ...restock, stop: { ...restock.stop, waitMs: refill.ms } } }),
        };
    };
    const { xpRate } = deps;
    /** The leg run with the route's stops as they stand now, or a reached stop's reason. */
    const prepare = (spec: LegSpec, prepFor?: string): LegRun | string => {
        const s = readView().state;
        lastTick = s.tick;
        const routeStops = legStops(deps.stops, s, xpBefore, s.tick - startTick);
        if (typeof routeStops === 'string') return routeStops;
        const eff = effectivePlan(ownPlan(spec), spec);
        const cap = prepFor ? undefined : shadowCap(spec);
        return {
            leg: spec,
            ...(prepFor && { prepFor }),
            def: eff.def,
            stops: [
                ...eff.stops,
                ...routeStops,
                ...(cap ? [cap] : []),
                ...(xpRate ? [{ kind: 'halt' as const, why: () => xpRate.wrong() }] : []),
            ],
            bank: bankStale ? null : bank,
            purse,
            ...((prepFor || pending.slice(pending.indexOf(spec as Leg) + 1).some(l => l.skip === undefined)) &&
                !deps.shadow && { handover: spec.until }),
            ...(deps.goOn?.restocks?.left(rowName({ leg: spec, ...(prepFor && { prepFor }) }), (spec as Leg).waits) && {
                waitsOut: true as const,
            }),
        };
    };
    /** A shadow run's `ticks:` stop for a leg's `shadow: {capTicks}`, else undefined. */
    function shadowCap(spec: LegSpec): StopCondition | undefined {
        const s = deps.shadow ? (spec as Leg).shadow : undefined;
        return typeof s === 'object' ? { kind: 'ticks', ticks: s.capTicks } : undefined;
    }

    const { skipped, pending } = nextLeg(route.legs, first, deps.from);
    // every pending leg's plan builds before any runs: a missing plan or a requires clash refuses the route untouched
    for (const leg of pending.filter(l => l.skip === undefined))
        for (const spec of [leg, ...(leg.prep ?? [])]) effectivePlan(ownPlan(spec), spec);
    const refused = await repeatBlock();
    if (refused) return refused;
    for (const s of skipped) rows.push(skippedRow(s.leg, s.reason));

    /**
     * The leg's boundary save (RouteDeps.saveBefore); a failure is a warning, once, and ends the saves for the rest of
     * the route (a hung engine would cost its fetch timeout at every boundary).
     */
    let saveFailed = false;
    async function saveBefore(leg: string, index: number): Promise<void> {
        if (!deps.saveBefore || saveFailed) return;
        try {
            await deps.saveBefore(leg, index);
        } catch (e) {
            warnings.push(`${leg}: before-leg save not taken: ${errMessage(e)}`);
            saveFailed = true;
        }
    }

    /** Where the bank was last found out of reach, and why. */
    let unreadAt = deps.bankUnread !== undefined ? tileOf(first.state) : null;
    let unreadWhy = deps.bankUnread;
    /** Opens the bank while the record is null, unless from the tile it was refused on; a RouteResult stops the route. */
    async function openBank(leg: string): Promise<RouteResult | null> {
        if (bank || !deps.openBank) return null;
        const s = readState();
        if (tileOf(s) === unreadAt) return null;
        const routeStops = legStops(deps.stops, s, xpBefore, s.tick - startTick);
        if (typeof routeStops === 'string') return result('cap', 'stopped', leg, routeStops);
        const opened = await deps.openBank(routeStops);
        lastTick = readState().tick;
        if ('bank' in opened) bank = opened.bank;
        else if ('unread' in opened) {
            unreadAt = tileOf(readState());
            unreadWhy = opened.unread;
            warnings.push(`${leg}: bank not read: ${opened.unread}`);
        } else return result(failKind(opened.status), opened.status, leg, opened.reason);
        return null;
    }

    /**
     * A route predicate (`what`, of leg `leg`) on the state now. One that hangs on the unread bank has the bank read
     * first, and stops the route when that cannot be done: nothing is run, skipped or ended on a guess.
     */
    async function judge(
        leg: string,
        p: Predicate,
        what: string,
    ): Promise<{ met: boolean; view: PlanView } | { stop: RouteResult }> {
        let view = readView();
        let met = decide(p, view);
        if (met === undefined) {
            const stop = await openBank(leg);
            if (stop) return { stop };
            view = readView();
            met = decide(p, view);
        }
        if (met === undefined && deps.oldBank) {
            met = decide(p, routeView(view.state, deps.oldBank, purse, deps.keptCounts?.()));
            if (met !== undefined) warnings.push(`${what}: judged by an old bank record: ${unreadWhy ?? NO_OPEN}`);
        }
        if (met !== undefined) return { met, view };
        const reason = `bank not read (${unreadWhy ?? NO_OPEN}): cannot judge ${what} without it`;
        return { stop: result('failed', 'failed', leg, reason, undefined, BANK_RESUME) };
    }

    /** The leg being worked on, for a stop the loop cannot attribute otherwise. */
    let current: string | null = null;
    /** The legs (not preps) run so far: a shadow run stops before the second. */
    let legsRun = 0;
    /** The last run left a bot no other leg may start on (`--go-on` ends the route on it). */
    let unfit = false;
    /** The bot died in the last run, or in its epilogue. */
    let fatal = false;
    /** The last run found no way from where the bot stands: no fault of its leg's. */
    let misplaced = false;
    /** The deaths of a `--go-on` route. */
    let book: DeathBook | undefined;
    try {
        const ended = await legs();
        // a client that went, or an error thrown (below), is a crash in the leg for all the RESULT says
        if (ended.stop.code !== CLIENT_GONE_CODE) deps.goOn?.restocks?.said();
        return ended;
    } catch (e) {
        if (!(e instanceof StateReadFailed)) throw e;
        return result('failed', 'failed', current, `state read failed: ${e.message}`);
    }

    /**
     * The `repeat-failure` refusal of a rerun, before anything acts (no row, no journal line): the leg that would run
     * now, or one of its preps that would, repeated out (repeatsOut), and its plan has not
     * changed since. `--retry` resets that record to 0 instead, and the leg runs.
     */
    async function repeatBlock(): Promise<RouteResult | null> {
        const block = repeatFailureBlock(route, first, {
            ...(deps.from !== undefined && { from: deps.from }),
            records: Object.fromEntries(records),
            fingerprintOf,
            now: wallNow(),
        });
        if (!block) return null;
        // with goOn the leg is put off when its turn comes
        if (!deps.retry)
            return deps.goOn ? null : result('repeat-failure', 'failed', block.leg, repeatBlockReason(block));
        for (const { row, rec } of block.rows) {
            const { waitsUsed: _, refusedTill: __, ...rest } = rec;
            await setRecord(row, { ...rest, count: 0, progressedRuns: 0 });
        }
        return null;
    }

    /** Plays one leg (playToEnd); an XP rate found wrong in it, or a purchase too risky, ends the route however it ended. */
    async function playLeg(leg: Leg): Promise<RouteResult | null> {
        deps.ironman?.legStarts();
        const stop = await playToEnd(leg);
        if (stop && (stop.stop.kind === 'killed' || stop.stop.kind === 'ironman-lost')) return stop;
        const risk = deps.ironman?.atRisk();
        if (risk) return result('ironman-at-risk', 'failed', leg.name, risk, 'ironman-at-risk');
        const wrong = xpRate?.wrong();
        if (wrong) return result('xp-rate', 'failed', leg.name, wrong, 'xp-rate');
        const unanswered = stop && stop.stop.kind !== 'cap' && stop.stop.code !== 'died' && deps.ironman?.unanswered();
        return unanswered ? { ...stop, stop: { ...stop.stop, code: STATUS_IN_DOUBT_CODE } } : stop;
    }

    /** Plays one leg, its preps first; null once it is done (or left out), else the stop it ends in. */
    async function playToEnd(leg: Leg): Promise<RouteResult | null> {
        const index = route.legs.indexOf(leg);
        current = leg.name;
        if (leg.skip !== undefined) {
            rows.push(skippedRow(leg, leg.skip));
            return null;
        }
        if (deps.shadow && leg.shadow === 'skip') {
            rows.push(skippedRow(leg, SHADOW_SKIP));
            return null;
        }
        const { ifBare } = leg;
        if (
            ifBare &&
            deps.from !== leg.name &&
            !deps.goOn?.restocks?.isBare(ifBare.at, ifBare.item) &&
            !(ifBare.begun && known(ifBare.begun, readView()) === true)
        ) {
            rows.push(skippedRow(leg, `${ifBare.at} did not find ${ifBare.item} sold out for good`));
            return null;
        }
        if (deps.killed?.()) return result('killed', 'stopped', leg.name, 'killed');
        const lost = await statusLost(leg.name);
        if (lost) return lost;
        // the record is handed to the leg's plan too, so a leg that reads the bank has it opened even when decided
        if (legReadsBank(leg)) {
            const noBank = await openBank(leg.name);
            if (noBank) return noBank;
        }
        const untilWhat = `leg "${leg.name}" until`;
        const start = await judge(leg.name, untilOf(pending, leg), untilWhat);
        if ('stop' in start) return start.stop;
        lastTick = start.view.state.tick;
        if (start.met) {
            rows.push(skippedRow(leg, UNTIL_MET));
            return null;
        }
        purse = { ...pursePlanned(pending, leg, start.view), ahead: coinsAhead(pending, leg, start.view) };
        // one leg per shadow run: stopped where the next would start, so the driver decides at the boundary
        if (deps.shadow && legsRun > 0)
            return result('shadow-leg', 'done', leg.name, `shadow: one leg per run, next is ${leg.name}`);
        await saveBefore(leg.name, index);
        if (deps.killed?.()) return result('killed', 'stopped', leg.name, 'killed');
        const unmet: string[] = [];
        for (const [k, p] of Object.entries(leg.requires ?? {})) {
            const gate = await judge(leg.name, p, `leg "${leg.name}" requires "${k}"`);
            if ('stop' in gate) return gate.stop;
            if (!gate.met) unmet.push(k);
        }
        if (unmet.length) return result('requires-unmet', 'failed', leg.name, `requires ${unmet.join(', ')}`);

        for (const prep of leg.prep ?? []) {
            const stop = await playPrep(leg, prep, index);
            if (stop) return stop;
        }

        if (deps.killed?.()) return result('killed', 'stopped', leg.name, 'killed');
        let lr = prepare(leg);
        if (typeof lr === 'string') return result('cap', 'stopped', leg.name, lr);
        let ran = await run(lr, index);
        for (let left = leg.restartsOnDeath ?? 0; left > 0 && ran.r.code === 'died' && !deps.killed?.(); left--) {
            if (book && (book.count >= ROUTE_DEATHS || book.refuses(leg.name))) break;
            // the death may have taken what the leg was for (the ghasts' pouch), or what its preps brought: all asked again
            const still = await judge(leg.name, untilOf(pending, leg), untilWhat);
            if ('stop' in still) return still.stop;
            if (still.met) {
                legsRun++;
                return null;
            }
            for (const prep of leg.prep ?? []) {
                const stop = await playPrep(leg, prep, index);
                if (stop) return stop;
            }
            if (deps.killed?.()) return result('killed', 'stopped', leg.name, 'killed');
            const again = prepare(leg);
            if (typeof again === 'string') break;
            lr = again;
            ran = await run(lr, index);
        }
        const { r, failure, unjudged, restock } = ran;
        legsRun++;
        if (restock) return restock;
        if (r.status !== 'done') {
            const rerun = repeated(lr, r, failure, unjudged);
            if (rerun) return rerun;
            // out of work short of the leg's goal: the same finding as a plan that ended done short of it
            if (!r.ranOut) return result(failKind(r.status), r.status, leg.name, failReason(r), r.code);
            // unjudged: whether the until holds is not known, so it is not called unmet
            const short = `plan ran out of work with the leg's until ${unjudged ? 'unjudged' : 'unmet'}: ${r.reason}${unjudged}`;
            return result('leg-incomplete', r.status, leg.name, short, r.code);
        }
        const end = await judge(leg.name, leg.until, untilWhat);
        if ('stop' in end) return end.stop;
        if (end.met || passes(leg, r)) return null;
        if (leg.enough && r.status === 'done') {
            const part = await judge(leg.name, leg.enough, `leg "${leg.name}" enough`);
            if ('stop' in part) return part.stop;
            if (part.met) return null;
        }
        const cap = shadowCap(leg);
        if (cap && r.reason === `reached ${describeStop(cap)}`)
            return result('shadow-cap', 'stopped', leg.name, `shadow cap: ${r.reason}`);
        if (capped(lr, r)) return result('cap', 'stopped', leg.name, r.reason);
        return result('leg-incomplete', 'failed', leg.name, `plan ended done with the leg's until unmet: ${r.reason}`);
    }

    /** Runs one prep of `leg` unless its `until` holds; null once it does, else the stop it ends in. */
    async function playPrep(leg: Leg, prep: PrepLeg, index: number): Promise<RouteResult | null> {
        const untilPrep = `leg "${leg.name}" prep "${prep.name}" until`;
        const before = await judge(leg.name, prep.until, untilPrep);
        if ('stop' in before) return before.stop;
        if (before.met) {
            const row = `${leg.name}/${prep.name}`;
            if (records.get(row)?.phase === UNTIL_UNMET) await setRecord(row, null);
            return null;
        }
        if (deps.killed?.()) return result('killed', 'stopped', leg.name, 'killed');
        const lr = prepare(prep, leg.name);
        if (typeof lr === 'string') return result('cap', 'stopped', leg.name, lr);
        const prev = records.get(rowName(lr));
        const { r, failure, unjudged, restock } = await run(lr, index);
        if (restock) return restock;
        const what = `prep "${prep.name}"`;
        // out of work short of its until is the same finding as done short of it, unless the until is unjudged
        if (r.status !== 'done' && (!(r.ranOut && !unjudged) || failure?.waitsUsed))
            return (
                repeated(lr, r, failure, unjudged) ??
                result('prep-failed', r.status, leg.name, `${what}: ${failReason(r)}${unjudged}`, r.code)
            );
        const end = await judge(leg.name, prep.until, untilPrep);
        if ('stop' in end) return end.stop;
        if (!end.met) {
            if (capped(lr, r)) {
                // a cap is no failure: the record stays as it was (noteEnd cleared it as done)
                if (prev) await setRecord(rowName(lr), prev);
                return result('cap', 'stopped', leg.name, `${what}: ${r.reason}`);
            }
            const rec = await noteUnmet(lr, r, prev, readView());
            const why = `${r.reason}; ${rec.unmet!.detail}`;
            if (repeatsOut(rec))
                return result('repeat-failure', r.status, leg.name, repeatReason(rec, `${rec.phase}: ${why}`), r.code);
            const ended = r.ranOut ? 'ran out of work' : 'ended done';
            return result(
                'prep-failed',
                r.status === 'done' ? 'failed' : r.status,
                leg.name,
                `${what} ${ended} with its until unmet: ${why}`,
                r.code,
            );
        }
        return null;
    }

    /** The stop for an account that has lost its Iron Man status, else null. */
    async function statusLost(leg: string | null, waitMs?: number): Promise<RouteResult | null> {
        const why = await deps.ironman?.lost(waitMs);
        return why ? result('ironman-lost', 'failed', leg, why, 'ironman-lost') : null;
    }

    async function legs(): Promise<RouteResult> {
        deps.ironman?.ask();
        const lost = await statusLost(null, IRONMAN_START_WAIT_MS);
        if (lost) return lost;
        const notLive = await deps.ironman?.notLive();
        if (notLive) return result('ironman-not-live', 'failed', null, notLive, 'ironman-not-live');
        if (deps.goOn) return playOn(deps.goOn);
        for (const leg of pending) {
            const stop = await playLeg(leg);
            if (stop) return stop;
        }
        return allDone();
    }

    async function allDone(): Promise<RouteResult> {
        const lost = await statusLost(null, IRONMAN_START_WAIT_MS);
        if (lost) return lost;
        current = null;
        lastTick = readView().state.tick;
        return result('complete', 'done', null, 'every leg done or skipped');
    }

    /**
     * `legs` for RouteDeps.goOn: the first leg in order that can be played now; a put-off one only once no other can, and
     * a leg has been done since it failed.
     */
    async function playOn(goOn: NonNullable<RouteDeps['goOn']>): Promise<RouteResult> {
        /** What a leg and its preps run, as one text. */
        const asItIs = (leg: Leg) => [leg, ...(leg.prep ?? [])].map(l => fingerprintOf(l, l.name)).join('|');
        // The process before went past these: until a leg is done they would end where they did, each walk and wait again.
        const behind = (leg: Leg) => {
            if (deps.from !== undefined || leg.skip !== undefined) return false;
            const rest = standInOf(leg);
            if (rest && isMet(rest) === true) return false;
            return !!goOn.restocks?.isLeft(leg.name, asItIs(leg));
        };
        /** The errands made once in this process (Leg.once). */
        const errands = new Set<string>();
        const isMade = (leg: Leg) =>
            deps.from === undefined &&
            leg.skip === undefined &&
            leg.once !== undefined &&
            (errands.has(leg.once.errand) || !!goOn.restocks?.isMade(leg.once.errand));
        const noteMade = ({ once }: Leg) => {
            if (!once) return;
            errands.add(once.errand);
            goOn.restocks?.made(once.errand);
        };
        // what the visit brought is held: it was made, by a process that kept no note of it
        for (const { leg } of skipped) if (leg.once?.made && known(leg.once.made, readView()) === true) noteMade(leg);
        const made = pending.filter(isMade);
        if (made.length) warnings.push(`not played, made once before: ${made.map(l => l.name).join(', ')}`);
        const left = pending.filter(leg => !made.includes(leg) && behind(leg));
        open.push(...pending.filter(leg => !made.includes(leg) && !left.includes(leg)));
        if (left.length)
            warnings.push(
                `not played, left behind by an earlier process, no leg done since or its stand-in still to do: ${left.map(l => l.name).join(', ')}`,
            );
        /** The legs that ran to their end: a put-off one is tried again only when one more has. */
        let done = 0;
        /** The legs that failed with none done since. */
        let inARow = 0;
        let deaths = 0;
        const deathsOf = goOn.deaths ?? memoryDeaths();
        book = deathsOf;
        const tooMany = () => deathsOf.count >= ROUTE_DEATHS;
        /** The legs whose `until` held when they were passed: a death may undo one. */
        const passed = new Set(
            deps.from === undefined ? skipped.map(s => s.leg).filter(l => l.skip === undefined) : [],
        );
        let undo = false;
        /** After a death: puts the legs that it undid back in `open`, in route order, as a new process would find them. */
        const reopen = () => {
            const v = readView();
            undo = false;
            for (const leg of passed) {
                const is = isMet(leg, v);
                // hangs on a bank not read since: asked again
                if (is === undefined) undo = true;
                if (is !== false) continue;
                passed.delete(leg);
                if (!isMade(leg)) open.push(leg);
            }
            open.sort((a, b) => route.legs.indexOf(a) - route.legs.indexOf(b));
        };
        /** The ledger's block on a leg (or a prep of it) that would run now. */
        const blockOn = (leg: Leg) =>
            repeatFailureBlock({ ...route, legs: [leg] }, readView(), {
                records: Object.fromEntries(records),
                fingerprintOf,
                now: wallNow(),
            });
        /** Its rows let it have no retry: the ceiling is reached, or the time they refuse it for is not over. */
        const spent = (leg: Leg) =>
            blockOn(leg)?.rows.some(
                ({ rec }) => rec.refusedTill !== undefined || rec.count + (rec.progressedRuns ?? 0) >= PROGRESS_CEILING,
            ) ?? false;
        /** Why deaths keep a leg from being played, or null. */
        const barred = (leg: Leg): string | null => {
            const v = readView();
            return deathsOf.refuses(leg.name) ?? needsLost(leg, deathsOf.lost, legSources, v);
        };
        const playable = (leg: Leg, besides?: ReadonlySet<Leg>) =>
            leg.skip !== undefined ||
            isMet(leg) === true ||
            (barred(leg) === null && waitingFor(leg, besides) === null);
        /** The leg took process after process down: tried again when no other can be played, so it holds none up. */
        const last = (leg: Leg) => deps.from === undefined && !!goOn.restocks?.isLast(leg.name, asItIs(leg));
        const crashes = (leg: Leg) => goOn.restocks?.crashes(leg.name) ?? 0;
        /** Whether the leg can be played but for those it stands in for, which will not come. */
        const instead = (leg: Leg) =>
            playable(leg, new Set(open.filter(l => l.standIn === leg.name || l.name === leg.insteadOf)));
        // once: a capped leg costs its whole cap again. A death is no fault of the leg's, so it waits for no other to be
        // done first: `barred` counts those.
        const retryable = (leg: Leg) => {
            const was = off.get(leg);
            if (!was || was.said.tries >= GO_ON_TRIES || spent(leg)) return false;
            return was.at !== done || was.said.code === 'died';
        };
        /** Come back for its shelf: before the legs in front of it, which this route has passed already. */
        const resume = [goOn.restocks?.waiting()];
        // Or cut off in it with the process before: nothing says the legs in front of it can be played from there. After a
        // death it takes its turn again, behind those that get back what was lost.
        if (deps.from === undefined && !asAfterDeath(readState())) resume.push(goOn.restocks?.cutOff());
        // a retry comes last: with the same code it mostly fails the same way, and each one costs its walk. Then only a leg
        // is left that stands in for one put off, and then those that go down with their process, in turns: the fewest times first.
        const next = (): Leg | undefined => {
            if (undo) reopen();
            const back = resume
                .splice(0)
                .map(name => open.find(l => l.name === name))
                .find(l => l && l.skip === undefined && !last(l) && !isMet(l) && !barred(l));
            return (
                back ??
                open.find(leg => !off.has(leg) && playable(leg) && !last(leg)) ??
                open.find(leg => retryable(leg) && playable(leg)) ??
                open.find(leg => !off.has(leg) && instead(leg) && !last(leg)) ??
                open.filter(leg => !off.has(leg) && instead(leg)).sort((a, b) => crashes(a) - crashes(b))[0]
            );
        };
        const putOff = (leg: Leg, stop: RouteResult['stop'], ran: boolean) => {
            const said: PutOffLeg = {
                leg: leg.name,
                kind: stop.kind,
                reason: stop.reason,
                ...(stop.code !== undefined && { code: stop.code }),
                tries: (off.get(leg)?.said.tries ?? 0) + (ran ? 1 : 0),
            };
            off.set(leg, { said, at: done });
            goOn.onPutOff?.(said);
        };
        for (let leg = next(); leg && inARow < FAILED_IN_A_ROW && !tooMany(); leg = next()) {
            const why = goOn.reload?.([...off.keys()].flatMap(l => [l, ...(l.prep ?? [])]));
            if (why) return result('reload', 'stopped', leg.name, why);
            if (!off.has(leg)) {
                const block = blockOn(leg);
                if (block) {
                    putOff(
                        leg,
                        { kind: 'repeat-failure', leg: leg.name, reason: repeatBlockReason(block), resume: '' },
                        false,
                    );
                    continue;
                }
            }
            const ranBefore = legsRun;
            unfit = false;
            fatal = false;
            misplaced = false;
            relogs = false;
            const playing = leg;
            if (leg.skip === undefined && isMet(leg) !== true)
                goOn.restocks?.playing(leg.name, asItIs(leg), readState().tick);
            deathsOf.playing(leg.name, () => gains(playing, readView()));
            const stop = await playLeg(leg);
            if (stop?.stop.kind !== 'restock' && stop?.stop.kind !== 'killed') goOn.restocks?.played(leg.name);
            // before anything returns: a leg done after a death, or stopped by a kill, has cost the gear all the same
            if (fatal) {
                deaths++;
                undo = true;
                deathsOf.died(leg.name);
            }
            if (!stop) {
                goOn.restocks?.ended(leg.name);
                open.splice(open.indexOf(leg), 1);
                if (leg.skip === undefined && isMet(leg) === true) passed.add(leg);
                off.delete(leg);
                // with `made`, a leg found done on the bank counts too
                const ran = legsRun > ranBefore;
                const is: Predicate = v => leg.once?.made?.(v, ran) ?? ran;
                if (leg.once && known(is, readView()) === true) {
                    noteMade(leg);
                    for (const other of open.filter(isMade)) open.splice(open.indexOf(other), 1);
                }
                if (legsRun > ranBefore) {
                    done++;
                    inARow = 0;
                    const v = readView();
                    if (isMet(leg, v) !== false) goOn.restocks?.reached();
                    // one that has enough brings a supply, which the leg after it may use up
                    else if (leg.onlySaves || !leg.enough || known(leg.enough, v) !== true)
                        goOn.restocks?.leave(leg.name, asItIs(leg), standInOf(leg)?.name);
                }
                continue;
            }
            // the same leg is played next, once the shelf is full: no other before it
            if (stop.stop.kind === 'restock') {
                goOn.restocks?.ended(leg.name);
                return stop;
            }
            // the route's own end (a kill, its `--until`, the account's status) is no leg's failure
            if (stop.stop.kind === 'killed' || ENDS_FOR_GOOD.includes(stop.stop.kind) || deps.killed?.()) return stop;
            const s = readState();
            if (typeof legStops(deps.stops, s, xpBefore, s.tick - startTick) === 'string') return stop;
            // the supervisor logs the bot in anew and the same leg is played again; not where that cannot be written down
            if (relogs && !fatal && ledger && !ledgerFailed)
                return { ...stop, stop: { ...stop.stop, kind: 'relog', code: NO_GAIN_CODE, resume: RESUME } };
            // no client to play the next leg with (whether or not it is back by now), or a bot logged out, poisoned or
            // under attack: the route ends, and its end looks after the bot
            const gone = clientGone(stop.stop.reason);
            // it ended by itself; cut off by the line it is gone on with
            if (!gone || fatal) goOn.restocks?.ended(leg.name);
            if (gone || unfit) {
                // never `cap`: that says the route reached its own `--until`, and this was one leg's
                const cap = stop.stop.kind === 'cap';
                return {
                    ...stop,
                    ...(cap && { status: 'failed' as const }),
                    ...(deaths && { deaths }),
                    stop: {
                        ...stop.stop,
                        ...(cap && { kind: 'failed' as const }),
                        ...(gone && { code: CLIENT_GONE_CODE }),
                    },
                };
            }
            // the bank could not be read from here, so nothing was run
            misplaced ||= stop.stop.resume === BANK_RESUME && noWay(stop.stop.reason);
            // unmet requires ran nothing, and say nothing of the bot; nor does a server that did not answer
            if (stop.stop.kind !== 'requires-unmet' && stop.stop.code !== STATUS_IN_DOUBT_CODE && !misplaced) inARow++;
            // not from here: no try of it, and tried again as any once a leg has been done
            putOff(leg, fatal ? { ...stop.stop, code: 'died' } : stop.stop, !misplaced);
        }
        const failed = [...off.values()].map(p => p.said);
        const worst = failed[0];
        // a leg barred since an earlier process died in it was not even put off
        const undone = open.filter(l => l.skip === undefined && isMet(l) !== true);
        const without = undone.flatMap(l => {
            const why = barred(l);
            return why ? [{ leg: l.name, why }] : [];
        });
        const over = tooMany() && undone.length > 0;
        if (!worst && !without.length && !over) return allDone();
        current = null;
        lastTick = readView().state.tick;
        const said = failed.map(p => `${p.leg} (${p.kind}: ${p.reason})`).join('; ');
        const held = heldUp().waiting?.map(w => `${w.leg} (${w.why} of ${w.for})`) ?? [];
        const lacking = without.length
            ? `; held back by deaths: ${without.map(w => `${w.leg} (${w.why})`).join(', ')}`
            : '';
        // told apart from nothing left to play: the bot is likelier at fault than the legs
        const more = next() !== undefined;
        // held back by deaths, or waiting for nothing but legs that are: another process would play none either
        const stuck = new Set<Leg>();
        for (const l of undone)
            if (barred(l) !== null || (waitingFor(l) !== null && waitingFor(l, stuck) === null)) stuck.add(l);
        const allStuck = undone.some(l => barred(l) !== null) && stuck.size === undone.length;
        const unanswered = failed.some(p => p.code === STATUS_IN_DOUBT_CODE) ? STATUS_IN_DOUBT_CODE : undefined;
        const early =
            over || (allStuck && !unanswered)
                ? {
                      code: DEATHS_CODE,
                      say: `${deathsOf.count ? `${deathsOf.count} deaths since somebody looked, ` : ''}look at the bot's gear; `,
                  }
                : more && inARow >= FAILED_IN_A_ROW
                  ? {
                        code: FAILED_IN_A_ROW_CODE,
                        say: `${inARow} legs failed with none done between and others could still be played, look at the bot; `,
                    }
                  : null;
        if (!done) goOn.restocks?.idle();
        const ended = result(
            'put-off',
            'failed',
            worst?.leg ?? without[0]?.leg ?? undone[0]!.name,
            `${early?.say ?? ''}not done: ${said || 'nothing put off'}${held.length ? `; waiting: ${held.join(', ')}` : ''}${lacking}`,
            early?.code ?? unanswered ?? worst?.code,
            PUT_OFF_RESUME,
        );
        return { ...ended, ...(deaths && { deaths }) };
    }
}

const PACK_KEYS = new Set(['inv', 'held']);
/** Reads that are all of the pack (`inv`, `held`), and some. */
const packOnly = (ks: string[]) => ks.length > 0 && ks.every(k => PACK_KEYS.has(k));

/**
 * The route's lint, one line per finding, empty for a clean route. `resolve` gives the plan a `plan` or `draft` leg
 * names (and its file's text, for the plan lint's coverage checks), undefined when there is none.
 */
export function routeWarnings(
    route: RouteDef,
    resolve: (spec: LegSpec) => { def: PlanDef; source?: string } | undefined,
): string[] {
    const out: string[] = [];
    const lint = (spec: LegSpec & { requires?: Record<string, Predicate> }, where: string) => {
        // only when both agree: the recording misses unreached branches, the text misses helpers
        const reads = [...predicateReads(spec.until)];
        const named = [...textReads(spec.until)];
        if (packOnly(reads) && packOnly(named))
            out.push(
                `inv-until: ${where}'s until reads only ${reads.join('/')}: a later leg can use the items up, so a resume re-runs it; ` +
                    'end it on a persistent fact (a level, a bank count, a quest)',
            );
        let def: PlanDef;
        let source: string | undefined;
        if (spec.task) def = taskLegPlan(spec);
        else {
            const found = resolve(spec);
            if (!found) {
                out.push(
                    `unknown-plan: ${where} names ${spec.plan !== undefined ? 'plan' : 'draft'} "${legTarget(spec)}", which does not load`,
                );
                return;
            }
            ({ def, source } = found);
        }
        for (const bad of invalidParams(def)) out.push(`bad-params: ${where}: ${bad}`);
        try {
            effectivePlan(def, spec);
        } catch (e) {
            out.push(`requires-collision: ${where}: ${errMessage(e)}`);
        }
        for (const w of planWarnings(def, source)) out.push(`${where}: ${w}`);
        // on every leg that pays, and the bread it buys is no supply
        if (spec.name === COINS_PREP_NAME) return;
        for (const p of def.phases) {
            if (p.task.name !== 'shop') continue;
            const buys =
                typeof p.params === 'function' || (((p.params ?? {}) as { buy?: unknown[] }).buy ?? []).length > 0;
            if (buys)
                out.push(
                    `shadow-optimistic: ${where} phase "${p.name}" buys from a shop: a shadow on a fresh instance finds full stock, ` +
                        'so its pass does not prove main can buy',
                );
        }
    };
    for (const leg of route.legs) {
        if (leg.skip !== undefined) continue;
        const where = `leg "${leg.name}"`;
        lint(leg, where);
        for (const p of leg.prep ?? []) lint(p, `${where} prep "${p.name}"`);
    }
    return out;
}

/** One leg's row of a `--check`: whether what its plan gates on holds on the state now. */
export interface RouteCheckRow {
    leg: string;
    plan: string | null;
    /** `skipped` (its until met, a `skip` leg, before `--from`) or `pending`. */
    status: 'skipped' | 'pending';
    reason?: string;
    /**
     * Its `until` threw on the state (say, on a method of the undefined `bank()` returns with the bank unknown):
     * taken as unmet.
     */
    until?: string;
    /** Each `requires` key of the effective plan (the plan's and the leg's): true, false, `bank unknown` or the throw. */
    requires?: Record<string, boolean | string>;
    /** The `needs` held short (`[]` when held, or when `needsUnless` holds). */
    needsShort?: string[];
    /** The `kit` held short: not a failure, the plan's start fetches it from the bank. */
    kitShort?: string[];
    /** The leg's until, requires or a prep's until reads the bank, which a check never opens. */
    bank?: 'unknown';
    /** Its requires and needs hold, as far as the state shows. */
    ok?: boolean;
    /** A run would refuse it (RouteDeps.failures): it, or a prep it would run, failed the same way repeatedly. */
    blocked?: 'repeat-failure';
    /** The record that blocks it. */
    failure?: Pick<LegFailure, 'leg' | 'phase' | 'reason' | 'count'>;
}

export interface RouteCheckResult {
    task: string;
    bot: string;
    check: true;
    /** `done` when the leg a run would start now has its requires and needs met (or none is pending), else `failed`. */
    status: 'done' | 'failed';
    legs: RouteCheckRow[];
}

/**
 * The route's `--check`, read-only: the resume selection on `state` (the bank unknown), and for each pending leg whether
 * its effective plan's `requires` and `needs` hold and its `kit` is held, and whether the repeat-failure ledger
 * (`failures`, matched by `fingerprintOf`) blocks it. `shortOf` counts what a need list is short (lib/plan/kit.ts
 * shortNeeds). Only the next leg decides `status`: a later leg's gates may wait on earlier legs.
 */
export function routeCheck(
    route: RouteDef,
    o: {
        bot: string;
        state: BotWorldState;
        plan(spec: LegSpec): PlanDef;
        shortOf(s: BotWorldState, needs: NonNullable<PlanDef['needs']>): string[];
        from?: string;
        failures?: Readonly<Record<string, LegFailure>>;
        fingerprintOf?(spec: LegSpec): string;
    },
): RouteCheckResult {
    const view = routeView(o.state, null);
    // a check reports, it does not bail: an until that throws counts as unmet. `bank()` without a record returns
    // undefined, so one throws only when it uses that as a value
    const original = new Map<Leg, Leg>();
    const guarded = route.legs.map(leg => {
        const g: Leg = {
            ...leg,
            until: v => {
                try {
                    return leg.until(v);
                } catch {
                    return false;
                }
            },
        };
        original.set(g, leg);
        return g;
    });
    const selected = nextLeg(guarded, view, o.from);
    const skipped = selected.skipped.map(s => ({ ...s, leg: original.get(s.leg)! }));
    const pending = selected.pending.map(l => original.get(l)!);
    const rows: RouteCheckRow[] = skipped.map(s => ({
        leg: s.leg.name,
        plan: legTarget(s.leg),
        status: 'skipped',
        reason: s.reason,
    }));
    for (const leg of pending) {
        if (leg.skip !== undefined) {
            rows.push({ leg: leg.name, plan: legTarget(leg), status: 'skipped', reason: leg.skip });
            continue;
        }
        const { def } = effectivePlan(leg.task ? taskLegPlan(leg) : o.plan(leg), leg);
        const requires: Record<string, boolean | string> = {};
        for (const [k, p] of Object.entries(def.requires ?? {})) {
            if (predicateReadsBank(p)) requires[k] = 'bank unknown';
            else
                try {
                    requires[k] = !!p(view);
                } catch (e) {
                    requires[k] = `threw: ${errMessage(e)}`;
                }
        }
        let needsShort: string[] = [];
        try {
            if (!def.needsUnless?.(view)) needsShort = o.shortOf(o.state, def.needs ?? []);
        } catch (e) {
            needsShort = [`needsUnless threw: ${errMessage(e)}`];
        }
        const kitShort = o.shortOf(
            o.state,
            (def.kit ?? []).filter(k => k.optional !== true),
        );
        const ok = Object.values(requires).every(r => r === true || r === 'bank unknown') && needsShort.length === 0;
        let untilThrew: string | undefined;
        try {
            leg.until(view);
        } catch (e) {
            untilThrew = `unknown: threw ${errMessage(e)}`;
        }
        // a prep whose until throws or hangs on the bank is taken as one that would run, as the leg's
        const wouldRun = (p: PrepLeg) => known(p.until, view) !== true;
        const block = [
            ...(leg.prep ?? []).filter(wouldRun).map(p => ({ spec: p as LegSpec, row: `${leg.name}/${p.name}` })),
            { spec: leg as LegSpec, row: leg.name },
        ]
            .map(({ spec, row }) => ({ rec: o.failures?.[row], fp: o.fingerprintOf?.(spec) ?? '' }))
            .find(b => blocks(b.rec, b.fp, Date.now(), view))?.rec;
        rows.push({
            leg: leg.name,
            plan: legTarget(leg),
            status: 'pending',
            ...(untilThrew !== undefined && { until: untilThrew }),
            requires,
            needsShort,
            kitShort,
            ...(legReadsBank(leg) && { bank: 'unknown' as const }),
            ok,
            ...(block && {
                blocked: 'repeat-failure' as const,
                failure: {
                    leg: block.leg,
                    phase: block.phase,
                    reason: block.reason,
                    count: block.count,
                },
            }),
        });
    }
    const next = rows.find(r => r.status === 'pending');
    return {
        task: `route:${route.name}`,
        bot: o.bot,
        check: true,
        status: !next || (next.ok && !next.blocked) ? 'done' : 'failed',
        legs: rows,
    };
}
