# Sheep Herder

## Overview

| Detail       | Info    |
|--------------|---------|
| Difficulty   | Novice  |
| Length       | Short   |
| Quest Points | 4       |

## Requirements

No skill or quest requirements.

## Items Needed

- 100 gp (to purchase plague suit)

## Rewards

- 3,100 gp

## Walkthrough

### Getting Started

Speak to Councillor Halgrive, located south of the Ardougne chapel. He explains that 4 infected sheep have escaped quarantine and need to be dealt with before the plague spreads.

### Preparing Equipment

1. Receive poisoned sheep feed from Councillor Halgrive.
2. Visit Doctor Orbon near the chapel. Purchase a plague suit for 100 gp. You must wear the full plague suit to handle the infected sheep.
3. Collect the cattle prod from inside Brumty's pen, north-west of town.

### Herding the Sheep

1. Equip the cattle prod.
2. Locate the 4 infected sheep wandering around the area. They are visually distinct from normal sheep (discolored).
3. Use the cattle prod to herd each sheep one at a time into the fenced pen. Prod them from behind to push them in the correct direction.
4. This step requires patience as the sheep can be uncooperative.

#### Bot route

Plan `conductor/plans/sheep-herder.ts`, 989 ticks from Ardougne's south bank on its first full play. [v 2026-12-24 ntqa local]

- Each prod moves the sheep one tile straight away from the player, in the full suit with the prod wielded. One that reaches (2592..2594, 3360..3363) jumps the gate and stands inside for 150 ticks, so feed and burn each before fetching the next. [v 2026-12-24 ntqa local]
- There are three copies of each kind; any will do. They wander, and stick where the tile to prod from is blocked: bring a stray onto its row first. [v 2026-12-24 ntqa local]

| Sheep | About | Way to the gate at (2594, 3363), by way of (2594, 3366) | Mind |
|---|---|---|---|
| 1 | (2610, 3344) | east to x 2613, north to z 3366, west | a wall behind z 3342 is open only at x 2612 and 2613 |
| 2 | (2622, 3367) | west along z 3367 | the house at x 2616-2619, z 3368-3371 |
| 3 | (2561, 3390) | east along z 3390, south at x 2594 | trees about (2577, 3385) |
| 4 | (2611, 3391) | west along z 3391, south at x 2594 | - |

All four verified. [v 2026-12-24 ntqa local]

- The prod lies in the pen itself, at (2604, 3357); the suit must be worn to open the gate at (2594, 3361), leaving needs nothing. [v 2026-12-24 ntqa local]
- The quest journal tells each sheep's state ("I must find the fourth sheep ...", "I have killed the first sheep and incinerated its bones"), so a run can go on from it. [v 2026-12-24 ntqa local]
- (2611, 3351) is a wall tile: a sheep in the notch at (2610, 3351), outside the pen's SE corner, has no stand tile behind it. [v 2026-11-01 questw2 local]

### Disposing of the Sheep

1. Use the feed on a sheep in the pen (it is not used up).
2. Take its bones: they lie for half the time of other loot. Keep a slot free for each: they come one at a time, and with a full pack they stay where they are till they are gone. [v 2026-12-24 ntqa local]
3. Burn the bones in the nearby furnace to prevent further contamination.

### Completing the Quest

Return to Councillor Halgrive and report that the infected sheep have been disposed of.

## Key NPCs & Locations

| NPC/Location          | Role                                      |
|-----------------------|-------------------------------------------|
| Councillor Halgrive   | Quest start, S of Ardougne chapel         |
| Doctor Orbon          | Sells plague suit (100 gp)                |
| Sheep pen             | Herd infected sheep here                  |
| Furnace               | Burn sheep bones                          |
