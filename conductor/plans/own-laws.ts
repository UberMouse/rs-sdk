// Law runes for Herblore and Slayer from the bot's own altar, for an account the Guild's bare shelf sold too few:
// body-runecraft until they are held. Played from Runecraft 1 and no Law at all: 6,901 ticks for 209, and 100,325 Runecraft XP that
// takes some 4,300 off body-runecraft later, so about 2,600 in all. Without them the goutweed trips would walk some 350 ticks
// more each and Slayer's walks some 10,000 in all (conductor/docs/slayer-rate.md), both computed.
import type { PlanView } from '@conductor/lib/plan';
import { canMakeLaw, runecraftPlan, tripUnderWay } from '@conductor/plans/body-runecraft';
import { herbloreLaws } from '@conductor/plans/guild-runes-rc';
import { owned, SLAYER_LAWS, slayerDone } from '@conductor/plans/lib/ironman';

const LAW = 'Law rune';
const wanted = (v: PlanView) => herbloreLaws(v) + (slayerDone(v) ? 0 : SLAYER_LAWS);
/** The share of Herblore's Laws that takes it to Slayer, which asks the Guild again. */
const ENOUGH = 0.6;
/** Herblore can begin, or go on; or no more can be made, for want of the talisman or a rune, and it goes on with what it has. */
export const lawsForHerblore = (v: PlanView) =>
    !tripUnderWay(v) && (!canMakeLaw(v) || owned(v, LAW) >= ENOUGH * herbloreLaws(v));

export default runecraftPlan({
    name: 'own-laws',
    description: "Law runes from the bot's own altar for Herblore and Slayer, on foot until there are some to cast",
    lawsWanted: wanted,
    lawsOnly: true,
    until: v => v.bank(LAW) !== undefined && !tripUnderWay(v) && owned(v, LAW) >= wanted(v),
}).plan;
