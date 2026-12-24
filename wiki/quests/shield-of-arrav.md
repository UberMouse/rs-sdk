# Shield of Arrav

| Detail     | Info       |
|------------|------------|
| Difficulty | Novice     |
| Length     | Medium     |
| Quest Points | 1       |

## Requirements

- A second account in the other gang: each shield half is behind a door only its gang opens (`quest_blackarmgang.rs2`) and the Curator needs both halves in one inventory (`curator.rs2`). Ours is one fixed partner account of our own (`conductor/plans/shield-of-arrav.ts` and `shield-of-arrav-partner.ts`). [v 2026-12-25 gangmain local]

## Items Needed

- Phoenix Gang side: 20 coins for Baraek, a weapon for Jonny the beard (level 2)
- Black Arm Gang side: a weapon and some food for the Weaponsmaster (level 23), three free pack slots

## What an Iron Man may trade

Only seven items may change hands between two Iron Man accounts, and only for this quest and [Heroes' Quest](heros-quest.md): the weapon store key (`phoenixkey2`), both shield halves, the certificate, and Heroes' Miscellaneous key (`misc_key`), Pete's candlestick and Grips' keyring (`grip_keys`; the game lets nobody trade it, Grip drops it for everyone) (`server/engine/src/engine/entity/Ironman.ts` `IRONMAN_PARTNER_QUEST_ITEMS`). **Any other item in the trade ends Iron Man status for good for both accounts. The Phoenix crossbows are not on the list: never trade them.** The Black Arm member fetches them himself with the key. Trade only through the task `hand-over`, which declines everything else.

## A thing of the quest in the bank

Straven gives no second store key, and the gang's chest or cupboard no second shield half, while one lies in the bank (`straven.rs2`, `quest_blackarmgang.rs2`). [server data, unverified in game 2026-12-25]

## Rewards

- 600 gp

## Walkthrough

### Starting the Quest

1. Speak to **Reldo** in the **Varrock Palace Library**. He directs you to read a book about the Shield of Arrav. The book reveals that the shield was stolen by the Phoenix Gang and has since been split in half between them and the Black Arm Gang.

### Choosing a Gang

One player must join the **Phoenix Gang** and the other must join the **Black Arm Gang**. Both halves of the shield are required to complete the quest.

#### Phoenix Gang Route

2. Speak to **Baraek** the fur trader in Varrock Square. For 20 coins he tells where the Phoenix Gang hideout is.
3. Go down the ladder at (3244, 3383) in south-east Varrock. **Straven** asks you to kill **Jonny the beard** at the Blue Moon Inn.
4. Kill Jonny and pick up the **Scroll** (the intelligence report). It appears some ticks after he dies. Straven takes it, lets you join and gives you the **weapon store key**; he gives another if it is lost.
5. Behind Straven's door, open and search the chest at (3235, 9761) in the hideout for the **Phoenix half** of the shield. [v 2026-12-25 gangmain local]

#### Black Arm Gang Route

2. Speak to **Charlie the Tramp** (named "Tramp" in the game) at (3208, 3391) near the south entrance to Varrock. He tells you about the Black Arm Gang.
3. Speak to **Katrine** at (3186, 3385) in south-west Varrock. She asks for two **Phoenix crossbows**.
4. Get the weapon store key from the Phoenix member and use it on the store's door at (3251, 3385). Upstairs kill the **Weaponsmaster** (he stops you from taking anything while he lives) and take two crossbows.
5. Give the crossbows to Katrine to join. Through the door behind her and up the stairs, open and search the cupboard at (3188, 3385) for the **Black Arm half**. [v 2026-12-25 gangmate local]

### Completing the Quest

6. One member takes both halves to the **Curator** of the Varrock Museum. He must have joined his gang and not have finished the quest: after that his cupboard or chest is empty and the Curator does not take the halves. He gets **two certificates**.
7. He gives one to the other member. Each takes his own to **King Roald** for 600 coins and the quest point. [v 2026-12-25 gangmain local]

## Key NPCs & Locations

| NPC / Location         | Where                                      |
|------------------------|---------------------------------------------|
| Reldo                  | Varrock Palace Library                       |
| Baraek                 | Varrock Square (fur trader)                  |
| Straven                | Phoenix Gang hideout, southeast Varrock      |
| Katrine                | Black Arm Gang hideout, southwest Varrock    |
| Jonny the Beard        | Blue Moon Inn, Varrock                       |
| Curator                | Varrock Museum                               |
| King Roald             | Varrock Palace                               |
