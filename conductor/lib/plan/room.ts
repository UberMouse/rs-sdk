// Making room in a full pack. A phase that fails `pack-full` (loot, a pickup, a shop purchase), or that is about to talk
// or interact for an item with no slot for it, has one slot freed from a list of things worth least, and runs again.
// Once: a phase still short of room after that ends as it did.
import type { BotWorldState, InventoryItem } from '../../../sdk/types';
import interactTask from '../../tasks/interact';
import itemsTask from '../../tasks/items';
import { foodHeal, FOODS, leastBite, reservedFood } from '../food';
import { type ItemSpec, pattern } from '../intents';
import { junk } from '../pack-worth';
import { type Phase, phase, type PlanDef, type PlanNeed, type PlanView, staticParams } from '../plan';
import type { TaskResult } from '../task';
import { exactName } from '../util';
import { endApart, runPhase } from './phase-run';
import type { PlanRun } from './run';
import type { Selection } from './select';

/** The name its runs have in the plan's log; no summary, as the kit fetch has none. */
export const ROOM_PHASE = 'free-slot';
/** The `TaskResult.code` of a run that failed for want of a pack slot. */
const PACK_FULL = 'pack-full';
/** How a script says the pack has no room for what it gives. */
const NO_ROOM =
    /^(?!.*\bbank\b).*((not|n't) have (enough|any|the) (free |spare )?(inventory |backpack )?(space|room)|(not|n't) have (space|room) (to|for)|(inventory|backpack) is (too |already )?full|(not|n't) enough (space|room) in your (inventory|backpack)|need .*\b(free|empty|spare) .*(inventory|slots?|spaces?)|(free( up)?|clear|have|yourself) (some|a little) (inventory )?space)/i;

/** One slot's worth to give up, and the phase params that do it. */
export interface Spare {
    item: string;
    how: 'eat' | 'bury' | 'drop';
}

type Params = Record<string, unknown>;

/** What `phase`'s predicate asks the pack or the bank for, as far as it reads on `v`; a throwing one asks for nothing. */
function asked(predicate: ((v: PlanView) => unknown) | undefined, v: PlanView): ItemSpec[] {
    const names: ItemSpec[] = [];
    const readers = new Set<string | symbol>(['inv', 'held', 'bank', 'ground']);
    const listening = new Proxy(v, {
        get(target, key, receiver) {
            const value: unknown = Reflect.get(target, key, receiver);
            if (!readers.has(key) || typeof value !== 'function') return value;
            return (item: ItemSpec, ...rest: unknown[]) => {
                names.push(item);
                return value.call(target, item, ...rest) as unknown;
            };
        },
    });
    try {
        predicate?.(listening);
    } catch {
        // The runner asks the predicate itself and reports a throw.
    }
    return names;
}

const needNames = (needs: readonly PlanNeed[] | undefined): ItemSpec[] => (needs ?? []).map(n => n.item);

/** The items `phase` is there to get: what its `until` waits for, its `obtains` and the plan's needs. */
const wantedBy = (def: PlanDef, { until, obtains = [] }: Phase, v: PlanView): ItemSpec[] => [
    ...asked(until, v),
    ...obtains,
    ...needNames(def.needs),
    ...needNames(def.bankNeeds),
];

/** What `p` runs with, computed on `v` when it is a function of the view; one that throws there gives nothing. */
export function paramsNow(p: Phase, v: PlanView): Params {
    if (typeof p.params !== 'function') return staticParams(p) as Params;
    try {
        return (p.params as (v: PlanView) => Params)(v);
    } catch {
        return {};
    }
}

/** Every string in `params`, at any depth. */
const strings = (params: unknown): string[] =>
    typeof params === 'string'
        ? [params]
        : params !== null && typeof params === 'object' && !(params instanceof RegExp)
          ? Object.values(params).flatMap(strings)
          : [];

/** Whether `item` is what a param's text names: tasks take some names whole and some as patterns. */
function named(text: string, item: string): boolean {
    if (exactName(text).test(item)) return true;
    try {
        return new RegExp(text, 'i').test(item);
    } catch {
        return false;
    }
}

/** Whether the plan speaks of `item` anywhere a phase, a predicate or a need can: not to be thrown away. */
function spokenOf({ def }: PlanRun, v: PlanView, item: string): boolean {
    const names = [
        ...def.phases.flatMap(p => [...wantedBy(def, p, v), ...asked(p.when, v), ...(p.keeps ?? [])]),
        ...asked(def.until, v),
        ...needNames(def.kit),
    ];
    return (
        names.some(n => pattern(n).test(item)) ||
        def.phases.some(p => strings(paramsNow(p, v)).some(text => named(text, item)))
    );
}

const offers = (i: InventoryItem, option: string) => i.optionsWithIndex.some(o => o.text === option);

/**
 * What a full pack gives up first: what is worth nothing now (`junk`: an empty vial, Ashes the bank has enough of), a bite of
 * food (`leastBite`, never the last one), bones, then what the plan calls `expendable`. A bite is of the account's stock (`FOODS`) or of food a phase eats, never another
 * eatable (a pie or a loaf may be a quest's): what a plan needs is not always read off its predicates, which stop at the
 * first that fails. A stack is never dropped (noted vials are one slot). Bones and junk the plan speaks of are
 * kept, as is food it speaks of that no phase eats. Null when none is left.
 */
export function spareSlot(run: PlanRun, v: PlanView): Spare | null {
    const pack = v.state.inventory;
    const kept = (i: InventoryItem) => spokenOf(run, v, i.name);
    const single = pack.filter(i => i.count === 1);
    const worthless = junk(v).map(exactName);
    const nothing = single.find(i => worthless.some(re => re.test(i.name)) && !kept(i));
    if (nothing) return { item: nothing.name, how: 'drop' };
    const eaten = run.def.phases.flatMap(p => strings(paramsNow(p, v).food));
    const isEaten = (i: InventoryItem) => eaten.some(f => named(f, i.name));
    const food = pack.filter(
        i => offers(i, 'Eat') && (isEaten(i) || FOODS.some(f => exactName(f).test(i.name))) && foodHeal(i.name) > 0,
    );
    const bite =
        food.length > 1 &&
        leastBite(food.filter(i => v.inv(i.name) > reservedFood(v, i.name) && (isEaten(i) || !kept(i))));
    if (bite) return { item: bite.name, how: 'eat' };
    const bones = pack.find(i => /bones$/i.test(i.name) && offers(i, 'Bury') && !kept(i));
    if (bones) return { item: bones.name, how: 'bury' };
    const spare = (run.def.expendable ?? [])
        .map(n => single.find(i => exactName(n).test(i.name)))
        .find(i => i !== undefined);
    return spare ? { item: spare.name, how: 'drop' } : null;
}

/**
 * Whether a talk or an interaction said after tick `from`, the one it started on, that the pack, still full, had no room
 * for what it gives. A message of that tick is the run before's (a gathering run's "inventory is too full").
 */
function refusedForRoom({ task }: Phase, s: BotWorldState, from: number): boolean {
    if (task.name !== 'talk' && task.name !== 'interact') return false;
    return (
        s.gameMessages.some(m => m.type === 0 && m.tick > from && NO_ROOM.test(m.text)) ||
        s.recentDialogs.some(d => d.tick > from && NO_ROOM.test(d.text.join(' ')))
    );
}

/** Whether the run of `p` that began at tick `from` ended for want of a slot, as `v` shows the pack now. */
export const endedPackFull = (p: Phase, result: TaskResult, v: PlanView, from: number): boolean =>
    (result.status === 'failed' && result.code === PACK_FULL) || (v.full && refusedForRoom(p, v.state, from));

/**
 * Whether `p` needs a slot before it starts: with a full pack a script drops what it gives on the ground, or takes
 * its price and says nothing. Not for a `use`, which gives up an item of its own.
 */
export function needsSlot(p: Phase, v: PlanView): boolean {
    if (!v.full || (p.task.name !== 'talk' && p.task.name !== 'interact')) return false;
    if (paramsNow(p, v).use !== undefined) return false;
    const gets = [...asked(p.until, v), ...(p.obtains ?? [])];
    return gets.some(n => v.held(n) === 0);
}

/**
 * A combat phase's `params`, told to make room for loot the plan is after: it eats a spare bite without leaving the
 * fight's spot, or fails `pack-full` with none. A phase that says what to do itself keeps its word.
 */
export function lootWanted(def: PlanDef, chosen: Phase, params: unknown, v: PlanView): unknown {
    const { loot, food, lootMakeRoom } = params as Params;
    if (chosen.task.name !== 'combat' || lootMakeRoom !== undefined || !Array.isArray(loot)) return params;
    const wanted = wantedBy(def, chosen, v).map(w => pattern(w, v));
    if (!loot.some(l => typeof l === 'string' && wanted.some(re => re.test(l)))) return params;
    return { ...(params as Params), lootMakeRoom: Array.isArray(food) && food.length > 0 ? 'eat' : 'fail' };
}

/** Frees the slot `spare` fills in a run of its own; `chosen` is to be run next whether or not it worked. */
export async function freeSlot(run: PlanRun, { phase: { name } }: Selection, { item, how }: Spare): Promise<void> {
    run.roomMade.add(name);
    run.say(`phase ${name} needs a pack slot: ${how} ${item}`);
    run.emit({ type: 'free-slot', phase: name, item, how });
    const exact = exactName(item).source;
    const give: Phase =
        how === 'drop'
            ? phase(itemsTask, { drop: [{ item: exact, count: 1 }] }, { name: ROOM_PHASE })
            : phase(
                  interactTask,
                  { target: 'item', name: exact, option: how === 'eat' ? '^Eat$' : '^Bury$' },
                  { name: ROOM_PHASE },
              );
    const ended = await runPhase(run, give, { params: () => give.params, state: run.opts.state() }, { now: run.now });
    endApart(run, ROOM_PHASE, ended);
}
