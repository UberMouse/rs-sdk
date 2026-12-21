# Witch's Potion

| Detail     | Info       |
|------------|------------|
| Difficulty | Novice     |
| Length     | Short      |
| Quest Points | 1       |

## Requirements

None.

## Items Needed

- Onion
- Burnt meat
- Eye of newt (3 gp from Betty's Magic Emporium in Port Sarim)
- Rat's tail (dropped by rats)

## Rewards

- 325 Magic XP

## Walkthrough

1. Speak to **Hetty** in her house in **Rimmington**. She offers to increase your magic power if you bring her four ingredients.
2. Collect the following:
   - **Eye of newt**: Purchase from **Betty's Magic Emporium** in Port Sarim for 3 gp.
   - **Onion**: Pick from the onion field near Rimmington or other fields.
   - **Burnt meat**: Cook meat on a fire or range until it burns. Raw meat is dropped by cows, chickens, and other animals.
   - **Rat's tail**: Kill a rat and pick up the tail drop.
3. Return all four ingredients to Hetty.
4. Hetty prepares the potion in her **cauldron**. Drink from the cauldron to complete the quest.

### Verified route

Run by `conductor/plans/witchs-potion.ts`: a fresh load of `lib:witchs-potion-start` to quest done in 110 s (Hetty 20 s, rat 24 s, onion 17 s, Betty 20 s, hand-in 28 s, cauldron 2 s). The save holds the burnt meat: at Cooking 1, four raw beef on the Rimmington range all came out cooked, so burning raw meat is too unreliable to plan around. A reliable source: cooking already **Cooked meat** on a range or fire always burns it (`cooking_burn_meat`, success chance 1/1, in `skill_cooking/configs/cooking_source/cooking_generic.dbrow`); the `cooking` task takes `food: 'Cooked meat'` for it. [v 2026-11-01 questw6 local]

- The promoted plan cooks a cow's Raw beef on the Rimmington range (2970, 3209), cooks the Cooked meat again (`cooking`, `food: 'Cooked meat'`) and fights with the bow. At Cooking 99 raw beef never burned, so the re-cook is what makes Burnt meat. A bow wielder's `combat` needs the Ranged requirement: `skill: 'Ranged'` + `weapon` + `ammo`; with Strength it fails "no combat style trains Strength". [v 2026-12-21 conductor4 local]
- Rat phase from inside Hetty's house (2968, 3204): `fight` failed "no free reachable Rat in the area"; the four rats 9-15 tiles away read UNREACHABLE (cause unverified, probably the house door or a fence). The 764-tick run started with the quest already started, so it did not cover start-then-rat from the house. [v 2026-12-21 conductor4 local]
- Burnt meat without a stock of it: cook a cow's Raw beef, then cook the Cooked meat again on a range: the `cooking_burn_meat` row (successchance 1/1) burns it every time. Cows stand at (2933, 3272) west of Rimmington; Ranged 99 account shot a rat in 422 ticks and a cow in 91, quest done 764 ticks from a copy of conductor4. [v 2026-12-21 conductor4w7 local]
- Hetty's start choices: "I am in search of a quest." then "Yes help me become one with my darker side." Varp `%hetty` goes 0 -> 1 on starting, 2 when the four ingredients are handed over, 3 after drinking. [v 2026-11-01 questw6 local]
- A rat drops a rat's tail only while the quest is started and none is held (`drop tables/scripts/rat.rs2`), so talk to Hetty before the kill. Rats around the start tile (2957, 3204) in Rimmington serve. [v 2026-11-01 questw6 local]
- An onion field lies within 14 tiles of (2951, 3250), north of Rimmington (`pick` with loc and item "Onion"). [v 2026-11-01 questw6 local]
- Betty (3012, 3259) sells an eye of newt for 3 gp; the `shop` task's `npc` is a plain name (`Betty`), not a regex. [v 2026-11-01 questw6 local]
- The cauldron loc is "Cauldron", option "Drink From". [v 2026-11-01 questw6 local]

## Key NPCs & Locations

| NPC / Location         | Where                                      |
|------------------------|---------------------------------------------|
| Hetty                  | House in Rimmington                          |
| Betty's Magic Emporium | Port Sarim                                  |
| Rats                   | Various locations; common in Lumbridge       |
| Onion field            | Near Rimmington                              |
