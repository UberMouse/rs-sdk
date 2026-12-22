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
/** The long fights: only for these is a restock made for want of a potion. Every other task drinks what is held. */
const LONG_FIGHTS = ['hellhounds', 'fire giants', 'blue dragons', 'infernal mages'];
/** Any task: a dose lasts by the tick, not by the kill, so it saves about as much on short fights as on long ones. */
export const potionTask = (v: PlanView) => v.slayer?.key !== undefined;
/**
 * Three-dose potions of each boost (the brews make those) to stock the bank with for Slayer 1 to 99: about 50 doses at
 * ~1,000 fight ticks each (conductor/tools/damage.ts: 45,000 to 50,000 fight ticks).
 */
export const POTIONS_PER_BLOCK = 17;
/** A boost falls by 1 about every 100 ticks: drinking again at half of it keeps three quarters on average, for one dose per ~1,000 ticks. */
const REDRINK_SHARE = 0.5;
/** A task with fewer kills left is finished on the boost it has. */
const MIN_KILLS = 4;
/** Vials of each boost a restock fills the pack to when the fish leave the room: 5 to 8 doses with full ones banked. */
const PER_TRIP = 2;
const DOSES = [4, 3, 2, 1];
const doseNames = (b: Boost) => b.potions.flatMap(p => DOSES.map(d => `${p.name}(${d})`));
/** The super potion of each boost: what the bank is stocked with. */
export const SUPER_POTIONS = BOOSTS.map(b => b.potions[0]!.name);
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
const banked = (b: Boost, v: PlanView) => doseNames(b).reduce((n, name) => n + (v.bank(name) ?? 0), 0);
/** Potions of each boost that fit `room` slots: the fish a fight needs come first, so a crowded pack takes fewer, or none. */
export const potionsPerBoost = (room: number) => Math.max(0, Math.min(PER_TRIP, Math.floor(room / BOOSTS.length)));
/**
 * Slots the pack's potions take after a restock to `per` of each: the ones over it are banked (`potionsKept`). A bank not
 * yet seen (the run's first visit) is taken to hold them, or that visit would set out without.
 */
export const potionSlots = (v: PlanView, per: number) =>
    v.bank('Coins') === undefined
        ? per * BOOSTS.length
        : BOOSTS.reduce((n, b) => n + Math.min(per, heldCount(b, v) + banked(b, v)), 0);
/** Whether a restock to `per` of each keeps the pack's potions; with more than that held it banks them and takes `per` out again. */
export const potionsKept = (v: PlanView, per: number) => BOOSTS.every(b => heldCount(b, v) <= per);
/** What the block's own drops brew into Super strength: the roots Slayer drops, on Kwuarm goutweed-potions keeps for them. */
export const STRENGTH_PAIR = { unf: 'kwuarm', secondary: 'Limpwurt root' };
const STRENGTH_HERB = 'Kwuarm';
const STRENGTH_LEVEL = 55;
export const STRENGTH_INPUTS = [STRENGTH_HERB, 'Vial of water', STRENGTH_PAIR.secondary];
/** Kwuarm goutweed-potions leaves banked for them: Slayer 1 to 99 drops about 19 roots, 16 of them picked up. */
export const STRENGTH_KWUARM = 16;
/** What a failed brew or kit counts: neither is tried again that run, and nothing is counted as brewable. */
export const BREW_FAILED = 'brewFailed';
/** Super strength potions the bank can be brewed into now: each saves about 200 fight ticks for some 6 of brewing (modelled). */
export const strengthBrewable = (v: PlanView) =>
    potionTask(v) && v.level('Herblore') >= STRENGTH_LEVEL && v.count(BREW_FAILED) === 0
        ? Math.min(...STRENGTH_INPUTS.map(i => v.bank(i) ?? 0))
        : 0;
/** A long fight, no Strength potion held and the bank has one, or what makes one: worth a restock on the way. Attack's alone is not, it comes along with the next. */
export const strengthDue = (v: PlanView) =>
    LONG_FIGHTS.includes(v.slayer?.key ?? '') &&
    heldCount(BOOSTS[0]!, v) === 0 &&
    banked(BOOSTS[0]!, v) + strengthBrewable(v) > 0;
/**
 * The restock's withdrawals, best potion first. With room for more than one vial, one part-used vial (so they get used up)
 * and then the fullest: a vial counts the same whatever it holds, and part-used ones alone would set out on a few doses.
 */
export const potionWithdrawals = (per: number) =>
    (per > 0 ? BOOSTS : []).flatMap(b =>
        b.potions.flatMap(p => {
            const take = (dose: number, count: number) => ({
                item: `${p.name}(${dose})`,
                count,
                upTo: true,
                fillTo: { items: doseNames(b), count },
            });
            const partUsed = per > 1 ? DOSES.toReversed().slice(0, -1) : [];
            return [...partUsed.map(d => take(d, 1)), ...DOSES.map(d => take(d, per))];
        }),
    );

/** The potions to drink a dose of now: held, with half the boost gone or none on, for a task that is not about to end. */
export const dosesDue = (v: PlanView): string[] => {
    if (!potionTask(v) || (v.slayer?.left ?? 0) < MIN_KILLS) return [];
    return BOOSTS.flatMap(b => {
        const potion = b.potions.find(p => heldPotion(v.state, p.name));
        const skill = v.state.skills?.find(k => k.name === b.skill);
        if (!potion || !skill) return [];
        const full = Math.floor(skill.baseLevel * potion.share) + potion.flat;
        return skill.level - skill.baseLevel <= full * REDRINK_SHARE ? [potion.name] : [];
    });
};
