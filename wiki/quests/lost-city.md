# Lost City

| Detail     | Info         |
|------------|--------------|
| Difficulty | Experienced  |
| Length     | Long         |
| Quest Points | 3 QP      |

## Requirements

- 31 Crafting
- 36 Woodcutting
- Ability to defeat the level 101 Tree Spirit

## Items Needed

- Food and combat equipment (cannot bring weapons or armour to Entrana)
- Knife (to carve the Dramen branch)

## Rewards

- 3 Quest Points
- Access to Zanaris
- Ability to wield Dragon Longsword
- Ability to wield Dragon Dagger

## Walkthrough

1. Speak to the group of **Adventurers** camped in **Lumbridge Swamp**. They are searching for a lost city.
2. Find the unusual tree to the west of the camp. Attempt to chop it and **Shamus** the leprechaun will appear.
3. Talk to Shamus. He tells you that you need a **Dramen staff** to enter Zanaris.
4. Travel to **Entrana** via the monks at Port Sarim (members world only). The monk refuses you if you carry or wear any item in a weapon or armour category, axes and pickaxes included; an item with no category (Ice gloves) passes. Source: `[proc,has_entrana_restricted_items]` in `server/content/scripts/areas/area_port_sarim/scripts/monk_of_entrana.rs2`. Phase recipe: [ships](../../learnings/ships.md).
5. On Entrana, find the ladder to the northeast and descend into the dungeon.
6. Kill **zombies** in the dungeon to obtain a **bronze axe**.
7. Navigate past the **Greater Demons** deeper in the dungeon. Do not engage them unless necessary.
8. Chop the **Dramen tree**. The **Tree Spirit** (level 101) will spawn and attack you. It can be safespotted behind surrounding mushrooms.
9. Defeat the Tree Spirit and chop the Dramen tree to obtain a **Dramen branch**.
10. Use a knife on the Dramen branch to carve it into a **Dramen staff**.
11. Equip the Dramen staff and enter the small shed in Lumbridge Swamp to access **Zanaris**. The shed door checks only a worn Dramen staff on a members world; the first entry completes the quest (`[oploc1,zanarisdoor]` in `server/content/scripts/quests/quest_zanaris/scripts/quest_zanaris.rs2`).

## Key NPCs & Locations

| NPC / Location      | Where to Find                                  |
|----------------------|------------------------------------------------|
| Adventurers          | Camp in Lumbridge Swamp                        |
| Shamus               | Unusual tree, west of adventurer camp          |
| Entrana              | Sail from Port Sarim (no weapons/armour)       |
| Dramen tree          | Entrana dungeon, past the Greater Demons       |
| Tree Spirit          | Spawns when chopping the Dramen tree (level 101) |
| Zanaris entrance     | Shed in Lumbridge Swamp (requires Dramen staff)  |

## Verified route (plan `conductor/plans/lost-city.ts`)

Proven on questw5 from a fresh load (Att/Str/Def 70, HP 80, Woodcutting 36, Crafting 31, Magic 31, 16 swordfish, bronze axe, knife, runes for Lumbridge Teleport): quest done in 332 s. [v 2026-10-31 questw5 local]

- The swamp camp NPC "Warrior" starts the quest; choices "What are you camped here for", "Who's Zanaris", "If it's hidden...", "Looks like you don't know...". [v 2026-10-31 questw5 local]
- The leprechaun tree is the loc "Tree" with option "Chop" (normal trees show "Chop down") at (3138,3212). Shamus spawns at (3139,3211); the single choice "How does it fit" is enough. The chop reports `no-effect` because Shamus appearing is not a chop effect; treat it as non-fatal or `expect` Shamus. [v 2026-10-31 questw5 local]
- Drop the axe at the swamp after Shamus: the Entrana boat refuses axes. A knife passes the check. [v 2026-10-31 questw5 local]
- Port Sarim boat lands at (2834,3331). The cave monk at (2822,3374) with the choice "risk" sends you down a one-way ladder to about (2822,9774); it drains Prayer by 95%. [v 2026-10-31 questw5 local; the Prayer drain from `cave_monk.rs2:14`]
- Entrana zombies (level 25) roam around (2845,9761); a bronze axe dropped after about 40-120 s of fighting. The greater demons at (2862,9749) did not interfere at Att/Str/Def 70. [v 2026-10-31 questw5 local] At Attack 99 / combat ~107 a Greater demon (L92) did attack at the Dramen tree (2860,9736), HP 93 -> 48, and `chop-dramen` failed "in combat" at 180 s; the rerun finished the quest in 28.6 s. [v 2026-12-21 conductor4 local]
- Dramen tree at (2860,9737): the first chop spawns the Tree Spirit, killed unarmed at Att/Str/Def 70 with food in about 50 s (11-13 swordfish eaten, ending about 50/80 HP; a 12-fish pack ended 44/80, so 12 is marginal). The second chop gives the branch. [v 2026-10-31 questw5 local]
- Re-cutting the staff after the quest (plan `recut-dramen`): the Tree Spirit does not respawn at the Dramen tree, so one chop gives the branch; chop and carve work with the bronze axe dropped by the Entrana zombies. Chop and carve a second time for a spare staff in the same visit (conductor5 did two, weapon and shield taken off for the monk) [v 2026-12-22 conductor5 local]. The Lumbridge Teleport home needs 1 Law rune in the bank (a run with 1 Law rune failed once). [v 2026-12-21 conductor4 local]
- Knife on the branch carves the staff. Lumbridge Teleport cast in the dungeon lands near (3222,3218) and costs 3 air, 1 earth, 1 law; a cast sent right after the carve was dropped once with nothing spent, so retry it. [v 2026-10-31 questw5 local]
- With the staff worn, opening the shed door at (3202,3169) from (3202,3171) teleports to Zanaris (3220,9592) and completes the quest. [v 2026-10-31 questw5 local]
- Exit Law rune (Zanaris leave step): the Magic Guild Store (Yanille, needs Magic 66) sells Law runes (stock 1000, 40 gp) [v 2026-12-21 wiki/shops/magic-guild-store.md]; below Magic 66, ice warriors in the Asgarnian Ice Dungeon (area `{x:3057,z:9577,radius:20}`) drop them at 7/128 (hobgoblins about 3/128; earth warriors are in the Wilderness): the hunt took about 10 min for 2 runes. The plan `lost-city-law-rune` does it. [v 2026-12-21 conductor4 local]
- Leaving the Entrana dungeon without a teleport: the Magic door (2874,9750) telejumps to (3250,3772), Wilderness level 32 (`entrana_dungeon.rs2`); the run south to the shed took 390-460 ticks (about 170 of them in the Wilderness, Agility 99). The plan carries knife, staff and one food through, which an unskulled death keeps (`death.rs2` keeps the three priciest). `lost-city` needs no runes and no Magic since this; runs of 1,350-1,520 ticks from `route-lost-city`. [v 2026-12-23 c5quest2 local]
- Zanaris market (Jakut's Dragon longsword, 100,000 gp; Iron Man eligible, shopAdvantageGp 0): entered by the "Sturdy door"s at (3238, 9558) east and (3233, 9554) south; the Door man takes one cut Diamond per pass in, paid by `interact` on the door with choices `['Okay']`; out is free. Bank (3153, 9578) is outside the market. Walk details: [walking](../../learnings/walking.md). [v 2026-12-21 conductor4 local]
- Route start (Iron Man, rune gear worn, a rune axe, sharks, knife and coins banked, no runes; library save `route5-lost-city`): the plan `lost-city` alone (the older `lost-city-law-rune` hunt, 1,100-2,500 ticks of 7/128 drop luck, is no longer needed: see the Magic door line) (any axe fetched for the leprechaun tree, then axe and worn gear banked at Draynor because the monk refuses them, 22 sharks taken bare; 1,250-1,350 ticks). The dungeon's Greater demons (L92, spawns (2861,9747) and (2862,9751), wander 6, huntrange 3, `cowardly` so they hunt any player) and Black demons (L172, (2854,9776), (2860,9781), (2863,9769), (2869,9776)) are the killers: the walk from the zombies (2842-2854, 9756-9766) straight to the tree passes the Greater demons, and two of them took 22 sharks in two minutes from an unarmed combat-108 bot that never killed one (one run died). The plan fights the zombies in a radius-8 area and walks to the tree by the west side ((2848,9752), (2850,9741)); three clean runs with that route (1,343, 1,326 and 1,438 ticks) met no demon. `flee` is the only task the engine lets start in combat (with `combat`), so a Law rune dropped with ice warriors on the bot is taken out by running to the ladder first. [v 2026-12-21 conductor4w5 local]
- Conductor5 route: `lost-city` 1,294 ticks from the banked kit, plus `knife-prep` 557 and the Law-rune hunt 1,408 (7/128 drop luck). The leprechaun step chops until Shamus is near (`shamusNear`) rather than waiting for a chop effect. The Draynor jail guards aggro the bot on the way to the bank/axe: see [hazards](../../learnings/hazards.md). [v 2026-12-21 conductor5 local]
