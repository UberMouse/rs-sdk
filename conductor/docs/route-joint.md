# Joint route to max: one optimisation over all skills

Status: model, 2026-12-22. No bot was run for this document; the live rates in it come from other agents' runs. Units are **ticks**; gh = 9,000 ticks. It extends `route-342k.md` and uses its M / T columns. The solver is `solve2.py` (with `sens.py`, `s2.py` for the variants) in the session scratchpad, `route-math/`; it is not in the repo.

- **M**: measured rates where one exists (marked **M** or **M5** = conductor5 below), estimates (**E**) elsewhere.
- **T**: M plus route-342k's target rates where nothing is measured: Slayer 100k/gh, druid Herblore 100k/gh, a smaller food stock. T also lets druid kills carry some Ranged and Prayer.
- Every total is **clean ticks**: no failures, deaths, idle or relaunch gaps.

## Result

| Case                                                                                        | M           | T           |
| ------------------------------------------------------------------------------------------- | ----------- | ----------- |
| **With goutweed (main case)**                                                               | **380,076** | **345,129** |
| Without goutweed (fallback)                                                                 | 417,793     | 347,259     |
| Goutweed + Snape grass and dragon scales (composed from measured parts, never run together) | 364,321     | 332,467     |

- **342,000 is not beaten.** M is 38.1k over. T is 3.1k over, and T's Slayer rate is not measured.
- The target is real time. conductor5 ran about 11% over clean ticks outside one stall (route-342k): M with that overhead is 422k, T 383k. At 2.5% overhead the clean total must be 333.7k or less.
- route-342k's own columns, for comparison: M 491,125, T 387,265, R 332,826. R is not solved here.

## Measured inputs

| Input                                      | Value used                                                                                   | Source                                                                                                                                                                                                                                                                                       | Worth against the estimate it replaces                               |
| ------------------------------------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Runecraft: body altar, teleports both ways | 177.6 ticks and 4,500 XP a trip, 3 law a trip, 3,000 Mining                                  | M, c5rune, 16 trips (`wiki/skills/runecraft.md`, commit 42ec03f93 on branch `rc-faster`); conductor5, 107 trips with 23 essence (a scimitar in the pack): 176.4 ticks a trip, 24.4 XP a tick                                                                                                 | −18.2k against earth, setup and runes paid                           |
| Goutweed herbs                             | 40 ticks a herb, herb mix of 161 herbs                                                       | M, conductor4w7, 7 trips at 150-210 ms, and 42 ticks a herb over two trips at 400 ms (no catches; HP 99, combat 126). The plan asks for HP 85 and Defence 85                                                                                                                                 | −37.7k against druids                                                |
| Yew longbows with alchemy                  | 41.5 ticks a bow, adamant axe, Woodcutting 99                                                | M, conductor4w2, 100 bows                                                                                                                                                                                                                                                                    | the model had 39.5 before the alch and 5 for it; 38.5 and 3 measured |
| Entrana glass                              | 64.7 Crafting XP/tick (T: 70)                                                                | M, conductor4w2, 9 laps                                                                                                                                                                                                                                                                      | 0.9k worse than 71                                                   |
| Prayer at baby blues, no prayers           | 16.13 XP/tick (145k/gh), food trips included                                                 | M5, one run, 89-99                                                                                                                                                                                                                                                                           | −4.2k against 129k/gh                                                |
| conductor5 legs                            | see "Fixed block"                                                                            | M5                                                                                                                                                                                                                                                                                           | −5.8k (M)                                                            |
| Crafting while running                     | stringing and herb cleaning are free; 9 potions with their Snape grass 435 ticks against 481 | M, three trips each                                                                                                                                                                                                                                                                          | inside the yew, goutweed and potion rows                             |
| Slayer                                     | 77k/gh whole plan                                                                            | M, conductor4, Slayer 71-91. Later recordings: conductor4 86.6-92.6k/gh (71-99), conductor5 63k/gh (1-90, at 100 ms, where flicked swings slip; per monster in [slayer-rate.md](slayer-rate.md)). T's 100k/gh is not measured: models give 87-91k/gh without potions and 96-99k/gh with them | unchanged                                                            |

Woodcutting reaches 99 before the yews (willows burned first, then maples), so the yews are chopped at the level that was measured. Chopping them earlier would be slower: the adamant roll is 12-37/256 across levels (`trees.dbrow`).

## Fixed block

| Leg                                                             | M                                   | T                        | Basis                                                                                                                                          |
| --------------------------------------------------------------- | ----------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Opening, Thieving 99, fish and cook 99, Agility 99              | 33,240                              | 32,928                   | M5, with the melee-40 fix measured on conductor4w6; Thieving 99 inferred ([Leg corrections](#leg-corrections-2026-12-22))                      |
| XP quests and unlocks (route-342k rows 9-14, 16, 18, 19, 21-23) | 31,813                              | 31,813                   | M5, with the walk out of the Wilderness course (282); Imp Catcher at its clean run, 3,140                                                      |
| Death Plateau, Troll Stronghold, Eadgar's Ruse                  | 7,935, **about 14,000 as recorded** | 7,935                    | Eadgar's Ruse alone took 10,550 (conductor4w1, 200 ms) and 12,299 (conductor4w3, 100 ms) in clean runs; Troll Stronghold has no clean full run |
| Food stock                                                      | 4,866                               | 1,000                    | M5 / E                                                                                                                                         |
| Plague City (for the Ardougne Teleport)                         | 2,500                               | 2,500                    | E                                                                                                                                              |
| Ranged 1-40 and the bow                                         | 2,560                               | 2,560                    | M5                                                                                                                                             |
| Magic to 66, natures, law and air visit                         | 2,064                               | 2,064                    | M5, M                                                                                                                                          |
| Dragon longsword, Dusty key                                     | 1,940                               | 1,940                    | M5                                                                                                                                             |
| Body talisman hunt, two air trips to Runecraft 20               | 2,300, **3,655 as recorded**        | 2,300                    | talisman 3,155 measured once (conductor4w7), air trips E                                                                                       |
| Axe and Firemaking to 30, Fletching to 40                       | 1,980                               | 1,980                    | M5, E                                                                                                                                          |
| Adamant axe errand, Entrana kit and pipe                        | 1,400                               | 1,400                    | E                                                                                                                                              |
| Two more Magic Guild visits (law price)                         | 1,200                               | 1,200                    | E                                                                                                                                              |
| Bulk vials and newts for T's druid loop                         | -                                   | (2,000 without goutweed) | E                                                                                                                                              |
| **Total**                                                       | **93,798**                          | **89,620**               |                                                                                                                                                |

conductor5 legs far over their estimates:

| Leg                        | Measured               | Estimate | Now                                             |
| -------------------------- | ---------------------- | -------- | ----------------------------------------------- |
| Imp Catcher                | 14,791 over three runs | 3,720    | bead stall fixed; the clean run (3,140) is used |
| melee-40                   | 2,954                  | 1,190    | fixed, 1,187 on conductor4w6                    |
| Priest in Peril            | 3,114                  | 1,800    | used as measured                                |
| Murder Mystery             | 2,069                  | 500      | failures; 1,093 without them used               |
| Fishing kit and first food | 3,387                  | 2,558    | route-342k's 2,870 / 2,558 used                 |
| Ranged prep                | 1,521                  | 995      | used as measured                                |

Under estimate on conductor5: food stock (4,866 against 9,000), nature runes (332 against 897), Dusty key (751 against 1,200), Dragon longsword (1,189 against 1,500).

## Leg corrections (2026-12-22)

Source: the fresh account c5fresh (50 ms ticks) against conductor5 (200 ms). Totals on this page include these; the solver was not rerun, because both rows sit in the fixed block and simply add.

| Route total: M, goutweed potions, Slayer 100k/gh                           | Ticks       | Basis                                                                                                                                                        |
| -------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Before                                                                     | 336,484     |                                                                                                                                                              |
| Walk out of the Wilderness course after Agility 99, missing from the route | +282        | measured at 200 ms, conductor5                                                                                                                               |
| thieving99 with pickpocket on the success message (7,148 → 6,050)          | −1,098      | inferred: about 1,200 successes a tick cheaper each (1ddb5a93b), plus about 100 for a fresh account's lower start level; no full leg has run on the new code |
| **Total**                                                                  | **335,668** | **6,332 under 342,000 (1.9% for all overhead)**                                                                                                              |
| Herblore at 18.7 XP a tick instead of 22.0                                 | +4,758      | provisional, until PotionReview's live run; 18.7 is PotionPlan's steady estimate                                                                             |
| **Total at 18.7**                                                          | **340,426** | **1,574 under 342,000 (0.5%)**                                                                                                                               |

### Checked against the recordings (2026-12-22): about 366k, not 335.7k

Every number the total leans on was compared with the runs (scripts: `.durable-state/claimdebt/`). The totals above do not survive it:

| Case                                                                   | Clean    | +2.5% overhead | +11% overhead |
| ---------------------------------------------------------------------- | -------- | -------------- | ------------- |
| Low: Slayer 100k/gh, a better Eadgar's Ruse than any recorded          | 342k     | 350k           | 379k          |
| **Likely: Slayer 86.6k/gh, the measured quest rows, some Slayer food** | **366k** | **375k**       | **406k**      |
| High: Slayer 70k/gh, slower potions and Prayer                         | 410k     | 420k           | 455k          |

- What moves it most: overhead (11% on conductor5; 2.5% has never been reached), the Slayer rate, the potion loop (its legs were measured apart).
- Savings under test and not in this table: Prayer from ghasts or Bone Yard bones, 3-tick gathering, the quest changes, the Taverley prison door.
- Unverified and under everything: XP 25x and Slayer XP 10x (`WorldConfig.ts:103-104`) are this repo's defaults. Read them on the real server before the record run.

The Herblore line: the block with potions is 44,527 − 17,567 = 26,960 ticks at 22.0 XP a tick, so at 18.7 it is 26,960 × 22.0 / 18.7 = 31,718, or +4,758.

The other legs c5fresh ran over keep their conductor5 rows, which were already measured at 200 ms: restless-ghost 869, priest-in-peril 3,114, jungle-potion 1,119, murder-mystery 1,093, agility-99 11,029, tools-food 2,870 (M) / 2,558 (T). crafting80 (6,322) and cs-shark (4,200) also stay: c5fresh's 8,026 and 4,051 are 50 ms runs, one each.

Not counted: a third essence trip in Priest in Peril. A pack with 25 free slots takes 50 essence in two trips, against 23-24 a trip in both runs, for about −600 (inferred, not built).

**200 against 400 ms:** the rows above are 200 ms or faster. [tick-transfer.md](tick-transfer.md) has one 100 against 400 ms pair, where Knight pickpocketing made 18% less XP a tick at 400 ms. TickTest's 200 against 400 ms result: **pending**, not priced here.

## Variable blocks

| Block                                                   | M goutweed  | M fallback  | T goutweed  | T fallback  | Basis                                      |
| ------------------------------------------------------- | ----------- | ----------- | ----------- | ----------- | ------------------------------------------ |
| Slayer, with Attack, Strength, Defence, HP              | 116,703     | 116,703     | 89,861      | 89,861      | M 77k/gh; T 100k/gh                        |
| Herblore: herbs, potions, druid loop                    | 44,527      | 83,644      | 47,405      | 57,424      | goutweed M, druids M 67k/gh, potion legs E |
| Runecraft, 221 body trips                               | 39,179      | 39,179      | 39,179      | 39,179      | M                                          |
| Prayer top-up, burying Slayer bones                     | 34,673      | 34,673      | 32,239      | 23,764      | M5, E                                      |
| Fletching and coins: willow, maple, 310-340 yews alched | 15,322      | 14,044      | 15,322      | 14,044      | yew M, maple E                             |
| Crafting: flax strings, Entrana glass                   | 14,556      | 14,435      | 13,753      | 13,618      | M5, M                                      |
| Iron ore and superheat (Smithing, Magic)                | 9,416       | 9,416       | 9,416       | 9,416       | M                                          |
| Firemaking and Woodcutting, willows                     | 6,804       | 6,804       | 6,804       | 6,804       | M5, E axe factor                           |
| Ranged on tasks, or at druids                           | 5,096       | 5,096       | 1,529       | 1,529       | E                                          |
| **Total**                                               | **286,278** | **323,995** | **255,509** | **255,639** |                                            |

- **Mining** reaches 99 without a block of its own: body essence gives 663k XP, the iron for superheating 518k, quests 23k, which is 1.20M against 998k. Iron comes first, so Mining 99 lands after about 153 of the 221 Runecraft trips.
- **Herbs.** With goutweed, 951 herbs (41 storeroom trips, 123 law, about 200 Swordfish, taken to be spare from the fishing legs), with Eye of newt potions on guam and irit and chocolate on harralander. The mix measured (guam 25%, marrentill 24%, ranarr 10%, harralander 9%, tarromin 8%, irit 7%) is close to the druid table.
- **Secondaries are the weak part.** Vials cost 7 ticks each (M, 170 per 24). About 100 chocolate dust come from two Gnome Stronghold shops that hold 5 dust and 5-8 bars each (priced at 32 ticks a potion, E).

## Law runes and coins

| Use                       | Law runes |
| ------------------------- | --------- |
| Body Runecraft, 221 trips | 663       |
| Goutweed, 3 a trip        | 140       |
| Slayer teleports          | 100 (E)   |

The route now banks more for the Slayer teleports than this budget: 200 law, with 1000 air, 150 earth and 80 water (`SLAYER_LAWS`, `SLAYER_RUNES` in `plans/lib/ironman.ts`). The totals here are not re-solved.

- The Magic Guild is the practical seller: stock 1,000 at 40 gp, one unit back every 300 ticks, price up 1% of base for each unit under stock, capped at six times base. About 900 law cost 166k gp in one visit, 117k in two, **90k in three** (used). Visits must be about 90,000 ticks apart.
- With water, air and fire runes that is about 113k gp. The rune pickaxe adds 32k.
- Coins are now the thing yews are cut for: 1 coin costs 0.06 ticks (it was 0.015), and free law runes would save 5.1k.

## Ordered route

1. Opening, Thieving 99 (+60k gp), fishing and cooking, Agility.
2. Druidic Ritual, Waterfall, Knight's Sword and the other XP quests. This puts Smithing past 71.
3. Flax to Crafting 46 and about 400 strings.
4. Adamantite ore from the castle chest, coal, smith the adamant axe. Willows chopped and burned to Firemaking 99.
5. Magic blast to 66. **Magic Guild visit 1**: natures and 300 law.
6. Early bows to Fletching 40, maples to 70, yews to 99, strung on the run and alched. This pays for the Dragon longsword and the rune pickaxe.
7. Entrana glass to Crafting 99.
8. Death Plateau, Troll Stronghold, Eadgar's Ruse (+275k Herblore).
9. Herblore by goutweed, cleaning and brewing on the run.
10. **Magic Guild visit 2** (about 90k ticks after the first). Slayer with Chaeldar, picking up herbs and burying bones. Final brew.
11. Prayer top-up at baby blues.
12. Iron ore, superheat to Smithing 99.
13. **Magic Guild visit 3**. Plague City, Body talisman, Runecraft. It is last because it needs two thirds of the law runes, and the stock has to come back.

The solver enforces totals, coins, strings, herb counts and the Fletching 55 and 70 gates. The level and quest order was checked by hand.

## Shadow prices (with goutweed)

| Unit                             | M           | T           |
| -------------------------------- | ----------- | ----------- |
| 1k Slayer XP                     | 106.2       | 79.3        |
| 1k Herblore XP                   | 70.6        | 70.6        |
| 1k Prayer XP                     | 62.0        | 62.0        |
| 1k Runecraft XP                  | 39.5        | 39.5        |
| 1k Smithing / Crafting XP        | 22.5 / 15.5 | 22.5 / 14.3 |
| 1k Firemaking / Ranged XP        | 6.9 / 5.2   | 6.9 / 2.0   |
| 1k Woodcutting, Magic, Mining XP | 0           | 0           |
| 1 herb                           | 37          | 37          |
| 1 coin                           | 0.06        | 0.06        |

## Gaps to 342,000, largest first

M with goutweed: 38.1k over clean, 46.4k over at 2.5% overhead. "Alone" means this item closes the gap with everything else as in M. The break-even rates in this table were solved before the [leg corrections](#leg-corrections-2026-12-22) (−816) and are slightly stricter than needed.

| #   | Gap (ticks at stake)                                        | Number it must reach                                                                                                                                                                                                                                                              | Being worked on                                                            |
| --- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 1   | **Execution overhead** (not in any total: +42k on M at 11%) | M cannot reach the target at any overhead. A plan that solves to C clean needs overhead under 342,000 / C − 1: 2.5% at 333.7k                                                                                                                                                     | Safety, Routes, FreshRun                                                   |
| 2   | **Slayer** (116.7k)                                         | **115.5k/gh** alone; 129k/gh with 2.5% overhead; **96k/gh** if Snape and scales also land. Without goutweed 224k/gh, which is out of reach. The flick fix (14.7 to 16.8 swings per 100 ticks, on main since bd9ff7635, not yet measured over a Slayer plan) models 86.8k = −13.2k | Slayer (100k judged reachable with no margin, no evidence for 125k), Flick |
| 3   | **Goutweed holding up** (37.7k if it fails)                 | 40 ticks a herb at 400 ms; 49 costs 8.6k. A walk that lands a tick late gets caught                                                                                                                                                                                               | Goutweed-review                                                            |
| 4   | **Opening and quests** (65.9k)                              | cannot close it alone without −59%. Every 10% is 6.6k                                                                                                                                                                                                                             | EarlyGame                                                                  |
| 5   | **Potions on the goutweed herbs** (−15.8k)                  | Snape grass potions at 55 ticks each and lantadyme with scales at 24, both composed from measured legs. Needed with Slayer 96k                                                                                                                                                    | measured: −17.6k, see Live results. No plan yet                            |
| 6   | **Prayer** (33.8k)                                          | cannot close it alone (all of it is 33.8k). 20 XP/tick saves 6.6k                                                                                                                                                                                                                 | measured: adults not worth it yet (Live results)                           |
| 7   | **Runecraft** (39.2k + 5.4k setup)                          | done; the computed floor, 171 ticks a trip, is −1.5k                                                                                                                                                                                                                              | Runecraft (finishing)                                                      |
| 8   | **Yews and coins** (14.2k)                                  | 341 bows from three Seers trees, after one 100-bow run. A steel axe is +5.3k                                                                                                                                                                                                      | YewGlass                                                                   |
| 9   | **Glass** (10.6k)                                           | 71 XP/tick is −0.9k; 45 is +4.6k                                                                                                                                                                                                                                                  | YewGlass                                                                   |
| 10  | **400 ms** (in no total)                                    | the knight pickpocket loop made 18% less XP a tick at 400 ms (`tick-transfer.md`, one run); on Thieving 99 alone that is about +1.3k                                                                                                                                              | nobody                                                                     |

The shortest route under the line on present evidence: **Slayer at 100k/gh plus the Snape and scale potions gives M 337.5k**; a Prayer rate of 20/tick on top gives 331.0k. All three are unproven, and 337.5k leaves 1.3% for overhead.

## Live results

### Potions on the goutweed herbs: PASS (2026-12-22, conductor4w1, instance 2, 200 ms ticks)

Snape grass and dragon scale potions save **17.6k ticks on M** (380,076 → 362,509; with Slayer at 100k/gh 353,234 → 335,668) and 14.4k on T (345,129 → 330,687), with the measured costs below put into `solve2.py` (the model's 55 and 24 ticks a potion gave 15.8k). The goutweed loop needs 481 herbs instead of 951. The legs were measured apart, not as one plan.

| Leg                                                                                                       | Measured                                                                                                                                  | Spread                                                                                |
| --------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Snape grass trip, Falador West bank to bank, 28 grass, the two spawns at (2907,3295) and (2906,3297)      | **23.1 ticks a grass** (walk out 125, 14 respawn waves of 31, walk back and deposit 113)                                                  | 4 trips: 644, 647, 647, 653 ticks                                                     |
| Blue dragon scale trip, Falador West through the Dusty-key gate, Falador Teleport out, anti-dragon shield | **22 ticks a scale** (walk in 289, 22 scales in 152, cast 4, bank 34; 5 scales each 38 ticks). Costs a law, 3 air and 1 water rune a trip | 2 full trips: 480, 482 ticks, without `pickup`'s wait below. Walk in 4 times: 278-293 |
| The same with Protect from Magic (Prayer 56) and no shield                                                | 20 scales in 152 ticks; Prayer 56 → 26 by then; HP 99 → 73, no food needed                                                                | 1 trip                                                                                |
| Brewing at the bank, 9 potions (withdraw, two item-on-item uses each, deposit)                            | **4.0 ticks a potion**; nothing on a walk (`wiki/skills/herblore.md`)                                                                     | 11 batches: 35-37 ticks                                                               |
| Grinding a scale                                                                                          | 1.1 ticks standing, free in the respawn waits                                                                                             | 2 batches of 9, 10 ticks each                                                         |
| Goutweed, 3 storeroom trips (2,607 ticks, 64 herbs)                                                       | 40.7 ticks a herb                                                                                                                         | 40.2, 40.6, 41.5                                                                      |
| XP, one potion of each kind cleaned and brewed live                                                       | 14,955, as the game data says (attack 625, super attack 2,500, prayer 2,187, fishing 2,812, energy 1,687, antifire 3,937, plus cleaning)  | 1 batch; 99 Prayer potions paid 2,187.5 each                                          |

So a Snape grass potion costs **34 ticks** (23 grass + 4 brewing + 7 vial) and an antifire potion **33**.

| Herb mix of 161 goutweed herbs, 40 ticks a herb | XP a herb | Ticks a herb, potions included | XP a tick |
| ----------------------------------------------- | --------- | ------------------------------ | --------- |
| Eye of newt and chocolate (the current set)     | 645       | 45.6                           | 14.2      |
| + Snape grass                                   | 1,020     | 50.9                           | 20.1      |
| + Snape grass and scales                        | 1,142     | 51.9                           | 22.0      |

The 64 herbs of this run give 623, 940 and 1,125 XP a herb (13.2, 18.1, 21.0 XP a tick): fewer irit and avantoe than the average.

- **Sensitivity (M saving):** goutweed at 42 ticks a herb 16.6k; both supplies at about 56 ticks a potion 15.0k; Snape only 14.5k; scales only 6.9k.
- **The shield is not on M's route** (it needs Dragon Slayer, so 32 quest points). Protect from Magic with Prayer 37 does the job. Fetching a shield instead is about 2.5k (route-342k row 30, model).
- **Left on the table:** the walker goes out to the grass the long way (125 ticks, 105-113 back over the crumbling wall), and stands about 40 ticks at the dungeon door (2889,9830) on the way to the scales. The third grass spawn (2917,3274), inside the Crafting Guild, is slower than the two outside when nobody else picks (one blade a respawn), but worth its detour when others do: `goutweed-potions` goes on to it after a poor trip, with a Brown apron (2026-12-23: 27 blades in 799 ticks from the spawns outside, both of those held by other players).
- **For a plan:** grass is `pickup` with area (2907,3296) radius 3 and 28 `Snape grass`, then `bank`. Scales are `pickup` with area (2906,9803) radius 9 and `ignoreAttackers`, which walks in by itself, then `teleport` falador. The scale plan needs a Prayer switch (no task turns one on), and `pickup` ends only once the fight settles: it held the bot 84 ticks in the dragon room. A bot that started a trip at 54 HP with 4 food died there when `teleport` refused to start in combat (main fixed that in f69fa28cb, not rerun here).

### Slayer's herbs against stolen ones (recordings of c5time5 and conductor5, 2026-12-22/23)

Slayer drops from the same herb table as Sanfew's swap, so a herb picked up is one goutweed herb less. Measured: 147 herbs, 34 Limpwurt
root drops and 10 White berries over 1.81M Slayer XP (about 81, 19 and 5.5 for 1 to 99); the drop tables times the kills give 146.5 herbs. A full pack
left 117 of the 200 drops lying. A pickup costs 2 to 5 ticks. goutweed-potions stole 718 herbs in 38 trips, **32.6 ticks a herb**, not 40.7.

Herblore 81 to 99 (684k XP, after Eadgar's Ruse), one model over the savings, since they share herbs: 1,330 XP a herb, 32.6 ticks to
steal it and 15.0 for its vial, second ingredient and brewing. No run has played it.

| With                                                                   | Herbs brewed | Of them stolen | Ticks                                       |
| ---------------------------------------------------------------------- | ------------ | -------------- | ------------------------------------------- |
| Goutweed alone                                                         | 514          | 514            | 24.5k                                       |
| White berries (one Wilderness trip)                                    | 473          | 473            | 23.35k                                      |
| Serum 207 of the tarromin                                              | 449          | 449            | 22.05k                                      |
| **Herblore 110k XP short, Slayer, then its drops** (the route's order) | 487          | 418            | 21.65k                                      |
| Berries and serum                                                      | 416          | 416            | 21.3k                                       |
| **All of them**                                                        | 416          | 347            | **19.6k** (19.2k to 20.2k on the XP a herb) |

- The split order is worth about 1.7k beside the other two, not the 2.8k it has alone: the serum takes the tarromin the roots would, and
  the berry trip covers the cadantine. The serum's 300 ticks of errands and its 70 Ashes are assumed. Herbs from part 5's ghasts are not counted.
- Slayer before all of Herblore gets the same drops but fights without Super attack (0.75k to 1.25k, calculator).
- Assumes 85% of the drops are picked up, which needs the fight to make room in a full pack; at half, all of them take 20.4k.
- The roots go into Super strength, brewed at the restocks of the block (`strength-kit`, lib/slayer/phases.ts) on 16 Kwuarm that part 7
  leaves banked. Nearly all come from cockatrices, so the gain is up to when that task falls: c5time5 had 20 of 21 roots before
  24.8k of its 30.5k potion-fight ticks, conductor5 12 of 13 before 2.4k of 44.7k. At ~1,000 ticks a dose and ~200 saved a
  potion that is about 1.6k ticks on the first and 0.2k on the second (model, no run); more if every task drinks them.
- When Herblore stops matters little as long as what is left covers the drops, so it stops late (`SLAYER_HERB_XP`, plans/goutweed-potions-slayer.ts).
- Super strength cannot be made before Slayer: nothing earlier in the route gathers Limpwurt roots.

### Prayer: adult blue dragons and Slayer bones (conductor4w6, instance 2, 200 ms, 2026-12-22)

| Question                                    | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A. Adult blue dragons for the Prayer top-up | **DEAD with today's `combat` task** (13.6 XP/tick before banking). With a drop wait added it is **not a PASS**: 17.4 XP/tick with banking, or about **+4.2k** ticks saved with the hides (bars: 20 XP/tick or 6,000). Not worth building ahead of the other gaps. This left out what the hides alch for: 303 make 101 bodies at 5,616 gp, about 567k gp (server data, computed 2026-12-23), so it is worth a new look if coins run short. |
| B. Bury every Slayer bone                   | **DEAD.** A regular bone costs 7.7 ticks and is worth 7.0. The model's −6.6k is at most −3.3k if every bury were free, and about +0.4k (a loss) when a target is always waiting.                                                                                                                                                                                                                                                          |

**Setup chosen for A.** Taverley Dungeon adults (3 spawns, 2900,9800), Dusty key. The Ogre Enclave (Watchtower) and the one dragon in the Heroes' Guild mine need unlocks the route does not have. Account as at step 11: Att/Str/Def/HP 99, Ranged 99, Prayer 83, Magic 66. Dragon longsword (aggressive), anti-dragon shield, mithril body and legs, Protect from Melee + Ultimate Strength flicked, sharks, Falador Teleport to Falador West. The shield needs QP 32 and the start of Dragon Slayer (2,500 ticks, modelled, not run).

**A, fight only (no banking), about 1,560 ticks a run**

| Method                                                                           | Prayer XP/tick, each run | Pooled             |
| -------------------------------------------------------------------------------- | ------------------------ | ------------------ |
| `combat` task, `buryBones`, hides looted                                         | 14.10, 15.06             |                    |
| `combat`, amulet of power and Incredible Reflexes added                          | 13.77, 11.43             | 13.6 over all four |
| Scratch script: wait for the drop, bury, then attack; hides looted               | 20.90, 19.74             |                    |
| Same with amulet of power: hides looted, then left                               | 17.42, 16.26             | 18.6 over all four |
| Ranged from a safespot (Magic shortbow, steel arrows), scratch script, 600 ticks | 6.0                      |                    |

- **1,800 XP a bone is confirmed live.** 1,750 Crafting XP a hide is from `leather.dbrow` (blue body 210.0 x 25 for 3 hides); no hide was tanned or sewn here.
- The `combat` task buried 10-13 bones of 15-17 dragons: the drop shows a few ticks after the death and the next fight has begun.
- The first two `combat` runs had conductor4w1 in the room; the other `combat` runs did not and were no faster.
- Ranged was not tuned. The safespot works (1 damage in 600 ticks), but dragons wander out of bow range; with steel arrows and ~100 ticks a kill the ceiling is about 18 XP/tick.
- Food: 0.46 shark a kill. No deaths. One early ranged trial stopped at 19 HP on a rock "safespot" that was not one.

**A with banking (composed: measured fight rate + a measured trip of 335 ticks; no single run held both).** Trip: teleport 13, bank 27, walk back 295. On foot the round trip is about 540. A pack is 24 free slots (key and three rune stacks).

| Case                            | XP/tick | Ticks for the 559k XP top-up (baby blues: 34.7k) |
| ------------------------------- | ------- | ------------------------------------------------ |
| Hides left, 52 kills a trip     | 17.4    | 32.1k                                            |
| Hides banked, 16 kills a trip   | 15.9    | 35.2k                                            |
| Hides banked, `combat` as it is | 11.8    | 47.4k                                            |

Combined saving with hides, drop wait added: glass not blown +8.4k (311 hides = 544k Crafting XP at 64.7 XP/tick), tanning and sewing −1.2k (model), shield errand −2.5k (model), dragons −0.5k = **+4.2k**. Over the four runs' spread it is −1k to +6.3k. With `combat` as it is: −8k.

**B. Slayer bones**

- **Cost of one bone: 7.7 ticks** (hill giants, `buryBones` on and off, two runs each way of ~1,550 ticks: 52 and 54 kills against 72 and 72). Targets were always free, so this is the worst case. In conductor4's recordings a baby blue bone took a median 8 ticks from pickup to the next attack.
- **Worth:** a regular bone is 112.5 XP, 7.0 ticks of baby-blue top-up. Big (375), babydragon (750) and dragon (1,800) bones pay well and the plans already bury them.
- **How many:** conductor4's Slayer recordings (907k Slayer XP) have about 475 kills of monsters whose regular bones were left (cockatrices, hellhounds, basilisks, crawling hands, dwarves, bloodveld, cows, bears, ice warriors), 53k Prayer XP. The drop-table figure of +122k did not show: rockslugs, jellies, cave crawlers, Kalphite workers and demons drop no bones. The mix is conductor4's, not a pure Chaeldar list.
- No Chaeldar task was run; the hill-giant pair isolates the cost.

**To build A** (not recommended at +4.2k):

1. `combat`: after a kill, when `buryBones` or `loot` is set, wait for that kill's drop (a few ticks at adults) before picking the next target. This may also help any other spot with a slow death.
2. A plan: area (2901,9801) radius 12, `target` "Blue dragon", `shield` "Anti-dragon shield", `flick` Protect from Melee with Ultimate Strength, `loot` Dragonhide, `eatBelow` 0.6, `respawnWaitTicks` 150; restock below 3 sharks; Dusty key kept.
3. Leave the room by teleport. `teleport` refuses while a dragon is on the bot, so cast from a tile more than 7 from all three spawns, such as (2905,9794).
4. A Cook's Assistant-style QP leg to 32, the Guildmaster, Oziach and Duke Horacio shield errand, and a tanning (Al Kharid) and sewing leg.

## Ideas not yet run

Savings are M, modelled.

| Idea                                                                                                                                                                                                                                                            | Saving                                                                                   | Cheapest live test                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Snape grass and dragon scale potions inside the goutweed loop** (ranarr, avantoe, lantadyme): fewer herbs for the same XP                                                                                                                                     | −15.8k                                                                                   | 3,000 ticks of goutweed plus one grass trip and one scale trip from a post-Eadgar save: ticks per potion, XP per herb |
| **Adult blue dragons for the Prayer top-up, hides made into bodies** (route-342k row 10): one action pays Prayer, Crafting and replaces most of the glass. 303 kills = 545k Prayer and 530k Crafting. The top-up would move before the glass, after Crafting 71 | about −9k at 20 Prayer XP/tick (range 0 to −16k), after QP 32 for the shield and tanning | run: not a pass (Live results)                                                                                        |
| **Bury every Slayer bone** (drop tables give 232k Prayer XP over the block, 110k is counted)                                                                                                                                                                    | −6.6k                                                                                    | run: dead (Live results)                                                                                              |
| **Keep Slayer alchables and alch them on the run** (black, lesser, greater demons and fire giants drop rune and mithril armour)                                                                                                                                 | −0.6k per 10k gp; 60k gp would be −3.8k (the amount is a guess)                          | no bot: price the drops in conductor4's recorded tasks                                                                |
| **Superheat each iron ore at the rocks**, in the wait for the next one                                                                                                                                                                                          | about −2k                                                                                | 300 ticks at the Khazard rocks with natures, with and without the casts: ores per tick                                |

## Slayer and Herblore together

The master walks its list in order and each allowed row rolls 1/weight (`slayer_task.rs2:13-41`), so early rows are far more common than weights suggest.

| Chaeldar at Slayer 75 | Chance | Slayer XP/tick | After crediting herbs, bones, natures, coins |
| --------------------- | ------ | -------------- | -------------------------------------------- |
| Blue dragons          | 7.0%   | 9.0            | 27.5 (assumes 750 XP baby bones buried)      |
| Aberrant specters     | 0.9%   | 11.4           | 25.9                                         |
| Cockatrices           | 3.1%   | 13.1           | 19.3                                         |
| Trolls                | 7.1%   | 11.1           | 15.9                                         |
| Turoths               | 1.0%   | 11.3           | 15.5                                         |
| Basilisks             | 6.1%   | 11.2           | 13.7                                         |
| Fire giants           | 8.6%   | 7.6            | 9.3                                          |
| Hellhounds            | 7.9%   | 7.2            | 7.5                                          |
| Rockslugs             | 0.7%   | 4.0            | 4.0                                          |

- A herb is priced at 42 ticks in this table. Kill times are those in `yield.ts`; the rest use 1.235 damage per tick. A test bot has since killed fire giants in 94 ticks and hellhounds in 86.
- Chaeldar averages 8.75 XP/tick against Vannaka's 7.64. The specter task is about 1% at either master, so it cannot be planned for.
- The block yields about 130 herbs, about 5k ticks of goutweed: pick them up, but don't choose tasks for them.

## Tried and dropped

| Idea                                 | Why                                                                                                                                                                                                 |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Law altar Runecraft as the way to 99 | 19.2 XP/tick against body's 25.3 (about 310 ticks and 5,937 XP a trip, measured, c5quest2 2026-12-23). It is used to make the Laws of the body trips, +23 a trip at 2.8 ticks a Law, not for its XP |
| Nature, chaos, cosmic Runecraft      | their talismans are rare drops only                                                                                                                                                                 |
| Battlestaves                         | 10 staves in stock across two shops, about 100 ticks each to restock; orbs need cosmic runes that no practical shop sells                                                                           |
| Bought arrowheads                    | stock is 400-600 and price climbs; normal logs are the limit, so the solver used none even with free assembly                                                                                       |
| Arrows from iron bars                | about 83 XP/tick, below willows, for the same reason                                                                                                                                                |
| Iron darts                           | saves 0.8-1.5k before paying for Tourist Trap, whose ticks are unmeasured                                                                                                                           |
| Magic longbows                       | log roll of 6-18/256 and a 400-tick respawn                                                                                                                                                         |
| Cannon                               | 750k gp                                                                                                                                                                                             |

## What a skeptic would attack

- **No route has been run end to end.** The blocks come from different accounts, saves and tick lengths (100-210 ms), and several from one run.
- **M's Slayer rate is out of date (2026-12-21, after b52acae2b).** conductor4 made 86.6k/gh over all its recorded ticks (Slayer 71-97), and the model in [slayer-rate.md](slayer-rate.md) gives about 94k/gh with the flick fix and 100k/gh with super potions. At 100k/gh the Slayer row falls from 116.7k to 89.9k ticks, which puts M near 353k. With the Snape and scale potions as measured (Live results) M is 335.7k, 6.3k under the line before any overhead; conductor5 ran about 11% over its clean ticks, so the paper margin is not a forecast. That is modelled: the potion gain is one pair of hellhound runs, no whole plan has run on the new code, and nothing below Slayer 71 is recorded. Nothing found supports 115.5k/gh, so Slayer alone does not beat 342,000; it needs the Snape and scale potions as well. M's tables are not re-solved yet.
- **Slayer's 77k/gh is from conductor4 at combat 99.** Here the melee 99s are not finished when Slayer starts, which makes it slower; the flick fix and potions make it faster. Neither is in M.
- **T is not a forecast.** Its 100k/gh Slayer and druid rates are wishes, and its 3.9k gap rests on them.
- **Goutweed's XP per herb assumes every guam, irit and harralander gets its potion.** The chocolate supply is priced, not run; at 60 ticks a potion M loses 2.8k. Guards that punish one late tick have not met 400 ms or network jitter.
- **Coins rest on 341 yew bows** from three shared trees, and on nobody else buying Magic Guild law runes. Iron Man rules allow the price ramp, but other buyers raise it.
- **Plague City (2,500), the talisman hunt and the air trips are estimates**; Plague City at double costs 2.5k.
- **Free actions** (stringing, cleaning, brewing and alching while running) were measured at 100-200 ms. A missed action at 400 ms or a level-up that stops a run is not priced.
