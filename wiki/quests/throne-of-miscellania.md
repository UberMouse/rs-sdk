# Throne of Miscellania

Played by `conductor/plans/throne-of-miscellania.ts`; facts from `server/content/scripts/quests/quest_misc/scripts` unless a line says otherwise.

## Requirements

- Heroes' Quest done, for the guard at the King's door (`misc_door_guard.rs2:10`)
- The Fremennik Trials done, for the boat (`viking_sailor.rs2:14-24`)
- 75% approval at the end; weeding the herb patches needs Herblore 35

## Items Needed

- A plain bow (Prince: a Cake), a ring, Flowers from the Flower Girl at (2514,3866)
- An Iron bar and one log of any kind, for the giant pen
- A sickle for the weeding: Gardener Gunnhild at (2526,3852) sells an Iron sickle for 15 coins. [v 2026-12-25 ntqa local]

## Whom to marry

A male character courts Princess Astrid, a female one Prince Brand (`king_vargas.rs2:63`). The King's first talk and the journal
name the one. Nothing in the bot's state tells the character's gender.

## Walkthrough

The islands have a bank: stand at (2619,3895), before the banker's table. From behind him: "I can't reach that!". [v 2026-12-25 ntqa local]

1. The **Sailor** at (2629,3693), Rellekka, "Let's go!". From Camelot Teleport's landing it is 143 run ticks.
2. The **Guard** before the throne room, upstairs at (2505,3856), then **King Vargas** at (2501,3859), level 1.
3. Courting, in three rounds. Each has three questions with one right answer each; after a wrong one the question comes again.

   | Round | Astrid at (2502,3868), level 1 | Brand at (2502,3852), level 1 |
   |---|---|---|
   | 1 | Dance on her floor, Flowers | Clap on his floor, Flowers |
   | 2 | A plain bow | A Cake |
   | 3 | Blow a kiss, then the ring | Blow a kiss, then the ring |

4. Peace: **Queen Sigrid** at (2612,3877), level 1; the King; the Queen; Prince Brand for the anthem; **Advisor Ghrim** at (2499,3857),
   level 1, who mends it; the Queen for the treaty; the King, who wants a giant pen.
   The Queen writes no second treaty while one lies in the bank (`obj_gettotal`, `queen_sigrid.rs2:141`).
5. **Derrik** at (2551,3897) makes the giant nib from the Iron bar. Use it on the log. The pen to the King.
6. Approval starts at 25% (`king_vargas.rs2:60`). Weeding a herb patch raises it, about 64 weeds to 75%, some 10 ticks each at Herblore 46. The herb at (2526,3851) is the gardener's: it never
   counts.
   Advisor Ghrim says the figure once the treaty is signed.
7. The King, for the end.

## Rewards

- 1 Quest Point, and the kingdom to manage (`managing_miscellania.rs2`)
