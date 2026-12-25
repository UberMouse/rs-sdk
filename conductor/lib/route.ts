// What a route is: legs (plans, drafts or single tasks) run back to back toward absolute goals, resumable at the first unmet
// leg. Design: conductor/docs/route-runner-design.md, "A. Route runner". A route's run, all pure, is in
//   route-start.ts    which legs a run starts with, and what it has to read first
//   route-choice.ts   which leg a `--go-on` route plays next, and which it puts off
//   route-coins.ts    the coins a leg may take and has to leave
//   route-needs.ts    what a leg needs of the ones before it
//   leg-failures.ts   how legs failed, and which are refused for it
//   route-run.ts      playing a leg, and the route leg by leg; route-go-on.ts: the same past the ones that fail
//   route-result.ts   what is reported of it, and the codes it ends with
//   route-check.ts    a route judged without running it: `--check` and the lint
import { definePlan, type Phase, type PlanDef, type PlanView, type Predicate, type SpellLeave } from './plan';
import { COINS_PREP_NAME, coinsMissing } from './purse';
import type { StopCondition } from './stop';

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
    /** For a task leg: `Phase.leftOut`. */
    leftOut?: Phase['leftOut'];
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
export interface PrepLeg extends LegSpec {
    /**
     * The dead end of the leg's plan that says what this prep fetches has run out: with `until` unmet again the leg's preps are played
     * and the leg goes on, and no failure is recorded.
     */
    brings?: string;
}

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
     * The earlier leg whose pay this one, which `refills`, only makes up what is left short of: `--go-on` does not play it
     * for its own goal while that one can still come (lib/route-choice.ts).
     */
    topsUp?: string;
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
     * Skills whose XP counts as the leg getting on besides those its `until` names, for one that trains them on the way to
     * coins or an item: two deaths with nothing gained between are the leg's last (lib/deaths.ts).
     */
    alsoTrains?: readonly string[];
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
    /**
     * The goals of its legs are told the shelves as last seen (lib/shelf-memory.ts). Without it they are asked as if no shop had been
     * seen, which the goals of the maxing route were played with.
     */
    readsShelves?: true;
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
