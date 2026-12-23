// What the plans fight and cut with, as intents (lib/intents.ts): the best melee weapon against a named monster.
import { type Intent, pattern, toWield, type Where } from '@conductor/lib/intents';
import type { PlanView } from '@conductor/lib/plan';
import type { PrepLeg } from '@conductor/lib/route';
import { begun } from '@conductor/plans/lib/view';
import bank from '@conductor/tasks/bank';
import items from '@conductor/tasks/items';

/** The best melee weapon against that npc (its config name); `rested`: one fought once, or slow to come back. */
export const against = (npc: string, o: { rested?: boolean; where?: Where } = {}): Intent => ({
    best: 'weapon',
    ...(o.where && { where: o.where }),
    by: { against: npc, ...(o.rested && { rested: true }) },
});
/** What the hard fights wait for: a weapon of Attack 60, the Dragon dagger the route buys or one as good. */
export const STRONG: Where = { level: { min: 60 } };
/** Any of them, where owning one is the question and not which. */
export const STRONG_WEAPON: Intent = { best: 'weapon', where: STRONG };

/** What cuts webs, and Elemental Workshop's book from the pack (elemental_workshop_shield_book.rs2:13). */
export const SLASHES: Where = { slashes: true };
/** What cuts the book: the scripts take a Knife as well. */
export const BLADE = new RegExp(`${pattern({ best: 'weapon', where: SLASHES }).source}|^Knife$`, 'i');

/** The best of `weapon` held is in the hand, or none is held. */
const inHand = (weapon: Intent) => (v: PlanView) => {
    const best = toWield(weapon, v);
    return best === undefined || v.worn(best) > 0;
};
/** The prep that wields the best of `weapon` held, unless `skip` holds. */
export const wieldPrep = (weapon: Intent, skip?: (v: PlanView) => boolean): PrepLeg => ({
    name: 'wield-weapon',
    task: items,
    params: { equip: [weapon] },
    until: v => skip?.(v) === true || inHand(weapon)(v),
    maxTicks: 100,
});
/**
 * The preps of `quest`'s leg that take `weapon` from the bank when none is held, and wield it: magic-to-66-blast leaves the
 * Staff of air worn, and the quests of parts 3 and 4 fight, and cut the book.
 */
export const weaponPreps = (quest: string, weapon: Intent): PrepLeg[] => [
    {
        name: 'take-weapon',
        task: bank,
        params: { withdraw: [weapon] },
        until: v => begun(v, quest) || v.held(weapon) > 0 || !v.bank(weapon),
        maxTicks: 800,
    },
    wieldPrep(weapon),
];
