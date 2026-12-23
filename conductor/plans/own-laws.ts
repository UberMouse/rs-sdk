// Law runes for Herblore and Slayer from the bot's own altar, for an account the Guild's bare shelf sold too few:
// body-runecraft until they are held. Played from Runecraft 1 and no Law at all: 6,901 ticks for 209, and 100,325 Runecraft XP that
// takes some 4,300 off body-runecraft later, so about 2,600 in all. Without them the goutweed trips would walk some 350 ticks
// more each and Slayer's walks some 10,000 in all (conductor/docs/slayer-rate.md), both computed.
import type { PlanView } from '@conductor/lib/plan';
import { runecraftPlan } from '@conductor/plans/body-runecraft';
import { herbloreLaws } from '@conductor/plans/guild-runes-rc';
import { owned, SLAYER_LAWS, SLAYER_LAWS_WAITED, slayerDone } from '@conductor/plans/lib/ironman';

const LAW = 'Law rune';
/** Without the talisman no Law can be made: the legs after go on with what they have. */
const canMake = (v: PlanView) => owned(v, 'Law talisman') > 0;
const wanted = (v: PlanView) => herbloreLaws(v) + (slayerDone(v) ? 0 : SLAYER_LAWS);
/** The share of Herblore's Laws that takes it to Slayer, which asks the Guild again. */
const ENOUGH = 0.6;
/** Herblore can begin, or go on. */
export const lawsForHerblore = (v: PlanView) => !canMake(v) || owned(v, LAW) >= ENOUGH * herbloreLaws(v);
/** The Slayer block can begin. */
export const lawsForSlayer = (v: PlanView) => !canMake(v) || owned(v, LAW) >= SLAYER_LAWS_WAITED;

export default runecraftPlan({
    name: 'own-laws',
    description: "Law runes from the bot's own altar for Herblore and Slayer, on foot until there are some to cast",
    lawsWanted: wanted,
    // on the ground, the last trip over
    until: v => v.bank(LAW) !== undefined && v.inv('Rune essence') === 0 && v.z < 4000 && owned(v, LAW) >= wanted(v),
}).plan;
