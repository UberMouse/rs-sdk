// Warnings about a plan that only works from the state it was proven in. Not errors (lib/plan-lint.ts holds those and
// fails the plan test): a plan may be right to rely on a bank it set up itself. Two shapes, both seen to cost a run:
//   assumed-items  a phase withdraws or wields an item no earlier phase obtains and `needs` does not name
//                  (a `requires` label naming it also counts, as `needs` sees the pack and worn gear only)
//                  (waterfall-quest's `bank-gear` assumed a Rune scimitar and an adamant set: 43 min lost);
//   dirty-pack     a gather phase (mining, woodcutting, fishing, thieving) that stops on a full pack feeds a later carry
//                  or bank, with no phase before it that clears the pack on a free-slots test (priest-in-peril carried
//                  3 essence a trip with a pack of junk: 14 min for a 4 min job).
// Both read the plan as loaded (phase params, `needs`) and the text of each `when`; the lint is a heuristic, so it warns.
import type { PlanDef, PlanNeed } from './plan';

/** Gathering tasks whose `onFull: 'stop'` ends the run on a full pack, keeping the haul for a later phase. */
const GATHER_TASKS = new Set(['mining', 'woodcutting', 'fishing', 'thieving']);
/** Items nobody plans a need for. */
const IGNORED_ITEMS = new Set(['coins']);

type Params = Record<string, unknown>;
const asParams = (p: unknown): Params => (p && typeof p === 'object' ? (p as Params) : {});

/** The item names a phase's raw params withdraw or wield: bank `withdraw`, `weapon`, `equip`. */
export function itemsAssumed(params: unknown): string[] {
    const p = asParams(params);
    const out: string[] = [];
    if (Array.isArray(p.withdraw))
        for (const w of p.withdraw) {
            const item = asParams(w).item;
            if (typeof item === 'string') out.push(item);
        }
    if (typeof p.weapon === 'string') out.push(p.weapon);
    if (Array.isArray(p.equip)) for (const e of p.equip) if (typeof e === 'string') out.push(e);
    // an `equip` entry may be an anchored pattern ('^Silverlight$')
    return out.map(i => i.replace(/^\^/, '').replace(/\$$/, '')).filter(i => !IGNORED_ITEMS.has(i.toLowerCase()));
}

const needCovers = (n: PlanNeed, item: string): boolean =>
    typeof n.item === 'string'
        ? n.item.toLowerCase() === item.toLowerCase()
        : new RegExp(n.item.source, 'i').test(item);

const whenText = (p: { when?: unknown }): string => (typeof p.when === 'function' ? p.when.toString() : '');
/** Whether a `when` tests free slots (`v.free < 20`, `v.free >= 26`). */
const testsFree = (when: string) => /\.free\b/.test(when);

/** A bank phase that deposits everything but a keep list: it clears the pack. */
const clearsPack = (p: { task: { name: string }; params: unknown }) =>
    p.task.name === 'bank' && Array.isArray(asParams(p.params).depositAllExcept);

/**
 * Whether a phase's `when` holds only until it has run once (`v.runs('bank-1') === 0`, no `free` test): it clears the
 * pack at the start and never again.
 */
const startOnly = (p: { name: string; when?: unknown }) => {
    const when = whenText(p);
    const own = p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return !testsFree(when) && new RegExp(`runs\\(\\s*['"\`]${own}['"\`]\\s*\\)\\s*(===?|<)\\s*[01]`).test(when);
};

const search = (p: { params: unknown }) => JSON.stringify(p.params ?? {}).toLowerCase();

/** The warnings for a plan, empty when it states its assumptions and clears its pack. */
export function planWarnings(def: PlanDef): string[] {
    const out: string[] = [];
    const needs = def.needs ?? [];
    // `needs` reads the pack and worn gear only: what a plan withdraws from the bank is stated by a `requires` entry
    const requireLabels = Object.keys(def.requires ?? {}).map(l => l.toLowerCase());

    // assumed-items
    const missing: string[] = [];
    def.phases.forEach((p, i) => {
        for (const item of itemsAssumed(p.params)) {
            if (needs.some(n => needCovers(n, item)) || requireLabels.some(l => l.includes(item.toLowerCase())))
                continue;
            const earlier = def.phases.slice(0, i).some(q => search(q).includes(item.toLowerCase()));
            if (!earlier && !missing.includes(item)) missing.push(item);
        }
    });
    if (missing.length > 0)
        out.push(
            `assumed-items: ${def.needs?.length ? 'needs does not name' : 'no needs;'} ${missing.join(', ')} ` +
                '(withdrawn or wielded with no earlier phase that obtains it): a run from another save fails late: name them in `needs` (pack or worn) or a `requires` entry (bank, `v.bank(...)`)',
        );

    // dirty-pack
    def.phases.forEach((p, i) => {
        if (!GATHER_TASKS.has(p.task.name)) return;
        const parsed = p.task.params.safeParse(p.params);
        if (!parsed.success || (parsed.data as Params).onFull !== 'stop') return;
        if (testsFree(whenText(p))) return;
        const before = def.phases.slice(0, i);
        const clears = before.filter(q => clearsPack(q) || testsFree(whenText(q)));
        if (clears.length === 0)
            out.push(
                `dirty-pack: phase "${p.name}" (${p.task.name}, onFull stop) feeds a later phase with no earlier bank phase ` +
                    'that clears the pack (depositAllExcept) and no `when` on `v.free`: a pack of junk shrinks every haul',
            );
        else if (clears.every(startOnly))
            out.push(
                `dirty-pack: phase "${p.name}" (${p.task.name}, onFull stop) is cleared only by ${clears.map(q => `"${q.name}"`).join(', ')}, ` +
                    'which runs once: a resumed run, or junk picked up since, reaches it with a dirty pack; re-clear on a `v.free < N` `when`',
            );
    });
    return out;
}
