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

## Bot support (conductor)

- `slayer-master` task (`conductor/tasks/slayer-master.ts`): `assign` walks to the master, talks and takes a task; `check` activates the Enchanted gem ("How am I doing so far?"). Verified on Vannaka: first visit "Who are you?" -> "What's a slayer?" -> "Wow, can you teach me?" -> "Okay, great!" (the gem arrives in the pack); later visits "I need another assignment." -> "Okay, great!"; the dialog history carries the NPC lines, so the assignment is read from it. [v 2026-12-20 conductor4w3 local]
- The task is not visible to the client; `v.slayer` in a plan (`conductor/lib/slayer.ts`) is what the game last said: "Your new task is to kill N <Name>.", "We'll start you off hunting <Name>, you'll need to kill N of them.", the gem's "assigned to kill <name>; only N more to go", and "You've completed your task, return to a Slayer Master." (ends it).
- A master refuses a second task while one is unfinished ("You're still hunting something; come back when you've finished your task."): nothing cancels a task except Turael rerolling one that is not his kind.
- Vannaka's tasks without quests and with Slayer level 1 at combat ~50 include Bronze Dragons (Brimhaven), Ogres, Goblins, Hill Giants, Ice Giants/Warriors, Moss Giants, Kalphite, Green Dragons (Wilderness) and Earth Warriors (underground Wilderness only): many are far from Edgeville or unsafe, so a plan supports a chosen subset (`conductor/runs/conductor4w3/plans/slayer-vannaka.ts`).
