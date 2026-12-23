// Law runes for Herblore and Slayer from the bot's own altar, for an account the Guild's bare shelf sold too few:
// body-runecraft until they are held. Played from Runecraft 1 and no Law at all: 6,901 ticks for 209, and 100,325 Runecraft XP that
// takes some 4,300 off body-runecraft later, so about 2,600 in all. Without them the goutweed trips would walk some 350 ticks
// more each and Slayer's walks some 10,000 in all (conductor/docs/slayer-rate.md), both computed.
import type { PlanView } from '@conductor/lib/plan';
import { LOOP_ALTARS } from '@conductor/lib/runecraft-loop';
import { canMakeLaw, runecraftPlan, tripUnderWay } from '@conductor/plans/body-runecraft';
import { herbloreLaws } from '@conductor/plans/guild-runes-rc';
import { owned, SLAYER_LAWS, SLAYER_LAWS_WAITED, slayerDone } from '@conductor/plans/lib/ironman';

const LAW = 'Law rune';
const LAW_LEVEL = LOOP_ALTARS.law.level;
const wanted = (v: PlanView) => herbloreLaws(v) + (slayerDone(v) ? 0 : SLAYER_LAWS);
/** The share of Herblore's Laws that takes it to Slayer, which asks the Guild again. */
const ENOUGH = 0.6;
/** Laws a walk of the Slayer block does without for less than the way to the Law altar: 2,600 ticks, at some 160 a Law. */
const WALKED = 20;
/** `enough` are held or no more can be made, for want of the talisman or a rune: the legs after go on with what they have. */
const served = (enough: (v: PlanView) => number) => (v: PlanView) =>
    !tripUnderWay(v) && (!canMakeLaw(v) || owned(v, LAW) >= enough(v));
/** Herblore can begin, or go on. */
export const lawsForHerblore = served(v => ENOUGH * herbloreLaws(v));
/** The Slayer block can begin. */
export const lawsForSlayer = served(v =>
    v.level('Runecraft') >= LAW_LEVEL ? SLAYER_LAWS_WAITED : SLAYER_LAWS_WAITED - WALKED,
);

export default runecraftPlan({
    name: 'own-laws',
    description: "Law runes from the bot's own altar for Herblore and Slayer, on foot until there are some to cast",
    lawsWanted: wanted,
    lawsOnly: true,
    until: v => v.bank(LAW) !== undefined && !tripUnderWay(v) && owned(v, LAW) >= wanted(v),
}).plan;
