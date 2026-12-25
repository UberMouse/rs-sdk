# Horror from the Deep

Played by `conductor/plans/horror-from-the-deep.ts`; facts from `server/content/scripts/quests/quest_horror` unless a line says otherwise.

## Requirements

- The journal asks for Agility 35, but no script checks it; the two rolled jumps on the basalt rocks are easier with it (`basalt_rocks.rs2:21,38`)
- Alfred Grimhand's Barcrawl finished, for the gate of the Barbarian Outpost (`outpost_gate.rs2:2-5`)
- Magic 47 and 41 for Water and Wind Blast, or whatever harms the mother in enough of her colours (below) [v 2026-12-25 ntqa local]

## Items Needed

- 2 Planks, 8 Steel nails, a Hammer (the bridge)
- Swamp tar, Molten glass, a Tinderbox (the light)
- An Air, Water, Earth and Fire rune, a Bronze arrow and a Bronze dagger (the wall; any arrow does, and any weapon of the stab or slash kind, `quest_horror.rs2:396-411`)
- Runes for 12 or so casts of each Blast, about ten Lobsters [v 2026-12-25 ntqa local]

## Walkthrough

1. **Larrissa** at (2509,3635), before the lighthouse. After a restart her answer says how far the bridge is.
2. The bridge: half from the west at (2596,3608) and half from the east at (2599,3608), a Plank and four nails each.
3. **Gunnjorn** at (2540,3548), on the Barbarian Outpost's agility course, gives the Lighthouse key. He gives no second one while it lies
   in the bank (`obj_gettotal`).
4. The basalt rocks from the outpost's side end at the lighthouse. The jumps at (2522,3600) and (2514,3615) can fail and put you back
   on the bank you came from. [v 2026-12-25 ntqa local]
5. Up the staircase to the lamp: Swamp tar, then Molten glass, then the Tinderbox on the Lighting mechanism.
6. Down the Iron ladder: the four runes, the arrow and the dagger on the Strange wall, answering "Yes" to each.
7. Through the wall and down to **Jossik**. A Dagannoth (level 100, melee) rises, then the mother.

### The Dagannoth mother

120 Hitpoints. She changes every 30 ticks, and only one style harms her in each form; a matching spell that lands does its full
damage every time. [v 2026-12-25 ntqa local]

| Form (NPC id) | Harmed by |
|---|---|
| White (1351) | Air spells |
| Blue (1352) | Water spells |
| Brown (1354) | Earth spells |
| Red (1353) | Fire spells |
| Orange (1356) | Melee |
| Green (1355) | Ranged |

She hits with magic and with ranged; Protect from Missiles and Lobsters were enough at 72 Hitpoints, 47 Prayer. She fell in 66 to 85 ticks
with Wind Blast, Water Blast and a Rune scimitar. No journal opens during either fight. [v 2026-12-25 ntqa local]

The quest ends as she falls, and puts you at (2515,10001) under the lighthouse: the ladder at (2519,9994) leads out.

## Rewards

- 2 Quest Points; 116,550 experience each in Magic, Strength and Ranged (`quest_horror.rs2:495-497`); a Rusty casket, which becomes a god book
