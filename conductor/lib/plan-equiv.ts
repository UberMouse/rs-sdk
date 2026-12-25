// The plan equivalence oracle: whether two versions of a plan (a refactor's base and head) are the same plan, for
// `tools/plan-equiv.ts`. Two checks. Structure: the parsed params, phase order and every phase's and the plan's
// option fields. Behaviour: every function a plan holds, evaluated in both versions over one corpus of views (and of run
// results, for those that judge one), compared case by case, a throw included. PHASE_FIELDS and PLAN_FIELDS name each
// field and how it is compared; a field missing there is a type error.
//
// `compareDecisions` (--decisions) asks instead what the runner would do next on each case, so a rewrite may word its
// conditions differently; it also searches from the kept cases for ones that choose a phase no case chose yet.
//
// The corpus is seeded, so a run is repeatable: real states sampled from the plan's recordings, each under varied
// context (`last` over every phase and status, phase run counts, quest tab, dialog), and synthetic states built from
// the literals of both sources (item names in the pack or worn, the player on and around each coordinate pair).
// Each `when`/`until` also gets cases drawn from its own literals alone, kept when they give an outcome no case gave
// before, with one-step neighbours (a tile, a floor, an item) for its boundaries. Equal outcomes over the corpus are
// evidence, not proof: a predicate whose true region no case reaches (a deep conjunction of place, items, dialog and
// quest stage) can still differ there.
import shop from '../tasks/shop';
import { type Phase, type PlanDef, type PlanView, planParams, staticParams } from './plan';
import {
    type CorpusState,
    hash,
    type Case,
    STATUSES,
    type Pools,
    poolOf,
    item,
    countFor,
    someNames,
    withQuests,
    generateCases,
} from './plan-equiv-cases';
import { chance, pick, planLiterals, type PlanSource, predicateLiterals, type Rng, seededRng } from './plan-literals';
import { DEFAULT_MAX_FAILS } from './plan/rails';
import { planView } from './plan/view';
import type { EndedRun, TaskResult } from './task';
import { canonical, INVENTORY_SLOTS } from './util';

export interface EquivOptions {
    /** Real states to build cases on (the plan's recordings, a shared pool); at least one. */
    states: CorpusState[];
    /** Both versions' sources: their literals seed the synthetic states. */
    sources: PlanSource[];
    /**
     * What makes each version's views: a version loaded from a copy of its own commit brings that commit's `planView`,
     * so a change to the view shows too. Default this checkout's.
     */
    views?: { base: typeof planView; head: typeof planView };
    seed?: number;
    /** Plan-wide random cases on top of one per `last` value; default DEFAULT_RANDOM_CASES. */
    randomCases?: number;
    /** Cases the search of `compareDecisions` tries; default DEFAULT_SEARCH_CASES. */
    searchCases?: number;
}

export interface EquivReport {
    differences: string[];
    cases: number;
    /** Decisions only: base phases no case had the runner choose, whose reordering or rewording is therefore unproven. */
    unchosen?: string[];
}

export const DEFAULT_RANDOM_CASES = 600;
export const DEFAULT_SEARCH_CASES = 40_000;
export const DEFAULT_SEED = 1;

/**
 * How a field is compared. In the structure every field is compared as written, a function by its presence; what a
 * function answers is behaviour. `compareDecisions` compares no phase field as written, only those of the chosen phase.
 *
 * - `value`: data the runner reads.
 * - `defaulted`: as `value`; a decision has the plan's default filled in.
 * - `lint`: data only the lints and reports read, so no decision depends on it.
 * - `holds`: a predicate, asked on every case.
 * - `answers`: a function of the view, its answer compared on every case.
 * - `named`: predicates by name, each asked on every case.
 * - `judges`: a function of a run's result, asked over results; `onFail` may be a value instead.
 * - `own`: compared by code of its own, named beside it.
 */
type How = 'value' | 'defaulted' | 'lint' | 'holds' | 'answers' | 'named' | 'judges' | 'own';

const PHASE_FIELDS = {
    name: 'own', // the keys of the report, and `phase order`
    task: 'own', // by its name, in planParams
    params: 'own', // parsed, in planParams; a computed one on every case
    when: 'holds',
    until: 'holds',
    atStop: 'holds',
    atOnce: 'holds',
    pace: 'answers',
    counts: 'judges',
    elsewhere: 'judges',
    onFail: 'judges',
    maxFails: 'defaulted',
    settle: 'defaulted',
    keeps: 'value',
    forgetsPace: 'value',
    follows: 'value',
    lone: 'value',
    obtains: 'value',
    carry: 'value',
    spells: 'value',
    optionalItems: 'lint',
    leftOut: 'lint',
} as const satisfies Record<keyof Phase, How>;

const PLAN_FIELDS = {
    name: 'value',
    phases: 'own', // PHASE_FIELDS
    description: 'lint',
    until: 'holds',
    needsUnless: 'holds',
    kitUnless: 'holds',
    mayLogOut: 'holds',
    progress: 'answers',
    requires: 'named',
    lacks: 'answers',
    missing: 'answers',

    alerts: 'named',
    deadEnds: 'named',
    defaults: 'defaulted',
    settle: 'defaulted',
    keptCounts: 'value',
    maxIdlePhases: 'value',
    noGain: 'value',
    spells: 'own', // as written, and what each `keep` answers on every case
    healAtBank: 'value',
    ways: 'value',
    needs: 'value',
    bankNeeds: 'value',
    expendable: 'value',
    kit: 'value',
    method: 'value',
    rateSkill: 'value',
} as const satisfies Record<keyof PlanDef, How>;

type FieldsOf<T extends Record<string, How>, H extends How> = { [K in keyof T]: T[K] extends H ? K : never }[keyof T];
const fieldsOf = <T extends Record<string, How>, H extends How>(table: T, ...how: H[]) =>
    Object.keys(table).filter(k => (how as How[]).includes(table[k]!)) as FieldsOf<T, H>[];

const PHASE_VALUES = fieldsOf(PHASE_FIELDS, 'value');
const PHASE_HOLDS = fieldsOf(PHASE_FIELDS, 'holds');
const PHASE_ANSWERS = fieldsOf(PHASE_FIELDS, 'answers');
const PHASE_JUDGES = fieldsOf(PHASE_FIELDS, 'judges');
const PLAN_HOLDS = fieldsOf(PLAN_FIELDS, 'holds');
const PLAN_ANSWERS = fieldsOf(PLAN_FIELDS, 'answers');
const PLAN_NAMED = fieldsOf(PLAN_FIELDS, 'named');

const only = <T extends object>(o: T, keys: readonly string[]) =>
    Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)));

/** `v` with RegExps as their text, sets and maps as lists, functions as 'function' and undefined object fields left out, for canonical(). */
function norm(v: unknown): unknown {
    if (v instanceof RegExp) return String(v);
    if (v instanceof Set || v instanceof Map) return norm([...v]);
    if (typeof v === 'function') return 'function';
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === 'object')
        return Object.fromEntries(
            Object.entries(v)
                .filter(([, x]) => x !== undefined)
                .map(([k, x]) => [k, norm(x)]),
        );
    return v;
}

const canon = (v: unknown) => canonical(norm(v));

/** Every field as written, each as canonical text, keyed by what the difference report calls them. */
export function planStructure(def: PlanDef): Map<string, string> {
    const out = new Map<string, string>();
    const params = planParams(def);
    for (const k of Object.keys(PLAN_FIELDS) as (keyof PlanDef)[])
        if (k !== 'phases') out.set(`plan ${k}`, canon(def[k]));
    // Their order counts: the first that fails, or holds, names the end.
    for (const k of PLAN_NAMED) out.set(`plan ${k} keys`, canon(Object.keys(def[k] ?? {})));
    out.set('phase order', canon(def.phases.map(p => p.name)));
    const written = Object.keys(PHASE_FIELDS).filter(k => k !== 'task' && k !== 'params');
    def.phases.forEach((p, i) => {
        out.set(`phase ${i} (${p.name}) options`, canon(only(p, written)));
        out.set(`phase ${i} (${p.name}) params`, canon(params.phases[i]));
        // What a computed one names beforehand is all the lints see of it.
        if (typeof p.params === 'function') out.set(`phase ${i} (${p.name}) named params`, canon(staticParams(p)));
    });
    return out;
}

const short = (s: string | undefined) => (s === undefined ? '(absent)' : s.length > 200 ? `${s.slice(0, 200)}...` : s);

const outcome = (f: () => unknown, asBool: boolean): string => {
    try {
        const r = f();
        return asBool ? String(!!r) : canon(r);
    } catch {
        return 'throws';
    }
};

/** One version of the plan, and what makes the views its functions read. */
interface Side {
    def: PlanDef;
    view: typeof planView;
}

/** What each `keep` of the plan's `spells` leaves on `v`. */
const runesKept = (def: PlanDef, v: PlanView): string =>
    outcome(() => (def.spells ? def.spells.keep?.map(kept => kept(v)) : def.spells), false);

/** One case in this many asks a phase that does not apply for its computed params too: no case may reach it. */
const PARAMS_UNREACHED = 16;
/** Cases a shop's computed params are asked on, a version: each looks up the walks to its counters, up to 5 s from a new place. */
const SHOP_PARAMS_ASKED = 3;

/** What every function of the plan answers on one case, keyed by what it is. */
const evaluator = (): Judge => {
    const shopsAsked = new Map<string, number>();
    return ({ def, view }, c) => {
        const v = viewOfCase(def, c, view);
        const out = new Map<string, string>();
        const ask = (key: string, f: ((v: PlanView) => unknown) | undefined, asBool: boolean) => {
            if (f)
                out.set(
                    key,
                    outcome(() => f(v), asBool),
                );
        };
        for (const k of PLAN_NAMED)
            for (const [name, holds] of Object.entries(def[k] ?? {})) ask(`plan ${k} "${name}"`, holds, true);
        for (const k of PLAN_HOLDS) ask(`plan ${k}`, def[k], true);
        for (const k of PLAN_ANSWERS) ask(`plan ${k}`, def[k], false);
        out.set('plan spells', runesKept(def, v));
        for (const p of def.phases) {
            for (const k of PHASE_HOLDS) ask(`phase "${p.name}" ${k}`, p[k], true);
            for (const k of PHASE_ANSWERS) ask(`phase "${p.name}" ${k}`, p[k], false);
            if (typeof p.params !== 'function') continue;
            const applies = outcome(() => p.when?.(v) ?? true, true) === 'true';
            if (!applies && hash(c.label) % PARAMS_UNREACHED !== 0) continue;
            if (p.task.name === shop.name) {
                const asked = shopsAsked.get(p.name) ?? 0;
                if (asked >= SHOP_PARAMS_ASKED) continue;
                shopsAsked.set(p.name, asked + 1);
            }
            ask(`phase "${p.name}" params`, p.params as (v: PlanView) => unknown, false);
        }
        return out;
    };
};

/** Results with the literals' codes, reasons, endedBy and items gained or lost: failed and stuck by turns, every third done with `done`. */
function syntheticResults(p: Pools, rng: Rng, n: number, done = false): TaskResult[] {
    const texts = p.texts.length ? p.texts : [''];
    const delta = () =>
        Object.fromEntries(someNames(rng, p, 6).map(name => [name, pick(rng, [-1, 1]) * countFor(rng, p)]));
    return Array.from({ length: n }, (_, i) => ({
        task: 'x',
        bot: 'x',
        runId: 'x',
        status: done && i % 3 === 0 ? 'done' : i % 2 ? 'failed' : 'stuck',
        reason: pick(rng, texts),
        ...(chance(rng, 0.5) && { code: pick(rng, texts) }),
        ...(chance(rng, 0.3) && { endedBy: pick(rng, ['death guard', ...texts]) }),
        params: {},
        durationMs: 0,
        loops: 1,
        stepRuns: {},
        lastStep: null,
        xpGained: {},
        levelsGained: {},
        inventoryDelta: done ? delta() : {},
        finalPos: null,
        hp: null,
        inCombat: chance(rng, 0.5),
        screenshots: [],
        logFile: '',
    }));
}

/** How many results each function that judges a run is asked about, each on another of the cases. */
const RESULTS = 240;
/** The same for a shop phase, spread evenly over them: asked about an empty shelf it looks up walks, as its params do. */
const SHOP_RESULTS_ASKED = 12;

/** A run's result and the view of the selection that chose its phase. */
interface EndedCase {
    result: TaskResult;
    c: Case;
}

/** What every function that judges a run says of each result it may be asked about: `counts` of any, the others of a failure. */
function judgements({ def, view }: Side, ended: EndedCase[]): Map<string, string[]> {
    const out = new Map<string, string[]>();
    const add = (key: string, f: unknown, { anyEnd = false, every = 1 } = {}) => {
        if (typeof f !== 'function') return;
        const judge = f as (r: EndedRun, v: PlanView) => unknown;
        out.set(
            key,
            ended.map(({ result, c }, i) =>
                i % every !== 0 || (result.status === 'done' && !anyEnd)
                    ? 'not asked'
                    : outcome(() => judge(result, viewOfCase(def, c, view)), false),
            ),
        );
    };
    add('plan defaults onFail', def.defaults?.onFail);
    for (const p of def.phases) {
        const every = p.task.name === shop.name ? RESULTS / SHOP_RESULTS_ASKED : 1;
        for (const k of PHASE_JUDGES) add(`phase "${p.name}" ${k}`, p[k], { anyEnd: k === 'counts', every });
    }
    return out;
}

/** The phase summaries of a case, as its view reads them. */
export const summariesOf = (def: PlanDef, c: Case) =>
    new Map(def.phases.map(p => [p.name, { runs: c.runs(p.name), statuses: { done: c.timesDone(p.name) } }]));

const viewOfCase = (def: PlanDef, c: Case, view: typeof planView): PlanView => {
    const journal = { text: (id: string) => c.journal.get(id)?.text, age: (id: string) => c.journal.get(id)?.age };
    return view(c.state, {
        def,
        summaries: summariesOf(def, c),
        last: c.last,
        bank: c.bank,
        journal,
        slayer: c.slayer,
    });
};

/** What the runner does with a phase of this name's failures: `maxFails` counts only where a failure is survived. */
const failRules = (def: PlanDef, p: Phase) => {
    const onFail = p.onFail ?? def.defaults?.onFail ?? 'fail';
    return onFail === 'fail' ? 'fail' : { onFail, maxFails: p.maxFails ?? def.defaults?.maxFails ?? DEFAULT_MAX_FAILS };
};

/** The runner's skip (Rails.failed): a phase that just failed under 'continue' sits out one choice; a retried one does not. */
const sitsOut = (def: PlanDef, p: Phase, v: PlanView): boolean => {
    const { last } = v;
    if (!last || last.status === 'done' || p.task.observes) return false;
    const onFail = p.onFail ?? def.defaults?.onFail;
    if (typeof onFail !== 'function') return onFail === 'continue';
    // Only the fields of `last` are there for it to read; one that throws ends the plan, so nothing sits out.
    return outcome(() => onFail(last as unknown as TaskResult, v), false) === canon('continue');
};

type Judge = (side: Side, c: Case) => Map<string, string>;

/**
 * What the runner does next on one case, keyed by the question: which phase it chooses (one that just failed under
 * 'continue' sits out) and all that decides how that runs, whether the plan is over, and whether the run in progress
 * (the case's `last` phase) would be ended by its `until`. Phases never chosen, and the order of ones that exclude each
 * other, do not show. The runner only asks whether `progress` changed, so its texts are numbered as they first appear: two
 * versions agree when they tell the same cases apart, however they write them.
 */
const decider = (seenChosen: Set<string>): Judge => {
    const progress = new Map<string, number>();
    return ({ def, view }, c) => {
        const v = viewOfCase(def, c, view);
        const last = def.phases.find(p => p.name === c.last?.phase);
        const skip = last && sitsOut(def, last, v) ? last.name : null;
        const over = def.until?.(v) ?? false;
        const chosen = () => {
            if (over) return 'the plan is over';
            const p = def.phases.find(x => x.name !== skip && (x.when?.(v) ?? true) && !x.until?.(v));
            if (!p) return 'no phase applies';
            seenChosen.add(p.name);
            const raw: unknown = typeof p.params === 'function' ? (p.params as (v: PlanView) => unknown)(v) : p.params;
            const parsed = p.task.params.safeParse(raw ?? {});
            return {
                ...only(p, PHASE_VALUES),
                phase: p.name,
                task: p.task.name,
                params: parsed.success ? parsed.data : raw,
                fails: failRules(def, p),
                settle: p.settle ?? def.settle ?? true,
                pace: p.pace?.(v),
                atOnce: p.atOnce?.(v) === true,
                // What these say of a run is compared over results (`judgements`).
                counts: p.counts,
                elsewhere: p.elsewhere,
                until: !!p.until,
            };
        };
        const text = outcome(() => def.progress?.(v), false);
        return new Map([
            ['until', String(over)],
            ['requires', outcome(() => Object.entries(def.requires ?? {}).find(([, f]) => !f(v))?.[0], false)],
            ['lacks', outcome(() => def.lacks?.(v).join(', ') || undefined, false)],
            ['missing', outcome(() => def.missing?.(v).join(', ') || undefined, false)],
            ['deadEnd', outcome(() => Object.entries(def.deadEnds ?? {}).find(([, f]) => f(v))?.[0], false)],
            ...Object.entries(def.alerts ?? {}).map(
                ([name, f]) => [`alert "${name}"`, outcome(() => f(v), true)] as const,
            ),
            ['needsUnless', outcome(() => def.needsUnless?.(v), true)],
            ['kitUnless', outcome(() => def.kitUnless?.(v), true)],
            ['mayLogOut', outcome(() => def.mayLogOut?.(v) ?? true, true)],
            ['spells', runesKept(def, v)],
            ['way out at a stop', outcome(() => def.phases.find(p => p.atStop?.(v))?.name, false)],
            ['progress', String(progress.get(text) ?? progress.set(text, progress.size).size - 1)],
            ['next phase', outcome(chosen, false)],
            [`until of the running "${last?.name}"`, outcome(() => last?.until?.(v), true)],
        ]);
    };
};

/** Every `{ x, z, level? }` inside the phases' params: where the plan sends the bot. */
function paramPoints(def: PlanDef): { x: number; z: number; level: number }[] {
    const out = new Map<string, { x: number; z: number; level: number }>();
    const visit = (o: unknown): void => {
        if (!o || typeof o !== 'object') return;
        const { x, z, level } = o as { x?: unknown; z?: unknown; level?: unknown };
        if (typeof x === 'number' && typeof z === 'number')
            out.set(`${x},${z},${String(level)}`, { x, z, level: typeof level === 'number' ? level : 0 });
        Object.values(o).forEach(visit);
    };
    planParams(def).phases.forEach(visit);
    return [...out.values()];
}

/** The phases whose `when` holds on `c`. */
const applying = ({ def, view }: Side, c: Case): string[] => {
    const v = viewOfCase(def, c, view);
    return def.phases.filter(p => outcome(() => p.when?.(v) ?? true, true) === 'true').map(p => p.name);
};

/** The odds that a changed case stands exactly on one of the plan's own tiles, not a few tiles off. */
const ON_TILE = 0.5;
/** The furthest a changed case stands from one of the plan's own tiles. */
const NEAR_TILES = 12;

/** `c` with one thing about it changed, drawn from what the plan reads: a step of the search in `searchCases`. */
function changeOne(side: Side, c: Case, rng: Rng, p: Pools, points: { x: number; z: number; level: number }[]): Case {
    const s = c.state;
    const out = { ...c, label: 'searched' };
    const phases = side.def.phases.map(x => x.name);
    const say = () => (p.texts.length ? pick(rng, p.texts) : '');
    const changes: (() => void)[] = [
        () => {
            if (!s.player || !points.length) return;
            const at = pick(rng, points);
            const off = () => (chance(rng, ON_TILE) ? 0 : Math.floor(rng() * (2 * NEAR_TILES + 1)) - NEAR_TILES);
            const level = chance(rng, 0.8) ? at.level : Math.floor(rng() * 3);
            out.state = { ...s, player: { ...s.player, worldX: at.x + off(), worldZ: at.z + off(), level } };
        },
        () => {
            if (!p.names.length || s.inventory.length >= INVENTORY_SLOTS) return;
            const added = item(s.inventory.length, pick(rng, p.names), countFor(rng, p));
            out.state = { ...s, inventory: [...s.inventory, added] };
        },
        () => {
            // One item's count, or its obj id: any number up to one the plan reads, or that number itself.
            if (!s.inventory.length || !p.counts.length) return;
            const [at, n] = [Math.floor(rng() * s.inventory.length), pick(rng, p.counts)];
            const change = chance(rng, 0.5) ? { count: chance(rng, 0.5) ? n : 1 + Math.floor(rng() * n) } : { id: n };
            out.state = { ...s, inventory: s.inventory.map((i, k) => (k === at ? { ...i, ...change } : i)) };
        },
        () => {
            const gone = Math.floor(rng() * s.inventory.length);
            out.state = { ...s, inventory: s.inventory.filter((_, i) => i !== gone) };
        },
        () => {
            const worn = s.equipment.length && chance(rng, 0.5);
            out.state = { ...s, equipment: worn || !p.names.length ? [] : [item(0, pick(rng, p.names), 1)] };
        },
        () => {
            const status = chance(rng, 0.7) ? 'done' : pick(rng, STATUSES);
            out.last = chance(rng, 0.1) ? null : { phase: pick(rng, phases), status, reason: say() };
        },
        () => {
            // One that applies here has just failed: what comes after it shows.
            const here = applying(side, c);
            if (here.length) out.last = { phase: pick(rng, here), status: 'failed', reason: say() };
        },
        () => {
            const on = s.prayers?.activePrayers;
            if (!on) return;
            const all = chance(rng, 0.5);
            out.state = { ...s, prayers: { ...s.prayers, activePrayers: on.map(() => all) } };
        },
        () => {
            const [name, n] = [pick(rng, phases), Math.floor(rng() * 3)];
            const done = Math.floor(rng() * (n + 1));
            out.runs = phase => (phase === name ? n : c.runs(phase));
            out.timesDone = phase => (phase === name ? done : c.timesDone(phase));
        },
        () => {
            out.runs = () => 0;
            out.timesDone = () => 0;
        },
        () => {
            out.state = withQuests(s, pick(rng, ['none', 'started', 'started', 'done'] as const), p.quests, rng);
        },
        () => {
            out.journal = new Map(p.quests.map(id => [id, { text: say(), age: Math.floor(rng() * 3) }]));
        },
        () => {
            const options = [{ index: 1, text: say() } as never];
            out.state = { ...s, dialog: { ...s.dialog, isOpen: !s.dialog.isOpen, text: say(), options } };
        },
        () => {
            const text = [say()];
            out.state = chance(rng, 0.5)
                ? { ...s, recentDialogs: [], gameMessages: [] }
                : { ...s, recentDialogs: [{ text, tick: s.tick, interfaceId: 0 }] };
        },
        () => {
            if (!s.player) return;
            const inCombat = !s.player.combat.inCombat;
            const hp = Math.ceil(rng() * (s.player.maxHp || 10));
            out.state = { ...s, player: { ...s.player, hp, combat: { ...s.player.combat, inCombat } } };
        },
        () => {
            const npc = { kind: 'npc', id: 1, index: 1, combatLevel: 2, x: 0, z: 0, distance: Math.floor(rng() * 10) };
            const near = { ...npc, name: p.names.length ? pick(rng, p.names) : 'x', inCombat: chance(rng, 0.7) };
            out.state = { ...s, nearbyNpcs: chance(rng, 0.5) ? [] : [near as never] };
        },
        () => {
            const drop = { id: 1, name: p.names.length ? pick(rng, p.names) : 'x', count: 1, x: 0, z: 0, distance: 1 };
            out.state = { ...s, groundItems: chance(rng, 0.5) ? [] : [drop as never] };
        },
        () => {
            const level = 1 + Math.floor(rng() * 99);
            out.state = { ...s, skills: s.skills.map(k => (chance(rng, 0.3) ? { ...k, level } : k)) };
        },
    ];
    pick(rng, changes)();
    return out;
}

/** Changes made to a kept case at once, at most. */
const STEPS_AT_ONCE = 3;
/** The odds that the search goes on from its newest cases rather than any it kept. */
const FROM_NEWEST = 0.5;
const NEWEST = 20;

/**
 * Random cases rarely get far into a quest: a late phase needs the pack, the place and the journal right together. This
 * walks there: from `start`, change a thing or two about a case it kept, and keep the result when `check` says it showed
 * something new or a phase applies that never did before.
 */
function searchCases(
    side: Side,
    start: Case[],
    p: Pools,
    rng: Rng,
    tries: number,
    check: (c: Case) => boolean,
): number {
    const points = [...paramPoints(side.def), ...p.points.map(({ x, z, level = 0 }) => ({ x, z, level }))];
    const kept = [...start];
    const applied = new Set<string>();
    for (let i = 0; i < tries; i++) {
        let c = pick(rng, chance(rng, FROM_NEWEST) ? kept.slice(-NEWEST) : kept);
        for (let n = 1 + Math.floor(rng() * STEPS_AT_ONCE); n > 0; n--) c = changeOne(side, c, rng, p, points);
        const isNew = applying(side, c).filter(n => !applied.has(n));
        for (const n of isNew) applied.add(n);
        if (check(c) || isNew.length) kept.push(c);
    }
    return tries;
}

/** What `compareDecisions` compares as written: the plan's data the runner reads, and the alerts there are. */
const DECIDING = [...fieldsOf(PLAN_FIELDS, 'value').map(k => `plan ${k}`), 'plan needsUnless', 'plan alerts keys'];

/**
 * As `comparePlans`, for a plan whose phases were reordered, merged or re-expressed: only what the runner would do is
 * compared (see `decider`), not each phase's predicate on its own.
 */
export function compareDecisions(base: PlanDef, head: PlanDef, opts: EquivOptions): EquivReport {
    const chosen = new Set<string>();
    const report = compare(
        base,
        head,
        opts,
        () => decider(chosen),
        k => DECIDING.includes(k),
        true,
    );
    return { ...report, unchosen: base.phases.map(p => p.name).filter(n => !chosen.has(n)) };
}

/** The differences between two versions of a plan: none means equal on every check and case. */
export function comparePlans(base: PlanDef, head: PlanDef, opts: EquivOptions): EquivReport {
    return compare(base, head, opts, evaluator, () => true);
}

function compare(
    base: PlanDef,
    head: PlanDef,
    opts: EquivOptions,
    judge: () => Judge,
    fields: (key: string) => boolean,
    search = false,
): EquivReport {
    if (!opts.states.length) throw new Error('plan-equiv needs at least one corpus state');
    const differences: string[] = [];
    const sb = planStructure(base);
    const sh = planStructure(head);
    for (const k of new Set([...sb.keys(), ...sh.keys()]))
        if (fields(k) && sb.get(k) !== sh.get(k))
            differences.push(`structure: ${k}: base ${short(sb.get(k))}, head ${short(sh.get(k))}`);

    const rng = seededRng((opts.seed ?? DEFAULT_SEED) ^ hash(head.name));
    const p = poolOf(opts.sources.map(planLiterals), rng, false);
    const targets = opts.sources.flatMap(predicateLiterals).map(l => poolOf([l], rng, true));
    const phases = [...new Set([...base.phases, ...head.phases].map(x => x.name))];
    const diffs = new Map<string, { n: number; example: string }>();
    const note = (key: string, b: string | undefined, h: string | undefined, label: string) => {
        const d = diffs.get(key);
        if (d) d.n++;
        else diffs.set(key, { n: 1, example: `base ${short(b)}, head ${short(h)} on [${label}]` });
    };
    // An outcome of either version that no case gave before makes a case worth keeping (see generateCases).
    const seen = new Set<string>();
    const sides = {
        base: { def: base, view: opts.views?.base ?? planView },
        head: { def: head, view: opts.views?.head ?? planView },
    };
    const [judgeBase, judgeHead] = [judge(), judge()];
    const check = (c: Case): boolean => {
        const eb = judgeBase(sides.base, c);
        const eh = judgeHead(sides.head, c);
        let novel = false;
        for (const k of new Set([...eb.keys(), ...eh.keys()])) {
            const b = eb.get(k);
            const h = eh.get(k);
            if (b !== h) note(k, b, h, c.label);
            for (const o of [`b ${k} ${b}`, `h ${k} ${h}`])
                if (!seen.has(o)) {
                    seen.add(o);
                    novel = true;
                }
        }
        if (novel) kept.push(c);
        return novel;
    };
    const kept: Case[] = [];
    let cases = generateCases(phases, opts.states, p, targets, rng, opts.randomCases ?? DEFAULT_RANDOM_CASES, check);
    if (search) cases += searchCases(sides.base, kept, p, rng, opts.searchCases ?? DEFAULT_SEARCH_CASES, check);
    const ended = [...syntheticResults(p, rng, RESULTS / 2), ...syntheticResults(p, rng, RESULTS / 2, true)].map(
        (result): EndedCase => ({ result, c: pick(rng, kept) }),
    );
    const jb = judgements(sides.base, ended);
    const jh = judgements(sides.head, ended);
    for (const k of new Set([...jb.keys(), ...jh.keys()]))
        ended.forEach(({ result: r, c }, i) => {
            const b = jb.get(k)?.[i];
            const h = jh.get(k)?.[i];
            if (b !== h) note(k, b, h, `${r.status} result, code ${r.code ?? '-'}, reason "${r.reason}"; ${c.label}`);
        });
    for (const [k, d] of diffs) differences.push(`behaviour: ${k}: ${d.n} case(s) differ, e.g. ${d.example}`);
    return { differences, cases };
}
