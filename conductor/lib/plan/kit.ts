// What a plan needs and fetches: the needs counts (needLabel, shortNeeds, shortBankNeeds) and the kit (fetchKit's bank run and inventory rebase, keepKit for a bank phase's params).
import type { BotWorldState } from '../../../sdk/types';
// The one task the engine runs itself: the plan's `kit` is fetched by a `bank` run (see fetchKit).
import bankTask from '../../tasks/bank';
import shopTask from '../../tasks/shop';
import { ableOf, describe, isIntent, type ItemSpec, pattern } from '../intents';
import { countsDelta, inventoryCounts } from '../run-ledger';
import { bankReached } from '../banks';
import { heldCount } from '../items';
import type { TaskResult } from '../task';
import { phase, type Phase, type PlanDef, type PlanNeed, type PlanView } from '../plan';
import { KIT_SHOPS, type KitShop } from './kit-shops';
import { lacksToWaitFor } from '../restock';
import { viewOf } from './view';
import { bareLine, counterFor, lookOf, shopLeft } from '../shops';
import { atCounter } from './counter';
import { escapeRefusal, refusedUnderAttack } from './escape';
import { endApart, runPhase } from './phase-run';
import { ask, bankRecord, observe, phaseEndTick, type PlanEnd, type PlanRun, PredicateError, stateOrNull } from './run';

/** The name of the bank run that resolves `PlanDef.kit`, in the plan's events. */
const KIT_PHASE = 'kit';
/** The names of the runs that buy what the bank had none of (KIT_SHOPS). */
const KIT_COINS_PHASE = 'kit-coins';
export const KIT_SHOP_PHASE = 'kit-shop';

/** What a need is called in the start event and the failure reason: its label, else its name or pattern source. */
export const needLabel = (n: PlanNeed): string =>
    n.label ?? (typeof n.item === 'string' ? n.item : isIntent(n.item) ? describe(n.item) : n.item.source);

/** The needs a state is short of, as `N Label (held H)` phrases. */
export function shortNeeds(s: BotWorldState, needs: PlanNeed[]): string[] {
    const out: string[] = [];
    for (const n of needs) {
        const want = n.count ?? 1;
        const held = heldCount(s, pattern(n.item, ableOf(s)));
        if (held < want) out.push(`${want} ${needLabel(n)} (held ${held})`);
    }
    return out;
}

/**
 * The bank needs a state and a bank record are short of, as `N Label (held H, bank B)` phrases: a need counts the pack,
 * what is worn and the bank, so an item withdrawn since the bank was read still counts. Limitation: the bank record is
 * the last list seen open, so items withdrawn in the last open tick count in both held and bank, and a count-based need
 * can pass when slightly short; a single-item need is exact.
 */
export function shortBankNeeds(s: BotWorldState, bank: ReadonlyMap<string, number>, needs: PlanNeed[]): string[] {
    const out: string[] = [];
    for (const n of needs) {
        const want = n.count ?? 1;
        const re = pattern(n.item, ableOf(s));
        const held = heldCount(s, re);
        let banked = 0;
        for (const [name, count] of bank) if (re.test(name)) banked += count;
        if (held + banked < want) out.push(`${want} ${needLabel(n)} (held ${held}, bank ${banked})`);
    }
    return out;
}

/** The kit entry by what the plan cannot start without. */
export const atLeast = (n: PlanNeed): PlanNeed => ({ ...n, count: n.least ?? n.count });

/** `chosen`'s params; a `bank` phase's `depositAllExcept` gets the exact names of the pack's kit items appended (see `PlanDef.kit`). */
export function keepKit(def: PlanDef, chosen: Phase, s: BotWorldState, v: PlanView): unknown {
    const params = typeof chosen.params === 'function' ? (chosen.params as (v: PlanView) => unknown)(v) : chosen.params;
    const given = (params as { depositAllExcept?: unknown } | null)?.depositAllExcept;
    if (!def.kit?.length || chosen.task.name !== 'bank' || !Array.isArray(given)) return params;
    const res = def.kit.map(k => pattern(k.item));
    const names = new Set(s.inventory.filter(i => res.some(re => re.test(i.name))).map(i => i.name));
    return { ...(params as object), depositAllExcept: [...given, ...names] };
}

/**
 * The items a kit run must not deposit to make room: the plan's `needs` and every name in a phase's `depositAllExcept` (or its `keeps`, for computed params)
 * (a resumed start holds the food and stock those phases keep).
 */
export function keptNames(def: PlanDef): string[] {
    const listed = def.phases.flatMap(p => {
        const given = (p.params as { depositAllExcept?: unknown } | null)?.depositAllExcept;
        return [...(Array.isArray(given) ? (given as ItemSpec[]) : []), ...(p.keeps ?? [])];
    });
    return [...new Set([...(def.needs ?? []).map(n => n.item), ...listed].map(n => pattern(n).source))];
}

/**
 * The kit entries a state is short of, as `{ label, optional }`: the entry's `shortNeeds` phrase, marked `(optional)` for an optional one.
 */
function shortKit(run: PlanRun, s: BotWorldState): { label: string; optional: boolean }[] {
    const kit = run.def.kit ?? [];
    return kit.flatMap(k => {
        const [label] = shortNeeds(s, [k]);
        return label === undefined
            ? []
            : [{ label: k.optional ? `${label} (optional)` : label, optional: k.optional === true }];
    });
}

const shortLabels = (run: PlanRun, s: BotWorldState): string =>
    shortKit(run, s)
        .map(k => k.label)
        .join(', ');

/**
 * Whether the kit needs a bank run: a required entry is short, or one that can be done without (optional, or its `least`
 * held) is and the bank might hold it (the bank record is unknown, or has a row matching the entry).
 */
function kitNeedsBank(run: PlanRun, s: BotWorldState): boolean {
    const bank = bankRecord(run);
    const short = (run.def.kit ?? []).filter(k => shortNeeds(s, [k]).length > 0);
    return short.some(k => {
        const enough = k.optional === true || (k.least !== undefined && shortNeeds(s, [atLeast(k)]).length === 0);
        if (!enough || !bank) return true;
        const re = pattern(k.item, ableOf(s));
        return Object.keys(bank).some(name => re.test(name));
    });
}

/** One run for the kit, outside the phase summaries, taken up again after an escape; its result, or the plan's end when there is none. */
async function runKitPhase(run: PlanRun, kitPhase: Phase, params: unknown): Promise<TaskResult | PlanEnd> {
    const attempt = () =>
        runPhase(run, kitPhase, { params: () => params, state: run.seen ?? run.first }, { now: run.now });
    let ended = await attempt();
    while (refusedUnderAttack(ended.result)) {
        const cannot = await escapeRefusal(run, kitPhase.name, ended);
        if (cannot) return cannot;
        ended = await attempt();
    }
    const { result, startTick } = ended;
    endApart(run, kitPhase.name, ended);
    run.soldOut.set(kitPhase.name, lacksToWaitFor(result));
    run.kitTicks += phaseEndTick(run, startTick) - startTick;
    return result;
}

const kitEnd = (r: TaskResult | PlanEnd): PlanEnd | null =>
    r.status === 'done'
        ? null
        : { status: r.status === 'error' ? 'error' : 'failed', reason: `plan kit: ${r.reason}`, code: 'plan-kit' };

/**
 * The shops that sell what the kit is still short of now that the bank has been seen, one each; none when something else
 * is short too, or more than one of an item: the plan would end on that all the same.
 */
function shopsForKit(run: PlanRun): KitShop[] {
    const bank = bankRecord(run);
    if (!bank) return [];
    const s = run.seen ?? run.first;
    const short = (run.def.kit ?? []).filter(
        k => k.optional !== true && shortBankNeeds(s, new Map(Object.entries(bank)), [atLeast(k)]).length > 0,
    );
    const shops = short.map(k =>
        (k.count ?? 1) === 1 ? KIT_SHOPS.find(b => pattern(k.item).test(b.item)) : undefined,
    );
    return shops.every(b => b !== undefined) ? shops : [];
}

/** Takes the coins for `shops` from the bank and buys one item at each; the plan's end when a run fails. */
async function buyKit(run: PlanRun, shops: KitShop[]): Promise<PlanEnd | null> {
    run.say(`kit: the bank has no ${shops.map(b => b.item).join(', ')}: buying`);
    const coins = {
        withdraw: [{ item: 'Coins', count: shops.reduce((n, b) => n + b.price + (b.toll ?? 0), 0), upTo: true }],
    };
    const paid = kitEnd(await runKitPhase(run, phase(bankTask, coins, { name: KIT_COINS_PHASE }), coins));
    if (paid) return paid;
    for (const { item, npc, at, price } of shops) {
        const params = { npc, at, buy: [{ item, count: 1, maxUnitPrice: price }] };
        const visit = phase(shopTask, params, { name: KIT_SHOP_PHASE });
        for (let go = true; go;) {
            const v = viewOf(run, stateOrNull(run) ?? run.first);
            const now = counterFor(params, lookOf(v));
            const end = kitEnd(await runKitPhase(run, visit, atCounter(run, visit, now)));
            const gone = (run.soldOut.get(KIT_SHOP_PHASE) ?? []).map(l => l.item);
            // the next shop, when this one is out of it
            go = !!end && gone.length > 0 && shopLeft(params, now, gone, lookOf(v));
            if (end && !go) return end;
            for (const i of gone) run.counted.set(bareLine(now.npc, i, now.at), 1);
        }
    }
    return null;
}

/**
 * Runs the `bank` task for the plan's kit (`PlanDef.kit`) as a phase run of its own, outside the phase summaries; the
 * plan's end when it fails. A tool the bank turns out to have none of is bought (KIT_SHOPS) and the rest fetched again.
 */
async function resolveKit(run: PlanRun, s: BotWorldState): Promise<PlanEnd | null> {
    const { def } = run;
    const kitParams = {
        kit: (def.kit ?? []).map(k => ({
            item: isIntent(k.item) ? k.item : pattern(k.item).source,
            count: k.count ?? 1,
            ...(k.least !== undefined && { least: k.least }),
            optional: k.optional === true,
        })),
        keep: keptNames(def),
    };
    run.say(`kit: fetching ${shortLabels(run, s)} from the bank`);
    const kitPhase = phase(bankTask, kitParams, { name: KIT_PHASE });
    const fetched = await runKitPhase(run, kitPhase, kitParams);
    // Only the bank's own refusal: a death, a stop or a lost fight on the way there is the plan's end.
    const shops = fetched.status === 'failed' && /kit: bank holds/.test(fetched.reason) ? shopsForKit(run) : [];
    if (!shops.length) return kitEnd(fetched);
    return (await buyKit(run, shops)) ?? kitEnd(await runKitPhase(run, kitPhase, kitParams));
}

/**
 * The kit before the needs: when the plan's start is short of a kit item, fetches it (see resolveKit) and adds what came
 * to the ledger's inventory, so the result's inventoryDelta does not count kit items as gained. Returns the state the plan
 * goes on from, or the plan's end when the fetch failed. Where no walk reaches a bank (a restart in a cave) the plan
 * goes on with what it holds and owes the kit (`PlanRun.kitOwed`): asked again between phases, as its phases get it out.
 */
export async function fetchKit(run: PlanRun, s: BotWorldState): Promise<{ started: BotWorldState } | { end: PlanEnd }> {
    const { kit, kitUnless } = run.def;
    const wasOwed = run.kitOwed;
    run.kitOwed = false;
    if (!kit?.length || !kitNeedsBank(run, s)) return { started: s };
    try {
        if (kitUnless && ask(null, 'kitUnless', () => kitUnless(viewOf(run, s)))) return { started: s };
    } catch (e) {
        if (e instanceof PredicateError) return { end: { status: 'error', reason: e.message } };
        throw e;
    }
    if (!bankReached(s)) {
        run.kitOwed = true;
        if (!wasOwed)
            run.say(`kit: ${shortLabels(run, s)} short, and no walk reaches a bank from here: going on without`);
        return { started: s };
    }
    const end = await resolveKit(run, s);
    if (end) return { end };
    const started = observe(run, run.opts.state());
    const { invBefore } = run.ledger;
    for (const [name, n] of Object.entries(countsDelta(inventoryCounts(s), inventoryCounts(started))))
        invBefore[name] = (invBefore[name] ?? 0) + n;
    return { started };
}
