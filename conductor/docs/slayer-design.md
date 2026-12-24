# Slayer plans: where the time goes and the code that serves it

Written for the rework of `plans/slayer-chaeldar.ts` (and the Vannaka and Turael plans, which share its code). Numbers are from
conductor4 and its worker w5 on 2026-12-21, engine at 200 ms ticks (so wall seconds are half of the 400 ms game seconds a
`minutes:N` stop counts).

## 1. Where an hour of Slayer went

Baseline: the plan as at `1bb134e86`, 815 s of wall time from the Taverley ghost task (a copy of conductor4):

| Part                                                                                              | Wall time | Share |
| ------------------------------------------------------------------------------------------------- | --------- | ----- |
| Fights (ghosts 36 kills, cave crawlers 45 kills)                                                  | 496 s     | 61 %  |
| Walks to Chaeldar (`slayer-assign`: Taverley to Zanaris 77 s, Fremennik dungeon to Zanaris 159 s) | 236 s     | 29 %  |
| Turael reroll of a task with no spot (Greater Demons)                                             | 62 s      | 8 %   |
| Zanaris exit, staff, regear                                                                       | 15 s      | 2 %   |
| Restocks                                                                                          | 0 s       | 0 %   |

Slayer XP while fighting is 134k/h (ghosts) and 138k/h (cave crawlers), flicked. The run **failed** at 815 s: cave crawlers poison, the
combat flag stays on, and `leave-zanaris` (a walk, refused in combat) ended the plan after three tries. Over the whole run it made
18.8k Slayer XP, 83k per wall hour.

What the logs say about the earlier claims:

- "0 XP for an hour" (run `00-59-07`): the first step was a 96-tick walk toward the Zanaris bank, then the host suspended for five
  hours. `minutes:N` is read off the wall clock plus ticks, so the stop fired at once on resume. It was not slow code.
- Restocks were the cost before the flick (80 s per 8 bloodveld, `22-19-49` run: 21 swordfish per 8 kills). With the protection prayer
  flicked a task is one fight with no restock, so the restock is now rare. The account has 87 fish in its bank (swordfish 40, tuna 47),
  so food, not time, is what a restock trip is about.
- A bad task costs one Zanaris round trip (~100 s) plus the reroll (~60 s) plus an easy Turael task of 15-50 kills worth ~10k Slayer XP:
  rerolling is cheaper than dying and about as good as the average Chaeldar task, so skipping stays.

## 2. The method a strong player would use, and what is in reach

- **Master**: Chaeldar (combat 70+) for XP per kill; Vannaka is nearer everything but his list is worth less. Duradel needs Shilo
  Village. No skips and no points exist here, so the only skip is Turael's reroll.
- **Task choice**: the content has no cancel. Turael replaces any task that is **not** of his own kinds, and **cannot** replace one that is
  (`has_turael_task`, slayer_task.rs2); no other master replaces any held task. So a reroll is safe only if every kind he hands out is
  a task the bot can finish: dogs, which only a few plain monsters count (`slayer_category`: the East Ardougne guard dogs), have a spot.
  Monkeys used to be a known-unfightable kind (the live failure "plan requires a task with a spot", holding 40 Monkeys); they are now fought on Karamja (section 7), and `UNFIGHTABLE_KINDS` (lib/slayer/spots.ts) is empty: a kind with no spot goes there and ends a plan with `plan requires`.
- **Banks**: the bank of the spot (Canifis for the Tower, Seers for the Fremennik dungeon, Falador west for Taverley, Draynor, Edgeville,
  East Ardougne); Zanaris only when something is due there.
- **Gear, food, prayer**: flick the protection prayer of the monster's attack style (melee for most, magic for infernal mages, none for
  specters), eat sharks or swordfish at 50 %, wear the Slayer gear the task needs, the bot's own helm, shield and weapon otherwise.
- **Travel (the big lever not taken)**: every task ends with a walk to Zanaris of 80-160 s from a far spot. The walker already casts
  Lumbridge Teleport when the pack holds earth, air and law runes and it saves 40 ticks, but the bank holds no law runes (an Iron Man
  must craft them at the Law altar). A prep plan that crafts a few dozen law runes and a restock that carries three sets would cut
  the 29 % travel share by about half. Not built: it is a different plan, not a change of this one.

## 3. The code shape

Before: ~500 phases (a phase per monster x melee skill x flick x fight/finish/defend, per bank, per piece of gear, and a one-tick `wait`
phase per latch), 2.9k lines, 2.2k lines of tests.

After: about 30 phases, each for every task. What it needs from the engine is two small, general features (`lib/plan.ts`, tests in
`test/lib/plan.test.ts`, documented in `docs/plans.md`):

- **Computed params**: `phase(task, v => params, opts)`. The params are evaluated from the view at the selection that chose the phase,
  so `fight` reads the spot from `v.slayer`, the skill from the levels, the prayer from the attack style. Computed params are parsed by
  the task when the phase starts; the plan's start-up check and its lints treat the phase as `computed`.
- **Counts**: `Phase.counts(result, view) => string[]` bumps named counters when a run ends and `v.count(name)` reads them. This replaces
  the `wait` latch phases (`slayer-lost`, `slayer-lost-<monster>`, `slayer-fled`, `slayer-recovered`, `slayer-park`, the reroll counters):
  `lost`, `lost:<key>`, `fled`, `recovered`, `rested`, `parked:<key>`, `rerolled-lost:<key>`, `rerolled-parked:<key>` and `skipped:<key>` (a reroll for losses, for a park, for a slow task).

Files: `lib/slayer/spots.ts` (data: one row per task, plus the ways in and the gear), `lib/slayer/rules.ts` (what the view says: task,
supplies, spot, losses; one factory per spec), `lib/slayer/phases.ts` (the phases), the three plan files (a spec each).

Phases in order: `slayer-check`, `disembark`, `antidote`, `leave-cast`, `flee`, `walk-out`, `finish`, `settle`, `sail-home`, (`leave-zanaris`,
`wield-dramen`), (`altar`, `await-entry`, `pay-entry`), (`leave-ladder`, `rope`, `enter-ladder`),
`gear-coins`, `gear-buy`, `rest-lost`, `topup`, the Tower's five, `restock`, `sail-in`, `via`, the Dusty key's three, `regear`, `drink`,
`fight`, `fight-sparse`, `reroll`,
`gem-coins`, (`to-vannaka`), `slayer-gem`, `slayer-assign`.

### What each rule does, kept from before

- Iron Man: loot is the run's own kills (herbs from the monsters that carry them), gear comes from the default Slayer shop stock, no trade.
- No Wilderness: no spot is in it; the walker refuses a route that crosses it, and the `wilderness` guard ends the run.
- Death avoidance: a fight ends on the low-HP guard's `losing-fight`; `flee` runs to the bank (or the dungeon's ladder), the `finish`
  fight takes on what follows it (one kill, `FINISH_MAX_TICKS` at most, once per assignment and restock), `walk-out` walks off what
  still hits the bot after it, `rest-lost` rests to 90 % HP, `restock` refills, and only then is the task fought again. `finish` never
  runs in a ladder's dungeon: the way out there is a teleport (`leave-cast`) or the climb, under attack.
  A phase the engine refuses under attack (`settle` and the like) is disengaged by the plan runner (`lib/plan/escape.ts`), which
  then chooses again.
  A monster lost twice is rerolled (not a Turael kind). Everything is bounded by `fled`/`rested`/`recovered` counts against `lost`.
- Flick by attack style (`prayerParams` in `rules.ts`: the one place that names the prayers, so a flick of a set of prayers changes only
  that function); none for specters.
- Gear tasks: earmuffs (banshees), nose peg (specters), mirror shield (cockatrice, basilisks), leaf-bladed spear (turoth, kurask), bag of salt
  (rockslugs) are bought once; `regear` puts the bot's own kit back when the task needs none.
- Turael rerolls: `reroll` when the task has no spot the bot can fight, was parked (a fight that reached nothing) or lost twice; never
  with fewer than four fish.
- New: `settle` waits out a combat flag with nothing to fight (poison), which killed the baseline run; `leave-zanaris` walks with `flee`.

### What was deleted

The per-bank, per-skill, per-flick, per-gear phase families; the latch waits; the `train` policy option (`lowest` was never used); the
`finish`/`defend` split; `predicates.ts`; most of the tests that enumerated phase names (they now assert what a state chooses and with
which params, and the spot tables against the content).

## 4. Setup rules (audit, 2026-12-21)

- **Style**: the fight trains `trainSkill(v)`: Attack to 99, then Strength, then Defence, and Strength once all three are 99. Strength is
  the Aggressive slash style, so a maxed account fights at the most damage with no special case (a skill below 99 still trains its own style).
- **Dragonfire shield**: a dragon task wears it when the pack holds it (`wear` of the fight; the one-handed sword leaves the slot free, and
  `regear` puts the kite shield back only when the slot holds the bot's own kit). It is not in any shop; the plan never fetches it.
- **Offensive prayers**: the protection and Ultimate Strength (Prayer 31) flick together (`PRAYER_SET_FLICK` in `lib/slayer/rules.ts` is the switch).
- **Island spots**: Karamja (monkeys, lesser demons) is section 7; the guard dogs (East Ardougne, outdoors) work.
- **Long walks**: the Fremennik dungeon spots have a `via` (the cave mouth), a repeatable step, as one combat walk from Zanaris ran over its
  budget and failed the fight run once.

## 5. A/B (w5, same save: conductor4's Taverley ghost task, Slayer 71, 30 game-minutes)

|               | old plan                                   | new plan                                                     |
| ------------- | ------------------------------------------ | ------------------------------------------------------------ |
| ended         | failed at 27 min (combat flag at Chaeldar) | done, 30 min                                                 |
| Slayer XP     | 18,775                                     | 71,860 (ghosts, crawling hands, basilisks, pyrefiends begun) |
| Slayer XP/h   | 41.5k                                      | 143.7k                                                       |
| kills         | 81                                         | 176                                                          |
| restock trips | 0                                          | 0 (the Mirror shield, 5,000 coins, was bought once)          |
| food          | 15 swordfish                               | none net (the flick)                                         |
| deaths        | none                                       | none                                                         |

The new plan's time went to: fights 20.5 min (68 %), Chaeldar round trips 7 min (basilisk to Zanaris 3 min), the rest to walks.
The old figure is a failed run; the gain is mostly that the new plan keeps going.

## 6. Safety checks the tests hold

- Every kind in Turael's table has a spot in Chaeldar's plan; every task of hers without a spot is not a Turael kind.
- A spot's NPC is one the task counts (`slayer_category`), its floors match `combat_req.enum` and `slayer_req.enum`, its Slayer gear is in
  the shop at the content price.
- Computed params parse against the task's schema in each state of a table of states.
- A plan has fewer than 40 phases.

## 7. Islands: spots across the water (Karamja: monkeys, lesser demons)

No walk takes a ship (learnings/ships.md), so an island spot is a `SlayerSpot.isle` (lib/slayer/spots.ts `Isle`: a box that says which tiles are on it, a fare and two
boat `Leg`s). Four phases make the crossing, `disembark` (the gangplank, first of all: nothing else is done on a deck), `sail-in` (the talk with the
sailor, once the spot's fish and fare are in the pack), `via` (a tile to walk on to: Karamja's walk from Musa Point is longer than one combat walk) and `sail-home`
(the customs officer, whenever the island has nothing left to fight: the task is done or is not an island one, the fish ran under the spot's minimum, a fight
was lost). `outside(v)` is false on the island, so nothing there tries a walk to a bank (it ends `no-path`), and `flee` runs to the quay instead.

- No bank on Karamja: the restock at Draynor carries the fares there and back (60 coins, `isleFare`: 30 once on the island), a spot is `ready` only when the pack
  or the bank holds them, and the food is carried (`take`/`min` of the spot).
- Monkeys (Turael's kind, so every plan fights them): the three spawns by the volcano's road (2873-2877, 3148-3154 and (2879,3161)), area radius 22; the
  Brimhaven ones and the zoo are not used. Wiki's jungle spawn east of Tai Bwo (2893-2909, 3077-3084) has 3 of its 6 monkeys in the Shaikahan's cage (unreachable).
- Lesser demons (Chaeldar 9, Vannaka): the dungeon under the volcano through the `volcano_entrance` connector, which the walker plans; level 82, 79 HP, floor
  combat 90 (three on the bot without the protection prayer took 50 HP in half a minute).

## 8. Brimhaven Dungeon spots (fire giants, greater demons)

Chaeldar's fire giants and greater demons have spots in the Brimhaven Dungeon (`BRIMHAVEN_SPOTS`). They are island spots of section 7 (`isle: BRIMHAVEN_ISLE`, the
Ardougne dock to the island's town and quay, 30 coins a leg) that also carry a `ladder` (the dungeon), so the boat is shared: `sail-in`, `disembark`, `sail-home`
and the fare checks (`isleFare`, `roundTripFare`, the restock's coins, `foodTake`'s fare slot) are the same code. What differs, and so stays on the `Ladder`: a `fee`
(Saniboch's 875 coins, paid on every entry, and the entry resets it), an `axe` need (the vines), an `altar` (a Prayer refill on the mainland before sailing) and
`fightBack`. The entry's phases are `altar`, `pay-entry`, `enter-ladder` and `await-entry` (the entrance teleports after a delay, so the payment is not asked twice);
`entryCoins` is the fee plus `isleFare`. The island's box is the surface only (the dungeon is the ladder's `inside`) and Karamja's box starts east of it, so a bot
on the quay is on exactly one island. An assignment makes at most `MAX_ENTRIES` paid entries, and the bank must hold the fee, the fares and `ENTRY_COIN_RESERVE`, else the task is rerolled.

### One rule for "something is still on the bot"

`attackerNear` (rules.ts) is the single predicate that `finish` (via `finishable`), `settle` and `mustFlee` read: the task's monster, the monsters a finished task
left on the bot (`leftover`, which also names the spot), or a ladder dungeon's hunters. `onMe` is its one test: an NPC attacking the bot (`PlanView.attackedBy`)
counts first, one merely near counts only within the reach (`HUNTER_REACH` for a dungeon's hunters, and then only while the combat flag is set). The `combat` task
has two params for what the fight does with them: `onlyAttackers` (a finished task's leftovers: fight what is on the bot and pick no next target) and `fightBack`
(a dungeon's strays, wild dogs: fight an attacker that is not the target, then go on with the target).
