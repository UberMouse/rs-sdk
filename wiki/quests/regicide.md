# Regicide

The plan `conductor/plans/regicide.ts` plays all of it: some 3,130 to 3,400 ticks and the wait for the king's messenger on top, 392 to 994 in 4 runs. A death to the Tyras guard with everything lost cost some 3,300 ticks from Lumbridge to the end; the bank then needs a second kit, a weapon and a pickaxe. [v 2026-12-25 passquest1 local]

## Requirements

- Underground Pass complete, and a login since (below) [v 2026-12-24 passquest1 local]
- Agility 56 for the dense forest (`quest_regicide.rs2:404`), Crafting 10 for the fuse (`quest_regicide.rs2:674`) [server data 2026-12-24]
- From Cooking 34 on a rabbit never burns; below that take three [server data 2026-12-24]
- Magic 51 is not required, but Isafdar is left by teleport only: Falador, then Ardougne twice [v 2026-12-24 passquest1 local]

## Items

- For the Pass, on both trips: any bow and ten arrows, tinderbox, rope, spade, food [v 2026-12-24 passquest1 local]
- First trip: 4 balls of wool, a pickaxe, runes for the way home [v 2026-12-24 passquest1 local]
- For the bomb: pestle and mortar, an empty pot, 7 coal [v 2026-12-24 passquest1 local]

## Walkthrough

1. **The king's messenger** comes 400 to 1,200 ticks after a login with Underground Pass done, wherever the player is; in the session that finished the Pass he never does (`regicide_kings_messenger.rs2:3`). Log in again right after the Pass and do something else meanwhile. He may stop aslant from the player and say nothing: talk to him. [v 2026-12-24 passquest1 local]
2. King Lathas, then through the Pass to Iban's temple, the Well of Voyage, and the cave exit to (2312, 3216). [v 2026-12-24 passquest1 local]
3. **The forest.** Idris comes up in its east and is shot by the two scouts; hear them out, or Lord Iorwerth has nothing to say. Traps: leaf pits (15 damage; each half of a pit has its own way out, only the one on the bot's side works), stick traps, tripwires. [v 2026-12-24 passquest1 local]
4. **Lord Iorwerth** at (2205, 3254). His camp has the empty barrel and the loom (2198, 3251), where 4 balls of wool make the cloth. [v 2026-12-24 passquest1 local]
5. The **elf tracker** at (2256, 3149) refuses, Lord Iorwerth gives the crystal pendant, the tracker looks at it. Follow the tracks at (2240, 3150), then ask him again: he teaches the way through the dense forest. [v 2026-12-24 passquest1 local]
6. **Coal-tar**: the barrel on the pool, from (2263, 3128) only. Sulphur lies beside it. [v 2026-12-24 passquest1 local]
7. A **Tyras guard** (110) attacks past the dense wood at (2230, 3149). The kill counts for whoever dealt the most damage; the journal tells. [v 2026-12-24 passquest1 local] He comes once an account, for 500 ticks. With him gone, Enter the dense forest at (2187, 3169) from the north: as long as none was killed, a guard says "I remember you!" and attacks there, and that kill counts as well. [v 2026-12-25 passquest1 local]
8. Squeeze into the camp of Tyras at (2188, 3168), report to Lord Iorwerth, and get the Big book of bangs. [v 2026-12-24 passquest1 local]
9. **The bomb**: raw rabbit near (2207, 3197), limestone at (2324, 3269). Limestone in a furnace gives quicklime; pestle and mortar make the powder (with a pot) and ground sulphur; cook the rabbit. [v 2026-12-24 passquest1 local]
10. **The still** at Rimmington (2928, 3211) turns the tar into naphtha: the gas valve one turn on, the tar valve two, and coal by the clock. Neither heat nor yield is sent to the client; coal on beats 1, 1, 3, 6, 9, 12 and 15 of two ticks each fills the barrel by beat 17 (`conductor/lib/regicide-still.ts`). [v 2026-12-24 passquest1 local] Closing the still's panel half way loses the tar: a new barrel from the forest. [v 2026-12-24 passquest1 local]
11. Quicklime powder, ground sulphur, then the cloth into the barrel. [v 2026-12-24 passquest1 local]
12. Through the Pass again. Give the cooked rabbit to the guard at the catapult (2183, 3186); he forgets it when the bot squeezes through the wood beside him. Use the bomb on the catapult and sit out the scene. [v 2026-12-24 passquest1 local]
13. Lord Iorwerth gives a letter (another one if it is lost). Arianwyn meets the bot near the castle in Ardougne at (2588, 3299); then King Lathas. [v 2026-12-24 passquest1 local]

## Rewards

- 3 quest points, 13,750 Agility XP (343,750 on the local server), 15,000 coins (`quest_regicide.rs2:852`) [server data 2026-12-24]
