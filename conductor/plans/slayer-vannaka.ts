// Slayer from Vannaka (Edgeville Dungeon, any combat level, no quest): take a task, fight the assigned monster until
// the game says it is done, ask for the next, restocking fish at the bank nearest the fight. The task is read from what
// the game said (`v.slayer`, lib/slayer.ts), so each supported monster is a row of lib/slayer/spots.ts
// (the spot, with its bank). A task with no spot here is replaced at Turael (Burthorpe), who offers his easy
// list instead of any task that is not one of his own kinds: that task is then fought here too (his list is in
// plans/slayer-turael.ts). A task of Turael's own kind that this plan cannot fight (Kalphite, cave
// crawlers, banshees without the coins for Earmuffs, crawling hands without the Tower) cannot be replaced: the plan ends `plan requires ...` there.
//
// Fought (Vannaka): hill giants, ice giants, ice warriors, moss giants, blue dragons (baby blue
// dragons, behind the Taverley Dusty-key gate), hellhounds (Dusty key). Fought (Turael's list): goblins, cows, birds,
// scorpions, dwarves, zombies, skeletons, rats, spiders, bats, ghosts, bears, wolves, monkeys. Karamja (lesser demons in the volcano dungeon, monkeys beside
// the volcano's road) is reached by the Port Sarim boat (30 coins each way, carried: Karamja has no bank); see plans/slayer-chaeldar.ts.
// Werewolves (Priest in Peril done, combat 75: Canifis townsfolk, 24 fish a trip, bank Canifis) are fought from Morytania too.
// Slayer Tower (Priest in Peril done, Slayer 50 for bloodveld, 45 infernal mages, 5 crawling hands): the plan talks to
// Drezel once (stage 60 -> 61, the barrier talk the quest tab cannot show), passes the holy barrier, fights from Morytania
// and leaves by the temple's east trapdoor; a barrier that stays shut (no stage 61) sends the task down the reroll path.
// Melee training: Attack to 60, Strength to 99, then Attack, then Defence (lib/slayer/rules.ts trainSkill), as Slayer carries them.
// Slayer-shop gear (bought once at Vannaka's shop with the coins in the pack, fetched from the bank (up to its price) when the pack is short, then worn or used by the fight; lib/slayer/spots.ts
// SLAYER_GEAR): banshees (Earmuffs, 200 gp, Slayer 15; Tower ground floor), rockslugs (Bag of salt, 10 gp each, 70 a time, finishes
// them at 4 HP; Slayer 20), cockatrice and basilisks (Mirror shield, Slayer 25 and 40), turoth and kurask (Leaf-bladed spear, 31000
// gp, Slayer 55 and 70, the only thing that hurts them), aberrant specters (Nose peg, Slayer 60; Tower first floor), all in the
// Fremennik Slayer Dungeon but the Tower ones, with pyrefiends (30) and jellies (52), which need nothing. Its bank is Seers' Village.
// Each task needs its Slayer level to be handed out at all, so a bot meets them as its Slayer rises. A task whose gear the pack
// cannot pay for is rerolled at Turael (banshees, his own kind, cannot be). The bot's helm, shield and weapon wait in the pack while
// the gear takes their slot and go back on (`regear-*`) once the task does not need it.
// A blue dragon or hellhound task with no Dusty key fetches it (the Jailer's Jail key, Velrak's cell, Velrak; combat 60+).
// Not fought, and replaced at Turael: fire giants (Waterfall Dungeon or Brimhaven: no route for the walker),
// trolls (Death Plateau and Troll Stronghold quests), earth warriors (underground Wilderness: refused by combat),
// green dragons (Wilderness), bronze dragons and ogres (Brimhaven, Yanille), Kalphite (a task of Turael's kind: ends
// the plan), the quest tasks (otherworldly beings, shadow warriors, Dagannoth, elves), and every task whose Slayer level,
// combat floor or coins the bot lacks.
//
// Combat floors per spot are in lib/slayer/spots.ts (40 to 90, from learnings/hazards.md; the plan itself asks 50): a task
// under its floor is rerolled. Hill giants hunt players below combat 56 and hit ~3.6 HP a kill (learnings/hazards.md);
// from 56 they leave the bot alone.
// Prayer and losses: with the Prayer level and a point, a fight flicks the protection prayer of the monster's attack style (not the
// specters', whose goo no prayer stops). After a fight lost on `losing-fight` the bot flees to the bank, rests and refills to the full kit
// before it fights again, and a monster lost twice is rerolled at Turael (a Turael kind keeps its recovery only). Herbs and the other
// herblore drops of the monsters that carry them are picked up from the run's own kills.
import { definePlan } from '@conductor/lib/plan';
import {
    slayerPhases,
    slayerDeadEnds,
    slayerRequires,
    slayerWays,
    FREMENNIK_SPOTS,
    SLAYER_BANK_NEEDS,
    type SlayerPlanSpec,
    SPECTER_SPOTS,
    TOWER_SPOTS,
    TURAEL_SPOTS,
    VANNAKA_SPOTS,
    WEREWOLF_SPOTS,
    KALPHITE_SPOTS,
    KARAMJA_SPOTS,
} from '@conductor/lib/slayer-plan';

export const spec: SlayerPlanSpec = {
    master: 'Vannaka',
    spots: [
        ...VANNAKA_SPOTS,
        ...TURAEL_SPOTS,
        ...TOWER_SPOTS,
        ...WEREWOLF_SPOTS,
        ...SPECTER_SPOTS,
        ...FREMENNIK_SPOTS,
        ...KALPHITE_SPOTS,
        ...KARAMJA_SPOTS,
    ],
    reroll: true,
};

export default definePlan({
    name: 'slayer-vannaka',
    description:
        'Slayer tasks from Vannaka, a Turael reroll for the ones it cannot fight (or a monster lost twice), fish from the nearest bank; flicks protection prayers, rests and refills after a lost fight, picks up herbs',
    bankNeeds: SLAYER_BANK_NEEDS,
    requires: slayerRequires(spec, 50),
    deadEnds: slayerDeadEnds(spec),
    ways: slayerWays(spec),
    phases: slayerPhases(spec),
});
