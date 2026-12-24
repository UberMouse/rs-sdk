# Shades of Mort'ton

| Detail | Info |
|---|---|
| Quest id (`v.quest`, `conductor/lib/quests.ts`) | `mortton` |
| Varps | `%morttonquest` (339) and the flags `%morttonmulti` (340) |
| Complete at | 85 |
| Plan | `conductor/plans/mortton-temple.ts`, after `serum-diary` |

Read from the server scripts on 2026-12-23 (`server/content/scripts/quests/quest_mortton`, `minigames/game_mortton`)
unless a line carries a run tag.

## Requirements

- Crafting 20 to repair the temple, Herblore 15 for Serum 207, Firemaking 5 for plain pyre logs.
- The way in: Priest in Peril and Nature Spirit, then the swamp south of the grotto.
- Coins: 13,000 for the Flamtaer hammer (a Hammer works, without its 40 levels), 26 for Olive oil.

## Rewards

50,000 Crafting and 50,000 Herblore XP at the 25x rate, and the temple as a Crafting method
([crafting.md](../skills/crafting.md)).

## Steps

1. Read the Diary from the shelf at (3481, 3279). It starts the quest (stage 5).
2. Serum 207: the Smashed table at (3482, 3278) gives two unidentified Tarromin and a Rogue's purse once (3 free
   slots); a Vial spawns at (3481, 3279), the Sink is at (3495, 3288); add Tarromin, then Ashes. A dose cures Razmire or
   Ulsquire for 200 ticks. [v 2026-12-23 conductor4w8 local]
3. Cured Razmire (3489, 3296): "What are all these shadow creatures?", "Yes, I'll dispatch those dark and evil
   creatures." The house door at (3488, 3294) is shut by default.
4. Kill five Loar shades and keep five Loar remains: Razmire takes two, Ulsquire one, the pyre one. A Loar Shadow turns
   into a Loar Shade under the same NPC index when it is fought. They roam 30 tiles from their spawns, so the streets by
   Razmire's house are empty at times. [v 2026-12-23 conductor4w8 local]
5. Hand in to Razmire, who now trades, then to Ulsquire (3496, 3289). Talk to Ulsquire again about "that temple".
6. Repair the temple at (3506, 3316) with sets of 1 Plank, 1 Limestone brick and 5 Swamp paste. Once all 15 wall pieces
   are finished the Fire altar shows. Alone this took 495 ticks at Crafting 82. [v 2026-12-23 conductor4w8 local]
7. Light the altar with a tinderbox (10% sanctity). Dip Olive oil (300 units of sanctity) for Sacred oil and, better
   still, a Serum 207 (600 units): Serum 207(p) cures each of the two men for good. Sanctity is lost with a logout.
8. Sacred oil on Logs (2 doses), the Pyre logs on a Funeral Pyre (one stands at (3504, 3275)), Loar remains on that,
   then light it. The pyre lasts 49 ticks a step, the lit altar 99.
9. Tell Ulsquire.

## Shop

- Razmire keeps two shops: `Trade-General-Store` (hammer, oil, Vial of water) and `Trade-Builders-Store` (the sets).
- [shops/razmiregeneralstore.md](../shops/razmiregeneralstore.md) lists the Flamtaer hammer at 1 gp. That is wrong: he
  asks 13,000. [v 2026-12-23 conductor4w8 local]
- The Smashed table gives its herbs once per account. One Tarromin and one Ashes make 3 doses; the quest takes two
  serums, so 2 Ashes. With none, two own fires in town give them in about 160 ticks (Ashes lie 100-200 ticks after the
  light, for 100 ticks). [v 2026-12-23 mortton5 local]
- No shop sells Tarromin, Razmire's neither. The ghasts of Mort Myre drop a grimy one in 1 of 28 kills and the Afflicted in
  1 of 40 (`ghast.rs2`, `quest_mortton.rs2`, `shared_droptables.rs2`) [server data 2026-12-24]. Each trip to a sick Razmire
  takes a dose, so before the altar shows it is the sets a trip that decide whether the serum lasts, and a full pack makes
  them few: a public run bought 2 a trip with 7 Swordfish held and ended with one holy dose for two men. It is Razmire's:
  without him there is no shop. [v 2026-12-23 mPfVqXgFu public]
- After the quest a plain serum can still be made holy, with the altar lit by oneself. [v 2026-12-24 ebowa local]
- A trade with a Razmire who looks cured can fail to open, three tries in a row [v 2026-12-23 mortton5 local]. By
  `razmire_keelgan.rs2` he serves only an account whose own plain dose is under 200 ticks old, or that gave him a holy one; another
  player's dose makes him look well to all, and the trade then turns him Afflicted. [v 2026-12-24 public run]
- Paste is 31 coins and rises about 1.2 a unit bought; one comes back in 10 ticks. Planks 1, bricks 21.

## Shades and pyres after the quest

[server data 2026-12-23] (`mortton_pyre.rs2`, `mortton_shades.rs2`, `mortton_catacombs.rs2`, `quest_mortton.enum`); no run has
burned more than the quest's one. XP is at the 25x rate.

| Shade | Spawns | HP | Defence | Respawn (ticks) | Pyre logs it takes | Prayer XP, before the log's bonus |
|---|---|---|---|---|---|---|
| Loar | 25, the streets | 38 | 26 | 35 | any | 625 |
| Phrin | 12, the lair | 56 | 42 | 50 | any | 937.5 |
| Riyl | 16, the lair | 76 | 60 | 50 | willow or better | 1,312.5 |
| Asyn | 29, the lair | 90 | 70 | 50 | yew or better | 1,750 |
| Fiyr | 8, the lair | 110 | 85 | 50 | magic | 2,250 |

| Pyre logs | Firemaking level | Sacred oil doses | Firemaking XP, oiling included | Prayer bonus |
|---|---|---|---|---|
| Logs | 5 | 2 | 1,750 | 0 |
| Oak | 20 | 2 | 2,250 | 200 |
| Willow | 35 | 3 | 3,500 | 212.5 |
| Maple | 50 | 3 | 5,375 | 225 |
| Yew | 65 | 4 | 7,875 | 237.5 |
| Magic | 80 | 4 | 11,612.5 | 250 |

- Remains on logs too poor for them pay nothing, and both are lost.
- There are 24 pyres, and only the player who laid a pyre can use it.
- The lair opens once one pyre has been lit and Razmire told of it, with any shade key held; the key is not used up. Inside, the steel,
  black and silver doors each need a key of that tier or better. Chests use their key up.
- A pyre gives a key or coins. Keys: Loar 79% bronze; Phrin 66.5% steel, 12.5% bronze; Riyl 66.5% black, 12.5% steel; Asyn 50.8% silver,
  28.2% black; Fiyr 79% silver.
- The lair is single combat. Protect from Melee blocks every shade. One that stops fighting turns back into a Shadow at full HP.
- No Slayer master assigns shades.
- Dipping one Olive oil(3) takes 81 sanctity, and the altar must hold 300. Razmire stocks 150, one back per 10 ticks, from 26 coins.
- Mort'ton has no bank: Canifis is 206-209 run ticks away (collision map).
