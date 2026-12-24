# Thieving

Thieving allows pickpocketing NPCs, stealing from market stalls, and looting trapped chests.

## Pickpocketing

Right-click an NPC and select "Pickpocket". Higher Thieving level reduces detection chance. Getting caught stuns you briefly.

| NPC | Level | Loot |
|-----|-------|------|
| Man/Woman | 1 | 3 gp |
| Farmer | 10 | 9 gp, seeds |
| Warrior | 25 | 18 gp |
| Rogue | 32 | |
| Guard | 40 | 30 gp |
| Knight | 55 | 50 gp |
| Paladin | 70 | 80 gp, 2 chaos runes |
| Hero | 80 | 200-300 gp, various gems |

## Market Stalls

Steal from stalls when nearby NPCs aren't looking. Located mainly in Ardougne.

| Stall | Level | Loot |
|-------|-------|------|
| Cake stall | 5 | Cake, bread, chocolate slice |
| Tea stall | 5 | Cup of tea |
| Silk stall | 20 | Silk (sell for 60 gp to silk trader) |
| Fur stall | 35 | Fur |
| Silver stall | 50 | Silver ore |
| Spice stall | 65 | Spice |
| Gem stall | 75 | Gems (sapphire to diamond) |

## Chests

| Chest | Level | Location | Loot |
|-------|-------|----------|------|
| 10 gp chest | 13 | East Ardougne, Magic Axe Hut, Pirates' Hideout | 10 gp |
| Nature rune chest | 28 | East Ardougne, Pirates' Hideout | 3 nature runes |
| 50 gp chest | 43 | Ardougne, Pirates' Hideout | 50 gp |
| Steel arrowtips chest | 47 | Hemenster | 5 steel arrowtips |
| Blood rune chest | 59 | Chaos Druid Tower | 2 blood runes |
| Ardougne castle chest | 72 | Ardougne Castle (2587, 3291, floor 1), behind a locked door (pick lock, Thieving 61) | 1,000 gp, raw shark, adamantite ore, uncut sapphire, all four each time; refills in 800 ticks (`trapped_chest.dbrow`; taken live 2026-12-23) |

## Verified training spots

| Spot | Centre (x, z) | Level | Notes | XP/hr | Verified |
|---|---|---|---|---|---|
| Lumbridge castle Men | (3222, 3218), measured at radius 6; use 15 | 1 | `thieving` task, npc Man, eatBelow 0.6, food Shrimps/Bread; Thieving 1-34 in 5 min with 2 food (156 gp), 34-39 in 5 min with no food (72 gp; regen step waited most of the run); ~1 in 4 attempts caught/stunned; one "Cannot reach Man" | ~91k (local, stats.ts, 2 runs, both phases pooled) | 2026-10-10 conductor2 local (rev 289) |
| Lumbridge castle Men, no food, level 39-49 | (3222, 3218), measured at radius 6; use 15 | 39-49 | `thieving` task, npc Man, food [], eatBelow 0.6: 6 min gave 114 pickpockets, 17 stuns, 59 regen waits, +249 gp (~41 gp/min, vs ~14 gp/min at Thieving 34-39) and Thieving 39->49 (16600 XP) | not measured (single run) | 2026-10-10 conductor2 local |
| Falador park guards, with food | (3006, 3321), radius 8 | 56-99 | `thieving` task, npc Guard, eatBelow 0.6; food: cooked Shrimps/Anchovies (27 each) for 56-82, Trout/Salmon for 82-99 (15 fish eaten over 82->99); food and coins come from the one account-wide bank (learnings/banking.md); ~520 gp/min at 56-82, ~930 gp/min at 82-99 (+17.5k coins in 18.8 min); Thieving 56->67 in 8 min, 67->82 in 9.5 min, 82->99 in 18.8 min (683k XP); failed pickpockets cost HP, guards only stun-hit, no fight back; the run ends at the goal or when food runs out | 482k (56-67), 1.27M (67-82), 2.2M (82-99) (local, one run per band; varies by level band) | 2026-10-11 conductor2 local |
| Falador park guards, no food | (3006, 3321), radius 8 | 49-56 | `thieving` task, npc Guard, food []: ~60 gp/min, regen waits dominate; 3 min run gave Thieving 373k/h and +180 gp | 373k (3 min run, stats.ts) | 2026-10-11 conductor2 local |
| East Ardougne market, Knights of Ardougne | (2661, 3308), radius 35: the four knights' whole wander area ([learnings/thieving.md](../../learnings/thieving.md)); the runs in this row used (2659, 3308), radius 20-21 | 99 | `thieving` task, npc Knight of Ardougne, eatBelow 0.6 (of 46 HP), food Lobster. Knights wander the whole market (x 2648-2671, z 3296-3310): a radius-8 area at (2659, 3308) found none. ~7% fail, 3 HP and an 8-tick stun per fail, ~3.6 ticks per success, 2,107 Thieving XP per success at 25x, about 1 Lobster per 2.5 min. Bank: Ardougne South (2657, 3285), ~15 s round trip. A locked door at (2674, 3305): walks route round it. Former plan `knight-thieve-bankfood` (method knight-ardougne-pickpocket; food is cooked fish banked at Ardougne South, one 16 Swordfish + 8 Tuna withdrawal fed a 930 s thieving phase at HP 26; Thieving 72 -> 99 in one 17-min run; the task's look-5 recentre caused no failures) is the plan for this method. The former `knight-thieve` plan (fished and cooked its own Lobsters at Catherby, see [fishing](fishing.md)) is deleted. Catherby -> Ardougne travel 75.6 s | ~2.96M XP/h (96.8% of floor, `stats.ts --methods`); ~1,160 gp/min (~70k gp/h) with banking and food trips at Thieving 72-99; ~1,670 gp/min while thieving (50 gp a success, about one success per 3.6 ticks); a 27-min `knight-coins` run (plan, Iron Man, tickMs 200, so gp per minute runs higher than at 600 ms) made ~90k gp, ~3.3k gp/min, ~12% stuns [v 2026-12-21 conductor4 local]; a 5-loop `knight-coins` plan run (46.8 min, tickMs 200, Thieving 99) banked +165k coins (~212k gp/h at 200 ms ticks, ~106k gp/h at 400 ms game time; ~14,000 ticks thieving, 2 bank trips of ~45 ticks, 36 swordfish/tuna); ~114 idle ticks came from knights seen outside the radius-20 area at (2659, 3308), so a wider area would cut idle time [v 2026-12-21 conductor4 local]; a `knight-coins` run made 60,700 coins in 5,246 ticks (11.6 gp/tick) | 2026-10-23 conductor3 local |
| Al-Kharid warriors, Thieving 25-40 | (3293, 3170) | 25-40 | former plan `thieving-40` (rev 291 run, no chicken phase): men at Lumbridge to 25 in 2.0 min, then net fishing, cooking and warriors; warriors took 2.8 min and 11,050 XP to reach 40. Warriors keep attacking the bot after the phase ends (finished in combat at HP 28/43; it ended on its own) | not measured; coins ~1.2 gp/tick over ~2000 ticks of warriors at Thieving 40-55 (~700 gp, Iron Man, 200 ms ticks): men and warriors are poor coin sources, a fresh account holds only ~371 coins at Thieving 40, so buying the 1040-gp Mithril scimitar needs a separate coin phase (Guards pay 30 gp, Knights 50 gp) [v 2026-12-21 conductor5 local] | 2026-12-20 conductor4 local |
| Former plan `thieving99` (guards, then Knights of Ardougne), Thieving 40-99 + 60k coins | guards (3006, 3321); knights (2659, 3308) | 40-99 | one 50.5-min run on a fresh account (rev 291): Falador park guards 40 -> 55 in 175 s (+31.6k XP) on Trout/Salmon bought at Falador East (restock 88 s); `travel` Falador -> Ardougne 171 s; Knights 55 -> 99 and on to 60k coins in 2 runs (2,565 s, +2.50M XP, one Ardougne South restock of 24 fish). ~1.6k gp/min once at 99; food about 1 fish per minute (51 fish for 40 -> 99 plus 12 min after). Bank delta +59,982 coins, -25 Salmon, -26 Trout. Iron Man still eligible; a second fresh-account run (conductor5) took 7,215 ticks from Thieving 55 incl. 60k coins banked [v 2026-12-21 conductor5 local] | not measured from stats.ts | 2026-12-20 conductor4 local |
| Coins A/B at Thieving 99 (3000-tick runs from Ardougne South bank, same save) | knights (2659, 3308); paladins (North bank 2617, 3331) | 99 | Knights (`knight-coins` draft): +38,500 coins in 3000 ticks = 12.8 gp/tick (~115k gp/h at 400 ms), 5% stuns, 5 swordfish; Paladins: +20,400 = 6.8 gp/tick (~61k/h), ~59% success, 12 swordfish + 20 eats, +284 chaos runes. Heroes estimated from `pickpocket.dbrow` (39.5% success, ~205 gp per success, 10-tick stun): ~8.7 gp/tick, below Knights. [v 2026-12-21 conductor4w7 local] A `knight-coins` plan run made +12,050 gp in 959 ticks (12.5 gp/tick, 100 ms ticks). Another made 27,000 gp in about 2,200 ticks including the walk from Catherby and banking (about 12.4 gp/tick, 100 ms ticks). [v 2026-12-22 conductor5 local] |

## Notes

- Lockpicks are a rare reward from pickpocketing Rogues.
- Traps on chests must be disarmed before opening.
- Ardougne is the main hub for Thieving training with stalls and NPCs close together.
- From Thieving 55 to 99 Knights of Ardougne beat every other target for XP and for coins. Expected a tick at 3.6 ticks a success, food not counted: knights 232 XP and 5.5 gp at 57, 293 and 7.0 at 70, 354 and 8.4 at 80, 506 and 12.0 at 99; paladins 275 and 5.8 at 70, 385 and 8.1 at 99; heroes 254 and 7.6 at 80, 334 and 10.0 at 99; gnomes and Yanille watchmen are lower than knights at every level. Computed from `pickpocket.dbrow`, not played; the measured knights rates are in the table above. Fremennik citizens (45) need Fremennik Trials. [v 2026-12-23 simplify1 local]
- No stall comes near them: a stall gives its XP once a respawn, so at 25x at most 50 XP a tick at the Baker's (8 ticks), 38 at silk (16), 28 at fur (32), 14 at silver (100), 12 at spice (166), under 1 at gems (600). The Ardougne castle chest (72; 12,500 XP and 1,000 gp every 800 ticks) is 56 run ticks from the market and 24 back from where it teleports you: its coins a tick only match knights at 99 and its XP is under half. Computed from `stealing.dbrow`, `trapped_chest.dbrow` and the walk graph. [v 2026-12-23 simplify1 local]

Levels checked against `server/content/scripts/skill_thieving/configs/{pickpocking/pickpocket.dbrow,stalls/stealing.dbrow,chests/trapped_chest.dbrow}`; the 10 gp chest was listed as level 1, engine says 13; all other levels match. Loot columns unchecked. [v 2026-10-09 conductor1 local]
