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
- A trade with a Razmire who looks cured can fail to open, three tries in a row [v 2026-12-23 mortton5 local]. By
  `razmire_keelgan.rs2` he turns back when the player's own dose has worn off; not confirmed as the cause of that run.
- Paste is 31 coins and rises about 1.2 a unit bought; one comes back in 10 ticks. Planks 1, bricks 21.
