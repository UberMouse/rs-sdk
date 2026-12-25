// Slayer from Turael (Burthorpe, any combat level, no quest): his easy list, for an account too weak for Vannaka or
// to finish the task he replaced. Fights the monsters of Turael's list that need no quest, Slayer level or gear
// (lib/slayer/spots.ts TURAEL_SPOTS) at the combat level the spot's hazards ask (hunting monsters of the Dwarven Mine,
// Taverley Dungeon and White Wolf Mountain: learnings/hazards.md); a task outside the list, or below its floor, ends the
// plan `plan requires ...`. Banshees (Slayer 15, Priest in Peril done) are fought in the Slayer Tower with Earmuffs, bought once at
// Turael's shop with the coins in the pack or the bank (200 gp; with fewer the plan ends `plan requires ...`). Werewolves (Canifis townsfolk,
// combat 75, same barrier) are fought too. Not fought (a task of his own kind: the plan ends `plan requires ...`): Kalphite and cave crawlers (Slayer 10 and the
// Fremennik dungeon; see plans/slayer-chaeldar.ts for both).
// Crawling hands are fought in the Slayer Tower with Priest in Peril done (the plan makes Drezel's barrier talk, then passes
// the barrier); with the barrier shut the plan ends `plan requires ...` there, as Turael takes back none of his own kinds.
// Melee training: Attack to 60, Strength to 99, then Attack, then Defence (lib/slayer/rules.ts trainSkill).
// Monkeys are fought on Karamja beside the volcano's road: the Port Sarim boat (Captain Tobias, 30 coins), the gangplank at Musa Point, back by the
// customs officer (30 coins; Karamja has no bank, so the restock carries both fares). See plans/slayer-chaeldar.ts.
// Burthorpe has no bank: fish come from Falador West.
// Prayer and losses: with the Prayer level and a point, a fight flicks the protection prayer of the monster's attack style (not the
// specters', whose goo no prayer stops). After a fight lost on `losing-fight` the bot flees to the bank, rests and refills to the full kit
// before it fights again (a lost monster is not rerolled here: this is Turael's own list). Herbs and the other
// herblore drops of the monsters that carry them are picked up from the run's own kills.
import { definePlan } from '@conductor/lib/plan';
import {
    slayerPhases,
    CHAELDAR_SPOTS,
    KALPHITE_SPOTS,
    slayerDeadEnds,
    slayerRequires,
    SLAYER_BANK_NEEDS,
    type SlayerPlanSpec,
    TOWER_SPOTS,
    TURAEL_SPOTS,
    WEREWOLF_SPOTS,
} from '@conductor/lib/slayer-plan';

export const spec: SlayerPlanSpec = {
    master: 'Turael',
    // Cave crawlers (Slayer 10) and kalphite are Turael kinds too, and the only master that hands them back is not an option: each has a spot.
    spots: [
        ...TURAEL_SPOTS,
        ...CHAELDAR_SPOTS.filter(s => s.key === 'cave crawlers'),
        ...KALPHITE_SPOTS,
        ...TOWER_SPOTS,
        ...WEREWOLF_SPOTS,
    ],
    reroll: false,
};

export default definePlan({
    name: 'slayer-turael',
    description:
        'Slayer tasks from Turael (easy list), fish from the nearest bank; flicks protection prayers, rests and refills after a lost fight, picks up herbs',
    bankNeeds: SLAYER_BANK_NEEDS,
    requires: slayerRequires(spec, 30),
    deadEnds: slayerDeadEnds(spec),
    phases: slayerPhases(spec),
});
