# Ranged

Ranged allows attacking from a distance with bows, crossbows, throwing knives, and other projectiles. Rangers are effective against mages but weak to melee.

## Training

Ranged XP is gained by dealing damage with ranged weapons. Requires line of sight to target.

## Bows

| Bow | Ranged Level | Max Arrow |
|-----|-------------|-----------|
| Shortbow | 1 | Iron |
| Longbow | 1 | Iron |
| Oak shortbow | 5 | Steel |
| Oak longbow | 5 | Steel |
| Willow shortbow | 20 | Mithril |
| Willow longbow | 20 | Mithril |
| Maple shortbow | 30 | Adamant |
| Maple longbow | 30 | Adamant |
| Yew shortbow | 40 | Rune |
| Yew longbow | 40 | Rune |
| Magic shortbow | 50 | Rune |
| Magic longbow | 50 | Rune |

## Armour

| Armour | Ranged Level | Defence Level |
|--------|-------------|--------------|
| Leather | 1 | 10 |
| Studded leather | 1 | 20 |
| Green d'hide | 40 | 40 |
| Blue d'hide | 50 | 40 |
| Red d'hide | 60 | 40 |
| Black d'hide | 70 | 40 |

## Ranging Guild

- **Location:** next to Hemenster; see [wiki/places/ranging-guild.md](../places/ranging-guild.md) [map data 2026-10-11]
- **Requirement:** 40 Ranged
- **Features:** Target practice, weapon shop

## Notes

- Arrows sometimes land near the target and can be picked up; others are lost on impact.
- Monsters attacked by ranged will try to close to melee range.

## Verified training spots

| Spot | Centre (x, z) | Level | Notes | XP/hr | Verified |
|---|---|---|---|---|---|
| Lumbridge chickens | (3231, 3295), radius 8 | 1-40 | Shortbow + Bronze arrows wielded; arrows dropped by misses are picked up again. Ranged 1 -> 13 in 8 min, 13 -> 40 in ~10 min (also gave Hitpoints 24 -> 36). Setup: [combat](../../learnings/combat.md) | not from stats.ts (1 run: 14.4k Ranged in 10 min) | 2026-10-11 conductor2 local |
| Taverley Dungeon baby blue dragons | room ~(2898, 9766), behind the Dusty-key gate (2924, 9803) | 45-95 | Oak shortbow, Steel arrows then Iron arrows (arrows in `loot`), `buryBones`; also ~71k Prayer/h and ~160k HP/h ([prayer](prayer.md#dusty-key-and-baby-blue-dragons-taverley-dungeon)). 300 Steel arrows lasted ~36 min; ~800 arrows went in ~90 min even with fallen arrows picked up (pickups not measured). Run 2: Ranged 45 -> 93 (+642,500) in 80 min, Steel phase 247,700 XP in 36 min, Iron phase 392,200 XP in 40 min. Buying arrows: [shops](../../learnings/shops.md) | ~480k (local, 2 plan runs; not stats.ts) | 2026-10-31 conductor3 local |

## Speeds, ammo and XP (server data)

- 100 Ranged XP per damage at 25x (plus ~33 Hitpoints XP); damage is capped at the target's remaining HP (`player_ranged.rs2:37-38`), so high-HP targets pay best. [server data, unverified in game 2026-10-16]
- Attack speed: shortbow 4 ticks (3 on rapid), longbow and crossbow 6 (5), darts and knives 3 (2), thrown axes 5 (4), javelins 6 (5) (`player_ranged.rs2:15-24`). Rapid beats accurate in every modelled case. The ranged bonus comes from the ammo (arrows bronze 7 ... mithril 22, adamant 31, rune 49), and ammo needs a bow of at least its tier: mithril needs willow, adamant maple, rune yew (`player_ranged.rs2:82`). [server data, unverified in game 2026-10-16]
- 20% of shots delete the ammo; the rest land under the target for 200 ticks (`combat.constant:4`, `player_ranged.rs2:113-119`). Dargaud (Ranging Guild, Ranged 40) sells bows up to willow, arrows and tips; prices ramp 1% per unit bought. No shop sells yew or magic bows (fletch them) or throwing knives. The `combat` task supports bow + arrows only. [server data, unverified in game 2026-10-16]


## Iron Man measurements (conductor4w7 worker, copy of the main Iron Man, 2026-12-21, server 2x speed; rates per wall-clock hour)

- Chickens 1 -> 40 with a Shortbow and Iron arrows (`ranged-prep`): 1 -> 30 in 90 s, 30 -> 40 in ~100 s. [v 2026-12-21 conductor4w7 local]
- Baby blue dragons (`ranged-dragons`), one kill = 50 damage = 5,000 Ranged XP (100 XP per damage here; Hitpoints XP is a third of it). Oak shortbow + Steel arrows, Ranged 40 -> ~60: +47,300 in 5 min (~570k/h); Willow shortbow + Mithril arrows 71 -> 78: ~1.28M/h; Willow shortbow + Iron arrows 78 -> 84, Rapid style, arrows picked up: +131,600 in 6 min (~1.3M/h); Magic shortbow + Iron arrows, Rapid, 84 up: ~1.4-1.7M/h. The bow and Rapid matter more than the arrow tier here. [v 2026-12-21 conductor4w7 local]
- Ammo: the combat task used to lose each pile of fallen arrows after the second shot (a pile that grows is "not ours" for Iron Man safety); with the bot's own arrows kept as ours while no other player is in view it picks the arrows up again. Then 6 min at Ranged 78-84 (26 kills, 451 swings) lost 88 of 400 Iron arrows (the game's 20%) for +131,600 XP: ~1,500 XP per lost arrow, so Ranged 78 -> 99 costs ~500 arrows of any tier (the conductor4 main run contradicts this: 558 Iron arrows lasted only 286k XP, see the flick section below). Before the fix, 250 Mithril arrows lasted 4.5 min. [v 2026-12-21 conductor4w7 local]
- Food: 2 Swordfish in 6 min at Ranged 84 (Defence 89, mithril platebody and platelegs worn); 11 in 14 min while Ranged was 40-71 and kills were slow. [v 2026-12-21 conductor4w7 local]
- Shop ramp: 250 Mithril arrows cost 17,986 gp (avg 72 gp, base 32), 300 Steel 8,881 gp, 750 Iron arrows ~9,350 gp (price rises ~0.46% of base per unit bought in one visit); Iron arrows are the cheap supply (400 for 3,368 gp). [v 2026-12-21 conductor4w7 local]
- Adamantite has 3 rocks at the Dwarven Mine with an 800-tick respawn and mithril ~5 per site at 400, so smithed adamant tips (15 a bar, Smithing 75) are not a supply; shop heads (Dargaud) or Iron/Steel arrows are. [v 2026-12-21 conductor4w7 local]
- Magic shortbow (Ranged 50) is one Magic log (Fletching 80 to cut): the Seers Magic trees at (2698,3396-3398) (the world index centres them at (2687,3492), which has none), 59 s from the bank kit to a strung bow (`ranged-bow`). [v 2026-12-21 conductor4w7 local]

## Flick and armour at the baby blues (conductor4 main run, 2026-12-21, server 200 ms ticks; rates per wall-clock hour)

- Magic shortbow + Iron arrows, Mithril body and legs worn, no prayer: ~461k Ranged/h. Armour banked, Protect from Melee flicked and the Magic shortbow: ~1.09-1.36M Ranged/h, ~13 eats/h, Prayer did not drain (flicking costs no points: [combat](../../learnings/combat.md)). The `ranged-dragons` plan (promoted from `ranged-dragons-flick`) did Ranged 51 -> 76 (+166.6k XP, 609 s), 76 -> 80 (+67.8k) and 80 -> 90 (+286k XP, 843 s). [v 2026-12-21 conductor4 local]
- Ammo: Lowe's sold 558 Iron arrows for 6,000 coins (~10.8 gp each, the price ramps); they lasted 286k XP (~510 XP per arrow, far above the ~20% breakage), because the `loot` phase repeatedly timed out ("Timed out waiting for pickup") on Babydragon bones and Iron arrow piles and once saw "taken by someone else" with a worker 7 tiles away. Cause unconfirmed. [v 2026-12-21 conductor4 local]
- Ammo at the finish: a second run bought 750 Iron arrows at Lowe's (an order of 800 partial-filled at 750 with 1,565 coins left, which the `trade` phase counts as failed: buy 750 or less) and they took Ranged 93 -> 99 (about 240 arrows per 100k XP, ~420 XP per arrow incl. losses), with no pickup timeouts reported. Ranged 90 -> 99 (+311.5k XP, 804 s) ran at ~1.37-1.39M Ranged/h (Magic shortbow, Iron arrows, Protect from Melee flick, no armour); Ranged 99 reached at 998,500 XP. [v 2026-12-21 conductor4 local]
- Preflight: combat refuses to start with 0 Prayer points ("preflight: no prayer points left", failed 10 launches in a row), and the plan has no restock-prayer phase. Recharge at the Druids' Circle altar (2924, 3483) first: Prayer 0 -> 86 in ~2 min from the dungeon (one-off draft `prayer-druids`). [v 2026-12-21 conductor4 local]
- A restock is ~3 min of walking plus the purchase; the run died on "no coins" at Ranged 80 (arrows at ~11 gp each need the coins banked first). The bank held no ranged armour (no coif, leather, d'hide). [v 2026-12-21 conductor4 local]
