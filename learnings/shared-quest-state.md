# What other players hold, take or change on the quests

A quest step often works on something the server has one of. The table says what it does while another player is at it.
Respawn times are the scripts'; they shrink as players log in (x0.75 at 1,000). Read in `server/content/scripts/quests/`
of this repo; a row without a run's tag has not been met in the game. How plans wait: `lone` in `conductor/docs/plans.md`.

- The client marks an NPC `inCombat` while it merely faces a player who talks to it (Sir Mordred). Attack it: the server
  refuses only within 8 ticks of another's hit ("Someone else is fighting that."), and none of the bosses below stands in a multi-combat area.
- The kill goes to who did most damage (`npc_findhero`), unless the row says otherwise.
- Talk is never refused because an NPC talks to somebody else, and a dialog goes on after its NPC is gone.

| Quest | What | While another player has it | Source |
|---|---|---|---|
| Lost City | Tree Spirit | The chop raises none while one stands within 6 tiles, and says so; an idle spirit then attacks the chopper. Whoever kills it is past it. After the quest the chop never raises one | `quest_zanaris.rs2:44`, `tree_spirit.rs2:3` |
| Merlin's Crystal | Sir Mordred | The death scene goes to his last attacker, and he is healed, not killed | `sir_mordred.rs2:8` |
| Merlin's Crystal | the crystal | Gone for 50 ticks after another player shatters it | `quest_arthur.rs2:256` |
| Holy Grail | Black Knight Titan | Back 10 ticks after his death; the last hit must be with Excalibur | `black_knight_titan.rs2:11` |
| Taverley dungeon | Jailer | Back after 100 ticks; his key is the killer's alone for the first 100 | |
| Fight Arena | Jeremy in his cell | Gone for about 100 ticks once let out: the keys then do nothing | `jeremy_servil.rs2` |
| Fight Arena | the beasts | A release while one fights adds another of its own. One whose player left goes back into its cage, until Jeremy is talked to | `quest_arena.rs2` `arena_release_scorp` |
| Fight Arena | General Khazard | Killed by another player he says nothing after the Scorpion: the stage has moved on all the same | `khazard_scorpion.rs2:17` |
| Jungle Potion | herb patches | A searched one has no Search for 100 ticks; two or three of each stand close | `quest_junglepotion.rs2` |
| Restless Ghost | the coffin | Stays open 300 ticks, with no Open option; Search calls the ghost as Open does | `quest_priest.rs2:7` |
| Plague City | the sewer pipe | "The pipe is being used" for 6 ticks | `sewerpipe.rs2` |
| Waterfall Quest | the rock across the river | Roped for 8 ticks, with no option | `quest_waterfall.rs2:235` |
| Elemental Workshop | levers | No option for 3 ticks after a pull; water and bellows are each player's own | |
| Knight's Sword | blurite rocks | Four in the dungeon, back after about 60 to 80 ticks | |
| Nature Spirit | the bloom on the logs | Lasts 25 ticks and anybody can pick it. A fungus picked before one's own cast does not count for the quest. A lost one: Filliman gives another scroll ("Could I have another bloom scroll please?"). Cast with every log in bloom, nothing grows | `quest_druidspirit.rs2:196`, `:388` |
| Nature Spirit | Ghasts | One made visible is its player's; the kill counts for who dealt the last hit and most damage | `ghast.rs2:86` |
| Troll Stronghold | Dad | "Someone else is already fighting that." until he is beaten or his player leaves the arena, which heals him. Opening the arena's exit adds a second one for a player whose Dad is busy | `troll_champion.rs2:163`, `quest_troll.rs2:93` |
| Troll Stronghold | Twig and Berry | A failed theft wakes them: no Pickpocket until about 11 ticks after their fight; back 100 ticks after a death | `troll_stronghold_camp_guard.rs2` |
| Troll Stronghold | the cell doors | "The door is already unlocked." for 15 ticks after anybody's unlock | `quest_troll.rs2:262` |
