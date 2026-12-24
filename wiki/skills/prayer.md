# Prayer

Prayer grants access to combat-enhancing abilities. Prayers drain prayer points over time; more prayers active and higher-level prayers drain faster.

## Recharging

Pray at any church altar to fully restore prayer points.

## Prayers

| Level | Prayer | Effect |
|-------|--------|--------|
| 1 | Thick Skin | +5% Defence |
| 4 | Burst of Strength | +5% Strength |
| 7 | Clarity of Thought | +5% Attack |
| 10 | Rock Skin | +10% Defence |
| 13 | Superhuman Strength | +10% Strength |
| 16 | Improved Reflexes | +10% Attack |
| 19 | Rapid Restore | 2x stat recovery (not prayer/hitpoints) |
| 22 | Rapid Heal | 2x hitpoints recovery |
| 25 | Protect Item | Keep 1 extra item on death |
| 28 | Steel Skin | +15% Defence |
| 31 | Ultimate Strength | +15% Strength |
| 34 | Incredible Reflexes | +15% Attack |
| 37 | Protect from Magic | Blocks magical attacks |
| 40 | Protect from Missiles | Blocks ranged attacks |
| 43 | Protect from Melee | Blocks melee attacks |

## Bone Types

| Bone | XP | Source |
|------|-----|--------|
| Regular bones | 4.5 | Most small monsters |
| Burnt bones | 4.5 | Greater Demon hut (wilderness) |
| Bat bones | 4.5 | Giant Bats (Taverley Dungeon, Keep LeFaye) |
| Wolf bones | 4.5 | Wolves (White Mountain, Al Kharid) |
| Big bones | 15 | Hill Giants, Moss Giants, Ice Giants, Fire Giants |
| Babydragon bones | 30 | Baby dragons (Taverley Dungeon, Brimhaven Dungeon) |
| Dragon bones | 72 | Adult dragons (Green, Blue, Red, Black, KBD) |

## Bones, quests and dragons (server data, research 2026-10-16)

- Burying is the only bone-to-Prayer path: no altar multiplier (`skill_prayer/scripts/altar.rs2` only recharges) and no Ectofuntus. No shop sells bones. XP at 25x: regular 112.5, big 375, baby dragon 750, dragon 1,800 (`skill_prayer/configs/bones.obj`). A bury holds the player 1 tick (`p_delay(0)`), so at most one bone per 2 ticks. [server data, unverified in game 2026-10-16]
- Quest lumps (x25): Priest in Peril 35,150 (King Roald starts it, no requirements in the script), Holy Grail 275,000 (+382,500 Defence; needs Merlin's Crystal, whose Sir Mordred is level 39). Both implemented. Together ~1/3 of the Prayer left from 60 on this server's XP curve. [server data, unverified in game 2026-10-16]
- Green dragons (Wilderness (3078-3118, 3810-3821), 5 spawns, 75 HP) pay 24 Prayer XP per HP killed vs 10.7 for hill giants; modelled ~170k Prayer/h alongside melee. Dragonfire hits up to 50 unprotected; the anti-dragon shield (free: Oziach, Edgeville, then Duke Horacio, Lumbridge; `oziach.rs2`, `duke_horacio.rs2:59-64`) caps it at 5 (`npc/scripts/dragon.rs2:110-117`). Dragon melee hits and food use are unmeasured. [model, research 2026-10-16]

## Monastery

- **Location:** West of Edgeville
- **Requirement:** 31 Prayer
- **Features:** Altar with temporary prayer boost, Brother Jered (blesses holy symbols, gives priest robes)

## Training Tips

- Big bones from Hill Giants (Edgeville Dungeon) are the most accessible F2P training method.
- Babydragon bones are the best cost-effective members option.
- Regular bones from Khazard battlefield are easy to collect in bulk.

## Verified training spots

- Lumbridge chickens (3231, 3295) train Prayer as a by-product of melee and bone burying: about a third of the melee XP; details in [strength](strength.md#verified-training-spots). [v 2026-10-09 conductor1 local]
- Edgeville Dungeon hill giants (3100-3114, 9827-9840): burying their Big bones (always dropped; 375 XP each at the local 25x rate) while training Mithril-scimitar Strength gave 57k Prayer/h (+9,525, Prayer 1->33 in 10 min), at ~7 ticks per bury and 575k Strength/h, against 619k/h without burying. Hazard below combat 56: [hazards](../../learnings/hazards.md). [v 2026-10-16 conductor2w3 local]
- Taverley Dungeon baby blue dragons (room ~(2898, 9766), behind the Dusty-key gate (2924, 9803)): `combat` with `buryBones` gave ~112k Prayer/h at Prayer 83-85, plus ~253k HP xp/h and ~764k/h melee; ~19 food/h; details and the key recipe in the section below. Hazard: [hazards](../../learnings/hazards.md). [v 2026-10-31 conductor3 local]

## Mort Myre ghasts (after Nature Spirit)

Every ghast killed with Nature Spirit past the druid pouch pays 750 Prayer XP (25x; `ghast.rs2` `ghast_vis_reward`), plus the melee or Ranged XP of its 45 HP and a herb on 33/128 kills. No bones. Plan `ghast-prayer` (task `ghasts`); mechanics in [Nature Spirit](../quests/nature-spirit.md#ghasts-after-the-quest). Ticks are game ticks on a 100 ms instance; 400 ms not measured.

| Setup | Ticks a kill, all overheads | Prayer XP/tick | Run |
|---|---|---|---|
| Att/Str 99, Dragon longsword, no prayers or potions | 32.6 (126 kills, 4,101 ticks, one bank trip) | 23.0 | [v 2026-12-22 c5rune local] |
| Att/Str 99, Dragon dagger, no prayers or potions, Tuna for food, Prayer 92 to 99 | 34.1 (500 kills, 17,042 ticks with the way from Edgeville and 7 bank trips) | 22.0 | [v 2026-12-23 bymain local] |
| Att/Str 99, Dragon dagger, no prayers or potions, fish for food, Prayer 90 to 99 | 31.8 (593 kills, 18,866 ticks with the way from Catherby and 7 bank trips) | 23.6 | [v 2026-12-24 yardout1 local] |
| Att/Str 70 rising to 82, same | 37.6 (43 kills, 1,619 ticks) | 19.9 | [v 2026-12-22 c5rune local] |
| Ranged 99, Magic shortbow (rapid), Rune arrows | about 29 (52 kills in the first 1,500 ticks, no bank trip or altar) | about 26 | [v 2026-12-22 c5rune local] |
| Ranged 40 to 99, Shortbow and Iron arrows to 50 then Magic shortbow and Steel arrows (plan `ghast-prayer`) | 45.8 (216 kills, 9,897 ticks, 3 bank trips, 1 altar trip) | 16.4, with 99.5 Ranged XP/tick | [v 2026-12-22 c5rune local] |

- By bow, a kill takes about 47 ticks around Ranged 60, 39 around 70, 36 around 80 and 35 at 90+ (Steel arrows). About 2.6 Steel arrows are lost a kill with the piles picked up after each one; 18 Sharks for 216 kills; lowest HP 53 (Hitpoints 83-92, Attack/Strength/Defence 83). [v 2026-12-22 c5rune local]
- A melee cycle is about 6 ticks from a kill to the next ghast shown and engaged, 20 of fighting, 3 of refilling the pouch and 1 of looting. [v 2026-12-22 c5rune local]
- Food: about 5 Sharks per 100 kills at Hitpoints 99. Herbs: about 21 per 100 kills picked up. [v 2026-12-22 c5rune local]
- Flicking Ultimate Strength and Incredible Reflexes did not pay on the 100 ms instance: each click drops the target, most swings came 6 ticks apart instead of 5, and 1,500 ticks gave 34-35 kills against 42 without prayers. At 400 ms it is untested. [v 2026-12-22 c5rune local]

## Adult blue dragons (Taverley Dungeon)

Spawns (2897, 9797), (2899, 9802), (2904, 9802) (level 111, 105 HP, size 4, wander 4, respawn 60 ticks), in the room north-west of the Dusty-key gate. Dragon bones bury for 1,800 XP and each kill drops one Blue dragonhide (1,750 Crafting XP a hide as a d'hide body, `leather.dbrow`). Fought with melee 99, Dragon longsword, anti-dragon shield, Protect from Melee + Ultimate Strength flicked:

- A kill takes about 85-110 ticks including picking up and burying; shark use about 0.46 a kill (`combat` runs). [v 2026-12-22 conductor4w6 local]
- A whole 84-kill task with `takeDrop` and the Slayer plan's pack (19 slots for fish and hides): 83 kills in 9,728 ticks over seven trips, 117 a kill all in, 94 in the room; the walk in from Falador West takes about 235. 77 bones buried and 77 hides taken. All damage is the fire through the shield (Protect from Melee flicked): 0.9 Swordfish a kill, lowest HP 43, no death. What that means for Slayer: [Slayer](slayer.md). [v 2026-12-23 conductor4w2 local, 200 ms]
- The `combat` task without `takeDrop` leaves 3-5 of 16 dragons' bones on the ground: the drop shows a few ticks after the dragon dies and `combat` has already attacked the next one, and `loot` only runs with no fight on. Measured 11.4-15.1 Prayer XP/tick with `combat` (4 runs of ~1,560 ticks, no banking), against 16.3-20.9 (4 runs) when a script waits for each drop and buries it before the next attack. An amulet of power made no difference visible over that spread. [v 2026-12-22 conductor4w6 local]
- Ranged maxrange safespot: a tile more than 7 (Chebyshev, or exactly 7,7) from all three spawn tiles is never targeted (`Npc.targetWithinMaxRange`, wanderrange 4 + 2 + 1), e.g. (2905, 9794) and (2901..2906, 9810): 1 damage in 600 ticks under attack from them. A dragon wanders out of bow range often; a rough scripted bow run made 6 XP/tick. Single rocks are not safespots here: the dragon reaches the tile beside one. [v 2026-12-22 conductor4w6 local]
- Burying one bone costs about 7.7 ticks when a next target is always free (pickup, walk and the bury; hill giants, two runs each way: 29.3 against 21.6 ticks a kill). Regular bones (112.5 XP) are worth about 7 ticks of the baby-blue top-up, so picking them up pays only when the bot would otherwise wait for a respawn; big and babydragon bones pay. [v 2026-12-22 conductor4w6 local] A whole Slayer block agrees (418 recordings): from the kill to the next swing 13.0 ticks with a bone buried against 7.1 without at the fire giants, 12.9 against 5.7 at the kurasks, so 6 to 7 a bone. Of the fire giants' 124 Big bones 41 were buried, the other 83 lay there with the pack full. [v 2026-12-23 c6fresh1 local]

## Dusty key and baby blue dragons (Taverley Dungeon)

Dusty key (dusty-key plan draft, conductor3): the Jailer is combat 47, so the plan requires that level.
- Velrak's cell Door is at (2931, 9690). `travel` to (2932, 9700) has no connector; (2925, 9700) works (~52 s from Port Sarim).
- Recipe: `combat` Jailer (area (2932, 9696) radius 6, `loot: ['Jail key']`; killed in 30-40 s at Att/Str/Def 70), `interact` use Jail key on Door (2931, 9690) from (2931, 9691), then `talk` Velrak (choices "know anywhere good", "Yes please") gives the Dusty key. The Jailer respawns and is aggressive. The plan's `talk` phase with `use:` walked to (2931, 9685) and failed "No path ... no waypoints" on the closed door, so the door step is its own `interact`. [v 2026-10-31 conductor3 local]
- The Jail key drop needs a free pack slot; the combat `loot` did not pick it up in one run, the `pickup` task did. [v 2026-12-20 conductor4w1 local]
- Baby blue dragons (room ~(2898, 9766)) are behind the Gate (2924, 9803): `interact` use Dusty key on Gate from (2924, 9802) opens it (server: `jail_doors.rs2`, `deepdungeondoor` accepts `dusty_key`); the log reports "the loc is gone" on success. The walker now uses the key itself (commit 0643ee05b), so a plan needs no separate gate step. [v 2026-10-31 conductor3 local]
- Baby blue dragons are level 48. Measured over 25.3 min at Prayer 83-85 (Def 96, HP ~80, Excalibur, Dragonfire shield, mithril body and legs, adamant full helm): ~112k Prayer xp/h, ~253k HP xp/h, ~764k xp/h in the trained melee skill; 8 Swordfish in 25 min (~19 food/h, ~4.8 HP damage/min), so one 18-food trip lasts about an hour. [v 2026-10-31 conductor3 local]
- Former plan `baby-blues-prayer` (promoted 1d6bfbe0f) took Prayer 83 -> 90, Attack 95 -> 99 and Defence 96 -> 99 in ~107 min of fighting: Prayer 104-112k/h (70-77% of the method floor), Attack ~734k/h, Defence ~747k/h, HP ~240-250k/h; a Babydragon bone buries for 750 XP, ~139 bones/h. Restock cycle ~227 s: leave the dungeon 110 s, Falador West bank 6 s, back through the gate 111 s; 18 food lasted ~40 min at Defence 96-99. `bank` refuses while in combat ("in combat at ..."), so the plan's `travel` `flee: true` leave phase runs before it. [v 2026-10-31 conductor3 local]
- The bone is "Babydragon bones". `combat` with `buryBones: true` and `maxLevelGap: 60` buries them continuously; no `loot` param is needed. Prayer points fell to 2 with no effect when no protection prayer is used. [v 2026-10-31 conductor3 local]
- Set the combat `skill` to an unmaxed melee skill (Attack/Defence) once Strength is 99: melee xp here is ~7x the Prayer xp, and the 764k/h run trained maxed Strength, wasted. [v 2026-10-31 conductor3 local]
- Banking for this trip: 12 Swordfish + 12 Tuna + Salmon filled all 28 slots; a deposit keeping only Dusty key and Coins also banks the Hammer and Maze key (re-take them if a later quest needs them). [v 2026-10-31 conductor3 local]
- Superseded Excalibur version of `prayer-99`: melee at 99 everything (plan `prayer-99`, `allowMaxed`, Excalibur, Dragonfire shield): Prayer 95 -> 98 +221k in ~145 min, ~105k Prayer/h while fighting and ~91k/h with 5 restock trips (~3.8 min each, Falador West bank). Food runs ~21 per hour (52 Swordfish/Tuna/Salmon). With no food held, `combat` refuses the level-48 dragons (no-food limit 5), so a Prayer run needs ~21 food per planned hour banked first; at Fishing and Cooking 99, former plan `catherby-swordfish` (harpoon 5 gp at Harry's) fished and cooked 24 Swordfish/Tuna in ~5 min with no burns. [v 2026-10-31 conductor3 local]
- Ranged at the same room (plan `ranged-dragons`: Oak shortbow, Steel then Iron arrows, arrows in `loot`, `buryBones`) gave about 480k Ranged/h, ~71k Prayer/h and ~160k HP/h at Ranged 45-95: Prayer/h is below melee's 104-112k/h because kills are slower. Ranged: [ranged](ranged.md#verified-training-spots). [v 2026-10-31 conductor3 local]
- Lesser demons attack at the gate: see `learnings/hazards.md` (Taverley Dungeon dragon gate).
- Aberrant specters drain Prayer, Attack, Strength and Defence on every hit (`aberrant_specter.rs2` stat_drain): standing next to one with protection off took Prayer 41 -> 2. See [slayer](slayer.md) and `learnings/hazards.md`. [v 2026-12-21 worker local]

- Plan `prayer-99` at Prayer 85 with the best held melee kit (Dragon longsword, Mithril body and legs, Elemental shield, Aggressive Slash, Protect from Melee + Ultimate Strength flicked together, babies at the (2898, 9766) room): +40,500 Prayer in 609 s = ~239k Prayer/h, 60 kills in 550 s (~390/h), 0 food, prayer points 82 -> 83 (zero drain). The same plan with the protection alone measured the same ~239k/h (49 kills, 0 food); without the flick the longsword run ate 35 food/h; Excalibur (superseded kit) ran 91-112k/h, ~145 kills/h. With `respawnWaitTicks` 60 the three spawns ran dry ("no free reachable Baby blue dragon"); 150 holds. The wider Taverley clusters ((2904, 9802) r17, (2900, 9802) r10, beside the Lesser demon roam and the real Blue dragons) cost 12 Swordfish on the walk in (~240 food/h) and in one run the bot died there: stay in the (2898, 9766) room. A third flicked prayer (Incredible Reflexes) lands a tick late, so plan-lint still warns `no-offensive-prayer` for it. Real Blue dragons not tried (no Anti-dragon shield held). [v 2026-12-21 conductor4w3 local]
- A prayer click clears the player's combat target (`p_clearpendingaction` in every `prayers/*.rs2` if_button script) but not the swing clock (`%action_delay`), so a flicked fight must attack again in the flick's tick or each swing that falls due there slips. A click also drops a pending ground-item take (the walk ends on the tile, nothing is taken), so it must be sent again. The `combat` task's flick does both; numbers in `conductor/docs/slayer-anatomy.md` section 6a. [v 2026-12-22 conductor4w6 local]
- A prayer click does nothing while the player is delayed (the prayer scripts need `p_finduid`). Burying delays (`bury_bone.rs2` `p_delay(0)`): a click read after the bury on tick T, or anywhere on T+1, is lost, so a flick that falls there costs prayer points (38 over 1,500 ticks of looting and burying Big bones at hill giants). The `combat` task sends a flick ahead of each bury in the same tick, after which no loss fell at a bury; the 0-4 points still lost in some 1,500-tick runs came from a `walkTo` send taking 5-10 ticks to settle on a loaded machine (load 14-36), during which no flick goes out. A flick of only part of the held set also drains: flick from a state where every held prayer reads on. [v 2026-12-22 conductor4w6 local]
- The Dragon dagger's special delays the player too (`pvm_dragon_dagger.rs2` `p_delay(0)` between its two hits), so a flick sent on its swing's tick is lost: 47 specials cost all 99 points in 6,000 ticks until the flick waited a tick there (and, sent a tick too early over a slow connection, went out again): then none in 3,000, 54 ms each way. The Dragon longsword's special has no delay. [v 2026-12-23 c5lag local]
- Incredible Reflexes as a third flicked prayer adds about 3% at the Hellhounds, the only fight the Slayer plans flick it in: with potions and a Dragon longsword, two runs of 1,500 ticks each, 2.04 damage a tick against 1.99 with two, on at 93% of the swings [v 2026-12-24 c5slay local, 200 ms]. Black demons gained nothing from it: about 89 ticks a kill over 45 kills, against 86 to 91 with two [v 2026-12-24 sr5a local]. Its seven packets are read over two ticks (five a tick), so it and the attack land a tick behind the other two, and the flick has to go out right behind each swing: every 4 ticks it met the longsword's 5-tick swings and gained nothing. At the drain timer's own 5 ticks a flick that is read a tick late costs 3 points: 12 in 331 ticks at the Black demons [v 2026-12-24 sr5a local], and with 54 ms each way and the flick on the swing's tick all 99 within 1,700 ticks, where two prayers kept them [v 2026-12-23 c5lag local]. So a fight starts with it from 40 points up, and goes back to two under 25 or after four such losses in 400 ticks.
- Plan `prayer-99` ran Prayer 88 -> 99 (+513k Prayer XP, 682 bury-bones steps, 12,780 fight steps, 0 food, HP fine; the Dragon longsword kit came from the Ardougne bank). In the (2898, 9766) room with the D long + Protect from Melee/Ultimate Strength flick it held ~130k Prayer per 400 ms game hour (~260k per wall hour at 200 ms ticks) for the whole run, in 3,000-tick windows of 118k-146k/gh, matching the worker's ~239k/h wall. An idle worker 3 tiles away for the first ~80 min took some kills but did not change the rate measurably (see `learnings/hazards.md`). The guard interrupted the fight ~11.7k times without costing food, HP or prayer points. [v 2026-12-21 conductor4 local]
- The same baby blue room with no prayers at all: Prayer 89 -> 99 (+464,250) in 28,787 ticks = ~145k Prayer per 9,000-tick game hour, food trips included (Attack 84 -> 99, then Defence; Dragon longsword, Mithril body and legs, Elemental shield). 96% of the ticks were spent in the room; three food trips of ~590 ticks each, carrying 20 Swordfish + 6 Tuna. So flicking is not needed for the rate here; the flicked run above did ~130k, on another account. [v 2026-12-21 conductor5 local, 100 ms ticks]

## Wilderness Bone Yard ground spawns

- Map spawns at the Bone Yard: 6 Big bones at (3214, 3733), (3220, 3746), (3226, 3745), (3243, 3742), (3253, 3736), (3263, 3735) and 34 Bones between x 3209-3280, z 3724-3749, level 26-29 Wilderness (the lap is in `conductor/plans/bone-yard-prayer.ts`). No quest or level needed. One bone costs the run to it, 1 tick to take and 2 to bury (`bury_bone.rs2` `p_delay(0)` refuses the next click). Plan `bone-yard-prayer` (task `bone-route`) measured 23.6 Prayer XP/tick over 4,967 ticks (536 bones, 9.3 ticks a bone, 3.7 of them running) at 100 ms ticks, where each click lands a tick late (two a bone); at 400 ms the same moves model to ~31 XP/tick, not measured. On the route's account at this point (Att/Str/Def/HP 99, save `boneyard-route`) it measured 24.4 over 4,971 ticks, lowest HP 76 of 99; skeletons hit up to 5 a tick whatever the Defence, so the task needs 50 Hitpoints. Taking another player's drop ends Iron Man status: the server hands out the map's own bone first while it is there, so only an emptied tile can give a drop (`Zone.getObj`, `Obj.ironmanReasonFor`). The task therefore holds a tile it emptied or saw empty for its respawn time, and one with a player beside it for 350 ticks (a dropped item lasts 300, `drop.rs2`); a bone on a tile new to the run is left for 300 ticks unless its respawn is seen, about 245 ticks lost once a start, and so is one that a player seen within 350 ticks may have dropped unseen, out of view both when made and 100 ticks later when it opened (all times out of view of the last 300 ticks count, not only the last). With another player in view for 300 ticks and no bone taken it leaves; one passing through for 50 ticks costs about 600 ticks (model of the yard, not played). A player's combat target is only published once that player is hit, so the task leaves on a hit taken with a skulled player in range. [v 2026-12-23 c5bone local]
- The yard alone at 400 ms ticks: 29.2 Prayer XP/tick over 13,155 ticks from Prayer 92 to 99, as in both maxed runs; never under 28.4 in 900 ticks. With other bots running the same lap the bones do not go round: 12.1 beside one (which got 16.8), 6.8 to 14.5 each beside two or three. Leaving after 586 ticks beside three for the ghasts took 18,042 ticks in all from Prayer 92, against 13,485 alone. [v 2026-12-23 bymain local]
- Bones a Chaeldar Slayer block from 1 to 99 drops (big, babydragon; local 25x XP): about 113,000 Prayer XP on average, under 29,000 in 1 draw of 20 and 5,000 in 1 of 100; about 142,000 on average with bronze dragons fought, and about 14,000 more counting the plain bones of kurask and bloodvelds. So top Prayer up after Slayer, not before it. Model, not measured: 5,000 simulated blocks over `slayer_tasks.dbrow` weights and amounts, unfought kinds replaced by a Turael task. [v 2026-12-23 model]

