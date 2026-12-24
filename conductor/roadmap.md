# Roadmap: max the account

What is still open, in order. The conductor keeps **Now** and **Backlog** current and the retrospective proposes changes;
a finished item is deleted (git keeps it). Game knowledge goes to `learnings/` and `wiki/`.

## Now

**Target: max a fresh Iron Man on the public server (400 ms ticks) in under 290,525 ticks**, the hiscore record
(32h 16m 50s, read 2026-12-24); own aim under 252,000 (28 h). Best local run: **228,656 ticks** (c6fresh2); c6fresh1
took 252,610. The real run starts only on the person's word. How to run it: [`docs/real-run.md`](docs/real-run.md).
The route: `routes/ironman.ts`; what each leg takes: [`docs/route-342k.md`](docs/route-342k.md).

Next, in order: make the route safe among other players, then faster. The public test run lost 28,900 ticks of play by
12-23 22:50Z, mostly to bare shop shelves, other players at shared spots and the server's distance (3-tick beats pay most;
`.durable-state/reports/waste-hunt.md`, `.durable-state/reports/retro-25.md`).

1. **Play Slayer at the public server's distance** (a hellhound and a Turoth task through the delay relay). The flick,
   some 59,000 fight ticks, has never been measured there; one lost swing in ten would cost about 5,000 (guessed).
2. **Wait between kills** at spots where loot is taken: about 4,400 ticks in c6fresh2 (`tasks/combat/loot.ts`
   `waitsForDrops`; Lesser demons, with nothing to take, pay the free 5.7 ticks).
3. **Incredible Reflexes as a third flicked prayer**: 1,300 to 1,500 ticks. `THIRD_PRAYER = false` in
   `lib/slayer/rules.ts`: the flick leaves the bot without a target for a tick and the plan reads that as the fight's end.
4. **Slayer spot faults** (`.durable-state/reports/fight-split.md`): White wolves' radius 22 misses a spawn and Wolf and
   Big Wolf are not targets (up to 700); Attack potions stay banked with no Strength dose due (300 to 600); Greater demons
   draw wild dogs.
5. **Name what was left on the ground**: total the `[loot-skip]` lines by item in the run's RESULT and the leg table.

Route facts that stop a plan: Shield of Arrav, Hero's Quest, Throne of Miscellania and Legends' Quest each need two
players (one per gang); Ned won't help with Prince Ali Rescue while hired for Dragon Slayer; starting Biohazard before
Plague City's dig blocks Plague City. [from the server scripts, unverified in game]

Iron Man (`server/engine/src/engine/entity/Ironman.ts`): eligibility is lost silently and for good on a trade or staked
duel, the Grand Exchange, picking up another player's drop (own drops, own-kill loot and world spawns are safe), burning
another player's logs, buying an item a shop does not stock by default, saving more than 1,000 gp in all on overstocked
items, or over 10k PvP XP. Check `/api/ironman?player=<name>` after a goal.

## Backlog

Safety first.

- **An Iron Man can take another player's drop** at a shared spot: a non-ammo drop first seen beside the bot's fight counts
  as its own even with players in view (`tasks/combat/loot.ts` `ownedItem`).
- **Watchdog `danger` is mostly silent** for ended phases, and a plain task run has no watchdog (`lib/danger-watch.ts`).
- **A walk's hazard is only logged** (`actions/walk/hops.ts`): add an opt-in `WalkOptions` gate (the Falador mine stairs'
  scorpions) and let the shop task use it.
- **A restarted route walks to a bank before any prep**, from the storeroom or the Taverley dragon room with nothing
  flicked, instead of teleporting (`lib/route-bank.ts`).
- **The hand-run `bank` of a runner drops a plan's keep items** (teleport runes): say so in `.claude/agents/task-runner.md`.
- **No route leg chops the 2 Willow logs** `eadgars-ruse` needs; it relies on what earlier legs leave banked.
- **A route leg names its method**: one table of skill, method, XP a tick and source; the route test fails when a listed
  method beats a leg's with no written reason.
- **Idle waits, estimates from a 2026-12-22 run and not rechecked**: Merlin's beehive (510 ticks, a failed bucket use),
  the beggar's door (262), the Karamja ferry (477).
- **A route ledger**: each leg declares what it uses and yields (measured), and the route test walks a fresh account and
  fails on a balance below zero or an item with no earlier source.

Faults that change how a plan behaves:

- `tasks/agility.ts` passes `keepOnSuccess: true`: a successful eat does not clear the fail count, so three failed eats
  apart end the run "in a row".
- `plans/willow-burn.ts` and `plans/oak-draynor-drop.ts` count an axe with `v.inv`, so a wielded axe reads as none.
- The lite runner sends an empty screenshot (`server/webclient/src/lite/runner.ts`), which the gateway drops, so a
  task that did not end done waits 10 s.
- The under-attack guard and the stalled-fight ending share the code `attacked` (`lib/interrupts.ts`).

System changes, decided with the user and not started on the conductor's own:

- A task can raise a decision to the agent above mid-run (a question with options) instead of failing.
- The step tick budget: raise the default to a generous backstop and delete `stepTicksLeft` and `reserveTicks`, so a walk
  falls back to its own cap. Legitimate steps keep hitting it.
- Plan migration: coordinates that are 1 to 3 tiles off a named place's stand (check in game before moving), plan
  parameters, level-band stages.
- Quest requirements (skills, quests, items) declared once and checked from `lib/quests.ts`.
- Recordings and integration-test leftovers (`runs/it*`, `it*` accounts) are never cleaned up.
- Save library: per-task saves of failure branches (full pack, no tool), and a content version, so a repack does not
  silently change what a save means.
- A script that lists upstream changes to `sdk/actions.ts` since each op's "Ported from" commit.

The gaps of the world index are in [`docs/world-index.md`](docs/world-index.md).

## Max route

One row per skill: what the route does now and what a run measured. Ticks are of c6fresh2 (228,656, local, 2026-12-23)
unless said otherwise; 9,000 ticks are an hour. Update a row when a method changes or a measurement lands.

| Skill | Route | Measured | Open |
| --- | --- | --- | --- |
| Thieving | knights of Ardougne (`knights-99`, `opening-coins`) | knights-99 2,399 ticks (worker runs 2,296 to 2,479); 17.3 coins a tick | - |
| Agility | gnome course, then the Wilderness course (`agility-99`) | 7,002 ticks; 195 XP a tick on the Wilderness laps | - |
| Woodcutting | willows with Firemaking, then yews (`fm-wc-99`, `yew-alch`) | fm-wc-99 5,666 ticks | - |
| Firemaking | with Woodcutting | as above | - |
| Fletching | arrows to 70, then yew longbows alched | yew-alch 7,118 ticks, about 10 ticks a log; 41.5 ticks a bow | - |
| Mining | essence with Runecraft, iron with Smithing | no leg of its own | - |
| Smithing | superheat and platebodies (`magic-smithing-99`) | 6,332 ticks | - |
| Magic | blasts, Magic 1 -> 66, then superheat and alching | magic-to-66 2,812 ticks (c6fresh1) | bare rune shelves |
| Fishing | 3-tick fly and harpoon (`fly-85`, `harpoon-99`) | 3,988 and 4,384 ticks (c6fresh1) | beats at the public distance |
| Cooking | with Fishing | as above | - |
| Crafting | Shade temple (`mortton-temple`); Entrana glass as fallback | 96 XP a tick (temple), 64.7 (glass) | - |
| Herblore | goutweed, Eadgar's Ruse, Slayer's herbs | 23 to 25 ticks a goutweed (herblore-to-slayer); herblore-to-slayer 13,249 and herblore-99 5,230 ticks; 58.6 XP a tick | herbs left on the ground |
| Runecraft | body altar with teleports (`body-runecraft-99`) | 41,199 ticks, 176 a trip, 4,500 XP a trip | about 174 a trip is the floor |
| Attack / Strength / Defence | Waterfall Quest, then Slayer | no leg of its own | - |
| Slayer | Chaeldar (`slayer-99`) | 67,865 ticks, 14.7 XP a tick | Now 1 to 4 |
| Hitpoints | with Slayer | no leg of its own | - |
| Prayer | Bone Yard and ghasts | yard 13,372 ticks, 28.5 XP a tick | - |
| Ranged | ghasts (`ghast-ranged`) | 9,125 ticks, 108 XP a tick | - |

The XP curve: 99 is 998,458 XP (`lib/xp.ts`), rates are 25x and 10x for Slayer; the route stops
at another rate (`lib/xp-rate.ts`).

## Experiments

One line each: hypothesis, variants, metric. Delete one once it is answered and the answer has a home.

- Watch one rival's Slayer pace: the record may be faster than us there by up to 8,700 ticks
  (`.durable-state/reports/rival-study.md`; needs the person's word).
- Alch Slayer's drops on the run; superheat each iron ore at the rocks (`docs/route-joint.md`, Not run).

## Review follow-ups

Review findings deferred because the fix is outside the reviewed change.

- Quest facts: a talk that moves neither the stage nor a flag has no entry, so a lost-city rehearsal sticks at Shamus;
  an item source from a proc parameter or struct is missed with no `notRead`; an alternative answer that is not the last
  one is not listed (`wiki/world/quest-facts`, `rehearse/`).
- No integration test of `approach` on a live door.
- The Mordred case of the combat itest leaves its bot beside a respawning Sir Mordred: the harness needs a teardown that
  moves or logs out a fixture bot.
- The travel itest "enters the Wilderness only with wilderness: true" can flake: its 10 HP save is attacked.
- A walk through a quest-stage gate above the quest's completion value ends a bare `no-path` that does not name the gate.
- Duplicates to merge: pickup and fletching's `attacked` step (into `lib/interrupts.ts`), the station helpers of crafting
  and smithing, `clean` in `actions/gate.ts` and `actions/climb.ts`, the XP table in `tools/lib/saves.ts` (use `lib/xp.ts`),
  `GATE_STAND_TOLERANCE` in `tasks/travel.ts`, shop's own `at` shape.
- `Counter` has no read method; tasks read with `add(0)`.
- `learnings/banking.md` lacks the stand tiles of `lib/banks.ts`.
- World index, crossings not derived (`wiki/world/areas.ts` and `wiki/world/README.md` point here): the side-effect
  gates that give no edge (Dwarf Cannon cave `mcannon_cave.rs2:10`, Regicide pit traps `quest_regicide.rs2:239`, desert
  mine cart `quest_desertrescue.rs2:832`, Underground Pass pipes `upass_pipe4`/`upass_pipe6`); the desert camp mine
  doors' teleport (`quest_desertrescue.rs2:439`); Holgart's boat (`holgart_ardougne.rs2:105`); the Underground Pass
  spear traps and bridges (`upass_obstacles.rs2:150`, `:368`); the Kharazi jungle cuts (`jungle_tree.rs2:141`, `:149`);
  the Baxtorian Falls rocks (`quest_waterfall.rs2:222`, `:254`) and Underground Pass guide rope (`upass_bridge.rs2:38`);
  the Hazeel sewer raft (`quest_hazeelcult.rs2:38`); the Regicide dense forest (`quest_regicide.rs2:462`). Also:
  `distance.ts` `nearestSinks` ignores use gates (`gates.ts` `USE_GATES`); random landings are priced by chance only on
  method legs (`model/legs.ts`); a new unreached site should fail `bun wiki/world/build.ts --check`.

## Retrospective baselines

The last recorded `failure-patterns.ts` code sites (retrospective #17, 2026-12-22): settle/flee phases 41, under-attack
opt-ins 17, dialog-history predicates 79, plans with supply warnings 30 (52 warnings). The next retrospective compares
with these and writes its own here.
