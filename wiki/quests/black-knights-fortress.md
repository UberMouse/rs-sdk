# Black Knights' Fortress

| Detail     | Info          |
|------------|---------------|
| Difficulty | Intermediate  |
| Length     | Medium        |
| Quest Points | 3          |

## Requirements

- 12 Quest Points

## Items Needed

- Bronze medium helmet
- Iron chainbody
- Cabbage (must NOT be from Draynor Manor; the Monastery cabbage patch works)

## Rewards

- 2,500 gp

## Walkthrough

1. Speak to **Sir Amik Varze** on the 3rd floor of the **White Knights' Castle** in Falador. He asks you to infiltrate the Black Knights' Fortress and sabotage their secret weapon.
2. Equip the **bronze medium helmet** and **iron chainbody** as a disguise.
3. Travel north to the **Black Knights' Fortress** on Ice Mountain.
4. Enter by the guards' door wearing the disguise, push the wall opposite it and take the ladders over the roof to the ground floor on the east side.
5. Listen at the **grill** there to learn about the Black Knights' invincibility potion.
6. Pick up a **cabbage** from the Monastery garden if you have not already (do not use a Draynor Manor cabbage as it will not work).
7. Go through the banquet hall and up to the room above the cauldron, and use the **cabbage** on the **hole** in the floor. The cabbage falls into the potion, ruining it.
8. Return to Sir Amik Varze to complete the quest.

### Bot notes

Plan `conductor/plans/black-knights-fortress.ts`, 588 and 590 ticks from the centre of Falador with the uniform still to buy (Wayne's chainbody 210 coins, Peksa's helm 24). [v 2026-12-24 ntqa local]

- The grill and the hole are in two parts of the fortress that no inside way joins. [v 2026-12-24 ntqa local]
  - **Grill:** guards' door (3016, 3513), push the wall (3016, 3517), up the ladder and the next to the roof (3016, 3518), over it, down to (3020, 3515) on floor 1, up again and down on the east side to the grill (3025, 3507), used from (3025, 3508).
  - **Hole:** the banquet hall's door (3020, 3515), "I don't care. I'm going in anyway.", the ladder at the north side up to the passage (3026, 3517), push the wall (3030, 3510), the hole (3031, 3507).
  - The hall's ladder ends in the passage (3022 to 3031, 3517) itself. The rooms west of it on that floor belong to the grill's side: taken for the hole's, they cost a round over the roof, 200 ticks. [v 2026-12-24 ntqa local]
- While a guard hits, the quest journal does not open: whoever has to read how far the quest is leaves the hall first. [v 2026-12-24 ntqa local]
- The hall's Black Knights (level 33) attack whoever comes in, and come again: run past, do not fight. At Defence 86 they cost no food. [v 2026-12-24 ntqa local]
- The way out from the hole is a teleport, once "You hear the witch groan in dismay" has come: a cast during the scene before is dropped. [v 2026-12-24 ntqa local]
- The cabbage must be the normal one (obj 1965); the Draynor `magic_cabbage` is refused (`quest_blackknight.rs2`). It is food too, so carry a second. [v 2026-12-24 ntqa local]
- The Wilderness starts at z 3520, just north of the fortress. [v 2026-11-01 questw5 local]

## Key NPCs & Locations

| NPC / Location            | Where                                      |
|---------------------------|---------------------------------------------|
| Sir Amik Varze            | White Knights' Castle, 3rd floor, Falador    |
| Black Knights' Fortress   | Ice Mountain, north of Falador               |
| Monastery cabbage patch   | South of the fortress, on the mountain path  |
| Grill                     | Ground floor (3025, 3507), by the roof only  |
| Cauldron / hole           | Inside the fortress                           |
