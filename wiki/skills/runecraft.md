# Runecraft

Runecraft turns rune essence into runes at an altar. Sources: `server/content/scripts/skill_runecraft/configs/runecraft.dbrow`, `essence_mine.rs2`; run facts from workers conductor2w1 and conductor2.

## Mechanics

- XP is per essence crafted (air: 125 XP per essence at the local 25x rate). Level only adds runes per essence, not XP. [v 2026-10-16 conductor2w1 local]
- One craft action converts the whole stack of essence in the inventory. [v 2026-10-16 conductor2w1 local]
- No tiaras and no pure essence exist in this revision. A ruins is entered by using that altar's own talisman on the ruins (the talisman is not consumed); only rune essence is used. [v 2026-10-16 conductor2w1 local]
- Altar levels and XP per essence at 25x: air 1 (125), mind 2, water 5, earth 9 (162.5), fire 14 (175), body 20 (187.5), cosmic 27 (200), chaos 35 (212.5), nature 44 (225), law 54 (237.5), death 65 (250, but the death ruins have no `rune_type` and are never placed, so no talisman enters the death temple: unusable) (`runecraft.dbrow`, `runecraft.loc:284-289`). Runes per essence (`level/multiplier + 1`) do not change XP. No combination runes exist in this revision, and essence cannot be noted (`blankrune` is not stackable; `cert_blankrune` is only used in Drezel's dialogue). [server data, unverified in game 2026-10-16]
- Most ruins and exit portals land on one fixed tile; a few land at random: the cosmic ruins at one of the temple's four entrances, the body ruins and the body portal on any open tile within 2 of their coord, the chaos portals on one of eight tiles round the chaos ruins (`runecraft.dbrow` enter_coord / exit_coord). The world index has every landing tile (the teleport and scripted rows in `wiki/world.json` crossings). [server data, unverified in game 2026-10-19]
- Teleports work inside the essence mine and inside the altar temples, so both ends of a trip can be a cast: the best loop found is body runes with two teleports (below), 25 XP a tick against 16 for earth on foot. [v 2026-12-22 c5rune local]
- After a bind the player is held for `p_delay(3)`; a teleport click repeated every tick is taken on the first free tick, and the clicks before it do nothing. [v 2026-12-22 c5rune local]
- Other loops, computed and not run: fire with a Ring of dueling out (Duel Arena landing (3315, 3235), 22 tiles from the fire ruins) and an Ardougne Teleport back is about 135 ticks and 31 XP a tick, but each ring is 8 trips and rings need emeralds no shop restocks in time, so it could only replace a few body trips. Earth on foot with a rune pickaxe, 27 essence and no waste is about 21 XP a tick, fire by Lumbridge Teleport 25 or less, water worse. Law is not a way to 99 but makes the Laws for the body trips (Training spots). Chaos, cosmic and nature need long walks and talismans that are rare drops. [server data, unverified in game 2026-12-22]

- Law runes by the Law altar cost 2.8 ticks each over body trips: a trip nets 23 (25 bound, 2 cast) and pays the XP of 1.32 body trips (3.96 Laws, 234 ticks) in about 310 ticks. The Entrana monk refuses pickaxes, held or worn (`monk_of_entrana.rs2`), so the pickaxe goes into the Falador East bank and out at Varrock East. [v 2026-12-23 c5quest2 local]
- From Runecraft 1 with no Law rune at all, the plan `own-laws` made 209 of them in 6,901 ticks: on foot by Aubury's Teleport to the air and body altars until 54, one Law trip on foot, then the Law loop. It gained 100,325 Runecraft and 60,500 Mining XP. The Body talisman came first, from Ardougne Guards (634 and 811 ticks on two tries). No deaths. [v 2026-12-24 runah1 local]

## Rune essence

- Mine: Aubury (Varrock rune shop, stand at (3252, 3402)) has a Teleport option (op4, no dialog) once Rune Mysteries is done (see [rune-mysteries](../quests/rune-mysteries.md)). After an Aubury teleport, the portal in the mine landed the bot beside Aubury, on (3252-3253, 3402-3403). [v 2026-10-16 conductor2w1 local]
- Four more wizards teleport to the mine on op3 (Teleport), also once Rune Mysteries is done: Sedridor (Wizards' Tower basement), Wizard Cromperty (East Ardougne), Wizard Distentor (inside the Magic Guild, so 66 Magic to reach him) and Brimstail (Gnome Stronghold cave). The landing is one of 22 coords of the `essence_mine_teleports` enum, then any open tile within 1 of it with a line of sight to it. A portal returns you to an open tile within 2 of the exit coord of the wizard you came by, with a line of walk to it (Aubury's is (3253, 3401), `^essence_mine_to_aubury` in `skill_runecraft/configs/runecraft.constant:15`), kept in the perm varp `%exit_essence_mine_coord`; it is null, and the portal sends you to Sedridor, only if you never came in by a wizard (`essence_mine.rs2:1-41`). A few landing tiles are nooks walled in by the cave walls and dead trees that no walk leaves ((2895, 4838), (2911, 4839) and (2920-2922, 4857)). [server data, unverified in game 2026-10-19]
- Essence rocks (loc 2491) stand in four clusters about 35 tiles apart ((2891, 4847), (2893, 4812), (2925, 4848), (2927, 4814); `ESSENCE_ROCK_SPOTS` in `conductor/lib/runecraft.ts`). The teleport lands on a random tile in the mine (seen (2935,4847) x2, (2924,4847), (2909,4836), (2898,4858), (2911,4823)), often out of view of every rock, so the task must walk to a cluster; the walk from the landing to the (2891, 4846) cluster took 10-39 ticks (mean ~25), so pinning one cluster costs ticks and a nearest-cluster choice is untested. The rock never depletes. Mining: [mining](mining.md); tasks `essence-mine` and `mining` with `rock: "essence"`. [v 2026-10-16 conductor2w1 local]
- Pickaxe swing ticks: bronze 7, iron 6, steel 5, mithril 4, adamant 3, rune 2. Essence swing period is the pickaxe value + 1 (bronze 7+1 = 8 ticks per essence, measured 8.00 with one Mine click and with a click per ore, 20 essence); a re-click right after an ore costs nothing (`mining.rs2` get_ore_essence re-queues the swing), so only a faster pickaxe speeds it up. With an adamant pickaxe and Mining 99 the first essence comes 5 ticks after reaching the rocks, then exactly 4 ticks per essence (3 + 1, the floor, every gap). [v 2026-10-16 conductor2 local]

## Talismans (drop sources, from drop tables, not run)

| Altar | Talisman source |
|---|---|
| Air | Duke Horacio after Rune Mysteries |
| Mind | imps 7/128 |
| Water | wizards 3/128 |
| Earth | men, women, farmers 2/128 |
| Fire | skeletons 2/128, dark wizards 2/128 |
| Body | guards 3/128, hill giants 2/128 |
| Cosmic | fishing casket 8/128 of caskets (caskets are very rare) |
| Chaos / Nature | the gem-table talisman roll (4/128 of a ~3/128 table hit): chaos underground only, nature on the surface only |
| Law | Troll Stronghold reward; Dunstan gives a spare |

## Verified training spots

| Spot | Centre (x, z) | Level | Notes | XP/hr | Verified |
|---|---|---|---|---|---|
| Air altar, Falador ruins | (2983, 3291) | 1 | Aubury teleport, mine 20 essence (bronze pickaxe), portal back, walk to ruins, enter, craft, exit, walk back. About 635 ticks per trip (teleport 6, mine 166, portal 9, Aubury to ruins + craft + exit ~240, walk back ~215); 27 essence ~44k XP/hr. Runecraft 17 -> 33 and Mining +4750 in a 10 min `air-runecraft` plan (3 crafts) | ~35k Runecraft (20 essence, computed from tick budget; one plan, not stats.ts) | 2026-10-16 conductor2w1 local |
| Earth altar, ruins (3305, 3470) | (3305, 3470) | 9 | Loop with a worn adamant pickaxe (wield Attack 31; it mines essence unchanged) and 26-27 essence. The talisman holds a slot (no tiaras), so 27 is the cap on the first trip; after the first craft the earth runes take a second slot, so later trips carry 26 (28 is impossible; banking the runes each trip costs ~20 ticks, not worth it). Phases, 0.4 s ticks: enter-mine (walk to Aubury + teleport) ~64 ticks, mine ~115-148 (measured: 4 ticks per essence at the floor, plus the landing walk 10-39 and 5 to the first essence), portal out ~6 (portal plus a dialog continue), craft-earth (Aubury to ruins, enter, craft, exit) ~69. enter-mine from the ruins is ~58 ticks walking to Aubury (a door at (3273, 3417) opens on the way) + ~6 teleport; from Varrock East bank ~34. About 270 ticks per trip for 26 essence, ~4,250 XP per trip. Needs an earth talisman. Plan `earth-runecraft-28`: Runecraft 34 -> 45 in 339 s (Mining +9,875); 45 -> 55 in 653 s (6 trips, Runecraft +25,512, Mining +19,625, ~140k/h). The 25-essence layout (pickaxe in inventory) was ~230 ticks, ~3,656 XP/trip, ~143k/h | ~140k Runecraft (653 s plan run, RC 45 -> 55; not stats.ts) | 2026-10-16 conductor2 local |
| Law altar with teleports, from Aubury, for the Laws | (3253, 3402) | 54 | Law talisman (Troll Stronghold), Magic 37, Rune Mysteries. `runecraft-loop` with `altar: law`, or the plan `body-runecraft`, which runs it while its Laws are short: Aubury, 25 essence, Falador Teleport, Falador East bank (pickaxe and Laws in, talisman and a Fire rune out), Port Sarim monk, ruins (2857, 3380), Varrock Teleport paid with a Law just bound, Varrock East bank. About 310 ticks (307 to 313 over six clean trips) and 5,937 XP a trip, +23 Laws. Costs 6 Air, 1 Water and 1 Fire rune a trip; no worn armour | 19.2 XP a tick (six trips; not stats.ts) | 2026-12-23 c5quest2 local |
| Body altar with teleports, from Wizard Cromperty | (2683, 3324) | 20 (air altar by the same loop below that) | Needs Magic 51, Plague City with the scroll read, Rune Mysteries. Plan `body-runecraft` (task `runecraft-loop`): Cromperty's Teleport, one click on the nearest rock for a full pack, Falador Teleport cast in the mine, 112 tiles to the Body ruins (3052, 3444), bind, Ardougne Teleport cast in the temple, 31 tiles to Cromperty with the runes dropped on the way. Rune pickaxe worn, pack of talisman + Law + Water + Air runes, so 24 essence. 177.6 ticks and 4,500 Runecraft XP a trip (16 trips, 173 to 184), plus 3,000 Mining and 2,725 Magic. A later run with a clean pack did 91 trips at 4,500 XP in 16,517 ticks (181.5 a trip; the whole plan run, bank included, 24.8 XP a tick, 100 ms ticks, 2026-12-22 conductor5). Costs 3 Law, 3 Water and 3 Air runes a trip. From level 1, two air trips (2,875 XP each) pass level 20 | 228k per 9,000 ticks (25.3 XP a tick, from the recordings; not stats.ts) | 2026-12-22 c5rune local |

### Tick budget of a trip

| Part | Earth on foot, as recorded (conductor4, 214 trips, adamant pickaxe, 25 essence) | Body with teleports (c5rune, 16 trips) | Shortest possible body trip |
|---|---|---|---|
| Landing in the mine to the first essence | 11.7 | 7.9 | 7.5 |
| Mining the rest | 96.5 (4 a piece) | 69.1 (3 a piece) | 69 |
| Full pack to out of the mine | 11.0 | 4.0 | 4 |
| Run to the ruins | 53.4 (3.0 standing, 11.5 one-tile) | 60.9 (4 standing, 1 one-tile) | 60.8 |
| Temple landing to the bind | 7.0 | 4.1 | 4 |
| Bind to out of the temple | 9.0 | 7.1 | 7 |
| Run back to the wizard and his teleport | 65.0 (10.2 standing, 14.6 one-tile) | 24.4 (6.6 standing, 2 one-tile) | 21 |
| **Ticks a trip** | **253.7** | **177.6** | **about 174** |
| **Runecraft XP a tick** | **16.0** | **25.3** | **25.9** |

The first two columns are measured; the last is computed from the shortest routes (`sdk/collision-data.json`) and the script delays. The run to the ruins is the played one on the shortest way, 116 tiles from (2963, 3377), at two tiles every tick: 60 to 62 ticks by the landing tile. A fence corner at (2988, 3427) makes one diagonal there two steps, so a recording shows a tick of one tile that is none. 34 trips on it took 5,966 ticks (175.5 a trip), against 5,979 and 5,983 on the way before. [v 2026-12-23 tripnew, tripold local] What is left is mostly Cromperty walking about. From the same save, six trips of `earth-runecraft-28` with 26 essence took 250 to 296 ticks (mean 272.7, 15.5 XP a tick). [v 2026-12-22 c5rune local]

- Mining the essence is the floor of any loop: 3 ticks a piece with a rune pickaxe, about 40% of the trip. The pickaxe's 2 ticks become 3 because the script gives the ore on the tick the action clock comes due and sets the clock again (now + 2) only a tick later. No item action shortens that: each one sets the same clock at least as far ahead (log cutting now + 2, food now + 3), and a bullroarer refuses a second swing within 8 ticks. [s skill_mining/scripts/mining.rs2] 24 essence at 3 ticks a piece measured. [v 2026-12-22 c5time5 local]
- On a full pack the next swing opens an "inventory is too full" box; casting on the tick the pack fills avoids closing it. [v 2026-12-22 c5rune local]
- Cromperty walks up to 4 tiles about his spawn. The mine comes 5 ticks after the tick the bot reaches him. The server follows him as he walks, but drops the click where it finds no way to him ("I can't reach that!", as on the tiles beside his open door), and his door can shut again while the bot runs. `runecraft-loop` clicks again on that message or a standstill, opens the door when he is cut off, and aims the run again when he has walked 2 tiles off: Ardougne landing to mine went from a mean of 24.4 ticks (40 trips, worst 41) to 23.2 (42 trips, worst 28), and 23.0 over 9 trips at 400 ms with a 216 ms round trip. [v 2026-12-23 simplify1, esscast1 local]
- Keep spare gear out of the pack. `body-runecraft` wears the rune pickaxe, which left the Mithril scimitar it replaced in the pack for the whole run: 23 essence and 4,312.5 XP a trip instead of 24 and 4,500. 107 body trips took 18,871 ticks (176.4 a trip, 24.4 Runecraft XP a tick; 100 ms ticks). The whole plan run, two air trips and bank included, took 19,267 ticks and gave Runecraft 1 -> 88 (+466,937), Magic +298,550 and Mining 96 -> 99 (+313,125). With the teleport to Ardougne before it, 329 Law runes were spent. 5 Tuna and coins in the pack cost more: 18 essence and 3,375 XP a trip over 22 trips, against 4,500 clean. The plan banks only when a talisman, rune or the pickaxe is short, so bank every spare item (food, coins, a Staff of fire) before starting it. [v 2026-12-22 conductor5 local]
- The plan has no end-of-runes phase: it stops as `failed`, "bank holds 0 Law rune" (or Water), which is not a fault. One more trip needs only the Falador Teleport (1 Law, 1 Water, 3 Air), walking from the temple to the bank instead of casting back: a one-off draft did it for 4,500 XP in 248 ticks, banking included. [v 2026-12-22 conductor5 local]
- Runecraft 88 -> 99 (+531,938 XP) took about 27,200 ticks at 100 ms, rune supply trips and two knight coin runs included. [v 2026-12-22 conductor5 local]
- The pack is full on the long run, so the free item actions in [walking](../../learnings/walking.md) (fletching, herbs) do not fit this loop. [v 2026-12-22 c5rune local]
- Runes for 1 to 99: about 670 of each. At the Magic Guild 670 Law cost about 111k gp in one visit and 72k in two with a full restock between (1% of the base price more per rune bought, up to six times it); 670 Water and 670 Air about 11k each. [server data, unverified in game 2026-12-22]
- One Magic Guild visit bought 360 Law, 330 Water and 305 Air runes for 46,293 gp. [v 2026-12-21 conductor5 local] A day later about 339 Law cost about 44,000 gp over four visits, and 328 Water with 290 Air about 6,000 gp ([Magic Guild prices](magic.md#magic-guild)). [v 2026-12-22 conductor5 local]

The air altar loop also fits a first trip: one 25-essence air trip took Runecraft 1 -> 9+ (+3,125 XP; craft phase ~87 s including the Falador walk). [v 2026-10-16 conductor2 local]

Earth talisman source: one 172 s combat hunt on "Man" in Varrock (area (3238, 3404) radius 14, near Aubury and the Varrock East bank) dropped one; a single sample consistent with the 2/128 table above. [v 2026-10-16 conductor2 local]

A 200-kill Man hunt at (3238, 3404) dropped the Earth talisman (id 1440) 3 times, again consistent with 2/128 (`server/content/scripts/drop tables/scripts/man.rs2`; farmer and rogue tables drop it too), but picked up none: the pack was full (see [combat](../../learnings/combat.md#looting-ground-items)). [v 2026-12-21 conductor4 local]

Body talisman source: a `combat` hunt on Guards in East Ardougne market (area (2659, 3308) radius 26) dropped one in 65 kills, about 1,500 ticks; a single sample against the 3/128 above. [v 2026-12-21 conductor5 local]

Air runecrafting from Aubury's essence with an Air talisman: Runecraft 20 -> 69 (+123,125 XP) with Mining 35 -> 70 riding along in 81 min, ~96k Runecraft XP/h at the 200 ms tick (draft `air-runecraft` plan). Earth is ~3x faster (292k/h, `earth-runecraft-28`), and body with teleports faster again. [v 2026-12-21 conductor4 local]
