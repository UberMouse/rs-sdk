# conductor5 speedrun route (Iron Man, fresh account, all 99)

Status: design, 2026-12-21. Inputs: `conductor/docs/run-analysis-conductor4.md` (12bc263fc), `conductor/docs/route-runner-design.md`,
`conductor/roadmap.md` (Now, Max route, Experiments), `wiki/training/*.md`, `wiki/world/methods.ts`, `wiki/skills/*.md`,
`wiki/quests/*.md`, `conductor/plans/`, `conductor/saves/`, and the conductor4 run logs in `conductor/runs/conductor4/`.
Nothing here was run on a bot.

## 0. Units, the target, and a correction to the analysis (read first)

One unit throughout: **wh = wall hour at 200 ms ticks = 18,000 ticks**; **gh = game hour = 9,000 ticks (400 ms)**. 1 wh = 2 gh. Rates are XP per wh unless
marked `/gh`. A figure that `stats.ts`, a floor or a conductor3 run gives per game-hour is doubled here; a figure the 2026-12-21 runners gave per "h"
is already per wh (200 ms runs) and is used as is.

**Correction found while building this route.** The analysis (section 5, lower bound ~38 gh) treats the roadmap's 2026-12-21 rates as per game-hour.
They are per wall-hour at 200 ms. Evidence (the analysis itself marks them at >100% of floor, which a per-gh figure cannot be):
`conductor/runs/conductor4/2026-12-21T08-09-13-673Z-plan-ranged-dragons.ndjson`, `phase-end fight-magic-iron`, `tickMs 200`: Ranged +311,500, Prayer +43,500,
HP +102,968 in `durationMs` 716,592 = 0.199 wh, i.e. Ranged 1.565M/wh (783k/gh), Prayer 218k/wh. Also prayer-99 "239k/h, 318 kills/h" exceeds the
277 kills/gh floor (`wiki/training/prayer.md`); Slayer "146k/h" exceeds its ~85k/gh floor (roadmap row 1). So:

| Block | Analysis section 5 | Corrected (same rate, right unit) | Delta gh |
|---|---|---|---|
| Slayer 1.0M at 146k | 6.8 gh | 1.0M / 73k/gh = 13.7 gh | +6.9 |
| Prayer 0.53M at 239k | 2.2 gh | 4.4 gh | +2.2 |
| Ranged 1.0M at 1.2M | 1.2 gh | 1.7 gh | +0.5 |
| Herblore 130-160k modelled | 5.8 gh | 11.6 gh (needs Eadgar + stocked brewing to hold) | +5.8 |
| Everything else (RC 137k/gh, quests, superheat 1.54M/gh stated at 400 ms) | unchanged | unchanged | 0 |
| **Lower bound** | **~38 gh** | **~53 gh (26.7 wh)** | **+15** |

**The 2x target in exact units.**

| | Wall h | Ticks | gh |
|---|---|---|---|
| conductor4 projected elapsed (analysis section 5: ~50 h; 3.4 h at 400 ms, rest 200 ms) | 50 | 3.4 x 9,000 + 46.6 x 18,000 = 869k of clock | 96.6 of clock |
| conductor4 ticks actually used (36.3 gh measured to now, `time-share.ts`; remaining Prayer 373k, Smithing 551k, Slayer 846k, Herblore 922k, Magic 975k at corrected rates = ~3.1 + 1.4 + 11.8 + ~13 gh) | ~33 busy | **~585k** | **~65** |
| 2x on elapsed clock (the stated target) | **25 at 200 ms** | **450k of clock** | **50.0 of clock** |
| ... of which bot ticks at <=10% idle | 22.7 | 409k | 45.5 |
| 2x on ticks only ("tickrate is not a speed-up") | 16.3 | 292k | 32.5 |

So "25 wall h at 200 ms" = **exactly 50.0 game-hours of clock = 450,000 ticks, of which about 45 gh (409k ticks) can be route ticks**. The strict
tick-only reading (32.5 gh) is below the corrected lower bound (53 gh) and cannot be met by any method known today; it is not what this route aims at.

## 1. Result in one table

| | Ticks | wh | gh | vs conductor4 (50 wh elapsed, 65 gh ticks) |
|---|---|---|---|---|
| Baseline route, measured rates (section 2) | 507k | 28.2 | 56.3 | ticks 1.15x fewer |
| ... plus 15% overhead (5% idle, 10% failed runs; conductor4 lost 37.7% of plan wall to failures, 20.9% to VM, 13.6% idle) | 583k | 32.4 | 64.8 | **elapsed 1.54x faster: misses 2x** |
| Stretch: baseline minus the gap closers of section 6 (-82k ticks) | 425k | 23.6 | 47.2 | |
| ... plus 5% overhead | 446k | 24.8 | 49.6 | **2.0x: zero headroom** |

The honest reading: removing VM loss, between-run idle and failed runs (the route runner and shadow) gets ~1.5x; the last 1.3x has to come from five method
gains (section 6), each unproven, none with margin. The route below is ordered so that the proofs of those gains happen early on workers.

## 2. The route (50 legs, 6 parts)

Start state: fresh Iron Man (`conductor/saves/fresh-lumbridge.sav` shape), Lumbridge, 0 coins, QP 0. Plan names are files in `conductor/plans/`;
`MISSING:` marks a plan to build. Ticks = best measured (source cited) at 200 ms, game-minutes of 400 ms runs halved into ticks (1 gm = 150 ticks);
`est` = no measurement exists. Coins are bank deltas. "Side" = XP the leg gives other skills. 99 = 998,458 XP (`conductor/lib/xp.ts`).

### Part I: levels with no quest dependency (47.9k ticks, 2.66 wh)

| # | Leg (plan) | Start assumes | Until (persistent) | Ticks (source) | Coins | Side XP |
|---|---|---|---|---|---|---|
| 1 | `melee-chickens` | fresh, Lumbridge | Att, Str, Def >= 20 | 945 (6.3 gm, analysis section 5) | 0 | Prayer (bones buried), HP ~25 |
| 2 | `thieving-40` | combat 5+ | Thieving >= 40 and 660 coins held | 1,450 (1,090 measured on conductor5 for Thieving 40, plus ~360 measured for the 342 extra coins at ~1 coin/tick; conductor4w6 2026-12-21) | +~0.7k | Cooking ~34, Fishing 10, 14 shrimps |
| 3 | `melee40` | Att/Def 20, Al Kharid, 410+ coins | Att >= 40 and Def >= 40 | 1,190 (Steel scimitar: 1,187 and 1,186 measured on conductor4w6; Mithril 1,473, coins phase included) | -0.4k (Steel scimitar 400, 10 toll) | Str ~25, HP ~45 |
| 4 | `tools-food` | Fishing 20+, Cooking 25+, melee 40, ~230 coins, feathers banked at Al Kharid | Fishing >= 60, Cooking >= 55, 50 trout/salmon banked | 2,560 (measured on conductor4w6 from the end of leg 3: 232 bank-start, 91 axe, 178 rod, 1,112 fishing, 945 cook/bank) | -0.23k (steel axe 200, rod 5, 10 toll each way) | Cooking 55 |
| 5 | `thieving99` | 50 banked trout/salmon, combat 5+ | Thieving 99 and 60k coins banked | 7,575 (50.5 gm, roadmap Thieving row; 12 gm of it is coins) | +60k | none |
| 6 | `waterfall-armour` | combat 40+, Thieving 99 | the four armour pieces held (plan's own `until`) | 731 (conductor4w4, `lib:route5-before-waterfall`, 2026-12-21) | -~13k | none |
| 7 | `waterfall-quest` | prep done | `questDone('waterfall')` | 4,977 (conductor4w4, 2026-12-21; ~870 Golrie cellar fights, ~530 dungeon fights at combat ~50) | 0 | Att 343,750, Str 343,750 (Att/Str 83, `wiki/quests/README.md`) |
| 8 | `catherby-swordfish` | Fishing 60+, Cooking 55+, combat 5 | Fishing >= 91 | 8,640 (Fishing 68-91 +466.5k in 48 gm, roadmap Fishing row) | -0.1k harpoon | Cooking to ~93 |
| 9 | `catherby-shark-fallback` | Fishing 91 | Fishing >= 99 and Cooking >= 99 | 4,230 (91-99 in 28.2 gm; conductor4 live: one 979 s wall run, 92 -> 99 and 81 -> 99) | 0 | banks sharks (Slayer food, section 3) |
| 10 | `fm-wc-99` | combat 45+ (Waterfall gives ~70), 201 coins | FM 99 and WC 99 | 7,800 (52 gm, analysis section 2; WC 900k + FM 852k) | -201 | none (WC/FM both 99) |
| 11 | `agility-99` | 28+ swordfish/tuna banked | Agility 99 | 10,740 (35.8 min wall, roadmap Agility row) | 0 | none |

**Measured on conductor5 (2026-12-21, legs 1-5):** 16.0k ticks against 14.5k estimated. Per leg, actual (estimate):

| Leg | Actual ticks | Estimate | Note |
|---|---|---|---|
| melee-chickens | 1,013 | 945 | |
| thieving-40 | 1,090 | 1,395 | |
| melee40 | 3,019 | 1,440 | Most of the overrun: thieving-40 leaves ~371 coins, the Mithril scimitar costs 1,040, and Al-Kharid warriors pay only ~1.2 coins/tick (~2,000 ticks) |
| tools-food | 3,583 | 3,150 | Includes one failed run: buy-rod with 3 coins after the 10-coin Al Kharid toll |
| thieving99 | 7,215 | 7,575 | |

The conductor5 drafts (`conductor/runs/conductor5/plans/`) are superseded by the plans below. **Fixed (conductor4w6, 2026-12-21, from `lib:fresh-thieving40`):** `thieving-40` now ends with 700 coins held, `melee40` buys the Steel scimitar (Mithril was slower from the same save: 1,473 ticks against 1,187; the Steel's saved warrior time outweighs its slower kills) and `tools-food` is fresh-safe (Fishing 20, feathers from the Al Kharid bank). Chain measured: leg 2 top-up +394 ticks, melee40 1,186, tools-food 2,558 (Fishing 67 at the stop). Strength stays at 20 until leg 7; the Waterfall reward supplies it.

### Part II: unlock quests, lumps, Crafting, Fletching (56.9k ticks, 3.16 wh)

| # | Leg | Start assumes | Until | Ticks (source) | Coins | Side XP |
|---|---|---|---|---|---|---|
| 12 | `rune-mysteries` | Lumbridge | `questDone('runemysteries')` | 800 (321 s at 400 ms, `wiki/quests/rune-mysteries.md`) | 0 | RC unlock |
| 13 | `restless-ghost` | none | quest done | 750 (301 s) | 0 | Prayer 28,125 (47) |
| 14 | `priest-in-peril` | RM done, 50 rune essence, pot, pickaxe, 2 coins (plan `needs`) | quest done and Drezel talk (stage 61) | 1,800 est (analysis section 3: 2 ok runs, 19.8 min incl 15.4 failed) | -2 | Prayer 35,150; Morytania; Wolfbane |
| 15 | `druidic-ritual` | 3+ food, combat 5+ | `questDone('druid')` | 1,350 (~9 min, `wiki/quests/druidic-ritual.md`) | 0 | Herblore 6,250 |
| 16 | `jungle-potion` | Druidic done, 30 coins | quest done | 985 (197 s wall live, `wiki/quests/jungle-potion.md`) | -30 | Herblore 19,375 (Herblore ~42, enough for Eadgar's 31 base) |
| 17 | `observatory` | none | quest done | 685 (274 s) | +0 | Crafting 56,250 + one 21,875 combat stat |
| 18 | `murder-mystery` | pot | quest done | 500 (198 s) | +2,000 | Crafting 35,150 |
| 19 | `crafting80` | 200 coins | Crafting >= 80 | 8,400 (28 min wall, roadmap Crafting row) | -200 | Crafting ~267k, strings banked for Fletching |
| 20 | `ks-prep` | combat 55+ (Att/Def 40+, Att/Str 83) | 2 iron bars, redberry pie, clay (plan's) | 2,244-2,305 (proven from `route5-before-ks`, 3 runs, incl. ~410 walk from Seers; kit: pickaxe, 100 coins, 8 sharks for the White Wolf pass) | -16 | Smithing ~4.4k (Smithing 22), Mining 22.9k (**Mining 43**, so coal for EW is minable) |
| 21 | `knights-sword` | ks-prep done, Mining 10; kit: pickaxe, 10 sharks | quest done | 1,790-1,965 (proven from `route5-before-ks`, 5 runs, no death at HP 50; waits for Sir Vyvin to leave the cupboard) | 0 | Smithing 318,125 (82) |
| 22 | `ew-prep`, `elemental-workshop` | Crafting 20, Mining 20, Smithing 20 (mid-quest checks); `ew-prep` buys hammer, needle, thread and mines 10 coal at the Seers coal rocks (kept over the Dwarven Mine, which was slower beside one or two rivals: `wiki/skills/mining.md`); kit: pickaxe, sharks; the key is cut with the wielded scimitar | quest done | 640-730 (ew-prep) + 622 (quest) = ~1,300 (proven, 4 runs) | -3 | Crafting 125k, Smithing 125k (Smithing 87) |
| 23 | `imp-catcher` | none | `inv('Amulet of accuracy')` and quest done | 3,720 (24.8 min at 400 ms, analysis section 3) | 0 | Magic 21,875 (44), Str 52k |
| 24 | `merlins-crystal` | combat 40+ (Mordred 39) | quest done | 2,000 est (10.5 min for 5 runs) | 0 | none (Excalibur) |
| 25 | `holy-grail` | Merlin done, Excalibur | quest done | 2,000 est (12.2 min for 3 runs) | 0 | Prayer 275,000, Def 382,500 (Def 85, Prayer ~83) |
| 26 | `lost-city` | WC 36, Crafting 31, combat 70, knife | `questDone('zanaris')`; Dramen staff held | 3,000 est (332 s quest + errands; analysis section 3: 5 ok/3 failed, 21 min) | 0 | none |
| 27 | `flax-gnome-spin` | Crafting ~88 after lumps | Crafting >= 99 | 13,400 (515k XP at 692k/wh: 901,875 XP in 78.1 min wall, roadmap Crafting row) | 0 | none |
| 28 | `fletch-99` | Crafting 99 strings banked (>= 474), steel axe | Fletching >= 99 | 13,500 (45 min wall, roadmap Fletching row) | 0 | WC wasted (99) |

**Measured on conductor5 (2026-12-21, route draft `part1c`, legs 11-19):** agility-99 11,042 (10,740 est), rune-mysteries 1,023 (800), restless-ghost 880 (750), priest-in-peril 2,998 (1,800), druidic-ritual 1,798 (1,350), jungle-potion 1,144 (985), observatory skipped (planks, bronze bar and molten glass have no plan source), murder-mystery 224 (500; after the Carol-door fix, 07307383c), crafting80 6,421 (8,400). About 25.5k ticks against 25.8k estimated. Gaps found: agility-99 ends inside the Wilderness (a leave step is needed), priest-in-peril needs a bank prep (Pot, pickaxe, coins, food: `needs` are not withdrawn), and it drops the Pot that murder-mystery needs.

### Part III: coins, food, Dragon longsword, Dusty key (22.8k ticks, 1.26 wh)

| # | Leg | Start assumes | Until | Ticks | Coins | Side |
|---|---|---|---|---|---|---|
| 29 | `knight-coins` (param: target 190k, now constant 100k in the plan) | Thieving 99, fish banked | `bank('Coins') >= 190000` | 11,060 (165k in 46.8 min wall = 14,040 ticks, roadmap Now row 1; 130k needed) | **+130k** (bank 190k) | Thieving wasted (99) |
| 30 | `MISSING: food-stock` (copy of `catherby-shark-fallback` ending on `bank('Shark')+bank('Swordfish') >= N`) | Fishing/Cooking 99 | N cooked fish banked (N sized in section 3) | 9,000 est (conductor4's food-stock + Catherby cook: 35 min wall = 10,500 ticks, analysis section 4 #7) | 0 | Fish/Cook wasted |
| 31 | `buy-dragon-longsword` | Dramen staff, 100k, Att 60+, Mithril platebody + platelegs held | `runs('bank-end')`, Dragon longsword worn | 1,500 est (6 failed runs in conductor4; save missing, section 5) | **-100,000** | none |
| 32 | `dusty-key` | combat 47+, Att/Str 83 | `inv('Dusty key')` | 1,200 est | 0 | none |

Mithril platebody/platelegs/Elemental shield: shield from leg 22, mithril from the conductor4 gear errand (12.4k gp, roadmap/analysis section 2 Slayer row);
this route buys it inside leg 31's start state (budget below). Coin budget for leg 29: Dragon longsword 100,000 (`wiki/shops/jakut.md`) + gear 12.4k +
750 iron arrows ~5.2k (300 = 2,082 gp, roadmap Ranged row) + staves 3k + death runes ~4.4k (145 x 30 gp, `wiki/shops/bettys-magic-emporium.md`) +
700 natures 63,000 (`conductor/plans/magic-guild-natures.ts` header: 700 = 63,000) = ~188k = 60k (leg 5) + 130k (leg 29). Laws for teleports ~16k come from Slayer
drops (see section 6 C4); no coin leg is sized to them.

### Part IV: Ranged, then Prayer at the same dragons (56.7k ticks, 3.15 wh)

| # | Leg | Start assumes | Until | Ticks (source) | Coins | Side |
|---|---|---|---|---|---|---|
| 33 | `ranged-prep` | combat 5+ | Ranged >= 40 | 995 (398 s, roadmap Ranged row) | -small | Prayer/HP small |
| 34 | `ranged-bow` | Fletching 80, WC 75, Ranged 50 path | strung Magic shortbow held | 1,500 est | 0 | Fletching/WC wasted |
| 35 | `ranged-dragons` | Dusty key, bow, 750 iron arrows (bought in-plan) | Ranged >= 99 | 15,000 (982k XP at the 1.2M/wh flick rate, journal 07:06; 1.565M/wh measured at 90-99 in the log cited in section 0) | -5.2k | Prayer ~137k (3.2x the +43.5k seen per 311k Ranged), HP ~300k |
| 36 | `prayer-99` | Prayer ~88, Att 60+, Dragon longsword, Mithril set, Elemental shield, Dusty key | Prayer >= 99 | 39,200 (520k at 239k/wh, journal 2026-12-21 08:47 and 09:14) | -food | Att/Str/Def to 99 (~1.5M/wh melee, conductor3 baby blues 764k/gh), HP ~250k/gh |

### Part V: Slayer (134.8k ticks, 7.49 wh)

| # | Leg | Start assumes | Until | Ticks | Coins | Side |
|---|---|---|---|---|---|---|
| 37 | `slayer-vannaka` | combat 70+, PiP done, sharks banked | Slayer >= 60 | 18,000 est (conductor4: 1 -> 60 in ~95 min mixed incl. gear and debugging, roadmap Slayer row; 33k/gh stats; 66k XP) | -food | HP, Def; herbs |
| 38 | `slayer-chaeldar` | Slayer 60, combat 70+, Dramen staff, Dragon longsword, Prayer 43+, sharks | Slayer >= 99 | 116,800 (932k at 143.7k/wh, roadmap Slayer row "worker rework"; basilisks 232k/wh over 13 min) | -food; + loot coins/natures/laws | HP 99; herbs (section 6) |

### Part VI: Herblore, Mining/Magic/Smithing, Runecraft (187.2k ticks, 10.40 wh)

| # | Leg | Start assumes | Until | Ticks | Coins | Side |
|---|---|---|---|---|---|---|
| 39 | `death-plateau` | none (steel claws) | quest done | 1,500 est | 0 | Att 75,000 (wasted) |
| 40 | `troll-stronghold` | Death Plateau, Agility 15, climbing boots | quest done **with Eadgar freed** (the plan frees Godric only, `wiki/quests/eadgars-ruse.md`) | 1,150 (460 s at 400 ms) | 0 | none |
| 41 | `MISSING: eadgars-ruse` (draft `conductor/runs/questw6/plans/eadgars-ruse.ts` parked after 3 ridge deaths) | Herblore 31, DP + TS done, Prayer 40+ (Protect from Missiles), melee 99 | quest done | 4,500 est | -small | **Herblore 275,000** (80) |
| 42 | `MISSING: herblore-supply` (one-off stock: 500 Vial of water at East Ardougne, Eye of newt at Port Sarim 300 + Taverley 800, `wiki/skills/herblore.md`) | coins ~10k est | `bank('Vial of water') >= N` and `bank('Eye of newt') >= N` | 3,600 est | -~10k est | none |
| 43 | `MISSING: herblore-loop` Edgeville variant (area ~(3110,9936), Edgeville bank; the plan is Taverley) | Herblore 80, melee 99, Dragon longsword | Herblore XP target met (`level`) | 81,000 (1,300 herbs at 287 herbs/wh Edgeville, `wiki/skills/herblore.md` worker 2026-12-21) | -food 0 | melee/HP wasted |
| 44 | `herblore-finish` (bank brew: withdraw 9, brew, repeat) | herbs + Vial + Eye banked | Herblore >= 99 | 15,500 est (1,550 herbs x ~2 s: clean 0.83 s/herb, `wiki/skills/herblore.md`) | 0 | none |
| 45 | `iron-ore-bank-khazard` | Mining 15+, pickaxe | `bank('Iron ore') >= 700` | 8,000 est (680 ore x 875 XP = 595k Mining; bank method 544k/gh = 1.09M/wh measured, `wiki/training/mining.md`) | 0 | Mining ~595k (99 with leg 47) |
| 46 | `earth-runecraft` (hunt phase) | free slots, Rune Mysteries | `inv('Earth talisman')` | 1,800 est (one drop in 172 s at Varrock men, `wiki/skills/runecraft.md`) | 0 | Str/HP small |
| 47 | `earth-runecraft-28` (now beaten by `body-runecraft`, see `route-joint.md`) | Earth talisman, adamant pickaxe (3.2k at Nurmof) | Runecraft >= 99 | 61,900 (998k at 290k/wh, roadmap Runecraft row "~290-310k RC/h wall") | -3.2k | **Mining to 99** (105k/gh) |
| 48 | `magic-blast-giants` | Magic 44, Staff of air, death runes | Magic >= 66 | 2,650 (1,145 ticks measured + ~1.5k prep, roadmap Now row 2) | -7.4k | HP small |
| 49 | `magic-guild-natures` | Magic 66, no natures held, coins 85k | `inv('Nature rune') >= 820` | 800 est | **-83.6k** (700 = 63k; 820 = 83.6k, plan header) | none |
| 50 | `superheat-banked-west` | Magic 66, Smithing 87, 700 iron ore + natures banked, Staff of fire, hammer | Magic 99 and Smithing 99 | 4,750 (680 casts at 25 per 137 ticks = 3,727 + 1,000 walk, plan header) | 0 | **Smithing 87 -> 99** (937 XP/cast incl platebody, plan header) |

**Totals by part (ticks):** I 48,675; II 56,890; III 22,760; IV 56,700; V 134,800; VI 187,150 = **506,975 (28.2 wh, 56.3 gh)**.

### Why this order (what each placement buys)

Superseded: this is the order planned on 2026-12-21. The order played is in `conductor/routes/ironman*.ts` (parts 1 to 9); read it there. There, Herblore (part 7) comes before Slayer (part 8).

- Combat skills are carried, not trained: Waterfall (leg 7, 687k Att/Str in 2.4k ticks) and Grail (leg 25, Def 382k) get 83/83/85 for the quest gates (KS combat 55, Lost City 70, Chaeldar 70);
  prayer-99 (leg 36) then trains Att/Str/Def to 99 at ~1.5M/wh (1.5M x 2.2 wh = 3.3M for the 1.9M needed) and HP ~250k/gh; Slayer finishes HP. No dedicated melee hour after leg 3.
- Digsite is dropped. Mining ore (leg 45, 595k) + essence mining (leg 47, ~105k/gh x 61.9k ticks = ~720k) reach 99 without it; Digsite's 0.39 gh for 382k Mining + 50k Herblore is a wash against that and Herblore time.
- Air runecraft is gone (conductor4: 81 min at 46k RC/h, waste item 5): the Earth talisman hunt (leg 46) runs once with free slots, before any essence. Mining 70+ at the start of leg 47 (legs 45, 21) lifts the model floor from 134k to 186k/gh (`wiki/training/runecraft.md`).
- Quests before Slayer/Herblore: they gate (RM -> PiP -> Morytania/bloodveld; Lost City -> Zanaris/Chaeldar/Dragon longsword; RG -> Prayer 43 for the flick). Quests whose XP pays below the main method are skipped (section 4).
- Slayer before Herblore and the Magic block: its herbs, natures, laws and coins land in the bank first (section 6 C2/C4), and the Magic block needs the natures and coins anyway.
- Fletching after Crafting 99: the strings are a by-product of the flax loop (the plan banks them); conductor4 ran Fletching at 11.3 h and Crafting 99 at 23.1 h, so strings had to be made twice.

## 3. Food and gear sizing (Slayer is the consumer)

- Cooked fish for Slayer: conductor4's data: 24-28 fish per Canifis/Zanaris restock trip, nechryael 28 swordfish in 3 min (`wiki/skills/slayer.md`), bloodveld ~3.4 swordfish/kill at Def 64. At Def 99 + Dragon longsword + Protect flick the plan runs "0 food" at baby blues (journal 09:14) and far less elsewhere. Budget N = 600 cooked sharks/swordfish (est: 932k Slayer XP over ~1,000 kills, ~0.6 fish/kill) and let the first Slayer digest correct it; leg 30 is cheap to re-run. The conductor4 food-stock leg was 35 min wall for 1.04M Fishing + 0.9M Cooking XP, mostly wasted XP, so size it to the table, not "until tired".
- Gear (one errand, inside leg 31's budget): Dragon longsword 100,000 at Jakut (`wiki/shops/jakut.md`), mithril platebody/platelegs, Elemental shield (leg 22). The Dragon longsword's value is unclear because of the unit problem: the journal A/B quotes arm A 239k Prayer/h against the conductor3 Excalibur baseline 112k/h, but 112k is per game-hour (400 ms, conductor3) and 239k per wall-hour (200 ms), so like for like it is 119k/gh vs 112k/gh, a 7% gain, not 2.1x. Its remaining value is Slayer ("DL + sharks make it ~6 h", roadmap Now row 1) and the flick's 0 food. **Prove it on one worker (section 7, P2: same save, Excalibur vs Dragon longsword, one log unit) before spending 100k; if it is only worth ~7%, leg 29 shrinks to ~90k (-5k ticks) and leg 31 is dropped.**

## 4. Quests: the minimal set, in prepped order

QP on route: RM 1, RG 1, PiP 1, Druidic 4, Jungle 1, KS 1, EW 1, Imp 1, Merlin 6, Grail 2, Lost City 3, Waterfall 1, DP 1, TS 1, Eadgar 1, Observatory 2, Murder 3 = **31 QP**
(QP values from `wiki/quests/README.md`). Dragon Slayer (32 QP at the Champions' Guild door) is not on the route: the anti-dragon shield only matters for dragon tasks
(Chaeldar's dragons are replaced at Turael, baby blues do not breathe fire, `roadmap.md` Now row retro #7); +Cook's Assistant (1 QP, `cooks-assistant`) if it is ever wanted.

| Quest | Plan | Why it is on the route | XP taken | Gate it opens |
|---|---|---|---|---|
| Rune Mysteries | `rune-mysteries` | Runecraft; PiP essence | none | essence mine teleport |
| Restless Ghost | `restless-ghost` | Prayer 43+ for the flick | Prayer 28k | Protect from Melee |
| Priest in Peril | `priest-in-peril` | Morytania, bloodveld, Slayer Tower | Prayer 35k | Chaeldar spots |
| Waterfall | `waterfall-armour`, `waterfall-quest` | 687k Att/Str in 2.4k ticks | Att/Str 83 | combat gates for 20-26 |
| Druidic Ritual, Jungle Potion | `druidic-ritual`, `jungle-potion` | Herblore 31 for Eadgar + 25k | Herblore 25.6k | Eadgar start |
| Observatory, Murder Mystery | `observatory`, `murder-mystery` | Crafting 91k in 1.2k ticks (4.6M/wh, best Crafting in the game) | Crafting 91k | none |
| Knight's Sword | `ks-prep`, `knights-sword` | Smithing 82 in 2.5k ticks | Smithing 318k | EW |
| Elemental Workshop | `elemental-workshop` | Crafting 125k + Smithing 125k in 1.5k ticks | both | Elemental shield |
| Imp Catcher | `imp-catcher` | Magic 44 (superheat, blast) | Magic 22k | none |
| Merlin's Crystal, Holy Grail | `merlins-crystal`, `holy-grail` | Def 382k + Prayer 275k in 4k ticks | Def, Prayer | none |
| Lost City | `lost-city` (+ `recut-dramen` if the staff is lost) | Zanaris: Chaeldar, Dragon longsword | none | Zanaris |
| Death Plateau, Troll Stronghold, Eadgar's Ruse | `death-plateau`, `troll-stronghold`, `MISSING: eadgars-ruse` | Herblore 275k (saves ~1.9 wh at the Edgeville loop's ~143k XP/wh) | Herblore 275k | none |

Skipped, with the reason (rate of the lump vs the method it displaces, per wh): Digsite (Mining 382k + Herblore 50k in 3.5k ticks; Mining comes free from legs 45/47, Herblore 50k = ~0.4 wh and the quest 0.2 wh: even);
Grand Tree (Attack 460k + Agility 197k + Magic 54k, 5 QP, Black Demon 172 at ~8k+ ticks est: not proven without rune gear; would replace Imp Catcher if the fight is safe, saves ~0.1 wh);
Shilo (Crafting 97k in ~9k ticks = 0.4M/wh, flax is 0.69M/wh); Nature Spirit (Crafting 75k in 1.8k ticks, equal to flax; skip unless proof is free);
Fremennik Trials (70k x 10 skills, 4.7k ticks: of those only Crafting/Fletching/Agility/Fishing are non-free, ~280k = 0.4 wh vs 0.26 wh cost: even, plus 3 mid-quest skill gates); Temple of Ikov (20 limpwurt roots);
Fight Arena, Tree Gnome Village (Attack, free via prayer-99); Dwarf Cannon (88k Crafting/h); Tourist Trap (Smithing/Fletching pick 232k: superheat covers Smithing in 0.25 wh); Sea Slug, Fishing Contest (Fishing 99 by leg 9);
Shades of Mort'ton (Herblore 58k + Crafting 50k): worth building if its plan is cheap, section 6 C2.

## 5. Per skill: method, rate, why it beats conductor4, gap to best known

| Skill | Method (plan) | Rate (per wh) | Wh in route | Why it beats conductor4 | Best known / gap and what closes it |
|---|---|---|---|---|---|
| Attack | Waterfall 83, prayer-99 melee, Slayer carry | Waterfall 687k in 2.4k ticks; prayer-99 melee ~1.5M/wh | 0 dedicated | conductor4 spent 17.2 h reaching 99 and ran waterfall twice (99 min first pass) | none; Waterfall prep must be proven first (item P1) |
| Strength | same | same | 0 | conductor4 Str 99 at 19.6 h | none |
| Defence | Grail 85, prayer-99 | Grail 383k in 2k ticks | 0 | same | none |
| Hitpoints | prayer-99 + Ranged + Slayer | ~250k/gh prayer-99, ~300k from Ranged | 0 | conductor4 reached HP 99 last (30.6 h), after ranged | Slayer must be fought with HP not maxed first: it is, because legs 35-36 come first |
| Prayer | RG + PiP + Grail lumps (338k), Ranged side ~137k, prayer-99 | 239k/wh (journal 08:47 / 09:14), Prayer side of ranged 218k/wh | 1.08 (prayer-99 only) | Dragon longsword kit from the first run (conductor4 ran Excalibur 112k first); no ranged-dragons preflight failures | floor 207k/gh = 414k/wh; 57% now; closes: 390 kills/h variant (journal "w3"), `respawnWait`, kill walking; or Slayer bones (unmeasured, section 6 C3) |
| Ranged | `ranged-prep`, `ranged-bow`, `ranged-dragons` flick | 1.2M/wh flick (journal 07:06), 1.565M/wh at 90-99 | 0.97 | conductor4 started it at 28.5 h and ran plain 494k/gh first | floor 1.15M/gh; 53% of floor on 1.2M/wh; closes: adamant/rune arrows (Smithing 90 rune heads, +31% max hit, roadmap Now row 3) |
| Magic | Imp 44, `magic-blast-giants` 66, superheat 99 | 2.18M/gh = 4.36M/wh modelled, never run on the bot | 0.37 | no Watchtower (dropped, roadmap skeptic audit); natures from the Guild store once | **unmeasured on the bot**; run the per-cast experiment first (roadmap Experiments, item P7) |
| Smithing | KS 318k + EW 125k, superheat iron platebodies | 1.54M/gh = 3.08M/wh modelled (plan header, 400 ms) | 0.26 | two lumps in 0.27 wh instead of conductor4's 3 failed/unrun | Magic needs 680 casts vs Smithing ~600: they finish together |
| Mining | Mining ore (leg 45) + essence mining (leg 47) | Khazard iron ~1.09M/wh (bank method, measured 544k/gh), essence 210k/wh side | 0.45 (leg 45 only) | conductor4 got Digsite 390k + essence 672k; same, minus Digsite | iron-se-varrock-drop 1.17M/gh measured at 99; the bank variant is 50% of floor, closes with a drop+inventory-ore variant if ore needs are lower |
| Runecraft | Earth talisman hunt first, `earth-runecraft-28` | 290-310k/wh (roadmap RC row; stats --methods 137k/gh = 83% of floor) | 3.54 | conductor4: 5.18 wh (air 81 min at 46k + hunt 23 min + failed hunts); no air, hunt first, Mining 70+ first | floor 186k/gh = 372k/wh; closes: 28th essence slot (+10%), idle in the Aubury walk |
| Herblore | quest lumps (Druidic, Jungle, Eadgar 275k), Slayer herbs, Edgeville druids, stocked bank brew | Edgeville 287 herbs/wh, ~450 XP/herb = 130k/wh; brew from stock ~2 s/herb | 5.56 | conductor4 measured 33k/wh (cleaning only) and had 922k left | **the largest unproven block**; closes: kill speed (item C2), Shades 58k, a second potion type (Restore with red spiders' eggs, 1,562 XP) |
| Slayer | `slayer-vannaka` to 60, `slayer-chaeldar` | 143.7k/wh worker rework (roadmap); old plan 41.5k/wh (same A/B); basilisks 232k/wh | 7.49 | conductor4 had no working plan for 11 h and 61k/gh (=122k/wh) stats; rework + Dragon longsword + Prayer flick from the start | floor ~85k/gh = 170k/wh; mean 143.7k is 85% of it. Closes only by spot choice and fewer restock detours (C1) |
| Crafting | lumps (Obs, Murder, EW = 216k), `crafting80`, `flax-gnome-spin` | flax 692k/wh | 1.20 | conductor4: 3.55 gh (1.78 wh) with only EW as a lump | floor 490k/gh = 980k/wh; 71%; closes: bank share is 15% of the loop (staircase transitions) |
| Fletching | Seers willow longbows with banked strings | 890k/gh = 1.78M/wh stats, ~1.18M/wh real (45 min wall) | 0.75 | conductor4 same plan | adamant axe (Smithing 71, one trip) +30-50% chop speed, ~0.25 wh |
| Woodcutting, Firemaking | `fm-wc-99` | 900k/852k per 52 gm | 0.43 | same | none worth taking |
| Fishing, Cooking | `tools-food`, `catherby-swordfish`, `catherby-shark-fallback` | 880k/gh = 1.76M/wh at 91-99; 580k/gh at 68-91 | 0.80 | no 55-min food-stock overshoot (+1.04M Fishing wasted) | Fishing Guild variants unmeasured (floor 791k at 68, `wiki/training/fishing.md`) |
| Agility | `agility-99` (gnome to 52, Wilderness 52-99) | 1.10M/gh = 2.2M/wh | 0.60 | same | none |
| Thieving | `thieving-40`, `thieving99`, `knight-coins` | knights 5.19M/gh stats = 10.4M/wh; 212k gp/wh | 0.42 + 0.61 (coins) | one coin leg sized to need (190k bank) instead of 3 runs + 12 min overshoot (conductor4 165k vs 100k planned) | 74% of 7.0M/gh floor; knights outside area cost ~114 idle ticks (Now row 1) |

## 6. Gap closers (the stretch to 2.0x) and risks with fallbacks

The baseline sums to 507k ticks. Closers (ticks saved, source of the assumption):

| ID | Closer | Saves (ticks) | Assumption and how it is proven |
|---|---|---|---|
| C1 | Slayer mean 144k -> 185k/wh (nearest-bank spots, parked spots, Zanaris restock bypassed (`restock-zanaris-bank` costs 452-689 ticks/leg, analysis section 4 #12), Dragon longsword + sharks) | 25,000 | basilisks held 232k/wh for 13 min (`wiki/skills/slayer.md`); proof: first two Chaeldar digests, `stats.ts --phases` |
| C2 | Herblore kill phase 795 -> 1,300 kills/wh (stand on the 11-spawn centre, `targetRange: visible`), Shades +58k Herblore, plan-built second potion (Restore) | 27,000 | roadmap Experiments "Druid kill speed" (baseline 450 kills/h, ceiling 1,080/gh); proof on a worker with `herblore-pack` |
| C3 | Prayer from Slayer bones: if the Slayer plan buries bones worth >= 60k Prayer/wh, prayer-99 shrinks to a top-up | 7,000 (expected; 0 to 39k) | roadmap Experiments row 1: measure from the first Slayer digest |
| C4 | Coins: Slayer loot funds the natures and laws (turoth: 0.88 natures/kill, kurask 2.1/kill, `server/content/scripts/drop tables/scripts/slayer_monsters.rs2` ~400-440; coins 44-132 x 25-35/128 per kill). Leg 29 target drops from 190k to ~150k | 7,000 | the Slayer plan must loot natures/laws/coins (not stated in its header); proof: count in the first 3 tasks |
| C5 | Prayer-99 at the 390 kills/wh variant (journal "w3") instead of 318 | 7,000 | journal 09:14 |
| C6 | RC: 28 essence slots (hunt the talisman first, bank the runes on arrival), Mining 70+ first | 5,400 | roadmap RC row gap text |
| C7 | Adamant axe (Smithing 71 after leg 22; one Dwarven Mine + Falador trip) before legs 10, 28 | 2,700 | roadmap Experiments "Adamant axe" (model +50% on oaks) |
| C8 | Failed-run overhead 10% -> 5% by shadow proofs; idle 5% (route runner) | (overhead, 21,000 ticks at 425k) | route-runner-design.md B; conductor4 lost 37.7% of plan wall to failures |
| | Sum of C1-C7 | **81,760** | |

Stretch total: 507k - 81.8k = **425k ticks (23.6 wh, 47.2 gh)**; with 5% overhead 446k = 24.8 wh = 2.0x. Anything that fails below its row pushes the elapsed back over 25 wh.

### Riskiest legs

| Leg | Number at risk | Worst plausible | Cost over baseline (ticks) | Fallback |
|---|---|---|---|---|
| 38 Slayer Chaeldar | 143.7k/wh worker A/B (the old plan was 41.5k/wh on the same save) | stats whole-plan 61k/gh = 122k/wh -> 7.6 wh; old plan 41.5k/wh -> 22 wh | +20k to +270k | first digest below 100k/wh: stop, `plan-view.ts`, fix. Keep Turael/Vannaka for kinds with no spot. Do not start leg 38 until the shadow has run it at 100 ms and 3 tasks pass. |
| 43-44 Herblore | 287 herbs/wh x 450 XP/herb is a worker window of 39 min; measured whole loop 33k/wh | Taverley, no stock, no Eadgar: ~17 wh | +100k to +180k | Eadgar first (leg 41, -1.9 wh); stocked brewing (leg 42) -0.9 wh; if Edgeville still < 90k XP/wh after a worker hour, fall back to Taverley herbs plus Shades and pay ~2 wh more |
| 47 Runecraft | 290k/wh (conductor4 average 69 -> 99, incl. a worse early level) | 137k/gh stats = 274k/wh -> 3.6 wh | +5k | 25 essence instead of 28; still within 0.2 wh |
| 50 superheat | modelled 1.54M Smithing/gh and 2.18M Magic/gh, 1,325 Magic and ~937 Smithing per cast; "312 per cast" conflict (roadmap Experiments) | if 312 Smithing/cast: 1,770 casts, 1,770 natures | +10k ticks, +110k coins | run the per-cast experiment on a worker before leg 29 is sized; if 312, Magic is not the limit and natures double (coins +60k: one more `knight-coins` leg, +5k ticks) |
| 36 prayer-99 | 239k/wh was one journal A/B on w3, plan "in progress" at the analysis cutoff | 120k/wh (if the unit is wrong) | +40k | prove with the log, not the journal (item P2); if 120k, Prayer takes 4.4 wh and the Dragon longsword is not worth buying for it |
| 26 Lost City, 22 EW, 7 Waterfall | failures 3/8, 5/8, 13/20 in conductor4 | repeat of those | +1k to +10k | each needs the prepped start state and a supplies lint (shadow proof) |

## 7. Prove before the bot needs it

The shadow lookahead runs the route from `fresh-lumbridge` at 100 ms ticks, so every leg gets proven from its real predecessor state. This list is the legs for which that is not
enough: a plan that has never run from a conductor5-shaped start, or a MISSING plan. "Save" is the library save to iterate from after a shadow finding.

| ID | Leg | Why unproven | Save (existing in `conductor/saves/`, or to build) |
|---|---|---|---|
| P0 | unit audit | section 0: confirm per-wh units on 3 more logs before any rate is trusted | none (read `ndjson` logs) |
| P1 (**proven 2026-12-21, 2da93eb88: 5,708 ticks, both plans done first time**) | 6-7 Waterfall | 20 runs / 7 ok in conductor4; first pass 99 min; prep lives in `waterfall-armour` + `lib/waterfall.ts` | existing `waterfall-start`, `waterfall-island`, `waterfall-pillars`, `waterfall-tomb`; build `route5-before-waterfall` (Att/Def 40, 1k coins) |
| P2 | 36 prayer-99, 31 Dragon longsword | arm A is on a worker only; conductor4's run was in progress; 6 failed `buy-dragon-longsword` | existing `ranged95-magic-bow`, `slayer-c70`; build `route5-dl-ready` (Dramen staff, 100k, mithril set, Att 60+, Zanaris) |
| P3 | 20-22 KS, EW | KS died at combat 55 (Att 40/Str 47/Def 40); EW 5/8 failed | built `route5-before-ks` (Att/Str 83, Def 40, HP 50, mithril/adamant worn, sharks + pickaxe + 60k banked); `ks-prep`, `knights-sword`, `ew-prep`, `elemental-workshop` proven from it (leg 22 gains an `ew-prep` step before `elemental-workshop`) |
| P4 | 26 Lost City | 3/8 failed; Dramen staff lost once | existing `lost-city-start`; build `route5-lost-city` (Crafting 31, WC 36, combat 70) |
| P5 | 37-38 Slayer from Slayer 60/melee 99/DL | the rework is a worker A/B; `plan requires a task with a spot` failures (monkeys, bronze dragons) | existing `slayer-chaeldar-start`, `slayer-c70-pip61`, per-task `slayer-*-task`; build `route5-slayer-60` (melee 99, DL, 600 sharks) |
| P6 | 41 Eadgar's Ruse | MISSING plan; 3 deaths on the ridge | existing `eadgars-ruse-start` (Att/Str/Def 85, Prayer 99, Agility 30, Herblore 31); the plan must be rewritten and proven at melee 99 |
| P7 | 42-44 Herblore (Edgeville, stocked brew) | MISSING variants; only Taverley and cleaning-only measured | existing `herblore-pack`; build `route5-herblore-edgeville` (Herblore 80, melee 99, DL, 2k vials + eyes banked) |
| P8 | 45-47 iron ore, RC | `iron-ore-bank-khazard` unmeasured; RC measured from air-first | existing `runecraft-ready`, `rune-mysteries-done`, `khazard-superheat`; build `route5-rc-start` (Mining 75, adamant pickaxe) |
| P9 | 48-50 Magic block | blast-giants and natures on workers; `superheat-banked-west` landed 10:00Z, never run on the bot | existing `magic-blast-giants-start`, `magic-66-yanille`, `superheat-87-west`, `superheat-87`; run the per-cast experiment (Smithing/cast 312 vs 937) first |
| P10 | 30 food-stock | MISSING | none; the shadow produces it |
| P11 | 29 `knight-coins` target | the plan's `until` is a constant 100k; make it a param | existing `ardougne-knights-t72` |
| P12 | 4, 10, 19, 27, 28 order change | all ran in conductor4 but in another order and from a different state (fm-wc-99 needs combat 45+, fletch-99 needs strings, tools-food needs Fishing 30/Cooking 25 at start) | existing `fresh-lumbridge`, `seers-willow-fletch`, `gnome-course-start`; shadow-only |

## 8. Fallbacks that change the order

- Slayer digest below 100k/wh after two tasks: move the Herblore block (legs 39-44) ahead of Slayer; Herblore is then fed by Edgeville kills, not Slayer herbs (-100k XP) but the bot is not stuck on a failing plan; Slayer gets fixed on a worker meanwhile.
- Eadgar's Ruse not proven by leg 39: skip legs 39-41 (-7.2k ticks) and take Shades if it exists; Herblore +1.9 wh.
- Per-cast experiment gives 312 Smithing/cast: leg 49 buys 1,770 natures (lunar: not available) - instead run Smithing on mithril (`superheat-mithril-varrock-east-platebody` 1.61M/gh floor, coal 3.2k/h) or accept +2 wh.
- VM suspend: `NODE_TICKRATE` unchanged, `--until ticks:` stops only, host sleep inhibited (analysis lever 1); a stall is a suspend, not a failure.

## 9. Route file sketch (`conductor/routes/conductor5.ts`), legs 1-12

Shape per `conductor/docs/route-runner-design.md` (`defineRoute`, `Leg` with `name`, `plan`, absolute `until`, `requires`, `maxTicks` = ~1.7 x expected, `prep`, `shadow`).
Predicates use only persistent facts (levels, bank, `questDone`); a leg whose plan ends on an inventory count gets a route `until` on banked/level facts.

```ts
import { defineRoute } from '@conductor/lib/route';

const lvl = (v: any, s: string, n: number) => v.level(s) >= n;

export default defineRoute({
    name: 'conductor5',
    legs: [
        { name: 'melee-20', plan: 'melee-chickens',
          until: v => lvl(v, 'Attack', 20) && lvl(v, 'Strength', 20) && lvl(v, 'Defence', 20),
          maxTicks: 1_700, shadow: 'full' },
        { name: 'thieving-40', plan: 'thieving-40',
          until: v => lvl(v, 'Thieving', 40), maxTicks: 2_400, shadow: 'full' },
        { name: 'melee-40', plan: 'melee40',
          until: v => lvl(v, 'Attack', 40) && lvl(v, 'Defence', 40), maxTicks: 2_500, shadow: 'full' },
        { name: 'tools-food', plan: 'tools-food',
          until: v => lvl(v, 'Fishing', 60) && lvl(v, 'Cooking', 55)
              && (v.bank('Trout') ?? 0) + (v.bank('Salmon') ?? 0) >= 50,
          maxTicks: 5_500, shadow: 'full' },
        { name: 'thieving-99', plan: 'thieving99',
          until: v => lvl(v, 'Thieving', 99) && (v.bank('Coins') ?? 0) >= 60_000,
          requires: { 'banked fish': v => (v.bank('Trout') ?? 0) + (v.bank('Salmon') ?? 0) >= 24 },
          maxTicks: 13_000, shadow: 'full' },
        { name: 'waterfall', plan: 'waterfall-quest',
          prep: [{ name: 'waterfall-armour', task: 'plan:waterfall-armour',
                   until: v => v.questDone('waterfall') || <waterfall-armour's own until: all four pieces held> }],
          until: v => v.questDone('waterfall'),
          requires: { 'Att/Def 40': v => lvl(v, 'Attack', 40) && lvl(v, 'Defence', 40) },
          maxTicks: 8_000, shadow: 'full' },
        { name: 'catherby-91', plan: 'catherby-swordfish',
          until: v => lvl(v, 'Fishing', 91), maxTicks: 14_000, shadow: 'full' },
        { name: 'catherby-99', plan: 'catherby-shark-fallback',
          until: v => lvl(v, 'Fishing', 99) && lvl(v, 'Cooking', 99), maxTicks: 8_000, shadow: 'full' },
        { name: 'fm-wc-99', plan: 'fm-wc-99',
          until: v => lvl(v, 'Firemaking', 99) && lvl(v, 'Woodcutting', 99),
          requires: { 'combat 45+': v => (v.state.player?.combatLevel ?? 0) >= 45, 'coins': v => v.coins + (v.bank('Coins') ?? 0) >= 201 },
          maxTicks: 13_500, shadow: 'full' },
        { name: 'agility-99', plan: 'agility-99',
          until: v => lvl(v, 'Agility', 99),
          requires: { '28 swordfish/tuna': v => (v.bank('Swordfish') ?? 0) + (v.bank('Tuna') ?? 0) >= 28 },
          maxTicks: 18_000, shadow: 'full' },
        { name: 'rune-mysteries', plan: 'rune-mysteries', until: v => v.questDone('runemysteries'), maxTicks: 1_600, shadow: 'full' },
        { name: 'restless-ghost', plan: 'restless-ghost', until: v => v.questDone('priest'), maxTicks: 1_500, shadow: 'full' },
        // legs 14-50 follow section 2; each `until` is the 'Until' column there
    ],
});
```

`maxTicks` are caps (a leg that hits one stops the route as `cap`), not estimates; the `requires` on thieving-99 and agility-99 are the supply gates conductor4's runs failed on
(banked fish). Quest ids are the `QUESTS` keys in `conductor/lib/quests.ts` (`priest` = Restless Ghost, `zanaris` = Lost City, `runemysteries`, `druid`, `waterfall`).

## 10. What to build, in order (so the route can start)

1. `--route` (route-runner T-tasks) with `--check`; the shadow instance; `--until ticks:` only.
2. P0 unit audit; fix `stats.ts` output labels (it prints per game-hour, runners quote per wall-hour) so the rates in the roadmap stop mixing.
3. MISSING plans: `knight-coins` coin param (P11), `food-stock`, `eadgars-ruse`, `herblore-supply`, `herblore-loop` Edgeville variant, Slayer-plan loot list for natures/laws/coins/herbs (C4).
4. Worker proofs P1, P2, P5, P6, P7, P9 (the five that decide whether the stretch exists).
