# Magic

Magic allows casting combat spells, teleports, enchantments, and utility spells using runes. Effective against rangers, weak to melee fighters.

## Rune Types

### Elemental Runes
| Rune | Replaced By |
|------|------------|
| Air | Staff of air |
| Water | Staff of water |
| Earth | Staff of earth |
| Fire | Staff of fire |

### Catalytic Runes
| Rune | Used For |
|------|---------|
| Mind | Strike spells |
| Body | Curse spells |
| Cosmic | Bolt spells |
| Chaos | Enchantment spells |
| Nature | Conversion spells |
| Death | Blast spells |
| Law | Teleport spells |
| Blood | Required for high level wave spells |
| Soul | Required for high level curse spells |

## Auto-Casting

Equip a staff and select an elemental spell from the combat style menu to auto-cast during combat.

## Jewelry Enchantment

| Item | Level | Effect | Uses |
|------|-------|--------|------|
| Amulet of Damned | 7 | Reflects 10% damage | 40 damage reflected |
| Amulet of Magic | 7 | +10 magic attack | Permanent |
| Ring of Dueling | 27 | Teleport to Duel Arena | 8 |
| Ring of Defence | 27 | +7 defence | Permanent |
| Ring of Forging | 49 | 100% iron smelting success | 140 ores |
| Ring of Strength | 49 | +10 strength | Permanent |
| Ring of Life | 57 | Emergency teleport at <10% HP | 1 |
| Amulet of Glory | 68 | +6 all combat stats | Permanent |

## Magic Guild

- **Location:** Yanille; store at (2595, 3087) level 1 ([shop page](../shops/magic-guild-store.md)).
- **Requirement:** Magic 66 to pass the door (`areas/area_yanille/scripts/magic_guild.rs2:11-13`), no quest.
- **Store stock:** nature 1000, fire 3000, death/law/chaos/blood 1000 each, staves 2 (`areas/area_yanille/configs/magic_guild/magic_guild.inv:15-31`). The only shops with nature runes are this one and Lundail (250, Mage Arena cellar, Wilderness ~55). Prices ramp 1% per unit bought (delta 10, `shop/scripts/shop.rs2:145-152`), so 1,000 nature runes (base 20) cost ~94,750 gp in one visit. Bought in game: 820 nature runes in one visit (four buys of 205) cost about 73k gp; 400 law and 600 air runes also bought there (former plans `magic-guild-natures`, `magic-guild-law-air`). A later `magic-guild-natures` run paid 73,150 gp and took 339 ticks. [v 2026-12-21 conductor5 local]
- The price depends on how far earlier visits drew the stock down. Law runes: 87-109 gp each over a 60-rune buy and 150-165 gp soon after 360 had been bought; about a day later 73 gp for the first one (20 averaged 77), then 124 gp on average over a lot of 237, and 158-168 gp for lots of 68 and 14 bought about half an hour after that. Nature runes: 107-120 gp, and a flat 120 gp over later lots of 8 to 105. Water and Air averaged under 10 gp. Later the same day 145 Law cost about 26.9k gp (about 185 each), and a 27,000 gp budget did not reach 156. Budget coins above the base price. [v 2026-12-22 conductor5 local]
- A rune supply round trip from the Ardougne South bank (buy, Ardougne Teleport back) took 250-400 ticks at 100 ms. [v 2026-12-22 conductor5 local]

## Superheat Item

- Magic 43, 1 nature + 4 fire runes, 1,325 Magic XP per cast at 25x (`skill_magic/configs/magic_spells.dbrow:183-187`). Pays the bar's smelting Smithing XP with no failure roll (iron always succeeds, no Ring of Forging needed) and needs no furnace (`skill_magic/scripts/spells/superheat.rs2`). With 2+ coal held and Smithing 30+, iron ore superheats into steel. A worn Staff of fire replaces the 4 fire runes (`skill_magic/scripts/magic.rs2:53-67`); Zaff (Varrock, 3203,3433) sells it for 1,500 gp. [server data, unverified in game 2026-10-16]
- Run in game: banked loop of 25 iron ore per trip (Varrock West bank to the Varrock West anvil) cast Superheat from 811 banked ore and took Magic 66 -> 99 and Smithing 87 -> 99 together (plan `superheat-banked-west`, 0.45 game hours). Measured 1,990,701 Magic XP and 1,301,714 Smithing XP per game hour. [v 2026-12-21 conductor4 local] A later run reached 99/99 in 3,636 ticks, about 678 casts, about 134 ticks per 25 casts. [v 2026-12-21 conductor5 local]
- Superheating costs little ticks when it is cast on a run: a cast holds the player 3 ticks but keeps the path already clicked, so mining iron at Port Khazard with a rune pickaxe the cast on a run of 2 ticks or more to the next rock costs about 1 tick instead of 3 (plan `khazard-platebodies`, `tasks/mining.ts` `cast-on-the-way`). The click on the rock is dropped by the cast and is sent again after the hold. [v 2026-12-23 conductor4w5 local, 200 ms ticks] At the real server's delay that second click is sometimes lost too (3 times in the first 3 loops, 108 ms each way and 400 ms ticks): with no swing 5 ticks after the bot stands still, `tasks/mining.ts` clicks again. [v 2026-12-23 rival05 local]
- From Magic 66 and Smithing 17 with an adamant pickaxe and 20,000 coins, every platebody alched and the coins spent on more runes, the Khazard loop reached Magic 98 and Smithing 88 in 6,507 ticks and then had no runes: a load took about 312 ticks at Mining 45 and 282 from about 75, a visit to the Guild 53 more. The runes got dearer than the plates paid for as the shelf emptied (plan `khazard-fresh`). [v 2026-12-24 MagicRec2 local]

## Port Sarim jail

- Monsters behind the bars of Port Sarim jail (Black Knight, Pirate, Thief, Mugger) are cast at from the corridor (3012, 3191) and cannot get at the caster: Magic 1 to 66 in 647 ticks of casting with 10 Hitpoints at the start and no food, and Hitpoints 10 to 42 on the way (task `cast-pen`, with Death, Chaos and Mind runes bought at Betty's). [v 2026-12-24 MagicRec2 local]
- An alch fits into each spell at the bars: a spell sets the attack timer to 5 ticks and High Alchemy does not ask it, only its own 3 ticks of delay (`cast-pen`'s `alch`). 79 Fire Blasts and 118 alchs made 277,587 XP in 700 ticks, 397 a tick; 406 over a line of 235 ms at 400 ms ticks, once an alch's delay was counted from the alch seen. Without alchs: Fire Blast 1,198 XP a cast and Fire Bolt 808, 166 a tick; two bots at the same prisoners 120 and 92. [v 2026-12-25 magal1 local]
- Camelot Teleport from where it lands (2757, 3478) is a cast every 4 ticks, 1,388 XP and one Law rune each with a Staff of air: 354 XP a tick (`teleport-xp`). Runes can be alched too, for the same 1,625 XP: Mind and Body runes are the cheapest target the Magic Guild sells. [v 2026-12-25 magal1 local]

## High Level Alchemy

- Alching armour already in the bank is a fast source of coins: 120 Iron platebodies with banked Nature runes, at Varrock West, gave 40,320 gp (336 each) and 195,000 Magic XP (1,625 a cast) in 651 ticks, 61.9 gp a tick, banking included (26 platebodies withdrawn at a time at most). The figure leaves out the cost of making the platebodies and buying the runes, so it does not compare the whole method with [thieving](thieving.md). [v 2026-12-21 conductor5 local]
- A Willow longbow alchs for 192 gp; with a Nature rune at 110-130 gp that nets about 70 gp a cast (about 5 ticks a cast, fire runes or staff and the cost of the bow not counted), so for coins it is no better per tick than pickpocketing [Knights of Ardougne](thieving.md). [v 2026-12-22 conductor5 local]

## Notes

- Staffs provide unlimited runes of their element, saving money on common spells.
- Darkened spells in the spellbook mean you lack the level or runes to cast them.

## Verified training spots

| Spot | Centre (x, z) | Level | Notes | XP/hr | Verified |
|---|---|---|---|---|---|
| Lumbridge chickens, Wind Strike | (3231, 3295), radius 8 | 1-41 | Manual Wind Strike casts (Air + Mind runes, 1 each per cast); 97 casts took Magic 1 -> 41 at 25x XP. Runes from Aubury's (Varrock, see [shops](../../learnings/shops.md)): 110 of each cost 1079 gp. Cast mechanics: [combat](../../learnings/combat.md) | not from stats.ts (1 run: 17.6k Magic in a 10 min mixed Ranged/Magic plan) | 2026-10-11 conductor2 local |
| Edgeville Dungeon hill giants ("Giant"), Wind Blast + Staff of air | see [hazards](../../learnings/hazards.md) | 41-66 | `combat` task, manual Wind Blast, ~4 casts per kill; Magic 41 -> 66 in 641 s; Defence also gained +32k XP. Plan `magic-blast-giants` (main account) | ~673k Magic XP/h while casting (one run) | 2026-10-16 conductor2 local |
| Edgeville Dungeon hill giants, Wind Strike + Staff of air, plan `magic-blast-giants` | see above | 1-41 | Magic 1 -> 41 (+17,087 xp) in 1,010 ticks, 93 Mind runes, 6 kills, 8 food eaten, melee auto-retaliate also gave +13.3k Attack; started at Attack 50, HP 48; the plan requires combat 23+ | not from stats.ts (1 run) | 2026-12-21 conductor4w5 local |
| Edgeville Dungeon hill giants (Wind Blast), plan `magic-blast-giants` | see above | 45-66 | Magic 45 -> 66 (+77,737 xp) in ~913 casting ticks; ~246 ticks walking to the giants. A second run took 1,515 ticks: 1,011 casting, 278 travel, 166 bank, 10 idle; about 10,400 gp of runes. The plan now walks out of the dungeon before it ends (from its source, not yet seen in game) | not measured | 2026-12-21 conductor5 local |
