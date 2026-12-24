// What a plan's predicates read: planView (and viewOf, a plan run's), recordReads, and the item and entity counts they share with the needs.
import { type BotWorldState, isPlayerChat } from '../../../sdk/types';
import { attackers } from '../interrupts';
import { QUESTS, questProgress } from '../quests';
import type { SlayerTask } from '../slayer';
import type { JournalMemory } from '../journal-memory';
import type { CrowdFeed } from '../crowd-feed';
import type { PaceMemory } from '../pace';
import type { TaskStatus } from '../task';
import { heldCount, wornCount } from '../items';
import type { ShelfMemory } from '../shelf-memory';
import type { TheftMemory } from '../theft-memory';
import { ableOf, type ItemSpec, pattern, stateless } from '../intents';
import { chebyshev, countItems, exactName, findSkill, INVENTORY_SLOTS } from '../util';
import type { PhaseSummary, PlanDef, PlanView } from '../plan';
import type { PlanRun } from './run';

const COINS = exactName('Coins');

/** How many of `xs` match `re`, at most `within` tiles away when given. */
const countNear = (xs: { name: string; distance: number }[], re: RegExp, within?: number) =>
    xs.filter(e => re.test(e.name) && (within === undefined || e.distance <= within)).length;

/** What a phase's predicates read at a selection: each call or field as written (`inv('Logs')`), with what it gave. */
export type Reads = Record<string, unknown>;
/** Reads one selection keeps per phase: a helper scanning the state must not flood the plan log. */
const MAX_READS = 12;

/**
 * `v`, noting into `reads` what a predicate reads off it: its calls with their arguments, its other
 * fields, and the scalars it reads off `state` by path (`state.player.worldX`). Arrays are handed
 * over unrecorded. Read-only, so the predicate's answer is the same as on `v`.
 */
export function recordReads(v: PlanView, reads: Reads): PlanView {
    const note = (key: string, value: unknown) => {
        if (key in reads || Object.keys(reads).length < MAX_READS) reads[key] = value === undefined ? null : value;
    };
    const watch = (obj: object, path: string): object =>
        new Proxy(obj, {
            get(target, key, receiver) {
                const value: unknown = Reflect.get(target, key, receiver);
                if (typeof key === 'symbol' || Array.isArray(value)) return value;
                if (value !== null && typeof value === 'object') return watch(value, `${path}.${key}`);
                if (typeof value !== 'function') note(`${path}.${key}`, value);
                return value;
            },
        });
    return new Proxy(v, {
        get(target, key, receiver) {
            const value: unknown = Reflect.get(target, key, receiver);
            if (typeof key === 'symbol') return value;
            if (key === 'state') return watch(value as object, 'state');
            if (typeof value !== 'function') {
                note(key, value);
                return value;
            }
            if (key === 'tally') return value;
            return (...args: unknown[]) => {
                const out: unknown = value.apply(target, args);
                note(`${key}(${args.map(argText).join(', ')})`, out);
                return out;
            };
        },
    });
}
/** What is banked by lower-case name: plans ask for many names one by one. */
function byName(bank: ReadonlyMap<string, number>): Map<string, number> {
    const out = new Map<string, number>();
    for (const [name, count] of bank) out.set(name.toLowerCase(), (out.get(name.toLowerCase()) ?? 0) + count);
    return out;
}
const argText = (a: unknown) =>
    typeof a === 'string' ? `'${a}'` : a instanceof RegExp ? String(a) : (JSON.stringify(a) ?? String(a));

/** What `planView` reads besides the state: the plan, and what its run has seen and done so far. */
export interface PlanViewContext {
    def: PlanDef;
    /** Each phase's runs so far, by phase name: `v.runs` and `v.timesDone` read it and `lastDone`/`lastFailed` check names against it. */
    summaries: ReadonlyMap<string, Pick<PhaseSummary, 'runs'> & Partial<Pick<PhaseSummary, 'statuses'>>>;
    last: PlanView['last'];
    /** The bank as last seen open; null before it has been. */
    bank: ReadonlyMap<string, number> | null;
    /** The shelves as last seen; none when absent. */
    shelves?: Pick<ShelfMemory, 'seen'>;
    /** The owners robbed lately; none when absent. */
    thefts?: Pick<TheftMemory, 'robbed'>;
    journal: Pick<JournalMemory, 'text' | 'age'>;
    slayer: SlayerTask | null | undefined;
    /** The crowds found at the spots (`PlanView.outpaced`); none when absent. */
    pace?: Pick<PaceMemory, 'crowd' | 'seen'>;
    /** The world feed (`PlanView.crowdAt`); none when absent. */
    crowds?: CrowdFeed;
    /** What the phases' `counts` have named so far (`PlanView.count`); none when absent. */
    counted?: ReadonlyMap<string, number>;
    /** Where `PlanView.tally` counts; nowhere when absent. */
    tally?: (name: string) => void;
    /** RunPlanOptions.waitsOut. */
    waitsOut?: boolean;
    /** The route's word on the coins (`PlanView.purse`); none when absent. */
    purse?: PlanView['purse'];
    /** `PlanView.running`. */
    running?: unknown;
}

const NO_PURSE: PlanView['purse'] = { need: 0, keep: 0 };

/** The view a plan's predicates read of `s`, as runPlan builds it (lib/plan-equiv.ts builds it too). */
export function planView(s: BotWorldState, ctx: PlanViewContext): PlanView {
    const { def, summaries, last, bank: known, journal: journalSeen, slayer, pace } = ctx;
    const p = s.player;
    const summaryOf = (name: string) => {
        const summary = summaries.get(name);
        if (!summary) throw new Error(`no phase "${name}" in plan "${def.name}"`);
        return summary;
    };
    /** The previous run ended in one of `statuses` and, when `names` are given, was a run of one of them. */
    const lastWas = (statuses: TaskStatus[], names: string[]) => {
        for (const name of names) if (!summaries.has(name)) throw new Error(`no phase "${name}" in plan "${def.name}"`);
        return !!last && statuses.includes(last.status) && (names.length === 0 || names.includes(last.phase));
    };
    const able = ableOf(s);
    let banked: Map<string, number> | undefined;
    const wanted = (item: ItemSpec) => pattern(item, able);
    return {
        state: s,
        inv: item => countItems(s, wanted(item)),
        full: s.inventory.length >= INVENTORY_SLOTS,
        free: Math.max(0, INVENTORY_SLOTS - s.inventory.length),
        bank: item => {
            if (!known) return undefined;
            if (typeof item === 'string') return (banked ??= byName(known)).get(item.trim().toLowerCase()) ?? 0;
            const re = wanted(item);
            let n = 0;
            for (const [name, count] of known) if (re.test(name)) n += count;
            return n;
        },
        shelf: (shop, item) => ctx.shelves?.seen(shop, item, s.tick),
        robbed: owner => ctx.thefts?.robbed(owner) ?? false,
        level: skill => {
            const k = findSkill(s, skill);
            if (!k) throw new Error(`unknown skill "${skill}"; skills: ${s.skills.map(x => x.name).join(', ')}`);
            return k.baseLevel;
        },
        quest: id => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            return questProgress(s, id) ?? 'none';
        },
        questDone: id => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            return questProgress(s, id) === 'done';
        },
        hp: { current: s.player?.hp ?? 0, max: s.player?.maxHp ?? 0 },
        runs: name => summaryOf(name).runs,
        timesDone: name => {
            const { runs, statuses } = summaryOf(name);
            if (runs && !statuses) throw new Error(`how the runs of "${name}" ended is not known in this view`);
            return statuses?.done ?? 0;
        },
        count: name => ctx.counted?.get(name) ?? 0,
        tally: name => ctx.tally?.(name),
        ...(ctx.waitsOut && { waitsOut: true }),
        last,
        x: p?.worldX ?? 0,
        z: p?.worldZ ?? 0,
        floor: p?.level ?? 0,
        within: spot =>
            !!p &&
            chebyshev({ x: p.worldX, z: p.worldZ }, spot) <= (spot.radius ?? spot.tolerance ?? 0) &&
            (spot.level === undefined || p.level === spot.level),
        held: item => heldCount(s, wanted(item)),
        worn: item => wornCount(s, wanted(item)),
        npcs: (name, within) => countNear(s.nearbyNpcs, pattern(name), within),
        attackedBy: name => attackers(s).filter(n => pattern(name).test(n.name)).length,
        locs: (name, within) => countNear(s.nearbyLocs, pattern(name), within),
        ground: (item, within) => countNear(s.groundItems, pattern(item), within),
        said: (pat, sinceTicks) => {
            const re = stateless(pat);
            const fresh = (e: { tick: number }) => sinceTicks === undefined || s.tick - e.tick <= sinceTicks;
            if (s.dialog.isOpen && s.dialog.text !== undefined && re.test(s.dialog.text)) return true;
            if (s.recentDialogs.some(d => fresh(d) && (d.text.some(l => re.test(l)) || re.test(d.text.join(' ')))))
                return true;
            return s.gameMessages.some(m => fresh(m) && !isPlayerChat(m.type) && re.test(m.text));
        },
        lastDone: (...names) => lastWas(['done'], names),
        lastFailed: (...names) => lastWas(['failed', 'stuck'], names),
        combatLevel: p?.combatLevel ?? 0,
        coins: countItems(s, COINS),
        purse: ctx.purse ?? NO_PURSE,
        questStarted: id => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            return questProgress(s, id) === 'started';
        },
        journalSays: (id, pat) => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            const text = journalSeen.text(id);
            return text === undefined ? undefined : stateless(pat).test(text);
        },
        journalText: id => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            return journalSeen.text(id);
        },
        journalAge: id => {
            if (!QUESTS[id]) throw new Error(`unknown quest "${id}"; see QUESTS in lib/quests.ts`);
            return journalSeen.age(id);
        },
        slayer,
        outpaced: spec => pace?.crowd(spec.key),
        workedAt: spec => pace?.seen(spec.key) !== undefined,
        crowdAt: area => ctx.crowds?.at(area),
        ...(ctx.running !== undefined && { running: ctx.running }),
    };
}

/** The view of `s` a plan run's predicates read: its phases' runs, its last run and its memories as they stand. */
export const viewOf = (run: PlanRun, s: BotWorldState): PlanView => viewWith(run, s, {});

/** `viewOf` with some of what the run has done so far put otherwise. */
export const viewWith = (
    run: PlanRun,
    s: BotWorldState,
    other: Partial<Pick<PlanViewContext, 'summaries' | 'last' | 'counted' | 'running'>>,
): PlanView =>
    planView(s, {
        def: run.def,
        summaries: run.summaries,
        last: run.last,
        bank: run.bankSeen.counts(),
        shelves: run.shelves,
        thefts: run.thefts,
        journal: run.journalSeen,
        slayer: run.slayerSeen.task(),
        pace: run.pace,
        crowds: run.opts.crowds,
        counted: run.counted,
        tally: name => run.tally(name),
        waitsOut: run.opts.waitsOut === true,
        ...(run.opts.purse && { purse: run.opts.purse }),
        ...other,
    });
