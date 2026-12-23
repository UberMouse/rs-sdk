// What the plans fight in and cut with, as intents (lib/intents.ts): the best weapon and armour against a named monster.
import { armourAt, type Intent, pattern, toWield, type Where } from '@conductor/lib/intents';
import type { Slot } from '@conductor/lib/combat-data';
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

/** The best armour against that npc, a piece a slot. */
export const armourFor = (npc: string, slots: readonly Slot[] = ['head', 'body', 'legs']): Intent[] =>
    slots.map(slot => armourAt(slot, npc));

/** The best of `gear` held is worn, or none is held. */
export const inUse = (gear: Intent) => (v: PlanView) => {
    const best = toWield(gear, v);
    return best === undefined || v.worn(best) > 0;
};
type Skip = (v: PlanView) => boolean;
const equipPrep = (name: string, gear: Intent, skip?: Skip): PrepLeg => ({
    name,
    task: items,
    params: { equip: [gear] },
    until: v => skip?.(v) === true || inUse(gear)(v),
    maxTicks: 100,
});
/** The prep that wields the best of `weapon` held, unless `skip` holds. */
export const wieldPrep = (weapon: Intent, skip?: Skip) => equipPrep('wield-weapon', weapon, skip);
/** One prep a piece of `armour`: a slot the account owns nothing for is passed over. */
export const wearPreps = (armour: readonly Intent[], skip: (slot: string) => Skip | undefined = () => undefined) =>
    armour.map(a => equipPrep(`wear-${a.where!.slot}`, a, skip(a.where!.slot!)));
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
