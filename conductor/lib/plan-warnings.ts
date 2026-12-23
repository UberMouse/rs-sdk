// Warnings about a plan that only works from the state it was proven in. Not errors (tools/lib/plan-lint.ts holds those and
// fails the plan test): a plan may be right to rely on a bank it set up itself. Two shapes, both seen to cost a run:
//   assumed-items  a phase withdraws or wields an item no earlier phase obtains and `needs` or `bankNeeds` does not name
//                  (`bankNeeds` is for banked items, as `needs` sees the pack and worn gear only; a `requires` label
//                  naming it also counts, and so does a phase's `obtains`; an item a phase lists in `optionalItems`
//                  is not assumed)
//                  (waterfall-quest's `bank-gear` assumed a Rune scimitar and an adamant set: 43 min lost);
//   kit-assumed    a phase whose task refuses to start without a tool (axe, pickaxe, knife, tinderbox, hammer, coins to
//                  buy) that no `kit` or `needs` entry and no earlier phase obtains (a `bankNeeds` tool that a bank phase
//                  withdraws is supplied, and so are coins when a phase earns them);
//   dirty-pack     a gather phase (mining, woodcutting, fishing, thieving) that stops on a full pack feeds a later carry
//                  or bank, with no phase before it that clears the pack on a free-slots test (priest-in-peril carried
//                  3 essence a trip with a pack of junk: 14 min for a 4 min job).
//   mixed-pack    a gather phase that stops on a full pack and can run right after a different gather phase (round the
//                 loop too) with nothing between that clears the pack (a bank, a burn, a cook, a fletch...): the first
//                 gather's haul is still there and the second one's hauls shrink (fm-wc-99: 17 logs left by
//                 `chop-trees` made the Draynor willow hauls 8 logs, not 25).
//   setup-*        a combat phase whose setup a strong player would fix (lib/setup-audit.ts).
//   unsupplied-item  an item a phase consumes (a `use`, the food cooked) or the plan waits on (`v.inv('X')`) that no phase
//                  obtains and no `needs`, `bankNeeds`, `kit` or `obtains` names; also Coins, when a shop phase buys for
//                  more than any declaration, earning phase or withdrawal covers (lib/plan-supply.ts).
//   weapon-vs-style  a combat phase whose weapon (or the kit's) cannot train its `skill`: Ranged with no weapon or ammo, a
//                  bow with bolts, a crossbow with arrows, a melee skill with a thrown weapon or only a bow in the kit.
//   coverage-*     levels or Slayer task kinds no phase handles, a `minutes:` budget (lib/plan-coverage.ts).
//   no-progress    the plan's `until` reads nothing that moves on the way (no `level`, `xp` or `bank`: a drop, a
//                  finished task, a quest flag) and it declares no `progress`: the run watchdog can't tell a slow hunt
//                  from a stuck one, so it waits the full 30-minute stall (lib/run-watchdog.ts).
// All read the plan as loaded (phase params, `needs`) and the text of each `when`; the lint is a heuristic, so it warns.
import { type PlanDef, type PlanNeed, type PlanView, staticParams } from './plan';
import type { CombatParams } from '../tasks/combat/params';
import { itemData } from './combat-data';
import { isIntent, pattern, tiers } from './intents';
import { coverageWarnings } from './plan-coverage';
import { earnsCoins, obtainedNames, unsuppliedCoins, unsuppliedItems } from './plan-supply';
import {
    ARMOUR_SLOTS,
    auditSetup,
    formatSetupWarning,
    PLAN_ACCOUNT,
    styleOf,
    type SetupAccount,
    type SetupPhase,
    type SetupWarning,
} from './setup-audit';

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

const needCovers = (n: PlanNeed, item: string): boolean => pattern(n.item).test(item);

const whenText = (p: { when?: unknown }): string => (typeof p.when === 'function' ? p.when.toString() : '');
/** Whether a `when` tests free slots (`v.free < 20`, `v.free >= 26`). */
const testsFree = (when: string) => /\.free\b/.test(when);

/** A bank phase that deposits everything but a keep list: it clears the pack. */
const clearsPack = (p: { task: { name: string }; params: unknown }) =>
    p.task.name === 'bank' && Array.isArray(asParams(staticParams(p)).depositAllExcept);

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
    const parsed = p.task.params.safeParse(staticParams(p));
    return parsed.success ? (parsed.data as Params).onFull : undefined;
};

const search = (p: { params: unknown }) => JSON.stringify(staticParams(p)).toLowerCase();

/** A tool a task's preflight refuses to start without: how an item name is told to be it, and sample names a pattern is tried on. */
interface Tool {
    label: string;
    is: RegExp;
    samples: string[];
}
const AXE: Tool = { label: 'an axe', is: /(^|\s)axe$/i, samples: ['Bronze axe', 'Rune axe'] };
const PICKAXE: Tool = { label: 'a pickaxe', is: /pickaxe$/i, samples: ['Bronze pickaxe', 'Rune pickaxe'] };
const KNIFE: Tool = { label: 'a knife', is: /^knife$/i, samples: ['Knife'] };
const TINDERBOX: Tool = { label: 'a tinderbox', is: /^tinderbox$/i, samples: ['Tinderbox'] };
const HAMMER: Tool = { label: 'a hammer', is: /^hammer$/i, samples: ['Hammer'] };
const COINS: Tool = { label: 'coins', is: /^coins$/i, samples: ['Coins'] };

const listOf = (p: Params, key: string): Params[] =>
    Array.isArray(p[key]) ? (p[key] as unknown[]).filter((x): x is Params => typeof x === 'object' && !!x) : [];

/** The items an entry of a bank or shop param means: an intent, or `item` naming one or an intent. */
const namesIn = (e: Params): readonly string[] =>
    isIntent(e) ? tiers(e) : isIntent(e.item) ? tiers(e.item) : typeof e.item === 'string' ? [e.item] : [];

/** The tool a phase of `task` with `params` needs from the pack at its start, from the task's own preflight. */
function toolOf(task: string, params: Params): Tool | undefined {
    switch (task) {
        case 'woodcutting':
            return AXE;
        case 'mining':
            return PICKAXE;
        case 'fletching':
            return KNIFE;
        case 'firemaking':
            return TINDERBOX;
        case 'smithing':
            return params.product !== undefined ? HAMMER : undefined;
        case 'shop':
            return listOf(params, 'buy').length > 0 && listOf(params, 'sell').length === 0 ? COINS : undefined;
    }
    return undefined;
}

/** Whether `phase` brings `tool` into the pack: a bank withdraw or kit entry, a pickup, or a shop purchase of it. */
function obtains(phase: PlanDef['phases'][number], tool: Tool): boolean {
    const params = staticParams(phase) as Params;
    const names = (key: string) => listOf(params, key).flatMap(namesIn);
    const isTool = (name: string) => tool.is.test(name);
    // Computed params cannot be read here: a phase says what it fetches with `obtains`.
    if (typeof phase.params === 'function' && obtainedNames(phase).some(isTool)) return true;
    switch (phase.task.name) {
        case 'bank':
            return names('withdraw').some(isTool) || names('kit').some(isTool);
        case 'pickup':
            return names('items').some(isTool);
        case 'shop':
            return names('buy').some(isTool);
    }
    return false;
}

/**
 * Warnings about a plan that are not errors (a plan may meet the tool some other way): `kit-assumed` for a phase whose
 * task refuses to start without a tool (axe, pickaxe, knife, tinderbox, hammer, coins to buy) that no `kit` or `needs`
 * entry and no earlier phase obtains (a bank withdraw, a pickup, a shop purchase). A tool `bankNeeds` names and some
 * bank phase withdraws is supplied, as are coins some phase earns, wherever they stand. Phase order is the plan's priority
 * order, which is not always the order of time: a warning on a plan that fetches the tool in a later phase is its
 * author's to read.
 */
function kitAssumed(def: PlanDef): string[] {
    const withdrawn = (n: PlanNeed) =>
        def.phases.some(
            p =>
                p.task.name === 'bank' &&
                listOf(staticParams(p) as Params, 'withdraw')
                    .flatMap(namesIn)
                    .some(name => needCovers(n, name)),
        );
    const declared = [...(def.kit ?? []), ...(def.needs ?? []), ...(def.bankNeeds ?? []).filter(withdrawn)];
    const covered = (tool: Tool) =>
        declared.some(({ item }) =>
            typeof item === 'string' ? tool.is.test(item) : tool.samples.some(s => pattern(item).test(s)),
        );
    const out: string[] = [];
    def.phases.forEach((p, i) => {
        const tool = toolOf(p.task.name, staticParams(p) as Params);
        if (!tool || covered(tool) || def.phases.slice(0, i).some(e => obtains(e, tool))) return;
        if (tool === COINS && def.phases.some(earnsCoins)) return;
        out.push(
            `kit-assumed: phase "${p.name}" (${p.task.name}) needs ${tool.label} in the pack and no \`kit\`/\`needs\` entry or earlier phase obtains it: declare it in \`kit\``,
        );
    });
    return out;
}

/**
 * The setup faults of a plan's combat phases, read from their params and what the plan itself says it holds or
 * fetches (`needs`, `bankNeeds`, `kit`, bank withdrawals): armour such a list names is taken as worn when every combat
 * phase of the plan trains the same style (a plan that mixes styles may rightly bank a plate for the melee phase).
 * The account's levels and holdings are unknown, so the rules that need them (a better item held, a better weapon, a
 * better ammo) do not run, and the prayer rules are conditions on the Prayer level.
 */
export function planSetupWarnings(def: PlanDef): { phase: string; warning: SetupWarning }[] {
    const combat = def.phases.flatMap(p => {
        if (p.task.name !== 'combat') return [];
        const parsed = p.task.params.safeParse(staticParams(p));
        return parsed.success ? [{ name: p.name, params: parsed.data as SetupPhase }] : [];
    });
    if (combat.length === 0) return [];
    const styles = new Set(combat.map(c => styleOf(c.params.skill)));
    const named = [...(def.needs ?? []), ...(def.bankNeeds ?? []), ...(def.kit ?? [])].flatMap(n =>
        typeof n.item === 'string' ? [n.item] : [],
    );
    const assumed = [...named, ...def.phases.flatMap(p => itemsAssumed(staticParams(p)))];
    const worn =
        styles.size === 1
            ? assumed.filter(n => {
                  const slot = itemData(n)?.slot;
                  return slot !== undefined && ARMOUR_SLOTS.includes(slot);
              })
            : [];
    const account: SetupAccount = { ...PLAN_ACCOUNT, worn };
    return combat.flatMap(c => auditSetup(c.params, account).map(warning => ({ phase: c.name, warning })));
}

/** Weapons that fire or throw: their styles train Ranged, never a melee skill. */
const THROWN_CATEGORIES = new Set(['weapon_thrown', 'weapon_javelin']);
const RANGED_CATEGORIES = new Set(['weapon_bow', 'weapon_crossbow', ...THROWN_CATEGORIES]);

/**
 * `weapon-vs-style`: a combat phase whose gear cannot train its skill, from the params and the plan's declared kit
 * (`kit`, `needs`, `bankNeeds` names; a weapon the plan banks is not read, as no list of them is complete). A named
 * bow or crossbow on a melee skill, and a named non-ranged weapon on Ranged, are already `setup weapon-style` (lib/setup-audit.ts).
 */
function weaponVsStyle(def: PlanDef): string[] {
    const declared = [...(def.kit ?? []), ...(def.needs ?? []), ...(def.bankNeeds ?? [])].flatMap(n =>
        typeof n.item === 'string' ? [n.item] : [],
    );
    const kitWeapons = declared.flatMap(n => {
        const d = itemData(n);
        return d?.slot === 'weapon' && !d.skillingTool ? [d] : [];
    });
    const out: string[] = [];
    for (const p of def.phases) {
        if (p.task.name !== 'combat') continue;
        const parsed = p.task.params.safeParse(p.params ?? {});
        if (!parsed.success) continue;
        const given = parsed.data as CombatParams;
        const c: SetupPhase = { ...given, weapon: isIntent(given.weapon) ? tiers(given.weapon)[0]! : given.weapon };
        const weapon = c.weapon ? itemData(c.weapon) : undefined;
        const ammo = c.ammo ? itemData(c.ammo) : undefined;
        const say = (why: string) => out.push(`weapon-vs-style: phase "${p.name}" trains ${c.skill}: ${why}`);
        const style = styleOf(c.skill);
        if (style === 'ranged') {
            if (!c.weapon || !c.ammo)
                say(
                    `the task refuses a Ranged phase without \`weapon\` (a bow) and \`ammo\` (missing ${[!c.weapon && '`weapon`', !c.ammo && '`ammo`'].filter(Boolean).join(' and ')})`,
                );
            else if (weapon && ammo && weapon.category === 'weapon_bow' && ammo.category === 'bolts')
                say(`${c.weapon} is a bow and ${c.ammo} are bolts, which only a crossbow fires`);
            else if (weapon && ammo && weapon.category === 'weapon_crossbow' && ammo.category !== 'bolts')
                say(`${c.weapon} is a crossbow and ${c.ammo} is not a bolt`);
        } else if (style === 'melee') {
            if (weapon?.category && THROWN_CATEGORIES.has(weapon.category))
                say(`${c.weapon} is thrown, so its styles train Ranged, not ${c.skill}`);
            else if (
                !c.weapon &&
                kitWeapons.length > 0 &&
                kitWeapons.every(w => w.category && RANGED_CATEGORIES.has(w.category))
            )
                say(
                    `the only weapon the plan names (${kitWeapons.map(w => w.name).join(', ')}) fires or is thrown: no style of it trains ${c.skill}`,
                );
        }
    }
    return out;
}

/**
 * The setup warnings with the same text (a Slayer plan has a phase per skill and flick) as one line naming its phases:
 * the first few, then a count.
 */
function groupSetupWarnings(def: PlanDef): string[] {
    let found: ReturnType<typeof planSetupWarnings>;
    try {
        found = planSetupWarnings(def);
    } catch {
        return []; // the server data could not be read: the lint is advice, never a reason to fail the plan load
    }
    const groups = new Map<string, string[]>();
    for (const { phase, warning } of found) {
        const text = formatSetupWarning(warning);
        groups.set(text, [...(groups.get(text) ?? []), phase]);
    }
    return [...groups].map(([text, phases]) => {
        const shown = phases
            .slice(0, 3)
            .map(n => `"${n}"`)
            .join(', ');
        return `${text} (phase${phases.length > 1 ? 's' : ''} ${shown}${phases.length > 3 ? ` and ${phases.length - 3} more` : ''})`;
    });
}

/**
 * The reads an `until` makes, as the watchdog sees them (`planReads` keys: `bank(...)`, `level(...)`): it is
 * run once on a stand-in view where every read is 0, so reads behind a helper (`arrowsBanked(v)`) count too. Null when
 * it throws on the stand-in (iterating the state, say).
 */
function untilReads(until: (v: PlanView) => unknown): Set<string> | null {
    const seen = new Set<string>();
    const node = (path: string): unknown =>
        new Proxy(() => undefined, {
            get(_t, key) {
                // every read compares and adds as 0
                if (key === Symbol.toPrimitive) return () => 0;
                if (typeof key === 'symbol') return undefined;
                const at = path ? `${path}.${key}` : key;
                seen.add(at);
                return node(at);
            },
            apply: () => node(`${path}()`),
        });
    try {
        until(node('') as PlanView);
        return seen;
    } catch {
        return null;
    }
}

/**
 * A read the watchdog counts as moving on the way to the goal: a level or a banked count. Raw XP read from
 * `state.skills` is not one: the watchdog's reads hand arrays over unrecorded, so it never sees which skill.
 */
const measuredRead = (key: string) => /^(level|xp|bank)$/.test(key);
/** The same, from the `until`'s text, for one the stand-in cannot run. */
const MEASURED_TEXT = /\.(level|xp|bank)\(/;

/** The `no-progress` warning, when the plan's goal is one event and it declares no `progress`. */
function noProgress(def: PlanDef): string[] {
    if (typeof def.until !== 'function' || def.progress) return [];
    const reads = untilReads(def.until);
    if (reads ? [...reads].some(measuredRead) : MEASURED_TEXT.test(def.until.toString())) return [];
    return [
        'no-progress: the `until` reads nothing that moves on the way (no level, xp or bank) and there is no `progress`: ' +
            'the watchdog cannot tell a slow hunt from a stuck one and waits 30 minutes; declare `progress` ' +
            '(kills, Slayer task left, quest stage)',
    ];
}

/**
 * The warnings for a plan, empty when it states its assumptions and clears its pack. `source` is the plan file's text, which
 * the coverage checks (lib/plan-coverage.ts) read.
 */
export function planWarnings(def: PlanDef, source?: string): string[] {
    const out: string[] = [
        ...kitAssumed(def),
        ...unsuppliedItems(def, source),
        ...unsuppliedCoins(def),
        ...weaponVsStyle(def),
        ...groupSetupWarnings(def),
        ...coverageWarnings(def, source),
        ...noProgress(def),
    ];
    const needs = [...(def.needs ?? []), ...(def.bankNeeds ?? []), ...(def.kit ?? [])];
    // `needs` reads the pack and worn gear only: what a plan withdraws from the bank is stated by `bankNeeds`
    // (a `requires` label naming the item is still taken, for the plans that state it that way)
    const requireLabels = Object.keys(def.requires ?? {}).map(l => l.toLowerCase());

    // assumed-items
    const missing: string[] = [];
    const optional = new Set(def.phases.flatMap(p => p.optionalItems ?? []).map(o => o.toLowerCase()));
    def.phases.forEach((p, i) => {
        for (const item of itemsAssumed(staticParams(p))) {
            if (needs.some(n => needCovers(n, item)) || requireLabels.some(l => l.includes(item.toLowerCase())))
                continue;
            const lower = item.toLowerCase();
            // a phase that declares it `obtains` the item counts wherever it stands: it may run on the way round the loop
            const obtained =
                def.phases.slice(0, i).some(q => search(q).includes(lower)) ||
                optional.has(lower) ||
                def.phases.some(q => obtainedNames(q).some(o => o.toLowerCase() === lower));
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
        const parsed = p.task.params.safeParse(staticParams(p));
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
