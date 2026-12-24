# Underground Pass

## Overview

| Detail       | Info                |
|--------------|---------------------|
| Difficulty   | Experienced         |
| Length       | Long                |
| Quest Points | 5                   |

## Requirements

### Quest Prerequisites

- Biohazard complete (`king_lathas.rs2:73`); Plague City comes with it [server data, unverified in game 2026-10-23]

### Skill Requirements

- 25 Ranged, base level (`king_lathas.rs2:95`) [v 2026-12-24 passquest1 local]
- 50 Thieving: the cell on the way from the traps to the boulder has a lock to pick (`quest_upass.rs2:249`) [v 2026-12-24 passquest1 local]
- Melee against three paladins (62), the demons Othainian, Doomion and Holthion (91) and the spider Kalrag (89), all of whom hit with melee only: Protect from Melee (Prayer 43) takes all of it [v 2026-12-24 passquest1 local]
- Agility is never required, only rolled (`upass_obstacles.rs2:22,113`). A slip on a bridge of the last cavern lands on its floor, two tunnels away from the platforms [v 2026-12-24 passquest1 local]

## Items Needed

- Any bow and ten arrows (at Ranged 25 one shot in four misses the guide rope), a tinderbox, a rope, a spade, an empty bucket for the dwarf brew. The paladins, Nilhoof and Kamen give some food [v 2026-12-24 passquest1 local]
- The rope swing uses up the rope, so every trip in needs one of its own [v 2026-12-24 passquest1 local]
- One free slot at the bridge, for the damp cloth and for the wrapped arrow [v 2026-12-24 passquest1 local]
- About 20 swordfish. The robes of Zamorak come from Iban's disciples, inside [v 2026-12-24 passquest1 local]

## Rewards

- 3,000 Agility XP
- 3,000 Attack XP
- Staff of Iban (wielding needs 50 Magic and 50 Attack; Iban Blast needs 50 Magic), 15 death runes and 30 fire runes, all given when the doll destroys Iban, before the quest ends (`quest_upass.rs2:674-679`) [server data, unverified in game 2026-10-23]

## Walkthrough

The plan `conductor/plans/underground-pass.ts` plays all of it: 2,443 to 2,549 ticks from the bank in East Ardougne, no death in 4 runs. A death at Kalrag with everything lost cost some 1,800 ticks from Lumbridge to the end; the bank then needs a second kit and a weapon. [v 2026-12-25 passquest1 local]

1. King Lathas in East Ardougne Castle, then Koftik at the cave mouth (2434, 3315). [v 2026-12-24 passquest1 local]
2. **The bridge.** Light an arrow with the damp cloth and shoot the guide rope at (2443, 9715). It is needed on every later trip too. [v 2026-12-24 passquest1 local]
3. **The rope swing** at (2460, 9699), past the rockslides (a slip costs about 3). [v 2026-12-24 passquest1 local]
4. **The grid**, x 2467 to 2476, z 9673 to 9682: three columns, each safe on one of five bands of two rows, each band at most one from the band before. They are drawn once an account, so a second trip can go straight over, and nothing shows them. A wrong tile drops the bot into the pit at (2396, 9560) for 15 damage, so go in with more than 45 Hitpoints. [v 2026-12-24 passquest1 local]
5. **The orbs of light.** Three lie open at (2416, 9698), (2385, 9685) and (2386, 9677); the fourth is under the flat rock at (2382, 9668), whose trap is disarmed by searching it. All four go on the furnace at (2454, 9682). [v 2026-12-24 passquest1 local]
6. **The cell and the cages** to the boulder: pick the lock, dig out with the spade, crawl the pipe (once the unicorn is dead it comes out in the ruins past the boulder, `upass_obstacles.rs2:352`). Search the cage at (2397, 9605) for a piece of railing and use it on the boulder; the unicorn dies, and its horn is in the smashed cage at (2371, 9603). [v 2026-12-24 passquest1 local]
7. **The skull door.** Kill Sir Jerro, Sir Carl and Sir Harry near (2424, 9719) for a badge each; only the one attacked fights. Badges and horn go into the well at (2373, 9718). [v 2026-12-24 passquest1 local] The well keeps what it got for good, but the journal does not tell: only a try at the door does (`quest_upass.rs2:341`). A new horn lies in the cage while the door has not been passed; the way back to it is the door at (2371, 9665). [server data 2026-12-25]
   Before the door opens, Sir Jerro gives once: 2 meat pies, stew, 2 bread, Attack potion(2), Prayer potion(2). That is 7 slots, and what has no room falls to the ground; after the door he only attacks. [v 2026-12-24 passquest1 local; the room and the door from `sir_jerro.rs2`]
8. **Nilhoof** the dwarf at (2315, 9806) on the floor of the last cavern. Fill a bucket with dwarf brew at (2327, 9801). [v 2026-12-24 passquest1 local]
9. **The witch.** Take her cat at (2131, 4601), use it on her door at (2158, 4566), go in, and take doll and book from the chest at (2157, 4564). Nilhoof has another doll for one who lost it. [v 2026-12-24 passquest1 local]
10. **The four parts of the doll**, in any order:
    - Shadow: the amulets of Holthion (2132, 4553), Doomion (2134, 4564) and Othainian (2122, 4561) open the chest at (2136, 4578). [v 2026-12-24 passquest1 local]
    - Flesh: pour the dwarf brew on the tomb at (2357, 9801) and light it with the tinderbox. [v 2026-12-24 passquest1 local]
    - Blood: kill Kalrag at (2356, 9911). It goes on the doll by itself, but only for whoever dealt the most damage: the journal tells. The spiders there keep the journal shut while they attack. [v 2026-12-24 passquest1 local]
    - Conscience: the dove is in the cage at (2134, 4702). [v 2026-12-24 passquest1 local]
11. **Iban.** Two robes of Zamorak from the disciples near (2154, 4646), nothing else worn, then the doors at (2143, 4647). Use the doll on the well at (2136, 4647). His bolts fall only on x 2136 to 2141, z 4639 to 4650, 8 of every 10 ticks, 5 to 10 damage each and more than one at a time: a bot that dawdled there went from 33 Hitpoints to 9 in two ticks. (2142, 4647), just inside the doors, is safe: eat there and run after the last bolts. [v 2026-12-24 passquest1 local]
12. The temple falls in and throws the bot out by Koftik at (2441, 9607); follow him out, and see King Lathas. [v 2026-12-24 passquest1 local]

## Key NPCs & Locations

| NPC/Location              | Role                                      |
|---------------------------|-------------------------------------------|
| King Lathas               | Quest start, East Ardougne Castle         |
| Koftik                    | Guide at West Ardougne cave entrance      |
| Paladins (level 62)       | Each drops a badge for the well            |
| Iban                      | Destroyed with the doll at the well, not fought |
| West Ardougne cave        | Dungeon entrance                          |
| Iban's Tomb               | Final area, ritual completion             |
