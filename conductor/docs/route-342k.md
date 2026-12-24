# Route to max under 342k ticks (Iron Man, real server, 400 ms)

**2026-12-24: the limit is now 290,525 ticks (own aim 252,000), not 342,000; the live target is the Target line in `../roadmap.md` and `TARGET_TICKS` / `AIM_TICKS` in `../tools/plan-view/splits.ts`.**

Status: design, 2026-12-22. Nothing here was run for this document. Units: **ticks**, and **gh = 9,000 ticks** (one game-hour at 400 ms). Tick counts measured at 100/200 ms are the same ticks on the real server. Inputs:
- conductor5 plan logs, phase-end ticks summed per run: `conductor/runs/conductor5/*-plan-*.ndjson`
- journal lines 342-545 (`c5:` objectives)
- conductor4 logs `conductor/runs/conductor4/2026-12-21T09-40-06-872Z-plan-prayer-99.ndjson`, `...11-42-51-080Z-plan-magic-blast-giants`, `...11-51-40-073Z-plan-iron-ore-bank-khazard`, `...12-20-23-880Z-plan-superheat-banked-west`, `...12-35-52-662Z-plan-death-plateau`, `...plan-herblore-loop` (4 runs)
- `conductor/roadmap.md:7,15,19,43`, `conductor/docs/speedrun-route.md`, `wiki/skills/*.md`, server content (cited inline).

## Iron Man route as built (2026-12-23)

This table replaces the M, T and R totals below for the Iron Man route (`conductor/routes/ironman.ts`). Ticks are clean: no failures, deaths, idle or relaunch gaps. "Measured" rows are a run of that leg, not always of the plan as it is now, and many ran at 100 or 200 ms ticks. No one run has played the route through.

| Leg | Ticks | Basis |
|---|---|---|
| **Parts 1 to 4** | | |
| Tutorial and opening to Thieving 99, with Waterfall and Restless Ghost | 5,552 | measured: c6fresh1 live, 2026-12-22T17-33-58-374Z to 17-35-56-645Z |
| fly-85, Fishing 1 to 85 and Cooking 1 to 79 | 3,988 | measured: c6fresh1 live, by its saves (start-fly-85 to before-mithril-scimitar) |
| mithril-scimitar | 17 | measured: c6fresh1 live, 2026-12-22T17-51-36-023Z |
| harpoon-99, Fishing 85 to 99, and the 10 Buckets beside it | 4,384 | measured: c6fresh1 live, 2026-12-22T17-51-37-149Z |
| agility-99 | 7,156 | measured: c6fresh1 live, 2026-12-22T17-55-11-977Z |
| rune-mysteries | 342 | measured: c6fresh1 live, 2026-12-22T17-58-45-440Z |
| shantay-shopping | 463 | measured: c6fresh1 live, 2026-12-22T17-59-00-259Z |
| priest-in-peril and prep | 2,075 | measured: c6fresh1 live, 2026-12-22T17-59-15-397Z |
| druidic-ritual | 757 | measured: c6fresh1 live, 2026-12-22T18-00-25-841Z |
| jungle-potion and the ferry home | 1,155 | measured: c6fresh1 live, 2026-12-22T18-00-51-260Z |
| crafting80, stopped at 310 strings | 3,704 | measured: c6fresh1 live, 2026-12-22T18-01-19-931Z |
| gnome-errands | 421 | measured: c6fresh1 live, 2026-12-22T18-02-51-578Z |
| opening-coins (knights, 5,700 to 65,000) | 3,597 | measured: c6fresh1 2026-12-22T18-03-02-573Z; 17.0 coins a tick stealing, stuns in 6% of tries, and 112 ticks of banking |
| fm-wc-99 | 5,381 | measured: c6fresh1 live, 2026-12-22T18-15-18-932Z, before the plan banked Ashes |
| knights-sword and preps | 1,351 | measured: c6fresh1 live, 2026-12-22T18-10-36-210Z |
| elemental-workshop and preps | 1,004 | measured: c6fresh1 live, 2026-12-22T18-11-32-980Z |
| merlins-crystal and prep | 1,620 | measured: c6fresh1 live, 2026-12-22T18-11-47-027Z |
| holy-grail and prep | 2,431 | measured: c6fresh1 live, 2026-12-22T18-13-30-355Z |
| magic-to-66 and the Guild visit for the teleport runes | 2,812 | measured: c6fresh1 live, 2026-12-22T17-54-04-789Z and 17-54-59-173Z |
| lost-city, with two spare staffs | 1,185 | measured: c6fresh1 live, 2026-12-22T18-22-39-662Z |
| yew-kit | 506 | measured: c6fresh1 live, 2026-12-22T18-15-05-347Z |
| fletch-arrows, Fletching 1 to 70 with the ghasts' 600 Steel arrows | 865 | measured: c6fresh1 live, 2026-12-22T18-18-41-317Z |
| yews at Catherby to Fletching 99 on the 3-tick beat, alched on the spot | 7,820 | measured: conductor4w6 local, 2026-12-23T03-44-08-755Z (c6fresh1 at Seers, alone: 7,242; Seers is slower once others chop there) |
| **Part 5** | | |
| ranged-bow and preps | 454 | measured: c6fresh1 live, 2026-12-22T21-35-07-084Z to 21-35-22-640Z |
| silver-bar | 109 | measured: c6fresh1 live, 2026-12-22T21-35-25-280Z |
| knight-coins (173,000; the yews leave more, so the leg is met) | 0 | model: was 2,262 to 223,000 with the longsword |
| buy-dragon-dagger | 342 | measured: c6fresh1 live, 2026-12-22T21-35-28-854Z |
| ranged-prep and the way out of Taverley | 1,019 | measured: c6fresh1 live, 2026-12-22T21-35-41-913Z and 21-35-43-163Z |
| ghast-arrows, Iron at Lowe's | 150 | model: a shop and a bank stop in Varrock on the way to the barrier |
| sickle and quest kit | 282 | measured: c5time5 before-silver-sickle and before-quest-kit, its own bar included |
| to the altar and pray | 214 | measured: c5time5 before-to-altar |
| nature-spirit | 868 | measured: c5time5 before-nature-spirit |
| to Canifis | 204 | measured: c5time5 before-to-canifis |
| mortton-temple: Shades of Mort'ton, then Crafting 82 to 99 | 7,900 | measured: conductor4w8 2026-12-22T21-34-28-728Z, 7,771 from the Canifis bank without Ashes, 31,671 coins; the buys in lots of ten since add about 130 |
| ghasts to Ranged 99 | 8,690 | measured: c5time5, clean ticks |
| entrana-buckets and entrana-glass, the temple's fallback (11,600 when it is needed) | 0 | model: met by the temple |
| **Part 6** | | |
| pickaxe and natures | 718 | measured: c5time5 before-buy-pickaxe to before-iron-ore-khazard |
| magic-smithing-99, one loop from the iron to alched platebodies, the coins banked on the way | 6,374 | measured: conductor4w6 local, save 2026-12-23T03-40-48-010Z, from c6fresh1's (6,297 there with the coins dropped); the three legs it replaces took 9,653 |
| **Part 7** | | |
| death-plateau | 1,612 | measured: c5troll from c6fresh1's save, 2026-12-22T22-30-38-834Z, prep included |
| troll-stronghold and prep | 1,212 | measured: hxc4w10 2026-12-22T22-44-15-058Z, one of four runs with the fixes (1,074 to 1,239) |
| buy-pestle | 80 | measured: c5troll 2026-12-22T22-32-20-977Z |
| eadgars-ruse, errand items banked | 2,349 | measured: c5troll 2026-12-22T22-32-23-781Z |
| dusty-key and prep | 340 | measured: c5troll 2026-12-22T22-33-50-770Z |
| herblore-99, Herblore 81 to 99 (Eadgar's Ruse pays 275,000 XP) | 23,483 | measured: c5time5 live, 403 of them fish (337 on c5troll). c5troll 2026-12-22T22-34-02-616Z: 299 herbs in 13,897 ticks, 46.5 a herb all in, against the 47.6 modelled |
| **Part 8** | | |
| slayer-food: none if the banked fish cover 800 HP, else at most 75 kebabs | 0 | model |
| slayer-supplies and preps | 1,004 | model: 1,839 (c5time5) less the 835 to Shantay |
| Slayer 1 to 80 | 21,428 | measured: c5time5 before-slayer-99 to slayer-80 |
| Slayer 80 to 99 | 52,200 | model on a measured base: the proof run took 54,718 with the old code (c6fresh1, by the play time of its saves: 99 at 186,880; Dragon dagger, Amulet of power, super potions; a stop of 1,237 for food and Air runes in it, not taken off). Off it 2,546 for the fixes since: what two runs a side saved a task (conductor5s, 2026-12-23, the same task from the same save, `LITE_PUBLISH=tick-end` and paired prayers), scaled by kills to its two Kurask tasks (540 a task of 70: 1,257), two Cave crawler tasks (1,144: played from its own two starts, the pack with 0 and 2 slots free and the cures in the bank, 1,726 to 1,235 ticks, and with the one vial the first task leaves 2,375 to 1,722; its own took 1,700 and 2,595) and one of Basilisks (132 a task of 70, about the spread of one code's runs: 145). The one before it took 54,017 (c5time5). Task luck is about 2,500 either way, one standard deviation, from c5time5's 17 tasks |
| ranged-dragons, only when a death took the Druid pouch (from Ranged 40 at most about 17,000 of fighting) | 0 | model: met by the ghasts |
| burying Slayer's bones (its measured rows ran at Prayer 99 and buried none) | 970 | model on measured drops: the 132 Big and 17 Babydragon bones c6fresh1's block showed (62,250 XP; its recordings of 2026-12-22T23-57 to 2026-12-23T01-23), at the 6 to 7 ticks a buried one cost there. Plain Bones are left: 112.5 XP saves 4 ticks of the yard. The 116,000 XP here before counted 3 ticks a bone; c6fresh1 itself got 40,275, with 83 Big bones left for a full pack |
| Bone Yard, Prayer 89 to 99 less Slayer's bones | 14,952 | model: 424,650 XP at 28.4 a tick, for c6fresh1's draw of tasks; how far another draw moves it is not modelled again |
| **Part 9** | | |
| body-talisman | 1,160 | model: 3 in 128 a Guard is 42.7 kills, at 27.2 ticks a kill (199 kills in 5,426 ticks: conductor5 2026-12-21T22-53-55-731Z 65 in 1,508, conductor4w7 2026-12-22T00-11-04-853Z 93 in 3,155, conductor4w5 2026-12-22T13-48-01-845Z 23 in 424 and 14-25-48-404Z 18 in 339). The 3,159 here before was conductor4w7's long hunt |
| plague-kit, plague-city, scroll | 3,249 | model: the quest measured 2,668, the kit estimated without the 451 to Funch |
| body-runecraft-99, with about 24 Law altar trips | 40,796 | model: 39,250 (221 body trips at 177.6 ticks) and 2.8 ticks a Law made |
| mining-99 | 0 | model: essence and part 6 ore reach 99 |
| **In the route, not yet in the rows above** | | |
| Serum 207, with the diary and the Ashes | -3,000 | model: HerbSerum, net of both |
| **Total** | **247,745** | 136,264 measured, 111,481 modelled |

Planned and not in the route yet (modelled):

| Change | Ticks |
|---|---|
| Herblore split round Slayer with Slayer's herbs (HerbOrder: 19,600 in all with the serum) | -883 |
| On `next`: Zanaris once, with Lost City after the yews, and Hickton's bow and Iron arrows for the chickens (measured: conductor4w9 live, 2026-12-22T22-19-10-409Z save; ranged-bow 82 for 454, silver-bar 66 for 109, buy-dragon-dagger 104 for 342, ranged-prep 834 for 1,019, ghast-arrows met for 150) | -988 |
| On `next`: elemental-workshop with its 10 coal at the mean, 440 ticks for the 386 c6fresh1 took (Bronze pickaxe, Mining 38: 427 ± 122 by the server's roll, and the walks) | +54 |
| On `next`: eadgars-ruse with the spare Tinderbox, not yet played, not in the total | about -500 |
| On `next`: Merlin's Bread bought in opening-coins and Death Plateau's ten in silver-bar, and Camelot Teleport for get-shears and for guild-runes' way to Yanille, not in the total (measured leg by leg from c6fresh1's saves, conductor4w9 and c5quest2 live on a fast server, 2026-12-23: get-shears 136 ticks for 354, the way to Yanille 222 for 477, death-plateau 1,239 for 1,654, Merlin's bread and start 98 for 169, less 40 at the baker) | about -920 |
| On `next`: every walk of the route casts when the runes are in the pack, 50 Laws bought at the start for 35, the runes taken along at bank stops, and the sickle cast at Ardougne; not in the total (the changed phases played from c6fresh1's saves, conductor4w9 and c5quest2 live on a fast server, 2026-12-23: shantay-shopping 300 ticks for 463, Druidic's bear 92 for 172, Merlin's altar and lady 257 for 659, Holy Grail's four walks 477 for 1,014, Sanfew 86 for 302, kebabs 165 for 249, slayer-supplies 382 for 790, amulet bank 82 for 277, less about 50 for the Laws' price; Nature Spirit's start with the sickle in the bank 172 for 478, less 45 for the cast at Ardougne) | about -2,290 |
| Prayer finished on the ghasts, not at the Bone Yard, where other players of the real server take the bones and kill (2026-12-24), not in the total: 18,866 ticks and 1,019 for the food (yardout1, fast server) against 15,775 and 1,736 from the same save of c6fresh1 | +2,370 |
| Plague City in part 4 after `silver-bar`, for the Ardougne Teleport, not in the total (measured on a fast server from c6fresh1's saves, 2026-12-23: 736 ticks there, being the grass on the way from the ferry 86, the berries at Funch's 8, kit 31, quest 603, scroll 8, against its 1,399 in part 9). Herblore to Slayer then buys its Vials at Aemad's: 16,454 and 16,572 ticks against 17,142, about 17,630 and about 18,480 without; most of that spread is luck in stealing, the supplies and stashing alone save about 190. It also leaves 194 Vials for `herblore-99`, where c6fresh1 spent 830 on buying and filling (not played) | about -850, at most about -700 more in `herblore-99` |
| **Total with these** | **245,928** |

Against 342,000: 247,745 leaves 94,255 (28%) for failures and idle, 245,928 leaves 96,072 (28%). At conductor5's 11% overhead they are 275,000 and 273,000.

Measured and not taken:
- Fire altar trips by Ring of dueling for the body trips (prototype on branch `fire-trip`): 138 ticks a trip (8 trips in 1,105 ticks by play time, conductor4w9), 24 essence, 4,200 XP, 2 Law and 2 Water runes, against the body trip's 177.5 ticks and 4,500 XP. That saves about 229 ticks a ring of 8. A Fire talisman (2 in 128 from dark wizards and skeletons, 64 kills) costs about 1,000 to 1,700 ticks (estimate), the saving of 5 to 8 rings, and each ring takes an Emerald, a Gold bar and a Cosmic rune. Reopen only if a Fire talisman drops during Slayer.

The total depends on:
- `LITE_PUBLISH=tick-end` in the bot's `bot.env`: without it the knights make 11.9 coins a tick, not 17.3, about 5,000 ticks more.
- A gateway on the bot's own machine (`GATEWAY_URL`, [tick-transfer.md](tick-transfer.md)): on a server elsewhere a route refuses to start without one (`--any-gateway`).
- XP at 25x, and 10x for Slayer: a route reads the rate off its first drops and stops for good at another (`xp-rate`, `conductor/lib/xp-rate.ts`; `--any-xp-rate`).
- The Law altar lowers the knights' target by 70,000 coins (-4,046) and costs +1,546 in the Runecraft leg: -2,500 net, not the -6,500 planned before.
- The account has Defence 1 and no armour until Slayer: no run has played parts 3 and 4 that way.

### Law and Nature runes: which leg needs how many, and what covers a miss

The Magic Guild store in Yanille is the only shop of the route that sells them: 1,000 of each on a full shelf, one back in 300 ticks. An order takes what is there, never from a shelf over 1,000 that would save too much (`learnings/ironman.md`), and a leg ends once its `enough` holds. "Bought" is c6fresh1's order at each visit. All amounts are what the account should own after the visit, not what it buys there. [src `conductor/plans/lib/ironman.ts`, `conductor/routes/ironman-*.ts`; bought: v 2026-12-23 c6fresh1's shop logs]

| Visit (part) | Law wanted | Nature wanted | Least the leg goes on with | Bought | For | A miss is covered by |
|---|---|---|---|---|---|---|
| `guild-runes-teleport` (2) | 50 | - | 1 Law | 35 Law | the quest legs' teleports, 23 casts | walks instead; `yew-kit` tops Law up |
| `yew-kit` (4) | 100 | one a Yew longbow still to make (231 at most) and 200 of part 6's | the Adamant axe alone | 431 Nature, 91 Law | alching the bows; the rest for part 6 | Law and part 6's Natures: `guild-runes`. Bows without a Nature are not alched: `knight-coins` earns the coins |
| `guild-runes` (6) | 150 | one a cast to Magic and Smithing 99 (749 for c6fresh1) | 130 Law and 100 Fire | 549 Nature, 51 Law | superheating and alching; the walks to Trollheim and Herblore's trips (110; 76 and 81 cast in two runs with the Ardougne trips for Vials, 3 Law each, 68 to 83 in three without) | Nature: short of one a bar, no platebody is alched; the loop stops at what there is, and part 9 makes the rest. Law: under 130 the leg is put off and visited again; Herblore starts with 3 |
| `slayer-supplies` (8) | 120 | - | 60 Law | 52 Law | Slayer's teleports (80), and 40 of Runecraft's | under 60 the leg is put off and visited again, and `slayer-99` waits for it; Runecraft's share: `rc-runes` |
| `herblore-laws`, before `herblore-99` (9) | 1 a 6,500 Herblore XP still to steal, and 6 | - | all of them | not needed | what is left of Herblore | nothing later: put off and visited again |
| `rc-runes` (9) | 40 | - | 31 Law | 12 Law | the way to the Law altar; the loop's 24 trips there make the rest | nothing later: put off and visited again |
| `guild-natures` (9) | - | one an iron bar still missing | none | not needed | `magic-smithing-rest` | `smithing-furnace` smelts the bars left at East Ardougne (`furnace-platebodies`, 28 ticks a bar) |

Plague City (part 4, after `silver-bar`) casts none itself; from its scroll on, every walk to Ardougne may cast, for 2 Law and 2 Water where Camelot takes 1 Law. Without Laws those walks are on foot, and Herblore under 3 Laws buys empty Vials at Jatix's again.

So a short shelf of Natures costs nothing before part 9, and an empty one there costs the furnace's ticks, never a stop: 6,700 more than with a full shelf for 387 bars.

| Run (one each, nobody else there) | Server and clock | Ticks |
|---|---|---|
| full shelf: `magic-smithing-99` with 751 Natures | c6fresh2, local, 2026-12-23 | 6,332 |
| bare shelf: the same save with 199 Natures, `magic-smithing-99` (2,206) then `furnace-platebodies` (10,802) to Smithing 99 | conductor4w1, local instance 1, 400 ms ticks on a virtual clock | 13,008 |
| no Nature at all: `furnace-platebodies` from the same save, Smithing 87 to 99 | the same | 16,570 |

[v 2026-12-23 c6fresh2 and conductor4w1 local] The walks and the Guild visit of part 9 come on top.

The Tourist Trap stays out: two of its reward picks give 232,500 Smithing XP [src `quest_desertrescue/scripts/irena.rs2:81-96`], little against those 6,700 ticks once the quest is played, and only with a bare shelf.

The shelf is waited for logged out only when one wait of 15 minutes (7 Natures) brings all that is missing. Magic needs none: Runecraft's teleports end it. Laws matter twice: 130 before Herblore and 60 before Slayer. To wait for either is 300 ticks a rune, so the route plays its other legs first (`--go-on`).

## 0. Verdict first

| | Clean ticks (no failures or idle) | Meaning |
|---|---|---|
| **M**: measured methods, today's route order | **480k** | 1.40x the record before any overhead. Matches speedrun-route's 507k and the method review's 440-455k after its levers. |
| **T**: M plus the ranked changes in section 3 at the rates I consider reachable | **378k** | 1.10x the record clean. At conductor5's real overhead (about 11% outside the imp stall: Part II clock 154.3k vs 114.2k clean) it is about 419k. |
| **R**: the 342k route | **329.8k** | Leaves 12.2k ticks (3.6%) for every failure, idle gap and relaunch together. Each R rate is unmeasured. |

**342k cannot be beaten with what we have plus the cheap changes.** It needs all of these together:
- Slayer at 125k/gh. Measured is 77k/gh whole-plan, at `roadmap.md:15`.
- Herblore at 140k/gh. Measured is 67k/gh with a stockpile and 42k/gh steady.
- Prayer top-up at adult blue dragons at about 250k/gh. This is a model; the measured baby-blue rate is 129k/gh.
- Runecraft at 160k/gh. **Done:** `body-runecraft` measures 228k/gh (`route-joint.md`).
- Execution overhead at or under 2.5%. conductor5 ran +35% in Parts I-II, or +11% without the imp-catcher stall.

conductor5 itself cannot get there either. It ended Part II at about 154.3k route ticks: `route-status` startTick 140,571 at fletch-99, plus 13,722. It has 9.35M XP left. Even the R column's Parts III-VI cost about 231k, and the record leaves only 188k. On T methods conductor5 finishes at about 430k clean.

## 1. Tick budget, fresh account to max

Basis key: **M5** = measured on conductor5 (journal line). **M4** = measured on conductor4 (log). **w6** = measured on worker conductor4w6. conductor5's Part I and II legs ran at 200 ms ticks. Never take a leg's ticks from a 50 ms run (`learnings/local-server.md`). **est** = speedrun-route estimate. **model** = computed from server data or a floor, unproven.

### Part I: opening and gathering 99s

| # | Leg | Delivers | M | T | R | Basis |
|---|---|---|---|---|---|---|
| 1 | melee-chickens | Att/Str/Def 20 | 790 | 790 | 790 | M5 journal:342. c5time5 replay, 2026-12-23: 790 |
| 2 | thieving-40 + coin top-up | Thieving 40, 660 gp | 1,440 | 1,440 | 1,440 | M5 :345 (1,046) + w6 394 |
| 3 | melee40 (Steel scimitar) | Att/Def 40 | 1,190 | 1,190 | 1,190 | w6 (conductor5 ran 2,954 on Mithril, :348-349) |
| 4 | tools-food | Fish 67, Cook 70 | 2,870 | 2,558 | 2,558 | M5 :351; w6 2,558 |
| 5 | thieving99 | Thieving 99, +60k gp | 6,050 | 6,050 | 6,050 | inferred: M5 :355 (7,148 at 200 ms) less about 1,200 for the pickpocket-on-message change (1ddb5a93b, one tick a success), plus about 100 for a fresh account's lower start level |
| 6-7 | cs-swordfish + cs-shark | Fishing 99, Cooking 99, banked fish | 8,482 | 8,482 | 8,482 | M5 :365, :367. c5time5 replay, 2026-12-23: catherby-swordfish 5,205 where the sum had 6,400 |
| 8 | agility-99 | Agility 99 | 10,042 | 10,042 | 10,042 | M5 :380. c5time5 replay, 2026-12-23: 10,042 |
| | **Subtotal** | | **30,864** | **30,552** | **30,552** | |

#### The faster opening (route `ironman-opening`, 2026-12-22)

Quests before training: Protect from Melee (Prayer 47 from Restless Ghost), flicked, stands in for levels, armour and food. Three whole runs in a row from `lib:fresh-lumbridge`, no deaths and no damage from the start of Waterfall to the end of Fight Arena (worker simplify1, isolated `--fast` stack, `LITE_PUBLISH=tick-end`, commit c66ae5f32). Not yet run on a 400 ms server.

| Leg | Delivers | Ticks, three runs | Today |
|---|---|---|---|
| first-coins | 12 coins from Men | 17 / 24 / 99 | - |
| restless-ghost | Prayer 47 | 622 / 629 / 625 | 869 (row 10) |
| waterfall-rush | Attack and Strength 83 | 1,913 / 1,885 / 1,917 | 4,589 (row 16) |
| fight-arena | Attack 92, Thieving 57, Hitpoints 31, 1,000 gp | 1,052 / 1,021 / 1,083 | not on the route |
| knights-99 | Thieving 99, about 22k gp | 2,296 / 2,479 / 2,341 | rows 1-3 and 5: 9,664 |
| **Total** | | **5,900 / 6,038 / 6,065** | |

- It replaces rows 1, 2, 3 and 5 of Part I and rows 10 and 16 of Part II: 15,122 ticks for a mean of 6,001.
- It does not give what those rows also gave: 60k coins (it ends with about 22k; the other 38k are about 3,300 ticks of knights at 11.6 gp a tick, where they are needed), Defence 40 (15,789 XP) and the 11 Bread. Row 4 (tools-food: Fishing 67, Cooking 70, axe) stays. So the net gain is about 9,100 ticks, or about 5,800 with the coins made up.
- Thin spot: prayer points are down to 2-6 on the walk out of the falls, as each shadow spider attack halves them (which alone cannot take the last point). The points held in all three runs; one later run had none left there, a fight at the tombstone having been waited out with the prayer unflicked (fixed: those uses hand the fight on). At 0 the walk out goes unprotected.
- Part 1 of `ironman.ts` runs it: tutorial, the opening, `fly-85` (Fishing 1 to 85, in place of row 4), then `mithril-scimitar`, the weapon the old rows gave (1,040 gp, beside the bank `fly-85` ends at). Rows 10 and 16 are gone. Defence stays 1 until Slayer, so no leg buys or needs armour; that Priest in Peril, Merlin's Crystal and the Wilderness laps are survived that way is not yet shown by a run.

### Part II: unlock quests, XP lumps, Crafting, Fletching, Woodcutting/Firemaking

| # | Leg | Delivers | M | T | R | Basis |
|---|---|---|---|---|---|---|
| 9 | leave the Wilderness course + rune-mysteries | RC unlock | 1,147 | 1,147 | 1,147 | M5 :386 at 200 ms: walk from the course to Edgeville 282, quest 1,015. c5time5 replay, 2026-12-23: the quest 865, plus the 282 walk (assumed not inside it) |
| 10 | restless-ghost | Prayer +28k | 723 | 723 | 723 | M5 :391. c5time5 replay, 2026-12-23: 723 |
| 11 | priest-kit + priest-in-peril | Prayer +35k, Morytania | 3,114 | 3,114 | 3,114 | M5 :392, :399 |
| 12 | druidic-ritual | Herblore +6k | 1,784 | 1,784 | 1,784 | M5 :403 |
| 13 | jungle-potion | Herblore +19k | 1,119 | 1,119 | 1,119 | M5 :406 |
| 14 | murder-mystery | Crafting +35k | 1,093 | 1,093 | 1,093 | M5 :415 + :424, failures removed |
| 15 | crafting80 | Crafting 80 | 5,166 | 5,166 | 5,166 | M5 :433. c5time5 replay, 2026-12-23: 5,166 |
| 16 | to-falador + waterfall-armour + waterfall-quest | Att/Str +344k/+361k | 4,589 | 4,589 | 4,589 | M5 :439-449 |
| 17 | fm-wc-99 | Woodcutting 99, Firemaking 99 | 10,129 | 10,129 | 10,129 | M5 :459; three runs took 11,383, 11,994 and 11,723 (the 10,000 here before had no breakdown). R: several drops a tick, lighting through the level-up box, one 25-log fire line, the banked axe. c5time5 replay, 2026-12-23: 10,129, under the old R |
| 18 | ks-prep + knights-sword | Smithing 82 | 3,553 | 3,553 | 3,553 | M5 :464-465 |
| 19 | ew-prep + elemental-workshop | Crafting/Smithing +125k each | 1,217 | 1,217 | 1,217 | M5 :466-467 |
| 20 | imp-catcher; R uses a wind-strike leg to Magic 44 | Magic 44 | 3,720 | 3,720 | 1,100 | est (conductor5 burned about 30k ticks in the bead stall, :472-486); R is a model (strikes cost runes, about 150 casts) |
| 21 | merlins-prep + merlins-crystal | Grail gate | 3,263 | 3,263 | 3,263 | M5 :487-491 |
| 22 | grail-prep + holy-grail | Def +382.5k, Prayer +275k | 3,234 | 3,234 | 3,234 | M5 :494-500. c5time5 replay, 2026-12-23: holy-grail 3,066, plus the 168 of grail-prep |
| 23 | knife-prep + lost-city-law-rune + lost-city | Zanaris, Dragon longsword access | 3,219 | 3,219 | 3,219 | M5 :503-511 |
| 24 | entrana-glass, Crafting 80 to 99 (the route ran flax-gnome-spin; see Yews and glass below) | Crafting 99 | 10,250 | 10,250 | 10,250 | glass 605k XP at 64.7 XP/tick, 9,350, plus about 900 of errand and sail home (416 and 370 measured, the sail home not run). flax-gnome-spin: 12,833 (c5time5 replay, 2026-12-23; 15,756 before) |
| 25 | fletch-99 | Fletching 99 (+870k Woodcutting wasted) | 13,722 | 13,722 | 13,722 | M5 :537 |
| | **Subtotal** | | **71,042** | **71,042** | **68,422** | |

The 2026-12-23 replay figures are plan ticks: failed tries and preps come on top. Row 25 still prices the willow fletch-99, not the yews the route now runs.

#### Yews and glass (the Iron Man route since 2026-12-23)

Rows 24-26 of the route are now: entrana-glass, yew-kit, fletch-arrows (Fletching 1-70 on arrows, `learnings/fletching.md`), yew-alch-ironman, then knight-coins at the start of part 5. 64.7 XP a tick for glass (measured) puts Crafting 80 to 99 at about 9,350 ticks, about 10,250 with its errand, against 12,833 spinning on today's code (c5time5 replay): glass still wins by about 2,600. Neither method sells anything, so coins do not change it: the strings spinning makes are surplus to the 619 that crafting80 banks. Yews to Fletching 99 (230 Yew longbows) took 9,135 ticks on c5time5 (799 of them on a pack fault since fixed), 362k Magic XP and 17.4 coins a tick net of the Nature rune; 60 more bows took 2,830 (47.2 a bow, 16.1 coins a tick). The route makes 300.

Coins (`test/routes-ironman-ledger.test.ts` holds the sum): the legs after the yews spend about 343k (Dragon dagger 30k, pickaxe 32k, Magic Guild runes 166k, Runecraft 115k to 180k), the yews leave about 256k held, and knights make up the rest to 390k. Law runes are one price curve (40 coins and 1% of base more for each sold, 1,000 in stock, one back in 300 ticks): the route buys about 1,000 (400 at part 6, up to 100 before Slayer, about 525 to 675 for Runecraft, where the store is still about 150 short). Yews pay more a tick than knights (11.5), but Nature runes bound them: the Guild store holds 1,000, restocks one in 300 ticks and part 6 buys about 875. The yews' Magic XP saves part 6 only about 35 casts, since Smithing sets the ore count.

The chop: an Adamant axe succeeds 38/256 a 4-tick roll at 99, so 27 ticks a log (measured 28.3 with walking and all-down waits), not 20 (that is `tick3`, the 3-tick beat). The next tree is already clicked on the tick the last one falls.

Measured on a worker from scenario saves (conductor4w7, 200 ms tick-end): the axe and nature errand (`yew-kit`, from
Port Sarim, with a smoke-only step through the locked castle door) 820 ticks; `fletch-70` from Fletching 69 241; the
yews' end from Fletching 98, 3,857 ticks for 88 bows (43.8 a bow); `entrana-buckets` 416; from a Crafting 80 state
370 ticks to the pipe, then 3,709 ticks for 261,000 Crafting XP (70 XP a tick). The glass end at 98 has not been run.

### Part III: coins and kit

| # | Leg | M | T | R | Basis |
|---|---|---|---|---|---|
| 26 | knight-coins (the Iron Man route: about 11,700 after the yews, see above). M covers Dragon longsword 100k + natures 84k + misc 15k minus 62k banked = 137k. T and R take natures from Slayer loot and add a 32k rune pickaxe: 85k. | 12,000 | 7,300 | 7,300 | conductor4 knight-coins 165k in 14,203 ticks = 11.6 gp/tick (`roadmap.md:41`) |
| 27 | food-stock. M is 600 sharks; T/R are a top-up only. | 9,000 | 1,000 | 1,000 | est (`part3.ts` `>= 600`) |
| 28 | buy-dragon-dagger (30k coins, not the longsword's 100k: the yews' coins then cover the route and the knight leg, about 39k or 2,262 ticks by the current ledger, is skipped; `slayer-rate.md` Weapon, amulet and specials) | 1,500 | 1,500 | 1,500 | est |
| 29 | dusty-key | 1,200 | 1,200 | 1,200 | est |
| 30 | QP to 32 + anti-dragon shield (R only: Cook's Assistant + 2 small quests, then Oziach/Duke) | 0 | 0 | 2,500 | model |
| | **Subtotal** | **23,700** | **11,000** | **13,500** | |

### Part IV: Herblore, with Ranged 40-99 and Prayer riding on chaos druids (new in T/R)

| # | Leg | M | T | R | Basis |
|---|---|---|---|---|---|
| 31 | death-plateau | 2,285 | 2,285 | 2,285 | M4 log |
| 32 | troll-stronghold (Eadgar freed) | 1,150 | 1,150 | 1,150 | est (conductor4 needed 11 runs, 7.8k ticks) |
| 33 | eadgars-ruse, Herblore +275k | 4,500 | 4,500 | 4,500 | est; **refuted: 10,550 in a clean run** (conductor4w1, 200 ms, 2026-12-22) |
| 34 | herblore-supply: bulk vials and eyes of newt in one trip | 0 | 2,000 | 2,000 | est |
| 35 | ranged-prep + ranged-bow (Magic shortbow) | 2,495 | 2,495 | 2,495 | ranged-prep 398 s at 400 ms (`roadmap.md:627`); ranged-bow est |
| 36 | ranged-dragons block (M only). T/R charge 1,500 for slower early druid kills while Ranged 40-99 rides. | 15,000 | 1,500 | 1,500 | M: speedrun-route leg 35. T/R: 960k Ranged = 9.6k damage = about 480 druid kills |
| 37 | Herblore loop. M: 697k at 67k/gh. T: 634k at 100k/gh, plus a 1k final brew of Slayer herbs. R: 634k at 140k/gh, plus 1k. | 93,600 | 58,100 | 41,800 | M: `roadmap.md:15`, `wiki/skills/herblore.md:57`. T/R: model, section 3 |
| 38 | bury druid bones: about 2,260 kills x 2 ticks, Prayer +254k | 0 | 4,500 | 4,500 | model: default `death_drop=bones` (`skill_combat/configs/npc_combat.param:29-31`, chaos_druid has no override in `_unpack/225/all.npc:4285`); a bury holds 1 tick (`wiki/skills/prayer.md:43`) |
| | **Subtotal** | **119,030** | **76,530** | **60,230** | |

### Part V: Slayer 1-99 at Chaeldar (no Vannaka leg)

| # | Leg | M | T | R | Basis |
|---|---|---|---|---|---|
| 39 | slayer-chaeldar, 998k Slayer. M 77k/gh; T 100k/gh plus 2k of bone burial; R 125k/gh plus 2k. Carries Att/Str/Def/HP to 99 and about 110k Prayer. | 116,700 | 91,900 | 73,900 | M: `roadmap.md:15` whole-plan. T/R: section 3 |

### Part VI: Prayer top-up, Runecraft and Mining, Magic and Smithing

| # | Leg | M | T | R | Basis |
|---|---|---|---|---|---|
| 40 | Prayer top-up. M: prayer-99, 520k at 129k/gh. T: 293k at baby blues 129k/gh. R: 293k at adult blue dragons, about 250k/gh, 163 hides go to row 24. | 36,300 | 20,400 | 10,500 | M4 prayer-99 log: 35,911 ticks for +513k. R: model |
| 41 | earth talisman hunt | 1,800 | 1,800 | 1,800 | est |
| 42 | earth-runecraft-28, 998k RC with Mining riding (about 770k). M 137k/gh; T 150k/gh; R 160k/gh. | 65,600 | 59,900 | 56,200 | M: `roadmap.md:622` stats. T/R: rune pickaxe, 27 essence with runes dropped, nearest cluster (`wiki/skills/runecraft.md:40`) |
| 42b | **Replaces 41 and 42: body-runecraft**, teleports both ways, 177.6 ticks a trip, 228k/gh. With its runes' coins, their shop trip and Plague City. The totals below still hold rows 41 and 42. | 44,900 | 44,400 | 44,400 | trip M: c5rune, 16 trips; costs: model (`route-joint.md`) |
| 43 | iron-ore-bank-khazard (Mining to 99, ore for superheat) | 8,447 | 8,447 | 8,447 | M4 log |
| 44 | magic-blast-giants 1,304 + magic-guild-natures 897 + law/air 277 + superheat-banked-west 3,726 (Magic 99, Smithing 99) | 6,204 | 6,204 | 6,204 | M4 logs (superheat: Magic +897k, Smithing +586k) |
| | **Subtotal** | **118,351** | **96,751** | **83,151** | |

### Totals

| | M | T | R |
|---|---|---|---|
| Clean ticks | **479,687** | **377,775** | **329,755** |
| Plus 11% overhead (conductor5 minus the stall) | 532k | 419k | 366k |
| Plus 2.5% overhead | 492k | 387k | **338.0k** |

### Per skill in R (where the ticks go)

| Skill(s) | Ticks |
|---|---|
| Slayer + Att/Str/Def/HP | 73.9k |
| Runecraft + Mining | 66.4k (incl. iron ore and talisman) |
| Herblore + Ranged (+ part of Prayer) | 60.2k (incl. Eadgar chain) |
| Unlock and lump quests | about 36k |
| Crafting | 16.7k |
| Fletching | 13.7k |
| Fishing + Cooking | 12.2k |
| Agility | 11.0k |
| Prayer top-up | 10.5k |
| Woodcutting + Firemaking | 10.0k |
| Thieving + coins | 14.8k |
| Magic + Smithing | 6.2k (+ KS/EW lumps 4.8k) |

## 2. XP overlaps to exploit, and what each saves

| Overlap | Mechanism (cite) | Saves |
|---|---|---|
| **Melee and HP from Slayer** | A kill pays 10 x HP in Slayer XP (`lib/slayer/yield.ts:4-7`). 998k Slayer is about 100k damage on task, which is about 10M XP in the trained melee style (100/damage) and 3.3M HP. conductor5 needs Att 638k, Def 595k, Str 184k, HP 826k, so every melee 99 lands in the first ~14k damage and HP by ~25k damage, about the first quarter of Slayer. | No melee or HP block. prayer-99's melee role (conductor4 used it for Str +3.8M, HP +1.26M) is gone, so the Prayer top-up can be pure Prayer. |
| **Which style during Slayer** | Train Strength to 99 first (max hit, 1.8k damage), then Attack (accuracy, 6.4k), then Defence (6k; flicked Protect from Melee covers the damage meanwhile). HP rides. After that the style does not matter: keep `train` on Defence. Do not switch to Ranged in Slayer: T/R train Ranged at the druids, where nothing is lost. | DPS first: +a few % on the first 14k damage. |
| **Prayer from bones on the way** | Druids drop Bones (112.5 XP) every kill. Most Chaeldar monsters drop default bones. Fire giants drop Big bones (375; `all.npc` firegiant `death_drop,big_bones`). Blue dragons drop Dragon bones (1,800; all.npc:1458) plus a hide every kill (`blue_dragon.rs2:8-9`). Demons drop ashes; jellies drop nothing (`slayer_monsters.rs2:328`). Totals: druids about 2,260 kills = 254k; Slayer about 1,000 kills = about 110k (est); quest lumps 338k already taken. | Prayer block 36.3k down to 20.4k + 6.5k burying = **−9.4k**, or −18.9k if Ranged stays at baby blues (its +137k side). |
| **Ranged at chaos druids** | 20 HP per druid = 2,000 Ranged XP per kill; Ranged 40-99 is about 480 kills, about 20% of the herb loop's kills. The Magic shortbow on Rapid needs no walk to targets, so it should also raise kills per tick. It loses the baby-blue Prayer side (137k). | Ranged block 15k down to 1.5k; net of the lost Prayer side, **−4.0k**. |
| **Herblore inputs from the loop and from Slayer** | Red spiders' eggs are ground spawns beside the Edgeville druids (`herblore.md:47`). Eye of newt from shops. Snape grass at (2906,3297) (`herblore.md:48`). Slayer herbs: about 85-100 over the block (`roadmap.md:19`) = about 63k Herblore XP if brewed after Slayer. The loop's Super attack potions (irit + newt) feed Slayer DPS. | Stop the loop at Herblore XP 935k and finish with Slayer herbs: **−4.6k**. |
| **Mining from Runecraft** | Essence mining pays about 125 Mining XP per essence: about 770k over 6,150 essence. The iron-ore leg fills the rest and supplies superheat ore. | Mining has no dedicated block beyond 8.4k (already in M). |
| **Magic with Smithing** | Superheat gave Magic +897k and Smithing +586k in 3,726 ticks (conductor4). | Already in M. Alching during Slayer is not worth it: the whole Magic block is 6.2k. |
| **Coins from Slayer loot** | Turoth 0.88 natures/kill, kurask 2.1/kill (speedrun-route §6 C4), plus coins. Put the Magic block after Slayer. | knight-coins 137k down to 85k: **−4.7k** (rune pickaxe included). |
| **Quest XP lumps taken** | RG 28k, PiP 35k, Grail 275k + 382.5k Def, Waterfall 687k Att/Str, KS 318k + EW 250k Smithing/Crafting, Murder 35k, Druidic + Jungle 25.6k, Eadgar 275k Herblore (`wiki/quests/README.md`) | These are the cheapest XP in the run: conductor4 got about 520k XP per gh from quests (run-analysis §3). |
| **Quest lumps skipped, with the reason** | Digsite: Mining 382.5k is wasted under RC + ore; Herblore 50k is worth about 4.5k ticks against about 5k of quest. Shades of Mort'ton: Herblore 58k + Crafting 50k, about −3k net, no plan; the next option if R needs it. Observatory: +56k Crafting but needs planks, bronze bar and molten glass; about +0.8k net. Troll Romance: Agility 200k after Troll Stronghold; about a wash, but it is the hedge if the Wilderness course is unsafe. Temple of Ikov, Sea Slug, Fremennik Trials, Tai Bwo Wannai Trio: washes. Watchtower: Magic is cheap. Monkey Madness: melee is free from Slayer. Hero's Quest: the partner items are allowed (`Ironman.ts:25-40`) but it needs 55 QP. Legends: 107 QP. | none |
| **Agility and teleports to cut travel** | Travel 4.5% + bank 8.1% of busy ticks (run-analysis §1a). The Falador Teleport reroll took a cycle from 376 to 187 ticks (`slayer.md:70`). Biggest walkers left: the Zanaris assignment trip, Herblore bank trips (Taverley to Falador West, about 155-185 ticks each way), the RC Aubury walk. | −2k to −4k, not counted in T. |

## 3. Legs over budget and what closes each, ranked by ticks saved per amount of new code

| Rank | Change (leg) | Saves | New code | Proof |
|---|---|---|---|---|
| 0 (prerequisite) | **Execution overhead from 11% to 2.5% or less.** Shadow fixes A, B, C (`roadmap.md:14`): continue from the next leg's save, `before-<leg>` saves, a digest on cap. Per-leg tick caps; a failed `--check` blocks the leg; the visible-not-taken alarm. | about 33k at T; required for R | 3-5 files (shadow driver, route runner) | Part III median shadow lead of one leg or more |
| 1 | **Bury bones on the herb loop and all Slayer spots** (rows 38, 39, 40). `buryBones: true` already exists in `combat` (`prayer.md:75`). | −9.4k (−18.9k if Ranged stays at baby blues) | 2 plan params | One 9k-tick herb-loop arm: Prayer XP and herbs per kill with and without burying |
| 2 | **Right-size food-stock** (row 27). The cs legs bank surplus cooked fish (conductor4 banked 137 swordfish + 108 tuna, `roadmap.md:618`); flicked Protect from Melee eats about 0 (journal 09:14). | −8.0k | 1 line, `part3.ts` `>= 600` | Food used per 1k Slayer kills, from the first digest |
| 3 | **Herblore at 100k/gh** (row 37): XP per herb 459 to 630 (Restore with eggs or Energy with chocolate dust, plus Super attack; `herblore.md:46`), one bulk supply leg (Jatix rounds cost about 400 ticks per 13 potions, `herblore.md:50`), kills from 27 to 25 ticks all-in | −30.9k (−35.5k with rank 5) | 2-3 files (pairs, `herblore-supply`, loop) | Worker A/B over 9k ticks against 67k/gh |
| 4 | **Slayer at 100k/gh** (row 39). Incredible Reflexes + Ultimate Strength flicked with Protect (multi-prayer flick exists), Super attack from the Part IV loop, KIND_YIELD rows for every fought kind (`yield.ts:23`), Dusty key kept, teleports, Chaeldar from Slayer 1 (no Vannaka). The method review models 97k with cheap levers (`roadmap.md:19`). | −24.8k | 4-6 files | First 3-hour digest at 90k/gh or more |
| 5 | **Slayer herbs finish Herblore** (rows 37, 39) | −4.6k | loot list + route `until` | Herbs counted per 1k Slayer ticks (`roadmap.md:651`) |
| 6 | **Natures and coins from Slayer loot; Magic after Slayer** (rows 26, 44) | −4.7k | loot list + route order | Natures and gp per task over 3 tasks |
| 7 | **Ranged at the druids** (rows 35-36): Magic shortbow, Rapid, arrow pickup reused from `ranged-dragons` | −4.0k | 1-2 files | One arm: kills per tick at Ranged 40-70 against melee 99 |
| 8 | **RC kit** (row 42): rune pickaxe (Nurmof, stock 1: `areas/area_falador/configs/dwarven_mine.inv:47`), drop runes for 27 essence, nearest cluster | −5.7k (+2.7k of coins, inside rank 6) | kit + 1 param | 20 trips: ticks per trip under 250 (now 270) |
| 9 | **Imp Catcher replaced by wind strike to Magic 44** (row 20, R) | −2.6k | 1 plan variant (combat spell param exists) | One run |
| 10 | **Adult blue dragons for the Prayer top-up, plus blue d'hide bodies** (rows 24, 30, 40, R). 1,800 XP per bone is 17 per HP vs 15.6 for baby blues; one hide per kill is 1,750 Crafting as a body share (210 x 25 / 3). Needs QP 32 for the shield (route QP is 26-29). | −13.8k net | 4-6 files (QP quests have plans; shield errand, spot, dragonfire food rule, tan + craft) | A 9k-tick arm: kills per gh and food |
| 11 | **Herblore at 140k/gh** (R): Ranged kills near the 6-spawn ceiling (1,080 kills/gh), field batches, stocked supplies | −16.3k beyond rank 3 | large | Must hold about 18 ticks per kill all-in |
| 12 | **Slayer at 125k/gh** (R): about 1.3x DPS (offensive flick + super potions) and task overhead from about 700 to 400 ticks. The review's cap is 134k at 2x DPS. | −18.0k beyond rank 4 | large | Whole-plan digests |
| 13 | **RC at 160k/gh** (R). Beaten by row 42b, as is rank 8 | −3.7k beyond rank 8 | small | trips at 235 ticks or fewer |

**Rejected, with the arithmetic:**
- **Cannon.** 4 x 187,500 = 750k gp (`quest_mcannon.obj:91-131`), about 65k ticks of knights. It does give Ranged XP and kill credit (`cannon_fire.rs2:116-120`), but the cost kills it.
- **Lunar spells, Abyss, pouches, combination runes.** Not in this revision (`runecraft.md:8`).
- **Ranged Slayer from safespots.** It needs about 2,800 lost arrows of adamant or better.
- **Ranged 40-99 on Slayer's spare damage, no ghast leg** (paper, 2026-12-23). Saves the leg's 9,479 ticks; costs 5,677 at the Bone Yard,
  2,504 more fight ticks (the bow loses to melee on every monster), about 270 of exits and swaps and 1,000-1,700 for the 53 herbs the
  ghasts drop: 0 to 700 slower. It also leaves Hitpoints near 68 where `goutweed-potions` needs 85.
- **Shade pyres in place of the ghasts and the Firemaking leg** (paper, 2026-12-23). The best, Fiyr on magic logs or Asyn on yew, comes out about
  1,000 ticks slower on base figures and 400 faster on generous ones: 16-17 Prayer XP a tick against the yard's 29. Most of a cycle is
  the kill and the walk to Canifis, the nearest bank (206-209 run ticks each way).
- **Edgeville druids on the real server.** They are in the Wilderness.

## 4. Real-server risks and what to test locally

| Risk | Effect on the plan | Local test |
|---|---|---|
| **400 ms ticks with network RTT.** The SDK updates once per tick (`sdk/API.md:236`). At 400 ms the bot has twice the decision time per tick, so idle-tick losses should drop and tick counts measured at 200 ms are likely an upper bound. Jitter near the tick boundary can still drop flicks. | Prayer flick misses mean more food and restocks on the Slayer and Prayer legs. | `NODE_TICKRATE=400` plus injected latency (netem or a websocket proxy, 80 ms ± 20 ms) on the bot link. Run prayer-99 flick, knight thieving and fletch-99 for 9k ticks each. Compare ticks per XP and flick miss rate (`fastKbdPrayerOn`) against the 200 ms logs. |
| **Contested spots.** Taverley chaos druids (6 spawns: the Herblore, Ranged and Prayer engine), baby blues, Slayer spots, the flax field, knights. | Herblore rate scales with free spawns. Two other players at Taverley could halve it and break T as well as R. | Two non-Iron-Man workers on the same spot; measure the `crowded` signal and the rate drop. Build per-method fallback spots and a members world hop. |
| **Shared shop stock and Iron Man.** Buying an item a shop does not stock by default, or saving over 1,000 gp in total on overstocked items, disqualifies (`Ironman.ts` SHOP_UNSTOCKED, SHOP_PRICE_MANIPULATION). Other players will sell into the Magic Guild, Lowe's and Jatix. Stock-1 items (Nurmof's rune pickaxe, Jakut's Dragon longsword) can be bought out. | Natures, arrows, vials/newts, the Dragon longsword and the rune pickaxe. | A second account sells natures into the Magic Guild, then run `magic-guild-natures` and check `/api/ironman`. The `shop` task must compare stock with the default before buying. |
| **Other players' ground items.** After the 100-tick reveal (`objRevealTicks`, `WorldConfig.ts`) their loot is visible to us, and picking it up disqualifies (`Obj.ts:71`). | Herbs and bones at shared druids, dragon bones. | A helper bot kills druids beside the Iron Man; assert no pickup of the helper's drops (loot-watch replay). |
| **Wilderness and player killers.** Wilderness course 52-99 (about 1,575 s), the Edgeville druids, Merlin's altar step (level 12). An Iron Man death loses the Dragon longsword. | agility-99, any Edgeville herb variant | Carry nothing of value. Price the Werewolf course (Agility 60, `skill_agility/scripts/werewolf_course.rs2:146`; about the same XP per lap as the Wilderness course). Troll Romance (Agility +200k) as the hedge. |
| **Random events.** Off locally (`Environment.ts:53` `NODE_RANDOM_EVENTS` false). The real server may enable them: maze and mime interrupt plans, and swarm, shade, zombie, river troll and rock golem attack. Upside: the genie lamp gives level x 10 x 25 XP in any skill (`general/scripts/xplamp/xplamp.rs2:113`), 24,750 at 99. | Unplanned stalls | Run one 9k-tick plan with `NODE_RANDOM_EVENTS=true`; add a dismiss/handle step. |
| **XP rates.** This budget assumes xpRate 25 and slayerXpRate 10 (`WorldConfig.ts:103-104`, env-overridable at :246-247). | Everything | Confirm on the real server before any leg. |
| **Members world, Iron Man creation, login limits** (`rateLimitAddressLogin`) | Resume after a disconnect | The route runner resumes a leg from its `until`; test a forced disconnect in each long leg. |

## 5. Verdict and the first 3 things to build

- **Can 342k be beaten with what we have plus the top-ranked changes? No.** T is 387k clean, about 400-430k real, which is 1.17-1.26x the record.
- 342k needs the R column: Slayer 125k/gh, Herblore 140k/gh, adult blue dragons for Prayer plus hides for Crafting, RC 160k/gh, and overhead at or under 2.5%. Each is 1.2-2.1x a measured rate, and none is proven.
- The honest first goal is T on a fresh account, about 1.15x the record. Push toward R only once the shadow overhead fix (rank 0) has shown 5% or less over a whole part.

**Build first:**
1. **Bones and food** (ranks 1-2: −17k for 3 lines). Turn on `buryBones` in the herb loop and Slayer plans, and set food-stock to about 150. Both also apply to conductor5's Part III today.
2. **The druid loop as the Herblore, Ranged and Prayer engine** (ranks 3, 5, 7: −40k). This means a `herblore-supply` leg, the XP-per-herb pairs, the Magic shortbow variant, and the Taverley spot with Edgeville as the off-server fallback.
3. **The Slayer 100k/gh package** (ranks 4 and 6: −29k). This means offensive prayers flicked with Protect, KIND_YIELD rows, Chaeldar from Slayer 1, and a loot list for natures, coins and herbs.

These three need the rank 0 shadow and cap work landed alongside, or an 11% overhead eats most of what they save.

### Critical files
- /home/taylorl/code/rs-sdk/conductor/runs/conductor5/routes/part3.ts
- /home/taylorl/code/rs-sdk/conductor/plans/herblore-loop.ts
- /home/taylorl/code/rs-sdk/conductor/lib/slayer/yield.ts
- /home/taylorl/code/rs-sdk/conductor/plans/slayer-chaeldar.ts
- /home/taylorl/code/rs-sdk/conductor/docs/speedrun-route.md
