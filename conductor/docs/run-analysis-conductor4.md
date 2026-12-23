# conductor4 run analysis: fresh Iron Man to max

## Summary (read this alone)

- conductor4, a fresh Iron Man, reached 1980/1980 at 2026-12-21T23:49:46Z, **46.0 h wall** after its first run (2026-12-20T01:50Z).
- The server ran **about 678,000 ticks** while it did (measured; VM downtime excluded). The route on paper for a fresh account is 336,484 ticks (modelled, `route-joint.md`), so this run was **2.0x** the paper route. Even counting only ticks inside task runs (572,000) it was 1.7x.
- Where the ticks went: Slayer 139k, Runecraft 93k, XP and unlock quests 53k, Herblore (loop plus quest chain) 80k, Prayer 37k, Thieving and coins 34k, Crafting 31k, food 28k, Ranged 19k, everything else 58k. Idle between runs was **101k** (15% of all ticks).
- Biggest losses, in ticks:
    1. **Idle between runs: 101k** (measured). 53k after a failed run, 47k after a successful one. Dispatching by hand cost this.
    2. **Runecraft method: about 52k** (modelled from measured rates). Air and earth altars against the body-altar teleport loop that conductor5 later ran.
    3. **Slayer below its own best rate: about 33k** (modelled). 66k XP per 9,000 ticks over all Slayer activity against 86.6k over its recorded Chaeldar runs. An upper bound: it includes levels 1-60, which are slower anyway.
    4. **Failed runs that gained nothing: 27k** (measured), a fifth of it the Eadgar's Ruse / Troll Stronghold chain.
    5. **Herb source: about 38k** (modelled). Druid herbs against the goutweed loop found afterwards.
- These overlap with each other and do not sum to the gap. Items 1 and 4 are execution; 2, 3 and 5 are method choice.
- The tail was the long pole: Slayer, Herblore, Magic and Smithing were still open at hour 32.

## Conventions

- **Measured** means read from tick recordings or logs. **Modelled** means arithmetic on measured parts, or a figure from a route document.
- "Ticks" are game ticks. 9,000 ticks are one game hour. "XP/gh" is XP per 9,000 ticks.
- Tick length per run (`tickMs` in the logs, checked against wall time over ticks): the runs before about 2026-12-20T05:00Z ran at **400 ms** (measured 400), everything after at **200 ms** (measured median 200, including runs that report 130 to 220). This corrects the draft's "mostly 200" without a split: 3.2 h at 400 ms is about 29k ticks.
- Account: Iron Man, rev 291, members, XP 25x (Slayer 10x). 99 is 998,458 XP.
- Source: 4,680 task recordings and 227 plan logs in `conductor/runs/conductor4/`, `.durable-state/journal.jsonl`. XP is the first-to-last skill XP in each recording, so a quest reward granted after a run's last state is missing from that run (about 1.3M XP, mostly quest lumps in Herblore, Defence, Prayer and Smithing).

## 1. Where the ticks went

| Bucket                                      |                     Ticks | How measured                      |
| ------------------------------------------- | ------------------------: | --------------------------------- |
| Inside task runs                            |                   571,923 | recordings (measured)             |
| Between phases of one plan                  |                     4,562 | wall gap / tick length (measured) |
| Idle between runs, VM outage excluded       |             about 101,000 | wall gap / tick length (measured) |
| **Server ticks**                            |         **about 678,000** | sum                               |
| Host down or suspended (server not ticking) | (6.8 h wall, not counted) | two gaps, 304 min and 104 min     |

Inside the runs (measured): work 82.3%, bank and shop 7.3%, travel 7.0%, idle or failed with no XP 3.5%.

At the real 400 ms tick an idle gap costs half as many ticks as it did at 200 ms, because agent turnaround is wall time: the 101k would be about 54k.

### Idle between runs

| Gap length (wall)             |                                          Count | Ticks as run |
| ----------------------------- | ---------------------------------------------: | -----------: |
| under 30 s                    |                                            156 |        9,251 |
| 30 s to 2 min                 |                                             73 |       22,300 |
| 2 to 5 min                    |                                             31 |       24,370 |
| 5 to 15 min                   |                                              4 |        6,644 |
| 15 to 50 min                  |                                              3 |       20,128 |
| over 50 min, excluding the VM | 1 (50.6 min: ranged paused for framework work) | about 15,200 |

The other long ones: 23.8 min before `herblore-from-bank` (23:10), 21.4 min after a failed Slayer bank run (20:40), 20.8 min of authoring after the flax plan (00:36).

## 2. Per activity

| Activity                                                                        |   Ticks | Share of run ticks | Bank / travel / idle inside | Failed-run ticks | Main XP gained                                              |
| ------------------------------------------------------------------------------- | ------: | -----------------: | --------------------------- | ---------------: | ----------------------------------------------------------- |
| Slayer (and its errands)                                                        | 138,685 |              24.2% | 6 / 5 / 5%                  |           17,419 | Slayer 1.01M, Str 9.0M, HP 3.5M, Att 0.93M                  |
| Runecraft + Mining                                                              |  93,157 |              16.3% | 0 / 0 / 0%                  |            6,112 | RC 1.00M, Mining 0.80M                                      |
| XP and unlock quests                                                            |  53,197 |               9.3% | 13 / 5 / 7%                 |           12,964 | Fishing 0.52M (waterfall food loop), Str 0.46M, quest lumps |
| Herblore loop and from-bank                                                     |  47,967 |               8.4% | 12 / 21 / 0%                |              259 | Herblore 0.64M, Str 3.3M                                    |
| Prayer                                                                          |  36,870 |               6.4% | 0 / 0 / 0%                  |              109 | Prayer 0.51M, Str 3.8M                                      |
| Thieving + coins                                                                |  33,721 |               5.9% | 1 / 2 / 0%                  |            1,910 | Thieving 13.25M                                             |
| Herblore quest chain (Druidic, Jungle, Death Plateau, Troll Stronghold, Eadgar) |  32,506 |               5.7% | 4 / 21 / 18%                |           10,391 | 275k Herblore at Eadgar's completion, plus smaller lumps    |
| Crafting                                                                        |  31,489 |               5.5% | 15 / 1 / 0%                 |              288 | Crafting 1.17M                                              |
| Fishing, Cooking, food                                                          |  28,288 |               4.9% | 7 / 5 / 0%                  |              435 | Cooking 2.97M, Fishing 2.44M                                |
| Ranged                                                                          |  19,265 |               3.4% | 11 / 11 / 2%                |           10,884 | Ranged 0.99M                                                |
| Fletching (WC rides)                                                            |  13,248 |               2.3% | 11 / 6 / 0%                 |              205 | Fletching 1.00M, WC 0.86M                                   |
| Firemaking + Woodcutting                                                        |  11,444 |               2.0% | 4 / 0 / 0%                  |               63 | FM 1.00M, WC 0.99M                                          |
| Agility                                                                         |  10,724 |               1.9% | 0 / 13 / 0%                 |                0 | Agility 1.00M                                               |
| Mining (iron)                                                                   |   8,820 |               1.5% | 18 / 10 / 0%                |                0 | Mining 0.73M                                                |
| Superheat and Magic Guild                                                       |   6,204 |               1.1% | 33 / 8 / 0%                 |                0 | Magic 0.97M, Smithing 0.59M                                 |
| Single runs and other                                                           |   6,338 |               1.1% |                             |            2,615 |                                                             |

All measured. "Failed-run ticks" are ticks of runs that did not end `done`; many of them still gained XP.

## 3. Methods and measured rates

| Skill             | Method                                   |          Ticks |                         XP/gh (measured) | Better method known now                                 |
| ----------------- | ---------------------------------------- | -------------: | ---------------------------------------: | ------------------------------------------------------- |
| Thieving          | `thieving99` (men to knights)            |          7,569 |                                    3.01M | same                                                    |
| Coins             | `knight-coins`                           |         22,904 |                           4.21M Thieving | coins from alching and Slayer loot (route)              |
| Fishing / Cooking | `fish-cook99` (Catherby)                 |          4,852 |                   Cook 1.37M, Fish 0.69M | same                                                    |
| Fishing / Cooking | `food-stock`                             |         20,005 |                  0.89M each, all past 99 | a smaller stock: conductor5 used 4,866 ticks            |
| Woodcutting / FM  | `fm-wc-99`                               |         11,444 |                              785k / 779k | willows, then maples (route)                            |
| Fletching / WC    | `fletch-99` (Seers)                      |         13,248 |                              679k / 583k | yew bows with alchemy (41.5 ticks a bow, worker)        |
| Agility           | `agility-99` (gnome, Wilderness)         |         10,724 |       839k (Wilderness laps 122 XP/tick) | same                                                    |
| Crafting          | `flax-gnome-spin-zanaris` / `crafting80` | 23,093 / 8,396 |                              351k / 287k | Entrana glass, 64.7 XP/tick (worker)                    |
| Runecraft         | air altar                                |         24,127 |                        46k (+47k Mining) | body altar with teleports, about 218k (conductor5)      |
| Runecraft         | earth altar, 28 essence                  |         53,701 |                      146k (+113k Mining) | same as above                                           |
| Mining            | `iron-ore-bank-khazard`                  |          8,447 |                                     776k | rides Runecraft and superheat                           |
| Smithing / Magic  | `superheat-banked-west`                  |          3,726 |                            1.42M / 2.17M | same                                                    |
| Slayer            | `slayer-chaeldar`                        |         98,120 |                    83k Slayer (817k Str) | about 87-100k with potions (modelled, `slayer-rate.md`) |
| Slayer            | `slayer-vannaka`                         |         19,377 |                                under 20k |                                                         |
| Prayer            | `prayer-99` (baby blues)                 |         35,911 |                                     129k | baby blues without prayers 145k (conductor5)            |
| Ranged            | `ranged-dragons`, `-flick`               |         16,874 |                                 499-526k |                                                         |
| Herblore          | `herblore-loop` (Taverley druids)        |         43,306 |                                      68k | goutweed, 40 ticks a herb (worker)                      |
| Herblore          | `herblore-from-bank`                     |          4,611 |                      619k (banked stock) |                                                         |
| Herblore          | Eadgar chain                             |         29,900 | about 83k including failures (275k lump) | a clean run is a few thousand ticks (modelled)          |

Attack, Strength, Defence and Hitpoints took no dedicated ticks. Mining took 8,820 dedicated (Runecraft essence and Digsite gave the rest).

## 4. Waste, ranked by ticks

Ticks as run. The rows overlap; do not sum them.

| #   | Waste                                                                  |        Ticks | Kind                             | Status for the next account    |
| --- | ---------------------------------------------------------------------- | -----------: | -------------------------------- | ------------------------------ |
| 1   | Idle between runs (53k after a failure, 47k after a success)           |      101,000 | measured                         | route runner: c5fresh idles 3% |
| 2   | Runecraft on air and earth altars (93k spent; body loop about 41k)     | about 52,000 | modelled                         | body loop in the route         |
| 3   | Herbs from druids instead of goutweed                                  | about 38,000 | modelled (`route-joint.md`)      | potion plan in flight          |
| 4   | Slayer below its clean rate (rerolls, sparse spawns, gaps in the plan) | about 33,000 | modelled                         | open                           |
| 5   | Failed runs with no XP (195 failed, 19 errored)                        |       26,700 | measured                         | mostly fixed in plans          |
| 6   | Food stocked far past need                                             | about 15,000 | modelled from conductor5's 4,866 | fixed in route                 |
| 7   | Coin farming past need                                                 | about 11,000 | modelled                         | route uses alch coins          |
| 8   | Talisman hunts and failed earth runs (inside row 2)                    |       14,000 | measured                         |                                |

Waiting for authoring shows up twice: as the two long idle gaps (about 21,000 ticks, inside row 1), and as filler work while Slayer, Ranged and superheat plans were written (the Slayer plan was not working for 11 h; those ticks trained other skills, so they were not lost).

Largest failure reasons (measured):

| Reason                                      | Runs | Ticks | With no XP |
| ------------------------------------------- | ---: | ----: | ---------: |
| imp-catcher: no free reachable Imp          |    6 | 6,155 |        575 |
| earth-runecraft killed (SIGTERM)            |    1 | 6,021 |          0 |
| eadgars-ruse: no free reachable Chaos druid |   23 | 5,426 |      2,967 |
| ranged-dragons-flick killed                 |    1 | 3,773 |          0 |
| werewolves: out of food                     |    2 | 3,405 |          0 |
| ranged looting keeps failing                |    1 | 2,756 |          0 |
| leave-tower: low HP, no food (death)        |    1 | 2,735 |      2,735 |
| eadgars-ruse: no free reachable Chicken     |    5 | 1,657 |      1,384 |
| digsite: panning no effect                  |   20 | 1,491 |          0 |

## 5. What this says about the next run

- Run the whole account as one route. It removes most of row 1.
- Choose the method before the account starts. Rows 2, 3 and 4 are about 120k ticks, none of them a bug.
- Read tick counts only from runs whose tick length the client holds. A 50 ms tick adds about one tick to every click-paced action (`roadmap.md`, retro #14).
