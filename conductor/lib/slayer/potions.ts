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
/**
 * Ticks a dose lasts among a crowd that bites all the time: 150 of immunity for a plain one, 600 for a super one (antipoison.rs2),
 * and about 35 until the next bite that poisons and the drink (Cave crawlers, 2026-12-23: 10 plain doses, 158 to 230, mean 186).
 */
const DOSE_TICKS = { plain: 185, super: 635 };
/** Ticks a kill of the poisonous kinds takes, from the first poison to the task's last kill (two Cave crawler tasks, 12.9 and 14.6). */
const POISONOUS_KILL_TICKS = 13.7;
const coverOf = (item: string) =>
    Number(/\((\d)\)$/.exec(item)![1]) * (item.startsWith('Super') ? DOSE_TICKS.super : DOSE_TICKS.plain);
type Vials = { item: string; count: number }[];
const cover = (vials: Vials) => vials.reduce((n, s) => n + s.count * coverOf(s.item), 0);
const heldCures = (v: PlanView): Vials => ANTIDOTE_ITEMS.map(item => ({ item, count: v.inv(item) }));
/** Ticks the task's kills left are fought for: what its cures are to cover. */
const poisonTicks = (v: PlanView) => (v.slayer?.left ?? 0) * POISONOUS_KILL_TICKS;
/** The best vials of `from` that cover `ticks`, and at least `least` of them. */
const vialsFor = (from: Vials, ticks: number, least = 0): Vials => {
    let short = ticks;
    let vials = least;
    return from.flatMap(({ item, count }) => {
        const n = Math.min(count, Math.max(vials, Math.ceil(short / coverOf(item))));
        short -= n * coverOf(item);
        vials -= n;
        return n > 0 ? [{ item, count: n }] : [];
    });
};
/** Ticks of the task the held cures leave open. */
const uncovered = (v: PlanView) => Math.max(0, poisonTicks(v) - cover(heldCures(v)));
/** The pack holds a cure, and enough for the task but for one plain dose (some 40 Hitpoints: four fish, not a trip). */
export const cureHeld = (v: PlanView) => cover(heldCures(v)) > 0 && uncovered(v) <= DOSE_TICKS.plain;
/** The vials to add from the bank as last seen: what the task is short of, one at least for a pack with none. */
const bankCures = (v: PlanView): Vials =>
    cureHeld(v)
        ? []
        : vialsFor(
              ANTIDOTE_ITEMS.map(item => ({ item, count: v.bank(item) ?? 0 })),
              uncovered(v),
              heldAntidote(v) ? 0 : 1,
          );
const vialCount = (vials: Vials) => vials.reduce((n, s) => n + s.count, 0);
/** Slots the cures a restock takes from the bank need. */
export const cureSlots = (v: PlanView) => vialCount(bankCures(v));
/**
 * Cures are worth a bank trip of their own: none held, or a whole vial's cover short (its poison, some 120 Hitpoints, is a food trip in
 * the middle of the task), and the bank has them or what makes them. Fewer come along with the next restock.
 */
export const cureTripDue = (v: PlanView) =>
    (heldAntidote(v) === undefined || uncovered(v) > coverOf('Antipoison(3)')) && cureSlots(v) + cureBrewable(v) > 0;
/** The best vials there first, as many as the task is short of; a bank never seen is taken to hold full plain ones. */
export const antidoteWithdrawals = (v: PlanView) => {
    const unseen = v.bank('Coins') === undefined;
    const more = unseen ? Math.max(1, Math.ceil(uncovered(v) / coverOf('Antipoison(3)'))) : cureSlots(v);
    const count = vialCount(heldCures(v)) + more;
    return more === 0
        ? []
        : ANTIDOTE_ITEMS.map(item => ({ item, count: more, upTo: true, fillTo: { items: ANTIDOTE_ITEMS, count } }));
};
/** The vials beyond what the task needs, one kept in any case: a restock banks them. */
export const spareCures = (v: PlanView): Vials => {
    const kept = vialsFor(heldCures(v), poisonTicks(v), 1);
    return heldCures(v)
        .map(({ item, count }) => ({ item, count: count - (kept.find(k => k.item === item)?.count ?? 0) }))
        .filter(s => s.count > 0);
};

const heldCount = (b: Boost, v: PlanView) => doseNames(b).reduce((n, name) => n + v.inv(name), 0);
const banked = (b: Boost, v: PlanView) => doseNames(b).reduce((n, name) => n + (v.bank(name) ?? 0), 0);
/**
 * Vials of a boost for a restock to `per` of each: the Attack ones also fill the slots that the Strength ones, dearer to make, are too few for.
 * A flicked fight hardly goes to the bank: after the last restock before it a run fought 22,000 ticks, most of them on no boost,
 * with 78 Attack potions banked (c6fresh2, 2026-12-23).
 */
const vialsOf = (b: Boost, v: PlanView, per: number) => {
    const strength = BOOSTS[0]!;
    if (b === strength || v.bank('Coins') === undefined) return per;
    return per + Math.max(0, per - heldCount(strength, v) - banked(strength, v));
};
/** Potions of each boost that fit `room` slots: the fish a fight needs come first, so a crowded pack takes fewer, or none. */
export const potionsPerBoost = (room: number) => Math.max(0, Math.min(PER_TRIP, Math.floor(room / BOOSTS.length)));
/**
 * Slots the pack's potions take after a restock to `per` of each: the ones over it are banked (`potionsKept`). A bank not
 * yet seen (the run's first visit) is taken to hold them, or that visit would set out without.
 */
export const potionSlots = (v: PlanView, per: number) =>
    v.bank('Coins') === undefined
        ? per * BOOSTS.length
        : BOOSTS.reduce((n, b) => n + Math.min(vialsOf(b, v, per), heldCount(b, v) + banked(b, v)), 0);
/** Whether a restock to `per` of each keeps the pack's potions; with more than that held it banks them and takes `per` out again. */
export const potionsKept = (v: PlanView, per: number) => BOOSTS.every(b => heldCount(b, v) <= vialsOf(b, v, per));
/** What the block's own drops brew into Super strength: the roots Slayer drops, on Kwuarm goutweed-potions keeps for them. */
export const STRENGTH_PAIR = { unf: 'kwuarm', secondary: 'Limpwurt root' };
const STRENGTH_HERB = 'Kwuarm';
const STRENGTH_LEVEL = 55;
const WATER = 'Vial of water';
export const STRENGTH_INPUTS = [STRENGTH_HERB, WATER, STRENGTH_PAIR.secondary];
/** Kwuarm goutweed-potions leaves banked for them: Slayer 1 to 99 drops about 19 roots, 16 of them picked up. */
export const STRENGTH_KWUARM = 16;
/** What a failed brew or kit counts: none is tried again that run, and nothing is counted as brewable. */
export const BREW_FAILED = 'brewFailed';
/** Super strength potions the bank can be brewed into now: each saves about 200 fight ticks for some 6 of brewing (modelled). */
export const strengthBrewable = (v: PlanView) =>
    potionTask(v) && v.level('Herblore') >= STRENGTH_LEVEL && v.count(BREW_FAILED) === 0
        ? Math.min(...STRENGTH_INPUTS.map(i => v.bank(i) ?? 0))
        : 0;
const HORN = 'Unicorn horn dust';
/** What the horn dust Cave crawlers drop (2 in 128) brews into a cure, best first: Superantipoison, then Antipoison. */
const CURE_BREWS = [
    { unf: 'irit', herb: 'Irit leaf', level: 48, makes: 'Superantipoison(3)' },
    { unf: 'marrentill', herb: 'Marrentill', level: 5, makes: 'Antipoison(3)' },
];
export const CURE_PAIRS = CURE_BREWS.map(({ unf }) => ({ unf, secondary: HORN }));
/** The brew the bank has the most cure for now: its ingredients, and the potions they make. */
const cureBrew = (v: PlanView) =>
    CURE_BREWS.filter(b => v.level('Herblore') >= b.level)
        .map(b => ({ makes: b.makes, inputs: [b.herb, WATER, HORN] }))
        .map(b => ({ ...b, count: Math.min(...b.inputs.map(i => v.bank(i) ?? 0)) }))
        .find(b => b.count > 0);
/** The cures to brew: the vials the task is still short of with every one held and banked, as far as the ingredients go. */
export const cureBrewable = (v: PlanView) => {
    const brew = v.count(BREW_FAILED) === 0 ? cureBrew(v) : undefined;
    const short = uncovered(v) - cover(bankCures(v));
    if (!brew || cureHeld(v) || short <= DOSE_TICKS.plain) return 0;
    return Math.min(brew.count, Math.ceil(short / coverOf(brew.makes)));
};
export const cureInputs = (v: PlanView) => cureBrew(v)?.inputs ?? [];
/** The pack holds what a cure is brewed from. */
export const cureKitHeld = (v: PlanView) =>
    v.inv(HORN) > 0 && v.inv(WATER) > 0 && CURE_BREWS.some(b => v.inv(b.herb) > 0);
/**
 * A long fight, no Strength potion held and the bank has one, or what makes one: worth a restock on the way. Attack's alone is not, it comes along with the next,
 * nor is a brew once the task is begun: right after a restock it cost a second one, some 190 ticks (Cave crawlers, 2026-12-23).
 */
export const strengthDue = (v: PlanView) =>
    LONG_FIGHTS.includes(v.slayer?.key ?? '') &&
    heldCount(BOOSTS[0]!, v) === 0 &&
    banked(BOOSTS[0]!, v) + (v.slayer?.left === v.slayer?.count ? strengthBrewable(v) : 0) > 0;
/**
 * The restock's withdrawals, best potion first. With room for more than one vial, one part-used vial (so they get used up)
 * and then the fullest: a vial counts the same whatever it holds, and part-used ones alone would set out on a few doses.
 */
export const potionWithdrawals = (v: PlanView, per: number) =>
    (per > 0 ? BOOSTS : []).flatMap(b => {
        const vials = vialsOf(b, v, per);
        return b.potions.flatMap(p => {
            const take = (dose: number, count: number) => ({
                item: `${p.name}(${dose})`,
                count,
                upTo: true,
                fillTo: { items: doseNames(b), count },
            });
            const partUsed = vials > 1 ? DOSES.toReversed().slice(0, -1) : [];
            return [...partUsed.map(d => take(d, 1)), ...DOSES.map(d => take(d, vials))];
        });
    });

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
