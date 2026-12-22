// Slayer from Chaeldar (Zanaris, combat 70, Lost City done, a Dramen staff): take a task, fight the assigned monster until
// the game says it is done, ask for the next, restocking fish at the bank nearest the fight. The task is read from what the
// game said (`v.slayer`, lib/slayer.ts); the plan's few phases compute their params from it (lib/slayer/phases.ts) and each monster
// is a row of lib/slayer/spots.ts: the spot with its bank, gear and combat floor. A task with no spot here is replaced at Turael
// (Burthorpe), who offers his easy list instead of any task that is not one of his own kinds: that task is then fought here too
// (plans/slayer-turael.ts). Every kind he hands out has a spot here (a task of his own kind can be neither rerolled nor swapped by another
// master, slayer_task.rs2 has_turael_task); a kind that ever has none is listed in UNFIGHTABLE_KINDS (lib/slayer/spots.ts) and ends the plan `plan requires ...`.
// Chaeldar never assigns Monkeys.
// Chaeldar has no points and no skips; her list is skill_slayer/configs/slayer_master_tasks.dbrow chaeldar_task_table.
//
// Zanaris: the Lumbridge Swamp shed door leads in with the Dramen staff WORN, and the ladder at (3222,9588) leads out beside
// the shed. The plan wields the staff (`wield-dramen`) before any walk to Zanaris (her task, her shop, the Zanaris bank),
// keeps it on inside, walks out when nothing is due there (`leave-zanaris`) and puts the bot's own weapon back (`regear`),
// so no fight is fought with the staff. A weapon the kit names (a metal sword, longsword or scimitar) is the one put back.
//
// Fought (Chaeldar's list): hellhounds and baby blue dragons (Taverley, Dusty key), basilisks, cockatrice, pyrefiends, jellies,
// turoth, kurask, rockslugs and cave crawlers (Fremennik Slayer Dungeon, with the Slayer gear they need), black demons (Taverley,
// Dusty key), lesser demons (under Karamja's volcano: the Port Sarim boat, 30 coins each way, no bank there, see below), and with Priest in Peril done the Slayer Tower: bloodveld, infernal mages, aberrant specters, banshees, crawling
// hands (ground floor). Fought (Turael's list, after a reroll): goblins, cows, birds, scorpions, dwarves, zombies, skeletons, rats,
// spiders, bats, ghosts, bears, wolves, werewolves, monkeys (Karamja). Kalphite (Turael's own kind, which he cannot take back) is fought in the Kalphite Lair
// (combat 100+): a Rope on the tunnel entrance and a Shantay pass for the desert gate are withdrawn at the Al Kharid bank, one of each a
// trip, and used up on the way in; with neither in the pack or the bank the plan ends `plan requires ...` on that task. Trolls (combat 110+)
// are fought on Death Plateau's south-east corner, outside the Thrower Trolls' range (the walk in crosses it), restocking at Catherby. Fire giants (combat
// 90+), greater demons and bronze dragons (100+; only with a Dragonfire shield in the pack or worn, else rerolled) are fought in the Brimhaven Dungeon (lib/slayer/spots.ts BRIMHAVEN_SPOTS): the restock at Ardougne's south
// bank takes 1,000 coins and an axe (the vines), the ship from the dock (Captain Barnaby, 30 coins), Saniboch's 875 coins at every entry, the
// entrance, and on the way back the customs officer's ship (30). East Ardougne's altar tops up the Prayer points when below 60%.
// Not fought, replaced at Turael: nechryael and abyssal demons (the Tower's second floor: too costly in fish live), gargoyles (need a
// crush weapon and more fish than the plan carries), iron and steel dragons (dragonfire; no spot), the quest
// tasks, and any task whose Slayer level, combat floor or coins the bot lacks. Figures: wiki/skills/slayer.md, learnings/hazards.md.
//
// Islands (Karamja: lesser demons, monkeys; Brimhaven: fire giants, greater demons, bronze dragons): the walker takes no ship, so `sail-in` talks to the captain (Tobias at Port Sarim, Barnaby at Ardougne) and `disembark` crosses the
// gangplank on the far quay; `via` walks on, and `sail-home` (the customs officer) leaves whenever nothing there is left to fight or the fish run
// low: the bank is on the mainland (Draynor, Ardougne), so the restock carries the 60 coins of the two legs too (Brimhaven adds the fee) (lib/slayer/rules.ts `isleFare`).
//
// Melee training: Attack to 60, Strength to 99, then Attack, then Defence (lib/slayer/rules.ts trainSkill).
// Prayer and losses: with the Prayer level and a point, a fight flicks the protection prayer of the monster's attack style (not the
// specters', whose goo no prayer stops). After a fight lost on `losing-fight` the bot flees to the bank, rests and refills to the full kit
// before it fights again, and a monster lost twice is rerolled at Turael (a Turael kind keeps its recovery only). Herbs and the other
// herblore drops of the monsters that carry them are picked up from the run's own kills.
import { definePlan } from '@conductor/lib/plan';
import {
    BRIMHAVEN_SPOTS,
    CHAELDAR_SPOTS,
    FREMENNIK_SPOTS,
    KALPHITE_SPOTS,
    KARAMJA_SPOTS,
    SLAYER_ALERTS,
    SLAYER_BANK_NEEDS,
    SLAYER_SUPPLIES,
    slayerPhases,
    slayerRequires,
    type SlayerPlanSpec,
    SPECTER_SPOTS,
    TOWER_SPOTS,
    TURAEL_SPOTS,
    VANNAKA_SPOTS,
    WEREWOLF_SPOTS,
} from '@conductor/lib/slayer-plan';

/** The tasks of Vannaka's spots that Chaeldar hands out too (the rest of his list is not hers). */
const SHARED_WITH_VANNAKA = ['blue dragons', 'hellhounds'];

export const spec: SlayerPlanSpec = {
    master: 'Chaeldar',
    spots: [
        ...VANNAKA_SPOTS.filter(s => SHARED_WITH_VANNAKA.includes(s.key)),
        // Trolls are left off, so the task is rerolled at Turael: the only way to the spot crosses the Thrower Trolls' range,
        // which has killed a bot that set out hurt, and a Thrower that follows it in blocks every other attack.
        ...CHAELDAR_SPOTS.filter(s => s.key !== 'trolls'),
        ...TURAEL_SPOTS,
        ...TOWER_SPOTS,
        ...WEREWOLF_SPOTS,
        ...SPECTER_SPOTS,
        ...FREMENNIK_SPOTS,
        ...KALPHITE_SPOTS,
        ...KARAMJA_SPOTS,
        ...BRIMHAVEN_SPOTS,
    ],
    reroll: true,
    // A task measured too slow to pay (rockslugs) is rerolled too (lib/slayer/yield.ts: the `[slayer-skip]` log line).
    skipSlow: true,
};

/** Chaeldar refuses a combat level under 70 (slayer_master.rs2 slayer_master_eligible). */
const MIN_COMBAT = 70;

export default definePlan({
    name: 'slayer-chaeldar',
    description:
        'Slayer tasks from Chaeldar in Zanaris (Dramen staff), a Turael reroll for the ones it cannot fight (or a monster lost twice), fish from the nearest bank; flicks protection prayers, rests and refills after a lost fight, picks up herbs',
    bankNeeds: [...SLAYER_BANK_NEEDS, ...SLAYER_SUPPLIES],
    alerts: SLAYER_ALERTS,
    // The Dramen staff opens the shed door in and the ladder out; the plan wields it only for Zanaris.
    // The Dragon longsword (Attack 60, Lost City) is fetched when the bank holds it, and only then does `regear` wield it after Zanaris.
    kit: [{ item: 'Dramen staff' }, { item: 'Dragon longsword', optional: true }],
    requires: {
        'Lost City done': v => v.questDone('zanaris'),
        ...slayerRequires(spec, MIN_COMBAT),
    },
    phases: slayerPhases(spec),
});
