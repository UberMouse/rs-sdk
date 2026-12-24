# Slayer plans: the method and the code that serves it

For `plans/slayer-chaeldar.ts` and the Vannaka and Turael plans, which share its code.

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
  specters), eat the strongest food held (`foodOf()`, `lib/food.ts`;
  kebabs last) at 50 %, wear the Slayer gear the task needs, the bot's own helm, shield and weapon otherwise.
- **Travel**: law runes (crafted at the Law altar or bought, `lib/slayer/runes.ts`, `plans/slayer-supplies.ts`) let the
  walker teleport out of a far spot instead of walking to Zanaris.

## 3. The code shape

About 50 phases at most (a test holds 54), each for every task. It rests on two features of the plan layer
(`docs/plans.md`):

- **Computed params**: `phase(task, v => params, opts)`. The params are evaluated from the view at the selection that chose the phase,
  so `fight` reads the spot from `v.slayer`, the skill from the levels, the prayer from the attack style. Computed params are parsed by
  the task when the phase starts; the plan's start-up check and its lints treat the phase as `computed`.
- **Counts**: `Phase.counts(result, view) => string[]` bumps named counters when a run ends and `v.count(name)` reads them. This replaces
  the `wait` latch phases (`slayer-lost`, `slayer-lost-<monster>`, `slayer-fled`, `slayer-recovered`, `slayer-park`, the reroll counters):
  `lost`, `lost:<key>`, `fled`, `recovered`, `rested`, `parked:<key>`, `rerolled-lost:<key>`, `rerolled-parked:<key>` and `skipped:<key>` (a reroll for losses, for a park, for a slow task).

Files: `lib/slayer/spots.ts` (data: one row per task, plus the ways in and the gear), `lib/slayer/rules.ts` (what the view says: task,
supplies, spot, losses; one factory per spec), `lib/slayer/phases.ts` (the phases), `lib/slayer/{coverage,food-floor,potions,runes,yield}.ts`, `lib/slayer.ts`, the
three plan files (a spec each).

### What each rule does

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
- Turael rerolls: `reroll` when the task has no spot the bot can fight, was parked (a fight that reached nothing), was lost twice or
  is too slow (`skipSlow`, `lib/slayer/yield.ts`); never with fewer than four fish.
- `settle` waits out a combat flag with nothing to fight (poison); `leave-zanaris` walks with `flee`.

## 4. Setup rules

- **Style**: the fight trains `trainSkill(v)`: Attack to 60 (`WEAPON_ATTACK`), then Strength to 99, then Attack, then Defence, and
  Strength once all three are 99. Strength is
  the Aggressive slash style, so a maxed account fights at the most damage with no special case (a skill below 99 still trains its own style).
- **Dragonfire shield**: a dragon task wears it when the pack holds it (`wear` of the fight; the one-handed sword leaves the slot free, and
  `regear` puts the kite shield back only when the slot holds the bot's own kit). It is not in any shop; a spot that needs it carries it from the bank (`lib/slayer/spots.ts`).
- **Offensive prayers**: the protection and Ultimate Strength (Prayer 31) flick together (`PRAYER_SET_FLICK` in `lib/slayer/rules.ts` is the switch).
- **Island spots**: Karamja (monkeys, lesser demons) is section 7; the guard dogs (East Ardougne, outdoors) work.
- **Long walks**: the Fremennik dungeon spots have a `via` (the cave mouth), a repeatable step, as one combat walk from Zanaris ran over its
  budget and failed the fight run once.

## 6. Safety checks the tests hold

- Every kind in Turael's table has a spot in Chaeldar's plan; every task of hers without a spot is not a Turael kind.
- A spot's NPC is one the task counts (`slayer_category`), its floors match `combat_req.enum` and `slayer_req.enum`, its Slayer gear is in
  the shop at the content price.
- Computed params parse against the task's schema in each state of a table of states.
- A plan has at most 54 phases.

## 7. Islands: spots across the water (Karamja: monkeys, lesser demons)

No walk takes a ship (learnings/ships.md), so an island spot is a `SlayerSpot.isle` (lib/slayer/spots.ts `Isle`: a box that says which tiles are on it, a fare and two
boat `Leg`s). Four phases make the crossing, `disembark` (the gangplank, first of all: nothing else is done on a deck), `sail-in` (the talk with the
sailor, once the spot's fish and fare are in the pack), `via` (a tile to walk on to: Karamja's walk from Musa Point is longer than one combat walk) and `sail-home`
(the customs officer, whenever the island has nothing left to fight: the task is done or is not an island one, the fish ran under the spot's minimum, a fight
was lost). `outside(v)` is false on the island, so nothing there tries a walk to a bank (it ends `no-path`), and `flee` runs to the quay instead.

- No bank on Karamja: the restock at Draynor carries the fares there and back (60 coins, `isleFare`: 30 once on the island), a spot is `ready` only when the pack
  or the bank holds them, and the food is carried (`take`/`min` of the spot).
- Monkeys (Turael's kind, so every plan fights them): the three spawns by the volcano's road (2873-2877, 3148-3154 and (2879,3161)), area radius 22; the
  Brimhaven ones are not used. The Ardougne Zoo pen is a second spot, shot from outside with a bow. Wiki's jungle spawn east of Tai Bwo (2893-2909, 3077-3084) has 3 of its 6 monkeys in the Shaikahan's cage (unreachable).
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
