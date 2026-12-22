# Herblore

Herblore is used to create potions and poisons. Druidic Ritual is **not** needed in this revision: identifying a herb checks only a members world and the Herblore level (`skill_herblore/scripts/identifying/identify.rs2:59-73`, whose comment says early OSRS had no Druidic Ritual check), and `attempt_brew_potion` (`brewing/brew_potion.rs2:98-147`) has no quest check either; a worker with the quest not started identified a grimy guam and brewed an Attack potion. The quest is still worth its XP reward. [v 2026-10-23 conductor3w5 local]

## Herb Identification

Unidentified herbs are identified through the Herblore skill. Higher levels unlock new herb types.

| Level | Herb | Identify XP |
|-------|------|-------------|
| 3 | Guam leaf | 2.5 |
| 5 | Marrentill | 3.8 |
| 11 | Tarromin | 5 |
| 20 | Harralander | 6.3 |
| 25 | Ranarr weed | 7.5 |
| 30 | Toadflax | 8 |
| 40 | Irit leaf | 8.8 |
| 48 | Avantoe | 10 |
| 54 | Kwuarm | 11.3 |
| 59 | Snapdragon | 11.8 |
| 65 | Cadantine | 12.5 |
| 67 | Lantadyme | 13.1 |
| 70 | Dwarf weed | 13.8 |
| 75 | Torstol | 15 |

Levels and XP from `identified_herb_level` / `identified_herb_exp` (tenths) in `server/content/scripts/skill_herblore/configs/herbs.obj`. [v 2026-10-09 conductor1 local]

## Potion Making

1. Fill a vial with water (buy vials from Taverley herblore shop or make via glassmaking)
2. Add an identified herb to the vial of water → Unfinished potion
3. Add a secondary ingredient → Finished potion

### Finished potions (level / XP)

From `brew_potion_level` / `brew_potion_exp` (tenths) in `configs/brewing/brew_potion.struct`; potion names are inferred from the obj names. Attack 3 / 25, antipoison 5 / 37.5, strength 12 / 50, restore 22 / 62.5, energy 26 / 67.5, defence 30 / 75, agility 34 / 80, prayer restore 38 / 87.5, super attack 45 / 100, super antipoison 48 / 106.3, fishing 50 / 112.5, super energy 52 / 117.5, super strength 55 / 125, weapon poison 60 / 137.5, super restore 63 / 142.5, super defence 66 / 150, anti-dragon (lantadyme + dragon scale dust) 69 / 157.5, ranging 72 / 162.5, magic 76 / 172.5, Zamorak brew (torstol + jangerberries) 78 / 175. Unfinished-potion levels: marrentill 5, tarromin 12, harralander 22, ranarr 30, toadflax 34, irit 45, avantoe 50, kwuarm 55, snapdragon 63, cadantine 66, lantadyme 69, dwarf weed 72, torstol 78. [v 2026-10-09 conductor1 local]

## Supply and route (server data, research 2026-10-16)

- Unfinished potions give 0 XP (the `unf_*` structs have no `brew_potion_exp`); only cleaning and the finished potion pay. Real XP is tenths x 2.5. [server data, unverified in game 2026-10-16]
- No shop sells herbs. Herbs come from the shared random-herb drop table (weights /128: guam 32, marentill 24, tarromin 18, harralander 14, ranarr 11, irit 8, avantoe 6, kwuarm 5, cadantine 4, lantadyme 3, dwarf weed 3; `drop tables/scripts/shared_droptables.rs2:2-31`). Best dropper: chaos druids, ~0.45 herbs per kill (20 HP, 50-tick respawn; 11 spawns in Edgeville Dungeon near (3110, 9936), 6 in Taverley Dungeon (2934, 9849)). Shop-bought secondaries: eye of newt (Port Sarim 300 stock, Taverley 800) for attack (guam) and super attack (irit), and chocolate dust (2 gp, Funch's Fine Groceries and Grand Tree Groceries, Tree Gnome Stronghold) for energy potion (harralander); vials of water at East Ardougne (500). Averaged over the table that is ~459 XP per herb (clean + those two potions), ~70-100k Herblore XP/h at chaos druids. [model, research 2026-10-16]
- Taverley Dungeon chaos druids (area `{x:2933,z:9849,radius:16}`), Falador West bank (2947,3367), maxed melee with Excalibur, 4 food, Dusty key + coins held: ~0.47 herbs per kill, ~450 kills/h (8 s per kill against a 6-spawn, 50-tick ceiling of ~1,080/h), about 18 herbs per trip in ~7 min (5.4 fighting, 1.0 back to the druids, 1.2 to the bank), ~140 grimy herbs/h with trips. Kills counted as Strength XP / 2,000 (20 HP x 4 x 25). Cleaning a 26-herb batch took 21.6 s. Jatix (2899,3427): 12 Vial + 12 Eye of newt in 37 s for 60 gp; the Taverley fountain (2891,3438) filled 12 vials in 13 s. [v 2026-10-31 conductor3 local, plan herblore-stockpile]
- An Attack potion (Guam leaf + Eye of newt) pays 625 XP. The `herblore` task (mode `all`, pairs guam/Eye of newt) makes 8 unfinished and 8 finished in 13.8 s. Cleaning 147 druid herbs gave 40 Guam, 18 Tarromin, 16 Marrentill, about 22 Harralander, 8 Kwuarm, 6 Ranarr, 6 Avantoe (the runner's per-type deltas, which miss some of the batch). A grimy herb above the Herblore level stays grimy and fails a `clean` preflight once it is the only herb left in the pack. [v 2026-11-01 conductor3 local, plans herblore-brew and herblore-finish]
- Energy potion (Harralander + Chocolate dust) pays ~1,687 XP; 7 brewed for +11.8k. Funch's Fine Groceries and Grand Tree Groceries (Tree Gnome Stronghold, both on plane 1: `travel` with `level: 1` before `shop`, which ignores `at.level`) held 5 Chocolate dust each per visit; restock not measured. One Jatix visit sold 7 of 10 Vials asked for (cause not checked). [v 2026-11-01 conductor3 local, plan herblore-energy]
- Edgeville Dungeon chaos druids at melee 99 with a Dragon longsword: ~287 herbs/h and ~795 kills/h, 0 food over 39 min. They are aggressive casters (attackrange 8). Ground-spawn herbs are Iron Man-safe. [v 2026-12-21 worker local]
- XP per herb is set by which potions a stocked secondary allows, not by the herb count. The drop table is the same everywhere (guam 32, marrentill 24, tarromin 18, harralander 14, ranarr 11, irit 8, avantoe 6, kwuarm 5, cadantine 4, lantadyme 3, dwarf weed 3 of 128), so per herb: cleaning ~146 XP, Attack + Super attack (Eye of newt) +312, Restore (Red spiders' eggs) +171, Prayer + Fishing (Snape grass) +320, Strength + Super strength (Limpwurt root) +298, antipoison (Unicorn horn dust) +176: ~630 with newts and eggs, ~950 adding Snape grass, ~1,250 adding Limpwurt. [model from server data, 2026-12-22]
- Edgeville Dungeon Red spiders' eggs: 6 ground spawns (3117,9951), (3118,9948), (3119,9949), (3126,9958), (3128,9956), (3129,9954), 100-tick respawn, inside Wilderness level 4-5 beside the druids, with Deadly red spiders on them (they hit the bot while it takes the eggs; `pickup` with `wilderness` and area {x:3122,z:9951,radius:8}). Four eggs took ~100-135 ticks plus ~30-75 back to the druids; Restore potions (Harralander + eggs) paid 1,562 XP each. [v 2026-12-22 conductor4w1 local, plan herblore-edgeville-full]
- Checked in server content 2026-12-22: the Snape grass potions are Prayer (ranarr, Herblore 38, 875 tenths = 2,187 XP) and Fishing (avantoe, 50, 1,125 = 2,812); Restore (Red spiders' eggs) is harralander 22 / 625 (1,562 XP) and snapdragon 63 / 1,425; Attack 250 tenths = 625 XP, Super attack 1,000 = 2,500. The Snape grass ground spawns (`maps/m45_51.jm2` OBJ, origin 2880,3264) are (2906,3297), (2907,3295) and (2917,3274) in the Crafting Guild, matching the bullet below. Chaos druids also drop Snape grass (1 in 128 kills, `chaos_druid.rs2`), so the Taverley loot filter that takes it needs no trip. The random-herb table has no Snape grass or Limpwurt entry. [server data, conductor4w4 2026-12-22]
- Snape grass: 2 ground spawns at (2906,3297) and (2907,3295) (a third in the Crafting Guild at (2917,3274) was not used), beside the Hobgoblin camp (area {x:2908,z:3288,radius:22}, Falador West bank 80 tiles away). Taking the grass between Hobgoblin kills gave about 1 grass per 95 ticks over 3,100 ticks (the two spawns respawn in 30 ticks, `respawnrate=30` in `potions_additives.obj`, so the ceiling is 1 per 15; the ~95 ticks came from the Hobgoblin kill loop between takes, not from the respawn); the Hobgoblins (lvl 28, 22/128 Limpwurt root) gave 1 root per ~160 ticks, 5-6 kills of ~27 ticks. A Prayer potion pays 2,187 XP and a Fishing potion 2,812, so a grass is worth ~2,400 XP for ~95 ticks (25 XP/tick, 3x the druids); a Limpwurt root is worth ~1,650 XP for ~160 ticks, about what the druids pay. [v 2026-12-22 conductor4w1 local, plan herblore-supplies]
- Gathering the grass without fighting: 28 grass a trip from Falador West in 644-653 ticks (23 a grass), the two spawns refilling every 31 ticks; the third spawn (2917,3274) cannot be reached from outside the Crafting Guild fence. [v 2026-12-22 conductor4w1 local, 200 ms ticks]
- Blue dragon scales (5 spawns, (2902..2910, 9796..9809), Taverley Dungeon adult room): from Falador West through the Dusty-key gate ~290 ticks in, 22 scales in ~150 (30-tick respawn), Falador Teleport out: ~480 ticks bank to bank. HP fell ~27 with the anti-dragon shield, and about the same with Protect from Magic and no shield (20 scales, Prayer 56 -> 26). [v 2026-12-22 conductor4w1 local, 200 ms ticks]
- "XP/h" in this file is per wall-clock hour of the local stack's 200 ms ticks, i.e. per 18,000 ticks: a 9,000-tick arm's XP doubled. Cold-start 9,000-tick arms from the conductor4 save (empty herb bank, Herblore 61 -> 67-68): Edgeville druids + Attack/Super attack 35.6k, + Restore 41.0k (4 Restore, 22 Attack, 4 Super attack made), the same with Slayer-style field cleaning (clean at 12 grimy herbs, drop the leaves no recipe uses) 38.2k: the stop-and-settle of each field clean (55 ticks) and the clean cost what the shorter trips saved. [v 2026-12-22 conductor4w1 conductor4w8 local]
- A fight leg at the Edgeville druids is ~800 ticks for 35-45 kills (21 ticks a kill) and ~17 herbs; the trip is to-bank 88, clean 30, bank 25, to-druids 80-180 (the spiders at the ladder keep the bot in combat); one Jatix supply round from Edgeville (13 Vials + 13 Eye of newt) is ~400 ticks (buy 179 incl. the walk, fill 37, stash 172), a batch of 9 potions 60. [v 2026-12-22 conductor4w8 local, plan herblore-edgeville]
- Yanille dungeon chaos druids (7 spawns, 2613,9485) are behind a locked Door (2601,9482) beside the staircase landing (2601,9478): "Pick Lock" needs Thieving 82 and a Lockpick in the pack ("You need a lockpick for this lock"; plain Open says locked). A Lockpick is a Rogue pickpocket loot (Wilderness only) or a ground spawn at (2615,9571), itself behind the pen's north ladder (2620,9497); the world index does not name that cave as a plane, so a `travel` into it stops at the landing. Not used. [v 2026-12-21 conductor4w6 local]
- Iron Man and the Edgeville Dungeon: ground spawns (Red spiders' eggs) do not disqualify. `Obj.ironmanReasonFor` returns NONE unless the obj is a DESPAWN-lifecycle item with another owner; map spawns are RESPAWN, and a world-origin drop is only GROUND_PICKUP when another player owned it (`server/engine/src/engine/entity/Obj.ts:71`, `ObjOps.ts:147`). The Edgeville druid spawns are in the Wilderness (z >= 9920, level 1-4); `combat` with `wilderness: true` (underground, level <= 5, `minFood` food held) and `travel` with `wilderness: true` work there, see plan herblore-edgeville. The Red spiders' eggs there are ground spawns that `combat` loot never takes (it picks only drops beside a fight), so no Restore potions were measured. [server data + code read 2026-12-21 conductor4w6; not measured]
- A/B from one replay save (Herblore 57, 99 melee, empty bank), 9,000 ticks (30 game-min at 200 ms) each, plans with the Attack/Super attack potion leg: Taverley (herblore-loop) +39.7k Herblore = ~79k/h (3 brews 24.4k + cleaning 15.4k, 6 fights); Edgeville Dungeon (herblore-edgeville) +40.7k = ~81k/h (3 brews 26.3k + cleaning 14.5k, 7 fights); a tie within noise, Taverley with no Wilderness. Cleaning alone: Taverley ~31k/h, Edgeville ~29-33k/h (39-min run, 287 herbs/h, 0 food). Both need ~400 coins banked for Jatix (the replay bank held none: ~2.6k coins came from 350 ticks of Falador guard pickpocketing). An Energy-potion leg (Harralander + Chocolate dust, ~1,687 XP, ~31 Harralander/h) was drafted and not measured: the Stronghold walk from Edgeville ended the draft plan in a no-progress loop. [v 2026-12-21 conductor4w6 local]
- Cleaning and mixing cost no ticks while running, so plans clean and brew on walks (a phase's `carry`). The server takes two uses a tick; the queue gets about one a tick (`learnings/walking.md`). Same saves, old plan against new, in ticks: druids to Falador West with 25 herbs, cleaned and banked: 262-269 before, 205-209 after (3 runs each); 9 Fishing potions with the Snape grass trip they need: 476-488 before (3 runs), 427-445 after (3 runs). [v 2026-12-22 conductor4w8 local, 200 ms ticks]
- `herblore-loop` from one save (Herblore 93), 18,000 ticks, one run per arm, before brewing on the walk: with the Snape grass leg 281,470 XP, Attack and Super attack only 50,410. 267,573 of the 281,470 came in the first 9,000 ticks from leaves already banked. Ticks of the grass arm: 55% fighting, 13% walking to and from the druids, 12% on the grass (53% of that waiting for respawns). [v 2026-12-21 conductor4w4, conductor4w5 local, 100 ms ticks] Its steady state, on herbs it loots, is modelled, not measured: about 8.0 XP a tick against 5.1.
- Taverley druids with 99 melee, 2 food, no Dusty key needed (the key is for the dragon gate only): 13.5-14.5 kills/min (about 850/h of a 1,080/h ceiling), 0.44 herbs per kill, ~65 s of walking per trip (Falador West bank to the druids 31-37 s each way). A pack of 19 free slots held 12-15 herbs plus 3-6 Vials of water the loot list also took (druids drop Vials 10/128): do not loot Vials; with 2 food the trip is 25 herbs. Measured over 28 min of plan herblore-loop including trips: 97 herbs cleaned plus a part pack (~230 herbs/h with the Vial-clogged pack). [v 2026-12-21 conductor4w6 local, plan herblore-loop]
- Potion leg from Falador West: batch of 9 (withdraw 2 s, brew 8 s), supply round of 13 Vials + 13 Eye of newt (Jatix buy 19 s, Taverley fountain 6 s, walk back and stash 16 s): ~53 s per 9 potions, Attack potions 5,625 XP per batch, Super attack (irit) 13,125 for 4 irit + 5 guam. [v 2026-12-21 conductor4w6 local]
- All grimy herbs are named "Herb" and each type takes its own bank slot, so a withdraw by name must sum across slots. [v 2026-10-31 conductor3 local]
- Chaos druid loot fills the pack with junk clean herbs when the loot filter takes them; when `combat` fails "no free reachable Chaos druid" the loot is blocked by a full pack: bank them. An unidentified `Herb` x1 left in the pack stalls `herblore` clean (preflight "nothing to do" at Herblore 62). Taverley druid loop from Herblore 62 to 92 (plans eadgars-ruse/herblore-loop run): ~77k Herblore XP per game hour (9,000 ticks) while the banked herb stockpile lasts, ~42k once it runs out (Herblore 90+). [v 2026-12-22 conductor4 local]
- Quest lumps (x25, all implemented): Jungle Potion 19,375 (Druidic Ritual only), Digsite 50,000 (Herblore 10, Agility 10, Thieving 25), Eadgar's Ruse 275,000 (Herblore 31 at start, Death Plateau + Troll Stronghold done, a troll potion; completed in game, the others not [v 2026-12-22 conductor5 local]), Shades of Mort'ton 8,375 + 50,000 (+50,000 Crafting). ~403k together, ~40% of the 99 total on this server's XP curve. [server data 2026-10-16]
- Plan herblore-from-bank (banked clean herbs, Herblore 93 -> 998,458 XP, 99 combat, Prayer 99): 4.4-4.8k ticks, 0-3 Swordfish eaten, lowest HP 43-80. Blue dragon scales (five spawns x 2902-2910, z 9796-9809, respawn 30) are taken with Protect from Magic on, no anti-dragon shield: the stay drains ~62 prayer points; 16 scales in ~270 ticks including the walk from the north corridor (2913,9831), the gate and the post-pickup fight wait; Falador Teleport works in combat there; a cast sent on the tick the last vial fill still delays the bot is dropped (cast again). Vials: ~170 ticks per 24 filled (Jatix + Taverley fountain + teleport back). [v 2026-12-21 conductor4w3 local]

## Goutweed (after Eadgar's Ruse)

Task `goutweed`, draft plan `conductor/plans/goutweed.ts`. [v 2026-12-22 conductor4w7 local]

- Each Goutweed Crate search gives 1 goutweed and the sleeping guard knocks you out (0-6 damage) back to (2865,10088). Sanfew swaps every goutweed held for one druid-table herb each (identical slot count; talk choice "goutweed").
- The patrol guards look in the four cardinal directions only, own tile plus one, plus two while between patrol points. Running a path the guard model clears: about 24 ticks per goutweed, about 40 ticks per herb over whole trips (chaos druids: 78-87). A walk that lands a tick late gets caught (seen at 150 ms ticks, not at 180-210 ms or 400 ms; at 100 ms one fill of 22 took 4 catches and about 580 ticks [v 2026-12-22 conductor5 local]).
- Inner door (2861,10092): the corridor side opens it from (2862,10092), but the guards' side also has tiles east of the door line (e.g. (2862,10085-10086), (2862-2864,10077-10085)), so x alone does not say which side a player is on. The door can close again behind the player. [collision data; v 2026-12-22 conductor5 local]
- At 400 ms ticks (the real server's): no catches in three fills, 24-25 ticks per goutweed, and two whole trips of 816 ticks for 19 herbs and 866 for 21, about 42 ticks a herb. [v 2026-12-22 conductor4w7 local instance 3]
- Falador Teleport to Sanfew 115 ticks (with dialog), Sanfew to Falador West bank and restock ~99, Trollheim Teleport 13, walk into the storeroom ~146. Food goes mostly to the knockouts.
- The walk in crosses the Troll Generals' room ([hazards](../../learnings/hazards.md)). At combat 126 / 99 HP no General targeted the bot in 15 crossings; lower levels are untested, and the plan's Hitpoints 85 and Defence 85 follow the hazards row's survival profile (in rune armour), so an unarmoured crossing is still unproven. [v 2026-12-22 conductor4w7 local]
- Plan `goutweed-potions` (goutweed herbs, Snape grass and Blue dragon scale potions, one run), Herblore 70 to 85: goutweed bank to bank 42 ticks a herb; a Snape grass trip 653 ticks for 28 grass; a scale trip 478 ticks for 20 scales with Protect from Magic (flicked, no shield) and 4 Swordfish, HP 99 to 80. A Vial of water cost about 12 ticks in the plan (the Jatix, fountain, bank loop, with newts sharing the visit) and brewing about 5 a potion. A herb was worth about 1,130 XP; steady state is about 19 XP a tick, under the 22.0 modelled mostly because of the vial trips. [v 2026-12-22 conductor4w1 local, 200 ms ticks]

## Secondary Ingredients & Sources

| Ingredient | Source |
|-----------|--------|
| Eyeball | Shops (3 gp), monster drops |
| Mistletoe | Shops (3 gp), monster drops |
| Unicorn horn dust | Ground unicorn horns (pestle & mortar) |
| Chocolate dust | Ground chocolate bars from Cook's Guild |
| Blue dragon scale dust | Taverley Dungeon |
| Wine of Zamorak | Chaos Temples (Falador, Wilderness level 38) |

## Weapon Poison

Can be applied to arrows, daggers, and other pointed weapons. Causes gradual damage to targets until they use an antidote or the poison wears off.

## Notes

- Vials can be bought in Taverley or crafted via glassmaking.
- Herbs are dropped by many monsters and can be farmed.
- Cleaning herbs gives small XP and is required before use in potions.
