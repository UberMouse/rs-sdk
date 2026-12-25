// What a plan asks for when any of several items does ("the best axe"), instead of naming one. An intent is plain data
// (a family, restrictions on item properties, an order), so it can stand in a task's params and in a plan's `kit`. Which
// items it means comes from the game's own item data (lib/item-props.ts), and one pure function (`resolve`) reads it
// against what the account holds, has banked and may use. No code here knows a family: a new kind of item is one entry
// in FAMILIES. A plan that wants one item and no other says why: `exact(item, reason)`.
import { z } from 'zod/v4';
import type { BotWorldState } from '../../sdk/types';
import type { Slot } from './combat-data';
import { npc, ticksToKill } from './damage';
import { gameItems, type Item, type Needs } from './item-props';
import { wornCount } from './items';
import { questProgress } from './quests';
import { exactName, findSkill } from './util';

const NUMBERS = [
    ...([
        'hands',
        'speed',
        'tier',
        'level',
        'value',
        'heals',
        'sure',
        'fills',
        'chop',
        'mineDelay',
        'guard',
        'aim',
    ] as const),
    ...(['stab', 'slash', 'crush', 'magic', 'range', 'strength', 'rangeStrength', 'prayer'] as const),
    ...(['stabDef', 'slashDef', 'crushDef', 'magicDef', 'rangeDef'] as const),
] satisfies readonly (keyof Item)[];
const WORDS = ['slot', 'category', 'styles', 'tool', 'shoots'] as const satisfies readonly (keyof Item)[];
const FLAGS = [
    ...(['members', 'tradeable', 'stackable', 'poisoned', 'special', 'melee', 'slashes', 'armour'] as const),
] satisfies readonly (keyof Item)[];
type NumberProp = (typeof NUMBERS)[number];
type Word<T> = T extends readonly (infer U)[] ? U : T;

/** What an item must be: every property named holds. An item without the property fails; of a list (`styles`) one must match. */
export type Where = { readonly [K in NumberProp]?: number | { readonly min?: number; readonly max?: number } } & {
    readonly [K in (typeof WORDS)[number]]?: Word<NonNullable<Item[K]>>;
} & { readonly [K in (typeof FLAGS)[number]]?: boolean };
/**
 * What makes one better. A property: the most of it; `low`: the least, with `from` the least that reaches it, and what falls
 * short of it after those, the most first. `against`: the fewest ticks to kill that npc (by
 * config name) by hand at the account's own levels, the weapon's special counted (lib/damage.ts); `rested`: the special
 * is ready every time, for one fought once or slow to come back. Of what is worn beside a weapon: how much sooner the
 * npc dies with it on, then the defence against how that npc hits; a piece of no help is not in the running.
 */
export type Order =
    | NumberProp
    | { readonly low: NumberProp; readonly from?: number }
    | { readonly against: string; readonly rested?: boolean };

export interface Family {
    where: Where;
    by: Order;
    /** What using it needs: to `wield` it, or to `use` the tool. */
    gate: 'wield' | 'use';
    /** The share by which a banked one must be better to be taken in place of the one held; absent: any. */
    margin?: number;
    /** Only items alike in this take each other's place: a helmet is no better or worse than an amulet. */
    per?: 'slot';
}
export const FAMILIES = {
    axe: { where: { tool: 'axe' }, by: 'chop', gate: 'use' },
    pickaxe: { where: { tool: 'pickaxe' }, by: { low: 'mineDelay' }, gate: 'use' },
    // the model's own error is about as large as the margin
    weapon: { where: { melee: true }, by: 'strength', gate: 'wield', margin: 0.05 },
    // what is worn beside the weapon, in the slot the intent names
    gear: { where: {}, by: 'guard', gate: 'wield', per: 'slot' },
    // see lib/food.ts
    bow: { where: { shoots: 'arrows' }, by: 'aim', gate: 'wield' },
    // for a bow: `arrowsFor`
    arrow: { where: { category: 'arrows' }, by: 'rangeStrength', gate: 'wield' },
    food: { where: { heals: { min: 1 } }, by: 'fills', gate: 'use' },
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
export const IntentSchema = z
    .strictObject({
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
            .describe(
                'What it must be besides, by item property (lib/item-props.ts): `{ hands: 1, tier: { min: 6 } }`.',
            ),
        by: z
            .union([
                z.enum(NUMBERS),
                z.strictObject({
                    low: z.enum(NUMBERS).describe('The property.'),
                    from: z.number().positive().optional().describe('What falls short of this comes last.'),
                }),
                z.strictObject({
                    against: z.string().describe('The npc, by config name.'),
                    rested: z.boolean().optional().describe('The special attack is ready at every kill.'),
                }),
            ])
            .optional()
            .describe(
                "The property that makes one better, instead of the family's; `low`: the least of it is best; `against`: the fewest ticks to kill that npc.",
            ),
    })
    .refine(({ best, where }) => {
        const { per }: Family = FAMILIES[best];
        return !per || where?.[per] !== undefined;
    }, "gear is asked for by slot: `where: { slot: 'neck' }`") as unknown as z.ZodType<Intent, Intent>;
/** An item as plans name it: one exact name, a pattern, or an intent. */
export type ItemSpec = string | RegExp | Intent;

/** An item (or several) of a kind that a plan wants by name, and why no other does. The only way to name one (test/named-tiers.test.ts). */
export function exact<const T extends string | readonly string[]>(
    item: T,
    reason: string,
): { -readonly [K in keyof T]: T[K] } {
    if (!reason.trim()) throw new Error(`exact ${String(item)}: say why no other item does`);
    return item as { -readonly [K in keyof T]: T[K] };
}

export const AXE: Intent = { best: 'axe' };
export const PICKAXE: Intent = { best: 'pickaxe' };
export const BOW: Intent = { best: 'bow' };
/** What the bow of the account shoots: that of the best one it owns, or could use when it is not known to own any. */
export function arrowsFor(stock: Stock): Intent {
    const name = toTake(BOW, stock) ?? toKeep(BOW, stock) ?? usable(BOW, stock)[0]!;
    const max = candidates(BOW).find(r => r.item.name === name)!.item.tier;
    return { best: 'arrow', where: { tier: { max } } };
}
/** What helps most in a fight by hand with that npc (its config name), of all that goes in the slot. */
export const wornAt = (slot: Slot, foe: string): Intent => ({ best: 'gear', where: { slot }, by: { against: foe } });
/** The same of the armour alone: no masks, quest clothes or Slayer gear. */
export const armourAt = (slot: Slot, foe: string): Intent => ({ ...wornAt(slot, foe), where: { slot, armour: true } });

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

/** More than any property of an item. */
const SHORT = 1e12;

type Levels = Pick<Able, 'level'>;
/** How good an item is by an order: more is better, and twice as much is twice as good. */
function worthBy(by: Order, who: Levels): (i: Item) => number {
    if (typeof by === 'string') return i => i[by] ?? -Infinity;
    if ('low' in by) {
        const { low, from = 0 } = by;
        // what falls short of `from` counts for less than the most there is of the property
        return i => {
            const n = i[low] ?? Infinity;
            return n >= from ? 1 / n : n / from / SHORT;
        };
    }
    const target = npc(by.against);
    const levels = { attack: who.level('attack'), strength: who.level('strength') };
    const ticks = (weapon: Item, worn: string[] = []) =>
        weapon.strike
            ? ticksToKill({ name: weapon.name, ...weapon.strike }, target, levels, by.rested, worn)
            : Infinity;
    let hand: { weapon: Item; bare: number } | undefined;
    return i => {
        if (i.slot === 'weapon') return 1 / ticks(i);
        hand ??= handOf(levels.attack, ticks);
        const sooner = hand.bare / ticks(hand.weapon, [i.name]) - 1;
        return sooner + STRENGTH_WORTH * i.strength + GUARD_WORTH * i[`${target.damageType as 'stab'}Def`];
    };
}
/**
 * In shares of a kill, so that a faster kill comes first: a point of Strength that is short of the next max hit alone but
 * not beside other gear, and a point of defence against the npc's hits.
 */
const STRENGTH_WORTH = 2e-4;
const GUARD_WORTH = 1e-6;
/** The weapon worn pieces are tried with: the best one-handed one of the Attack level, its quest aside. */
function handOf(attack: number, ticks: (weapon: Item) => number): { weapon: Item; bare: number } {
    const [best] = gameItems()
        .filter(i => i.melee && i.hands === 1 && i.level <= attack)
        .map(weapon => ({ weapon, bare: ticks(weapon) }))
        .toSorted((a, b) => a.bare - b.bare);
    return best!;
}
interface Ranked {
    item: Item;
    worth: number;
}
/** The family's items that serve the intent, whether `who` can use them or not, best first; of two alike the cheaper one first. */
function ranked(intent: Intent<string>, data: Catalogue, who: Levels): readonly Ranked[] {
    const family = familyOf(intent, data);
    const worth = worthBy(intent.by ?? family.by, who);
    return data.items
        .filter(i => !failed(i, family.where).length && !failed(i, intent.where).length)
        .map(item => ({ item, worth: worth(item) }))
        .filter(r => typeof (intent.by ?? family.by) === 'string' || r.worth > 0)
        .toSorted((a, b) => b.worth - a.worth || a.item.value - b.item.value || (a.item.name < b.item.name ? -1 : 1));
}
/** Who an intent is read for when nobody is named. */
const MAXED: Levels = { level: () => 99 };
const known = new Map<string, readonly Ranked[]>();
function candidates(intent: Intent<string>, data?: Catalogue, who: Levels = MAXED): readonly Ranked[] {
    if (data) return ranked(intent, data, who);
    const fight = typeof intent.by === 'object' && 'against' in intent.by;
    const key = JSON.stringify(fight ? [intent, who.level('attack'), who.level('strength')] : intent);
    const seen = known.get(key) ?? ranked(intent, game(), who);
    known.set(key, seen);
    return seen;
}

/** The names of the items that serve the intent, best first, whatever the account can use. Throws when the game has none. */
export function tiers(intent: Intent<string>, data?: Catalogue): readonly string[] {
    const names = candidates(intent, data).map(r => r.item.name);
    if (!names.length) throw new Error(`no item of the game fits ${describe(intent)}`);
    return names;
}

/** The intent without its own restrictions: every item that would take the place of the one it means. */
export function rivals<F extends string>({ best, by, where }: Intent<F>, data?: Catalogue): Intent<F> {
    const { per } = familyOf({ best }, data ?? game());
    return { best, ...(by && { by }), ...(per && where?.[per] && { where: { [per]: where[per] } }) };
}

/** What decides whether an account can use an item; a `PlanView` has it. */
export interface Able {
    /** Base level. */
    level(skill: string): number;
    /** By quest id (lib/quests.ts). */
    questDone(id: string): boolean;
    /** How many are worn. */
    worn?(name: string): number;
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
    worn: name => wornCount(s, exactName(name)),
});

const lacks = ({ levels, quests }: Needs, who: Able): string[] => [
    ...levels.filter(l => who.level(l.skill) < l.level).map(l => `${l.skill} ${l.level}, have ${who.level(l.skill)}`),
    ...quests.filter(q => !who.questDone(q)).map(q => `the quest ${q}`),
];
/** What `who` lacks to use the item as the family is used. What is worn needs nothing more to be wielded. */
const missing = (item: Item, gate: Family['gate'], who: Able): string[] =>
    gate === 'wield' && who.worn?.(item.name) ? [] : lacks(item[gate] ?? item.wield, who);

function usableBy(intent: Intent<string>, who: Able, data?: Catalogue): readonly Ranked[] {
    const family = familyOf(intent, data ?? game());
    return candidates(intent, data, who).filter(r => !missing(r.item, family.gate, who).length);
}
/** The names of the items that serve the intent and `who` can use, best first. */
export const usable = (intent: Intent<string>, who: Able, data?: Catalogue): readonly string[] =>
    usableBy(intent, who, data).map(r => r.item.name);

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
    const can = usableBy(intent, stock, data);
    const held = can.find(r => stock.held(r.item.name) > 0);
    const banked = can.find(r => (stock.bank(r.item.name) ?? 0) > 0);
    if (held) {
        const { margin = 0 } = familyOf(intent, data ?? game());
        const better = banked && banked.worth > held.worth + margin * Math.abs(held.worth);
        return { from: 'held', item: held.item.name, ...(better && { better: banked.item.name }) };
    }
    if (banked) return { from: 'bank', item: banked.item.name };
    if (stock.bank(tiers(rivals(intent, data), data)[0]!) === undefined)
        return { from: 'unseen', reason: `no ${describe(intent)} held${nearest(intent, stock, data)}` };
    return { from: 'none', reason: `no ${describe(intent)} held or banked${nearest(intent, stock, data)}` };
}

/** The owned item of the family that comes closest to serving, and what it fails: ": Steel axe banked has tier 6". */
function nearest(intent: Intent<string>, stock: Stock, data?: Catalogue): string {
    const family = familyOf(intent, data ?? game());
    const owned = candidates(rivals(intent, data), data).flatMap(({ item }) => {
        const at = stock.held(item.name) > 0 ? 'held' : (stock.bank(item.name) ?? 0) > 0 ? 'banked' : undefined;
        if (!at) return [];
        const has = failed(item, intent.where).map(([prop]) => {
            const value = item[prop];
            return `has ${prop} ${Array.isArray(value) ? value.join(' and ') : String(value ?? 'none')}`;
        });
        const needs = missing(item, family.gate, stock).map(n => `needs ${n}`);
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

/** So many of what an intent means, of several kinds where one runs short; `leave` stays in the bank. */
export interface Fill<F extends string = FamilyName> {
    fill: Intent<F>;
    /** How many to hold in all, what is held of them already included. */
    count: number;
    leave?: readonly { item: string; count: number }[];
}
/** What a bank visit takes for it, best first. */
export function toFill(
    { fill, count, leave = [] }: Fill<string>,
    stock: Stock,
    data?: Catalogue,
): { item: string; count: number }[] {
    const kinds = usable(fill, stock, data);
    let short = count - kinds.reduce((n, item) => n + stock.held(item), 0);
    return kinds.flatMap(item => {
        const kept = leave.find(l => exactName(l.item).test(item))?.count ?? 0;
        const n = Math.min(short, (stock.bank(item) ?? 0) - kept);
        if (n <= 0) return [];
        short -= n;
        return [{ item, count: n }];
    });
}

/** The best one held that the account can wield, whatever using it as a tool asks for; undefined when none is. */
export function toWield(
    intent: Intent<string>,
    stock: Pick<Stock, 'held'> & Able,
    data?: Catalogue,
): string | undefined {
    return candidates(intent, data, stock).find(
        ({ item }) => stock.held(item.name) > 0 && !missing(item, 'wield', stock).length,
    )?.item.name;
}

/**
 * The one to put on: in the pack or banked, and better than what is worn; undefined when none is. Of what is worn, only
 * the family's own counts, so anything else in the slot gives way.
 */
export const toWear = (intent: Intent<string>, v: PlanStock, data?: Catalogue): string | undefined =>
    toTake(
        intent,
        {
            level: s => v.level(s),
            questDone: q => v.questDone(q),
            worn: n => v.worn(n),
            held: n => v.worn(n),
            bank: n => v.inv(n) + (v.bank(n) ?? 0),
        },
        data,
    );
interface PlanStock extends Stock {
    worn(name: string): number;
    /** How many are in the pack. */
    inv(name: string): number;
}
