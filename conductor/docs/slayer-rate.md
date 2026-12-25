# Slayer 1 to 99: what is worth fixing, ranked (2026-12-22)

Units are ticks; 9,000 ticks are a game hour. **M** = measured, **model** = arithmetic from the engine's hit formulas on measured parts.
Extends `slayer-anatomy.md` (conductor4, Slayer 71 to 91) with the runs up to Slayer 94, live A/Bs on `c5slay` (instance 4, 100 ms ticks,
copies of conductor4's save) and a method-skeptic's challenge of the first draft.

## Answer

**About 133k XP a game hour over the whole of 1 to 99, or about 67.5k ticks (M, two fresh Iron Man runs, 2026-12-23).** Both 100k and 125k are passed.

| Run                                                      | Ticks, 1 to 99 | Slayer XP | XP/h |
| -------------------------------------------------------- | -------------: | --------: | ---: |
| c6fresh2                                                 |         67,820 |   999,830 | 133k |
| c6fresh3, less one troll fight that never ended          |         67,441 | 1,000,760 | 134k |
| c6fresh3 as played (that fight: 38,224 ticks for 900 XP) |        105,665 | 1,001,660 |  85k |

Leg `slayer-99` of the `ironman` route, from Attack 94, Strength 89, Defence 86 and Slayer 1: every tick of its `slayer-chaeldar` runs, so assignments, rerolls, travel,
restocks and failed phases are in, and the preps before it (`slayer-supplies`, the weapon, the amulet, brewing the potions) are not. No deaths. Both runs drank Super attack
and Super strength between kills throughout. By level: 1 to 71 at 127k and 149k, 71 to 85 at 122k and 122k, 85 to 99 at 141k and 135k.

Local servers without other players: what the public server's line costs is in `tick-transfer.md`, and a crowded spot costs more. The troll fight was a Thrower Troll standing
just outside the area, gone out to and walked back from without end; its fix is commit 230f0c97c (troll-trap).

XP a tick of fighting, by task (M, whole fight phases):

| Task           | c6fresh2 | c6fresh3 | Recordings the model was made from |
| -------------- | -------: | -------: | ---------------------------------: |
| Lesser demons  |     20.4 |     20.4 |                               16.5 |
| Fire giants    |     18.0 |     21.0 |                               11.8 |
| Hellhounds     |     17.7 |     17.5 |                               14.9 |
| Basilisks      |        - |     17.6 |                               15.6 |
| Turoth         |     15.4 |     17.1 |                                  - |
| Greater demons |     15.3 |        - |                               10.6 |
| Blue dragons   |     14.1 |     14.4 |                        10.2 (baby) |
| Trolls         |        - |     11.7 |                                  - |

**The model below read about 25% low and is superseded:** it gave 94k on main and 100k with super potions, and said nothing here showed 115.5k or 125k. Likely reasons, not
measured apart: it was fitted to fast-clock runs whose swings came late ("Swing timing" below), and the dagger with its special, the amulet, potions on every task and the
food rule came after it. Its order of fixes still rests on ticks saved one against another; do not take a rate from it.

| Plan (superseded model)     | Ticks, 1 to 99 | XP/h | XP/h, less the 2.6% it read high on conductor4 |
| --------------------------- | -------------: | ---: | ---------------------------------------------: |
| Old flick                   |         101.0k |  89k |                                            87k |
| New flick                   |          92.8k |  97k |                                            94k |
| New flick and super potions |          87.4k | 103k |                                           100k |

It was checked against conductor4 (M): **86.6k an hour over 86,680 in-phase ticks**, Slayer 71 to 97 (833,760 XP, failed phases and rerolls in, gaps between runs out),
nearly all of it on the old flick. The 75-77k quoted before is the first 51,729 of those ticks, which drew rockslugs and five Turael rerolls. **Task luck is worth more than
most fixes:** single runs of 2,700 to 25,500 ticks made 50k to 129k. A short run proves no rate. The "saves" below overlap: do not add them up.

## Evidence

62% of all Slayer XP lies above level 85 on this server's curve (71 = 143k, 80 = 267k, 85 = 378k, 99 = 998k), so the task mix there decides the block.
Chaeldar walks her list in order and rolls 1/weight per row (`slayer_task.rs2`), so the first rows dominate at 85+: hellhounds 8.7%,
fire giants 8.6%, bronze dragons 8.6%, trolls 7.8%, lesser demons, blue dragons, basilisks, pyrefiends, cave crawlers 7.7% each.
The Tower's second floor is 4.7% of tasks in all (abyssal 1.9, nechryael 1.4, gargoyles 1.4).

Fights in the first 65,498 in-phase ticks of those runs, 605,540 Slayer XP (M):

| Kind                                | Kills | Ticks/kill | XP/tick |
| ----------------------------------- | ----: | ---------: | ------: |
| Lesser demon                        |   314 |       47.9 |    16.5 |
| Cockatrice                          |   115 |       23.2 |    15.9 |
| Basilisk                            |    66 |       47.9 |    15.6 |
| Pyrefiend                           |    56 |       30.3 |    14.8 |
| Black demon                         |    85 |      122.7 |    12.8 |
| Baby blue dragon                    |    82 |       49.0 |    10.2 |
| Cave crawler                        |    68 |       22.0 |    10.0 |
| Hellhound, begun at 0 prayer points |    13 |      179.2 |     6.5 |
| Rockslug                            |    67 |       62.7 |     4.3 |
| Turael (spiders, monkeys, dwarves)  |   194 |       31.1 |     2.6 |

Phases outside fights: assign 4,301 (19 x 226), via 2,137 (13 x 164), reroll 1,636 (5 x 327), boats 1,436, restock 1,209 (8 x 151),
leave Zanaris 576, settle and finish 664, failed phases 1,623. A Turael reroll costs far more than its trip: 15% of the ticks for 2.8% of the XP
(`slayer-anatomy.md` 1.1).

Remeasured on `c5slay` (M), old flick unless it says new:

| Kind                                 |     Kills |                                              Ticks/kill |      Was taken to be |
| ------------------------------------ | --------: | ------------------------------------------------------: | -------------------: |
| Fire giants, Brimhaven's first layer |        17 | 94 (58 on the giant, 9 on wild dogs, 26 between fights) | 137, a 3-kill sample |
| Hellhounds, points up                | 29 and 22 |                                               86 and 92 |                  179 |
| Hellhounds, points up, new flick     |        52 |                                                      78 |                      |

### Potions: 55 hellhounds from one save, new flick, one run each (M)

|                                                   | No potions | Super attack + super strength |
| ------------------------------------------------- | ---------: | ----------------------------: |
| Ticks for the run, bank trip included             |      5,105 |                 4,817 (-5.6%) |
| Ticks from one kill to the next, ± standard error | 77.6 ± 3.1 |                    71.4 ± 3.2 |
| Hits landed                                       |        501 |                           467 |
| XP per landed hit                                 |       12.9 |                          13.8 |
| Fish eaten                                        |         22 |                            20 |

The kill times alone do not separate (6.2 ± 4.5), but the hits do: fewer and harder, by 7%, as the hit formula says for the boost held (+11 on average, of 19).
The boost is not higher because a dose waits for a gap between two kills, and with the new flick hellhounds leave few: one dose came 1,400 ticks late.
Drinking inside the fight would hold about +14 and is worth some 2% more (model).

### Prayer refill: 30 hellhounds begun at 0 points (M, old flick, one run each)

|         |                                         Before | Refill (on main, e9ee90f5f) |
| ------- | ---------------------------------------------: | --------------------------: |
| Ticks   | 4,349, provisional: the machine was overloaded |  2,790, altar trip included |
| Outcome |                 two more bank trips, then died |         9 fish eaten, alive |

## conductor5, Slayer 1 to 90, whole plan (2026-12-22, 100 ms ticks)

`slayer-chaeldar` runs on the Iron Man route's account (Att/Str/Def 99, Dragon longsword), the runner's tally. Flicked melee loses about 12% of its swings at 100 ms
against 200-400 ms, so the fight rates read a little low. 1 to 90: 535,100 Slayer XP in ~76,600 ticks, **7.0 a tick (63k a game hour)**; the fight phases alone 10.4.
80 to 90: 267,931 XP in ~37,800 ticks, 7.1 a tick. That is under the 98.3k a game hour the 342k route needs (`roadmap.md`).

A monster's ticks run from its assignment to the next one, so travel, restocks and deaths are in them.

| Monster                                                  |  Ticks | Slayer XP | XP/tick overall | XP/tick in fights |
| -------------------------------------------------------- | -----: | --------: | --------------: | ----------------: |
| Hellhounds                                               | 23,838 |   207,640 |             8.7 |              10.4 |
| Trolls (a Thrower Troll follows and holds single combat) |  7,155 |    34,450 |             4.8 |               6.6 |
| Fire giants                                              |  6,978 |    81,030 |            11.6 |              13.3 |
| Cave crawlers                                            |  6,022 |    27,280 |             4.5 |              11.5 |
| Infernal mages                                           |  5,756 |    45,600 |             7.9 |              14.3 |
| Pyrefiends                                               |  5,341 |    66,150 |            12.4 |              14.9 |
| Blue dragons                                             |  3,756 |    30,000 |             8.0 |              10.7 |
| Bears                                                    |  3,359 |    14,750 |             4.4 |               4.7 |
| Crawling hands                                           |  2,314 |    11,840 |             5.1 |                 - |
| Monkeys                                                  |  1,933 |     2,100 |             1.1 |               1.9 |
| Dwarves                                                  |  1,097 |     6,560 |             6.0 |                 - |
| Ghosts                                                   |  1,031 |     6,000 |             5.8 |                 - |
| Goblins                                                  |    902 |     1,100 |             1.2 |                 - |

Where the ticks went, 1 to 90 (these overlap the table): low-rate monsters taken ~7,300; assignment and reroll travel ~6,260; death and rebuild ~8,100; flee legs and a
finishing loop on dead wild dogs ~4,700; restocks ~3,000.

### 90 to 94 (100 ms ticks, state one tick late)

A `slayer-chaeldar` draft reached 94 in 18,996 ticks: 171,240 Slayer XP, **9.0 a tick (81k a game hour)**, 10.6 in fights, no death. One run.

| Task                  | XP/tick whole task | XP/tick in fights |
| --------------------- | -----------------: | ----------------: |
| Hellhounds            |               11.4 |              12.6 |
| Pyrefiends            |               10.3 |              14.7 |
| Blue dragons (babies) |               10.0 |              10.6 |
| Ghosts (reroll)       |                6.6 |               9.6 |
| Bears (reroll)        |                4.5 |               5.3 |
| Goblins (reroll)      |                1.6 |               2.3 |

2,855 ticks were outside fights: five assignments at Chaeldar 883, six restocks 658, three Turael rerolls 435, two walks to the pyrefiends 401, leaving Zanaris
six times 163, the rest about 315. The three rerolls were abyssal demons (the Tower's second floor, not fought), basilisks (no
Mirror shield owned) and fire giants (72 coins, too few for the Brimhaven way in).

### Where it loses, and what is reachable (2026-12-22, scripts in `.durable-state/slayerrate/`)

- **Swing timing, not damage or monsters.** On hellhounds conductor5 hit as hard as a bench at 200 ms (9.05 against 9.07 a hit) but swung every 8.0 ticks against 5.4: 92 ticks a kill against 68.5, which is 16.9 XP a tick. The missed prayer switches also cost its food (87 HP per 1,000 ticks against about 7). Slayer rates from a 100 ms stack are a floor.
- **The public server's distance costs the swings next to nothing.** Swings at one monster, with no meal, pickup or kill between, on the 4 ticks of the dagger: 90% of
  10,509 in the public run's whole leg, 92% of 10,429 in c6fresh2's (M, recordings, 2026-12-25; Turoth left out, their spear takes 5). Late by 280 ticks in all against 59.
- **Reachable at 400 ms (model, with teleports and no failed phases): 87-91k/gh, and 96-99k/gh with super attack and strength.** 98.3k/gh has no margin.
- **Super attack + super strength: 13.8% fewer ticks on hellhounds** (30 kills, two runs each at 200 ms: 2,056 and 2,202 against 1,867 and 1,805), no food either way; about 20-27 potions for the whole block, limited by limpwurt roots.
- **Dragon longsword: buy it before Slayer starts.** 25 kills' damage took 1,505 ticks on fire giants and about 1,780 on hellhounds; Excalibur 2,547 and 2,751; adamant sword 2,548 on hellhounds. Without it the block costs about 22k more ticks (adamant sword) or 35-39k (Excalibur); its coins cost 6-10k. An equip costs no attack tick. Superseded 2026-12-23: the Dragon dagger is bought instead.
- **The swap rule in `lib/slayer/yield.ts` is right** (skip if XP - 8 x ticks < -8,700). Only Turael can swap a task. Which master is best: "Which master" below.
- Losses worth fixing, in ticks over 1 to 99 (rough): teleport legs walked for want of Law runes ~10k; failed phases ~8k; no potions 5-9k; walk-ins that cast nothing 1-2.5k; setting out short of food 1-1.5k and a death's risk (9.3k); pickups sent twice 1-2k; giant instead of deadly red spiders ~1.1k; no climbing boots ~0.8k.

### Which master (2026-12-25)

**Chaeldar, at every Slayer level.** Slayer XP a tick, computed from the server's lists and draw order with the rows of `KIND_YIELD`, slow tasks swapped at Turael, the
bones worth nothing and 150 ticks from one task's end to the next one's start for each master:

| Slayer | Chaeldar | Duradel | Vannaka |
| ------ | -------: | ------: | ------: |
| 1      |     13.8 |    12.7 |    11.2 |
| 55     |     14.2 |    12.9 |    12.3 |
| 70     |     14.2 |    12.6 |    12.3 |
| 85     |     14.3 |    12.8 |    12.3 |

Duradel gives no Hellhounds, and a third of his tasks at 85 are metal dragons, which the plan swaps. He also needs Shilo Village's quest, which is not in these
figures. Turoth, Kalphite, Bloodveld and Infernal mages have no row and were guessed; Vannaka's giants and warriors have none either and count as swapped, so his column
is a floor.

### Ways that cannot be made shorter (2026-12-25)

From the server's maps and scripts and the walker's collision map; none was tried in the game.

- **To Chaeldar's shed** from the Lumbridge landing: 178 tiles, 89 ticks. The south of the castle is closed from x=3190 to 3252.
- **To the Rellekka cave** from Camelot: 342 tiles, 171 ticks. The river between has its one crossing in the west (x about 2650).
- **Falador's crumbling wall** (2935, 3355) is climbed from the west to the east only, so not on the way to Taverley.
- **The Enchanted lyre** teleports to Rellekka only after the Fremennik Trials, once for each Raw shark offered at the altar. **The Amulet of glory** is charged in the Heroes'
  Guild. Neither quest is on the route.

### Teleport runes (2026-12-24)

From the recordings of c6fresh1, c6fresh2 and the public run up to 434,990 Slayer XP; the walk not taken is modelled by `planWay`.

- **A cast saves about 170 ticks:** 79 casts 15.2k ticks, 56 casts 8.9k, 32 casts 5.3k. The block used 77, 49, (35 by 434,990 XP) about 80 and, on the public server to 99, 79 Law runes (UberBot3, 2026-12-25; 30 of them in the last fifth of the XP); Air 275 at most, Earth 35, Water 25, Fire 17.
- **A trip to the Magic Guild's store** takes about 140 ticks more than going on with casts, up to 520 on foot (model); a planned one took 367, one played on a server of its own 138 up to the last rune bought. It pays 300 ticks from about 4 casts on; the plan asks for 6.
- So the runes are bought again between two tasks once under 40% of a restock's fill is left and the rest of the block takes 6 casts more (`lib/slayer/runes.ts`). An account with 65 Law runes at 434,990 XP makes no trip.
- On the public server the Guild had no Law rune on two of three visits. It gets one back per 300 ticks, so a shelf seen bare is left alone for 12,000 ticks and the block walks; each further visit that finds it short doubles that, over a restart too.

## Ranking (ticks saved over 1 to 99, each alone, model unless marked)

| #   | Fix                                                             |                                                     Saves | State                                                                                                                                                                                                                                                                                    |
| --- | --------------------------------------------------------------- | --------------------------------------------------------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Flick fix (swing 6.73 to 5.95)                                  |                                                      8.2k | **on main**                                                                                                                                                                                                                                                                              |
| 2   | Pray before a fight begun without points                        | 0 normally, up to 8.5k if every hellhound task began at 0 | **on main**; a death avoided                                                                                                                                                                                                                                                             |
| 3   | Attack and Strength potions, drunk between kills                |                         5.4k super, at the boost measured | **built**, branch `slayer-rate`; Super strength needs limpwurt roots                                                                                                                                                                                                                     |
| 4   | Dragon dagger with its special, bought instead of the longsword |                                                about 4.3k | **built**: see Weapon, amulet and specials                                                                                                                                                                                                                                               |
| 5   | Adult blue dragons instead of babies (1,050 XP against 510)     |  1.0k at the 100 ticks a kill measured, nothing past ~108 | not built: not worth fetching a Dragonfire shield for Slayer alone. With one already owned, the ~128 blue dragon kills of 1 to 99 also pay ~230k Prayer XP (1,800 a bone) and a hide each. M: 32 kills in 3,213 ticks, bone buried and hide taken, conductor4w6, another bot in the room |
| 6   | Overhead per task, 100 ticks less                               |                                                      2-3k | the shed walk is not it: 177 tiles is the shortest way from the teleport landing (88 ticks, 108 taken)                                                                                                                                                                                   |
| 7   | Amulet of power                                                 |                                                about 2.3k | **built**: plan `power-amulet`                                                                                                                                                                                                                                                           |
| 8   | Fire giants at another spot                                     |                                                      1-2k | the Waterfall Dungeon has 10 spawns and no dogs, but needs Glarial's amulet and a rope in, with no walker route                                                                                                                                                                          |
| 9   | Tower floor 2; bronze dragons; Turael spots                     |                                             0.9-1.4k each | not built; floor 2 has cost deaths                                                                                                                                                                                                                                                       |

### Weapon, amulet and specials (2026-12-23)

Same start, 6,000 ticks a run at 200 ms, all combat levels 99, Protect from Melee and Ultimate Strength flicked, no potions (M, one run each: a
run's error is 3 to 4%). Poison pays no XP, so kills compare the sets.

| Set                                                | Hellhounds | Fire giants |
| -------------------------------------------------- | ---------: | ----------: |
| Dragon longsword                                   |         89 |         107 |
| Dragon dagger(p) with its special                  |         87 |         101 |
| Dragon dagger(p) with its special, Amulet of power |         93 |         111 |

With 54 ms added each way (a 215 ms round trip at 400 ms ticks, scaled), 3,000 ticks of hellhounds: longsword 43 kills, the last set 50, both with all
99 prayer points at the end. The dagger's own arms above ran before its special's flick was fixed and had spent their points by the end.

- **The dagger replaces the longsword**: about 1,500 ticks slower over the block (model), worst on lesser demons (6 to 13%), but
  70,000 coins cheaper: the yews' coins then cover the route, and the knight leg (67,000 coins, about 5,800 ticks) is skipped. An unpoisoned one is about 1,060 worse.
- **Amulet of power: about 2,500 over the block** (model), as good as an Amulet of strength or better, as it also adds attack. The gem and bar are Waterfall's.
  The Cosmic rune comes from part 5's ghasts (1/128 a kill, about 216 kills: 4 routes in 5), else from the Otherworldly beings. Shantay's shop to the
  finished amulet, beings included, took 970 ticks (M, conductor4w6).
- **Both potions on every task, not on four: up to 2,900** (model: 48.1k fight ticks to 45.2k with the last set), about 900 of it Super attack's.
  A vial of Super strength is worth about 255 ticks. **The route starts the block with no Super strength**: goutweed-potions brews Super attack
  (irit) and no Super strength, which needs the Limpwurt roots Slayer drops (about 14, below), so the other 2,000 come only as far as those are
  brewed during the block. A restock takes potions with or without a task, as no restock is made for them after an assignment on a short task.
- **A third flicked prayer is not worth its points** (about 3% at the Hellhounds, nothing at the Black demons): `wiki/skills/prayer.md`.
- Not worth it (model): an Amulet of glory (the power's gain), a longsword with the dagger only for specials (1,600 for 30,000 coins), Magic (Fire Wave 2.0
  damage a tick at best, a Blood rune a cast), a Magic shortbow with Rune arrows
  (43,800 fight ticks for the block, level with the set above, and the arrows cost coins; 50,700 with Adamant).

### Potion supply

A dose lasts about 1,000 ticks when drunk again at half the boost, so ~70,000 fight ticks take about 70 doses of each boost, some 23 potions.

- **Super attack** (irit, eye of newt): conductor4's bank holds 47.
- **Super strength** (kwuarm, limpwurt root): the bank holds 27 kwuarm and 1 root. No shop sells the root. Per kill (`drop tables/`, `skill_slayer/scripts/npcs/`):
  cockatrice 21/128, turoth 7/128, kurask 6/128 (two at a time), cave crawler 1/128, hill giant 11/128, Hobgoblin 22/128.
- **From Slayer itself, about 14 roots over 1 to 99** (model, on the task mix: 64 cockatrices give 10, 23 kurasks 2, 18 turoths 1, 129 cave crawlers 1).
  The cockatrice list left the root on the ground; it is looted now. They come spread over the whole climb, so not all are brewed in time.
- **A pickup costs 2 to 5 ticks** (M: kill to next hit, median, with against without a pickup, six kinds in conductor4's recordings), so ~70 ticks for these.
- **The rest from Hobgoblins at ~160 ticks a root** (M, former plan `herblore-supplies`, wiki/skills/herblore.md): 9 to 22 roots are 1,400 to 3,500 ticks gross.
  Brewed, a root is worth ~1,650 Herblore XP, about what the herb loop makes in the same ticks, so the net cost is near nothing as long as Herblore still
  needs the XP. Past 99 Herblore it is the whole 160.
- The route has no hill giant leg worth the name (only `magic-blast-giants`, 1,304 ticks), so they are not a supply.

### Food a spot (`FLICKED_COST`, lib/slayer/rules.ts)

What a restock at the task's own bank withdraws for a flicked fight: the fish it is left at (the flicked `minFood`: 4 at most spots, the spot's `min` at a
Tower spot) plus the fish for `reserve + kill x kills left` HP, never under 10 fish (`MIN_TRIP_FISH`) nor over what the pack took before
(the spot bank's largest `take`, less the slots for runes, potions and gear). The HP is turned into fish with the ones held and banked, so weak food takes more.

**Margin rule.** `reserve` = the most HP lost in any 10 kills in a row, plus the worst walk in (damage between the bank and the first fight). `kill` = the worst
HP a kill over any 50 kills in a row (the whole record where it is shorter), rounded up, at least 1. Neither comes from an average. Where the table has
a floor (50 HP, 1 HP a kill) the data is below it. An underestimate costs one more restock, not the bot: a fight is still left at the same fish floor.

**The full amount, as before,** is taken: unflicked; under 10 prayer points or 10% of the Prayer level (the flick may run dry on the trip); after a lost fight
to that monster; at a spot with no row; and at a restock away from the task's bank (no task yet, a Tower task from outside Morytania).

**Tick length.** At 100 ms the bot sees a tick late and misses switches. `slow` is the worst over every recording; `quick` is 200 and 400 ms only, and is used
once a fight of this plan run has reported ticks of 150 ms or more (`QUICK_TICKS`). Until then, and at 100 ms, `slow` applies (the first trip of a run is
always `slow`). A real server whose tick length cannot be measured stays on `slow`.

Data: every flicked `combat` recording of these monsters under `conductor/runs/`, the worktrees' `conductor/runs/` and `.durable-state/worktree-runs/`
(2026-12-21/22), HP read tick by tick (a same-tick bite added back). 100 ms: conductor5 and c5slay; 200 ms: conductor4 and c5slay; 400 ms: conductor4w5.
Unflicked and prayer-dry runs are left out: they cost far more (HP a kill: hellhounds 29, bloodvelds 42, werewolves 80 to 90, pyrefiends 14, infernal
mages 15 to 21) and take the full amount.

| Spot              | 100 ms: kills / avg / worst 10 (a kill) / worst 50 (a kill) | 200+400 ms: kills / avg / worst 10 / worst 50 | Walk in | `slow` reserve + kill | `quick`                     |
| ----------------- | ----------------------------------------------------------- | --------------------------------------------- | ------: | --------------------- | --------------------------- |
| Hellhounds        | 478 / 8.7 / 27 / 13.8                                       | 306 / 0.4 / 3.6 / 0.8                         |      57 | 330 + 14              | 100 + 1                     |
| Cave crawlers     | 124 / 2.0 / 5.4 / -                                         | 98 / 3.0 / 5.6 / 4.5                          |     102 | 160 + 5               | 160 + 5                     |
| Fire giants       | 110 / 6.5 / 9.1 / 6.1                                       | 57 (400 ms) / 0.1 / 0.6 / 0.1                 |      10 | 110 + 6.5             | 50 + 1                      |
| Infernal mages    | 56 / 5.0 / 8.1 / 5.5 (20 kills)                             | none                                          |      38 | 120 + 6               | 120 + 6                     |
| Pyrefiends        | 208 / 0.9 / 2.1 / 1.3                                       | 193 / 0.0 / 0.3 / 0.1                         |       0 | 50 + 1.5              | 50 + 1                      |
| Baby blue dragons | 144 / 0.9 / 1.5 / 0.6                                       | 143 / 0.1 / 1.6 / 0.3                         |      68 | 90 + 1                | 90 + 1                      |
| Lesser demons     | 6 (too few)                                                 | 411 / 0.0 / 1.2 / 0.2                         |      67 | full                  | 80 + 1                      |
| Black demons      | none                                                        | 85 / 0.4 / 3.1 / 0.6                          |       0 | full                  | 50 + 1                      |
| Basilisks         | none                                                        | 213 / 0 / 0 / 0                               |       0 | full                  | 50 + 1                      |
| Cockatrice        | none                                                        | 186 / 0 / 0 / 0                               |       0 | full                  | 50 + 1                      |
| Jellies           | none                                                        | 71 / 0.0 / 0.1 / 0.0                          |       0 | full                  | 50 + 1                      |
| Rockslugs         | none                                                        | 67 / 0 / 0 / -                                |      45 | full                  | 50 + 1                      |
| Trolls            | 38 / 29 / 47 / -                                            | 500 / 10.4 / 34 / 8.5                         |      92 | 430 + 33              | 430 + 33 (full in practice) |

No row, so the full amount: crawling hands, werewolves, Kalphite (under 50 flicked kills or already small), bloodvelds and specters (no flicked
recording), and every Turael spot. Dragonfire and other styles: none of the rows' monsters breathes fire, and the recorded damage counts every attacker.

**Food loot is never eaten for** (`roomFood`). Not the restock's figure where the loss at the spot itself is known (`lost`): that one holds the walk in and
the table's floors, so 14 to 15 food was kept at spots that hit for nothing, the pack held 10 to 12, and the herbs lay (c6fresh2, 2026-12-23: Cockatrices 2 of
18 taken, Fire giants 3 of 18). Kept is the fight's minimum (4), plus food for twice the worst loss (the most in any 10 kills in a row, or the worst 50 kills'
rate over the kills left, whichever is more) less the HP above the bite (`EAT_BELOW`, 49 of 99). Twice covers fights twice as long at the same hits, as with a
neighbour on the same monsters. It does not cover flicks that come late over a slow connection. So once a fight at such a spot has eaten for low
Hitpoints (`ATE_LOW`; none did in c6fresh1 or c6fresh2), every fight of that plan run keeps the restock's figure again. Too little ends in a bank trip in
mid-task (about 300 ticks), not a death: the fight is left at the same food.

| Spot          | Worst 10 / 50 kills in a row (HP) | Kept, 60 kills left, 99 HP, Swordfish: before | now | From                                            |
| ------------- | --------------------------------: | --------------------------------------------: | --: | ----------------------------------------------- |
| Cockatrice    |                             0 / 0 |                                            12 |   4 | c6fresh2 (132 kills), table above (186)         |
| Basilisks     |                             0 / 0 |                                            12 |   4 | c6fresh1 (145), table above (213)               |
| Fire giants   |                           10 / 20 |                                            12 |   4 | c6fresh1 (132), c6fresh2 (136); 5 with 73 left  |
| Black demons  |                           31 / 30 |                                            13 |   7 | table above (85); its minimum is 5              |
| Turoth        |                           10 / 10 |                                             4 |   4 | c6fresh2 (81); no row, so always the minimum    |
| Kurask        |                           12 / 21 |                                             4 |   4 | c6fresh1 (163); no row, so always the minimum   |
| Cave crawlers |                          48 / 183 |                                     all of it | all | c6fresh1 (152); the restock's figure, as before |

**What the pack keeps** (`packRoom`): the food above; then, where Big, Babydragon or Dragon bones drop and Prayer is under 99, one slot for the next bone, for which a
full pack drops a vial or eats one fish `roomFood` would keep (never one of the minimum, and not for under 4 kills). A fish above the food goes only for the bones, herbs and what else the route needs (`ROOM_LOOT`, combat's `roomFor`), which are also picked up first; coins and runes take a free slot or lie. In the runs below one of the six fish still went for a Chaos rune. Measured 2026-12-23 on a
stack with 400 ms ticks, one Slayer task each from one save with a full pack (28 slots, 10 fish), before and now:

| Task                 | Fight ticks a kill | Bones buried |       Prayer XP | Fish eaten | Herbs |
| -------------------- | -----------------: | -----------: | --------------: | ---------: | ----: |
| 50 Baby blue dragons |        32.3 / 32.8 |       0 / 49 |      0 / 36,750 |      0 / 1 |     - |
| 60 Fire giants       |        61.3 / 58.0 |      40 / 57 | 15,000 / 21,375 |      0 / 6 | 0 / 4 |

36,750 Prayer XP are 1,361 ticks at the Bone Yard's 27 a tick. The difference in ticks a kill is no more than between two runs of one code. Baby blue dragons drop
no herbs; at the Fire giants the three kills with a bite, a herb and a bone took 59.3 ticks, those with a bone alone 55.8 (49 kills).

**What the herbs are worth** in c6fresh2 (modelled on its recorded drops): 25 more herbs at 29 ticks, +725; three more top-ups before the next task at about 40, -120;
25 fish at about 25, -625, unless they are spare. That run ended with 105 Tuna, 44 Salmon and 34 Trout in the bank, so there about +600; with every fish to be caught
again, about nothing.

Fish withdrawn at 40 / 120 kills left, before the pack's own limit (before: 24, lesser demons 20, infernal mages 28):

| Spot                                      | `quick`, Tuna (10) | `quick`, Shark (20) | `slow`, Tuna | `slow`, Shark |
| ----------------------------------------- | ------------------ | ------------------- | ------------ | ------------- |
| Hellhounds                                | 18 / 24            | 11 / 15             | 24 / 24      | 24 / 24       |
| Fire giants                               | 13 / 21            | 10 / 13             | 24 / 24      | 23 / 24       |
| Pyrefiends                                | 13 / 21            | 10 / 13             | 15 / 24      | 10 / 16       |
| Baby blue dragons                         | 17 / 24            | 11 / 15             | 17 / 24      | 11 / 15       |
| Lesser demons                             | 16 / 20            | 10 / 14             | full         | full          |
| Black demons                              | 14 / 22            | 10 / 14             | full         | full          |
| Basilisks, cockatrice, jellies, rockslugs | 13 / 21            | 10 / 13             | full         | full          |
| Cave crawlers, infernal mages, trolls     | about full         | about full          | full         | full          |

The top-up on the way (`topUpDue`) asks for the restock's own amount (the full one where there is no figure): a flicked fight when the pack holds under two thirds of it and is at least 4 fish short, an unflicked one when it is short at all.
The setup lint's `food-surplus` warning (more than 6 fish flicked) still fires: it knows nothing of walk-ins or tick length.

### Waits at the end of a fight

Not worth a fix: conductor4's 83k recorded ticks hold about 670 of them.
