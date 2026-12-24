// The `unsupplied-item` plan warning (read by plan-warnings.ts): a plan that consumes a named item no phase produces
// and no declaration covers. Such a plan only works from the save it was proven on (witchs-potion's Burnt meat came
// from its library save and nowhere in the plan).
//
// Two ways an item is consumed, both read as the plan states them:
//   - a phase's params name it as an input: a `use` of an item on a loc or NPC (`talk`, `interact`), the food a
//     `cooking` phase cooks, the logs a `firemaking` phase burns;
//   - the plan's source tests the pack for it (`v.inv('Burnt meat') > 0`): a `when` that waits for an item gates the
//     phase that hands it in, and no phase may ever fetch it.
// An item is supplied when a phase produces it, however the phase's order stands (order is priority, not time), or
// `needs`, `bankNeeds`, `kit` or a phase's `obtains` names it. A phase produces what its params name as a pick, pickup,
// purchase, loot or bank withdrawal, and what its task makes of its own: a gather task its resource (logs, ore, raw
// fish), a skilling task anything (its products have too many names to list). Only items a skill makes are read (MADE_ITEM):
// a miss is better than a false positive.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './env';
import { isIntent, pattern, tiers } from './intents';
import type { PlanDef, PlanNeed } from './plan';

type Phase = PlanDef['phases'][number];
type Params = Record<string, unknown>;

const asParams = (p: unknown): Params => (p && typeof p === 'object' ? (p as Params) : {});
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
/** The strings of `key` in each entry of the list `p[list]` (`withdraw: [{ item }]`), and every item an intent there may mean. */
const entryStrings = (p: Params, list: string, key: string): string[] =>
    asList(p[list]).flatMap(e => {
        if (isIntent(e)) return tiers(e);
        const { [key]: v, fill } = asParams(e);
        if (isIntent(fill)) return tiers(fill);
        return typeof v === 'string' ? [v] : [];
    });
const strings = (v: unknown): string[] => asList(v).filter((x): x is string => typeof x === 'string');

/** Items nobody plans a supply for. */
const IGNORED = new Set(['coins']);
/**
 * Items a skill makes or a gather yields (burnt meat, raw fish, logs, ore, bars, planks, herbs, unfinished potions):
 * only these are read as unsupplied. A quest item (a key, a portrait, a message) is as likely handed over by a
 * conversation, a loc or a ground spawn whose params do not name it, so only skill-made items are read.
 */
const MADE_ITEM = /^(burnt|cooked|raw|uncut|grimy|clean) |(logs?|ore|bar|planks?)$|\(unf\)$|^(ashes|clay|coal)$/i;
/** An anchored plain name (`^Burnt meat$`) as the name; undefined for a pattern with any other regex syntax. */
function plainName(spec: string): string | undefined {
    const name = spec.trim().replace(/^\^/, '').replace(/\$$/, '');
    return name && !/[\\.*+?()[\]{}|^$]/.test(name) ? name : undefined;
}

/** What a skilling task makes that no param names: a gather task its resource, a transforming one (`/./`) anything; a task not listed makes nothing by itself. */
const MADE: Record<string, RegExp | undefined> = {
    woodcutting: /logs?$/i,
    mining: /(ore|clay|coal|essence|gem|uncut .*)$/i,
    fishing: /^(raw .*|oyster|seaweed|casket)$/i,
    cooking: /^(cooked|burnt) /i,
    firemaking: /^ashes$/i,
    thieving: /./,
    smithing: /./,
    crafting: /./,
    fletching: /./,
    herblore: /./,
    spinning: /./,
    runecraft: /./,
    'runecraft-loop': /./,
    fill: /./,
    items: /./,
    'spell-items': /./,
    'essence-mine': /./,
};

/** The names `phase.obtains` gives, an intent's every item among them. */
export const obtainedNames = (phase: Phase): string[] =>
    (phase.obtains ?? []).flatMap(o => (isIntent(o) ? tiers(o) : o));

/** Whether `phase` produces the item (lower-case `name`): by a param naming it, or by what its task makes. */
export function produces(phase: Phase, name: string): boolean {
    const p = asParams(phase.params);
    const task = phase.task.name;
    if (obtainedNames(phase).some(o => o.toLowerCase() === name)) return true;
    // a mark that carries one thing: a Man's coins; a drop, which makes nothing
    if ((task === 'thieving' || task === 'items') && phase.obtains) return false;
    const named: string[] = [];
    switch (task) {
        case 'pick':
            named.push(...strings([p.item]));
            break;
        case 'pickup':
            named.push(...entryStrings(p, 'items', 'item'));
            break;
        case 'shop':
            named.push(...entryStrings(p, 'buy', 'item'));
            break;
        case 'combat':
        case 'stall':
            named.push(...strings(p.loot));
            break;
        case 'bank':
            named.push(...entryStrings(p, 'withdraw', 'item'), ...entryStrings(p, 'kit', 'item'));
            break;
        case 'talk':
        case 'interact': {
            // a conversation or an op may hand over an item its params name; the `use` is the one that takes items
            const { use: _use, ...rest } = p;
            if (JSON.stringify(rest).toLowerCase().includes(name)) return true;
            break;
        }
    }
    if (named.some(n => plainName(n)?.toLowerCase() === name)) return true;
    return MADE[task]?.test(name) ?? false;
}

/** The items the phase's params consume, as a task states them. */
function consumedBy(phase: Phase): string[] {
    const p = asParams(phase.params);
    switch (phase.task.name) {
        case 'talk':
            return strings(asList(asParams(p.use).items));
        case 'interact':
            return strings([asParams(p.use).item]);
        case 'cooking':
            return strings([p.food]);
        case 'firemaking':
            return strings([p.logs]);
    }
    return [];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The item names the plan's source tests the pack for with no test for its absence: `v.inv('Burnt meat') > 0`,
 * `has(v, 'Burnt meat')` (plans/lib/view.ts), or a local helper that wraps one (`const hasBurnt = v => has(v, ...)`).
 * An item the plan also tests as missing (`!has(v, 'Onion')`, `inv('Onion') === 0`, `!hasOnion(v)`) is one it goes to
 * fetch, by a phase whose params need not name it (a conversation that hands it over, a loc that gives it), so a missing
 * producer is no evidence there.
 */
function waitedOnItems(source: string | undefined): string[] {
    if (!source) return [];
    const items = new Set(
        [...source.matchAll(/(?:\.inv\(|\bhas\(\s*\w+\s*,)\s*(['"`])((?:(?!\1).)+)\1/g)].map(m => m[2]!),
    );
    return [...items].filter(item => {
        const lit = `['"\`]${escapeRe(item)}['"\`]`;
        const helpers = [
            ...source.matchAll(
                new RegExp(
                    `(?:const|function)\\s+(\\w+)\\s*=?[^;{]*?(?:\\.inv\\(|\\bhas\\(\\s*\\w+\\s*,)\\s*${lit}`,
                    'g',
                ),
            ),
        ].map(m => m[1]!);
        const direct = new RegExp(
            `!\\s*has\\(\\s*\\w+\\s*,\\s*${lit}|\\.inv\\(\\s*${lit}\\s*\\)\\s*(?:===?\\s*0|<\\s*1|<=\\s*0)`,
        );
        const viaHelper = helpers.some(h => new RegExp(`!\\s*${escapeRe(h)}\\(`).test(source));
        return !direct.test(source) && !viaHelper;
    });
}

const covers = (n: PlanNeed, name: string): boolean => pattern(n.item).test(name);

/** The `unsupplied-item` warnings of a plan, one per item. `source` is the plan file's text (without it only the phases' params are read). */
export function unsuppliedItems(def: PlanDef, source?: string): string[] {
    const declared = [...(def.needs ?? []), ...(def.bankNeeds ?? []), ...(def.kit ?? [])];
    const found = new Map<string, { item: string; by: string }>();
    const note = (item: string, by: string) => {
        const name = item.toLowerCase();
        if (!IGNORED.has(name) && MADE_ITEM.test(item) && !found.has(name)) found.set(name, { item, by });
    };
    for (const p of def.phases)
        for (const spec of consumedBy(p)) {
            const item = plainName(spec);
            if (item) note(item, `phase "${p.name}" (${p.task.name}) consumes it`);
        }
    for (const item of waitedOnItems(source)) note(item, 'its phases wait on it in the pack');
    const out: string[] = [];
    for (const [name, { item, by }] of found) {
        if (declared.some(n => covers(n, name)) || def.phases.some(p => produces(p, name))) continue;
        out.push(
            `unsupplied-item: ${item} (${by}) but no phase obtains it and \`needs\`, \`bankNeeds\` and \`kit\` do not name it: ` +
                'a run from another save never gets it; add a phase that fetches or makes it, or declare it (`bankNeeds`, `kit`, a phase `obtains`)',
        );
    }
    return out;
}

// Coins: a plan that buys is held to a price, since coins have no producer a name can show. The price comes from the
// shop's page in wiki/shops (generated game data), by the shopkeeper's name.

/** Buys totalling less than this are not warned: a few gp is a quest's pocket change, not a supply to plan. */
const COINS_WARN_MIN_GP = 100;

/** What `npc` (lower-case) asks for `item` (lower-case), in gp, or undefined when no shop page says. */
type PriceOf = (npc: string, item: string) => number | undefined;

let prices: Map<string, Map<string, number>> | undefined;
/** The cheapest quoted price per shopkeeper and item, from wiki/shops/*.md (read once). */
export const wikiPrice: PriceOf = (npc, item) => {
    if (!prices) {
        prices = new Map();
        const dir = join(REPO_ROOT, 'wiki/shops');
        for (const file of existsSync(dir) ? readdirSync(dir) : []) {
            const text = readFileSync(join(dir, file), 'utf8');
            const owner = /\*\*Owner\*\* \| \[([^\]]+)\]/.exec(text)?.[1]?.toLowerCase();
            if (!owner) continue;
            const shop = prices.get(owner) ?? new Map<string, number>();
            for (const m of text.matchAll(/^\| \[([^\]]+)\]\([^)]*\) \| [^|]* \| ([\d,]+) gp \|/gm)) {
                const gp = Number(m[2]!.replace(/,/g, ''));
                const key = m[1]!.toLowerCase();
                shop.set(key, Math.min(shop.get(key) ?? Infinity, gp));
            }
            prices.set(owner, shop);
        }
    }
    return prices.get(npc)?.get(item);
};

/** Whether the phase hands the plan coins of its own (thieving, a sale, loot or a pick-up of Coins). */
export function earnsCoins(phase: Phase): boolean {
    const p = asParams(phase.params);
    if (obtainedNames(phase).some(o => o.toLowerCase() === 'coins')) return true;
    switch (phase.task.name) {
        case 'thieving':
            return true;
        case 'shop':
            return asList(p.sell).length > 0;
        case 'combat':
            return strings(p.loot).some(l => plainName(l)?.toLowerCase() === 'coins');
        case 'pickup':
            return entryStrings(p, 'items', 'item').some(l => plainName(l)?.toLowerCase() === 'coins');
    }
    return false;
}

/** The coins a bank phase withdraws, or 0. */
const withdrawnCoins = (phase: Phase): number =>
    phase.task.name !== 'bank'
        ? 0
        : asList(asParams(phase.params).withdraw).reduce<number>((n, e) => {
              const w = asParams(e);
              return typeof w.item === 'string' && w.item.toLowerCase() === 'coins' ? n + (Number(w.count) || 0) : n;
          }, 0);

/**
 * The `unsupplied-item` warning for Coins: the plan's shop phases ask at least COINS_WARN_MIN_GP gp, more than
 * anything covers. Covered is coins
 * declared (`needs`, `bankNeeds`, `kit` of Coins with a count of at least the price, or none), a `requires` label that
 * names coins, a phase that earns them (thieving, a sale, Coins looted or picked up), or a bank phase that withdraws
 * at least the price: a withdrawal asks for it, and only a declared `bankNeeds` knows the bank holds it, so a plan
 * that relies on a withdrawal alone is still told.
 */
export function unsuppliedCoins(def: PlanDef, priceOf: PriceOf = wikiPrice): string[] {
    let total = 0;
    const lines: string[] = [];
    for (const phase of def.phases) {
        if (phase.task.name !== 'shop') continue;
        const p = asParams(phase.params);
        const npc = typeof p.npc === 'string' ? plainName(p.npc)?.toLowerCase() : undefined;
        if (!npc) continue;
        for (const e of asList(p.buy)) {
            const b = asParams(e);
            if (typeof b.item !== 'string') continue;
            const price = priceOf(npc, b.item.toLowerCase());
            if (price === undefined) continue;
            const cost = price * (Number(b.count) || 1);
            total += cost;
            lines.push(`${b.item} x${Number(b.count) || 1} from ${npc} costs ${cost} (phase "${phase.name}")`);
        }
    }
    if (total < COINS_WARN_MIN_GP) return [];
    const declared = [...(def.needs ?? []), ...(def.bankNeeds ?? []), ...(def.kit ?? [])].filter(n =>
        covers(n, 'coins'),
    );
    if (declared.some(n => n.count === undefined || n.count >= total)) return [];
    if (Object.keys(def.requires ?? {}).some(l => /\b(coins|gp)\b/i.test(l))) return [];
    if (def.phases.some(earnsCoins)) return [];
    const drawn = def.phases.reduce((n, ph) => n + withdrawnCoins(ph), 0);
    return [
        `unsupplied-item: Coins (the plan buys ${total} gp: ${lines.join('; ')}) but nothing guarantees them: ` +
            (drawn >= total
                ? `a bank phase withdraws ${drawn} but \`bankNeeds\` does not name Coins, so a bank with fewer ends the plan with no phase to run; `
                : 'no phase earns them and `needs`, `bankNeeds` and `kit` do not name them; ') +
            "declare `bankNeeds: [{ item: 'Coins', count }]` (or `needs`) or add a phase that earns them",
    ];
}
