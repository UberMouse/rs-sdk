// The boundary fingerprint: the account at a leg's end, cut down to what the route's later legs name, so two runs of
// the same route (main and its shadow) can be compared at a boundary without flagging drift no later leg cares about.
// Design: conductor/docs/route-runner-design.md, "Re-sync from the main save".
import { type PlanDef, type PlanNeed, type PlanView, type Predicate } from './plan';
import { needLabel } from './plan/kit';
import { predicateCalls } from './predicate-reads';
import { ownSpecs } from './purse';
import type { Leg, LegSpec, RouteDef } from './route';

/** One item a later leg's plan names in its `kit`, `needs` or `bankNeeds`. */
export interface FingerprintItem {
    /** The most any of those lists asks for. */
    need: number;
    /** Pack plus worn (PlanView.held). */
    held: number;
    worn: number;
    /** As the route's bank record has it; null when the bank is unknown. */
    bank: number | null;
}

export interface Fingerprint {
    /** The leg whose end this is. */
    afterLeg: string;
    /** Base levels of the skills the later legs' `until`, `requires` and prep `until` read. */
    levels: Record<string, number>;
    /** Keyed by the need's label (needLabel). */
    items: Record<string, FingerprintItem>;
    /**
     * Each later `requires` (the leg's and its plan's, `<leg>: <key>`; a prep plan's `<leg>/<prep>: <key>`): whether it
     * holds now, null when it threw (a bank read with the bank unknown).
     */
    requires: Record<string, boolean | null>;
    pos: { x: number; z: number; floor: number };
}

/** The skills a predicate passes to `level()`, by running it on a recording view. */
const levelReads = (p: Predicate): string[] =>
    predicateCalls(p)
        .calls.filter(c => c.member === 'level' && typeof c.args[0] === 'string')
        .map(c => c.args[0] as string);

/**
 * The fingerprint of `view` at the end of `route.legs[afterLegIndex]`: what the legs after it (not `skip` ones) name.
 * `plan` gives a spec's own plan (a task leg's one-phase plan included), for its `requires`, `kit`, `needs` and
 * `bankNeeds`; a throw from it is the caller's.
 */
export function fingerprint(
    view: PlanView,
    route: RouteDef,
    afterLegIndex: number,
    plan: (spec: LegSpec) => PlanDef,
): Fingerprint {
    const after = route.legs[afterLegIndex];
    if (!after) throw new Error(`route "${route.name}" has no leg ${afterLegIndex}`);
    const later: Leg[] = route.legs.slice(afterLegIndex + 1).filter(l => l.skip === undefined);
    const levelPreds: Predicate[] = [];
    const requires: Record<string, Predicate> = {};
    const needs = new Map<string, PlanNeed & { count: number }>();
    for (const leg of later) {
        levelPreds.push(leg.until);
        for (const [k, p] of Object.entries(leg.requires ?? {})) requires[`${leg.name}: ${k}`] = p;
        for (const spec of ownSpecs(leg)) {
            const name = spec === leg ? leg.name : `${leg.name}/${spec.name}`;
            if (spec !== leg) levelPreds.push(spec.until);
            const def = plan(spec);
            for (const [k, p] of Object.entries(def.requires ?? {})) requires[`${name}: ${k}`] = p;
            for (const n of [...(def.kit ?? []), ...(def.needs ?? []), ...(def.bankNeeds ?? [])]) {
                const label = needLabel(n);
                const count = n.count ?? 1;
                const had = needs.get(label);
                if (!had || had.count < count) needs.set(label, { ...n, count });
            }
        }
    }
    levelPreds.push(...Object.values(requires));

    const levels: Record<string, number> = {};
    for (const skill of new Set(levelPreds.flatMap(levelReads)))
        try {
            levels[skill] = view.level(skill);
        } catch {
            // an unknown skill name: its predicate throws on the real view too, so there is no level to hold
        }
    const items: Record<string, FingerprintItem> = {};
    for (const [label, n] of needs)
        items[label] = {
            need: n.count,
            held: view.held(n.item),
            worn: view.worn(n.item),
            bank: view.bank(n.item) ?? null,
        };
    const holds: Record<string, boolean | null> = {};
    for (const [k, p] of Object.entries(requires))
        try {
            holds[k] = !!p(view);
        } catch {
            holds[k] = null;
        }
    return { afterLeg: after.name, levels, items, requires: holds, pos: { x: view.x, z: view.z, floor: view.floor } };
}

/**
 * The material differences between two fingerprints of the same boundary, one line each, empty when none: an item a
 * later leg needs that one side has enough of and the other not, a later `requires` that holds on one side only (a
 * level under it); one unknown (null) on either side is skipped. A count or level that differs without crossing a need or a `requires` is drift the later legs work
 * off, and position is the next leg's walk: neither is reported. When either side's bank is unknown, items compare by
 * what is held alone, as a missing record is no evidence of a missing item.
 */
export function diffFingerprints(a: Fingerprint, b: Fingerprint): string[] {
    if (a.afterLeg !== b.afterLeg)
        throw new Error(`fingerprints of different boundaries: after "${a.afterLeg}" and after "${b.afterLeg}"`);
    const out: string[] = [];
    for (const label of new Set([...Object.keys(a.items), ...Object.keys(b.items)])) {
        const x = a.items[label];
        const y = b.items[label];
        const need = Math.max(x?.need ?? 0, y?.need ?? 0);
        const banks = x?.bank != null && y?.bank != null;
        const has = (i: FingerprintItem | undefined) => (i?.held ?? 0) + (banks ? (i?.bank ?? 0) : 0);
        if (has(x) >= need !== has(y) >= need)
            out.push(
                `item ${label}: a later leg needs ${need}, ${has(x)} on a, ${has(y)} on b${banks ? '' : ' (held only)'}`,
            );
    }
    for (const [k, held] of Object.entries(a.requires)) {
        const other = b.requires[k];
        if (typeof held === 'boolean' && typeof other === 'boolean' && held !== other)
            out.push(`requires ${k}: holds on ${held ? 'a' : 'b'}, not on ${held ? 'b' : 'a'}`);
    }
    return out;
}
