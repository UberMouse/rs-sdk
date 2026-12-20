# Watch Tower

## Overview

| Detail | Info |
|--------|------|
| Difficulty | Experienced |
| Length | Long |
| Quest Points | 4 |

## Requirements

- 18 Agility to climb the wall to the tower before the quest starts (`quest_itwatchtower.rs2:2`); a guard blocks the ladder (`:87-94`) [server data, unverified in game 2026-10-23]
- Mid-quest: 25 Agility (`:393`), 15 Thieving (`ogre_trader.rs2:22`), 14 Herblore (`ogre_potion.rs2:45`), 14 Magic (`ogre_shaman.rs2:23`), 40 Mining (`:483`) [server data, unverified in game 2026-10-23]

## Items Needed

- Lit candle
- Bat bones
- 2 ropes
- Jangerberry
- Guam leaf
- Pestle and mortar
- Death rune
- Combat gear and food

## Rewards

- 4 Quest Points
- Magic XP: 15,300 base, 382,500 at the local 25x (`stat_advance(magic, 153000)`, `quest_itwatchtower.rs2:533`; the script's 153000 is the base in tenths, not the XP given) [script]
- 5,000 gp
- Watchtower Teleport spell (requires 58 Magic)

## Status

Not on the route: Magic 66 comes from Grand Tree + Witch's Potion instead. A draft plan exists at `conductor/runs/conductor4/plans/watchtower-draft.ts`, unverified past the relic stage. City entry is blocked without the Ogre relic, which needs Toban's dragon bones (anti-dragon shield, after Dragon Slayer). Only the steps through the relic branch were live-run (conductor4w1); later ones are read from the scripts (`server/content/scripts/quests/quest_itwatchtower/`).

## Stages and journal

- Varp `itwatchtower` (212): 1 started, 2 nails given, 3 relic made, 4 relic given, 5 riddle given, 6 riddle solved, 7 skavid crystal, 8 nightshade fed, 9 potion learnt, 10 potion enchanted, 11 all crystals, 13 complete; bits in varp 213. [script]
- The quest tab shows only none/started/done. The stage comes from journal text: "deal with the tribal ogres" (2-5), "I was given a map by the guard" (6+), "found my way into the skavid caves", "used some cave nightshade", "He infused it into a magic ogre potion", "I killed all the ogre shamans", "mined the sacred rock", "taken the crystals to the Watchtower wizard", "QUEST COMPLETE". [v 2026-12-20 conductor4w1 local]

## Walkthrough

### The tower and the wizard
- Wall climb "Climbing rocks" (2548,3119), Agility 18, lands (2548,3117) level 1. Ladder up (2549,3111/3112) L1 -> L2; the wizard is at (2547,3112) on L2. Down: L2 ladder (2549,3112), then L1 ladder (2544,3112). The L0 ladder up at (2544,3111-3112) needs stage 1. The walker has no route down from floors 1-2 (explicit ladder steps work). [v 2026-12-20 conductor4w1 local]
- Wizard choices: start "What's the matter", "how come the spell", "Can I be of help"; nails: "What do you suggest", "what do I do". At stage 9 he enchants the Potion. [v 2026-12-20 conductor4w1 local]
- Evidence bushes: (2544,3134) (Finger nails), (2549,3135), (2546,3130), (2559,3123), (2558,3132). A lit candle spawns at (2547,3114) on the ground floor. [v 2026-12-20 conductor4w1 local]

### The ogre relic (Og, Grew, Toban)
- Og, Grew and Toban each give a part; the wizard joins them at stage 2 into the Ogre relic; the west gate guard2 then lets you in (stage 4). Death drops quest items too, and the three replace theirs through "lost" dialogs. [v 2026-12-20 conductor4w1 local]
- Og: choice "seek entrance" gives the Toban key. Toban's camp: cave (2499,2989), stand at (2498,2989) ((2500,2992) is "destination blocked"). Chest (2575,3031); ladder (2575,3029) back; a Rope spawns at (2571,3026). Toban's relic part needs his dragon bones (see Status). [v 2026-12-20 conductor4w1 local]
- Grew: use a rope on the Branch (2499,3087) (the rope is consumed); return by the Ropeswing (2511,3090), no rope. Jangerberries spawn at (2510,3090), (2512,3080), (2516,3086), (2517,3082). [v 2026-12-20 conductor4w1 local]
- Gorad is attackable only after Grew's talk. His tooth (to Grew: relic part 2 and a Crystal) drops only with a free pack slot and stage < 4 (a full pack gave nothing twice). [v 2026-12-20 conductor4w1 local]

### The city (Gu'Tanoth) entry
- West gate with the Ogre relic (stage 4). [v 2026-12-20 conductor4w1 local]
- East gate guard1: the first talk pushes the bot to the hill (2546,3065); the second talk with a Gold bar consumes it and lands the bot OUTSIDE at (2549,3027). It does not enter the city. [v 2026-12-20 conductor4w1 local]
- The Battlement (2507,3011/3012) needs a rock cake, but the cake counter (2506,3023) is inside the city (circular). The rock at (2530,3026) in the fenced pen (x2521-2533, z3015-3025) is unroutable; no connector found. The strip z3012-3013 from (2529,3013) east to x2549 is closed north by a fence at z3013/3014 (collision flags 2 and 32); the south-bank route from (2549,3027) leads there. [v 2026-12-20 conductor4w1 local]
- The walker routes any city trip through the west gate and the guard pushes the bot back ("the guard pushes you back down the hill"): travel to (2505,3012), (2506,3024), (2506,3021) ended at (2505-2526,3062). [v 2026-12-20 conductor4w1 local]

### The riddle and the map
- A Death rune used on the City guard works at any stage up to 5 and gives the Skavid map (stage 6); no relic or rock cake needed, and talking first is not required. Aubury (Varrock) sells Death rune by default, 30 gp. [v 2026-12-20 conductor4w1 local]

### Skavid caves
- Need the map and a lit light source. Entrances (2560,3022), (2522,3068), (2539,3052), (2552,3052), (2553,3033), (2527,3011). Words: 'Ig' talker1, 'Ar' talker2, 'Cur' talker3, 'Nod' talker4; talk to the scared skavid first; the mad skavid gives crystal 2. Nightshade spawns (2528,9415), (2530,9462). [script]

### Potion and shamans
- Nightshade on the enclave guard lets you into the shaman cave at stage 7+. Six ogre shamans are killed with the Magic ogre potion (Magic 14). [script]
- Potion: vial of water, guam leaf, jangerberries, pestle on bat bones. Vial (2 gp) and pestle and mortar (5 gp) at Grud's stall, Ogre merchant (2528,3048). Guam from Man kills at Yanille; bat bones from giant bats in the Yanille dungeon (2602,9482). Water: Yanille wells (2549,3100), (2555,3113), (2566,3094). [script]
- Rock of Dalgroth (2590,9449), Mining 40, after the 6 kills. Shaman robe spawns (2617,9437). Lever (2543,3115) on L2 completes the quest. [script]

## Key NPCs & Locations

| NPC / Location | Role | Location |
|----------------|------|----------|
| Watchtower Wizard | Quest start and completion | Watchtower (2547,3112) L2, N of Yanille |
| Og, Grew, Toban | Ogre chieftains, each gives a relic part | West of Yanille (Toban's cave (2499,2989), Grew's branch (2499,3087)) |
| Gorad | Level 68 ogre chieftain | Ogre settlement |
| Ogre shamans (6) | Killed with the Magic ogre potion | Shaman cave under the enclave |
| Skavids | Teach the skavid words | Caves, entrances above |
| Gu'Tanoth (Ogre city) | Major quest area | South of Yanille |
