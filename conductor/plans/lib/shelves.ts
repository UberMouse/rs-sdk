// Shops that sell the same thing, for a plan that goes on to the next one when others have emptied the first. A row says
// where the shop is and what the account needs to be served; the plan lists the rows for an item in the order of their cost
// (`nextShelf`), counts what a visit found gone (`bareLines`), and has the phases that go there. A purchase that any shop will
// do for is `shopping`: one phase, which goes on to the nearest shop left by itself (lib/shops.ts).
import type { z } from 'zod/v4';
import {
    type NamedParams,
    type Phase,
    phase,
    type PhaseOptions,
    type PlanView,
    type Predicate,
} from '@conductor/lib/plan';
import { lacksIn, lacksToWaitFor, othersSpoiled, overstockedIn } from '@conductor/lib/restock';
import { type At, bareLine, counterFor, lookOf, shopLeft, type Visit } from '@conductor/lib/shops';
import type { EndedRun } from '@conductor/lib/task';
import shop from '@conductor/tasks/shop';

export interface Shelf {
    /** The shopkeeper, as a sold-out line names him (lib/restock.ts). */
    npc: string;
    at: { x: number; z: number };
    /** The option that opens the shop, where it is not a plain Trade. */
    trade?: string;
    /** What it sells, and the most one costs there that is still paid: more off an emptied shelf. */
    sells: Readonly<Record<string, number>>;
    /** The title the shop opens under and the ticks after which a bare line is worth another visit (`filledUp`). Absent: a new run asks. */
    again?: { title: string; ticks: number };
    /** What the account needs before he trades. Absent: nothing. */
    serves?: Predicate;
}

export const JATIX: Shelf = {
    npc: 'Jatix',
    at: { x: 2899, z: 3427 },
    sells: { 'Eye of newt': 18, Vial: 12 },
    // 800 newts, one back in 20; on the public server none was left again 12,383 ticks after the last look (2026-12-24)
    again: { title: "Jatix's Herblore Shop.", ticks: 16_000 },
};
export const BETTY: Shelf = {
    npc: 'Betty',
    at: { x: 3012, z: 3259 },
    sells: { 'Eye of newt': 18, 'Water rune': 24, 'Fire rune': 5, 'Air rune': 5, 'Mind rune': 5 },
};
export const GERRANT: Shelf = { npc: 'Gerrant', at: { x: 3013, z: 3225 }, sells: { 'Small fishing net': 10 } };
/** Beside Tai Bwo Wannai. */
export const JIMINUA: Shelf = {
    npc: 'Jiminua',
    at: { x: 2767, z: 3122 },
    sells: { 'Pestle and mortar': 10, 'Vial of water': 5 },
};
export const AEMAD: Shelf = {
    npc: 'Aemad',
    at: { x: 2614, z: 3293 },
    sells: { 'Vial of water': 15 },
    again: { title: "Aemad's Adventuring Supplies.", ticks: 900 }, // one is back in 30: 30 of them, unless others buy on
    serves: v => v.questDone('elena'), // Ardougne Teleport: on foot no Vial is worth it
};
/** A plain Serum 207, the one with the fewest doses first. */
export const SERUM_207 = [1, 2, 3, 4].map(n => `Serum 207 (${n})`);
/**
 * A dose of `serum` was given in the run: the next smaller one is there for it, the empty Vial for the last. That one is only
 * gone tells nothing: a death takes the pack, so a run that ended in one is not asked.
 */
export const doseGiven = (r: EndedRun, serum: 'Serum 207' | 'Serum 207(p)'): boolean =>
    r.endedBy !== 'interrupt:death' &&
    [1, 2, 3, 4].some(n => {
        const left = n > 1 ? `${serum} (${n - 1})` : 'Vial';
        return (r.inventoryDelta[`${serum} (${n})`] ?? 0) < 0 && (r.inventoryDelta[left] ?? 0) > 0;
    });
/** Vials that go round for all of Herblore, a batch at the bank and the others being poured: more save next to nothing. */
export const VIAL_POOL = 22;
/** Kept count (`PlanDef.keptCounts`): this account gave Razmire a holy dose, so he trades with it for good. */
export const RAZMIRE_CURED = 'razmire-cured';
/**
 * General store, stock 100, one back in 100 ticks. He trades only with an account that cured him itself (razmire_keelgan.rs2):
 * for good with a holy dose (plans/mortton-temple.ts), or for 200 ticks with a plain one. Everyone sees the same man, so that
 * he looks well tells nothing: a talk or a trade by anyone else turns him Afflicted. Nor does the quest, which can be done
 * with him uncured.
 */
export const RAZMIRE: Shelf = {
    npc: 'Razmire Keelgan',
    at: { x: 3488, z: 3296 },
    trade: '^Trade-General-Store$',
    sells: { 'Vial of water': 15 },
    serves: v =>
        v.count(RAZMIRE_CURED) > 0 || (v.questDone('mortton') && SERUM_207.some(s => v.inv(s) + (v.bank(s) ?? 0) > 0)),
};

const missed = (npc: string, item: string, at?: At) => bareLine(npc, item, at).replace(/^bare/, 'missed');
/** A visit in this run found the shelf's `item` gone, or too dear, or two brought none for another reason. */
export const isBare = (v: PlanView, shelf: Shelf, item: string): boolean =>
    v.count(bareLine(shelf.npc, item, shelf.at)) > 0 || v.count(missed(shelf.npc, item, shelf.at)) > 1;
/** Bare visits after which a run asks no more: others stand there and buy what comes back. */
const BARE_VISITS = 3;
/** A bare shelf that has had the time to fill up since it was last seen: longer with each visit that found it bare. */
export const filledUp = (v: PlanView, shelf: Shelf, item: string): boolean => {
    const seen = shelf.again && v.shelf(shelf.again.title, item);
    const visits = v.count(bareLine(shelf.npc, item, shelf.at));
    return !!seen && visits < BARE_VISITS && seen.ago >= shelf.again!.ticks * visits;
};
/** Fewer than this of what was asked for is a bare shelf: a visit for what comes back since, one in 20 to 100 ticks, costs more. */
const WORTH_A_VISIT = 9;
/** For a shop phase's `counts`: the lines the visit found gone, though it bought the last few. */
export const bareLines = (r: EndedRun): string[] =>
    lacksIn(r.diagnostics).flatMap(l => {
        const got = r.inventoryDelta[l.item] ?? 0;
        return got < Math.min(WORTH_A_VISIT, got + l.short) ? [bareLine(l.shop, l.item)] : [];
    });
/** Its last look, a former run's or one for something else included, showed too few for a visit, and it has not had the time to fill up. */
export const leftBare = (v: PlanView, shelf: Shelf, item: string): boolean => {
    const seen = shelf.again && v.shelf(shelf.again.title, item);
    return !!seen && seen.count < WORTH_A_VISIT && seen.ago < shelf.again!.ticks;
};
/**
 * For a shop phase's `counts`: the shelf's `items` a failed visit was for and did not bring, whatever it failed on. The next
 * shop is the answer to one that others spoiled; anything else (the walk, no shopkeeper) gets a second visit.
 */
export const missedLines = (r: EndedRun, shelf: Shelf, items: readonly string[]): string[] =>
    r.status === 'done'
        ? []
        : items
              .filter(i => (r.inventoryDelta[i] ?? 0) < WORTH_A_VISIT)
              .map(i => (othersSpoiled(r) ? bareLine : missed)(shelf.npc, i, shelf.at));
/** The first of `shelves` that sells `item` to this account and was not found bare. */
export const nextShelf = (v: PlanView, item: string, shelves: readonly Shelf[]): Shelf | undefined =>
    shelves.find(s => s.sells[item] !== undefined && !isBare(v, s, item) && (s.serves?.(v) ?? true));

type ShopIn = z.input<typeof shop.params>;
/**
 * A shop phase that goes on to the next shop when the one it names is out of what it is for, before anything waits logged
 * out; with full shelves it is the plain phase. `params` as a function of the view asks for what is still missing, which it
 * has to where it buys more than one thing: a second visit is for what the first had not. `onward` is where the plan goes on to,
 * when that is not back to where the first shop is. Not for a purchase in the middle of a fight or of a timed step, nor from
 * a place the bot does not get back into. `leavesOverstocked`: goes on too from a shelf that players filled past its own stock,
 * which else is the plan's to hear.
 */
export function shopping(
    params: ShopIn | ((v: PlanView) => ShopIn),
    { leavesOverstocked, ...opts }: PhaseOptions & { leavesOverstocked?: true } = {},
    onward?: At | ((v: PlanView) => At),
): Phase {
    const look = (v: PlanView) => lookOf(v, typeof onward === 'function' ? onward(v) : onward);
    const wanted = (v: PlanView) => (typeof params === 'function' ? params(v) : params);
    // asked for the run, and again for how it ended, with the same view: the walks are looked up once
    const chosen = new WeakMap<PlanView, Visit>();
    const counter = (v: PlanView): Visit => {
        const now = chosen.get(v) ?? counterFor(wanted(v) as Visit, look(v));
        chosen.set(v, now);
        return now;
    };
    const left = (gone: readonly string[], v: PlanView): boolean =>
        gone.length > 0 && shopLeft(wanted(v) as Visit, counter(v), gone, look(v));
    /**
     * A trip to a second shop that came to nothing for another reason (no way there, no keeper, players overfilled the shelf): the
     * plan is where it was at the first one. Not what keeps the account its status, which is the plan's to hear.
     */
    const tripFailed = (r: EndedRun, v: PlanView): boolean => {
        const [now, first] = [counter(v), wanted(v) as Visit];
        const second = now.npc !== first.npc || now.at?.x !== first.at?.x || now.at?.z !== first.at?.z;
        return second && r.status !== 'done' && !lacksToWaitFor(r).length && !r.code?.startsWith('status-');
    };
    const overfull = (r: EndedRun): string[] => (leavesOverstocked ? overstockedIn(r.diagnostics) : []);
    /** What the visit left the shelf out of; not what is back before the next shop is reached. */
    const goneIn = (r: EndedRun, v: PlanView): string[] =>
        tripFailed(r, v)
            ? counter(v).buy!.map(b => b.item)
            : [
                  ...lacksIn(r.diagnostics)
                      .filter(l => {
                          const patience = counter(v).buy?.find(b => b.item === l.item)?.patience ?? 0;
                          return !l.optional || l.short * l.each > patience;
                      })
                      .map(l => l.item),
                  ...overfull(r),
              ];
    const elsewhere = (r: EndedRun, v: PlanView): boolean =>
        r.status !== 'done' &&
        (tripFailed(r, v) ||
            left([...lacksToWaitFor(r).map(l => l.item), ...overfull(r)], v) ||
            (opts.elsewhere?.(r, v) ?? false));
    const named: NamedParams<ShopIn> = v => counter(v) as ShopIn;
    if (typeof params !== 'function') named.named = params;
    named.asked = wanted;
    return phase(shop, named, {
        ...opts,
        counts: (r, v, now) => {
            const gone = goneIn(r, v);
            return [
                ...gone.map(item => bareLine(counter(v).npc, item, counter(v).at)),
                // what the plan makes of an empty shelf is for the last one
                ...(opts.counts && !left(gone, v) && !tripFailed(r, v) ? opts.counts(r, v, now) : []),
            ];
        },
        elsewhere,
    });
}
