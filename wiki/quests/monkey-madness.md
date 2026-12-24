# Monkey Madness

Travel to Ape Atoll after the quest (the world index's rows: `CURATED_CROSSINGS` in `wiki/world/gates.ts`).

## The Jungle Demon

- 170 Hitpoints (195 is its combat level). It attacks as soon as it appears, 5 to 10 tiles from the bot. From 3 tiles or more it casts only wave spells, up to 31, and none does damage through Protect from Magic; within 2 tiles half its attacks bite through that prayer, up to 26 seen. [v 2026-12-25 stqsouth local]
- Won three times out of three with no damage: Ranged 79, Yew shortbow, Mithril arrows, Protect from Magic switched on before the 10th squad sigil is worn, a stand tile 4 to 6 from its 3x3 body, and no click on it. Auto-retaliate shoots from the tile; a click walks the bot along the client's path to 2 tiles. 217 to 306 ticks. [v 2026-12-25 stqsouth local]
- Lost three times out of three in melee: Attack 92, Strength 97, Defence 86, Rune scimitar, no armour, 10 Swordfish. [v 2026-12-25 stqsouth local]
- The gnomes hit it for 0 or 1; a killing blow of theirs heals it by 15% instead (mm_demon.rs2, `ai_queue4`). It lives 2,000 ticks; after a death or a retreat the sigil calls it again. [script]

## After the quest

- Daero (Grand Tree bar) takes a player to the glider hangar only once the post-quest training is done (`%mm_main =
  ^mm_complete_training`, quests/quest_mm/scripts/mm_daero.rs2:8); before it he offers the training instead (:15).
- In the hangar, Waydar: "Yes" to fly to Crash Island (mm_waydar.rs2:13, :116); the hangar's teleporter goes back to
  the Gnomeball pitch (quest_mm.rs2:667).
- On Crash Island, Lumdo rows to Ape Atoll with no choice (mm_lumdo.rs2:24), and on the atoll's beach back (:11);
  Waydar on Crash Island flies back to the Gnomeball pitch after "I need to return to your kingdom." (mm_waydar.rs2:47).
  [v 2026-10-19 itest-fixture local]
- Ape Atoll's town is behind gates that ask a monkey greegree worn (quest_mm.rs2:1125).
