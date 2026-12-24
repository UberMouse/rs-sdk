// A route judged without running it: its lint (routeWarnings), and `--check`, which legs could start on the account as it is.
import type { BotWorldState } from '../../sdk/types';
import { blocks, type LegFailure } from './leg-failures';
import { invalidParams, type PlanDef, type Predicate } from './plan';
import { atLeast } from './plan/kit';
import { planWarnings } from './plan-warnings';
import { predicateReads } from './predicate-reads';
import { effectivePlan, type Leg, type LegSpec, legTarget, type PrepLeg, type RouteDef, taskLegPlan } from './route';
import { legReadsBank, nextLeg } from './route-start';
import { known, predicateReadsBank, routeView, textReads } from './route-view';
import { errMessage } from './util';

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
interface RouteCheckRow {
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
        let kitShort: string[] = [];
        try {
            const kit = (def.kit ?? []).filter(k => k.optional !== true).map(atLeast);
            if (!def.kitUnless?.(view)) kitShort = o.shortOf(o.state, kit);
        } catch (e) {
            kitShort = [`kitUnless threw: ${errMessage(e)}`];
        }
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
