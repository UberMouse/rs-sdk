// The Slayer plans' Attack and Strength potions: which to carry, and when a dose is due. A dose is drunk between two runs of the fight
// (phases.ts `drink`), so the combat task knows nothing of them.
import type { PlanView } from '../plan';
import { heldPotion } from '../../tasks/drink';

interface Potion {
    name: string;
    /** What a dose adds to the base level: `share` of it, rounded down, and `flat` (consumption/effects/configs, wiki/skills/herblore.md). */
    share: number;
    flat: number;
}
interface Boost {
    skill: 'Strength' | 'Attack';
    /** Best first. */
    potions: Potion[];
}
/** Strength first: its potion is worth about 9% of the fight's ticks, Attack's about 3% (modelled, docs/slayer-rate.md). */
const BOOSTS: Boost[] = [
    {
        skill: 'Strength',
        potions: [
            { name: 'Super strength', share: 0.15, flat: 5 },
            { name: 'Strength potion', share: 0.1, flat: 3 },
        ],
    },
    {
        skill: 'Attack',
        potions: [
            { name: 'Super attack', share: 0.15, flat: 5 },
            { name: 'Attack potion', share: 0.1, flat: 3 },
        ],
    },
];
/** A boost falls by 1 about every 100 ticks: drinking again at half of it keeps three quarters on average, for one dose per ~1,000 ticks. */
const REDRINK_SHARE = 0.5;
/** A task with fewer kills left is finished on the boost it has. */
const MIN_KILLS = 4;
/** Potions of each boost a restock fills the pack to when the fish leave the room: 6 doses, about 6,000 ticks. */
const PER_TRIP = 2;
const DOSES = [4, 3, 2, 1];
const doseNames = (b: Boost) => b.potions.flatMap(p => DOSES.map(d => `${p.name}(${d})`));
/** What a restock keeps in the pack. */
export const POTION_ITEMS = BOOSTS.flatMap(doseNames);

/** The cures for a poison, best first (Superantipoison's immunity is four times the plain one's). */
const ANTIDOTES = ['Superantipoison', 'Antipoison'];
export const ANTIDOTE_ITEMS = ANTIDOTES.flatMap(p => DOSES.map(d => `${p}(${d})`));
/** The cure the pack holds, by the name the `drink` task takes. */
export const heldAntidote = (v: PlanView): string | undefined => ANTIDOTES.find(p => heldPotion(v.state, p));
/** The bank was seen to hold a cure the pack lacks. */
export const antidoteBanked = (v: PlanView) => !heldAntidote(v) && ANTIDOTE_ITEMS.some(i => (v.bank(i) ?? 0) > 0);
/** One cure from the bank, whatever doses it is held in (none there: skipped). */
export const antidoteWithdrawals = () =>
    ANTIDOTE_ITEMS.map(item => ({ item, count: 1, upTo: true, fillTo: { items: ANTIDOTE_ITEMS, count: 1 } }));

const heldCount = (b: Boost, v: PlanView) => doseNames(b).reduce((n, name) => n + v.inv(name), 0);
/** The held ones a restock can bank and take out again: only the (3)s are withdrawn. */
const fullHeld = (b: Boost, v: PlanView) => b.potions.reduce((n, p) => n + v.inv(`${p.name}(3)`), 0);
const banked = (b: Boost, v: PlanView) => b.potions.reduce((n, p) => n + (v.bank(`${p.name}(3)`) ?? 0), 0);
/** Potions of each boost that fit `room` slots: the fish a fight needs come first, so a crowded pack takes fewer, or none. */
export const potionsPerBoost = (room: number) => Math.max(0, Math.min(PER_TRIP, Math.floor(room / BOOSTS.length)));
/** Slots the pack's potions take after a restock to `per` of each: the ones over it are banked (`potionsKept`). */
export const potionSlots = (v: PlanView, per: number) =>
    BOOSTS.reduce(
        (n, b) =>
            n +
            (heldCount(b, v) > per
                ? Math.min(per, fullHeld(b, v) + banked(b, v))
                : Math.min(per, heldCount(b, v) + banked(b, v))),
        0,
    );
/** Whether a restock to `per` of each keeps the pack's potions; with more than that held it banks them and takes `per` out again. */
export const potionsKept = (v: PlanView, per: number) => BOOSTS.every(b => heldCount(b, v) <= per);
/** No Strength potion is held and the bank has one: worth a restock on the way. Attack's alone is not, it comes along with the next. */
export const strengthDue = (v: PlanView) => heldCount(BOOSTS[0]!, v) === 0 && banked(BOOSTS[0]!, v) > 0;
/** The restock's withdrawals, the best kind the bank holds first. */
export const potionWithdrawals = (per: number) =>
    (per > 0 ? BOOSTS : []).flatMap(b =>
        b.potions.map(p => ({
            item: `${p.name}(3)`,
            count: per,
            upTo: true,
            fillTo: { items: doseNames(b), count: per },
        })),
    );

/** The potions to drink a dose of now: held, with half the boost gone or none on, for a task that is not about to end. */
export const dosesDue = (v: PlanView): string[] => {
    if ((v.slayer?.left ?? 0) < MIN_KILLS) return [];
    return BOOSTS.flatMap(b => {
        const potion = b.potions.find(p => heldPotion(v.state, p.name));
        const skill = v.state.skills?.find(k => k.name === b.skill);
        if (!potion || !skill) return [];
        const full = Math.floor(skill.baseLevel * potion.share) + potion.flat;
        return skill.level - skill.baseLevel <= full * REDRINK_SHARE ? [potion.name] : [];
    });
};
