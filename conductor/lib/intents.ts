// What a plan asks for when any of several items does ("the best axe"), instead of naming one. An intent is plain data
// (a family, restrictions on item properties, an order), so it can stand in a task's params and in a plan's `kit`. Which
// items it means comes from the game's own item data (lib/item-props.ts), and one pure function (`resolve`) reads it
// against what the account holds, has banked and may use. No code here knows a family: a new kind of item is one entry
// in FAMILIES. A plan that wants exactly one item goes on naming it.
import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import { gameItems, type Item, type Needs } from './item-props';
import { questProgress } from './quests';
import { exactName, findSkill } from './util';

const NUMBERS = [
    ...(['hands', 'speed', 'tier', 'level', 'value', 'heals', 'chop', 'mineDelay'] as const),
    ...(['stab', 'slash', 'crush', 'magic', 'range', 'strength', 'rangeStrength', 'prayer'] as const),
    ...(['stabDef', 'slashDef', 'crushDef', 'magicDef', 'rangeDef'] as const),
] satisfies readonly (keyof Item)[];
const WORDS = ['slot', 'category', 'styles', 'tool'] as const satisfies readonly (keyof Item)[];
const FLAGS = ['members', 'tradeable', 'stackable', 'poisoned', 'special'] as const satisfies readonly (keyof Item)[];
type NumberProp = (typeof NUMBERS)[number];
type Word<T> = T extends readonly (infer U)[] ? U : T;

/** What an item must be: every property named holds. An item without the property fails; of a list (`styles`) one must match. */
export type Where = { readonly [K in NumberProp]?: number | { readonly min?: number; readonly max?: number } } & {
    readonly [K in (typeof WORDS)[number]]?: Word<NonNullable<Item[K]>>;
} & { readonly [K in (typeof FLAGS)[number]]?: boolean };
/** The property the best has most of; `low`: least of. */
export type Order = NumberProp | { readonly low: NumberProp };

export interface Family {
    where: Where;
    by: Order;
    /** What using it needs: to `wield` it, or to `use` the tool. */
    gate: 'wield' | 'use';
}
export const FAMILIES = {
    axe: { where: { tool: 'axe' }, by: 'chop', gate: 'use' },
    pickaxe: { where: { tool: 'pickaxe' }, by: { low: 'mineDelay' }, gate: 'use' },
} as const satisfies Record<string, Family>;
export type FamilyName = keyof typeof FAMILIES;

/** The items and families intents are read against; a test makes up its own. */
export interface Catalogue {
    items: readonly Item[];
    families: Readonly<Record<string, Family>>;
}
const game = (): Catalogue => ({ items: gameItems(), families: FAMILIES });

export interface Intent<F extends string = FamilyName> {
    readonly best: F;
    readonly where?: Where;
    readonly by?: Order;
}
const isIn = (props: readonly string[], prop: string) => props.includes(prop);
export const IntentSchema = z.strictObject({
    best: z
        .enum(Object.keys(FAMILIES) as [FamilyName, ...FamilyName[]])
        .describe('The kind of item: the best one the bot can use is meant.'),
    where: z
        .partialRecord(
            z.enum([...NUMBERS, ...WORDS, ...FLAGS]),
            z.union([
                z.string(),
                z.boolean(),
                z.number(),
                z.strictObject({
                    min: z.number().optional().describe('No less than this.'),
                    max: z.number().optional().describe('No more than this.'),
                }),
            ]),
        )
        .refine(
            where =>
                Object.entries(where).every(([prop, want]) =>
                    isIn(WORDS, prop)
                        ? typeof want === 'string'
                        : isIn(FLAGS, prop)
                          ? typeof want === 'boolean'
                          : typeof want === 'number' || typeof want === 'object',
                ),
            'a value the property never has: a number or { min, max } for a number, a word, or true/false',
        )
        .optional()
        .describe('What it must be besides, by item property (lib/item-props.ts): `{ hands: 1, tier: { min: 6 } }`.'),
    by: z
        .union([z.enum(NUMBERS), z.strictObject({ low: z.enum(NUMBERS).describe('The property.') })])
        .optional()
        .describe("The property that makes one better, instead of the family's; `low`: the least of it is best."),
}) as unknown as z.ZodType<Intent, Intent>;
/** An item as plans name it: one exact name, a pattern, or an intent. */
export type ItemSpec = string | RegExp | Intent;

export const AXE: Intent = { best: 'axe' };
export const PICKAXE: Intent = { best: 'pickaxe' };

export const isIntent = (x: unknown): x is Intent => typeof x === 'object' && x !== null && 'best' in x;

type Want = string | boolean | number | { readonly min?: number; readonly max?: number };
function meets(has: unknown, want: Want): boolean {
    if (Array.isArray(has)) return has.includes(want);
    if (typeof want !== 'object') return has === want;
    return typeof has === 'number' && has >= (want.min ?? -Infinity) && has <= (want.max ?? Infinity);
}
const wants = (where: Where = {}) => Object.entries(where) as [keyof Item, Want][];
/** The properties of `where` the item fails. */
const failed = (item: Item, where?: Where) => wants(where).filter(([prop, want]) => !meets(item[prop], want));

function familyOf({ best }: Intent<string>, { families }: Catalogue): Family {
    const family = families[best];
    if (!family) throw new Error(`no item family "${best}": ${Object.keys(families).join(', ')}`);
    return family;
}

/** The family's items that serve the intent whoever uses them, best first; of two alike the cheaper one first. */
function ranked(intent: Intent<string>, data: Catalogue): readonly Item[] {
    const family = familyOf(intent, data);
    const by = intent.by ?? family.by;
    const [prop, sign] = typeof by === 'string' ? [by, -1] : [by.low, 1];
    const worth = (i: Item) => sign * (i[prop] ?? -sign * Infinity);
    return data.items
        .filter(i => !failed(i, family.where).length && !failed(i, intent.where).length)
        .toSorted((a, b) => worth(a) - worth(b) || a.value - b.value || (a.name < b.name ? -1 : 1));
}
const known = new Map<string, readonly Item[]>();
function candidates(intent: Intent<string>, data?: Catalogue): readonly Item[] {
    if (data) return ranked(intent, data);
    const key = JSON.stringify(intent);
    const seen = known.get(key) ?? ranked(intent, game());
    known.set(key, seen);
    return seen;
}

/** The names of the items that serve the intent, best first, whatever the account can use. Throws when the game has none. */
export function tiers(intent: Intent<string>, data?: Catalogue): readonly string[] {
    const names = candidates(intent, data).map(i => i.name);
    if (!names.length) throw new Error(`no item of the game fits ${describe(intent)}`);
    return names;
}

/** What decides whether an account can use an item; a `PlanView` has it. */
export interface Able {
    /** Base level. */
    level(skill: string): number;
    /** By quest id (lib/quests.ts). */
    questDone(id: string): boolean;
}
/** What `resolve` reads: a `PlanView` has it all; the bank task gives the open bank's. */
export interface Stock extends Able {
    /** How many are in the pack or worn. */
    held(name: string): number;
    /** How many are banked; undefined while no bank has been seen. */
    bank(name: string): number | undefined;
}
export const ableOf = (s: BotWorldState): Able => ({
    level: skill => findSkill(s, skill)?.baseLevel ?? 1,
    questDone: id => questProgress(s, id) === 'done',
});

const lacks = ({ levels, quests }: Needs, who: Able): string[] => [
    ...levels.filter(l => who.level(l.skill) < l.level).map(l => `${l.skill} ${l.level}, have ${who.level(l.skill)}`),
    ...quests.filter(q => !who.questDone(q)).map(q => `the quest ${q}`),
];
const needsOf = (item: Item, { gate }: Family): Needs => item[gate] ?? item.wield;

/** The names of the items that serve the intent and `who` can use, best first. */
export function usable(intent: Intent<string>, who: Able, data?: Catalogue): readonly string[] {
    const family = familyOf(intent, data ?? game());
    return candidates(intent, data)
        .filter(i => !lacks(needsOf(i, family), who).length)
        .map(i => i.name);
}

/** The intent in words: "axe (tier 31 or more)". */
export function describe({ best, where }: Intent<string>): string {
    const said = wants(where).map(([prop, want]) => {
        if (typeof want !== 'object') return want === true ? prop : `${prop} ${String(want)}`;
        const { min, max } = want;
        if (min === undefined) return `${prop} ${max} or less`;
        return max === undefined ? `${prop} ${min} or more` : `${prop} ${min} to ${max}`;
    });
    return said.length ? `${best} (${said.join(', ')})` : best;
}

const patterns = new Map<string, RegExp>();
function anyOf(names: readonly string[]): RegExp {
    const key = names.join('|');
    let re = patterns.get(key);
    if (!re) {
        const sources = names.map(n => exactName(n).source.slice(1, -1));
        // no name at all matches nothing
        patterns.set(key, (re = names.length ? new RegExp(`^(${sources.join('|')})$`, 'i') : /(?!)/));
    }
    return re;
}

/** A copy without `g` and `y`, which keep `lastIndex` between `test` calls and so would miss matches on a later read. */
export const stateless = (re: RegExp) =>
    re.global || re.sticky ? new RegExp(re.source, re.flags.replace(/[gy]/g, '')) : re;
/** Matches the items `item` names, a name or an intent's by the whole name; an intent's only those `who` can use, when given. */
export const pattern = (item: ItemSpec, who?: Able): RegExp => {
    if (typeof item === 'string') return exactName(item);
    if (isIntent(item)) return anyOf(who ? usable(item, who) : tiers(item));
    return stateless(item);
};

export type Choice =
    /** Held; `better` is a better one in the bank. */
    | { from: 'held'; item: string; better?: string }
    | { from: 'bank'; item: string }
    /** Not held, and no bank has been seen. */
    | { from: 'unseen'; reason: string }
    | { from: 'none'; reason: string };

/** The item the intent means for this account now. What is held serves; whether `better` is worth a trip is the plan's to say. */
export function resolve(intent: Intent<string>, stock: Stock, data?: Catalogue): Choice {
    const names = usable(intent, stock, data);
    const held = names.find(n => stock.held(n) > 0);
    const banked = names.find(n => (stock.bank(n) ?? 0) > 0);
    if (held !== undefined) {
        const better = banked !== undefined && names.indexOf(banked) < names.indexOf(held);
        return { from: 'held', item: held, ...(better && { better: banked }) };
    }
    if (banked !== undefined) return { from: 'bank', item: banked };
    const { best } = intent;
    if (stock.bank(tiers({ best }, data)[0]!) === undefined)
        return { from: 'unseen', reason: `no ${describe(intent)} held${nearest(intent, stock, data)}` };
    return { from: 'none', reason: `no ${describe(intent)} held or banked${nearest(intent, stock, data)}` };
}

/** The owned item of the family that comes closest to serving, and what it fails: ": Steel axe banked has tier 6". */
function nearest(intent: Intent<string>, stock: Stock, data?: Catalogue): string {
    const family = familyOf(intent, data ?? game());
    const owned = candidates({ best: intent.best, ...(intent.by && { by: intent.by }) }, data).flatMap(item => {
        const at = stock.held(item.name) > 0 ? 'held' : (stock.bank(item.name) ?? 0) > 0 ? 'banked' : undefined;
        if (!at) return [];
        const has = failed(item, intent.where).map(([prop]) => {
            const value = item[prop];
            return `has ${prop} ${Array.isArray(value) ? value.join(' and ') : String(value ?? 'none')}`;
        });
        const needs = lacks(needsOf(item, family), stock).map(n => `needs ${n}`);
        return [{ name: item.name, at, why: [...has, ...needs] }];
    });
    const [best] = owned.toSorted((a, b) => a.why.length - b.why.length);
    return best ? `: ${best.name} ${best.at} ${best.why.join(' and ')}` : '';
}

/** The one a bank visit leaves in the pack; undefined when none is held. */
export function toKeep(intent: Intent<string>, stock: Stock, data?: Catalogue): string | undefined {
    const c = resolve(intent, stock, data);
    return c.from === 'held' ? c.item : undefined;
}

/** The one a bank visit takes: banked and better than what is held; undefined when none is. */
export function toTake(intent: Intent<string>, stock: Stock, data?: Catalogue): string | undefined {
    const c = resolve(intent, stock, data);
    return c.from === 'bank' ? c.item : c.from === 'held' ? c.better : undefined;
}

/** The best one held that the account can wield, whatever using it as a tool asks for; undefined when none is. */
export function toWield(
    intent: Intent<string>,
    stock: Pick<Stock, 'held'> & Able,
    data?: Catalogue,
): string | undefined {
    return candidates(intent, data).find(i => stock.held(i.name) > 0 && !lacks(i.wield, stock).length)?.name;
}
