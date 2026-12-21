# conductor4 run analysis (evidence for conductor5's route)


> **Correction (2026-12-21, `speedrun-route.md` section 0):** the 2026-12-21 runner rates this analysis uses (Slayer 146k/h, Prayer 239k/h, Ranged 1.2M/h) are per wall hour at 200 ms ticks, not per game hour. With the right unit the lower bound in section 5 is about 53 game h (26.7 wall h at 200 ms), not 38.

> **Update (2026-12-21 19:10Z, retro #12):** this window ended at hour 32.45; conductor4 is now at ~41.3 h elapsed (Herblore 93, Slayer 88, total 1963/1980, 95.8%). Measured since: Slayer ~77k XP per game hour whole-plan (black demons 103k, other fights 55k; this analysis's 146k/h is a fight-phase peak), Herblore ~67k/gh on the Taverley loop. Remaining ~5.4 wh, so the **projected conductor4 total is ~46 h (was ~50)**. conductor5 against its route: Part II 1.82x its tick estimates (1.20x without one 88-minute imp-catcher loot stall), see roadmap §Now retro #12.

Window: 2026-12-20T01:50:03Z to 2026-12-21T10:17:10Z = **32.45 h wall** (first run log to last log write; bot still running prayer-99).
Account: Iron Man, rev 291, total level 1841/1980, 81.6% of max XP (`progress.ts conductor4`). Left: Prayer 373k, Smithing 551k, Slayer 846k, Herblore 922k, Magic 975k XP (3.67M).

Conventions (read first)
- "wall h" is the clock. The engine ran 400 ms ticks until ~2026-12-20T05:15Z (first 3.4 h wall), then 200 ms (`conductor/README.md` "Tick rate"; `tickMs` in log starts). **XP/h in `stats.ts` and every floor is per game-hour (400 ms ticks); per wall hour at 200 ms it is 2x.** "game h" = ticks x 400 ms. 200 ms wall = game h / 2.
- 99 on this server is **998,458 XP** (`conductor/lib/xp.ts`), not 13.03M. Thieving's 13.25M is 13.3x a 99.
- Numbers come from parsing `conductor/runs/conductor4/*.ndjson` (task `result` events, `*.ticks.ndjson.gz` tick counts, 173 plan logs, 2,954 task logs), `.durable-state/journal.jsonl` (335 lines), `progress.jsonl` (26 snapshots), `bun conductor/tools/time-share.ts conductor4`, `stats.ts conductor4 [--methods]`, and the conductor transcript (`94b4fceb-...jsonl`, via a timestamp scan). Derived scripts were throwaway (scratchpad), not committed.
- "Remaining" and "projected" figures are estimates (roadmap `Now`, line 18-23); the unit of the roadmap's per-hour rates is not stated there (flagged where it matters).

## 1. Timeline and bot-busy fraction

### 1a. Where the 32.45 h went

| Bucket | Wall h | % | How measured |
|---|---|---|---|
| Bot running a task (union of task-log intervals, capped at ticks x tickMs) | 21.27 | 65.5% | task logs + `.ticks` counts |
| Host/VM down or suspended (whole system silent) | 6.78 | 20.9% | two gaps below; conductor transcript is silent in the same windows |
| Bot idle between runs (conductor/runner turnaround, decisions, authoring) | 4.41 | 13.6% | task-interval gaps, excluding the two VM gaps |

Bot-busy fraction: **65.5% of wall; 83.0% of wall excluding VM down.**
Inside the busy time (166 plan logs, 36.3 game h of ticks, `time-share.ts`): work 83.5%, bank 8.1%, travel 4.5%, idle waits 3.9%.

### 1b. Gaps between runs

| Gap | Wall | Start (Z) | Cause |
|---|---|---|---|
| VM suspend 2 | 304 min | 12-21 00:59 -> 06:03 | a `bank` task log spans 304.1 min of wall for 0.7 min of ticks; transcript silent 00:59-06:03; `slayer-chaeldar --until minutes:170` fired on resume ("reached 170 min") (journal 06:03; roadmap Retro #8 a) |
| VM down/suspend 1 | 103.5 min | 12-20 09:14 -> 10:57 | no task logs; transcript silent 09:10-10:56 (106 min); `catherby-food` plan "done" stamped 10:56 |
| Framework work blocking the bot | 50.6 min | 12-21 07:05 -> 07:56 | `ranged-dragons-flick` killed, "works ~1.2M/h; paused"; conductor ran L1 lint, L2 telemetry, multi-prayer flick, retro #8 (journal 06:57-07:57); bot idle |
| Authoring/QP chain after flax | 20.8 min | 12-21 00:36 -> 00:57 | conductor silent 00:38-00:54; QP32/herblore authors (journal 00:25) |
| 4 gaps of 5-15 min | 0.41 h | various | run failed, diagnose, relaunch (e.g. 08:13 slayer-master error 7.4 min; 08:00 travel 6.4 min; 04:46 5.3 min; 20:49 5.4 min) |
| 28 gaps of 2-5 min | 1.35 h | all day | failure then runner re-brief |
| 59 gaps of 0.5-2 min | 1.12 h | all day | plan-to-plan handoff |
| 93 gaps under 30 s | 0.34 h | all day | normal |

Run-to-run turnaround under 5 min costs 2.81 h on its own (180 gaps, avg ~56 s): the bot waits for a human-shaped loop between every plan.

### 1c. Per skill: when it reached 99 (snapshot brackets, h since 01:49Z, `progress.jsonl`)

| Skill | 99 by | Skill | 99 by |
|---|---|---|---|
| Thieving | 1.7 h | Mining | 18.2 h (>17.2 at 95) |
| Fishing, Cooking | 4.8 h | Strength | 19.6 h |
| Woodcutting, Firemaking | 5.6 h | Defence | 20.7 h |
| Agility | 6.3 h | Crafting | 23.1 h (flax run ended 22.8) |
| Fletching | 11.3 h | Ranged, Hitpoints | 30.6 h (ranged ended 30.55) |
| Attack | 17.2 h (95 at 10.0) | Runecraft | 17.2 h (earth-28 ended 17.15) |
| Prayer | 92 now (88 at 30.6) | Slayer | 71 now (60 at 10.0, 70 at 20.7, 71 at 30.6) |
| Smithing | 87 since 18.2 h | Herblore | 61 now (57 at 18.2) |
| Magic | 45 since 4.4 h (imp catcher) | | |

Blunt reading: 13 of 20 skills hit 99 by hour 23. The last 9 hours produced Ranged and HP only. Slayer, started at 6.4 h, holds 15% of its XP at hour 32. Smithing, Magic, Herblore are untouched past their quest lumps.

## 2. Per skill: methods, rates, floors, hours

Rates are XP per **game** hour (x2 per wall hour at 200 ms). Floor = `wiki/world/methods.ts` tick-perfect rate via `stats.ts --methods`, else the roadmap §Max route floor hours. Bucket hours = wall (actual) / game, summed over the plan runs I assigned to the skill (failed runs included).

| Skill (bucket) | Method / plan | Measured XP/h | Floor | % | Bucket wall h / game h | Best method known at the end |
|---|---|---|---|---|---|---|
| Thieving + coins | `thieving99` (guards, knights); `knight-coins` x3 | 3.01M (thieving99), 5.19M (knights, `--methods`) | knights 7.0M | 74% | 2.12 / 2.91 | knights r20 at 5.2M/h, ~115k gp/h (journal 08:59 coin A/B) |
| Fishing, Cooking | `fish-cook99` Catherby swordfish/shark; `tools-food-feathers`; food-stock | Cook 2.72M, Fish 1.37M (fish-cook99); lure 442k/348k | Fish 0.53 h, Cook 0.85 h combined (roadmap) | ~55% (1.55 game h vs 0.85) | 0.97 / 1.93 (incl. 55 min food-stock) | fish-cook99 one 33 game-min run |
| Woodcutting, Firemaking | `fm-wc-99` | WC 900k, FM 852k (52 game min) | 0.72 h WC | 83% | 0.64 / 1.28 (incl. 2 killed runs) | same |
| Agility | `agility-99` gnome then wilderness | 838k overall, 1.10M wilderness | ~1.5M (0.66 h) | 55% | 0.60 / 1.19 | wilderness course |
| Fletching | `fletch-99` Seers willow longbow (+ WC 707k) | 890k | 0.54 h with WC | ~49% (66 game min) | 0.76 / 1.53 | same; Adamant axe was the known gap |
| Crafting | `crafting80`, `flax-gnome-spin-zanaris` | 288k (to 80), 346k (flax) | 490k flat (`wiki/training/crafting.md`) | 70% | 1.78 / 3.55 | flax-gnome spin 346k/h; nothing better found |
| Runecraft + Mining | `air-runecraft`, `hunt-talisman`, `earth-runecraft-28` | RC 137k + Mining 105k (earth); air 46k RC | RC 165k, Mining 127k | 83% (earth) | **5.18 / 10.76** | earth via Aubury, 28 essence; hunt talisman first |
| Slayer (+Att/Str/Def/HP carry) | `slayer-vannaka`, `werewolves`, `slayer-chaeldar` | Slayer 33k (Vannaka), 61k whole-plan Chaeldar (stats), 146k fight-phase (roadmap) | ~85k (roadmap) | 72% whole-plan..170% | 2.71 / 5.48 (excl. the 304-min VM gap) | rework landed 09:31 12-21; flick + dragon longsword |
| Ranged | `ranged-prep`, `ranged-dragons`, `-flick` | 494k (stats), 537k plain, ~1.2M flick (journal 07:06) | 1.15M | 43% plain, ~105% flick | 1.11 / 2.34 | baby blue dragons with magic shortbow + flick |
| Prayer | lumps (RG, PiP, Grail), ranged-dragons side, `prayer-99` | dragons 61k side; prayer-99 ~239k (journal 09:14) | 172-207k | >100% | 0.60 / 1.26 (running) | prayer-99 arm A: Dragon longsword + 2-prayer flick |
| Smithing | Knight's Sword 318k, EW 126k; superheat not run | KS lump 1.48M/h; superheat 1.54M Smith + 2.18M Magic modelled | 0.64-1.15 h | n/a | in quests | `superheat-banked-west` (landed 10:00Z 12-21, not yet run) |
| Magic | Imp Catcher 22k; blast-giants 45->66 (worker) | n/a | ~0.4 h | n/a | in quests | blast-giants then guild natures + superheat |
| Herblore | Druidic Ritual, Digsite 50k, Jungle Potion 20k | Edgeville ~33k/h cleaning only (roadmap Herblore row); quest lump 170k/h | 6-8 h (roadmap) | n/a | in quests (76k total) | modelled 130-160k/h with Harralander + dust + Eadgar 275k: unproven |
| Att/Str/Def/HP | quests + slayer + talisman hunts + law-rune + prayer-99 | Str 3.0M/h bloodveld multi-prayer (journal 07:01); waterfall2 2.77M/h | 0.77 h each | n/a | no dedicated hours | none needed |

Side-XP ("trained by accident"), XP over 99 (998,458) from `progress.ts`:

| Skill | XP now | Over 99 | Where it came from |
|---|---|---|---|
| Thieving | 13.25M | **+12.26M** | `knight-coins` 10.70M (coins), `thieving99` 2.53M (ran to 60k coins, not to 99) |
| Strength | 2.33M | +1.33M | prayer-99 +974k (latest), law-rune/lost-city 374k, waterfall2 344k, talisman hunts 303k |
| Fishing | 2.04M | +1.04M | food-stock 1.04M, waterfall-quest fish loop 519k (was hit at 99 by 4.8 h) |
| Cooking | 1.90M | +0.91M | food-stock 700k, fish-cook99 739k |
| Woodcutting | 1.86M | +0.87M | fletch-99 858k + fm-wc-99 991k |
| Hitpoints | 1.54M | +0.55M | never trained; all combat |
| Attack | 1.39M | +0.39M | Vannaka 593k, werewolves 341k, waterfall2 344k |
| Crafting | 1.31M | +0.31M | flax run was `+901,500` until |
| Mining | 1.22M | +0.22M | Digsite 390k lump, earth essence 672k + air 126k: **99 Mining cost zero dedicated hours** |
| Others | | <10k | |

About 17.9M XP is over 99 against 19.97M needed. Most is not time: only Thieving coins (2.4 game h), food-stock (1.1 game h) and the waterfall fish loop (1.4 game h) were chosen hours.

## 3. Quests

Wall minutes are actual (3 pre-05:15Z runs at 400 ms). Prep/bank plans (`qs-*`, `qs2-*`) are assigned to their quest.

| Quest | Runs (ok/fail) | Wall min (fail min) | Result | Needed for max route? |
|---|---|---|---|---|
| Rune Mysteries | 2/0 | 4.5 | Runecraft unlock (re-run once at 13:43) | **yes** (RC) |
| Imp Catcher | 1/0 | 24.8 | Magic 44 (22k); Str 52k | **yes** (superheat needs Magic 44) |
| Restless Ghost | 1/1 | 3.2 | Prayer 28k | lump only |
| Priest in Peril | 2/3 | 19.8 (15.4) | Prayer 35k; Morytania access | **yes** (Slayer Chaeldar/bloodveld) |
| Waterfall | 7/13 (20 runs) | 80.2 (67.6); first attempt spans 03:32-05:11 = 99 min wall at 400 ms; second pass 8 min | Att + Str 344k each | lump (Att/Str 99 route) |
| Druidic Ritual | 1/1 | 4.6 | Herblore unlock lump | **yes** (Herblore 28 lump, Digsite req) |
| Digsite | 1/2 | 17.4 (4.6) | Mining 390k, Herblore 50k | lump (Mining) |
| Knight's Sword | 3/0 | 11.3 | Smithing 318k | **yes** (Smithing 1->82) |
| Elemental Workshop | 3/5 | 10.4 (5.7) | Smithing 126k, Crafting 125k | lump |
| Merlin's Crystal | 4/1 | 10.5 | prereq for Grail | prereq |
| Holy Grail | 3/0 | 12.2 | Defence 383k, Prayer 275k | lump (Def/Prayer) |
| Lost City (+law rune, Dramen) | 5/3 | 21.0 (3.7) | Dramen staff (Zanaris, Chaeldar); Str 374k | **yes** (Chaeldar, Zanaris) |
| Romeo & Juliet, Ernest | 2/0 | 6.2 | QP only | QP32 for Dragon Slayer shield |
| Witch's Potion | 0/6 | 2.4 | failed 6x (promoted from a save with Burnt meat; fixed on w7 09:26Z) | QP only |
| Jungle Potion | 1/0 | 3.3 | Herblore 20k | lump |

Totals: 15 quests, 42 successful quest plan runs = 256 game min (4.26 game h; 2.1 wall h at 200 ms) for ~2.2M useful XP; 35 failed quest plan runs cost 1.74 h wall. Quest XP efficiency is the best in the run (~520k XP per game h vs ~140-340k for most grinds). Only the five marked "yes" gate a skill; the rest are lumps or QP32 (Dragon Slayer, dropped: "DS only for shield", journal 23:14 retro #7). Waterfall's first attempt (13 failures at 400 ms, 38.6 min of it a fish-for-food loop) is the single worst quest case: same quest finished in 8 min once the armour and runes were prepped (`qs2-wf-prep`, `waterfall-quest2`).

## 4. Waste ranking (wall h; "avoidable" is my estimate)

| # | Waste | Evidence | Wall h | Avoidable |
|---|---|---|---|---|
| 1 | Host/VM down | gaps 1b: 304 + 103.5 min | 6.78 | 6.8 (infra) |
| 2 | Bot idle between runs | 180 gaps <5 min = 2.81 h; stalls 50.6 + 20.8 min | 4.41 | ~3.6 |
| 3 | Failed plan runs | 93 of 173 plan runs not done (54%), 477 min wall (7.95 h, 37.7% of plan wall); zero-XP 70 min; killed-by-SIGTERM 14 runs 225 min (xp-bearing but cut short); combat/low-hp 62 min; setup/supply miss 56 min (28 runs); plan logic 48 min; pathing 29 min; deaths 2 (21 min) | 7.95 | ~3.0 |
| 4 | First Waterfall attempt + fish loop | 13 failures, 67.6 min failed wall at 400 ms, one-quest redo 8 min | 1.5 | 1.2 |
| 5 | Air runecraft + talisman hunting | air: 81 min wall killed at 46k RC/h (3x worse than earth); hunt-talisman 23 min | 1.7 | 1.7 |
| 6 | Coin farming past need | knight-coins 29 + 47 min + 12 min inside thieving99 for 165k banked vs ~100k planned (roadmap Now 1.; journal 23:11 coins50k) | 1.47 | ~0.8 |
| 7 | Food-stock + Catherby cook | 35 min wall, Fish +1.04M, Cook +0.9M, no skill gain; needed for slayer food | 0.7 | 0.5 |
| 8 | Setup misses (ledger) | prayer-99 Excalibur 112k vs Dragon longsword 239k Prayer/h; ranged-dragons 10 consecutive preflight failures at 0 Prayer; ranged 494k/h vs 1.2M flick; 12 misses, 4 caught by the user (`conductor/docs/setup-quality.md`) | ~1.2 | 1.0 |
| 9 | Slayer rework gap | no working Slayer plan 12-20 22:31 -> 12-21 09:31 (Chaeldar kinds without spots, `plan requires a task with a spot`, journal) | 11 h elapsed | bot filled with other skills; Slayer 70->71 only |
| 10 | Deaths | 2: leave-tower (Slayer Tower exit, 18 game min idle) and chaeldar-retry (lost Dramen staff + coins, recut 5 min + 6 failed buy-dragon-longsword runs) | ~0.6 | 0.5 |
| 11 | In-task idle waits | 13,037 idle ticks (87 game min) over 61 tasks; `seenOutsideArea` 2,397 ticks (16 game min) | 0.7 | ~0.3 (not a lever) |
| 12 | Travel + bank share | travel 4.5% + bank 8.1% of 36.3 game h = 4.6 game h; worst: flax-gnome bank 3,446 of 23,093 ticks (15%), slayer `restock-zanaris-bank` 452-689 ticks/leg, 1 detour flagged | 2.3 | ~0.8 |

Overshoot (item "Thieving to 13M"): the hours were coin farming, see item 6. Training a skill to 99 then continuing is free XP in every other row (Section 2 table) except Thieving, Fishing and Cooking.

Conductor-side load (parallel to the bot, not on its clock): 646 subagents, 193 Agent dispatches, 105 task-authors (74.9 agent h), 74 general-purpose (60.5 h), 22 task-runners (31.2 h), 229 task-reviewers; journal: 201 run, 49 author, 48 review, 28 curate, 9 retro lines. Authoring never starved the bot except at gap 3 above (framework + retro #8) and late Slayer/Ranged/Herblore/superheat landing times (Ranged started 28.5 h, superheat landed 32.2 h, slayer rework 31.7 h): the bot ran fillers (flax 78 min, coins 76 min, food-stock) while its real targets were being built.

## 5. Lower bound

Best measured (or modelled, flagged) rate per skill, whole route in one pass, no idle, best order, side-XP stacked. Game h; wall h = game h / 2.

| Block | XP to do | Rate (game h) | Game h | Source |
|---|---|---|---|---|
| Opening melee 20 + Thieving 1-40 | 0.1M | measured | 0.15 | melee-chickens 6.3 min, thieving-40 9.3 min |
| Thieving 99 (+coins ~100k natures/laws/gear) | 0.99M + coin | 5.19M/h knights; 115k gp/h | 0.2 + 0.9 | `--methods`; journal 08:59 |
| Fishing + Cooking 99/99 | 2.0M | 1.37M/2.72M/h | 1.1 | fish-cook99 + tools-food |
| Woodcutting + Firemaking | 2.0M | 900k/852k | 0.9 | fm-wc-99 |
| Agility | 1.0M | 1.10M wilderness | 1.0 | agility-99 |
| Fletching (WC rides) | 1.0M | 890k | 1.35 | fletch-99 + 1-40 |
| Crafting | 1.0M - 125k EW | 346k | 3.4 | flax-gnome-spin |
| Runecraft + Mining (Mining 99 free; Digsite lump) | 1.0M | 137k RC | 7.5 incl. talisman first | earth-runecraft-28 |
| Slayer (carries Att/Str/Def/HP) | 1.0M | 146k/h fight phase (61k/h whole-plan: 16.4 game h) | 6.8 | roadmap / stats |
| Ranged (prep + flick) | 1.0M | 1.2M flick | 1.2 | journal 07:06 |
| Prayer | 0.66M after lumps | 239k | 2.2 | prayer-99 |
| Smithing 87->99 + Magic 45->99 | 1.5M | 1.54M / 2.18M modelled | 1.2 | roadmap §Now 2 (unmeasured on bot) |
| Herblore 61->99 | 0.92M | 130-160k modelled (33k measured, cleaning only) | 5.8 (up to 28) | roadmap Herblore row |
| Essential quests (done-run cost) | lumps ~2.2M | measured | 4.0 | Section 3 |
| **Total** | | | **~38 game h = ~19 wall h** | |

Compare:

| | Wall h |
|---|---|
| Lower bound at best known rates, zero idle | ~19 |
| Actual so far (32.45 elapsed; 21.27 bot-busy) | 32.45 |
| Remaining (roadmap §Now: ~14-16 h; plus conductor4's own ~15% idle) | 15-19 (pessimistic 25-30 if Herblore stays at 33k/h or Slayer at 61k/h) |
| **Projected conductor4 total** | **~50 (47-62)** |
| 2x target | ~25 |

The 2x target is 1.3x above the bound at today's best rates: it requires executing at ~76% of the bound (the run achieved ~39%), with no VM loss, plus method gains on the four blocks that are 23.5 of the 38 game h (Runecraft 7.5, Slayer 6.8, Herblore 5.8, Crafting 3.4).

## 6. Top 10 levers for conductor5 (wall h saved vs ~50 h, estimate)

| # | Lever | Saves | Evidence |
|---|---|---|---|
| 1 | Host cannot suspend (inhibit sleep, keepalive, `ticks:` stops never `minutes:`) | 6.8 | gaps 1b; retro #8 a |
| 2 | Bot never waits for a human: chain the whole route as a queue, conductor/retro/review work only while a filler or the next plan runs | 3.6 | 180 sub-5-min gaps = 2.81 h; 50.6 min retro gap; 20.8 min gap |
| 3 | 200 ms ticks from minute 0 (first 3.4 wall h ran at 400 ms and covered Thieving 99, Fishing/Cooking, Att 64) | 1.7 | `tickMs` in logs; progress snapshots to 4.8 h |
| 4 | Promote a plan only after a smoke from a copy of the live account's state, supplies lint on every phase | 3.0 | 93 failed plan runs; Witch's Potion 6x, EW 5x, Slayer kinds, ranged-dragons 10x preflight; ledger 12 misses; zero-XP failures 70 min + 225 min of SIGTERM-cut runs |
| 5 | Quests only in prepped, proven order: Waterfall once (prep, armour, runes, then the quest), PiP, EW, Lost City | 1.5 | Waterfall 99 min/13 failures vs 8 min; quest failed wall 1.74 h + 0.78 h standalone failures |
| 6 | Runecraft: hunt Earth talisman first with free slots, never air, 28 essence per trip | 1.7 | air 81 min at 46k RC/h vs earth 137k; roadmap RC row "hunt the talisman first, skip air" |
| 7 | Right-size coins: knights to 99 with banked fish, stop at the exact coin target; natures price 84k + laws 16k | 0.8 | knight-coins 76 min wall for 165k vs ~100k; thieving99 ran past 99 for 12 min of coins |
| 8 | Setup right at brief time (skeptic + L1 lint before the first run): Dragon longsword + multi-prayer flick for Prayer, flick for Ranged | 1.0 | prayer-99 239k vs 112k; ranged 494k vs 1.2M; ledger rows 2026-12-21 |
| 9 | Prove the unproven long poles on workers in the first hours: Herblore (Edgeville + Harralander + dust + Eadgar, measured 33k/h vs 130-160k modelled) and Slayer (61k vs 146k) so the tail runs unattended | 1.5-3 (upside larger: Herblore range 5.8-28 game h) | roadmap Herblore row ("~19 h at the measured loop"), stats chaeldar 61k/h, Slayer 71 for 11 h |
| 10 | Stack XP: Slayer-first block carries Att/Str/Def/HP (Att 95 by 10.0 h from Vannaka alone), RC+Mining, FM+WC, Fish+Cook, Smith+Magic superheat, Ranged+Prayer+HP; add ride-alongs for Crafting/Agility/Herblore (herb loot on slayer) | 0.5 + method gain | Section 2 side-XP table; the only blocks with no ride-along are Crafting 3.55, Agility 1.19, Herblore |

Sum of 1-10: ~21 h, so ~29 h projected; the remaining ~4 h to 2x must come from rate gains on Runecraft, Slayer, Herblore and Crafting (a Crafting method above 346k/h; Eadgar's Ruse +275k Herblore saves ~1-2 h; a Slayer plan holding 146k/h whole-plan).

## Data caveats

- Task-log unions give 21.27 h busy; plan-log walls sum to ~21.1 h; both exclude the 304-min bank task. `time-share.ts` prints minutes at 400 ms game time, not wall.
- The two VM gaps are inferred (no task logs, silent conductor transcript, a minutes-based stop firing early). Cause not logged.
- Xp-per-skill timelines are snapshot-bracketed (26 snapshots); `xpGained` in plan results undercounts killed runs.
- Slayer and Herblore forward rates are the weakest numbers; the roadmap does not state whether 146k/h is game or wall time.
- `prayer-99` (35 min wall) is in progress at the cutoff and counted as failed/zero-XP in raw tallies; I excluded it from the zero-XP total above (70 min).
