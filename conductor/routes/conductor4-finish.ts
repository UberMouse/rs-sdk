// conductor4's road to max: Prayer (in progress when the route was written), then the superheat block in the order its
// gates need: Magic 66 by Wind Blast (the Magic Guild door), the natures, the banked iron ore, then superheat to Magic
// and Smithing 99. Slayer and Herblore last: neither feeds another leg, so their order does not change the total;
// Herblore is a placeholder until its plan is chosen.
//
// maxTicks: at least twice the leg's measured or modelled duration, in game ticks (each leg says its margin). A rate
// per hour is converted at 18,000 ticks an hour (200 ms ticks, the faster engine rate), which over-counts the ticks of
// a rate measured at 400 ms: generous, but finite, so a stuck leg stops `cap` instead of grinding on.
import { type PlanView } from '@conductor/lib/plan';
import { defineRoute } from '@conductor/lib/route';
import { findSkill } from '@conductor/lib/util';
import { xpForLevel } from '@conductor/lib/xp';

const TICKS_PER_HOUR = 18_000;
/** Twice `hours` of play, in game ticks. */
const budget = (hours: number) => Math.ceil(2 * hours * TICKS_PER_HOUR);

/** What `magic-guild-natures` buys (its NATURES = 4 trades of 205; routes.test.ts pins it to the plan's until). */
export const NATURES = 820;
/** What `iron-ore-bank-khazard` banks (its ORE; routes.test.ts pins it to the plan's until). */
export const ORE = 811;
/** Magic XP a superheat cast gives on this server (roadmap §Now row 2, verified). */
const XP_PER_CAST = 1325;

/**
 * Superheat casts made since Magic 66, read off Magic XP: each spends one nature and one ore, so the natures and ore legs
 * count them as still held and stay met while the superheat leg uses their stock up (a resume never buys or mines
 * again). XP the Magic leg gained past 66 counts as casts too: the leg can end that many runes or ore short.
 */
const castsSince66 = (v: PlanView) =>
    Math.max(0, Math.floor(((findSkill(v.state, 'Magic')?.experience ?? 0) - xpForLevel(66)) / XP_PER_CAST));

/** The level each level-goal leg ends on (routes.test.ts checks them against the roadmap's §Max route rows). */
export const LEVEL_GOALS: Record<string, Readonly<Record<string, number>>> = {
    'prayer-to-99': { Prayer: 99 },
    'magic-to-66-blast': { Magic: 66 },
    'superheat-magic-smithing-99': { Magic: 99, Smithing: 99 },
    'slayer-to-99-chaeldar': { Slayer: 99 },
    'herblore-to-99': { Herblore: 99 },
};

/** A level leg's until: every skill of its LEVEL_GOALS row at its level. */
const reached =
    (leg: string) =>
    (v: PlanView): boolean =>
        Object.entries(LEVEL_GOALS[leg]!).every(([skill, n]) => v.level(skill) >= n);

/** The superheat leg's goal: past it the natures and ore legs are done whatever stock is left. */
const superheatDone = reached('superheat-magic-smithing-99');

export default defineRoute({
    name: 'conductor4-finish',
    legs: [
        {
            name: 'prayer-to-99',
            plan: 'prayer-99',
            until: reached('prayer-to-99'),
            // 512k Prayer left at ~239k/h (arm A on a worker; roadmap §Now row 3): ~2.1 h
            maxTicks: budget(2.2),
        },
        {
            name: 'magic-to-66-blast',
            plan: 'magic-blast-giants',
            until: reached('magic-to-66-blast'),
            // the author measured Magic 45 -> 66 in 1,145 ticks (roadmap §Now row 2); a small leg, so 4x
            maxTicks: 5_000,
        },
        {
            // The plan ends on Nature runes in the pack; the route ends on what superheat can still use: banked, held, or
            // already cast. Law and air runes are the separate magic-guild-law-air plan (Slayer teleports), not this leg.
            name: 'natures-magic-guild',
            plan: 'magic-guild-natures',
            until: v =>
                superheatDone(v) || (v.bank('Nature rune') ?? 0) + v.inv('Nature rune') + castsSince66(v) >= NATURES,
            // unmeasured: one walk from the Edgeville dungeon to Yanille and four trades
            maxTicks: 3_000,
        },
        {
            name: 'iron-ore-khazard',
            plan: 'iron-ore-bank-khazard',
            until: v => superheatDone(v) || (v.bank('Iron ore') ?? 0) + v.inv('Iron ore') + castsSince66(v) >= ORE,
            // unmeasured with banking: Mining iron models ~1,300 ore/h dropped; the Yanille trips are taken as 400 ore/h, ~2 h
            maxTicks: budget(2),
        },
        {
            name: 'superheat-magic-smithing-99',
            plan: 'superheat-banked-west',
            until: superheatDone,
            // measured 137 ticks per 25 casts (the plan's header): ~811 casts is ~4,500 ticks, so ~3x
            maxTicks: 15_000,
        },
        {
            name: 'slayer-to-99-chaeldar',
            plan: 'slayer-chaeldar',
            until: reached('slayer-to-99-chaeldar'),
            // 846k Slayer left at ~144k/h (wiki/skills/slayer.md, reworked plan): ~5.9 h
            maxTicks: budget(6),
        },
        {
            name: 'herblore-to-99',
            skip: "herblore plan not written yet; Eadgar's Ruse first per roadmap §Now row 4, and the Edgeville herb loop is unmeasured",
            until: reached('herblore-to-99'),
        },
    ],
});
