# Where the ticks go on the Slayer plan (slayer-chaeldar, conductor4, 2026-12-21)

Read-only analysis of the logs and tick recordings; no code or knowledge-base file was changed. "Measured" means read from a
log or recording; "modelled" means arithmetic on measured parts and is marked as such. Tick = 200 ms in these runs
(`tick-rate` records); 9,000 ticks = 30 real minutes here, the doc uses "per 9,000 ticks" as the plan docs do.

## 0. Scope and method

- Window: the 8 plan-run files `conductor/runs/conductor4/2026-12-21T16-26-59-465Z` .. `T19-54-13-066Z-plan-slayer-chaeldar.ndjson`
  (game tick 153,589 -> 216,989, Slayer 71 -> 91, 431,790 Slayer XP from `phase-end.xpGained`). Earlier plan versions
  (2026-12-20 22:04-22:31 bloodveld/Defence plans, 2026-12-21 00:59 and 06:04/06:16 runs) used a different plan layout and are
  covered only in section 1.4.
- Phase ticks: `phase-start`/`phase-end` records of the plan logs (`ticks`, `status`). Fight internals: the per-run recordings
  `<phase run>.ticks.ndjson.gz` (states, commands, `combatEvents` with `damage_dealt`/`damage_taken`), decoded by replaying the
  delta encoding of `conductor/core/drivers/recording.ts`. Kills = jumps of the Slayer XP counter between states.
- The scratch scripts that produced every number are in
  `/tmp/claude-1000/s/952671678947/scratchpad/` (`runs.py`, `rec.py`, `fa.py`, `fb.py`, `kinds.py`, `wait.py`, `agg.py`); they may be
  cleared, the method above recreates them.
- Window totals: 63,400 wall ticks = 51,729 ticks inside phases + 11,671 ticks with no phase running (relaunch gaps). The plan's
  Slayer rate per 9,000 ticks is therefore **75.1k** counted inside phases only, **61.3k** over the wall-clock window.
  (The "~77k" quoted is the in-phase figure within noise.)

## 1. Tick split (all slayer-chaeldar runs in the window)

### 1.1 By activity (in-phase ticks, 51,729)

| Bucket                                                                                                      |             Ticks |            % | Source phases (run ids by start tick)                                                                                                                                                                          |
| ----------------------------------------------------------------------------------------------------------- | ----------------: | -----------: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fighting on task (fight / fight-sparse phases: first attack to the task's last kill, walks inside included) |            39,576 |         76.5 | 19 fight phases, section 2                                                                                                                                                                                     |
| Task assignment trips (Chaeldar: walk or teleport to Zanaris, talk)                                         |             3,724 |          7.2 | 15 `slayer-assign`, 167-564 each (167-191 with the Lumbridge Teleport, 294-564 without)                                                                                                                        |
| Task checks (enchanted gem, gem buy)                                                                        |               271 |          0.5 | `slayer-check` x10, `slayer-gem` x2                                                                                                                                                                            |
| Rerolls at Turael                                                                                           |             1,636 |          3.2 | 5 `reroll`: 334, 331, 336 (16-40), 321, 314 (19-16)                                                                                                                                                            |
| Travel to the spot and back: `via` 1,805, `sail-in` 598, `sail-home` 313, `disembark` 56                    |             2,772 |          5.4 | via 43-464 each; boats 65-210                                                                                                                                                                                  |
| Leave Zanaris                                                                                               |               462 |          0.9 | 17 x 25-54                                                                                                                                                                                                     |
| Restock/bank trips (restock 807+kit 79 less 38 counted in the next row)                                     |               848 |          1.6 | 6 `restock`: 280, 279, 95, 68 ...                                                                                                                                                                              |
| Gear shop (`gear-coins`, `gear-buy`)                                                                        |               237 |          0.5 | 16-26 and 16-40 only (Slayer-shop gear, done once)                                                                                                                                                             |
| Post-fight settle/finish/regear/wield-dramen                                                                |               621 |          1.2 | 25 per task (finish 8 + settle 17)                                                                                                                                                                             |
| Key/errand phases (Jailer, Velrak, cell, done)                                                              |                62 |          0.1 | 18-22 run                                                                                                                                                                                                      |
| **Failed phases**                                                                                           |         **1,520** |      **2.9** | `key-jailer` 880 (18-11 run: 622+130, 18-21: 128; "no free reachable Jailer"), `via` 326 (172,666 and 174,965: Troll Stronghold door, no path), `flee` 264 (214,593), `slayer-check` 50 (215,679: "in combat") |
| **Idle (no action) inside fights**                                                                          | included in fight |      see 2.3 | 5,795 ticks with no target, out of combat, not walking (spiders 2,020, monkeys 1,404, rockslugs 675, hellhounds 501, dwarves 385, rest 810)                                                                    |
| **Gaps: no run alive**                                                                                      |            11,671 | 18.4 of wall | 174,965 -> 184,880 = 9,915 (the Jailer/trolls fix), 198,897 -> 199,521 = 624, 204,164 -> 204,461 = 297, 188,148 -> 188,331 = 175, 157,490 -> 157,641 = 151, others 509                                         |

Of the 51,729 in-phase ticks, the part that is neither a fight nor a mandatory per-task trip is the reroll tax:
5 of 15 Chaeldar assignments were rerolled (trolls x2, bronze dragons, steel dragons, gargoyles; 33%). Their cost was
assign 1,035 + leave 135 + reroll 1,636 + the Turael tasks fought (dwarves 544, spiders 1,098, monkeys 1,130 + boat 330 + restock,
dwarves 579, spiders 1,516 = 4,867) = **~7,700 ticks (15% of in-phase ticks) for 12,270 Slayer XP (2.8% of all XP)**.

### 1.2 Per-task whole-cycle cost (fight ticks vs the rest, task-level grouping of phases)

Overhead = everything between the previous task's fight end and this task's fight end (assign, travel, restock, settle, failed
phases) that belongs to the task. Cycle xp/tick = task XP / (fight + overhead).

| Task (kills)                              | Run start tick |      XP | Fight ticks | Overhead | Fight xp/tick | Whole-task xp/tick |
| ----------------------------------------- | -------------: | ------: | ----------: | -------: | ------------: | -----------------: |
| Cockatrice (55)                           |        155,988 |  20,350 |       1,248 |      554 |          16.3 |               11.3 |
| Rockslugs (67)                            |        158,239 |  18,090 |       4,199 |      838 |           4.3 |                3.6 |
| Lesser demons (83)                        |        163,316 |  65,570 |       4,014 |      983 |          16.3 |               13.1 |
| Pyrefiends (56)                           |        172,880 |  25,200 |       1,699 |      522 |          14.8 |               11.3 |
| Cockatrice (60)                           |        185,539 |  22,200 |       1,420 |    1,030 |          15.6 |                9.1 |
| Black demons (85)                         |        188,439 | 133,450 |      10,428 |    1,234 |          12.8 |               11.4 |
| Lesser demons (84)                        |        200,055 |  66,360 |       4,082 |      550 |          16.3 |               14.3 |
| Baby blue dragons (82)                    |        208,192 |  41,000 |       4,020 |      350 |          10.2 |                9.4 |
| Cave crawlers (77)                        |        213,245 |  16,940 |       1,660 |    1,623 |          10.2 |                5.2 |
| Hellhounds (77, 6 done at the window end) |        215,984 |   6,960 |         925 |      302 |           7.5 |                5.7 |
| Turael: monkeys (40)                      |        154,198 |   2,400 |       1,176 |      673 |           2.0 |                1.3 |
| Turael: dwarves (22)                      |        168,040 |   3,520 |         544 |      581 |           6.5 |                3.1 |
| Turael: spiders (27)                      |        169,154 |   1,350 |       1,098 |      536 |           1.2 |                0.8 |
| Turael: monkeys (40)                      |        171,063 |   2,400 |       1,130 |      878 |           2.1 |                1.2 |
| Turael: dwarves (25)                      |        205,098 |   4,000 |         579 |      635 |           6.9 |                3.3 |
| Turael: spiders (40)                      |        206,345 |   2,000 |       1,516 |      655 |           1.3 |                0.9 |

(The cave-crawler and cockatrice overheads include a failed `via`/`flee`, the 18-11 cockatrice a restock; the black-demon overhead
includes 880 ticks of failed Jailer fights and the key chain 62.)

### 1.3 What a task costs before and after the fight (measured minimums)

- Assignment with the Lumbridge Teleport: 167-191 ticks (7 to cast, **108 to walk from the landing tile (3222,3219) to the shed
  door (3202,3169)**, 4 to enter, ~25 to walk to Chaeldar and talk; recording `2026-12-21T16-39-15-060Z-slayer-master.ticks`,
  positions 157,277-157,416), then 27 to leave Zanaris, 2 regear, 8 finish + 17 settle after the fight: **~230 ticks of fixed cost
  per task**, 15 assignments x 230 = 3,450 ticks (6.7%), not reducible by a lever listed below except the 108-tick walk.
- Rune supply broke at 19:00 (see lever L2): from the `slayer-chaeldar` run starting 2026-12-21T19-00-05 the pack held no Law/Air/
  Earth/Water runes (the 18-22 run still held 6/482/7), so every later assignment (262, 186, 312, 294, 516 ticks) and the two
  rerolls (321, 314; model with Falador Teleport: 187) were walked.

### 1.4 Earlier plan versions (not in the window)

`2026-12-20T22-04/22-11/22-19` (bloodveld Defence plan): 7, 8 and 12.5 minutes, 52.8k Slayer XP, ended in combat at the Canifis bank
twice and a death. `2026-12-21T00-59-07-745Z` ran 305 minutes with 0 XP: the phase `restock-zanaris-bank` (bank task) lasted
18,245,550 ms (~101,000 ticks at 180 ms, `tickMs` 180) before `reached 170 min` ended it; cause not visible in the plan log. `06-04`
and `06-16`: "plan requires a task with a spot or a Turael reroll" (blue dragons, hellhounds ... listed). These are failure/relaunch
costs of earlier plan layouts, not the present rate.

## 2. Fighting: per kind

### 2.1 Measured per kind (fight and fight-sparse phases, in-window; kills from Slayer XP jumps)

| Kind                  |               Kills | Fight ticks | Ticks/kill | Fight xp/tick | Slayer XP/kill | Swings/kill | Mean dmg/swing | 0-dmg swings | KIND_YIELD ticks/kill (xp/tick) |
| --------------------- | ------------------: | ----------: | ---------: | ------------: | -------------: | ----------: | -------------: | -----------: | ------------------------------- |
| Black demon           |                  85 |      10,428 |      122.7 |          12.8 |          1,570 |        18.2 |            8.2 |          40% | none                            |
| Lesser demon          |                 167 |       8,096 |       48.5 |          16.3 |            790 |         6.8 |            9.9 |          21% | 48 (16.5)                       |
| Cockatrice            |                 115 |       2,668 |       23.2 |          16.0 |            370 |         2.9 |           10.0 |          14% | 23 (16.1)                       |
| Baby blue dragon      |                  82 |       4,020 |       49.0 |          10.2 |            500 |         4.5 |            9.0 |          23% | none                            |
| Pyrefiend             |                  56 |       1,699 |       30.3 |          14.8 |            450 |         3.3 |           10.3 |           8% | 30 (15.0)                       |
| Rockslug              |                  67 |       4,199 |       62.7 |           4.3 |            270 |         6.2 |            4.6 |          11% | 63 (4.3)                        |
| Cave crawler          | 68 (+9 in `finish`) |       1,498 |       22.0 |          10.2 |            220 |         1.9 |            8.5 |          14% | none                            |
| Hellhound             |                   6 |         925 |      154.2 |           7.5 |          1,160 |        12.8 |            9.4 |          18% | none                            |
| Dwarf (Turael)        |                  47 |       1,123 |       23.9 |           6.7 |            160 |         1.6 |            8.8 |           4% | none                            |
| Monkey (Turael)       |                  80 |       2,306 |       28.8 |           2.1 |             60 |         0.9 |            4.5 |           3% | none                            |
| Giant spider (Turael) |                  67 |       2,614 |       39.0 |           1.3 |             50 |         1.1 |            4.1 |           5% | none                            |

- **Fight-only Slayer XP per tick, all fought kinds: 10.86** (429,810 XP / 39,576 ticks; 97.8k per 9,000 fight ticks).
  Chaeldar's kinds only (Turael tasks excluded): **12.35** (414,140 XP / 33,533 ticks).
- KIND_YIELD (`conductor/lib/slayer/yield.ts`) agrees with the measurement for the four kinds it has (ticks/kill within 1; its
  16.0/16.5/15.0/4.3 xp/tick are the same runs, re-measured here). Its `overhead` figures are not reproduced: the measured fixed cost
  with teleports is ~230 + via. Cockatrice 200 (measured 554 and 1,030 incl. failures and restock), lesser demons 320 (983 and
  550; boat in/out measured 83-153 in, 65-111 out), rockslugs 200 (838, via 464 on foot), pyrefiends 120 (522 incl. a failed via).
  No row exists for black demons (12.8), baby blue dragons (10.2), cave crawlers (10.2), hellhounds (7.5).
- Overhead per Karamja task (sail-in 83-210, disembark 7, via 56-59, sail-home 65-111, disembark 7): ~270-390.

### 2.2 In-fight efficiency: ticks per kill vs the ideal

Weapon: Dragon longsword, `attackrate=5` (`server/content/scripts/skill_combat/configs/melee/longswords.obj`, line 245), so the
swing interval is 5 ticks. Bot: Att/Str/Def 99, Protect from Melee + Ultimate Strength flicked, `fightBack` off.
The recordings show 11 flicked fights and 6 unflicked ones. Per kill, ticks split into: swing time at the ideal 5 ticks
("ideal5"), the extra ticks the swings actually took ("flick loss": swing gap minus 5, for swings less than 13 ticks apart),
everything between kill clusters (walk to next target, wait, loot, eat), and approach/first-hit/last-hit time.

| Kind             | Ticks/kill | Ideal5 | Flick loss | Between-kill | Approach+tail |
| ---------------- | ---------: | -----: | ---------: | -----------: | ------------: |
| Black demon      |      122.7 |   89.2 |       22.8 |          6.5 |           4.3 |
| Lesser demon     |       48.5 |   32.8 |       11.0 |          4.0 |           0.6 |
| Cockatrice       |       23.2 |   13.4 |        5.4 |          3.1 |           1.2 |
| Baby blue dragon |       49.0 |   17.7 |        6.1 |         21.9 |           3.3 |
| Pyrefiend        |       30.3 |   15.4 |        7.3 |          5.8 |           1.9 |
| Rockslug         |       62.7 |   25.7 |       15.9 |         20.1 |           0.9 |
| Cave crawler     |       22.0 |    7.4 |        3.3 |         10.1 |           1.2 |
| All fought kinds |       47.1 |   23.9 |        8.3 |         12.3 |           2.6 |

Ideal5 is 50.7% of fight ticks, flick loss 17.6%, between-kill 26.1%, approach/tail 5.6%.

**Finding 1: the flick makes a swing take 6 ticks, not 5 (measured).** Swing-to-swing gaps (consecutive `damage_dealt` ticks) in the
black-demon fight `2026-12-21T18-23-09-448Z-combat`: 6 ticks x 1,392, 9 x 90, 12 x 27, 5 x 3 (1,516 steady swings, 9,517 ticks for an
ideal of 7,580). Over all 11 flicked fights: 4,035 steady swings took 27,174 ticks (mean 6.73) against 20,175 at 5. Fights without
the flick show exactly the weapon speed: the Jailer fights (`18-11` and `18-22` runs, 25 gaps) and the hellhound run started 19:54
(`2026-12-21T19-54-58-454Z-combat`, 23 swings, 23 gaps of 5, no `togglePrayer` sent). Mechanism, from the same recording: a flick
(`togglePrayer` off/on every 3 ticks, `conductor/lib/prayer-flick.ts`, FLICK_PERIOD_TICKS = 3) is followed one tick later by
`combat.targetIndex = -1` in 7,231 of 8,970 observed flick ticks (81%) in the fights I decoded; the bot then re-sends `interactNpc`
("Attack Black Demon", 2,401 sends for 85 kills and 1,549 swings in that run) and the swing lands a tick late, or at the next
flick slot (gaps of 9 and 12 are multiples of 3). Cost: **6,962 ticks of the 39,576 fight ticks (17.6%)**.
This is the biggest single measured waste and it is not about the monsters.

**Fixed 2026-12-22 (section 6a).** Mechanism, from the server: every prayer button script runs `p_clearpendingaction`
(`skill_prayer/scripts/prayers/*.rs2`), which clears the player's interaction. The swing clock survives (`%action_delay` is a
`map_clock` deadline and `player_melee.rs2` re-arms `p_opnpc(2)` while it runs), so the loss was only the bot's re-click latency (it
saw the target gone a tick later, and its click landed a tick after that), not a reset of the swing. The flick now sends the attack
op after its clicks in the same tick.

**6a. A/B of the fix** (worker, Edgeville dungeon hill giants, Att/Str/Def 99, Dragon longsword, 1,500 ticks each, swings counted as
rising edges of the attack animation 390, which stays exactly 5 apart; the `damage_dealt` event ticks jitter by one and cannot time a swing):

| Variant                                   |               Ticks | Swings | Per 100 ticks | Gaps of 5 / 6   | Hits taken (NPC to bot) | Prayer points drained | Strength XP/tick |
| ----------------------------------------- | ------------------: | -----: | ------------: | --------------- | ----------------------- | --------------------: | ---------------: |
| No flick, Protect + Ultimate on           | 300 (out of points) |     45 |          15.0 | 34 / 3 of 43    | 0                       |                    95 |            151.5 |
| Old flick (every 3 ticks, no re-attack)   |               1,520 |    223 |         14.67 | 60 / 107 of 211 | 0 of 158                |                     0 |            138.6 |
| No prayers (the 5-tick ideal)             |               1,524 |    266 |         17.45 | 209 / 10 of 263 | 19 landed of 164, 52 HP |                     0 |            145.2 |
| New flick (re-attack in the flick's tick) |               1,516 |    255 |         16.82 | 196 / 4 of 252  | 0 of 153                |                     0 |            161.6 |

Gaps of 7 to 12 are between kills and similar across variants. XP per tick also moves with luck and with Ultimate Strength, so it
is a sanity check, not the measure; another player was hitting hill giants in the cave through the runs (events of
`other_player` to `npc`).

**Finding 2: search/walk/respawn is not the problem on the high-value kinds.** Ticks with no target, not in combat and not moving
(pure idle): black demons 49, lesser demons 14-55, cockatrice ~26, pyrefiends 22, cave crawlers 8: under 1% of their fight ticks.
Idle matters only on sparse Turael spots: giant spiders (spot (3097,9878) r8: 1,360 ticks with no spider in view, 2,020 idle in
2,614) and monkeys (788 with none in view, 1,404 idle in 2,306), and on rockslugs (435 ticks standing with a free slug in view
while the Bag of salt finisher/respawn runs: 10% of 4,199) and hellhounds (501 idle/walking; the second hellhound fight started
216,990 and is outside the window).
Walking to the next target costs 170-240 ticks per 5,000 on the good kinds (black demons 169 + 193 walking in intervals).

**Finding 3: eating and looting are negligible.** 34 eats in 39,576 fight ticks (21 of them cave crawlers, 9 hellhounds, 3 lesser
demons), 263 pickups: 49 loot ticks and 10 eat ticks fall in the between-kill intervals. Black demon: 0 eats, 51 pickups (coins,
air runes) at ~1-2 ticks each. Prayer flicking keeps damage taken near zero: 764 HP lost in 2,327 NPC swings in the 10,428-tick
black demon fight.

**Finding 4: accuracy.** 40% of swings at black demons and 21-23% at lesser demons and baby blue dragons do 0 damage; mean
damage per swing 8.2 at black demons (max seen 27) against HP 157 (19.2 swings per kill expected, 18.2 observed).
At 5 ticks the ceiling Slayer XP/tick is 10 x mean dmg / 5 = 16.4 (black demon), 19.8 (lesser demon), 20.0 (cockatrice),
20.6 (pyrefiend), 18.0 (baby blue dragon): the measured fight-only rates 12.8/16.3/16.0/14.8/10.2 sit at 78-82% of that for
kinds with no walking, 57% for baby blue dragons.

### 2.3 The 5% of fight ticks before and after

Approach (`pre`, first attack not yet landed) is 21-254 ticks per fight on spots that start away from the monsters (dragons 254,
Turael spiders/dwarves 184-207, black demons 347 after the Jailer/key walk, hellhounds 254 with a flee), `post` 5-23.

## 3. Ranked levers (per 9,000 in-phase ticks; baseline 75.1k Slayer XP per 9,000)

Conversion: ticks saved in the window x 9,000/51,729 = ticks saved per 9,000. Resulting rate = 75.1k x 51,729 / (51,729 - saved).
Savings are independent estimates; the cumulative line applies them together.

| #   | Lever                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |                                                                                                 Ticks saved in window | Per 9,000 | Rate alone | Status                                                                                                                 | Code area                                                                                                                                                                                                        |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------: | --------: | ---------: | ---------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | ~~Time the flick so it never clears the swing~~ Done differently: every prayer click clears the combat target, so the flick ends with the attack op on the NPC being fought in the same tick; swings back to 5 ticks (A/B on a worker, section 6a)                                                                                                                                                                                                                                                          |                                                                         6,962 (modelled as 100% of the measured loss) |     1,211 |      86.8k | fixed 2026-12-22, measured: steady swings 5 ticks in 78% of gaps against 28% before, swings per 100 ticks 14.7 to 16.8 | `conductor/lib/prayer-flick.ts` (`fightTarget`, the end of the guard's `run`)                                                                                                                                    |
| L2  | Keep the teleport runes in the pack across tasks and use the teleports available: measured no-rune excess 1,180 (assigns 684, `via` 496: rockslug 464 and cave-crawler 452 against 202/204/89 with Camelot Teleport); Lumbridge Teleport at a Karamja spot instead of the sail-home (111-118 x 3 tasks, ~330, modelled); the 108-tick walk from the Lumbridge landing tile to the shed door (route goes west to x=3144 and back; a direct route is ~30 ticks, not verified that one exists, ~700, modelled) |                                                                               2,210 (1,180 measured + 1,030 modelled) |       385 |      78.5k | part measured                                                                                                          | `conductor/lib/slayer/rules.ts` `TELEPORT_RUNES` and the restock (`conductor/lib/slayer/phases.ts`: runs out when a restock is not triggered by food); `conductor/lib/walk-graph.ts` / walker for the shed route |
| L3a | A dense Turael spot for spiders and monkeys (idle 1,360 + 788 ticks with nothing in view)                                                                                                                                                                                                                                                                                                                                                                                                                   |                                                                    2,148 (modelled: needs a spot that never runs dry) |       374 |      78.3k | spot data to find                                                                                                      | `conductor/lib/slayer/spots.ts` TURAEL_SPOTS (spiders, monkeys rows), wiki/world areas                                                                                                                           |
| L3b | Falador Teleport on every reroll (187 vs 321-336 measured; no runes in the pack at 19:16)                                                                                                                                                                                                                                                                                                                                                                                                                   |                                                                                       700 (modelled, 5 rerolls x 140) |       122 |      76.2k | modelled                                                                                                               | same as L2 (rune continuity)                                                                                                                                                                                     |
| L4  | Super attack and super strength potions on long fights (Herblore 93): max hit 26 -> ~31 and +~18% attack roll, ~+15% dmg/tick; the `combat` task has no potion support (grep: only cooking/herblore tasks mention potions)                                                                                                                                                                                                                                                                                  |                                                                 2,620 (modelled: 15% of the 20,080 ideal swing ticks) |       456 |      78.6k | modelled, +15% is an estimate                                                                                          | `conductor/tasks/combat.ts` (potion step), `conductor/lib/slayer/rules.ts` pack plan (2 free slots), boost decay timer unmeasured                                                                                |
| L5  | Fight more of the kinds currently rerolled: by dbrow weight (`slayer_tasks.dbrow`) 94 of 270 Chaeldar weight is not fought: abyssal 12, nechryael 12 (Slayer Tower floor 2), iron 12, steel 9, bronze 11 (dragonfire shield), gargoyles 11, dagannoths 11, elves 8, shadow warriors 8 (quest-gated) = 34.8%, matching 5 of 15 measured. Each rerolled assignment costs ~1,540 ticks for ~2.4k XP (1.6 xp/tick); fighting the 72% of them that are not quest-gated at ~12 xp/tick converts ~2,500 ticks      | 2,500 (modelled tick-equivalent, minus 28% quest-gated; dragon shield, Tower floor 2 and a crush weapon are unsolved) |       435 |      79.0k | modelled; trolls already fixed                                                                                         | `conductor/lib/slayer/spots.ts` (new spots), `conductor/plans/slayer-chaeldar.ts` header "Not fought" list                                                                                                       |
| L6  | Remaining failure phases (cave-crawler flee 264, slayer-check in combat 50)                                                                                                                                                                                                                                                                                                                                                                                                                                 |                                                                                                                   314 |        55 |      75.6k | measured                                                                                                               | `conductor/lib/slayer/phases.ts` flee/`slayer-check` guards                                                                                                                                                      |

Cumulative if every lever lands in full: 6,962 + 2,210 + 2,148 + 700 + 2,620 + 2,500 + 314 = 17,454 ticks, remaining 34,275,
**113k per 9,000**. For **100k** the plan needs 12,880 ticks saved (74% of the modelled total); L1 + L2 + L4 alone give 11,792
(~97k), L1 + L2 + L3 + L4 give 14,640 (~105k). For **125k** it needs 20,650 ticks saved, more than all the modelled levers
together (17,454) can save: 125k is not reachable by tuning this plan, only by raising damage per swing further than L4 assumes
(or a 4-tick weapon, which this revision lacks at this strength: `wiki/skills/attack.md`, a rune scimitar is ~equal to the
Dragon longsword on damage per tick) or by a different master/mix, neither measured.

Already landed since the window (do not count twice): the Jailer errand fix (key-jailer 880 failed ticks; the 18-22 run passes it
in 34), the Troll Stronghold door walker fix (via 326 failed), the trolls spot (commit 2026-12-21 19:05; 2 of the 5 rerolls),
`[slayer-skip]` for rockslugs (landed 18:54, 1.9% of assignments).

Smaller things seen: `slayer-check` is run 10 times at 18 ticks each (162 + 109 with the gem buy) and 24 `wield-dramen` /
`regear` phases of 2 ticks each (64) are noise; a 624-tick gap (198,897 -> 199,521) between the black demon task and the next
launch emptied the pack's runes (and Jail key) with no log of a bank trip: unexplained, it caused the L2 loss.

## 4. What is measured and what is not

Measured: all phase tick totals and per-task tables; swing gaps, flick-vs-no-flick gaps, 81% target clear after a toggle,
idle/walk/eat/loot counts; no-rune assign/via/reroll durations; the shed-walk length (108 ticks, 157,277-157,385).
Modelled: every "ticks saved" in section 3, the 15% damage boost from potions, 12 xp/tick for newly fought kinds, the shorter
shed route, Falador Teleport reroll length (187 is the author's figure; no run of the window used it), the wall-clock gap costs.
Not checked: whether retiming the flick leaves Protect from Melee up at every NPC hit (the prayer is up through every tick of a
flick in the data, so the protection is not what the retime changes, but the NPC attack ticks per kind were not mapped), and the
cause of the 305-minute `restock-zanaris-bank` phase in the 2026-12-21T00-59 run.
