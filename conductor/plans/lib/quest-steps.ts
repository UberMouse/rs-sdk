// The quest-step layer (conductor/docs/plans.md, "Quests"): an ordered table of steps that compiles to the
// `Phase` list a quest plan hand-writes. A step is a function from its context (the stage conditions around it, the
// ledger, the plan's default fails) to phases, built through the lib/phases.ts builders, so a step emits the phase its
// builder call would. A stage condition is declared once on `stage(...)` or `ledger(...).at(...)` and ANDed, ahead of
// the step's own `if`, into the `when` of every phase inside.
import { attackPrayers } from '@conductor/lib/attack-prayers';
import { foodHeal } from '@conductor/lib/food';
import { exactName } from '@conductor/lib/util';
import { retryUnhurt } from '@conductor/lib/on-fail';
import { type Intent, isIntent, type ItemSpec, toWield } from '@conductor/lib/intents';
import { inFight, isAttacked } from '@conductor/lib/interrupts';
import { standsInWilderness } from '@conductor/lib/wilderness';
import { journalReadBlocker } from '@conductor/lib/journal-memory';
import type { FLICK_PRAYERS } from '@conductor/lib/prayer-flick';
import { type Phase, type PlanDef, phase, type PlanView, type Predicate } from '@conductor/lib/plan';
import type { EndedRun, TaskDef } from '@conductor/lib/task';
import { lacksToWaitFor, othersSpoiled, overstockedIn } from '@conductor/lib/restock';
import { configName, stacksNamed } from '@conductor/lib/packs';
import { priceThere } from '@conductor/lib/shops';
import type { ChoiceSpec } from '@conductor/lib/spot';
import {
    at,
    bankAt,
    type BankSpec,
    buy as buyPhase,
    combine,
    dialog,
    eat as eatPhase,
    F,
    flee as fleePhase,
    interactUse,
    itemOp,
    ladderDown,
    ladderUp,
    locOp,
    openLoc,
    search as searchPhase,
    stairs as stairsPhase,
    talkTo,
    talkUse,
    tile,
    topUp,
    type Withdraw,
    walk,
    wear as wearPhase,
    type At,
    type Opts,
    type Tile,
    type Who,
} from '@conductor/plans/lib/phases';
import { progressFlags, questPlan } from '@conductor/plans/lib/quest-plan';
import { few } from '@conductor/plans/lib/few';
import { SWORDFISH } from '@conductor/plans/lib/named';
import { type Shelf, shopping } from '@conductor/plans/lib/shelves';
import { inArea } from '@conductor/lib/area';
import * as view from '@conductor/plans/lib/view';
import combat from '@conductor/tasks/combat';
import { attackingTarget } from '@conductor/tasks/combat/targets';
import disengage from '@conductor/tasks/disengage';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import journal from '@conductor/tasks/journal';
import pickup from '@conductor/tasks/pickup';
import wait from '@conductor/tasks/wait';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import type { z } from 'zod/v4';

export { one, upTo } from '@conductor/plans/lib/phases';
export { dialogOpen, inCombat } from '@conductor/plans/lib/view';

// ---- conditions: curried, declared once, shared by a stage ----

export type Cond = (v: PlanView) => boolean;
/** A condition as a step takes it: a function, an item name (held in the pack; `'!x'` not held) or a list of them (all). */
export type If = Cond | string | readonly (Cond | string)[];

export const all = (...cs: If[]): Cond => {
    const f = cs.map(toCond);
    return v => f.every(c => c(v));
};
export const any = (...cs: If[]): Cond => {
    const f = cs.map(toCond);
    return v => f.some(c => c(v));
};
export const not = (c: If): Cond => {
    const f = toCond(c);
    return v => !f(v);
};
/** A string is an item held (`'!Key'`: not held); a list is all of its entries. */
export const toCond = (c: If): Cond => {
    if (typeof c === 'string') return c.startsWith('!') ? lacks(c.slice(1)) : held(c);
    if (typeof c === 'function') return c;
    return all(...c);
};

/** A pack count with its comparisons: `bones.is(4)`, `disk.some`. */
export type Count = ((v: PlanView) => number) & {
    is(n: number): Cond;
    ge(n: number): Cond;
    le(n: number): Cond;
    gt(n: number): Cond;
    lt(n: number): Cond;
    some: Cond;
    none: Cond;
};
const counter = (f: (v: PlanView) => number): Count => {
    const g = (v: PlanView) => f(v);
    return Object.assign(g, {
        is:
            (n: number): Cond =>
            v =>
                f(v) === n,
        ge:
            (n: number): Cond =>
            v =>
                f(v) >= n,
        le:
            (n: number): Cond =>
            v =>
                f(v) <= n,
        gt:
            (n: number): Cond =>
            v =>
                f(v) > n,
        lt:
            (n: number): Cond =>
            v =>
                f(v) < n,
        some: (v: PlanView) => f(v) > 0,
        none: (v: PlanView) => f(v) === 0,
    });
};
/** A `Count` of any view function. */
export const tally = counter;
/** `v.inv(item)`: an exact name, or a pattern. */
export const inv = (item: ItemSpec) => counter(v => v.inv(item));
/** The pack items whose name `re` matches, summed (`view.count`). */
export const stack = (re: RegExp) => counter(v => view.count(v, re));
/** How often the phase `name` was tried, failed runs too (`v.runs`: throws on an unknown name). Was it done: `did`. */
export const ran = (name: string) => counter(v => v.runs(name));
/** How often the phase `name` ended done (`v.timesDone`: throws on an unknown name). */
export const did = (name: string) => counter(v => v.timesDone(name));
/** The sum of counts. */
export const total = (...cs: Count[]) => counter(v => cs.reduce((a, c) => a + c(v), 0));
/** The pack's slots in use. */
export const packed = counter(v => v.state.inventory.length);
/** The player's tile coordinates: `posX.ge(2557)`, `posZ.lt(6000)`. */
export const posX = counter(view.px);
export const posZ = counter(view.pz);

export const held =
    (item: ItemSpec): Cond =>
    v =>
        view.has(v, item);
export const lacks =
    (item: ItemSpec): Cond =>
    v =>
        !view.has(v, item);
export const worn =
    (re: RegExp): Cond =>
    v =>
        view.wears(v, re);
/** `re` in a recent dialog page (`view.heardPage`) or a game message. */
export const said =
    (re: RegExp): Cond =>
    v =>
        view.heardPage(v, re);
/** `re` in neither a recent dialog page nor a game message. */
export const unsaid =
    (re: RegExp): Cond =>
    v =>
        !view.heardPage(v, re);
/** `re` in a line of a recent dialog page only (`view.saidLine`): no game messages. */
export const saidLine =
    (re: RegExp): Cond =>
    v =>
        view.saidLine(v, re);
/** `re` in a whole recent dialog page only (`view.saidPage`): no game messages. */
export const saidPage =
    (re: RegExp): Cond =>
    v =>
        view.saidPage(v, re);
/** `re` in a line of a recent dialog or a game message (`view.heard`). */
export const heard =
    (re: RegExp): Cond =>
    v =>
        view.heard(v, re);
/**
 * `re` in the quest's journal as last seen open (its lines joined by single spaces). Unlike the dialog and message
 * history it is still there after a restart; false before this plan run has read it (`readJournal`).
 */
export const written =
    (id: string, re: RegExp): Cond =>
    v =>
        v.journalSays(id, re) === true;
export const floor =
    (n: number): Cond =>
    v =>
        view.lvl(v) === n;
export const inBox =
    (x0: number, x1: number, z0: number, z1: number, level?: number): Cond =>
    v =>
        view.box(v, x0, x1, z0, z1, level);
export const within =
    (x: number, z: number, r: number, level?: number): Cond =>
    v =>
        view.near(v, x, z, r, level);
/** The quest tab shows it started (yellow), or started or done. */
export const started =
    (id: string): Cond =>
    v =>
        view.started(v, id);
export const begun =
    (id: string): Cond =>
    v =>
        view.begun(v, id);
/** The quest tab shows it done. */
export const finished =
    (id: string): Cond =>
    v =>
        v.questDone(id);
/** A loc whose name `re` matches is nearby. */
export const nearLoc =
    (re: RegExp): Cond =>
    v =>
        view.nearLoc(v, re);
/** The previous phase run was `name` and it ended done. */
export const lastDone =
    (name: string): Cond =>
    v =>
        view.lastDone(v, name);
/** The previous phase run was one of `names`. */
export const just =
    (...names: string[]): Cond =>
    v =>
        view.lastIs(v, ...names);

// ---- spots ----

/** A spot as `at(x, z, tolerance = 1, level?)` takes it, or as an `At`. */
export type Spot = At | readonly [x: number, z: number, tolerance?: number, level?: number];
/** A tile as `tile(x, z, level?)` takes it, or as a `Tile`. */
export type TileIn = Tile | readonly [x: number, z: number, level?: number];
const sp = (s: Spot | undefined): At | undefined => (Array.isArray(s) ? at(...(s as [number, number])) : (s as At));
const tl = (t: TileIn | undefined): Tile | undefined =>
    Array.isArray(t) ? tile(...(t as [number, number])) : (t as Tile);
/**
 * A plain name as an anchored, regex-escaped pattern; a string with a leading `^` is a pattern and kept as it is, and
 * so is a RegExp (its source, for the one that matches by substring: `/experimental anvil/`).
 */
const rx = (s: string | RegExp) =>
    typeof s !== 'string' ? s.source : s.startsWith('^') ? s : `^${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
/** A pack item as `use` and `mix` take it: a name or pattern, or an obj id (`{ id }`, with its `name` when given). */
export type ItemRef = string | RegExp | { id: number; name?: string };
const ref = (i: ItemRef) =>
    typeof i === 'string' || i instanceof RegExp
        ? rx(i)
        : { id: i.id, ...(i.name === undefined ? {} : { name: rx(i.name) }) };
/** An NPC to talk to: `who('Brundt the Chieftain', [2659, 3669, 3])`; `extra` rides along (`{ option }`). */
export const who = (npc: string | RegExp, spot: Spot, extra?: object) =>
    ({ npc: rx(npc), at: sp(spot) as At, ...extra }) as Who;

// ---- steps ----

/** What a step is compiled under. */
export interface Ctx {
    /** The stage conditions around the step, outermost first. */
    stage: readonly Cond[];
    /** The ledger of the stage it sits in, for `ask` and `tick`. */
    ledger?: { item: string; tick: Opts };
    /** The plan's `fails`: applies to a step with none of its own. */
    fails?: Pick<Opts, 'onFail' | 'maxFails'>;
}
export type Step = (c: Ctx) => Phase[];
type Steps = readonly (Step | readonly Step[])[];

/** What a failure of a step means: one of these. */
interface Fails {
    /** `F(n)`; `true` is `{ onFail: 'continue' }` with no failure limit. */
    skip?: number | true;
    /** A failure is tried again at once; the `retry`-th in a row fails the plan. */
    retry?: number;
    /** The first failure ends the plan, whatever the plan's `fails` say: why is in ONE_TRY (tools/lib/plan-lint.ts). */
    once?: true;
    /** As `retry`, but a try that ended low on Hitpoints ends the plan (lib/on-fail.ts): for a fight whose `when` reads no food. */
    retryUnhurt?: number;
    /** No fail options at all, not even the plan's default. */
    bare?: boolean;
}

/** What every step takes: its own condition, its fails (`skip`, `retry`, `retryUnhurt`, `once` or `bare`), phase options. */
export interface O extends Fails {
    if?: If;
    until?: Predicate;
    settle?: boolean;
    /** A walk takes the fight the run before it ends in as it goes (Phase.atOnce), not once it is over. */
    atOnce?: Phase['atOnce'];
    /** The server has one of what the step works on: another player's turn at it is waited out (Phase.lone); a `fight` tries it meanwhile. */
    lone?: true;
    obtains?: Phase['obtains'];
    optionalItems?: Phase['optionalItems'];
    leftOut?: Phase['leftOut'];
    counts?: Phase['counts'];
    /** What a bank step with computed params never deposits (Phase.keeps). */
    keeps?: Phase['keeps'];
}

const conj = (cs: readonly Cond[]): Predicate | undefined =>
    cs.length === 0 ? undefined : cs.length === 1 ? cs[0] : v => cs.every(c => c(v));

/**
 * The fail options a `skip`, `retry`, `retryUnhurt`, `once` or `bare` stands for; undefined when none is set. There is none for a number
 * of tries alone: without an `onFail` the first failure ends the plan whatever `maxFails` says.
 */
function failsOf(f: Fails): Pick<Opts, 'onFail' | 'maxFails'> | undefined {
    if ([f.skip, f.retry, f.retryUnhurt, f.once, f.bare].filter(x => x !== undefined).length > 1)
        throw new Error('one of skip, retry, retryUnhurt, once and bare');
    if (f.retry !== undefined) return { onFail: 'retry', maxFails: f.retry };
    if (f.retryUnhurt !== undefined) return { onFail: retryUnhurt, maxFails: f.retryUnhurt };
    if (f.once) return { onFail: 'fail' };
    if (f.skip !== undefined) return f.skip === true ? { onFail: 'continue' } : F(f.skip);
    return f.bare ? {} : undefined;
}

/** A fight is never tried again unnoticed: under a plan's own `fails` it says its tries itself. */
function fightSaysItsTries(c: Ctx, name: string, o?: O): void {
    if (c.fails && !failsOf(o ?? {}))
        throw new Error(
            `fight ${name}: the plan's \`fails\` would try it again; say once, retryUnhurt, retry, skip or bare`,
        );
}

/** The `when` and options of a step's phases; `extra` stage conditions go after the step's own. */
function resolve(c: Ctx, o: O = {}, extra: readonly Cond[] = []) {
    const fails = failsOf(o) ?? c.fails;
    const opts: Opts = { ...fails };
    if (o.until) opts.until = o.until;
    if (o.settle !== undefined) opts.settle = o.settle;
    if (o.atOnce) opts.atOnce = o.atOnce;
    if (o.lone) opts.lone = true;
    if (o.obtains) opts.obtains = o.obtains;
    if (o.optionalItems) opts.optionalItems = o.optionalItems;
    if (o.leftOut) opts.leftOut = o.leftOut;
    if (o.counts) opts.counts = o.counts;
    if (o.keeps) opts.keeps = o.keeps;
    return { when: conj([...c.stage, ...(o.if === undefined ? [] : [toCond(o.if)]), ...extra]), opts };
}
const mk =
    (o: O | undefined, build: (when: Predicate | undefined, opts: Opts, c: Ctx) => Phase): Step =>
    c => {
        const r = resolve(c, o);
        return [build(r.when, r.opts, c)];
    };
const flat = (steps: Steps) => steps.flat() as Step[];

/** `cond` holds for every step in `steps`: it leads their `when`. */
export const stage =
    (cond: If, ...steps: Steps): Step =>
    c =>
        flat(steps).flatMap(s => s({ ...c, stage: [...c.stage, toCond(cond)] }));
/** `make` n times: the name, then `name-b`, `name-c`: a done phase picked twice in a row ends the plan. */
export const rep =
    (name: string, n: number, make: (name: string) => Step): Step =>
    c =>
        Array.from({ length: n }, (_, i) => make(i === 0 ? name : `${name}-${String.fromCharCode(97 + i)}`)).flatMap(
            s => s(c),
        );

/**
 * A ledger: a stack of `item` in the pack, one dropped per finished step, so the count is the stage and a restart
 * reads it back. `is(n)` is the stage condition, `at(n, ...steps)` a stage with `ask` and `tick` bound to the item.
 * The drop's own options (`tick`) default to `{ onFail: 'retry', maxFails: 4 }`.
 */
export function ledger(item: string, tick: Opts = { onFail: 'retry', maxFails: 4 }) {
    const count = inv(item);
    const stageAt =
        (n: number, more: Cond[], steps: Steps): Step =>
        c =>
            flat(steps).flatMap(s =>
                s({ ...c, stage: [...c.stage, count.is(n), ...more], ledger: { item: rx(item), tick } }),
            );
    return {
        count,
        is: (n: number): Cond => count.is(n),
        at: (n: number, ...steps: Steps): Step => stageAt(n, [], steps),
        /** `at` with a further stage condition: `when(5, begun(ID), ...steps)`. */
        when: (n: number, cond: If, ...steps: Steps): Step => stageAt(n, [toCond(cond)], steps),
    };
}

/** The `when` a kind takes right after its arguments, or the options when that slot holds them. */
const opt = <X extends O>(w?: If | X, o?: X): X => {
    if (typeof w === 'object' && w !== null && !Array.isArray(w)) {
        if (o) throw new Error('a step takes its options once: either in the `when` slot or after it');
        return w as X;
    }
    if (w !== undefined && o?.if !== undefined) throw new Error('a step has its `when` twice: positional and `if`');
    return { ...o, ...(w === undefined ? {} : { if: w as If }) } as X;
};
const st = <X extends O>(
    w: If | X | undefined,
    o: X | undefined,
    build: (x: X, when: Predicate | undefined, opts: Opts) => Phase,
): Step => {
    const x = opt(w, o);
    return mk(x, (when, opts) => build(x, when, opts));
};
const dropOf = (list: readonly (string | { item: string; count?: number })[], anchor: boolean) =>
    list.map(i => {
        const o = typeof i === 'string' ? { item: i } : i;
        return anchor ? { ...o, item: rx(o.item) } : o;
    });

// Every kind below is `kind(name, ...arguments, when?, options?)`: `when` is an `If` (a function, a list, an item
// name), and a plain object in its place is the options. `ch` are dialog choices, `on` the loc's tile, `flick` the
// protection prayer that is on, flicked on the way there.
type ProtectionPrayer = (typeof FLICK_PRAYERS)[number];
type OnTile = O & { on?: TileIn };
type LocO = O & {
    on?: TileIn;
    ch?: string[];
    expect?: string;
    unreachable?: boolean;
    escape?: boolean;
    wayOutNext?: boolean;
    flick?: ProtectionPrayer;
    ignoreHits?: boolean;
    handOver?: boolean;
    wilderness?: boolean;
};
const locExtra = (x: LocO) =>
    x.on ||
    x.ch ||
    x.expect ||
    x.unreachable ||
    x.escape ||
    x.wayOutNext ||
    x.flick ||
    x.ignoreHits ||
    x.handOver ||
    x.wilderness
        ? {
              ...(x.on ? { tile: tl(x.on) } : {}),
              ...(x.ch ? { choices: x.ch } : {}),
              ...(x.expect ? { expect: x.expect } : {}),
              ...(x.unreachable ? { unreachable: true } : {}),
              ...(x.wilderness ? { wilderness: true } : {}),
              ...(x.escape ? { escape: true } : {}),
              ...(x.wayOutNext ? { wayOutNext: true } : {}),
              ...(x.flick ? { flick: x.flick } : {}),
              ...(x.ignoreHits ? { ignoreHits: true } : {}),
              ...(x.handOver ? { handOver: true } : {}),
          }
        : undefined;

/** Talk to `npc`; `p` more talk params. */
export const talk = (
    name: string,
    npc: Who,
    w?: If | (O & { ch?: ChoiceSpec[]; p?: Parameters<typeof talkTo>[4] }),
    o?: O & { ch?: ChoiceSpec[]; p?: Parameters<typeof talkTo>[4] },
): Step => st(w, o, (x, when, opts) => talkTo(name, npc, when, opts, { ...(x.ch ? { choices: x.ch } : {}), ...x.p }));
type ContO = O & { ch?: string[]; handOver?: boolean };
/** Answer the dialog already open. */
export const cont = (name: string, w?: If | ContO, o?: ContO): Step =>
    st(w, o, (x, when, opts) =>
        dialog(name, when, opts, {
            ...(x.ch ? { choices: x.ch } : {}),
            ...(x.handOver ? { handOver: true } : {}),
        }),
    );
/**
 * A talk that changes no item, in a ledger stage: `name` talks while `marker` is not in the dialog history, `tick-name`
 * drops one ledger item once it is.
 */
export const ask =
    (name: string, npc: Who, marker: RegExp, w?: If | (O & { ch?: string[] }), o?: O & { ch?: string[] }): Step =>
    c => {
        const x = opt(w, o);
        const own = x.if === undefined ? [] : [toCond(x.if)];
        return [
            ...tick(`tick-${name}`, said(marker))(c),
            ...talk(name, npc, { ...x, if: all(unsaid(marker), ...own) })(c),
        ];
    };
/** Drop one ledger item, in a ledger stage. */
export const tick =
    (name: string, w?: If | O, o?: O): Step =>
    c => {
        if (!c.ledger) throw new Error(`tick "${name}" needs a ledger stage`);
        const x = opt(w, o);
        if (x.bare) throw new Error(`tick "${name}" cannot be bare: it takes the ledger's drop options`);
        const r = resolve(c, x);
        const own =
            x.skip !== undefined || x.retry !== undefined || x.retryUnhurt !== undefined || x.once !== undefined;
        const { onFail: _f, maxFails: _m, ...rest } = r.opts;
        return [
            phase(
                items,
                { drop: [{ item: c.ledger.item, count: 1 }] },
                { ...(own ? r.opts : { ...rest, ...c.ledger.tick }), name, ...(r.when ? { when: r.when } : {}) },
            ),
        ];
    };

/** Use the pack item `item` on the loc `loc` from `spot`. */
export const use = (name: string, item: ItemRef, loc: string | RegExp, spot?: Spot, w?: If | LocO, o?: LocO): Step =>
    st(w, o, (x, when, opts) => interactUse(name, ref(item), rx(loc), sp(spot), when, opts, locExtra(x)));
/**
 * Use each of the pack items `list` (repeats allowed; a name or pattern, or `{ id }` for one exact item) on the loc
 * `loc`, the one on `on` when given, from `spot`.
 */
export const useEach = (
    name: string,
    list: readonly (string | RegExp | { id: number })[],
    loc: string | RegExp,
    spot?: Spot,
    w?: If | OnTile,
    o?: OnTile,
): Step =>
    st(w, o, (x, when, opts) =>
        talkUse(
            name,
            list.map(i => ref(i) as string | { id: number }),
            rx(loc),
            tl(x.on),
            sp(spot),
            when,
            opts,
        ),
    );
/** Use one pack item on another: `a` on `on`, making `product` when given; `at` a spot to stand at. */
export const mix = (
    name: string,
    a: ItemRef,
    on: ItemRef,
    product?: string | RegExp,
    w?: If | (O & { at?: Spot }),
    o?: O & { at?: Spot },
): Step =>
    st(w, o, (x, when, opts) =>
        combine(
            name,
            { use: ref(a) as string, on: ref(on) as string, ...(product ? { product: rx(product) } : {}) },
            when,
            opts,
            x.at ? { at: sp(x.at) } : undefined,
        ),
    );
/** Send `option` to the loc `loc` (a RegExp option is its source, unanchored: `/Cross/`). */
export const op = (
    name: string,
    loc: string | RegExp,
    option: string | RegExp,
    spot?: Spot,
    w?: If | LocO,
    o?: LocO,
): Step => st(w, o, (x, when, opts) => locOp(name, rx(loc), rx(option), sp(spot), when, opts, locExtra(x)));
export const up = (name: string, spot?: Spot, w?: If | LocO, o?: LocO): Step =>
    st(w, o, (x, when, opts) => ladderUp(name, sp(spot), when, opts, locExtra(x)));
export const down = (name: string, spot?: Spot, w?: If | LocO, o?: LocO): Step =>
    st(w, o, (x, when, opts) => ladderDown(name, sp(spot), when, opts, locExtra(x)));
export const stairs = (
    name: string,
    loc: 'Staircase' | 'Stairs',
    option: string,
    spot?: Spot,
    w?: If | LocO,
    o?: LocO,
): Step =>
    st(w, o, (x, when, opts) =>
        stairsPhase(name, rx(loc) as '^Staircase$', rx(option), sp(spot), when, opts, locExtra(x)),
    );
export const open = (name: string, loc: string, spot?: Spot, w?: If | OnTile, o?: OnTile): Step =>
    st(w, o, (x, when, opts) => openLoc(name, rx(loc), sp(spot), when, opts, tl(x.on)));
/** `^Search$` the loc; `expect` ends it done once that text shows. */
export const search = (
    name: string,
    loc: string,
    spot?: Spot,
    w?: If | (OnTile & { expect?: string }),
    o?: OnTile & { expect?: string },
): Step => st(w, o, (x, when, opts) => searchPhase(name, rx(loc), tl(x.on), sp(spot), x.expect, when, opts));
/** Send `option` to the pack item `it`; `expect` ends it done once that text shows, `at` a spot to stand at, `ch` dialog choices. */
export const item = (
    name: string,
    it: string,
    option: string,
    w?: If | (O & { at?: Spot; expect?: string; ch?: string[]; escape?: boolean; wilderness?: boolean }),
    o?: O & { at?: Spot; expect?: string; ch?: string[]; escape?: boolean; wilderness?: boolean },
): Step =>
    st(w, o, (x, when, opts) =>
        itemOp(name, rx(it), rx(option), when, opts, {
            ...(x.ch ? { choices: x.ch } : {}),
            ...(x.expect ? { expect: x.expect } : {}),
            ...(x.at ? { at: sp(x.at) } : {}),
            ...(x.escape ? { escape: true } : {}),
            ...(x.wilderness ? { wilderness: true } : {}),
        }),
    );
/** Use the pack item `it` on the NPC `npc`, standing at `spot` when given; `ch` the dialog it opens. */
export const give = (
    name: string,
    npc: string | RegExp,
    it: ItemRef,
    spot: Spot | undefined,
    w?: If | (O & { ch?: string[]; npcId?: number }),
    o?: O & { ch?: string[]; npcId?: number },
): Step =>
    st(w, o, (x, when, opts) =>
        phase(
            interact,
            {
                target: 'npc',
                name: rx(npc),
                use: { item: ref(it) },
                ...(x.npcId === undefined ? {} : { npcId: x.npcId }),
                ...(spot ? { at: sp(spot) as At } : {}),
                ...(x.ch ? { choices: x.ch } : {}),
            },
            { ...opts, name, ...(when ? { when } : {}) },
        ),
    );
export const eat = (name: string, food: string, w?: If | O, o?: O): Step =>
    st(w, o, (_, when, opts) => eatPhase(name, food, when, opts));
export const wear = (name: string, gear: Parameters<typeof wearPhase>[1], w?: If | O, o?: O): Step =>
    st(w, o, (_, when, opts) => wearPhase(name, gear, when, opts));
/** Wield the best of `weapon` held when it is not in hand: before a fight that answers an attack with what is worn. */
export const wieldBest = (name: string, weapon: Intent, w?: If | O, o?: O): Step =>
    st(w, o, (_, when, opts) =>
        wearPhase(
            name,
            [weapon],
            v => {
                const best = toWield(weapon, v);
                return best !== undefined && v.worn(best) === 0 && (when?.(v) ?? true);
            },
            opts,
        ),
    );
/** Drop pack items: names (anchored), or `{ item, count }`. */
export const drop = (
    name: string,
    list: readonly (string | { item: string; count?: number })[],
    w?: If | O,
    o?: O,
): Step =>
    st(w, o, (_, when, opts) =>
        phase(items, { drop: dropOf(list, true) }, { ...opts, name, ...(when ? { when } : {}) }),
    );

type TravelTo = Parameters<typeof walk>[1];
type Pt = TravelTo | readonly [number, number];
const pt = (to: Pt) => (Array.isArray(to) ? { x: to[0], z: to[1] } : to) as TravelTo;
/** Walk to `to`, `tol` tiles of tolerance; `p` more travel params. */
export const go = (
    name: string,
    to: Pt,
    w?: If | (O & { tol?: number; p?: Parameters<typeof walk>[4] }),
    o?: O & { tol?: number; p?: Parameters<typeof walk>[4] },
): Step =>
    st(w, o, (x, when, opts) =>
        walk(name, pt(to), when, opts, { ...(x.tol !== undefined ? { tolerance: x.tol } : {}), ...x.p }),
    );
/** Run to `to` out of a fight; `tol` and `p` as `go` takes them. */
export const flee = (
    name: string,
    to: Pt,
    w?: If | (O & { tol?: number; p?: Parameters<typeof walk>[4] }),
    o?: O & { tol?: number; p?: Parameters<typeof walk>[4] },
): Step =>
    st(w, o, (x, when, opts) =>
        fleePhase(
            name,
            pt(to),
            when,
            opts,
            x.tol !== undefined || x.p ? { ...(x.tol !== undefined ? { tolerance: x.tol } : {}), ...x.p } : undefined,
        ),
    );

type CombatIn = z.input<typeof combat.params>;
/** `pray`: the attack prayers are flicked, for a fight with no protection prayer (lib/attack-prayers.ts). */
type FightP = Omit<CombatIn, 'target' | 'area'>;
type FightO = O & { p?: FightP | ((v: PlanView) => FightP); pray?: boolean };
type FightArea = readonly [x: number, z: number, radius: number, level?: number] | NonNullable<CombatIn['area']>;
const areaOf = (area: FightArea): NonNullable<CombatIn['area']> =>
    'x' in area
        ? area
        : { x: area[0], z: area[1], radius: area[2], ...(area[3] === undefined ? {} : { level: area[3] }) };
/** Fight `target` in the area `[x, z, radius, level?]`; `p` more combat params (food, eatBelow, prayers...), or what gives them. */
export const fight =
    (name: string, target: string, area: FightArea, w?: If | FightO, o?: FightO): Step =>
    c => {
        fightSaysItsTries(c, name, opt(w, o));
        return st(w, o, (x, when, opts) => {
            const a = areaOf(area);
            const { p: more } = x;
            const whole = (its?: FightP) => ({ target, area: a, ...(x.lone && { lone: true }), ...its }) as CombatIn;
            const params =
                typeof more === 'function'
                    ? (v: PlanView) => whole(more(v))
                    : x.pray
                      ? (v: PlanView) => ({ ...whole(more), ...attackPrayers(v) })
                      : whole(more);
            return phase(combat, params, {
                ...opts,
                name,
                ...(when ? { when } : {}),
            });
        })(c);
    };
/** `area`, or as wide a one round the bot that stands outside it: the task walks back into its area, and what it came for lets go. */
const roundBot = (area: NonNullable<CombatIn['area']>, v: PlanView): NonNullable<CombatIn['area']> => {
    const here = { x: view.px(v), z: view.pz(v) };
    return inArea(combat.params.shape.area.parse(area), here) ? area : { ...area, ...here };
};
/** How the combat task ends with nobody of its names on the bot. */
const NONE_LEFT = 'no-attackers';
/**
 * Fights what attacks the bot, and nothing else: a plain `fight` goes on to the next of the name after a kill, as the last hit
 * counts as a fight for some ticks. For the same reason a run that found nobody is followed by the plan's next step, and not
 * by another like it: two ended the plan ("nothing left to do"). Whom the task itself would take on is fought at once, where
 * the bot stands: a troll at the cave mouth, outside the area, was walked away from until the plan ended.
 */
export const fightOff = (
    name: string,
    target: string,
    area: FightArea,
    when: If,
    { p, ...o }: FightO & { p: NonNullable<FightO['p']> },
): Step => {
    const its = (v: PlanView) => ({
        ...(typeof p === 'function' ? p(v) : p),
        onlyAttackers: true,
        area: roundBot(areaOf(area), v),
    });
    const someone: Cond = v => attackingTarget(v.state, combat.params.parse({ target, ...its(v) })) !== undefined;
    const foundNone: Cond = v => v.last?.phase === name && v.last.code === NONE_LEFT;
    return fight(name, target, area, all(when, any(not(foundNone), someone)), { ...o, p: its });
};
/** `id` for one that shares its name with others, `own` for one the server lays for the player alone, `tiles` for a map spawn. */
type GroundItem = { item: string; count?: number; id?: number; own?: true; tiles?: { x: number; z: number }[] };
/** Each item that spawns on the map is taken only from its spawn tiles (lib/item-spawns.ts), but for the player's own. */
const spawnOnly = (wanted: GroundItem[]) =>
    wanted.map(i => {
        const tiles = !i.own && !i.tiles && (ITEM_SPAWNS as Record<string, { x: number; z: number }[]>)[i.item];
        return tiles ? { ...i, tiles } : i;
    });
/** Take ground items (names as written, `{ item, count, id, own }` for more than one, one kind of a name, the player's own) in the area `[x, z, radius, level?]`. */
export const get = (
    name: string,
    area: readonly [x: number, z: number, radius: number, level?: number],
    list: readonly (string | GroundItem)[],
    w?: If | (O & { wait?: number }),
    o?: O & { wait?: number },
): Step =>
    st(w, o, (x, when, opts) =>
        phase(
            pickup,
            {
                area: { x: area[0], z: area[1], radius: area[2], ...(area[3] === undefined ? {} : { level: area[3] }) },
                items: spawnOnly(list.map(i => (typeof i === 'string' ? { item: i } : i))),
                ...(x.wait !== undefined ? { maxWaitTicks: x.wait } : {}),
            },
            { ...opts, name, ...(when ? { when } : {}) },
        ),
    );
/** Buy `wares` from `npc`'s shop (`atShop` is `{ x, z }`). */
export const buy = (
    name: string,
    npc: string,
    atShop: Parameters<typeof buyPhase>[2],
    wares: Parameters<typeof buyPhase>[3],
    w?: If | O,
    o?: O,
    extra?: Parameters<typeof buyPhase>[6],
): Step => st(w, o, (_, when, opts) => buyPhase(name, npc, atShop, wares, when, opts, extra));
/** Bank at `area` (the nearest bank when undefined): keep and take as `bankAt` takes them. */
export const bank = (
    name: string,
    area: Parameters<typeof bankAt>[1],
    spec: Parameters<typeof bankAt>[2],
    w?: If | O,
    o?: O,
): Step => st(w, o, (_, when, opts) => bankAt(name, area, spec, when, opts));

/** What of a pack stays at a bank visit, where a route may carry the same in numbers or something else of the same name. */
export interface KitLimits {
    keep: readonly (string | Intent)[];
    /** The most the plan wants of a name. */
    most: Readonly<Record<string, number>>;
    /** The ids that are meant by a name several items share: one of each. */
    own?: Readonly<Record<string, readonly number[]>>;
}
/** The kept names that take slots for nothing: more than `most` of one, or another item than the plan's `own`. */
export const tooMany = (v: PlanView, { most, own = {} }: KitLimits): string[] => [
    ...Object.keys(most).filter(name => v.inv(name) > most[name]!),
    ...Object.entries(own).flatMap(([name, ids]) => {
        const mine = v.state.inventory.filter(i => i.name === name).map(i => i.id);
        return mine.some((id, i) => !ids.includes(id) || mine.indexOf(id) !== i) ? [name] : [];
    }),
];
/**
 * What a kit visit does with the pack: all but `keep` is banked, and of what there is too much (`tooMany`) everything, the
 * plan's part of it fetched again beside `take`. A name kept without a limit fills the pack for good when the route comes
 * with many of it (14 Swordfish stopped Watchtower, ordinary Bones Sheep Herder, 2026-12-25).
 */
export const kitVisit = (v: PlanView, limits: KitLimits, take: Withdraw[]): BankSpec => {
    const over = tooMany(v, limits);
    const again = over.flatMap((name): Withdraw[] =>
        limits.own?.[name]
            ? limits.own[name]
                  .filter(id => v.state.inventory.some(i => i.id === id))
                  .map(id => ({ item: name, ids: [id], count: 1, upTo: true }))
            : [topUp(name, limits.most[name]!)],
    );
    return { keep: limits.keep.filter(k => typeof k !== 'string' || !over.includes(k)), take: [...take, ...again] };
};

/** The phase `refit` adds: a constant, for the reason JOURNAL_READ is one. */
const REFIT = 'refit';
/**
 * What a quest begun needs in the pack again, from the bank: a death keeps three items and leaves the bot in Lumbridge
 * with the quest where it was, and the leg's own preps are over by then. Done once a run (tried three times), each item up to its
 * count, so a bank short of one leaves it to the steps that get it elsewhere. `lost` says what is missing; it must not hold where the plan
 * itself used the items up. With `keep`, all else in the pack is banked first: for a leg put off, whose pack other legs filled.
 */
export const refit = (
    area: Parameters<typeof bankAt>[1],
    take: readonly [string | Intent, number][],
    lost: If,
    keep?: BankSpec['keep'],
): Step =>
    bank(
        REFIT,
        area,
        {
            ...(keep && { keep }),
            take: take.map(([what, count]) => {
                if (!isIntent(what)) return { item: what, count, upTo: true };
                return count > 1 ? { fill: what, count } : what;
            }),
        },
        all(did(REFIT).none, ran(REFIT).lt(3), lost),
        { optionalItems: take.flatMap(([what]) => (isIntent(what) ? [] : what)) },
    );

/**
 * `refit` for a plan that goes where no bank is: it is over only when nothing it went for is missing that the bank has, or
 * may have. In a pack without room for it, all but `keep` is banked first. What the bank has none of is the plan's to say:
 * by a dead end that holds before it leaves, not after.
 */
export const refitAll = (
    take: readonly [item: string | Intent, count: number][],
    lost: If,
    keep: NonNullable<BankSpec['keep']>,
): Step => {
    const names = take.flatMap(([what]) => (isIntent(what) ? [] : [what]));
    const missing: Cond = v => take.some(([what, count]) => v.held(what) < count && mayBank(v, what));
    // A stack takes one slot, of anything else each its own.
    const slots = (v: PlanView) =>
        take.reduce((n, [what, count]) => n + (count > MOST_APART ? 1 : Math.max(0, count - v.held(what))), 0);
    return st(all(lost, missing, ran(REFIT).lt(4)), { skip: 3, optionalItems: names }, (_, on, opts) =>
        bankAt(
            REFIT,
            undefined,
            v => ({
                ...(v.free < slots(v) && { keep }),
                take: take.flatMap(([what, count]) => {
                    if (count === 1 && v.held(what) > 0) return [];
                    return [isIntent(what) ? what : topUp(what, count)];
                }),
            }),
            on,
            opts,
        ),
    );
};
/** More of one thing than a kit has of what does not stack. */
const MOST_APART = 14;
/** The bank has it, or was not seen yet. */
export const mayBank = (v: PlanView, what: ItemSpec): boolean => (v.bank(what) ?? 1) > 0;

/** A thing of the quest that can lie in the bank. */
export interface InBank {
    item: string;
    /** Its obj id, where other things have its name too. */
    id?: number;
    count?: number;
    /** The quest still needs it; that it is not held is asked besides. */
    wanted: Cond;
}
/**
 * Fetches a quest's things from the bank. A leg put off halfway leaves them there with the rest of its pack, and most
 * givers look in the bank too: they give no second one, so the plan would ask for ever. A phase for each, `fetch-<name>`,
 * done at most once a run (tried twice): when the bank is known to hold it, or, in a run that went on with a quest begun
 * before (`begin` is the phase that begins it), while the bank has not been seen. With no room the pack goes in but for `keep`
 * (or what plans/lib/few.ts leaves of it).
 */
export const fromBank =
    (
        begin: string,
        things: Record<string, InBank>,
        keep: NonNullable<BankSpec['keep']> | ((v: PlanView) => BankSpec),
        when: If,
    ): Step =>
    c =>
        Object.entries(things).flatMap(([key, { item: name, id, count = 1, wanted }]) => {
            const fetch = `fetch-${key}`;
            const missing: Cond = v =>
                ![...v.state.inventory, ...v.state.equipment].some(i =>
                    id === undefined ? i.name === name : i.id === id,
                );
            const banked: Cond = v => (v.bank(name) ?? (v.runs(begin) === 0 ? 1 : 0)) > 0;
            return st(
                all(when, wanted, missing, banked, did(fetch).none, ran(fetch).lt(2)),
                { skip: 3 },
                (_, on, opts) =>
                    bankAt(
                        fetch,
                        undefined,
                        v => {
                            const pack = v.free >= count ? {} : typeof keep === 'function' ? keep(v) : { keep };
                            const wants = { item: name, count, upTo: true, ...(id !== undefined && { ids: [id] }) };
                            return { ...pack, take: [wants, ...(pack.take ?? [])] };
                        },
                        on,
                        opts,
                    ),
            )(c);
        });

/** Any task as a phase of the stage: the escape hatch for a shape no kind covers. */
export const task =
    <S extends z.ZodType, M extends object>(
        name: string,
        def: TaskDef<S, M>,
        params: z.input<S> | ((v: PlanView) => z.input<S>),
        w?: If | O,
        o?: O,
    ): Step =>
    c => {
        if (def.name === combat.name) fightSaysItsTries(c, name, opt(w, o));
        const r = resolve(c, opt(w, o));
        return [phase(def, params, { ...r.opts, name, ...(r.when ? { when: r.when } : {}) })];
    };
/** The phase `readJournal` adds: a constant, since the lint reads a literal against every plan importing this module. */
const JOURNAL_READ = 'journal-read';
/**
 * Reads the quest's journal for `written`, once, when the plan starts on a quest already begun: what a restart lost with
 * the dialog history. Not after the plan's own `begin` phase, which leaves nothing to look up, unless that failed: a
 * dialog left open from before the plan put the read off, and the quest was past that talk. Two failed reads and the
 * plan goes on without: the rendering client publishes no journal text, and a third would end it on the idle rail.
 * For a plan whose markers are journal lines; one that asks which stage the quest is at uses lib/quest-stage.ts, never both.
 */
export const readJournal = (id: string, begin: string): Step =>
    task(
        JOURNAL_READ,
        journal,
        { quest: id },
        [
            started(id),
            any(ran(begin).none, v => v.lastFailed(begin)),
            ran(JOURNAL_READ).lt(2),
            v => v.journalAge(id) === undefined,
            v => journalReadBlocker(v.state) === null,
            // Not the bare combat flag: it stays up well after a fight, and nothing else may be left to run.
            not(v => isAttacked(v.state)),
            // The engine ends the read there; two such would leave none for when the bot is out of it.
            not(v => standsInWilderness(v.state)),
        ],
        { skip: 6 },
    );
/**
 * Begun again in a fight, a plan that goes by the journal knows no stage: the journal does not open there. The fight is won
 * or left first, before any step that would go by a stage. Goes ahead of the journal read and of every step that does not
 * lead out of a fight. `fight-out` is for what the bot fights and what does not hit back.
 */
export const fightFirst = (id: string): Step => {
    const unread: Cond = all(started(id), v => v.journalAge(id) === undefined);
    return c => [
        ...task('fight-left', disengage, {}, [unread, v => isAttacked(v.state)], { retry: 6 })(c),
        ...task('fight-out', wait, { ticks: 50, inFight: true }, [unread, v => inFight(v.state)], {
            until: v => !inFight(v.state) || isAttacked(v.state),
            retry: 6,
        })(c),
    ];
};
/**
 * Quest items that may lie in the bank: a leg put off halfway has its pack banked by the next one. `[name, wanted, refused, count]`:
 * wanted while the quest still needs it and the pack has none; `refused` once whoever gives it was asked in vain, as the server
 * looks into the bank too and gives no second one. Until then no trip is made for it.
 */
export type Banked = readonly [name: string, wanted: Cond, refused?: Cond, count?: number];
/** What a bank visit takes of them: up to, as nobody knows yet what lies there. */
export const takeBanked = (pieces: readonly Banked[], v: PlanView) =>
    pieces.filter(([, wanted]) => wanted(v)).map(([name, , , count = 1]) => ({ item: name, count, upTo: true }));
/** One was refused, and the bank is not known to be without it. */
export const inBankInstead =
    (pieces: readonly Banked[]): Cond =>
    v =>
        pieces.some(([name, wanted, refused]) => refused?.(v) && wanted(v) && v.bank(name) !== 0);
/**
 * What a restart lost with the dialog history is known, or nothing was: the journal was read, or this run began the quest. The
 * same `begin` as `readJournal`'s. False after a restart in a fight, where the journal does not open: until then only that
 * fight is certain, and no walk by the stage is.
 */
export const journalKnown = (id: string, begin: string): Cond =>
    any(not(started(id)), ran(begin).some, ran(JOURNAL_READ).ge(2), v => v.journalAge(id) !== undefined);
/** A hand-written phase, or a function of the context to phases (`staged(c, ...)` is the stage's `when`). */
export const raw =
    (p: Phase | ((c: Ctx) => Phase | Phase[])): Step =>
    c => {
        const r = typeof p === 'function' ? p(c) : p;
        return Array.isArray(r) ? r : [r];
    };
/** The conjunction of a context's stage conditions and `own`, for a `raw` phase's `when`. */
export const staged = (c: Ctx, ...own: Cond[]): Predicate | undefined => conj([...c.stage, ...own]);

/** The phase `roomFor` adds: a constant, for the reason JOURNAL_READ is one. */
const BANK_ROOM = 'bank-room';
export interface RoomSpec {
    /**
     * What the plan has yet to get before it next empties its pack at a bank by itself, as `[slots, while]`: the sum of
     * those that hold is what must be free. A thing given for another takes no slot of its own.
     */
    ahead: readonly (readonly [slots: number | ((v: PlanView) => number), when: If])[];
    /** What stays in the pack: all the plan names, or what one of its phases fetches again. */
    keep: NonNullable<BankSpec['keep']>;
    /** What may be dropped for room, the weakest bite first (default Swordfish). `keep` names it too. */
    food?: readonly string[];
    /** So much of it is not dropped (default 2). */
    spare?: (v: PlanView) => number;
}
/**
 * Room for what the plan has yet to get. A trade with a full pack is refused, loot stays where it lies, and what a script
 * gives beyond the pack falls to the ground or is lost with the message that it was given. So the slots are counted once for
 * the whole plan, and asked for at every stage: at the start, after a death and by a run that went on halfway.
 *
 * `steps(atBank)`: spare food goes first, else all but `keep` into the nearest bank, twice a run at most. `short` is
 * for the steps that lead to a bank from where there is none, and for those that may not go on without room.
 */
export const roomFor = ({ ahead, keep, food = [SWORDFISH], spare = () => 2 }: RoomSpec) => {
    const rows = ahead.map(([slots, when]) => [slots, toCond(when)] as const);
    /** Slots short. */
    const lack = (v: PlanView): number =>
        rows.reduce((n, [slots, when]) => (when(v) ? n + (typeof slots === 'number' ? slots : slots(v)) : n), 0) -
        v.free;
    const meals = food.toSorted((a, b) => foodHeal(a) - foodHeal(b));
    const byFood: Cond = v => lack(v) > 0 && meals.reduce((n, name) => n + v.inv(name), 0) >= lack(v) + spare(v);
    const weakest = (v: PlanView) => {
        let left = Math.max(0, lack(v));
        return meals.flatMap(name => {
            const count = Math.min(left, v.inv(name));
            left -= count;
            return count > 0 ? [{ item: exactName(name).source, count }] : [];
        });
    };
    const short: Cond = v => lack(v) > 0 && !byFood(v) && v.runs(BANK_ROOM) < 2;
    const steps = (atBank: If): Step[] => [
        raw(c =>
            phase(items, v => ({ drop: weakest(v) }), {
                name: 'pack-room',
                when: staged(c, byFood),
                onFail: 'retry',
                maxFails: 3,
            }),
        ),
        bank(BANK_ROOM, undefined, { keep }, all(atBank, short), { skip: 3 }),
    ];
    return { short, steps };
};

// ---- a kit that a death took ----

/** Where an item comes from again. `when`: where the bot can go there from; without it from anywhere. */
export type Again =
    | {
          /**
           * Bought there, at what the server's configs charge as the shelf empties, else at the price its `sells` names, which is
           * no limit (plans/lib/shelves.ts). One whose `serves` fails is named and ends the plan: a shop that the plan opens itself
           * later on has a `when` instead.
           */
          shelf: Shelf;
          when?: Cond;
          /** Where the shop is nearer than any bank: bought there though a bank may hold one, unless it is out of it. */
          nearer?: Cond;
      }
    /** A person who gives another, for `coins` each if he wants any. */
    | { person: Who; ch?: ChoiceSpec[]; p?: Parameters<typeof talkTo>[4]; coins?: number; when?: Cond }
    /** An errand of its own: its steps run while the item is short. */
    | { errand: Step[]; coins?: number; when?: Cond }
    /** The game gives no second one: why not. */
    | { never: string };
export interface KitPart {
    item: string;
    /** Held in all; 1 without it. */
    count?: number;
    /** The ids that serve, of a name several items share. */
    ids?: readonly number[];
    /** The quest still wants it. What is held or worn is counted beside this. */
    due: Cond;
    from: Again;
}
export interface KitAgainSpec {
    /** Coins the plan pays besides (a ship, a fee, a toll on the way to a shelf), kept back from what is bought. */
    coins?: (v: PlanView) => number;
    /** Steps that earn coins when neither pack nor bank has enough. Without them the plan ends and names the sum. */
    earn?: Step[];
    /** Every step here waits for it: outside an instance, off a ship. */
    when?: Cond;
    /** What the bank visit leaves in the pack besides the kit, each up to its number: it has to leave slots for the kit. */
    keep?: Readonly<Record<string, number>>;
}
/** The least a bank visit for coins brings: one too small makes the next one due. */
const PURSE = 500;
const COINS = 'Coins';
/** Visits that may come back without a part the bank record has; then it is had from its source, as if the bank had none. */
const VAIN_VISITS = 2;
/** All visits of a run, whatever they brought: another step that banks what they fetch would have them go on for good. */
const KIT_VISITS = 40;
/** The visit's phase name (a constant: the plan lint checks string literals against each importing plan). */
const KIT_BANK = 'kit-from-bank';
const VISITED = 'kit-visits';
/** Ticks between two looks at a shelf that is out of something, beside the shop: most are back in 100 to 500. */
const REFILL_TICKS = 250;
/** So many of them in a row that bring no piece of a part (3,000 ticks), and the plan ends and names it. */
const REFILLS = 12;
const PACK_SLOTS = 28;
/** In the bank as last seen, or not seen yet. */
export const banked = (v: PlanView, name: string) => (v.bank(name) ?? 1) > 0;
const isNote = (id: number) => configName('obj', id)?.startsWith('cert_') ?? false;
const asName = (word: string) => word.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-');
const slotsOf = (v: PlanView, name: string) => v.state.inventory.filter(i => i.name === name).length;

/**
 * The bank record knows names, not ids, and a visit with no slot free skips what it was for. A part that visits asked for and
 * did not get is counted under the number the bank has of its name: another number, and it is worth another visit.
 */
const vain = (v: PlanView, key: string, name: string) => `kit-vain-${key}-${v.bank(name)}`;
/** One phase a shop, however many objects say it. */
const shopKey = ({ npc, at: { x, z }, trade = '' }: Shelf) => `${npc}@${x},${z}${trade}`;
const refills = (v: PlanView) => (v.waitsOut === 'again' ? 0 : REFILLS);

const holds = (v: PlanView, key: string, name: string) =>
    banked(v, name) && v.count(vain(v, key, name)) < VAIN_VISITS && v.count(VISITED) < KIT_VISITS;

/** Refuses a list that no pack or bank visit can serve. */
function checkKit(list: readonly KitPart[], keep: Readonly<Record<string, number>>): void {
    for (const { item: what, from } of list)
        if ('shelf' in from && from.shelf.sells[what] === undefined)
            throw new Error(`kitAgain: ${from.shelf.npc} has no price for ${what}`);
    for (const [i, a] of list.entries())
        for (const b of list.slice(i + 1))
            if (a.item === b.item && !(a.ids && b.ids && !a.ids.some(id => b.ids!.includes(id))))
                throw new Error(`kitAgain: ${a.item} is listed twice, and one piece would serve both`);
    const slots = Object.entries(keep).reduce((n, [name, count]) => n + (stacksNamed(name) ? 1 : count), 0);
    if (slots >= PACK_SLOTS) throw new Error(`kitAgain: keep takes ${slots} slots and leaves none for the kit`);
}

/**
 * Brings a quest's kit together again at any stage, after a death above all: what the bank has from the bank, the rest from
 * where the game gives it (`from`), with coins from the bank. A bank not seen yet may hold everything; one seen without a
 * thing is not asked again.
 *
 * A plan spreads `steps(visit)` ahead of its own steps and `lacks` and `missing` into its own; `visit` makes the bank step, so
 * that the plan says at which bank (one left to the walk may be upstairs). One with a bank visit of its own takes `fromBank`
 * into that, makes it also while `cramped`, gives it `visited` for its `counts`, and spreads `fetch` alone; it lists no part
 * with `ids`. `elsewhere`: something is to be had only from where the bot is not (its `when`), and the plan has to cross first.
 *
 * With too few slots for what it fetches, the visit first banks what is neither of the kit nor of `keep`, spare pieces and notes
 * of the kit too. A purchase leaves the coins for all that is still to be paid. A shop that is out of something, or that
 * players overfilled, is left for another one that has it (lib/shops.ts); an empty shelf is else waited for beside it
 * (REFILLS), but not by a leg that comes back from waiting for it logged out.
 *
 * The plan ends by name (`lacks`) for coins that nothing earns, a part the game gives no second one of, and a shop that is out
 * of it, overfilled or does not serve; where no phase applies at all the end names what is wanted (`missing`).
 */
export const kitAgain = (list: readonly KitPart[], spec: KitAgainSpec = {}) => {
    const { when: may = () => true, earn = [], keep = {} } = spec;
    checkKit(list, keep);
    const wanted = ({ count = 1 }: KitPart) => count;
    const isPart = ({ item: what, ids }: KitPart, i: { id: number; name: string }) =>
        i.name === what && !isNote(i.id) && (ids?.includes(i.id) ?? true);
    const countIn = (slots: readonly { id: number; name: string; count: number }[], part: KitPart) =>
        slots.reduce((n, i) => n + (isPart(part, i) ? i.count : 0), 0);
    const inPack = (v: PlanView, part: KitPart) => countIn(v.state.inventory, part);
    const onBody = (v: PlanView, part: KitPart) => countIn(v.state.equipment, part);
    const short = (v: PlanView, part: KitPart) =>
        part.due(v) ? Math.max(0, wanted(part) - inPack(v, part) - onBody(v, part)) : 0;
    const keyOf = ({ item: what, ids }: KitPart) => (ids ? `${what}#${ids.join('-')}` : what);

    // ---- the bank ----
    const inBank = (v: PlanView, part: KitPart) => holds(v, keyOf(part), part.item);
    const bankHasCoins: Cond = v => holds(v, COINS, COINS);

    // ---- the shops ----
    const shopOf = ({ from }: KitPart) => ('shelf' in from ? shopKey(from.shelf) : undefined);
    const dryAt = (v: PlanView, part: KitPart, how: 'bare' | 'overfull') =>
        `kit-${how}-${shopOf(part)}-${keyOf(part)}-${short(v, part)}`;
    /** Looks that found the shelf without it since the last piece came, no other shop being left for it. */
    const bare = (v: PlanView, part: KitPart) => v.count(dryAt(v, part, 'bare'));
    const overfull = (v: PlanView, part: KitPart) => v.count(dryAt(v, part, 'overfull')) > 0;
    const serves = (v: PlanView, { from }: KitPart) => !('shelf' in from) || (from.shelf.serves?.(v) ?? true);
    const reachable = (v: PlanView, { from }: KitPart) => 'never' in from || (from.when?.(v) ?? true);
    const atHand = (v: PlanView, part: KitPart) =>
        'shelf' in part.from &&
        (part.from.nearer?.(v) ?? false) &&
        reachable(v, part) &&
        serves(v, part) &&
        bare(v, part) === 0 &&
        !overfull(v, part);
    /** Short, and to be had from its source: the bank has none, or is farther. */
    const gone = (v: PlanView, part: KitPart) => short(v, part) > 0 && (!inBank(v, part) || atHand(v, part));
    const due = (v: PlanView, part: KitPart) => gone(v, part) && reachable(v, part);
    const elsewhere: Cond = v => list.some(part => gone(v, part) && !reachable(v, part));

    // ---- the coins ----
    const cost = (v: PlanView, part: KitPart) => {
        const { item: what, from } = part;
        const n = short(v, part);
        if ('never' in from) return 0;
        if (!('shelf' in from)) return n * (from.coins ?? 0);
        return priceThere(v, from.shelf.npc, from.shelf.at, what, n) ?? n * from.shelf.sells[what]!;
    };
    const bill = (v: PlanView, bought: (part: KitPart) => boolean) =>
        (spec.coins?.(v) ?? 0) + list.reduce((n, part) => n + (bought(part) ? cost(v, part) : 0), 0);
    /** The plan's own coins and those for all that is to be bought. */
    const coins = (v: PlanView) => bill(v, part => gone(v, part));
    /** The same for a visit to a bank not seen yet, which may turn out to have nothing of the kit. */
    const purse = (v: PlanView) =>
        bill(v, part => gone(v, part) || (short(v, part) > 0 && v.bank(part.item) === undefined));
    const coinsShort: Cond = v => v.inv(COINS) < coins(v);

    /** What a bank visit is for: nothing the bank has shown to have none of. */
    const asked = (v: PlanView) => list.filter(part => short(v, part) > 0 && inBank(v, part) && !atHand(v, part));
    const coinsAsked: Cond = v => v.inv(COINS) < purse(v) && bankHasCoins(v);
    const order = (v: PlanView, parts: readonly KitPart[]): Withdraw[] => [
        ...(coinsAsked(v) ? [topUp(COINS, Math.max(PURSE, purse(v)))] : []),
        ...parts.map(part =>
            part.ids
                ? { item: part.item, ids: [...part.ids], count: short(v, part), upTo: true }
                : topUp(part.item, wanted(part)),
        ),
    ];
    const banks = (v: PlanView): Withdraw[] => order(v, asked(v));
    /** For the `counts` of the visit: what it was for and did not bring. */
    const visited = (r: EndedRun, v: PlanView, now: PlanView = v): string[] => {
        if (r.status !== 'done') return [];
        const without = asked(v).filter(part => short(now, part) >= short(v, part));
        return [
            VISITED,
            ...without.flatMap(part => {
                const line = vain(now, keyOf(part), part.item);
                // with a slot free for it, all the bank has of the name is something else
                return part.ids && now.free > 0 ? Array.from({ length: VAIN_VISITS }, () => line) : [line];
            }),
            ...(coinsAsked(v) && now.inv(COINS) <= v.inv(COINS) ? [vain(now, COINS, COINS)] : []),
        ];
    };

    /** `steps` while `c` holds, each under its own conditions too. */
    const under =
        (c: Cond, steps: readonly Step[]): Step =>
        ctx =>
            steps
                .flatMap(step => step(ctx))
                .map(p => ({ ...p, when: (v: PlanView) => may(v) && c(v) && (p.when?.(v) ?? true) }));
    const everyShelf = list.flatMap(({ from }) => ('shelf' in from ? [from.shelf] : []));
    const shelves = [...new Map(everyShelf.map(shelf => [shopKey(shelf), shelf])).values()].map((shelf, i, every) => {
        // keepers of one name (every "Shop keeper", Razmire's two stores) have a phase each
        const nth = every.slice(0, i).filter(s => s.npc === shelf.npc).length + 1;
        const name = `${asName(shelf.npc)}${nth > 1 ? `-${nth}` : ''}`;
        const wares = (v: PlanView) => list.filter(p => shopOf(p) === shopKey(shelf) && due(v, p) && serves(v, p));
        const isDue: Cond = v => wares(v).length > 0 && !coinsShort(v);
        /** A look found something bare and has not been waited out. */
        const isDry: Cond = v => v.count(`kit-dry-${name}`) > v.runs(`wait-${name}`);
        return { shelf, name, wares, isDue, isDry };
    });
    const say = (v: PlanView, part: KitPart, why: string) => `${short(v, part)} ${part.item} (${why})`;
    const ends = (v: PlanView): string[] => {
        // where the plan's `when` is closed what is held tells nothing yet
        if (!may(v)) return [];
        const rest = coins(v) - v.inv(COINS);
        return [
            ...(rest > 0 && !bankHasCoins(v) && !earn.length ? [`${rest} Coins more`] : []),
            ...list
                .filter(part => due(v, part))
                .flatMap(part => {
                    const { from } = part;
                    if ('never' in from)
                        return [
                            say(v, part, (v.bank(part.item) ?? 0) > 0 ? 'no visit got it from the bank' : from.never),
                        ];
                    if (!('shelf' in from)) return [];
                    const { npc } = from.shelf;
                    if (!serves(v, part)) return [say(v, part, `${npc} does not serve yet`)];
                    if (overfull(v, part))
                        return [say(v, part, `players filled ${npc}'s shelf past its own stock: not for an Iron Man`)];
                    if (bare(v, part) <= refills(v)) return [];
                    const waited = refills(v) * REFILL_TICKS;
                    return [say(v, part, waited ? `${npc} was out of it for ${waited} ticks` : `${npc} is out of it`)];
                }),
        ];
    };
    const missing = (v: PlanView): string[] =>
        list.filter(part => short(v, part) > 0).map(part => `${short(v, part)} ${part.item}`);

    const fetch: Step[] = [
        under(v => coinsShort(v) && !bankHasCoins(v), earn),
        ...shelves.map(({ shelf, name, wares, isDue, isDry }) => {
            const look = shopping(
                v => ({
                    npc: shelf.npc,
                    at: shelf.at,
                    buy: wares(v).map(p => ({ item: p.item, count: short(v, p), ...(p.ids && { ids: [...p.ids] }) })),
                    keepCoins: coins(v) - wares(v).reduce((n, p) => n + cost(v, p), 0),
                    ...(shelf.trade !== undefined && { trade: shelf.trade }),
                }),
                {
                    name: `buy-${name}`,
                    leavesOverstocked: true,
                    // a visit that another shop can still make good is none of these: `counts` is not asked for it
                    counts: (r, v, now = v) => {
                        if (r.status === 'done') return [];
                        const lacked = lacksToWaitFor(r).map(l => l.item);
                        const over = overstockedIn(r.diagnostics);
                        const tookLast = r.diagnostics?.timedOut === true;
                        const still = wares(v).filter(p => short(now, p) > 0);
                        const isBare = still.filter(
                            p => !over.includes(p.item) && (tookLast || lacked.includes(p.item)),
                        );
                        return [
                            ...isBare.map(p => dryAt(now, p, 'bare')),
                            ...still.filter(p => over.includes(p.item)).map(p => dryAt(now, p, 'overfull')),
                            ...(isBare.length ? [`kit-dry-${name}`] : []),
                        ];
                    },
                    elsewhere: r => r.status !== 'done' && (lacksToWaitFor(r).length > 0 || othersSpoiled(r)),
                },
            );
            return under(all(isDue, not(isDry)), [raw(c => ({ ...look, onFail: 'retry', maxFails: 4, ...c.fails }))]);
        }),
        ...list.flatMap(part => {
            const { from, item: what } = part;
            const now = all(v => due(v, part), not(coinsShort));
            if ('errand' in from) return [under(now, from.errand)];
            if (!('person' in from)) return [];
            const { person, ch, p } = from;
            // a full pack drops what he gives to the ground: a slot is freed first
            return [under(now, [talk(`again-${asName(what)}`, person, { ch, p, obtains: [what] })])];
        }),
        // behind all there is to fetch elsewhere
        ...shelves.map(({ name, isDue, isDry }) =>
            under(all(isDue, isDry), [
                raw(() =>
                    // failed: a wait that changes nothing, ended done, would end the plan as idle. `lacks` has the bound
                    phase(wait, { ticks: REFILL_TICKS, orFail: true }, { name: `wait-${name}`, elsewhere: () => true }),
                ),
            ]),
        ),
    ];

    // ---- the pack at the bank ----
    const names = [...new Set(list.map(part => part.item))];
    const ofName = (name: string) => list.filter(part => part.item === name);
    /** All the pack has of the name is the kit's: no note, no other thing of that name, and of two that share it none too often. */
    const pure = (v: PlanView, name: string) =>
        v.state.inventory.every(i => i.name !== name || ofName(name).some(part => isPart(part, i))) &&
        ofName(name).every(part => !part.ids || inPack(v, part) <= wanted(part));
    const most: Record<string, number> = {
        ...Object.fromEntries(names.map(name => [name, ofName(name).reduce((n, part) => n + wanted(part), 0)])),
        [COINS]: 1,
        ...keep,
    };
    const kept = (v: PlanView) => [
        ...new Set([
            ...names.filter(name => pure(v, name)),
            COINS,
            ...Object.keys(keep).filter(n => !names.includes(n)),
        ]),
    ];
    /** What the visit does: a name that is not all the kit's goes to the bank, and the kit's own of it comes back. */
    const atBank = (v: PlanView): BankSpec => {
        const back = list.filter(part => !pure(v, part.item) && inPack(v, part) > 0);
        const rest = asked(v).filter(part => !back.includes(part));
        return few(v, kept(v), most, [
            ...order(v, rest),
            ...back.map(p => ({
                item: p.item,
                ...(p.ids && { ids: [...p.ids] }),
                count: wanted(p) - onBody(v, p),
                upTo: true as const,
            })),
        ]);
    };
    /** Too few slots for what is to be fetched now, with something in the pack that the visit puts away. */
    const cramped: Cond = v => {
        // earned coins want a slot of their own
        const slots = coinsShort(v)
            ? Number(earn.length > 0 && !bankHasCoins(v) && v.inv(COINS) === 0)
            : list
                  .filter(part => due(v, part))
                  .reduce((n, p) => n + (stacksNamed(p.item) ? Number(inPack(v, p) === 0) : short(v, p)), 0);
        if (v.free >= slots) return false;
        const stays = kept(v);
        return (
            v.state.inventory.some(i => !stays.includes(i.name)) || stays.some(name => slotsOf(v, name) > most[name]!)
        );
    };
    const steps = (visit: (name: string, spec: (v: PlanView) => BankSpec, when: Cond) => Step): Step[] => [
        ctx =>
            visit(
                KIT_BANK,
                atBank,
                all(may, tally(v => v.count(VISITED)).lt(KIT_VISITS), v => banks(v).length > 0 || cramped(v)),
            )(ctx).map(p => ({
                ...p,
                counts: (r, v, now) => [...(p.counts?.(r, v, now) ?? []), ...visited(r, v, now)],
            })),
        ...fetch,
    ];
    /** For `bankNeeds`: a route brings all of it, and only what the game gives no second one of is a must. */
    const needs = list.map(part => ({
        item: part.item,
        count: wanted(part),
        ...(!('never' in part.from) && { optional: true }),
    }));
    return {
        steps,
        fetch,
        fromBank: banks,
        cramped,
        visited,
        coins,
        coinsShort,
        elsewhere,
        lacks: ends,
        missing,
        needs,
    };
};

// ---- the plan ----

export interface QuestStepsDef extends Omit<PlanDef, 'phases' | 'progress'> {
    steps: Steps;
    /**
     * `onFail`/`maxFails` of a step with none: `{ retry: 4 }` or `{ skip: 6 }`; `{ retryUnhurt: 3 }` where walks pass
     * what attacks, as a walk cut short on low Hitpoints would go on into it.
     */
    fails?: Pick<Fails, 'skip' | 'retry' | 'retryUnhurt'>;
    /** The plan opens with `dialog('dialog', dialogOpen, { onFail: 'continue' })`. */
    dialog?: boolean;
    /** progress = the quest tab and each flag's key while its condition holds (an item name = held). */
    flags?: Record<string, If>;
    progress?: PlanDef['progress'];
    /** `lacks` sees for itself whether the stage is known: a run that begins the quest reads no journal, and it is asked all the same. */
    lacksUnread?: true;
}

/** The name of the opening dialog phase (a constant: the plan lint checks string literals against each importing plan). */
const DIALOG = 'dialog';

/** The view with no box and no window open. */
const shut = (v: PlanView): PlanView => ({
    ...v,
    state: { ...v.state, modalOpen: false, dialog: { ...v.state.dialog, isOpen: false, options: [] } },
});
/** The phases `answerFirst` adds (constants, as DIALOG). */
const LEFT_OPEN = 'dialog-left-open';
const WINDOW_LEFT = 'window-left-open';
/**
 * A plan begun again with a dialog box, a bank or a shop open has it shut before its first journal read, which does not run beside
 * one: without its stage the plan went by a guess (Tai Bwo Wannai sailed home, 2026-12-25). Only where the read is due but
 * for that, and till a step behind it has run: what is open then is a step's own. What a plan has ahead of the read, the ways
 * out of a cave, goes first. `answersBoxes`: the plan's opening step does so already.
 */
function shutFirst(phases: readonly Phase[], answersBoxes: boolean): Phase[] {
    const i = phases.findIndex(p => p.task.name === journal.name);
    if (i < 0) return [...phases];
    const [read, ...behind] = phases.slice(i) as [Phase, ...Phase[]];
    const due =
        (name: string, blocker: ReturnType<typeof journalReadBlocker>): Cond =>
        v =>
            journalReadBlocker(v.state) === blocker &&
            v.runs(name) < 2 &&
            behind.every(p => v.runs(p.name) === 0) &&
            (read.when?.(shut(v)) ?? true);
    return [
        ...phases.slice(0, i),
        // one it cannot answer it shuts
        ...(answersBoxes ? [] : [dialog(LEFT_OPEN, due(LEFT_OPEN, 'dialog open'), F(3))]),
        // any task's start shuts a window (lib/engine/leftovers.ts); a read's is refused before that
        phase(wait, { ticks: 1 }, { name: WINDOW_LEFT, when: due(WINDOW_LEFT, 'modal open'), ...F(3) }),
        read,
        ...behind,
    ];
}

/** questPlan for the quest `id` with `steps` compiled to its phases. */
export function questSteps(
    id: string,
    { steps, fails, dialog: opens, flags, progress, lacks: short, lacksUnread, ...def }: QuestStepsDef,
): PlanDef {
    if (flags && progress) throw new Error('questSteps takes flags or progress, not both');
    const planFails = fails && failsOf(fails);
    const c: Ctx = { stage: [], ...(planFails ? { fails: planFails } : {}) };
    const own = flat(steps).flatMap(s => s(c));
    const phases = [
        ...(opens ? [dialog(DIALOG, view.dialogOpen, { onFail: 'continue' })] : []),
        ...shutFirst(own, opens === true),
    ];
    const tags = flags && Object.entries(flags).map(([tag, f]) => [tag, toCond(f)] as const);
    return questPlan(id, {
        ...def,
        // Before the journal is read a quest begun looks as if nothing was done, and what it took already as still wanted.
        ...(short && {
            lacks: v => (!lacksUnread && view.started(v, id) && v.journalAge(id) === undefined ? [] : short(v)),
        }),
        phases,
        ...(tags ? { progress: v => progressFlags(v, id, tags) } : progress ? { progress } : {}),
    });
}
