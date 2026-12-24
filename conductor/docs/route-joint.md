# Route inputs: measured rates and live results

The numbers a route decision and several plans lean on (2026-12-22/23). What each leg of the route takes is in
[`route-342k.md`](route-342k.md). Units are **ticks**; gh = 9,000 ticks.

## Measured inputs

**M** = measured (**M5** = conductor5), **T** = a target rate nothing has measured, **E** = estimate.

| Input | Value | Source | Saved against the older estimate |
| --- | --- | --- | --- |
| Runecraft: body altar, teleports both ways | 177.6 ticks and 4,500 XP a trip, 3 law a trip, 3,000 Mining | M, c5rune, 16 trips (`wiki/skills/runecraft.md`, commit 42ec03f93 on branch `rc-faster`); conductor5, 107 trips with 23 essence (a scimitar in the pack): 176.4 ticks a trip, 24.4 XP a tick | −18.2k against earth, setup and runes paid |
| Goutweed herbs | 40 ticks a herb, herb mix of 161 herbs | M, conductor4w7, 7 trips at 150-210 ms, and 42 ticks a herb over two trips at 400 ms (no catches; HP 99, combat 126). The plan asks for HP 85 and Defence 85 | −37.7k against druids |
| Yew longbows with alchemy | 41.5 ticks a bow, adamant axe, Woodcutting 99 | M, conductor4w2, 100 bows | the model had 39.5 before the alch and 5 for it; 38.5 and 3 measured |
| Entrana glass | 64.7 Crafting XP/tick (T: 70) | M, conductor4w2, 9 laps | 0.9k worse than 71 |
| Prayer at baby blues, no prayers | 16.13 XP/tick (145k/gh), food trips included | M5, one run, 89-99 | −4.2k against 129k/gh |
| Crafting while running | stringing and herb cleaning are free; 9 potions with their Snape grass 435 ticks against 481 | M, three trips each | inside the yew, goutweed and potion rows |
| Slayer | 77k/gh whole plan | M, conductor4, Slayer 71-91. Later recordings: conductor4 86.6-92.6k/gh (71-99), conductor5 63k/gh (1-90, at 100 ms, where flicked swings slip; per monster in [slayer-rate.md](slayer-rate.md)). T's 100k/gh is not measured: models give 87-91k/gh without potions and 96-99k/gh with them | unchanged |

Woodcutting reaches 99 before the yews (willows burned first, then maples), so the yews are chopped at the level that was measured. Chopping them earlier would be slower: the adamant roll is 12-37/256 across levels (`trees.dbrow`).

## What a unit is worth in ticks (model, goutweed herbs)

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

## Live results

### Potions on the goutweed herbs: PASS (2026-12-22, conductor4w1, instance 2, 200 ms ticks)

Snape grass and dragon scale potions save **17.6k ticks on M** (380,076 → 362,509; with Slayer at 100k/gh 353,234 → 335,668) and 14.4k on T (345,129 → 330,687), with the measured costs below put into the route model of the time (its 55 and 24 ticks a potion gave 15.8k). The goutweed loop needs 481 herbs instead of 951. The legs were measured apart, not as one plan.

| Leg | Measured | Spread |
| --- | --- | --- |
| Snape grass trip, Falador West bank to bank, 28 grass, the two spawns at (2907,3295) and (2906,3297) | **23.1 ticks a grass** (walk out 125, 14 respawn waves of 31, walk back and deposit 113) | 4 trips: 644, 647, 647, 653 ticks |
| Blue dragon scale trip, Falador West through the Dusty-key gate, Falador Teleport out, anti-dragon shield | **22 ticks a scale** (walk in 289, 22 scales in 152, cast 4, bank 34; 5 scales each 38 ticks). Costs a law, 3 air and 1 water rune a trip | 2 full trips: 480, 482 ticks, without `pickup`'s wait below. Walk in 4 times: 278-293 |
| The same with Protect from Magic (Prayer 56) and no shield | 20 scales in 152 ticks; Prayer 56 → 26 by then; HP 99 → 73, no food needed | 1 trip |
| Brewing at the bank, 9 potions (withdraw, two item-on-item uses each, deposit) | **4.0 ticks a potion**; nothing on a walk (`wiki/skills/herblore.md`) | 11 batches: 35-37 ticks |
| Grinding a scale | 1.1 ticks standing, free in the respawn waits | 2 batches of 9, 10 ticks each |
| Goutweed, 3 storeroom trips (2,607 ticks, 64 herbs) | 40.7 ticks a herb | 40.2, 40.6, 41.5 |
| XP, one potion of each kind cleaned and brewed live | 14,955, as the game data says (attack 625, super attack 2,500, prayer 2,187, fishing 2,812, energy 1,687, antifire 3,937, plus cleaning) | 1 batch; 99 Prayer potions paid 2,187.5 each |

So a Snape grass potion costs **34 ticks** (23 grass + 4 brewing + 7 vial) and an antifire potion **33**.

| Herb mix of 161 goutweed herbs, 40 ticks a herb | XP a herb | Ticks a herb, potions included | XP a tick |
| --- | --- | --- | --- |
| Eye of newt and chocolate (the current set) | 645 | 45.6 | 14.2 |
| + Snape grass | 1,020 | 50.9 | 20.1 |
| + Snape grass and scales | 1,142 | 51.9 | 22.0 |

The 64 herbs of this run give 623, 940 and 1,125 XP a herb (13.2, 18.1, 21.0 XP a tick): fewer irit and avantoe than the average.

- **Sensitivity (M saving):** goutweed at 42 ticks a herb 16.6k; both supplies at about 56 ticks a potion 15.0k; Snape only 14.5k; scales only 6.9k.
- **The shield is not on M's route** (it needs Dragon Slayer, so 32 quest points). Protect from Magic with Prayer 37 does the job. Fetching a shield instead is about 2.5k (model).
- **Left on the table:** the walker goes out to the grass the long way (125 ticks, 105-113 back over the crumbling wall), and stands about 40 ticks at the dungeon door (2889,9830) on the way to the scales. The third grass spawn (2917,3274), inside the Crafting Guild, is slower than the two outside when nobody else picks (one blade a respawn), but worth its detour when others do: `goutweed-potions` goes on to it after a poor trip, with a Brown apron (2026-12-23: 27 blades in 799 ticks from the spawns outside, both of those held by other players).
- **For a plan:** grass is `pickup` with area (2907,3296) radius 3 and 28 `Snape grass`, then `bank`. Scales are `pickup` with area (2906,9803) radius 9 and `ignoreAttackers`, which walks in by itself, then `teleport` falador. The scale plan needs a Prayer switch (no task turns one on), and `pickup` ends only once the fight settles: it held the bot 84 ticks in the dragon room. A bot that started a trip at 54 HP with 4 food died there when `teleport` refused to start in combat (main fixed that in f69fa28cb, not rerun here).

### Slayer's herbs against stolen ones (recordings of c5time5 and conductor5, 2026-12-22/23)

Slayer drops from the same herb table as Sanfew's swap, so a herb picked up is one goutweed herb less. Measured: 147 herbs, 34 Limpwurt
root drops and 10 White berries over 1.81M Slayer XP (about 81, 19 and 5.5 for 1 to 99); the drop tables times the kills give 146.5 herbs. A full pack
left 117 of the 200 drops lying. A pickup costs 2 to 5 ticks. goutweed-potions stole 718 herbs in 38 trips, **32.6 ticks a herb**, not 40.7.

Herblore 81 to 99 (684k XP, after Eadgar's Ruse), one model over the savings, since they share herbs: 1,330 XP a herb, 32.6 ticks to
steal it and 15.0 for its vial, second ingredient and brewing. No run has played it. The rows with the Wilderness trip are the model's
alone: `goutweed-potions` no longer makes it, as a player killed the public bot on its first (2026-12-24). Dropped berries are brewed.

| With | Herbs brewed | Of them stolen | Ticks |
| --- | --- | --- | --- |
| Goutweed alone | 514 | 514 | 24.5k |
| White berries (one Wilderness trip) | 473 | 473 | 23.35k |
| Serum 207 of the tarromin | 449 | 449 | 22.05k |
| **Herblore 110k XP short, Slayer, then its drops** (the route's order) | 487 | 418 | 21.65k |
| Berries and serum | 416 | 416 | 21.3k |
| **All of them** | 416 | 347 | **19.6k** (19.2k to 20.2k on the XP a herb) |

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

| Question | Verdict |
| --- | --- |
| A. Adult blue dragons for the Prayer top-up | **DEAD with today's `combat` task** (13.6 XP/tick before banking). With a drop wait added it is **not a PASS**: 17.4 XP/tick with banking, or about **+4.2k** ticks saved with the hides (bars: 20 XP/tick or 6,000). Not worth building ahead of the other gaps. This left out what the hides alch for: 303 make 101 bodies at 5,616 gp, about 567k gp (server data, computed 2026-12-23), so it is worth a new look if coins run short. |
| B. Bury every Slayer bone | **DEAD.** A regular bone costs 7.7 ticks and is worth 7.0. The model's −6.6k is at most −3.3k if every bury were free, and about +0.4k (a loss) when a target is always waiting. |

**Setup chosen for A.** Taverley Dungeon adults (3 spawns, 2900,9800), Dusty key. The Ogre Enclave (Watchtower) and the one dragon in the Heroes' Guild mine need unlocks the route does not have. Account: Att/Str/Def/HP 99, Ranged 99, Prayer 83, Magic 66. Dragon longsword (aggressive), anti-dragon shield, mithril body and legs, Protect from Melee + Ultimate Strength flicked, sharks, Falador Teleport to Falador West. The shield needs QP 32 and the start of Dragon Slayer (2,500 ticks, modelled, not run).

**A, fight only (no banking), about 1,560 ticks a run**

| Method | Prayer XP/tick, each run | Pooled |
| --- | --- | --- |
| `combat` task, `buryBones`, hides looted | 14.10, 15.06 | |
| `combat`, amulet of power and Incredible Reflexes added | 13.77, 11.43 | 13.6 over all four |
| Scratch script: wait for the drop, bury, then attack; hides looted | 20.90, 19.74 | |
| Same with amulet of power: hides looted, then left | 17.42, 16.26 | 18.6 over all four |
| Ranged from a safespot (Magic shortbow, steel arrows), scratch script, 600 ticks | 6.0 | |

- **1,800 XP a bone is confirmed live.** 1,750 Crafting XP a hide is from `leather.dbrow` (blue body 210.0 x 25 for 3 hides); no hide was tanned or sewn here.
- The `combat` task buried 10-13 bones of 15-17 dragons: the drop shows a few ticks after the death and the next fight has begun.
- The first two `combat` runs had conductor4w1 in the room; the other `combat` runs did not and were no faster.
- Ranged was not tuned. The safespot works (1 damage in 600 ticks), but dragons wander out of bow range; with steel arrows and ~100 ticks a kill the ceiling is about 18 XP/tick.
- Food: 0.46 shark a kill. No deaths. One early ranged trial stopped at 19 HP on a rock "safespot" that was not one.

**A with banking (composed: measured fight rate + a measured trip of 335 ticks; no single run held both).** Trip: teleport 13, bank 27, walk back 295. On foot the round trip is about 540. A pack is 24 free slots (key and three rune stacks).

| Case | XP/tick | Ticks for the 559k XP top-up (baby blues: 34.7k) |
| --- | --- | --- |
| Hides left, 52 kills a trip | 17.4 | 32.1k |
| Hides banked, 16 kills a trip | 15.9 | 35.2k |
| Hides banked, `combat` as it is | 11.8 | 47.4k |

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

## Not run

| Idea | Saving (modelled) | Cheapest live test |
| --- | --- | --- |
| Keep Slayer alchables and alch them on the run (black, lesser, greater demons and fire giants drop rune and mithril armour) | -0.6k per 10k gp; 60k gp would be -3.8k (the amount is a guess) | no bot: price the drops in conductor4's recorded tasks |
| Superheat each iron ore at the rocks, in the wait for the next one | about -2k | 300 ticks at the Khazard rocks with natures, with and without the casts: ores per tick |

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

- A herb is priced at 42 ticks in this table. Kill times are those in `lib/slayer/yield.ts`; the rest use 1.235 damage per tick. A test bot has since killed fire giants in 94 ticks and hellhounds in 86.
- Chaeldar averages 8.75 XP/tick against Vannaka's 7.64. The specter task is about 1% at either master, so it cannot be planned for.
- The block yields about 130 herbs, about 5k ticks of goutweed: pick them up, but don't choose tasks for them.

## Tried and dropped

| Idea                                  | Why                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Law altar Runecraft as the way to 99 | 19.2 XP/tick against body's 25.3 (about 310 ticks and 5,937 XP a trip, measured, c5quest2 2026-12-23). It is used to make the Laws of the body trips, +23 a trip at 2.8 ticks a Law, not for its XP |
| Nature, chaos, cosmic Runecraft       | their talismans are rare drops only                                                                                                                                      |
| Battlestaves                          | 10 staves in stock across two shops, about 100 ticks each to restock; orbs need cosmic runes that no practical shop sells                                                |
| Bought arrowheads                     | stock is 400-600 and price climbs; normal logs are the limit, so the solver used none even with free assembly                                                            |
| Arrows from iron bars                 | about 83 XP/tick, below willows, for the same reason                                                                                                                     |
| Iron darts                            | saves 0.8-1.5k before paying for Tourist Trap, whose ticks are unmeasured                                                                                                |
| Magic longbows                        | log roll of 6-18/256 and a 400-tick respawn                                                                                                                              |
| Cannon                                | 750k gp                                                                                                                                                                  |
