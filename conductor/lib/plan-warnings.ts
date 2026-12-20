// Warnings about a plan that only works from the state it was proven in. Not errors (lib/plan-lint.ts holds those and
// fails the plan test): a plan may be right to rely on a bank it set up itself. Two shapes, both seen to cost a run:
//   assumed-items  a phase withdraws or wields an item no earlier phase obtains and `needs` or `bankNeeds` does not name
//                  (`bankNeeds` is for banked items, as `needs` sees the pack and worn gear only; a `requires` label
//                  naming it also counts, and so does a phase's `obtains`)
//                  (waterfall-quest's `bank-gear` assumed a Rune scimitar and an adamant set: 43 min lost);
//   dirty-pack     a gather phase (mining, woodcutting, fishing, thieving) that stops on a full pack feeds a later carry
//                  or bank, with no phase before it that clears the pack on a free-slots test (priest-in-peril carried
//                  3 essence a trip with a pack of junk: 14 min for a 4 min job).
//   mixed-pack    a gather phase that stops on a full pack and can run right after a different gather phase (round the
//                 loop too) with nothing between that clears the pack (a bank, a burn, a cook, a fletch...): the first
//                 gather's haul is still there and the second one's hauls shrink (fm-wc-99: 17 logs left by
//                 `chop-trees` made the Draynor willow hauls 8 logs, not 25).
// All read the plan as loaded (phase params, `needs`) and the text of each `when`; the lint is a heuristic, so it warns.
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

/** Tasks that use up or put away what a gather phase left in the pack. */
const CONSUMER_TASKS = new Set([
    'bank',
    'firemaking',
    'cooking',
    'fletching',
    'smithing',
    'crafting',
    'herblore',
    'spinning',
    'runecraft',
    'prayer',
]);
type Phase = PlanDef['phases'][number];
/** A gather phase's `onFull` as its task parses it; undefined for any other phase. */
const gatherOnFull = (p: Phase): unknown => {
    if (!GATHER_TASKS.has(p.task.name)) return undefined;
    const parsed = p.task.params.safeParse(p.params);
    return parsed.success ? (parsed.data as Params).onFull : undefined;
};

const search = (p: { params: unknown }) => JSON.stringify(p.params ?? {}).toLowerCase();

/** The warnings for a plan, empty when it states its assumptions and clears its pack. */
export function planWarnings(def: PlanDef): string[] {
    const out: string[] = [];
    const needs = [...(def.needs ?? []), ...(def.bankNeeds ?? [])];
    // `needs` reads the pack and worn gear only: what a plan withdraws from the bank is stated by `bankNeeds`
    // (a `requires` label naming the item is still taken, for the plans that state it that way)
    const requireLabels = Object.keys(def.requires ?? {}).map(l => l.toLowerCase());

    // assumed-items
    const missing: string[] = [];
    def.phases.forEach((p, i) => {
        for (const item of itemsAssumed(p.params)) {
            if (needs.some(n => needCovers(n, item)) || requireLabels.some(l => l.includes(item.toLowerCase())))
                continue;
            const lower = item.toLowerCase();
            // a phase that declares it `obtains` the item counts wherever it stands: it may run on the way round the loop
            const obtained =
                def.phases.slice(0, i).some(q => search(q).includes(lower)) ||
                def.phases.some(q => q.obtains?.some(o => o.toLowerCase() === lower));
            if (!obtained && !missing.includes(item)) missing.push(item);
        }
    });
    if (missing.length > 0)
        out.push(
            `assumed-items: ${needs.length ? 'needs does not name' : 'no needs;'} ${missing.join(', ')} ` +
                '(withdrawn or wielded with no earlier phase that obtains it): a run from another save fails late: name them in `needs` (pack or worn) or `bankNeeds` (pack, worn and bank)',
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

    // mixed-pack: each stop-on-full gather phase against the nearest earlier phase (round the loop) that gathers too
    const n = def.phases.length;
    // a phase that uses up leftovers on an item test alone (`v.inv('Logs') > 0`, no full-pack test) drains the pack
    // wherever the plan lists it, as fm-wc-99's `burn-leftover` does
    const drains = def.phases.some(q => {
        const w = whenText(q);
        return (
            q.task.name !== 'bank' && CONSUMER_TASKS.has(q.task.name) && /\.inv\(/.test(w) && !/\.(full|free)\b/.test(w)
        );
    });
    def.phases.forEach((p, j) => {
        if (drains || gatherOnFull(p) !== 'stop' || testsFree(whenText(p))) return;
        // a gather bound to a count it checks (`when` and `until` on `v.inv(...)`) is not hauling full packs
        if (typeof p.until === 'function' && /\.inv\(/.test(whenText(p))) return;
        for (let back = 1; back < n; back++) {
            const q = def.phases[(((j - back) % n) + n) % n]!;
            if (CONSUMER_TASKS.has(q.task.name)) return;
            const onFull = gatherOnFull(q);
            if (onFull === undefined) continue;
            // a gather that drops or carries on leaves no haul
            if (onFull !== 'stop') return;
            out.push(
                `mixed-pack: phase "${p.name}" (${p.task.name}, onFull stop) can run right after "${q.name}" (${q.task.name}, onFull stop) ` +
                    'with no bank, burn, cook or fletch phase between: the earlier haul is still in the pack and shrinks this one; clear it between them',
            );
            return;
        }
    });
    return out;
}
