# Eadgar's Ruse

Status: done by `conductor/plans/eadgars-ruse.ts`, 2,507 ticks from `lib:eadgar-route-start`, lowest HP 69. [v 2026-12-22 c5quest3 local] An earlier version (commit acb1f027b) completed it on conductor5: about 4,300 ticks over two runs (errands included), lowest HP 86 of 99; +276,937 Herblore (47 to 81), the 275,000 reward plus the plan's own brewing. [v 2026-12-22 conductor5 local] Requirements (Herblore 31, Death Plateau and Troll Stronghold done) and reward are in the [README](README.md) row.

## Start save

`lib:eadgars-ruse-start`: Burthorpe (2897,3531); Att/Str/Def/HP 85, Prayer 99, Agility 30, Herblore 31; rune kit and climbing boots; varps 80=3 (Druidic Ritual stage 3), 314=80, 315=201326600, 317=50, 318=63 (bit 0 of 318 is troll_freed_eadgar). Pack: Drunk parrot, 2 Logs, Tinderbox, Pestle and mortar, Unfinished potion (Ranarr, id 99), 5 Raw chicken, 10 Grain, 6 Swordfish. Six swordfish without Protect from Missiles is too little food (questw6 used up the same six and more on the ridge alone). [v 2026-10-31 questw2 local]

- The promoted [Troll Stronghold](troll-stronghold.md) plan frees only Godric (varp 318 = 62); an account that ran it must free Eadgar first. [v 2026-10-31 questw2 local]

## Route facts

- The safe way to Eadgar's cave goes through the Stronghold: secret path, rocks (2887,3661), Secret Door (2827,3645), then the cave entrance (2893,3671). No Thrower Troll reaches any of it, so no Protect from Missiles and no altar trip. The ridge notes below are only for the old way. [v 2026-12-22 c5quest3 local]
- A walk onto the storeroom door's tile from the east opens it and spends the key before the journal shows it. A bot just through the door (2869,10084) cannot be walked by the goutweed task, whose collision data reads the shut door as open: walk to (2865,10088) first. [v 2026-12-22 c5quest3 local]

- Sanfew (2897,3426) is upstairs (L1): talk needs `at {x:2897,z:3426,level:1}` (without it "no reachable Sanfew"). Choices 'more work' then "I'll do it" start the quest. After him any outdoor `at` must give `level: 0`, else "No path ... path ends 241 tiles away". [v 2026-11-01 questw6 local]
- Route to the cave that works: Burthorpe, hut (2825,3555), stile, secret path, rocks (2857,3612), then on to the cave entrance with Protect from Missiles on over the ridge north of the pass (2889-2891,3697-3698). [v 2026-12-22 conductor5 local]
- The walker's route from Taverley north (and to the cave entrance (2892,3672)) takes the Death Plateau path east along z 3604 past the Thrower Trolls (2851-2878,3598-3601), about 45 hp, and uses death_climbingrocks (2880,3594); questw6 ate a swordfish at 48/85 at (2880,3597) there. The route that avoids it: Burthorpe, hut, stile, secret path, rocks (2857,3612). [v 2026-11-01 questw6 local]
- From the rocks the walker goes (2859,3626), (2878,3623), the pass cave (2903,3644) to (2906,10036), out at (2908,3654), rocks (2910,3687), shortcut rocks (2885,3684), thistle plateau (2891,3676); the pass exit to the plateau took 41 s. [v 2026-10-31 questw2 local]
- Hazard on that last leg: Thrower Trolls at (2886-2902,3696-3700) and Mountain Trolls at (2904-2909,3641-3642); see [hazards](../../learnings/hazards.md). The pass exit to the plateau cost about 17 hp without prayer; with Protect from Missiles on it cost 0 hp and 20 prayer points (99 to 79). [v 2026-10-31 questw2 local]
- Secret Door at (2827,3647): with troll_quest = 50 it opens straight into the Stronghold prison at (2823,10050) L0. [v 2026-10-31 questw2 local]
- The walker climbs the Stronghold's "Stone Staircase" stairs itself: a `travel` with `level` goes from the Secret Door side to the kitchen (2844,10056) L1 and from the kitchen down to the storeroom door (2870,10085) L0. It does not open the Prison Door (below). [v 2026-12-22 conductor5 local]
- Eadgar's cave entrance (2892,3672) needs troll_freed_eadgar (bit 0 of varp 318); without it the entrance lands on level 0. Free Eadgar with Berry's Cell key 2 at cell (2832,10082). With it, the entrance teleports to (2893,10074) L2 and "Cave Exit" returns to (2893,3671); the walker has no connector for either. [server data, unverified in game 2026-11-01] (quest_troll.rs2:129-135, quest_eadgar scripts)

## Stronghold layout (scripts, unverified in game)

- Stone Staircase Climb-up at (2852,10061) L0, (2842,10051) L1, (2852,10106) L0, (2842,10108) L1; Climb-down at (2852,10061) L1, (2843,10051) L2, (2852,10107) L1, (2843,10108) L2.
- Cave exit (2892,10072) L2; Eadgar (2890,10086) L2.
- Kitchen with Burntmeat (2844,10057) L1, beside the (2852,10061) stairs; kitchen drawers (2852,10049) and (2854,10049) L1.
- Storeroom door (2869,10085) L0; Goutweed crates (2856,10074) and (2857,10074) L0; sleeping guard (2857,10075); Rack (2828,10096) L0.
- After the Storeroom Door is unlocked the quest journal reads "I should sneak in and get some goutweed", not "unlocked the storeroom"; do not gate on the latter text. [v 2026-12-22 conductor4 local]
- The wheat field (x 2641-2655, z 3342-3352) is unreachable from the east at x 2656: enter through the farm door or walk to (2649,3347). The hut-yard chickens (2814-2820, 3560-3562) are reachable only through the back door (2820,3557). [v 2026-12-22 conductor4 local]
- troll_quest >= 30 lets the prison door (2848,10107) L1 open with its Unlock op; the walker does not open it (see [Troll Stronghold](troll-stronghold.md)).

## Quest mechanics

The stage order below completed the quest in game [v 2026-12-22 conductor5 local]; the "cannot" and "only" limits are read from the scripts and untested.

- Tegid (2913,3417) hands out the Dirty robe only at stage 70.
- The potion needs Herblore 31 and the Ranarr unfinished potion; the thistle dries only on a fire, not a range; mixing works only at stage 80.
- The parrot cannot be re-caught after stage 50.
- Taking goutweed knocks the player out (0-6 damage) and teleports them to (2865,10088) L0 inside the storeroom; the door (2869,10085) lets you out when you stand on its tile.
- The quest makes about 8 trips between the cave plateau and the Stronghold (at least 4-5 cave trips).
- Stage order: Sanfew; Eadgar choice 1 "I need to find some goutweed"; Burntmeat; Eadgar twice (needs_parrot, then the plan with the Drunk parrot); use the Drunk parrot on the Rack (2828,10096) L0; Eadgar (logs, 5 raw chicken, 10 grain); Tegid choice "Sanfew won't be happy" (robe at stage 70); Eadgar with the robe (80); Troll thistle (NPC "Thistle", op Pick, spawns about x 2883-2902, z 3670-3686) dried on a Fire, ground with Pestle and mortar, mixed with the Ranarr unfinished potion into "Troll potion"; Eadgar; Search the Rack for the parrot; Eadgar gives the Fake man; Burntmeat takes it and gives Burnt meat; Kitchen Drawers Open then Search (op2) gives the Storeroom key; Storeroom Door (2869,10085); Goutweed Crate Search (knock-out); Sanfew completes. (server/content/scripts/quests/quest_eadgar/scripts/*.rs2, areas/area_taverly/scripts/sanfew.rs2)
