# Hero's Quest

## Overview

| Detail | Info |
|--------|------|
| Difficulty | Experienced |
| Length | Long |
| Quest Points | 1 |

## Requirements

- Completion of **Shield of Arrav** (either gang), **Lost City**, **Merlin's Crystal**, and **Dragon Slayer**; 55 Quest Points (`quest_hero.rs2:1-7`) [server data, unverified in game 2026-10-23]
- Mid-quest: 25 Herblore (`brew_potion.rs2:121`), 53 Fishing (`lavafish.rs2:84`), 53 Cooking, 50 Mining (`white_wolf_mountain.rs2:20`) [server data, unverified in game 2026-10-23]
- Two accounts: the armband needs one player from each gang (`brimhaven_restaurant.rs2:2`, `brimhaven_blackarm_hq.rs2:2`, `grip.rs2:59-61`). Both must have started this quest: the partner needs the 55 points and the four quests too. Between them only the Miscellaneous key and Pete's candlestick may be traded; any other item ends Iron Man status for both ([what an Iron Man may trade](shield-of-arrav.md#what-an-iron-man-may-trade)). [server data, unverified in game 2026-12-25]

## Items Needed

- Ice Gloves (obtained during quest)
- Oily Fishing Rod (obtained during quest)
- Fishing bait
- Harralander potion (unf)
- Blamish snail slime
- Dusty key, or 875 coins, for the lava eels
- Anti-dragon shield (the game calls it "Dragonfire shield") for the dragons near the Taverley eels
- Phoenix side: a bow or runes for Grip. Black Arm side: black full helm, platebody and platelegs, all worn (`quest_hero.rs2` `wearing_black_armour`)
- Combat gear
- Food

## Rewards

- 1 Quest Point
- 3,075 XP each in Attack, Defence, Strength, and Hitpoints
- XP in Ranged, Fishing, Cooking, Woodcutting, Firemaking, Smithing, Mining, and Herblore
- Access to the Hero's Guild
- Ability to purchase and wield the Dragon Battleaxe and Dragon Mace (Helemos' shop, `heroes_guild.inv:7-8`; wield `tier60.rs2:4,6`) [server data, unverified in game 2026-10-23]

## Walkthrough

Speak to **Achetties** at the Hero's Guild north of Taverley. She requires you to bring three items to prove your worth.

### Item 1: Firebird Feather

1. Mine through the Rock slide at (2838, 3517) on **White Wolf Mountain** (pickaxe, Mining 50). Behind it the way is one line of ladders, each landing with one way on: down (2848, 3513), up (2824, 9907), down (2827, 3510), up (2857, 9917), down (2859, 3519). [v 2026-12-25 gangmain local]
2. The **Ice Queen** (level 111) stands at (2866, 9956). There is no other way out: bring runes for a teleport. [v 2026-12-25 gangmain local]
3. She drops **Ice Gloves**. Keep these.
4. Travel to **Entrana** (no weapons or armour allowed on the boat, but Ice Gloves are permitted).
5. Find and kill the **Firebird** on Entrana.
6. Pick up the **Firebird Feather** while wearing Ice Gloves (it will burn you without them).

### Item 2: Master Thieves Armband

This item needs two players who have both completed Shield of Arrav, one from each gang: a **Phoenix Gang** member and a **Black Arm Gang** member. Each gets their own armband from their own gang leader, in exchange for one of Scarface Pete's candlesticks. The **Phoenix** member kills **Grip**, the head guard of **ScarFace Pete's mansion** in **Brimhaven**. The **Black Arm** member gets the key and loots the candlesticks.

7. **Phoenix Gang member**: Talk to **Straven** in Varrock, then to **Alfonse** the waiter at the Shrimp and Parrot in Brimhaven ("Do you sell Gherkins?"), then to **Charlie the cook** ("I'm looking for a gherkin..."). After that you can use the kitchen's secret way into the mansion grounds, and you can attack Grip. Black Arm members can't attack him.
8. **Black Arm Gang member**: Talk to **Katrine** in Varrock, then to **Grubor** at the Black Arm hideout in Brimhaven ("Four leaved clover"), get the **ID papers** from **Trobert**, and talk to **Garv**, who lets you into the mansion. Only Black Arm members can enter Grip's hall. Give Grip the ID papers. Then ask him "Anything I can do now?", and he gives you the **Miscellaneous key**.
9. The Black Arm member gives the **Miscellaneous key** to the Phoenix member. It opens the side door into the small storeroom with the **arrow slit**, next to Grip's drinks cabinet.
10. The Black Arm member opens Grip's drinks cabinet and tells the nearby guard "He won't notice me having a quick look." Grip walks over to (2777, 3198) for about three ticks. The **Phoenix member kills Grip** from the storeroom, with ranged or magic through the arrow slit, from (2780, 3198) only: from the tile beside it no shot goes out. Once hit he stays to fight; opening the cabinet again while he fights sends him back to his post, where he heals. A Pirate Guard can box him in at (2774, 3198), still in line with the slit. [v 2026-12-25 gangmain local] The Pirate Guard who answers at the cabinet stands still for as long as a player is within one tile of him; on Grip's way, (2777, 3197), (2777, 3198) or beside it, he bars every further lure. Step a few tiles off, and he walks on after 1 or 2 ticks. [v 2026-12-25 grdmate local] The kill only counts for the Phoenix member who lands it.
11. Grip drops **Grip's keyring** in his hall for anyone. The **Black Arm member** picks it up (it cannot be traded), uses it on the treasure room door, and searches the chest, which holds **two candlesticks**, one for each player. The Black Arm member gives one to the Phoenix member.
12. Each player gives a candlestick to their gang leader and gets a **Master Thieves Armband**: **Straven** for Phoenix, **Katrine** for Black Arm.

**When something of it is lost.** Candlesticks lost by the Black Arm member after the chest was searched: Garv's door still opens for him, without papers or black armour, Grip has to be shot once more for another keyring, and the chest holds two again (`brimhaven_scarface_mansion.rs2`, `grip.rs2`). [v 2026-12-25 gangmate local] The same with his armband won already: for a Phoenix member who died with the candlestick, `conductor/plans/heroes-quest-partner-again.ts` fetches another. Most givers look in the bank too and give nothing while the thing lies there: Trobert (papers), Grip (key), the chest (one candlestick is enough), Straven and Katrine (armband), and Gerrant (slime, while slime, oil or the oily rod is there) (`~obj_gettotal`). Fetch it from the bank. [server data, unverified in game 2026-12-25]

### Item 3: Cooked Lava Eel

13. Speak to **Gerrant** in Port Sarim's fishing shop. He helps you create an **Oily Fishing Rod** using blamish oil (made from Harralander potion and blamish snail slime).
14. Travel to a lava eel spot: Taverley Dungeon at (2889-2891, 9766), behind the gate the Dusty key opens; the Brimhaven Dungeon at (2750, 9533), behind the red dragons (875 coins at Saniboch, `karam_dungeon.rs2:8`); or the Lava Maze at (3070, 3839) in the Wilderness ([Lava Maze](../places/lava-maze.md)). [server data, unverified in game 2026-12-25]
15. Fish at the lava with the Oily Fishing Rod and bait (Fishing 53) to catch a **Raw lava eel**. [v 2026-12-25 gangmain local]
16. Cook it (Cooking 53) on any fire, also one lit beside the eels. [v 2026-12-25 gangmain local] It cannot be spoilt: the burnt one is the same item [server data, unverified in game 2026-12-25].

### Completion

17. Return all three items to **Achetties** at the Hero's Guild to complete the quest.

## Key NPCs & Locations

| NPC / Location | Role | Location |
|----------------|------|----------|
| Achetties | Quest start and completion | Hero's Guild, N of Taverley |
| Ice Queen | Drops Ice Gloves | White Wolf Mountain ice cavern |
| Firebird | Drops Firebird Feather | Entrana |
| Gerrant | Creates Oily Fishing Rod | Port Sarim fishing shop |
| ScarFace Pete's Mansion | Grip and the candlestick chest | Brimhaven |
| Grip | Killed by the Phoenix member; gives the Black Arm member the Miscellaneous key | ScarFace Pete's mansion |
| Straven / Katrine | Trade a candlestick for a Master Thieves Armband (Phoenix / Black Arm) | Varrock |
| Lava eel spots | Fishing spot for Lava Eel | Taverley Dungeon, Brimhaven Dungeon, Lava Maze (Wilderness) |
