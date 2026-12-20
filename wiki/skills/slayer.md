# Slayer

A Slayer Master gives you a task: kill a number of one kind of monster. Each kill on your task gives Slayer XP equal to the monster's hitpoints (times this server's Slayer rate, 10x). Kills off task give none.

## Slayer Masters

Talk to a master for a task. Every master also sells Slayer equipment.

| Master | Location | Coordinates | Combat level needed |
|--------|----------|-------------|---------------------|
| Turael | Burthorpe | (2931, 3536) | None |
| Mazchna | Canifis | (3511, 3509) | None |
| Vannaka | Edgeville Dungeon | (3147, 9914) | None |
| Chaeldar | Zanaris | (3212, 9551) | 70 |
| Duradel | Shilo Village | (2869, 2982), upstairs | 100 |

- Start with Turael. If another master gives you something too hard, Turael can replace it with an easier task.
- Use the enchanted gem to check what you are hunting and how many are left.

## Monsters

Below the level you can attack, but every hit does 0 damage.

| Level | Monster | Bring |
|-------|---------|-------|
| 5 | Crawling hand | |
| 10 | Cave crawler | |
| 15 | Banshee | Earmuffs, worn |
| 20 | Rockslug | Bag of salt, used on it to finish it |
| 25 | Cockatrice | Mirror shield, worn |
| 30 | Pyrefiend | |
| 40 | Basilisk | Mirror shield, worn |
| 45 | Infernal mage | |
| 50 | Bloodveld | |
| 52 | Jelly | |
| 55 | Turoth | Leaf-bladed spear, broad arrows or Magic Dart (Slayer's staff) |
| 60 | Aberrant specter | Nose peg, worn |
| 70 | Kurask | Leaf-bladed spear, broad arrows or Magic Dart |
| 75 | Gargoyle | Rock hammer, used on it to finish it |
| 80 | Nechryael | |
| 85 | Abyssal demon | |

**Wear the protection.** Without it these monsters drain your stats heavily, and aberrant specters can kill a high-level player in seconds.

- The Slayer Tower is northwest of Canifis. The Fremennik Slayer Dungeon is near Rellekka.
- Scripts: match names exactly, e.g. `/^aberrant specter$/i` (this version spells it "specter").

## Verified training spots

| Spot | Centre (x, z) | Level | Notes | XP/hr | Verified |
|---|---|---|---|---|---|
| Scorpions, Dwarven Mine under Falador (Turael/Vannaka task) | (3045, 9779), radius 14 | combat 20+ (scorpions hunt combat 28 and under: `learnings/hazards.md`) | one 50-kill task, `combat` with train `lowest`/Defence at Defence 20, Block (Defensive) style, swordfish food; 50 kills in 280.6 s at 200 ms ticks gave Defence +86,000 (20 -> 64), Hitpoints +28,378 (59 -> 64), Slayer +8,500 (1 -> 31; 170 per kill). Not a rate to extrapolate: the task ends after 50 kills | per task: ~110k Slayer (local) | 2026-12-20 conductor4 local |
| Werewolves (Turael/Vannaka task), Canifis townsfolk (Morytania) | (3500, 3490), radius 22; bank (3512, 3480) | combat 60+, Att/Def 64+ | fight target `Man` / `Woman` (exact names; the untransformed citizen is level 24): on attack it turns into `Wolfman` (combat 88, 100 HP, att/def/str 70, slash), and only that form has the werewolf slayer category (`canifis.npc`), so `Wolfman` as a combat target finds nothing until one is transformed. The citizen transforms only when the attacker wears no Wolfbane dagger (`canafis_citizen.rs2`): never wear one for this task. About 26 swordfish per 5 kills at Att 64-77 / Def 64 mithril (25 kills ~ 130 swordfish); each Wolfman kill gave 1,000 Slayer XP (two fight runs of 327 s and 289 s: 6,000 and 4,000 Slayer XP, 23 swordfish each). A restock whenever fish < 5 carried the 25-kill task to the end with the `werewolves` draft (Drezel and Holy barrier phases, then `Man` near (3500, 3490)): Slayer 31 -> 50 (33,500 XP) per the runner's report. Restock before food hits zero (see `learnings/hazards.md`). Route from Vannaka: ladder (3097, 9867), Drezel and the Holy barrier (3440, 9889) into Morytania, then Canifis; the Slayer Tower plan's barrier phases pass from outside Morytania | ~1,000 Slayer XP per Wolfman kill (~5 kills per 26 swordfish) | 2026-12-20 conductor4 local |

## Bot support (conductor)

- `slayer-master` task (`conductor/tasks/slayer-master.ts`): `assign` walks to the master, talks and takes a task; `check` activates the Enchanted gem ("How am I doing so far?"). Verified on Vannaka: first visit "Who are you?" -> "What's a slayer?" -> "Wow, can you teach me?" -> "Okay, great!" (the gem arrives in the pack); later visits "I need another assignment." -> "Okay, great!"; the dialog history carries the NPC lines, so the assignment is read from it. [v 2026-12-20 conductor4w3 local]
- The task is not visible to the client; `v.slayer` in a plan (`conductor/lib/slayer.ts`) is what the game last said: "Your new task is to kill N <Name>.", "We'll start you off hunting <Name>, you'll need to kill N of them.", the gem's "assigned to kill <name>; only N more to go", and "You've completed your task, return to a Slayer Master." (ends it).
- A master refuses a second task while one is unfinished ("You're still hunting something; come back when you've finished your task."). **Turael's reroll** is the one escape (`slayer_master.rs2` slayer_master_assign, `slayer_task.rs2` has_turael_task): with a task left and the task NOT one of Turael's own kinds he says "...although it's a tougher assignment than I'd normally give... I guess I could give you a new assignment", offers "Yes, please." / "No, thanks.", and "Yes" rolls a Turael task (10-50 kills of the easy list below); a task of his own kind gets the plain refusal, and the rerolled task is of his kind, so it must be finished (no second reroll; Vannaka refuses until count 0). `slayer-master` with `{"master":"Turael","reroll":true}` takes it. [v 2026-12-20 conductor4w3 local: Vannaka's "Green Dragons" -> Turael "Yes, please." -> "kill 17 Spiders"]
- Turael's easy list (weights 6-8, amounts 15-50; spiders, dwarves 10-50): monkeys, spiders, dwarves, bats, bears, ghosts, Kalphite, dogs, goblins, wolves, skeletons, crawling hands (Slayer 5), banshees (15), werewolves (combat 60), rats, cows, birds (chickens), scorpions, zombies, cave crawlers (10). The first six-eight rows hit first: a LOWER weight is likelier and earlier rows win ties, so odds are not weight/total.
- Vannaka's table, assignable at combat 60-90 with no quest (weight, amount): blue dragons 7 (30-60, combat 65), fire giants 7 (65), hellhounds 7 (20-40, 75), ice giants 7 (20-40, 50), lesser demons 7 (60), moss giants 7 (40), trolls 7 (60), hill giants 7, ice warriors 7 (45), earth warriors 6 (20-40), bronze dragons 7 (10-20), Kalphite 7, green dragons 6 (20-40), ogres 7 (40), goblins 7, rockslugs 7 (Slayer 20), cockatrice 8 (25), pyrefiends 8 (30), basilisks 8 (40); with Priest in Peril: bloodveld 8 (Slayer 50), vampires 7 (10-20), banshees 6, werewolves 7, crawling hands 6, aberrant specters 8 (60), infernal mages 8 (45); jellies 8 (52) and turoth 8 (55, leaf-bladed spear) need Slayer. Effective odds at combat 75, Slayer 30, no quest: blue dragons 15%, fire giants 13%, hellhounds 11%, ice giants 10%, lesser demons 8%, moss giants 7%, rockslugs 6%, trolls 5%, earth warriors 5%; at combat 90, Slayer 60, quest done: bloodveld 13%, blue dragons 11%, turoth 11%, fire giants 10%, hellhounds 8%, ice giants 7%, lesser demons 6%. (`slayer_tasks.dbrow`, `slayer_master_tasks.dbrow`, `combat_req.enum`, `slayer_req.enum`; computed by walking the table with a 1/weight roll per row.) [v 2026-12-20 conductor4w3 content]
- Plans: `slayer-vannaka` (Vannaka, a Turael reroll for what it cannot fight) and `slayer-turael` (Turael's list), both on `conductor/lib/slayer-plan.ts`, which holds the spots. Fought: hill giants (Edgeville Dungeon), ice giants and ice warriors (Asgarnian Ice Dungeon, by its ladder: `learnings/walking.md`), moss giants (Varrock sewers), baby blue dragons and hellhounds (Taverley Dungeon; the dragons and hounds behind the Dusty-key gate), and Turael's goblins, cows, chickens, scorpions, dwarves, zombies, skeletons, giant rats, giant spiders, giant bats, ghosts, bears and white wolves. With Priest in Peril done: bloodveld, infernal mages and crawling hands in the Slayer Tower (the plan makes Drezel's barrier talk, stage 60 -> 61, which the quest tab does not show, passes the holy barrier, and leaves by the temple's east trapdoor; a barrier that stays shut sends the task down the reroll path; Drezel at stage 60 with no Wolfbane dagger anywhere (pack, bank, worn) hands out the dagger instead of the barrier talk, so a save generated at 60 needs one in the bank) [v 2026-12-20 conductor4w3 local: stage 60 -> talk -> Pass-through -> Tower -> east trapdoor -> Burthorpe]. Moss giants (Varrock sewers): 38 killed in 670 s, Slayer 50 -> 58 (22,800 Slayer XP, ~600 per kill) at Att 93 / Str 64 / Def 64 / HP 81, 12 swordfish [v 2026-12-20 conductor4 local]. Spot combat floors follow learnings/hazards.md (ice dungeon 60, Taverley bats and ghosts 51, Dwarven-mine scorpions and dwarves 65, white wolves 77; a task under its floor is rerolled or ends the plan), and a restock withdraws up to the spot's fish count in all. Melee training follows the plan's `train` policy: Attack to 99, then Strength, then Defence (or lowest-first). Werewolves (combat 75+; Canifis townsfolk, bank Canifis, 24 fish a trip and a restock below 12: a Wolfman costs ~5 fish a kill; the fight target is `Man`, which turns into the `Wolfman` the task counts when hit and only if no Wolfbane dagger is worn, which the plan never wields; same barrier phases as the Tower, via (3500,3490)) are fought from Morytania [v 2026-12-20 conductor4 local, measured by the main account's run: ~9 of 25 killed in ~14 min, Slayer 31 -> 42]. Gear tasks, bought once at the master's shop (default stock, Iron Man safe; the plan withdraws the price up to the piece's cost from the master's bank when the pack is short and the bank holds it, and takes a task whose buy or withdrawal failed, or whose wield level (Mirror shield Defence 20, Leaf-bladed spear Attack 50) is short, down the reroll path; the pack keeps Coins, the gear and the bot's own helm, shield and weapon through restocks; `regear-*` puts the kit back on once a task needs no such gear): banshees (Earmuffs 200 gp, Slayer 15, Tower ground floor, Canifis bank), rockslugs (Bag of salt 10 gp, 70 a time, `finisher`; Slayer 20), cockatrice and basilisks (Mirror shield **5000 gp**, Slayer 25 and 40), turoth and kurask (Leaf-bladed spear 31000 gp, two-handed, Slayer 55 and 70, the only weapon that hurts them), aberrant specters (Nose peg 200 gp, Slayer 60, Tower first floor), pyrefiends (30) and jellies (52) with no gear: the Fremennik Slayer Dungeon (cave (2797,3614) -> (2808,10002), a crossing of the world index; bank: Seers' Village, ~190 run ticks to the rockslugs). A task is only assigned at its Slayer level, so the plans meet each as the level rises; one whose gear the pack cannot pay for is rerolled (banshees, a Turael kind, cannot be). A blue dragon or hellhound task with no Dusty key runs the Jailer errand (Jail key, Velrak's cell, Velrak). Not fought (rerolled when Turael would take them back): lesser demons (the Taverley spawns at (2932,9797) stand in a cage melee cannot reach: "no free reachable Lesser demon" in 21 s; the Karamja volcano ones need a boat and have no bank among the plan's), fire giants (Waterfall Dungeon and Brimhaven have no walker route), trolls (Death Plateau, no walker route), earth warriors (underground Wilderness), green dragons (Wilderness), bronze dragons, ogres, Kalphite, the quest tasks. A task of Turael's own kind with no spot (monkeys, Kalphite, cave crawlers, dogs, banshees with under 200 coins in the pack and the bank) ends the plan: nothing replaces it. [v 2026-12-20 conductor4w3 local]
- Turael rerolls at Vannaka's plan, with the kill time and Slayer XP of the fight (Att 95 / Str 64 / Def 64): lesser demons -> 16 dwarves (96 s, Slayer +2,560), a reroll -> 16 bears (168 s, Slayer +4,000, 250 per bear), cows 21 and scorpions 50 also assigned (`slayer-check` gem line "kill lesser demons; 40 left" preceded the dwarves). Ice giants (Asgarnian Ice Dungeon, 22 kills) gave Slayer +2,800 in 100 s. After a killed run the plan has no task memory: the `slayer-check` phase needs the Enchanted gem in the pack, and the restock phase keeps it (`depositAllExcept` in `conductor/lib/slayer-plan.ts`). [v 2026-12-20 conductor4 local]
- A master's Slayer shop sells the Enchanted gem for 1 gp (`slayershop.inv` stock): bought at Vannaka, coins 5000 -> 4999, then the gem read the task. A master refuses a new assignment while one is unfinished ("Vannaka refuses a new task until the current one is finished") and the refusal does not name the task, so a bot with no gem and no task memory must buy a gem to learn it. [v 2026-12-20 conductor4w2 local]
