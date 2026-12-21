# Joint route to max: one optimisation over all skills

Status: model, 2026-12-22. No bot was run for this document; the live rates in it come from other agents' runs. Units are **ticks**; gh = 9,000 ticks. It extends `route-342k.md` and uses its M / T columns. The solver is `solve2.py` (with `sens.py`, `s2.py` for the variants) in the session scratchpad, `route-math/`; it is not in the repo.

- **M**: measured rates where one exists (marked **M** or **M5** = conductor5 below), estimates (**E**) elsewhere.
- **T**: M plus route-342k's target rates where nothing is measured: Slayer 100k/gh, druid Herblore 100k/gh, a smaller food stock. T also lets druid kills carry some Ranged and Prayer.
- Every total is **clean ticks**: no failures, deaths, idle or relaunch gaps.

## Result

| Case                                   | M           | T           |
| -------------------------------------- | ----------- | ----------- |
| **With goutweed (main case)**          | **380,892** | **345,945** |
| Without goutweed (fallback)            | 418,609     | 348,075     |
| Goutweed + Snape grass and dragon scales (composed from measured parts, never run together) | 365,137 | 333,283 |

- **342,000 is not beaten.** M is 38.9k over. T is 3.9k over, and T's Slayer rate is not measured.
- The target is real time. conductor5 ran about 11% over clean ticks outside one stall (route-342k): M with that overhead is 423k, T 384k. At 2.5% overhead the clean total must be 333.7k or less.
- route-342k's own columns, for comparison: M 491,941, T 388,081, R 333,642. R is not solved here.

## Measured inputs

| Input | Value used | Source | Worth against the estimate it replaces |
| --- | --- | --- | --- |
| Runecraft: body altar, teleports both ways | 177.6 ticks and 4,500 XP a trip, 3 law a trip, 3,000 Mining | M, c5rune, 16 trips (`wiki/skills/runecraft.md`, commit 42ec03f93 on branch `rc-faster`) | −18.2k against earth, setup and runes paid |
| Goutweed herbs | 40 ticks a herb, herb mix of 161 herbs | M, conductor4w7, 7 trips at 150-210 ms, and 42 ticks a herb over two trips at 400 ms (no catches; HP 99, combat 126). The plan asks for HP 85 and Defence 85 | −37.7k against druids |
| Yew longbows with alchemy | 41.5 ticks a bow, adamant axe, Woodcutting 99 | M, conductor4w2, 100 bows | the model had 39.5 before the alch and 5 for it; 38.5 and 3 measured |
| Entrana glass | 64.7 Crafting XP/tick (T: 70) | M, conductor4w2, 9 laps | 0.9k worse than 71 |
| Prayer at baby blues, no prayers | 16.13 XP/tick (145k/gh), food trips included | M5, one run, 89-99 | −4.2k against 129k/gh |
| conductor5 legs | see "Fixed block" | M5 | −5.8k (M) |
| Crafting while running | stringing and herb cleaning are free; 9 potions with their Snape grass 435 ticks against 481 | M, three trips each | inside the yew, goutweed and potion rows |
| Slayer | 77k/gh whole plan | M, conductor4, Slayer 71-91 | unchanged |

Woodcutting reaches 99 before the yews (willows burned first, then maples), so the yews are chopped at the level that was measured. Chopping them earlier would be slower: the adamant roll is 12-37/256 across levels (`trees.dbrow`).

## Fixed block

| Leg | M | T | Basis |
| --- | --- | --- | --- |
| Opening, Thieving 99, fish and cook 99, Agility 99 | 34,338 | 34,026 | M5, with the melee-40 fix measured on conductor4w6 |
| XP quests and unlocks (route-342k rows 9-14, 16, 18, 19, 21-23) | 31,531 | 31,531 | M5; Imp Catcher at its clean run, 3,140 |
| Death Plateau, Troll Stronghold, Eadgar's Ruse | 7,935 | 7,935 | 2,285 M, the rest E |
| Food stock | 4,866 | 1,000 | M5 / E |
| Plague City (for the Ardougne Teleport) | 2,500 | 2,500 | E |
| Ranged 1-40 and the bow | 2,560 | 2,560 | M5 |
| Magic to 66, natures, law and air visit | 2,064 | 2,064 | M5, M |
| Dragon longsword, Dusty key | 1,940 | 1,940 | M5 |
| Body talisman hunt, two air trips to Runecraft 20 | 2,300 | 2,300 | E |
| Axe and Firemaking to 30, Fletching to 40 | 1,980 | 1,980 | M5, E |
| Adamant axe errand, Entrana kit and pipe | 1,400 | 1,400 | E |
| Two more Magic Guild visits (law price) | 1,200 | 1,200 | E |
| Bulk vials and newts for T's druid loop | - | (2,000 without goutweed) | E |
| **Total** | **94,614** | **90,436** | |

conductor5 legs far over their estimates:

| Leg | Measured | Estimate | Now |
| --- | --- | --- | --- |
| Imp Catcher | 14,791 over three runs | 3,720 | bead stall fixed; the clean run (3,140) is used |
| melee-40 | 2,954 | 1,190 | fixed, 1,187 on conductor4w6 |
| Priest in Peril | 3,114 | 1,800 | used as measured |
| Murder Mystery | 2,069 | 500 | failures; 1,093 without them used |
| Fishing kit and first food | 3,387 | 2,558 | route-342k's 2,870 / 2,558 used |
| Ranged prep | 1,521 | 995 | used as measured |

Under estimate on conductor5: food stock (4,866 against 9,000), nature runes (332 against 897), Dusty key (751 against 1,200), Dragon longsword (1,189 against 1,500).

## Variable blocks

| Block | M goutweed | M fallback | T goutweed | T fallback | Basis |
| --- | --- | --- | --- | --- | --- |
| Slayer, with Attack, Strength, Defence, HP | 116,703 | 116,703 | 89,861 | 89,861 | M 77k/gh; T 100k/gh |
| Herblore: herbs, potions, druid loop | 44,527 | 83,644 | 47,405 | 57,424 | goutweed M, druids M 67k/gh, potion legs E |
| Runecraft, 221 body trips | 39,179 | 39,179 | 39,179 | 39,179 | M |
| Prayer top-up, burying Slayer bones | 34,673 | 34,673 | 32,239 | 23,764 | M5, E |
| Fletching and coins: willow, maple, 310-340 yews alched | 15,322 | 14,044 | 15,322 | 14,044 | yew M, maple E |
| Crafting: flax strings, Entrana glass | 14,556 | 14,435 | 13,753 | 13,618 | M5, M |
| Iron ore and superheat (Smithing, Magic) | 9,416 | 9,416 | 9,416 | 9,416 | M |
| Firemaking and Woodcutting, willows | 6,804 | 6,804 | 6,804 | 6,804 | M5, E axe factor |
| Ranged on tasks, or at druids | 5,096 | 5,096 | 1,529 | 1,529 | E |
| **Total** | **286,278** | **323,995** | **255,509** | **255,639** | |

- **Mining** reaches 99 without a block of its own: body essence gives 663k XP, the iron for superheating 518k, quests 23k, which is 1.20M against 998k. Iron comes first, so Mining 99 lands after about 153 of the 221 Runecraft trips.
- **Herbs.** With goutweed, 951 herbs (41 storeroom trips, 123 law, about 200 Swordfish, taken to be spare from the fishing legs), with Eye of newt potions on guam and irit and chocolate on harralander. The mix measured (guam 25%, marrentill 24%, ranarr 10%, harralander 9%, tarromin 8%, irit 7%) is close to the druid table.
- **Secondaries are the weak part.** Vials cost 7 ticks each (M, 170 per 24). About 100 chocolate dust come from two Gnome Stronghold shops that hold 5 dust and 5-8 bars each (priced at 32 ticks a potion, E).

## Law runes and coins

| Use | Law runes |
| --- | --- |
| Body Runecraft, 221 trips | 663 |
| Goutweed, 3 a trip | 140 |
| Slayer teleports | 100 (E) |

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

| Unit | M | T |
| --- | --- | --- |
| 1k Slayer XP | 106.2 | 79.3 |
| 1k Herblore XP | 70.6 | 70.6 |
| 1k Prayer XP | 62.0 | 62.0 |
| 1k Runecraft XP | 39.5 | 39.5 |
| 1k Smithing / Crafting XP | 22.5 / 15.5 | 22.5 / 14.3 |
| 1k Firemaking / Ranged XP | 6.9 / 5.2 | 6.9 / 2.0 |
| 1k Woodcutting, Magic, Mining XP | 0 | 0 |
| 1 herb | 37 | 37 |
| 1 coin | 0.06 | 0.06 |

## Gaps to 342,000, largest first

M with goutweed: 38.9k over clean, 47.2k over at 2.5% overhead. "Alone" means this item closes the 38.9k with everything else as in M.

| # | Gap (ticks at stake) | Number it must reach | Being worked on |
| --- | --- | --- | --- |
| 1 | **Execution overhead** (not in any total: +42k on M at 11%) | M cannot reach the target at any overhead. A plan that solves to C clean needs overhead under 342,000 / C − 1: 2.5% at 333.7k | Safety, Routes, FreshRun |
| 2 | **Slayer** (116.7k) | **115.5k/gh** alone; 129k/gh with 2.5% overhead; **96k/gh** if Snape and scales also land. Without goutweed 224k/gh, which is out of reach. The flick fix (14.7 to 16.8 swings per 100 ticks, on main since bd9ff7635, not yet measured over a Slayer plan) models 86.8k = −13.2k | Slayer (100k judged reachable with no margin, no evidence for 125k), Flick |
| 3 | **Goutweed holding up** (37.7k if it fails) | 40 ticks a herb at 400 ms; 49 costs 8.6k. A walk that lands a tick late gets caught | Goutweed-review |
| 4 | **Opening and quests** (65.9k) | cannot close it alone without −59%. Every 10% is 6.6k | EarlyGame |
| 5 | **Potions on the goutweed herbs** (−15.8k) | Snape grass potions at 55 ticks each and lantadyme with scales at 24, both composed from measured legs. Needed with Slayer 96k | nobody is wiring them into goutweed; Herblore ran scales from a banked stock |
| 6 | **Prayer** (33.8k) | cannot close it alone (all of it is 33.8k). 20 XP/tick saves 6.6k | nobody |
| 7 | **Runecraft** (39.2k + 5.4k setup) | done; the computed floor, 171 ticks a trip, is −1.5k | Runecraft (finishing) |
| 8 | **Yews and coins** (14.2k) | 341 bows from three Seers trees, after one 100-bow run. A steel axe is +5.3k | YewGlass |
| 9 | **Glass** (10.6k) | 71 XP/tick is −0.9k; 45 is +4.6k | YewGlass |
| 10 | **400 ms** (in no total) | the knight pickpocket loop made 18% less XP a tick at 400 ms (`tick-transfer.md`, one run); on Thieving 99 alone that is about +1.3k | nobody |

The shortest route under the line on present evidence: **Slayer at 100k/gh plus the Snape and scale potions gives M 338.3k**; a Prayer rate of 20/tick on top gives 331.8k. All three are unproven, and 338.3k leaves 1.1% for overhead.

## Ideas not yet run

Savings are M, modelled.

| Idea | Saving | Cheapest live test |
| --- | --- | --- |
| **Snape grass and dragon scale potions inside the goutweed loop** (ranarr, avantoe, lantadyme): fewer herbs for the same XP | −15.8k | 3,000 ticks of goutweed plus one grass trip and one scale trip from a post-Eadgar save: ticks per potion, XP per herb |
| **Adult blue dragons for the Prayer top-up, hides made into bodies** (route-342k row 10): one action pays Prayer, Crafting and replaces most of the glass. 303 kills = 545k Prayer and 530k Crafting. The top-up would move before the glass, after Crafting 71 | about −9k at 20 Prayer XP/tick (range 0 to −16k), after QP 32 for the shield and tanning | 1,500 ticks at the adults with a shield, melee 99: kills, food, ticks per kill |
| **Bury every Slayer bone** (drop tables give 232k Prayer XP over the block, 110k is counted) | −6.6k | one Chaeldar task with burying: XP and ticks against the same task without |
| **Keep Slayer alchables and alch them on the run** (black, lesser, greater demons and fire giants drop rune and mithril armour) | −0.6k per 10k gp; 60k gp would be −3.8k (the amount is a guess) | no bot: price the drops in conductor4's recorded tasks |
| **Superheat each iron ore at the rocks**, in the wait for the next one | about −2k | 300 ticks at the Khazard rocks with natures, with and without the casts: ores per tick |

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

| Idea                                  | Why                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Law altar Runecraft                   | Entrana refuses pickaxes, so essence must be banked first: about 15.0-18.3 XP/tick against body's 25.3                                                                   |
| Nature, chaos, cosmic Runecraft       | their talismans are rare drops only                                                                                                                                      |
| Battlestaves                          | 10 staves in stock across two shops, about 100 ticks each to restock; orbs need cosmic runes that no practical shop sells                                                |
| Bought arrowheads                     | stock is 400-600 and price climbs; normal logs are the limit, so the solver used none even with free assembly                                                            |
| Arrows from iron bars                 | about 83 XP/tick, below willows, for the same reason                                                                                                                     |
| Iron darts                            | saves 0.8-1.5k before paying for Tourist Trap, whose ticks are unmeasured                                                                                                |
| Magic longbows                        | log roll of 6-18/256 and a 400-tick respawn                                                                                                                              |
| Cannon                                | 750k gp                                                                                                                                                                  |

## What a skeptic would attack

- **No route has been run end to end.** The blocks come from different accounts, saves and tick lengths (100-210 ms), and several from one run.
- **M's Slayer rate is out of date (2026-12-21, after b52acae2b).** conductor4 made 86.6k/gh over all its recorded ticks (Slayer 71-97), and the model in [slayer-rate.md](slayer-rate.md) gives about 94k/gh with the flick fix and 100k/gh with super potions. At 100k/gh the Slayer row falls from 116.7k to 89.9k ticks, which puts M near 354k. That is modelled: the potion gain is one pair of hellhound runs, no whole plan has run on the new code, and nothing below Slayer 71 is recorded. Nothing found supports 115.5k/gh, so Slayer alone does not beat 342,000; it needs the Snape and scale potions as well. M's tables are not re-solved yet.
- **Slayer's 77k/gh is from conductor4 at combat 99.** Here the melee 99s are not finished when Slayer starts, which makes it slower; the flick fix and potions make it faster. Neither is in M.
- **T is not a forecast.** Its 100k/gh Slayer and druid rates are wishes, and its 3.9k gap rests on them.
- **Goutweed's XP per herb assumes every guam, irit and harralander gets its potion.** The chocolate supply is priced, not run; at 60 ticks a potion M loses 2.8k. Guards that punish one late tick have not met 400 ms or network jitter.
- **Coins rest on 341 yew bows** from three shared trees, and on nobody else buying Magic Guild law runes. Iron Man rules allow the price ramp, but other buyers raise it.
- **Plague City (2,500), the talisman hunt and the air trips are estimates**; Plague City at double costs 2.5k.
- **Free actions** (stringing, cleaning, brewing and alching while running) were measured at 100-200 ms. A missed action at 400 ms or a level-up that stops a run is not priced.
