// Builders for the phase shapes the plans repeat. Each returns `phase(task, params, { ...opts, name, when })`, the
// params type-checked against the task's schema as a hand-written phase's are; `extra` adds params the shape leaves
// out. Nothing is defaulted that a hand-written phase would not get: onFail and maxFails are the caller's (`F(n)`
// spells the usual pair), and an omitted `at`, `tile`, `expect` or bank list is absent, not an empty value.
import { type Phase, type PhaseOptions, phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import bank from '@conductor/tasks/bank';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import { shopping } from '@conductor/plans/lib/shelves';
import shop from '@conductor/tasks/shop';
import talk from '@conductor/tasks/talk';
import teleport from '@conductor/tasks/teleport';
import travel from '@conductor/tasks/travel';
import type { z } from 'zod/v4';

/** A phase's options other than the name and `when`, which every builder takes as arguments. */
export type Opts = Omit<PhaseOptions, 'name' | 'when'>;
type TalkIn = z.input<typeof talk.params>;
type InteractIn = z.input<typeof interact.params>;
type TravelIn = z.input<typeof travel.params>;
type BankIn = z.input<typeof bank.params>;
type ShopIn = z.input<typeof shop.params>;
type ItemsIn = z.input<typeof items.params>;
type Gear = NonNullable<ItemsIn['equip']>;
/** A spot to stand at, as talk, interact and items take it. */
export type At = NonNullable<InteractIn['at']>;
/** One tile, picking a loc among several of its name. */
export type Tile = NonNullable<InteractIn['tile']>;
/** Who to talk to: the talk params that name the NPC and where to find it (`{ npc, at }`). */
export type Who = Pick<TalkIn, 'npc' | 'npcId' | 'at'>;
export type Withdraw = NonNullable<BankIn['withdraw']>[number];
type Buy = NonNullable<ShopIn['buy']>[number];

/** `{ onFail: 'continue', maxFails: n }`: a phase whose failure hands the turn on, `n` in a row failing the plan. */
export const F = (n: number) => ({ onFail: 'continue', maxFails: n }) as const;

/**
 * A spot (x, z) with that tolerance; the floor only when given. The tolerance defaults to 1, not the schema's 3: a
 * bare `{ x, z }` (tolerance 3) becomes `at(x, z, 3)`, never `at(x, z)`.
 */
export const at = (x: number, z: number, tolerance = 1, level?: number): At =>
    level === undefined ? { x, z, tolerance } : { x, z, level, tolerance };
/** The tile (x, z); the floor only when given. */
export const tile = (x: number, z: number, level?: number): Tile => (level === undefined ? { x, z } : { x, z, level });

const opt = <K extends string, T>(key: K, value: T | undefined) =>
    (value === undefined ? {} : { [key]: value }) as Partial<Record<K, T>>;
const named = (name: string, when: Predicate | undefined, opts: Opts = {}) => ({ ...opts, name, ...opt('when', when) });

/** Talk to `who`. */
export const talkTo = (
    name: string,
    who: Who,
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<TalkIn, 'npc' | 'at'>,
): Phase => phase(talk, { ...who, ...extra }, named(name, when, opts));
/** Answer a dialog already open: talk `{ continue: true }`. */
export const dialog = (
    name: string,
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<TalkIn, 'continue'>,
): Phase => phase(talk, { continue: true, ...extra }, named(name, when, opts));
/** Use `itemList` on the loc `onLoc` (the one on `onTile` when given), from `atSpot`: talk's `use` with no NPC. */
export const talkUse = (
    name: string,
    itemList: NonNullable<TalkIn['use']>['items'],
    onLoc: string,
    onTile: Tile | undefined,
    atSpot: At | undefined,
    when: Predicate | undefined,
    opts?: Opts,
): Phase =>
    phase(
        talk,
        { use: { items: itemList, onLoc, ...opt('tile', onTile) }, ...opt('at', atSpot) },
        named(name, when, opts),
    );

/** Send `option` to the loc `loc`. */
export const locOp = (
    name: string,
    loc: string,
    option: string,
    atSpot: At | undefined,
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<InteractIn, 'target' | 'name' | 'option' | 'at'>,
): Phase =>
    phase(interact, { target: 'loc', name: loc, option, ...opt('at', atSpot), ...extra }, named(name, when, opts));
/** Climb up a `^Ladder$`. */
export const ladderUp = (
    name: string,
    atSpot: At | undefined,
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<InteractIn, 'target' | 'name' | 'option' | 'at'>,
): Phase => locOp(name, '^Ladder$', '^Climb-up$', atSpot, when, opts, extra);
/** Climb down a `^Ladder$`. */
export const ladderDown = (
    name: string,
    atSpot: At | undefined,
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<InteractIn, 'target' | 'name' | 'option' | 'at'>,
): Phase => locOp(name, '^Ladder$', '^Climb-down$', atSpot, when, opts, extra);
/** Take a staircase: `option` is its `^Climb-up$`, `^Climb-down$`, `^Walk-down$`... */
export const stairs = (
    name: string,
    loc: '^Staircase$' | '^Stairs$',
    option: string,
    atSpot: At | undefined,
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<InteractIn, 'target' | 'name' | 'option' | 'at'>,
): Phase => locOp(name, loc, option, atSpot, when, opts, extra);
/** `^Open$` the loc (a door, gate, chest), the one on `onTile` when given. */
export const openLoc = (
    name: string,
    loc: string,
    atSpot: At | undefined,
    when: Predicate | undefined,
    opts?: Opts,
    onTile?: Tile,
): Phase => locOp(name, loc, '^Open$', atSpot, when, opts, opt('tile', onTile));
/** `^Search$` the loc, the one on `onTile` when given, ending done once `expect` shows when given. */
export const search = (
    name: string,
    loc: string,
    onTile: Tile | undefined,
    atSpot: At | undefined,
    expect: string | undefined,
    when: Predicate | undefined,
    opts?: Opts,
): Phase => locOp(name, loc, '^Search$', atSpot, when, opts, { ...opt('tile', onTile), ...opt('expect', expect) });
/** Use the inventory item `item` on the loc `loc`. */
export const interactUse = (
    name: string,
    item: NonNullable<InteractIn['use']>['item'],
    loc: string,
    atSpot: At | undefined,
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<InteractIn, 'target' | 'name' | 'use' | 'at'>,
): Phase =>
    phase(
        interact,
        { target: 'loc', name: loc, use: { item }, ...opt('at', atSpot), ...extra },
        named(name, when, opts),
    );
/** Send `option` to the inventory item `item` (Read, Wear, Drink...). */
export const itemOp = (
    name: string,
    item: string,
    option: string,
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<InteractIn, 'target' | 'name' | 'option'>,
): Phase => phase(interact, { target: 'item', name: item, option, ...extra }, named(name, when, opts));
/** `^Eat$` the food `food` matches (a pattern's text, `'^(Swordfish|Tuna)$'`). */
export const eat = (name: string, food: string, when: Predicate | undefined, opts?: Opts): Phase =>
    itemOp(name, food, '^Eat$', when, opts);

/** Walk to `to`. */
export const walk = (
    name: string,
    to: TravelIn['to'],
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<TravelIn, 'to'>,
): Phase => phase(travel, { to, ...extra }, named(name, when, opts));
/** Run to `to` out of a fight: travel `{ flee: true }`. */
export const flee = (
    name: string,
    to: TravelIn['to'],
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<TravelIn, 'to' | 'flee'>,
): Phase => phase(travel, { to, ...extra, flee: true }, named(name, when, opts));

/** Cast the teleport `spell`. */
export const cast = (
    name: string,
    spell: z.input<typeof teleport.params>['spell'],
    when: Predicate | undefined,
    opts?: Opts,
): Phase => phase(teleport, { spell }, named(name, when, opts));

/** What a bank phase does: `keep` is its `depositAllExcept`, `take` its `withdraw`; each absent when not given. */
export interface BankSpec {
    keep?: BankIn['depositAllExcept'];
    take?: Withdraw[];
}
/** Bank at `area` (the nearest bank when undefined); a function of the view for a kit that depends on it. */
export const bankAt = (
    name: string,
    area: BankIn['area'],
    spec: BankSpec | ((v: PlanView) => BankSpec),
    when: Predicate | undefined,
    opts?: Opts,
): Phase => {
    const params = ({ keep, take }: BankSpec) => ({
        ...opt('area', area),
        ...opt('depositAllExcept', keep),
        ...opt('withdraw', take),
    });
    return phase(bank, typeof spec === 'function' ? v => params(spec(v)) : params(spec), named(name, when, opts));
};
/** One of each item: withdraw or buy entries `{ item, count: 1 }`. */
export const one = (...names: string[]) => names.map(item => ({ item, count: 1 }));
/** A withdraw entry for `count` more, or what the bank has. What the pack holds already is not counted: `topUp` does. */
export const upTo = (item: string, count: number): Withdraw => ({ item, count, upTo: true });
/** A withdraw entry that brings the pack to `count` in all. What is worn is not counted. */
export const topUp = (item: string, count: number) =>
    ({ item, count, upTo: true, fillTo: { items: [item], count } }) satisfies Withdraw;
/** Buy `wares` from `npc`'s shop at `atShop` (`{ x, z }`); a function of the view for what is still missing (its phase names it in `obtains`). */
export const buy = (
    name: string,
    npc: string,
    atShop: ShopIn['at'],
    wares: Buy[] | ((v: PlanView) => Buy[]),
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<ShopIn, 'npc' | 'at' | 'buy'>,
): Phase => {
    const order = (list: Buy[]) => ({ npc, ...opt('at', atShop), buy: list, ...extra });
    const options = named(name, when, opts);
    return typeof wares === 'function'
        ? shopping(v => order(wares(v)), options)
        : // of several at once it is not known which a second shop still has to have
          wares.length > 1
          ? phase(shop, order(wares), options)
          : shopping(order(wares), options);
};
/**
 * Ticks to wait at the counter for a tool that one shop has few of and is back in 400 to 500 ticks (a Harpoon at Harry's, a
 * Steel axe at Bob's, a Dragon dagger at Jakut's): that, and once more for one another player took.
 */
export const SCARCE = { patience: 1_000 } as const;

/** Wear `gear` from the pack; a function of the view for what is not worn yet. */
export const wear = (
    name: string,
    gear: Gear | ((v: PlanView) => Gear),
    when: Predicate | undefined,
    opts?: Opts,
): Phase =>
    phase(items, typeof gear === 'function' ? v => ({ equip: gear(v) }) : { equip: gear }, named(name, when, opts));
/** Take off everything worn. */
export const unequipAll = (name: string, when: Predicate | undefined, opts?: Opts): Phase =>
    phase(items, { unequip: ['all'] }, named(name, when, opts));
/**
 * The bank visit before something worn comes off, which is refused without a free slot for each of the `pieces` (all that is
 * worn without it). With the room there it is never chosen. `keep`: no more than leaves that room; the plan draws the rest
 * again. `area`: the nearest bank without it.
 */
export const roomToUndress = (
    name: string,
    spec: (v: PlanView) => { area?: BankIn['area']; keep: NonNullable<BankSpec['keep']> },
    when: Predicate | undefined,
    opts?: Opts,
    pieces = (v: PlanView) => v.state.equipment.length,
): Phase =>
    phase(
        bank,
        v => {
            const { area, keep } = spec(v);
            return { ...opt('area', area), depositAllExcept: keep };
        },
        named(name, v => (when?.(v) ?? true) && v.free < pieces(v), opts),
    );
/** Use one pack item on another (`combine: { use, on, product? }`). */
export const combine = (
    name: string,
    spec: NonNullable<ItemsIn['combine']>,
    when: Predicate | undefined,
    opts?: Opts,
    extra?: Omit<ItemsIn, 'combine'>,
): Phase => phase(items, { combine: spec, ...extra }, named(name, when, opts));
