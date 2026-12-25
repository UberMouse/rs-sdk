# Family Crest

## Overview

| Detail | Info |
|--------|------|
| Difficulty | Experienced |
| Length | Long |
| Quest Points | 1 |

## Requirements

- 40 Mining (the ore), 40 Smithing (the bar), 40 Crafting
- 59 Magic: each of the four Blasts has to land on Chronozon
- For the salmon from the shop: Biohazard, since Chadwell's store lies behind West Ardougne's wall [v 2026-12-25 ntqa local]

## Items Needed

- 2 rubies, cut or not (no shop sells them), a pickaxe, about 1,500 coins
- Runes for the Blasts three times over: 12 Death, 39 Air, 9 Water, 12 Earth, 15 Fire. Aubury in Varrock sells all of them
- One dose of the standard antipoison (super antipoison is not taken); Jiminua on Karamja sells Antipoison(3)
- Ring mould, necklace mould and chisel: Dommik in Al Kharid
- Ten or so Lobsters, and Prayer points for Protect from Melee

## Rewards

- 1 Quest Point
- Steel Gauntlets (enhanceable by returning to each son for different bonuses)

## Walkthrough

Neither the gold, the fish nor the antipoison waits for a stage of the quest: all of it can be fetched about Ardougne before the
first word with Dimintheis (`quest_crest.rs2`, `crest_levers.rs2`). [v 2026-12-25 ntqa local]

### Part 1: Caleb

1. **Dimintheis** at (3279,3404), Varrock: "Why would a nobleman live in a dump like this?", "So where is this crest?", "Ok, I will help you."
2. **Caleb**, the chef at (2819,3451) in Catherby: "Are you Caleb Fitzharmon?", "So can I have your bit?", "Ok, I will get those."
3. He takes one each of cooked Shrimps, Salmon, Tuna, Bass and Swordfish (`crest_caleb.rs2`). Salmon: Chadwell (2464,3287); Tuna and
   Swordfish: Alfonse in Brimhaven (2793,3188); no shop sells Shrimps or Bass, which come from the nets at Catherby (Harry sells the
   nets). At Cooking 54 about half the bass burn. [v 2026-12-25 ntqa local]
4. Ask him "Uh... what happened to the rest of it?" for the second brother.

### Part 2: Avan and the 'perfect' gold

5. The **Gem trader** (3288,3212): "I'm in search of a man named Avan Fitzharmon."
6. **Avan** is the NPC named "Man" with the yellow cape at (3295,3285), by the gold rocks north of Al Kharid. He wants a ruby ring and a
   ruby necklace of 'perfect' gold, not a bar (`crest_man.rs2`), and takes them only after **Boot** (2965,9811, Dwarven Mine) was asked about
   "very high quality gold". [v 2026-12-25 ntqa local]
7. The gold is under Ardougne: ladder down at (2696,3282). Three levers work the doors: [v 2026-12-25 ntqa local]

   | Lever | Place | Door | Opens with |
   |---|---|---|---|
   | G | (2722,9710), corridor | South room, (2722,9671) | G up, H down |
   | H | (2724,9669), south room | South room, (2719,9671) | G up, H up |
   | I | (2722,9718), north room | North room, (2723,9711) | G down, H up |
   | | | Gold room, (2727,9690) | G up, H down, I up |

   From all down: G up, in by (2722,9671), H up, out by (2719,9671), G down, north room, I up, out, G up, in by (2719,9671), H down, out by
   (2722,9671), and the gold's door opens.
8. Two **Hellhounds** (level 122) stand at the rocks (2737,9689) and (2738,9693), within reach of both. Every hit, blocked too, makes the
   player turn on them and drops the pick: auto-retaliate off, Protect from Melee on. [v 2026-12-25 ntqa local]
9. Smelt the two ores at any furnace; the mould and a ruby make the ring and the necklace.

### Part 3: Johnathon and Chronozon

10. **Johnathon** lies upstairs in the Jolly Boar Inn (3279,3503, level 1). Talk, then use the antipoison on him.
11. **Chronozon** (level 170, 60 Hitpoints, melee) stands at (3087,9937) in the Edgeville dungeon's Wilderness, level 4 to 5: other
    players can attack there. His gate at (3090,9945) takes one through and falls shut. [v 2026-12-25 ntqa local]
12. It is single combat, and three **Poison spiders** (level 64, they poison) live behind the same gate. They wake only for who is one tile
    off and in no fight. A spider on you means every cast at him is refused with "I'm already under attack!" till it is dead; a kill
    leaves eight ticks in which nothing hunts you, enough for the first cast. At the gate he is too far from his home to come and
    strike, and while he does not, the spiders may: stand about (3088,9940). [v 2026-12-25 ntqa local]
13. "Chronozon weakens..." is said for each of Wind, Water, Earth and Fire Blast that lands; a splash says nothing. Killed before all four,
    he regenerates to full and says so. What has landed is kept over a log-out, but nothing shows which. [v 2026-12-25 ntqa local]
14. The piece ("Crest part", object 781; the three pieces share the name) falls where he dies. Varrock Teleport works from there. [v 2026-12-25 ntqa local]

### Completion

15. Use one piece on another with all three held, and bring the Family crest to Dimintheis.
16. A lost piece is had again from its brother: Avan "I've lost the fragment", Caleb "I've lost the piece"; Johnathon's from Chronozon.

## Key NPCs & Locations

| NPC / Location | Role | Location |
|----------------|------|----------|
| Dimintheis | Quest start and completion | SE of East Varrock bank |
| Caleb (chef) | Holds crest piece 1 | Catherby (2819,3451) |
| Gem trader | Directs to Avan | Al Kharid (3288,3212) |
| Avan ("Man") | Holds crest piece 2 for the 'perfect' gold ring and necklace | (3295,3285) |
| Boot | Dwarf who points to the perfect gold | Mountain home |
| Johnathon | Poisoned, directs to Chronozon | Jolly Boar Inn, upstairs |
| Chronozon | Level 170 boss, holds crest piece 3 | Wilderness Dungeon |
| Hellhounds | Level 122, guard dungeon path | Dungeon near gold rocks |
