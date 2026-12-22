# The dwarf multicannon for Slayer 1 to 99: no (2026-12-23)

**It does not pay at 17, 30 or 60 coins a tick, and would lose even as a gift if used on everything: on most monsters a cannonball costs more ticks to make than it saves.** M = measured on worker c5lag
(fast stack, 400 ms ticks, one run an arm), model = arithmetic. The scripts are not kept here: commit 8015be623, branch `cannon-case`.

## Why: the balls, before any coins

- No shop stocks steel bars or coal (Nurmof's coal stock is 0) and monsters drop them only now and then, so a bar is two mined coal.
- Coal: **10.2 ticks an ore** (M, Mining 99, Rune pickaxe, Mining Guild), about 12.8 banked (model).
- Casting: **10 ticks a bar** for 4 balls (M; `cannonballs.rs2` allows 9).
- So a ball is about 8.9 ticks, with the iron and the Superheat cast counted as free.
- A ball takes off **10.2 to 11.0 HP** (M). Melee does that in about 6 ticks on hellhounds at the 18.3 XP a tick of the newest rules.

## Measured (melee 99, Dragon longsword, rune armour, no potions, no flicked prayers)

| Spot                                                 | Combat |                                     Melee |            Melee + cannon | Balls |
| ---------------------------------------------------- | ------ | ----------------------------------------: | ------------------------: | ----: |
| Hellhounds, 2,000 ticks                              | single |                              16.2 XP/tick |                      19.1 |    85 |
| Fire giants (Brimhaven), 1,000 ticks                 | single |                                      17.8 |                      21.1 |    65 |
| Hellhounds, player waiting out of reach, 1,500 ticks | single |                                         - |        24.7, cannon alone |   364 |
| Dagannoths (lighthouse cave)                         | multi  | 7.8 with Protect from Melee, 12.3 without | 48.8, dead after 86 ticks |     - |

## What it costs over the block (model on the measured rates; fights without it about 54,500 ticks)

Melee + cannon in single-way combat saves about 8,400 ticks for 2,200 balls (hellhound figures, used below) to 3,100 (fire giants): 19,700 to 27,400 ticks. The quest is about 1,900.

| Coins a tick | 750k coins | Net, melee + cannon | Net, bars free as well |
| -----------: | ---------: | ------------------: | ---------------------: |
|           17 |     44,100 |             -57,000 |                -43,000 |
|           30 |     25,000 |             -38,000 |                -24,000 |
|           60 |     12,500 |             -26,000 |                -12,000 |
|         free |          0 |             -13,000 |           about +1,000 |

- Best case found: balls kept for the kinds melee is slow on (Mountain Trolls at the old 6.6 XP a tick, baby blue dragons) save about 6,700 ticks
  before quest and coins, with no time counted for firing or setting up. That needs about 160 coins a tick, and faster trolls remove it.
- Firing alone from out of reach is the fastest (24.7 XP a tick) and the dearest: about 9,800 balls, 87,000 ticks of making them.
- Ghasts (model): no. Melee takes a ghast's 45 HP in about 20 ticks, 2.25 HP a tick; making balls yields about 1.2.
- Adult blue dragons for bones (model): about break-even before coins and quest, so no.
- Melee levels: Slayer already gives them, and the cannon pays Ranged XP only.

Limits of the measurement: one run an arm; the bench's melee had no potions or flicked prayers, so it is slower than the newest rules
(18.3 on hellhounds), which flatters the cannon's share. With the cannon the bot died at the dagannoths both with and without Protect from Melee; Protect from Missiles gave no
result (the script timed out). Banking coal, the quest's ticks (768 s, one run) and the task mix are not measured here.

## Rules

- Single-way: a player who was hit in the last 8 ticks has the cannon hit only the attacker (`player_in_combat_check`), at most one shot in 8 ticks.
  A player nobody hits has it fire freely, in single-way too.
- Of Chaeldar's kinds, those standing in multi-way zones are dagannoths (Horror from the Deep), kalphites, the Thrower Trolls, three lesser demons near (2632,9877),
  and Wilderness lesser and greater demons.
- It holds 30 balls. Set-up with loading took 13 ticks (M), picking up 3 to 6. The parts take 4 slots, the balls 1.
- It stands 2,498 ticks from the last part added; loading does not extend that. Nulodion replaces one that decayed or was lost to a restart.
- Turoths and kurasks take no damage from it.
