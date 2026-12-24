# Mining

Mining is used to extract ores and metals from rocks. Requires a pickaxe (available from Bob's Axes or the Dwarven Mine shop).

## Pickaxes

| Pickaxe | Mining to use | Attack to wield | `mining_rate` | Ticks between rolls | Nurmof's price |
|---------|-------|-----|-----|-----|-----------|
| Bronze | 1 | 1 | 7 | 8 | 1 gp (also Bob's, Lumbridge; free spawns at Barbarian Village, Lumbridge 3F) |
| Iron | 1 | 1 | 6 | 7 | 140 gp |
| Steel | 6 | 5 | 5 | 6 | 500 gp |
| Mithril | 21 | 20 | 4 | 5 | 1,300 gp |
| Adamant | 31 | 30 | 3 | 4 | 3,200 gp |
| Rune | 41 | 40 | 2 | 3 | 32,000 gp |

- A pickaxe works from the inventory or the weapon slot; `~pickaxe_checker`
  (`skill_mining/scripts/pickaxe_checker.rs2`) takes the best one the Mining level allows
  (`levelrequire` in `configs/pickaxes.obj`). Wielding needs Attack (`levelrequire/scripts/tier*.rs2`).
  There is no black or dragon pickaxe, and pickaxes cannot be smithed (no pickaxe row in
  `skill_smithing/configs/smithing/smithing.dbrow`). [v 2026-10-10 conductor2 local; read from content]
- Nurmof's Pickaxe Shop, Dwarven Mine under Falador, (2998, 9844), is the only shop above bronze;
  stock 5 iron / 4 steel / 3 mithril / 2 adamant / 1 rune (`wiki/shops/nurmofs-pickaxe-shop.md`, generated). Visited 2026-10-11: Iron pickaxe 140 gp, Bronze pickaxe 1 gp (conductor2w1 local).

## Mining speed

From `skill_mining/scripts/mining.rs2` and the engine's `STAT_RANDOM`
(`server/engine/src/engine/script/handlers/PlayerOps.ts`): [v 2026-10-10 conductor2 local; read from content]

- The pickaxe sets only the interval: the first roll lands `mining_rate` ticks after the first
  swing, then one roll every `mining_rate + 1` ticks (table above).
- The rock sets the chance, the same for every pickaxe:
  `min(256, floor(low*(99-L)/98) + floor(high*(L-1)/98) + 1) / 256`, L = current Mining level,
  `low,high` = `rock_successchance` in `configs/mine.dbrow` (copper/tin 128,400; iron 96,350;
  coal 16,100; silver 25,200; gold 7,75; mithril 5,50; adamantite 2,25; runite 1,18). Iron
  succeeds on every roll at level 99.
- Each success gives one ore and empties the rock, so the bot moves to another rock after every
  ore. Rocks in the `mining_rock_normal` category (copper, tin, coal, gold, ...) add a 1-tick
  `p_delay` on success; iron (`mining_rock_fast`) does not. One roll in 256 is a gem instead of an ore.
- Respawn (`rock_respawnrate`, ticks): copper/tin 10, iron 20, coal 100, silver/gold 200,
  mithril 400, adamantite 800, runite 2400, scaled down slightly by player count.

## Ores

| Level | Ore | XP | Notable Locations |
|-------|-----|----|-------------------|
| 1 | Rune essence | 5 | Rune essence mine via Aubury's teleport (see [runecraft](runecraft.md)); rock never depletes; 20 essence gave 2500 XP at 25x [v 2026-10-16 conductor2w1 local] |
| 1 | Clay | 5 | |
| 1 | Tin | 17.5 | SW Varrock, SE Varrock, Rimmington |
| 1 | Copper | 17.5 | SW Varrock, SE Varrock, Rimmington |
| 10 | Blurite | 17.5 | |
| 10 | Limestone | 26.5 | |
| 15 | Iron | 35 | SE Varrock, Asgarnian Ice Dungeon, Al Kharid |
| 20 | Silver | 40 | SE Varrock, Fight Arena, Al Kharid |
| 30 | Coal | 50 | Al Kharid, SW Varrock, Crafting Guild |
| 40 | Gold | 65 | Dwarven Mine, Coal Trucks, Barbarian Village, Mining Guild |
| 40 | Gems | 65 | Shilo Village (requires Shilo Village quest) |
| 55 | Mithril | 80 | North Brimhaven, Crafting Guild |
| 70 | Adamantite | 95 | Al Kharid mine, Lumbridge Swamp mine (the east swamp, (3240, 3164)), Dwarven Mine, Edgeville Dungeon, Heroes' Guild mine, Grand Tree tunnels, Desert Mining Camp, Crandor, Karamja (2848, 3033), Haunted Mine, Tirannwn, Wilderness |
| 85 | Runite | 125 | Heroes' Guild mine (2939, 9891), Lava Maze dungeon (3046, 10265), Wilderness (3060, 3885) |

Levels and XP (`rock_level`, `rock_exp` in tenths) from `server/content/scripts/skill_mining/configs/mine.dbrow`; pickaxe levels from `pickaxes.obj` (`levelrequire`, iron is 0 = no requirement). [v 2026-10-09 conductor1 local] The adamantite and runite locations are every rock site of those ores in `wiki/world.json` (map data): the swamp has no rocks in its west and no runite. The other rows' locations are unverified.

## Mining Guild

- **Location:** Falador (inside Dwarven Mines)
- **Requirement:** 60 Mining
- **Features:** Coal and mithril rocks, access to main Dwarven Mines

## Verified training spots

| Spot | Centre (x, z) | Level | Notes | XP/hr | Verified |
|---|---|---|---|---|---|
| SE Varrock mine, copper | (3285, 3365) | 1-31 | bronze pickaxe (Bob's, 1 gp), drop ores; radius 10; copper+tin together also took Mining 1-30 in ~141s at combat 20 | ~164k (local) | 2026-10-10 conductor2 local |
| SE Varrock mine, copper+tin | (3285, 3365) | 31-44 | bronze pickaxe, drop ores, ~10 ores/min | ~267k (local) | 2026-10-09 conductor1 local |
| SE Varrock mine, iron | (3285, 3365) | 15+ (run covered 30-50) | bronze pickaxe, drop when full, radius 10; Mining 30->50 in 3 min at combat 20, nothing attacked | ~541k (local) | 2026-10-10 conductor2 local |
| SE Varrock mine, iron, adamant pickaxe | (3286, 3369) r4 | 51-99 | [Varrock East mine](../places/varrock-east-mine.md); adamant pickaxe, area mode; 4 rocks (an L plus a lone rock), no respawn wait. Mining 69->99 in 61 min at 873,250 XP (drop when full, before 02b861cd5). Current miner (drop each ore): 4-min A/B at Mining 99, combat 69, 6.75 ticks/ore, swing 6-8 ticks; no attackers | ~1.167M (local, drop each ore) | 2026-10-11 conductor2w1 local |
| Rimmington mine, iron, adamant pickaxe | (2969, 3240) r4 | 63+ | [Rimmington mine](../places/rimmington-mine.md); 4 rocks, no respawn wait, 6.76 ticks/ore, swing 5-8; 4-min run, Mining 99 combat 69 | ~1.165M (local, drop each ore) | 2026-10-11 conductor2w1 local |
| Al Kharid mine, iron, adamant pickaxe | (3299, 3308) r6 | 92-97 | [Al Kharid mine](../places/al-kharid-mine.md) north site: 5 iron rocks in reach in two clusters, 42 of 110 cycles were 9-tick switches between them. A/B, 5 min each: drop when full (before 02b861cd5) 77,000 XP (~924k/h); drop each ore as mined (02b861cd5) 96,250 XP (~1.155M/h) | ~1.155M (local, drop each ore) | 2026-10-11 conductor2w1 local |
| Al Kharid mine, iron, adamant pickaxe, 3 rocks | (3295, 3310) | 63+ | 3 rocks reach, respawn-bound: 7.61 ticks/ore area r4 (1.035M/h), 7.65 stationary (1.029M/h); 2.6 ticks/ore waiting on respawn. 4-min runs, Mining 99 combat 69 | ~1.03M (local, drop each ore) | 2026-10-11 conductor2w1 local |
| Ardougne iron, adamant pickaxe, 3 rocks | (2692, 3329) | 63+ | 3 rocks, respawn-bound: 7.60 ticks/ore stationary (1.037M/h), 7.64 area r4 (1.031M/h); brown bears ignored combat 69 | ~1.03M (local, drop each ore) | 2026-10-11 conductor2w1 local |
| Khazard iron rocks (former plan `iron-ore-bank-khazard`), banking for Superheat | see plan | 53+ (run 53-94 and 99) | adamant pickaxe. About 811 iron ore banked in 8,584 ticks from Mining 53 (10.6 per ore: 7.7 mining, 2.7 bank and travel); at Mining 99 ~8,400 ticks (~6,285 mining, 928 banking, rest walking) | not measured | 2026-12-21 conductor5 local |

Khazard iron beside other players: mine all nine rocks. The `khazard-platebodies` leg takes 6,367 ticks alone, 6,377 with the four northern rocks (2625-2626, 3149-3151) mined out by a rival, and 6,878-6,983 with one rival on the five southern ones. Kept to the southern five it takes 9,409 with a rival there of the same rule, and is not done at 14,000 with one that clicks the nearest rock (one run each). [v 2026-12-23 conductor4w6 local]

Coal beside other players, the ten that `ew-prep` mines: ticks from the bank in Falador through the Elemental Workshop's bookcase, on a local server, our bot with a Bronze pickaxe at Mining 38 to 46, the rivals with Rune pickaxes at Mining 70. [v 2026-12-23 rsrc1 local]

| Rivals | Dwarven Mine, 8 rocks by the stairs (3044, 9773) | Rocks west of Seers' Village, 18 (2582, 3480) |
|---|---|---|
| 0 | 511, 550, 597, 667 (4 runs) | about 570 (1 run) |
| 1 | 739, 989 (2 runs) | 570 (1 run) |
| 2 | 977, 1,312, 1,513; two more cut off a coal short after 1,497 and 2,998 (5 runs) | 484, 611, 798 (3 runs) |
| 3 | 969, 1,012, 1,230 (3 runs) | 1,248, 1,362 (2 runs) |

Beside ten rivals at the Seers rocks (five with Rune, five with Steel pickaxes, Mining 70) ten coal took 1,195 and 1,183 ticks with a Bronze pickaxe and 974 and 705 with a Mithril one. Fetching the Mithril one from Nurmof on the way from Falador costs some 200 ticks, and its 1,300 coins more, so for ten coal it is not worth buying. [v 2026-12-24 ssrace1 local]

The mine runs had different rules for leaving it for Seers (300, 500 or 600 ticks without a coal). All three beside three rivals, and the 977 and 1,513, did leave, and then had the Seers rocks to themselves. `ew-prep` keeps the Seers rocks because of this: two others are usual in the mine (world feed, scorpion killers included). On the public server the prep at Seers took 1,279 ticks among twelve others (one run). [v 2026-12-23 mPfVqXgFu hosted]

Rates marked "drop each ore" use the miner since 02b861cd5; the other rows used drop-when-full (about 25% slower at Al Kharid north). Why 4-rock layouts beat 3-rock ones: `learnings/mining.md` (Iron layouts).

Copper, tin and iron rocks all lie within 1-4 tiles of the centre; no attackers at the mine. Do not walk in from Falador along z ~3376: the Varrock stone circle (~3223, 3373) has dark wizards (`learnings/hazards.md`); approach via (3260, 3335). See `learnings/mining.md` for identifying rocks.

## Tips

- You can prospect rocks (right-click) to see what ore they contain.
- A better pickaxe shortens the time between rolls (see Mining speed); it does not raise the chance.
