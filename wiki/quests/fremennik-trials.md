# The Fremennik Trials

Script facts are read from `server/content/scripts/quests/quest_viking/`; lines tagged `[v ...]` were played
in game. The plan's time, levels and kit are under "Plan status".
Att/Str/Def/HP 70 with 16 lobsters died to Koschei's third form. [v 2026-10-31 questw4 local]

## Overview

- Start and finish: talk to Brundt in Rellekka. Dialog choices "Do you have any quests?", "Yes, I am interested.", "I want to become a Fremennik!" (final one only once the votes are in). [v 2026-10-31 questw4 local]
- `%viking` counts votes; Brundt's final dialog needs 7. Exactly 7 trials each add one vote (Swensen maze, Manni drinking, Sigli Draugen, Thorvald Koschei, Sigmund trading chain, Peer house, Olaf bard); Thorvald's two add sites are exclusive. So all 7 trials are required.
- Mid-quest levels apply to the lyre only: Woodcutting 40 (branch), Crafting 40 (unstrung lyre), Fletching 25 (string it).
- None of the progress values reach the client as numbers, but the quest journal names every trial begun or won and the last elder of Sigmund's forward chain who was asked (`viking_journal.rs2`), so a plan started again needs no ledger. [v 2026-12-24 qtune1 local]
- One round does all seven: starts and the forward chain in Rellekka with the maze (555 ticks from the Seers' bank), the forest (Draugen, branch, Lalli), Askeladden and the goods back, Lalli's stew, Seers (wheel, keg), the workman, the altar, the longhall, Peer, Koschei. [v 2026-12-24 qtune1 local]
- Manni, Thorvald and Olaf print "Congratulations" game messages; Swensen, Sigli, Sigmund and Peer give chat dialog only.
- Rellekka has no bank; Seers' Village bank is the nearest.

## Trials

### Swensen (maze, via Hallifred)
- Talk to Hallifred, "Yes". Top ladder loc 4158 "Climb-down" at (2644,3657) inside his house; arrival (2631,10004).
- Maze world coords = (2624+lx, 9984+lz), level 0. All portals are named "Portal": target by tile.
- Correct chain, local portal tile -> arrival tile: P1 (7,18)->(18,34); P2 (15,31)->(26,20); P3 (32,20)->(44,31); P4 (41,34)->(6,45); P5 (6,39)->(29,50); P6 (32,53)->(45,42); P7 (42,45)->(41,54).
- Verified: Swensen's house door (2645,3663) is a custom door the walker does not open: `interact` it with its tile. Ladder down (2644,3657), arrive (2631,10004). Portals by interact tile in order: (2631,10002), (2639,10015), (2656,10004), (2665,10018), (2630,10023), (2656,10037), (2666,10029); exit ladder (2665,10037). The vote registers only if Swensen is within 5 tiles of the exit (2649,3661); redo the maze when his "finished my maze" line is absent. About 30 s. [v 2026-10-31 questw4 local]
- Exit ladder loc 4160 "Climb-up" at local (41,53) = world (2665,10037); lands in Hallifred's house and completes the trial.

### Manni (drinking)
- Talk, "Yes". Keg of beer from the table at (2660,3676) (the take option exists only while his trial is started). Honest drinking always fails; use the cheat:
  1. Give Beer or a tankard to the council workmen (`vt_council_workmen`, bridge workmen near Seers / Rellekka bridge) for a Strange object (firecracker).
  2. Light it with a tinderbox (140-200 tick fuse; it explodes if held too long) and put it in the drain pipe `viking_pipe_end_longhall` (loc 4162, map square m41_57; tile not extracted).
  3. Low alcohol keg: Seers' Village poison salesman, "Talk about the Fremennik Trials", "Yes", 250 coins; only while Manni's trial is started.
  Verified: buy the keg from the Seers poison salesman (choices "Fremennik Trials", "Yes"); the council workman is at (2655,3592); put the Lit strange object in the pipe at (2663,3674) with "Put-inside"; the keg table is (2660,3676). [v 2026-10-31 questw4 local]
  4. After the cracker is in the pipe, use the low-alcohol keg on the beer keg inside the longhall (x 2655-2662, z 3665-3681); talk to Manni, "Yes".

### Olaf (bard)
- Talk, "Yes". Chop the musical tree for a Branch (WC 40, axe, free slot); knife on branch -> unstrung lyre (Crafting 40).
- Golden wool: Lalli "Other human?"; Askeladden gives a Pet rock; Lalli again; put rock, cabbage, potato, onion into Lalli's Stew (cauldron, use-on-loc); Lalli again -> Golden fleece. Spin at a wheel: Rellekka's is Fremennik-only; the Seers' Village wheel (2711,3471) level 1 works via interact use. The conductor spinning task does not do fleece.
- Golden wool on the unstrung lyre (Fletching 25). A raw shark, manta ray or sea turtle on the Fossegrimen altar (`viking_lake_shrine_altar`, SW of Rellekka) -> Enchanted lyre.
- Verified tiles: musical tree (2738,3638); Lalli (2770,3622), choice "Other human?"; Lalli's Stew (2772,3623), use rock, onion, potato, cabbage in that order (vegetables first, rock last); Seers wheel (2712,3471) on level 1, and the walker cannot plan from level 1, so climb down the ladder (2715,3470) first; Strange altar (2626,3598); play the lyre at (2658,3683) and wait for the "Bard's Trial" message. [v 2026-10-31 questw4 local]
- Pass the longhall backstage door (`viking_bard_backstage_door`); use the lyre in zone x 2655-2662, z 3680-3685.

### Thorvald (Koschei)
- Talk, "Yes". `viking_warrior_ladder` ("Climb-down", option 2) refuses entry with any weapon, armour, gloves, logs, runes, arrows etc. worn or held. Peer banks everything ("Ask about depositing your equipment"); withdraw at the Seers' Village bank.
- Koschei forms (attack/strength/defence-style stats, hp): 20/20/20 30 hp; 40/40/40 50 hp; 60/60/60 70 hp; final 255/255/5 255 hp. Beat the first three unarmed (food allowed); the final form's killing hit gives a fake death, teleports you out, and the trial counts. Form 3 drains prayer. Reward: the Fremennik blade.

- Verified: ladder (2667,3694), Climb-down is op2; arena on level 2 around (2671,10098); the fake death teleports the bot to the roof (2667,3692) on level 1, healed, and the trial counts. The fourth form (255 hp) hits for at most 1, and only its blow at 1 hp ends the trial: carry no food (each bite puts the end off), and take nothing for the bot's hitpoints before it, for each costs about 3 ticks there. It strikes back only once it is hit. Under half its hitpoints the engine's low-HP guard ends a `combat` run and the disengage climbs out of the arena, for ever at 76 Hitpoints; a `travel` with `flee` onto the bot's own tile stands and takes the hits. A first form fight without the protection prayer costs few hitpoints at Defence 86. [v 2026-12-24 qtune1 local] The `combat` target is the exact name `'Koschei the deathless'` (a regex like `'^Koschei the deathless$'` never matches; same for `'The Draugen'`). [v 2026-10-31 questw4 local]

- Koschei comes 20 to 70 ticks after the climb down, and shows no hitpoints for 7 to 40 ticks after each change of form: he is not gone. His forms are npcs 1290 to 1293. [v 2026-12-25 TuneRead's recordings, 19 visits, local]
- Another player's Koschei stands in the same arena, and one left by a log-out for 1,000 to 2,000 ticks: "That is not your opponent!" (`viking_thorvald.rs2`); 284 vain clicks on one took a visit from 480 to 880 ticks. The bot's own one shows hitpoints once hit. [v 2026-12-25 qtune1 local]

### Sigli (Draugen)
- The talisman's "Locate" spawns a Butterfly NPC (`viking_draugen_safe`) at one of 4 spots, (2688,3572), (2720,3616), (2656,3616) or (2720,3680), each up to 20 tiles off, and it wanders up to 40 from there [server data]: a hunt needs the area round (2695,3625) out to 112 tiles. Locate prints a compass message ("The talisman guides you north-west" etc.) until within 3 tiles, then "The Draugen is here! Beware!" and spawns "The Draugen" (level 69, 60 hp, stab/slash/crush defence 100, melee only). The butterfly wanders and may time out.

- Verified: the Draugen fights back only once attacked first; white wolves in the Draugen forest attack, and a fight with them stopped the plan at "in combat" until a wolf-fight phase was added. The `locate` task can hop toward its target across a cliff to a ledge such as (2675,3600) or (2689,3602) and fail "Route ... over the 120 allowed"; three such hops fail the run; with `step: 24` it takes the 48 tiles round the ledge. [v 2026-10-31 questw4 local] From the town's bank of the river the hints lead north along it to about (2681,3715), 132 to 168 tiles' walk from the forest: start each hunt from (2690,3630), and go round the ledge at z 3600 to (2700,3562) if it stops one. [v 2026-12-25 TuneRead's recordings, local]
- The client shows the butterfly (npc 1280) within 15 tiles, and it was in view for more than half of a hunt that paced round it for 480 ticks: walk to the one the hint points at (`locate`'s `guise`). [v 2026-12-25 qtune1 local]
- "The Draugen is here!" needs more than a stand within 3 tiles of the butterfly: `viking_sigil.rs2:204-211` measures from the npc its `npc_huntall` loop left active, the last attackable one within 15 tiles (`ScriptIterators.ts:264`). With an animal or a warrior that near the talisman goes on giving hints, or on the butterfly's own tile says nothing: follow it until it is away from them. [server data; v 2026-12-25 qtune1 local]
- Every hit of the Draugen is melee: behind Protect from Melee it needs no food.

### Peer (house puzzle)
- Door `viking_seers_door1` ("Solve the riddle") opens interface `combolockdoor` (pack id 10051): up arrows com_48/50/52/54, down com_47/49/51/53, confirm com_57. Riddle chosen by random(6) and read from a mesbox ("Read the riddle"); answers by riddle id (wheel values 0-25 = A-Z, wrapping), `viking_peer.rs2:288-380`:

| id | Answer | Wheels |
|---|---|---|
| 0 | MIND | 12, 8, 13, 3 |
| 1 | TREE | 19, 17, 4, 4 |
| 2 | LIFE | 11, 8, 5, 4 |
| 3 | FIRE | 5, 8, 17, 4 |
| 4 | TIME | 19, 8, 12, 4 |
| 5 | WIND | 22, 8, 13, 3 |

- Riddle ids by text: 0 "most powerful tool you will possess" (MIND); 1 "wears more rings the older I get" (TREE); 2 "when stolen from you causes you death" (LIFE); 3 "cannot die as long as it has food" (FIRE); 4 "crushes mountains, drains rivers" (TIME); 5 "helps to make bread, let birds fly and boats sail" (WIND).
- The rest of the house (tap, buckets, jugs, vase, range, table, mural, key) is item/loc work; the final door needs the Seers' key (`viking_seers_door2`). Entering the house with items worn/held is checked at the door (`viking_peer.rs2`, peer_house_check).
- Verified: the combolock leaves the bot on the door tile (2631,3667). The house has two floors; level 0 west room (ladder up 2631,3663; door 1 at 2631,3667) and east room (ladder 2636,3663; door 2 at 2636,3667). The puzzle floor is level 2, which is also the Koschei arena's level, so gate on the house box x 2628-2639, z 3659-3666, not the level alone. The mural is used from (2634,3663) itself, which belongs to the east room; both Red disks go in on one trip. [v 2026-12-24 qtune1 local] It is usable only from the east room, entered from the level-2 trapdoor (2636,3663): Open, then Climb-down. Puzzle chain: unicorn head -> Red disk; bull head -> Wooden disk; bookcase search -> Red herring; cook it on the range -> red goop; goop on the Wooden disk -> second Red disk; two disks on the mural -> Vase lid; cupboard (2629,3660) -> bucket; chest (2635,3660) -> jug; water: fill bucket at the tap, full bucket on the empty jug, empty the full jug in the drain, 2/5ths bucket on the empty jug, fill the bucket again, full bucket on the 2/3rds jug, the 4/5ths bucket on the scales chest (2632,3665) -> Vase; vase on the tap, lid on the vase -> Sealed vase; sealed vase on the Frozen table (2638,3665) -> Frozen key; key on the range -> Seers' key; door 2 with the key gives the vote and wipes the puzzle items (cooked herring stays). About 4 min. The loc list lags the game by one selection and a done phase picked twice in a row ends the plan, so Open/Search pairs need a cheap failing settle phase between them. [v 2026-10-31 questw4 local]
- The wheel logic is shared with the Tribal Totem door, see [tribal-totem.md](tribal-totem.md).

### Sigmund (merchant, trading chain for a rare flower)
- Chain: sailor (docks), Olaf (boots), Yrsa (clothes), Brundt (tax note), Sigli (hunters' map), Skulgrimen (bowstring), fisherman, Hallifred (map), Peer (forecast), Thorvald (contract), Manni (token), barkeep + Askeladden (5000 coins, written promise), then back to Sigmund. Each offers "Ask about the Merchant's trial".

- Verified: thirteen forward dialogs leave no item, so the plan keeps them in its run memory and reads the journal after a restart. [v 2026-12-24 qtune1 local] Thora's option is "Talk to" without a hyphen (option `'^talk[ -]?to$'`). Yrsa's shop door (2627,3675) must be opened first. Askeladden's step costs 5000 coins. The back chain is item-driven, one item at a time. About 35 s per dialog. Dialog history drops pages when the bot clicks quickly, so a marker must be an OR of several unique lines. [v 2026-10-31 questw4 local]

## Lost items, and what a restart does not know

- What the journal does not say, and where it shows instead (`viking_peer.rs2`, `viking_reveller.rs2`, `viking_troll.rs2`, `viking_sigil.rs2`) [server data, unverified in game 2026-12-24]:
  - Peer's riddle solved: his door just opens to an empty pack.
  - Disks in the mural: "There is a hole in this unicorn head" for the first, "... bull head" for the second. The lid comes back with Study on the mural (2634,3663) from the east room. [v 2026-12-24 qtune1 local]
  - The cracker in the pipe: Manni stops a keg swap made without it, and takes nothing.
  - What is in Lalli's stew: a vegetable or rock goes in twice without harm; she gives the fleece once all four are in, and again if it is lost.
- Sigli gives a lost talisman again, but one lost with the Draugen in it is an empty one, and the hunt starts over. Askeladden gives another Pet rock, and wants 5000 coins again for a lost trade item.
- Of the kit only the Cabbage can be eaten (it heals 1; an Onion or a Potato has no Eat option here), and the low-HP guard leaves it alone.
- A death leaves the trials where they were and costs the kit: the plan fetches a second one from the Seers' bank (axe, knife, tinderbox, Beer, Raw shark, vegetables, weapon, up to 5300 coins), so bank spares; short of any, it ends before a coin is spent and names them all. [v 2026-12-24 qtune1 local]
- A quest item in the bank counts as had (`~obj_gettotal`): Sigli gives no second talisman, Askeladden no rock, Lalli no fleece, and the keg stays on its table. Askeladden looks at the pack alone, so with the trade goods in the bank he takes 5,000 coins again. [v 2026-12-25 content]
- The low-HP guard takes a bot without food out of Koschei's arena at half its Hitpoints: fight unguarded only down to a line above half of the account's own maximum (46 of 76, 57 of 99); at 99 the last trial took one visit and 640 ticks from Peer's door to the quest's end. [v 2026-12-24 qtune1 local]

## Plan status

Promoted: `conductor/plans/fremennik-trials.ts`, all seven votes and Brundt's finish in 2,522 and 3,060 ticks (two runs; the Draugen hunt and fight took 92 and 561 of them) from `lib:route-quest-before-fremennik-trials` (Attack 92, Strength 97, Defence 86, Hitpoints 76, Prayer 83, Agility 1). Of it the arena takes about 460 (forms 1 to 3 some 260 unarmed, form 4 about 130). Kit from the Seers' bank: 5,300 coins, tinderbox, knife, axe, beer, raw shark, onion, potato, cabbage, a weapon. [v 2026-12-24 qtune1 local]

## After the quest

- The Rellekka sailor (`viking_sailor`) takes a player who finished the quest to Miscellania after "Let's go!"
  (quests/quest_viking/scripts/viking_sailor.rs2:14, :24); the Miscellania sailor takes anyone back
  (areas/area_miscellania/scripts/misc_sailor.rs2:11).
