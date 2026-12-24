# The Grand Tree

| Detail | Info |
|--------|------|
| Difficulty | Experienced |
| Length | Long |
| Quest Points | 5 |

## Requirements

- 25 Agility, checked partway through the quest, not at the start (`quest_grandtree.rs2:25`) [server data, unverified in game 2026-10-23]
- Ability to defeat a Black Demon (level 172): Att/Str/Def 80, HP 85 and a rune scimitar and rune set win in melee, see step 10. Minimum start: Agility 25+, a melee kit that can take the demon, and food in separate slots. [v 2026-10-31 questw6 local]
- Tree Gnome Village is not needed: the start (`king_narnode.rs2` stage 0) checks nothing [server data, unverified in game 2026-10-24]. Monkey Madness needs both quests.
- Agility 25 is boostable and is checked only at the climb-tree in Glough's house [server data, unverified in game 2026-10-24]

## Items Needed

- None required (all items obtained during quest)

## Rewards

- 7,900 Agility XP (`quest_grandtree.rs2:199`) [server data, unverified in game 2026-10-23]
- 18,400 Attack XP
- 2,150 Magic XP
- Access to spirit tree teleportation network
- Access to gnome glider transport system

## Walkthrough

The varp `grandtree` runs 10, 20, ... 150 (`quest_grandtree.constant`); 160 = done. Item ids: bark 783, translation book 784, journal 785, scroll 786, lumber order 787, Glough's key 788, twigs 789 T, 790 U, 791 Z, 792 O, Daconia rock 793, invasion plans 794. [v 2026-10-24 questw6 local]

1. **Start.** Talk to King Narnode in the Grand Tree. He gives a bark sample.
2. **Hazelmere** is at (2678,3086) on level 1, reachable on foot. He takes the bark and writes a scroll. Take it to the King; the translation answers, in order: "I think so!", "None of the above" x2, "A man came to me with the King's seal.", "I gave the man Daconia rocks.", "And Daconia rocks will kill the tree!". [v 2026-10-24 questw6 local]
3. **Glough** is in his house at (2478,3463), level 1. **Charlie** is behind the cell door on level 3 and is reported unreachable; `interact` npc Talk-to with `unreachable: true` from (2467,3496) on level 3 works. [v 2026-10-31 questw6 local]
4. **Journal.** Cupboard at (2476,3465): Open, then Search at stage 60 or 70. Talking to Glough with the journal at stage 70 jails you in the cell (2464,3495) on level 3; Narnode frees you at stage 80. [v 2026-10-24 questw6 local]
5. **Glider.** The pilot at (2464,3501) on level 3 flies you to the Karamja crash at (2917,3058). [v 2026-10-24 questw6 local]
6. **Shipyard.** The gate (2945,3041-42) takes the dialog "Glough sent me" / "Ka." / "Lu." / "Min." and lands you on x=2945; a second Open from x=2945 sends you back out. The foreman (~2999,3043) takes the quiz answers "no longer with us", "worm holes", "Anita.", walks you to an office at (2955,3033) and gives the lumber order. The only land exit from the peninsula is the river log "A wooden log" (loc zq_logbalance, op Cross) at (2907-2909,3049), level-1 bridge tiles (`shortcuts.rs2:49`). [v 2026-10-24 questw6 local; log is server data]
7. **Femi** (2459,3382; cart exit (2459,3409)) costs 1000 coins if the boxes were declined at the gate, otherwise free. She is not needed with Tree Gnome Village done: the spirit trees from the Khazard battlefield (2555,3260) and the village (2543,3168) land inside the fence, past the stage-90 gate guard; from the Ardougne dock to Charlie took 134 ticks that way. [v 2026-12-24 qtune1 local] **Charlie** names Anita, on level 1 at (2390,3514), who gives Glough's key. [v 2026-10-24 questw6 local]
8. **Invasion plans.** Chest at (2482,3462) in Glough's house: use Glough's key on it. [v 2026-10-24 questw6 local]
9. **King, twigs, pillars.** Show the King the plans; he gives the twigs. Climb-tree at (2484,3464) goes up to level 2; the 4 Pillars are at (2485..2488,3467), used in T, U, Z, O order. The twigs arrive in random order, so use them by item id (789 T, 790 U, 791 Z, 792 O). [v 2026-10-24 questw6 local]
10. **Trapdoor** (2487,3464) opens at stage 130 and lands at (2491,9864) with a Glough cutscene dialog; then a Black Demon (level 172) spawns at (2479,9867). It hits up to 16 every 4 ticks. Plain melee wins: rune scimitar and rune set, Att/Str/Def 80, HP 85, no prayer, about 60 s and one or two eats, provided the food sits in separate inventory slots (a stack of swordfish in one slot gave the eat guard nothing to eat and an earlier run died). Behind a flicked Protect from Melee it does no damage: no food or armour is needed (174 ticks, Attack 92, Strength 97, rune scimitar). [v 2026-12-24 qtune1 local]
    - Option from the guides (OSRS wiki quick guide), unverified on this server: stand on the tile directly north of the trapdoor ladder, where the demon is stuck behind the Daconia rocks, and fight with ranged or magic. It could lower the fight's risk; the run did not need it.
11. **Daconia rock.** 15 Root locs (op "Search") at (2456,9886), (2457,9881), (2455,9874), (2443,9878), (2439,9881), (2444,9893), (2452,9893), (2465,9891), (2468,9890), (2467,9896), (2473,9897), (2481,9904), (2485,9885), (2490,9889), (2467,9872). One holds the rock: the King's stage-150 dialog stores `%daconia_rock_root = random_range(1, 15)` (`king_narnode.rs2:70`), so it differs per player and attempt; in the fresh run it was the 4th root. The Root locs are all within 15 tiles; "Search" with `expect: 'find|found|nothing'` waits for the server's result. [server data; v 2026-10-31 questw6 local] Return it to the King at (2464,9897).

## Key NPCs & Locations

| NPC / Location | Where |
|----------------|-------|
| King Narnode Shareen | Ground floor, Grand Tree, Gnome Stronghold |
| Hazelmere | (2678,3086), level 1 |
| Glough | Tree house, Gnome Stronghold |
| Charlie | Cell on level 3 of the Grand Tree |
| Anita | (2390,3514), level 1 |
| Foreman | Karamja shipyard |
| Black Demon (level 172) | Grand Tree roots |

## Gotchas

- Grand Tree entry: ladders at (2466,3495) go up through all 4 levels; Tree Door locs at (2464,3492) and (2466,3492). `talk`/`interact` walks to spots inside the tree fail: they cannot clear Femi's boxes dialog at the gate, and walk.ts `leaveGnomeStronghold` sends the bot out the gate for any destination inside the tree, which the stage-90 guard then refuses to re-enter. Workaround from inside the fence: travel to the square (2465,3489), then `interact` "Tree Door" Open (2464,3492) and (2466,3492). From outside, with Tree Gnome Village done, walk straight to the spot in the tree: a walk to the square takes the spirit tree in, leaves by the gate and is refused there. [v 2026-12-24 qtune1 local] A start save needs a start tile inside the fence; a start at the plaza (2467,3489) made the walker leave via the gate. [v 2026-10-31 questw6 local]
- The quiz dialogs close and reopen, so the plan talks again rather than continuing. `recentDialogs` keeps only about 20 pages, so a marker whose line scrolls out needs a fallback line (chain markers, `learnings/dialogs.md`). Scenes that close and reopen between pages (the arrest, the King below, the Glough cutscene) would end the plan on the idle rail (`conductor/docs/plans.md`); the plan uses paired `talk continue` gap phases alternating on the game tick, and keys the post-cutscene wait on the dialog tick of "headache" (< 80 ticks). [v 2026-10-31 questw6 local]
- Plan `grand-tree` (`conductor/plans/grand-tree.ts`) takes `lib:route-quest-before-grand-tree` to quest done in 1,765, 1,814 and 1,833 ticks (3, 13 and 13 roots searched), the first: walking 1,133 (309 of it to Hazelmere: the Stronghold's own spirit tree answers only after the quest), fight 174, dialog 125. Kit: 30 coins. [v 2026-12-24 qtune1 local]
- Karamja exit: open the shipyard gate from inside, then walk (`flee`) straight to the Customs officer at Brimhaven, 137 ticks; from there a ship and a gangplank to Ardougne. [v 2026-12-24 qtune1 local]
- Library saves: `grand-tree-start` (TGV done, Att/Str/Def 80, HP 85, Prayer 43, Agility 30, rune scimitar and rune armour, 20 swordfish each in its own slot, 3000 coins, inside the tree at (2465,3495)) and `grand-tree-stage90` (grandtree=90, femi_help=1, lumber order held, outside the gate at (2459,3374)).

- Low-level run from the end of `ironman-opening` (Attack 92, Strength 84, Defence 1, Hitpoints 33, Prayer 47, Agility 25, no armour, no food): the Black Demon did no damage in a 282-tick fight with Protect from Melee flicked and Gulluck's Adamant 2h sword (6,400 gp, (2468,3487) level 2). It hit 14 once with the prayer off. The combat task needs `maxLevelGap` above 100 for it. [v 2026-12-22 simplify1 local]
- That run took about 3,130 ticks in three stitched pieces, two reloads included: walking 1,709, dialog 439, demon 282, roots 140 (13 searched), and 301 resting after Karamja. Jogres (53) at the glider crash (2917,3058) and jungle spiders (44) took 17 of 31 Hitpoints there, so the prayer has to be on from the landing. The walk to Hazelmere stood 140 ticks at (2516,3356). Agility 25 -> 76, Magic 1 -> 57, Attack 92 -> 99. [v 2026-12-22 simplify1 local]
- The trapdoor opens again after a first visit without the kill, and the demon comes back. [v 2026-12-22 simplify1 local]
- The demon is gone for good 17 tiles from its spot or after 1,000 ticks (`grandtree_black_demon.rs2`); the King below then has "no time for make believe", and the trapdoor brings it back. [v 2026-12-24 qtune1 local]
- After a death no item has to be won again but the one the stage is about: the trapdoor asks for no key, Charlie for no order, the King for no scroll. The King gives bark (stage 10) and all four twigs (120) again, Anita the key (100, 110), the cupboard the journal (60, 70), the chest the plans (100, 110, with the key). [server data, unverified in game 2026-12-24] A bot killed by the demon was done 748 ticks after it woke in Lumbridge. [v 2026-12-24 qtune1 local]
- Nothing is given a second time while the bank holds it (`~obj_gettotal`): Glough's key, the invasion plans, the Daconia rock, and the twigs when all four lie there. [v 2026-12-25 content]
- Prayer spent before the demon: the nearest altar with no requirement is the Chaos altar (2454,3231), south of the gate. [v 2026-12-24 qtune1 local]
- The glider at stage 80 is one way: only the ship (30 coins) leaves Karamja, and there is no bank on the way.

## After the quest

- Gnome gliders: any gnome pilot asked "Can you take me on the glider?" opens the glider map once the quest is done, on
  a members world (areas/area_gnome/scripts/gnome_glider.rs2:116). Ta Quir Priw (top of the Grand Tree) is the hub:
  from it to Gandius (Karamja), Sindarpos (White Wolf Mountain), Lemanto Andra (east of Varrock) and Kar-Hewo (Al
  Kharid), and from Gandius, Sindarpos and Kar-Hewo back to it only (:14); the start is the box 8 tiles round the
  pilot's landing the player stands in (:26), so Lemanto Andra is one-way. Each flight lands within a tile of its
  landing (:22).
- The Gnome Stronghold spirit tree (`ent`, south of the Grand Tree) talks only to a player who finished the quest
  (areas/area_gnome/scripts/spirit_tree.rs2:2); its menu, after "Where can I go?": "Tree Gnome Village.", "Forest
  north of Varrock.", "Battlefield of Khazard.", members only (:65).
