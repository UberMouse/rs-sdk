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
// so no fight is fought with the staff. The one put back is the best one-handed melee weapon held.
//
// Fought (Chaeldar's list): hellhounds and blue dragons (Taverley, Dusty key; the adults with a Dragonfire shield held or banked and Prayer under 99, else the babies), basilisks, cockatrice, pyrefiends, jellies,
// turoth, kurask, rockslugs and cave crawlers (Fremennik Slayer Dungeon, with the Slayer gear they need), black demons (Taverley,
// Dusty key), lesser demons (under Karamja's volcano: the Port Sarim boat, 30 coins each way, no bank there, see below), and with Priest in Peril done the Slayer Tower: bloodveld, infernal mages, aberrant specters, banshees, crawling
// hands (ground and first floor). Fought (Turael's list, after a reroll): goblins, cows, birds, scorpions, dwarves, zombies, skeletons, rats,
// spiders, bats, ghosts, bears, wolves, werewolves, monkeys (shot over the Ardougne Zoo's fence, or on Karamja without the bow). Kalphite (Turael's own kind, which he cannot take back) is fought in the Kalphite Lair
// (combat 100+): a Rope on the tunnel entrance and a Shantay pass for the desert gate are withdrawn at the Al Kharid bank, one of each a
// trip, and used up on the way in; with neither in the pack or the bank the plan ends `plan requires ...` on that task. Trolls (combat 110+)
// are fought on Death Plateau's south-east corner, outside the Thrower Trolls' range (the walk in crosses it), restocking at Catherby. Fire giants (combat
// 90+), greater demons and bronze dragons (100+; only with a Dragonfire shield in the pack or worn, else rerolled) are fought in the Brimhaven Dungeon (lib/slayer/spots.ts BRIMHAVEN_SPOTS): the restock at Ardougne's south
// bank takes 1,000 coins and an axe (the vines), the ship from the dock (Captain Barnaby, 30 coins), Saniboch's 875 coins at every entry, the
// entrance, and on the way back the customs officer's ship (30). East Ardougne's altar tops up the Prayer points when below 60%.
// Nechryael (Slayer 80) and abyssal demons (85) are fought on the Tower's second floor (combat 110+), flicked against melee, with a
// Nose peg worn on the way up past the aberrant specters (TOWER_TOP_SPOTS). A task whose kills would pay less than a reroll and the
// plan's average rate is swapped at Turael even with a spot (`skipSlow`, lib/slayer/yield.ts: rockslugs, trolls, aberrant specters, blue dragons once Prayer is 99; a
// kind with no figure there by what the task itself has made after 1,200 ticks): at most
// twice until a task of another kind is done, and not again in the run once a swap of that kind has failed.
// Not fought, replaced at Turael: gargoyles (about 10 xp/tick with the longsword, under that line), iron and steel dragons (dragonfire; no spot), the quest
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
import { SLAYER_WEAPON } from '@conductor/lib/slayer/rules';
import { RUNE_KEPT_COUNTS } from '@conductor/lib/slayer/runes';
import { belowGoutweed, herbloreDone } from '@conductor/plans/lib/ironman';
import { definePlan, type PlanView } from '@conductor/lib/plan';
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
    slayerDeadEnds,
    slayerRequires,
    slayerWays,
    taskRequirement,
    tripNeeds,
    type SlayerPlanSpec,
    SPECTER_SPOTS,
    TOWER_SPOTS,
    TOWER_TOP_SPOTS,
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
        ...CHAELDAR_SPOTS,
        ...TURAEL_SPOTS,
        ...TOWER_SPOTS,
        ...TOWER_TOP_SPOTS,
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
const asks = slayerRequires(spec, MIN_COMBAT);

/**
 * A Kalphite task with no Rope or Shantay pass left: no master swaps it, so the task waits for the shops (the route's
 * slayer-supplies). Not once the way in has used them up: the task can be fought then.
 */
const noKit = (v: PlanView) =>
    !asks[taskRequirement(spec)]!(v) &&
    KALPHITE_SPOTS.some(s => s.key === v.slayer?.key && s.carry?.some(i => v.inv(i) === 0 && v.bank(i) === 0));

export default definePlan({
    name: 'slayer-chaeldar',
    // `requires` ends the plan at a bank with fewer than this.
    healAtBank: { leave: tripNeeds(spec) },
    description:
        'Slayer tasks from Chaeldar in Zanaris (Dramen staff), a Turael reroll for the ones it cannot fight (or a monster lost twice), fish from the nearest bank; flicks protection prayers, rests and refills after a lost fight, picks up herbs',
    bankNeeds: [...SLAYER_BANK_NEEDS, ...SLAYER_SUPPLIES],
    alerts: {
        ...SLAYER_ALERTS,
        // The Iron Man route's herblore-to-slayer leg is met under these levels (routes/ironman-7-herblore.ts).
        'Herblore put off until after Slayer: Hitpoints or Defence is under the 85 the goutweed walk needs': v =>
            v.level('Slayer') < 2 && !herbloreDone(v) && belowGoutweed(v),
    },
    // The Dramen staff opens the shed door in and the ladder out; the plan wields it only for Zanaris.
    // The weapon of Attack 60 is fetched when the bank holds it, and only then does `regear` wield it after Zanaris.
    kit: [{ item: 'Dramen staff' }, { item: SLAYER_WEAPON, label: 'a melee weapon of Attack 60', optional: true }],
    requires: {
        'Lost City done': v => v.questDone('zanaris'),
        ...asks,
    },
    deadEnds: { 'no-kit': noKit, ...slayerDeadEnds(spec) },
    ways: slayerWays(spec),
    keptCounts: RUNE_KEPT_COUNTS,
    phases: slayerPhases(spec),
});
