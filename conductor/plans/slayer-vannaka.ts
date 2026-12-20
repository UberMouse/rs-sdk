// Slayer from Vannaka (Edgeville Dungeon, any combat level, no quest): take a task, fight the assigned monster until
// the game says it is done, ask for the next, restocking fish at the bank nearest the fight. The task is read from what
// the game said (`v.slayer`, lib/slayer.ts), so each supported monster has its own combat phase (lib/slayer-plan.ts:
// the spots, with their banks). A task with no phase here is replaced at Turael (Burthorpe), who offers his easy
// list instead of any task that is not one of his own kinds: that task is then fought here too (his list is in
// plans/slayer-turael.ts). A task of Turael's own kind that this plan cannot fight (monkeys, Kalphite, cave
// crawlers, banshees, werewolves, crawling hands without the Tower) cannot be replaced: the plan ends `plan requires ...` there.
//
// Fought (Vannaka): hill giants, ice giants, ice warriors, moss giants, lesser demons, blue dragons (baby blue
// dragons, behind the Taverley Dusty-key gate), hellhounds (Dusty key). Fought (Turael's list): goblins, cows, birds,
// scorpions, dwarves, zombies, skeletons, rats, spiders, bats, ghosts, bears, wolves.
// Slayer Tower (Priest in Peril done, Slayer 50 for bloodveld, 45 infernal mages, 5 crawling hands): the plan talks to
// Drezel once (stage 60 -> 61, the barrier talk the quest tab cannot show), passes the holy barrier, fights from Morytania
// and leaves by the temple's east trapdoor; a barrier that stays shut (no stage 61) sends the task down the reroll path.
// Melee training: Attack to 99, then Strength, then Defence (`train: 'cutover'`; lib/slayer-plan.ts), as Slayer carries them.
// Not fought, and replaced at Turael: fire giants (Waterfall Dungeon or Brimhaven: no route for the walker),
// trolls (Death Plateau and Troll Stronghold quests), earth warriors (underground Wilderness: refused by combat),
// green dragons (Wilderness), bronze dragons and ogres (Brimhaven, Yanille), Kalphite (a task of Turael's kind: ends
// the plan), the Slayer-level monsters (rockslugs: bag of salt; banshees: earmuffs; cockatrice and basilisks: mirror
// shield; turoth and kurask: leaf-bladed spear; aberrant specters, gargoyles: gear errands; Tower tasks without the
// quest or the Slayer level).
//
// Combat floors per spot are in lib/slayer-plan.ts (40 to 90, from learnings/hazards.md; the plan itself asks 50): a task
// under its floor is rerolled. Hill giants hunt players below combat 56 and hit ~3.6 HP a kill (learnings/hazards.md);
// from 56 they leave the bot alone.
import { definePlan } from '@conductor/lib/plan';
import {
    slayerPhases,
    slayerRequires,
    SLAYER_BANK_NEEDS,
    type SlayerPlanSpec,
    TOWER_SPOTS,
    TURAEL_SPOTS,
    VANNAKA_SPOTS,
} from '@conductor/lib/slayer-plan';

const spec: SlayerPlanSpec = {
    master: 'Vannaka',
    spots: [...VANNAKA_SPOTS, ...TURAEL_SPOTS, ...TOWER_SPOTS],
    reroll: true,
};

export default definePlan({
    name: 'slayer-vannaka',
    description: 'Slayer tasks from Vannaka, a Turael reroll for the ones it cannot fight, fish from the nearest bank',
    bankNeeds: SLAYER_BANK_NEEDS,
    requires: slayerRequires(spec, 50),
    phases: slayerPhases(spec),
});
