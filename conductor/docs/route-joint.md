# Joint route to max: one optimisation over all skills

Status: model, 2026-12-22. No bot was run for this document. Units are **ticks**; gh = 9,000 ticks. It extends `route-342k.md` and uses its M / T / R columns. The recipe table and solver were written to a session scratchpad (`joint-route/solve.py`, `slayer_mix.py`) and are not in the repo.

## Result (clean ticks, no failures or idle)

| Rate basis                           | route-342k | Old methods in this LP | New, no goutweed | New, with goutweed                                |
| ------------------------------------ | ---------- | ---------------------- | ---------------- | ------------------------------------------------- |
| M: measured rates for the big blocks | 491,941    | 470,277                | **440,134**      | **408,642**                                       |
| T: route-342k's target rates         | 388,081    | 390,992                | **365,495**      | 365,495 (356,562 with Snape grass and scale dust) |
| R: 342k route                        | 333,642    | not solved             | not solved       | not solved                                        |

- Compare new totals with the "old methods in this LP" column. That column checks the model: T is within 1% of route-342k. M is 21.7k lower, mainly because the LP lets Slayer herbs, bones and natures count in M, which route-342k allows only in T.
- "M" is not all measured. The new methods inside it (goutweed, Ranged on tasks) are models; yews and glass have since been run live (see "Live results").
- On T rates goutweed with newt and chocolate changes nothing: T already assumes the druid loop reaches 100k XP/gh (measured: 67k). **Goutweed is a second way to reach T's Herblore number, not a saving on top of it.**
- 342k is still not beaten on M or T.

## Changes, in the order they were added

| Change                                                                                        | M       | T       | Basis                                                                                               |
| --------------------------------------------------------------------------------------------- | ------- | ------- | --------------------------------------------------------------------------------------------------- |
| Fletching logs finish Woodcutting (no oaks phase); flax strings replace the arrow-shaft start | −2,486  | −2,486  | oaks 1,879 measured (conductor5 fm-wc-99); early bows model                                         |
| Yew longbows from Fletching 70, High Alchemy for coins, no knight-coins                       | −9,652  | −11,201 | model on server roll tables; the replaced legs are measured                                         |
| Adamant axe for all chopping                                                                  | −3,011  | −3,636  | model; 900 ticks charged for making it                                                              |
| Ranged on some Slayer tasks                                                                   | −408    | 0       | model                                                                                               |
| Stringing and brewing while running                                                           | −6,858  | −307    | zero added ticks is live (conductor4w2, 200 ms); the M saving assumes all 60 ticks per 9 potions go |
| Entrana glass orbs for Crafting 46-99                                                         | −7,729  | −7,866  | model at 70 XP/tick                                                                                 |
| Goutweed herbs, newt and chocolate secondaries                                                | −31,492 | 0       | model, live test running on conductor4w7                                                            |
| Snape grass and scale dust instead                                                            | −12,691 | −8,933  | model                                                                                               |

Steps depend on order. Removed from the finished set, yews cost 10.5k (M) or 12.8k (T), and glass 7.7k or 7.9k.

## Live results (conductor4w2, 200 ms, one run each, 2026-12-21)

- **Yew longbows and alchemy pass.** 100 bows at Seers with an adamant axe took 4,147 ticks, 41.5 a bow (pass: 45): chop 30.0, walk and bank 2.6, cut 3.6, alch 3.0, level-up boxes and stringing 2.0. That is 105.5 Woodcutting, 90.4 Fletching and 39.2 Magic XP/tick, and 768 coins a bow before the nature. Casting does not stop a path already clicked, so alchs made on the walk are free. Tested at Woodcutting 99; chopping is slower at the levels the route starts from.
- With a steel axe: 57.1 ticks per alched bow over 2,000 ticks, with 13 bows still held. Its chopping was luckier than the roll table; expect about 51 (model).
- **Entrana glass falls between pass and dead.** 64.7 Crafting XP/tick over laps 2-10 (pass 70, dead 45, flax 38.5), 224 ticks a lap. Interpolated, that saves about 6.9k ticks instead of 7.7k. Two of the ten seaweed spawns, (2803,3382) and (2804,3385), can't be reached, so a lap makes 8 orbs. Blowing on the run costs nothing, but a new walk click or a level-up cancels it. Tighter pickups and cooking would give about 71 XP/tick (model).
- The totals above have not been solved again with these numbers.

## Shadow prices (full set, no goutweed)

What one more unit would cost, or a free unit would save.

| Unit                             | M                          | T           |
| -------------------------------- | -------------------------- | ----------- |
| 1k Herblore XP                   | 123.7 (72.6 with goutweed) | 70.6        |
| 1k Slayer XP                     | 101.5                      | 79.0        |
| 1k Prayer XP                     | 69.9                       | 69.9        |
| 1k Runecraft XP                  | 65.7                       | 60.0        |
| 1k Smithing XP                   | 18.3                       | 18.3        |
| 1k Crafting XP                   | 14.3                       | 14.3        |
| 1k Fletching XP                  | 9.9                        | 9.9         |
| 1k Firemaking XP                 | 6.9                        | 6.9         |
| 1k Ranged XP                     | 5.2                        | 1.6         |
| 1k Woodcutting, Magic, Mining XP | 0 (surplus)                | 0 (surplus) |
| 1 herb                           | 74 (42 with goutweed)      | 41          |
| 1 iron ore (one bar)             | 10.4                       | 10.4        |
| 1 coin                           | 0.015 (knights: 0.086)     | 0.015       |

- Attack, Strength, Defence and Hitpoints come free with Slayer. Agility, Thieving, Fishing and Cooking are fixed legs with no alternative in the table.
- A nature rune is worth about 1.2 ticks (its shop price), so Slayer natures barely matter once yews pay for them.
- About 87% of the variable ticks in M are Slayer, Herblore, Runecraft and Prayer. More work on the gathering skills has little left to give.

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

- Priced at 42 ticks per herb (the goutweed case). Kill times are measured for the kinds in `yield.ts`; the rest use 1.235 damage per tick.
- Chaeldar averages 8.75 XP/tick against Vannaka's 7.64. The specter task is about 1% at either master, so it cannot be planned for.
- The block yields about 130 herbs. With goutweed they are worth 5.5k ticks, so picking them up still pays; choosing tasks for herbs does not.
- Off-task specters (about 60 ticks per herb, model) lose to goutweed (41, model) and to T-rate druids. They beat today's Taverley druids (78-87, measured).
- Burying every bone the table predicts would save a further 8.7k. It is not in the totals because the 110k bone XP used comes from route-342k.

## Tried and dropped

| Idea                                  | Why                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Law altar Runecraft                   | Entrana refuses pickaxes, so essence must be banked first: about 15.0-16.9 XP/tick, 18.3 with every aid, against earth's 15.7 measured and 17.4-18.0 with a rune pickaxe |
| Body, nature, chaos, cosmic Runecraft | body 14.7 XP/tick; the other talismans are rare drops only                                                                                                               |
| Battlestaves                          | 10 staves in stock across two shops, about 100 ticks each to restock; orbs need cosmic runes that no practical shop sells                                                |
| Bought arrowheads                     | the first units are cheap but stock is 400-600 and price climbs; the LP uses none even with free assembly, because normal logs are the limit                             |
| Arrows from iron bars                 | about 83 XP/tick, below willows, for the same reason                                                                                                                     |
| Iron darts                            | saves 0.8-1.5k before paying for Tourist Trap, whose ticks are unmeasured. Darts were not run live                                                                       |
| Magic longbows                        | log roll of 6-18/256 and a 400-tick respawn                                                                                                                              |
| Cannon                                | 750k gp                                                                                                                                                                  |

## What could still break the top changes

- **Yews.** One player needs 2-3 trees at 200-tick respawn; Seers has three 17-21 run ticks from the bank. Other players on the real server could take them. With a steel axe the plan still saves most of its value (+3.0k to +3.6k ticks).
- **Coins arrive later.** Knights paid before the Dragon longsword (100k gp). Now about 130-175 yews must be cut and alched first, using natures bought from the thieving coins.
- **Adamant axe.** Needs Smithing 71, so Knight's Sword must come before the Woodcutting block, and one adamantite ore (Ardougne castle chest, Thieving 72).
- **Glass.** 10 seaweed spawns and one player's loop of about 200-260 ticks. Another collector halves it. At 45 XP/tick the saving falls to about 2k; at flax speed it is nothing. It needs Crafting 46 and a pipe from the ground spawn at (2822,3355). No armour or weapons may be taken.
- **Goutweed.** At 49 ticks per herb instead of 41, M loses 7.8k of the saving and T gets nothing.
- **Free actions.** Measured at 200 ms, not 400. The walk must be long enough and the pack must have room.

## Ordered route

1. Opening, Thieving 99 (+60k gp), fishing and cooking, Agility: as route-342k.
2. Druidic Ritual, Waterfall, Knight's Sword and the other XP quests. This puts Smithing past 71.
3. Flax at the Gnome Stronghold to Crafting 46 and about 310-325 strings.
4. Adamantite ore from the castle chest, coal, smith the adamant axe.
5. Early bows on flax strings to Fletching 40, then maples from 55. Willows chopped and burned to Firemaking 99 (about 440).
6. magic-blast-giants (Magic past 66), then natures from the Magic Guild.
7. Yew longbows from Fletching 70 to 99, strung on the run and alched. This finishes Woodcutting and pays for the Dragon longsword and rune pickaxe.
8. Entrana glass to Crafting 99.
9. Death Plateau, Troll Stronghold, Eadgar's Ruse (+275k Herblore; opens goutweed).
10. Herblore to about 917k XP by goutweed, or druids if goutweed fails. Brew while running.
11. Slayer with Chaeldar, picking up herbs and burying bones; Ranged on some tasks (M) or at the druids (T). Final brew.
12. Prayer top-up at baby blues.
13. Earth runes with the rune pickaxe, iron ore, superheat to Smithing 99.

Step 3 to 8 order was checked by hand against the level, quest and coin gates. The LP itself only enforces totals, coins, strings and the Fletching 55 and 70 gates.

## Experiments for the top three

|       | Goutweed (running on conductor4w7)                                               | Yew longbows and alchemy                                                                                       | Entrana glass                                                                                                                     |
| ----- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Start | Eadgar's Ruse done, Herblore 84, storeroom key, food, vials and newts banked     | Woodcutting 99, Fletching 70+, Magic 55+, adamant axe, 110 bow strings, 110 natures, fire staff, at Seers bank | Crafting 46+, 13 empty buckets, nothing worn, at the Port Sarim monk                                                              |
| Plan  | storeroom trips, swap at Sanfew, clean and brew on the run, bank                 | chop the three yews at (2705,3459), (2705,3464), (2714,3459); cut; string on the bank walk; alch               | take the pipe at (2822,3355); loop seaweed, range (2844,3367), sand pit (2816,3341), furnace (2833,3351); blow orbs and drop them |
| Stop  | 9,000 ticks                                                                      | 100 bows alched or 6,000 ticks                                                                                 | 10 laps or 4,000 ticks                                                                                                            |
| Pass  | 49 ticks per herb or fewer, and 11.7 Herblore XP/tick or more including supplies | 45 ticks per bow or fewer, all-in                                                                              | 70 Crafting XP/tick or more                                                                                                       |
| Dead  | under 8.1 XP/tick (today's druid loop with free brewing)                         | over 80 ticks per bow (about half the saving gone)                                                             | under 45 XP/tick                                                                                                                  |
