// Shops that sell the same thing, for a plan that goes on to the next one when others have emptied the first. A row says
// where the shop is and what the account needs to be served; the plan lists the rows for an item in the order of their cost
// (`nextShelf`), counts what a visit found gone (`bareLines`), and has the phases that go there. A purchase whose shops lie
// on one walk is `supply` (supply.ts).
import type { PlanView, Predicate } from '@conductor/lib/plan';
import { lacksIn } from '@conductor/lib/restock';
import type { EndedRun } from '@conductor/lib/task';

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

export const JATIX: Shelf = { npc: 'Jatix', at: { x: 2899, z: 3427 }, sells: { 'Eye of newt': 18, Vial: 12 } };
export const BETTY: Shelf = { npc: 'Betty', at: { x: 3012, z: 3259 }, sells: { 'Eye of newt': 18, 'Water rune': 24 } };
export const AEMAD: Shelf = {
    npc: 'Aemad',
    at: { x: 2614, z: 3293 },
    sells: { 'Vial of water': 15 },
    again: { title: "Aemad's Adventuring Supplies.", ticks: 900 }, // one is back in 30: 30 of them, unless others buy on
    serves: v => v.questDone('elena'), // Ardougne Teleport: on foot no Vial is worth it
};
/**
 * General store, stock 100, one back in 100 ticks. He trades with who cured him for good, which plans/mortton-temple.ts does;
 * the quest log does not tell, so a visit finds out.
 */
export const RAZMIRE: Shelf = {
    npc: 'Razmire Keelgan',
    at: { x: 3488, z: 3296 },
    trade: '^Trade-General-Store$',
    sells: { 'Vial of water': 15 },
    serves: v => v.questDone('mortton'),
};

const line = (npc: string, item: string) => `bare-${npc}-${item}`;
const missed = (npc: string, item: string) => `missed-${npc}-${item}`;
/** A visit in this run found the shelf's `item` gone, or too dear, or two brought none for another reason. */
export const isBare = (v: PlanView, shelf: Shelf, item: string): boolean =>
    v.count(line(shelf.npc, item)) > 0 || v.count(missed(shelf.npc, item)) > 1;
/** Bare visits after which a run asks no more: others stand there and buy what comes back. */
const BARE_VISITS = 3;
/** A bare shelf that has had the time to fill up since it was last seen: longer with each visit that found it bare. */
export const filledUp = (v: PlanView, shelf: Shelf, item: string): boolean => {
    const seen = shelf.again && v.shelf(shelf.again.title, item);
    const visits = v.count(line(shelf.npc, item));
    return !!seen && visits < BARE_VISITS && seen.ago >= shelf.again!.ticks * visits;
};
/** Fewer than this of what was asked for is a bare shelf: a visit for what comes back since, one in 20 to 100 ticks, costs more. */
const WORTH_A_VISIT = 9;
/** For a shop phase's `counts`: the lines the visit found gone, though it bought the last few. */
export const bareLines = (r: EndedRun): string[] =>
    lacksIn(r.diagnostics).flatMap(l => {
        const got = r.inventoryDelta[l.item] ?? 0;
        return got < Math.min(WORTH_A_VISIT, got + l.short) ? [line(l.shop, l.item)] : [];
    });
/** What the shop task's reason names of a purchase that others spoiled (tasks/shop.ts). */
const OTHERS_WERE_THERE = /failed \((overstocked|timeout)\b/;
/**
 * For a shop phase's `counts`: the shelf's `items` a failed visit was for and did not bring, whatever it failed on. Players
 * may have filled the shelf past its own stock, which an Iron Man may not buy, or taken the last one off the open counter:
 * neither is told as sold out, and the next shop is the answer to both. Anything else (the walk, no shopkeeper) gets a
 * second visit.
 */
export const missedLines = (r: EndedRun, shelf: Shelf, items: readonly string[]): string[] =>
    r.status === 'done'
        ? []
        : items
              .filter(i => (r.inventoryDelta[i] ?? 0) < WORTH_A_VISIT)
              .map(i => (OTHERS_WERE_THERE.test(r.reason) ? line : missed)(shelf.npc, i));
/** The first of `shelves` that sells `item` to this account and was not found bare. */
export const nextShelf = (v: PlanView, item: string, shelves: readonly Shelf[]): Shelf | undefined =>
    shelves.find(s => s.sells[item] !== undefined && !isBare(v, s, item) && (s.serves?.(v) ?? true));
