# Roadmap: max the account

The conductor's long-range plan. The conductor keeps **Now** and **Backlog** current; the
retrospective agent proposes changes; knowledge (where things are, how they work) lives in
`learnings/` and `wiki/`, not here. Progress numbers come from `bun conductor/tools/progress.ts`.

Goal: 99 in all 20 skills (total level 1980; Slayer joined with rev 291) on the local server (members world, 25× XP, Slayer 10×: `server/engine/src/util/WorldConfig.ts:103-104`).

## Now

**Retro #9 (2026-12-21 08:50Z; window 07:57-08:50Z, 28 journal entries, 13 runs):** total 1837/1980, 80.9% of max XP. Done since #8: Ranged 99 (~1.38M/h at 90-99, 750 Iron arrows), QP 33, Jungle Potion (+19.7k Herblore, 3 min). Landed: L1 lint, L2 telemetry, plan-coverage lint, multi-prayer flick, server instances, magic-guild-natures, refactor r3. **Left to 99 (XP): Prayer 512k, Smithing 551k, Slayer 846k, Herblore 922k, Magic 975k (~3.8M).**
**Ordered route to max from here (bot wall-clock; the bot is the only serial resource, authors work ahead on the next row):**
 1. **Coins ~55k, not 100k** (`coins-84k` in flight; retarget): natures ~36k (1,765 casts x 20 gp at the Guild if Smithing-bound; the superheat experiment below sets the count) + Herblore secondaries ~15k + slack. Dragon Slayer (12k) is dropped: the prayer-99 A/B arm A (Dragon longsword + Protect flick, no shield) won at ~239k/h and arm C (needs the anti-dragon shield) was never needed. Ranged arrows are done.
 2. **Superheat block** (Smithing 87 -> 99 + Magic 45 -> 99, ~1.2 h est.): Magic 45 -> 66 first by `blast-giants` (author measured 1,145 ticks, 85 death runes used; no deaths), then `magic-guild-natures` (landed 5e1f183b3, 4x205 per visit at 20 gp) and superheat iron at Varrock East (1,325 Magic/cast verified). Gate: the per-cast experiment below (Smithing per cast 312 or 625-937 sets 700 vs 1,770 casts).
 3. **Prayer 88 -> 99: `prayer-99` arm A, ~239k/h = ~2.1 h** (318 kills/h, 0 food; respawnWait 150; Dragon longsword kit). The A/B is in review; promote, then run. Slayer-bone Prayer is unmeasured, so do not wait on it.
 4. **Herblore 61 -> 99 (922k)**, ~5-6 h without Eadgar (140 herbs/h measured vs 247 modelled; 160k/h modelled with bought secondaries). If Eadgar's Ruse lands (+275k, saves ~2 h) run it first.
 5. **Slayer 71 -> 99 unattended, ~5.8 h at 146k/h** (846k) as the tail: nothing rides on it now (melee all 99), so it needs no author and the watchdog suffices. First digest below ~100k/h: stop and fix. Order of 4 vs 5 does not change the total; unattended last keeps the bot busy while authors finish Herblore.
 Est. total ~14-16 h wall: Slayer ~6, Herblore ~5-6, Prayer ~2, superheat ~1.3, coins ~0.5. **Author now, while the bot runs rows 1-2:** Eadgar's Ruse (partial, load-stopped), the Edgeville herb loop measurement, and a chaeldar plan lint pass.
**Retro #9 actions:** (a) quest-sweep3a Witch's Potion: save-assumed plan, see Backlog (1). (b) 3 sandboxed worktree agents could not ff-merge; the conductor landed them (Backlog (2)). (c) Setup ledger since #8: 2 new rows (conductor 1, runner 1), 0 user catches (was 4); L1/L2/coverage checks landed. Real misses not in the ledger yet: ranged-dragons failed 10x on "no prayer points left", witchs-potion's 5 runs.

**Retro #8 (2026-12-21):** (a) Stops: every runner command uses wall-clock `--until minutes:N` (journal: 15+ runs); a VM suspend fired one early and lost an hour. Use `ticks:` (game ticks) for budgets: `ticks:<minutes*300>` at 200 ms ticks; a suspend pauses the server too. Edit `.claude/agents/task-runner.md` lines 34/274-287 and `.claude/skills/conductor/SKILL.md:40` (conductor to apply). (b) Resume ranged-dragons-flick (works, ~1.2M/h; fix the coins preflight and the 558-of-1000 partial arrow buy first). (c) Setup ledger: 12 real misses, user 4, skeptic 4, runner 2, conductor 2; 3 L1 rules still pending, 2 rows with no check (see Backlog).

conductor4, a fresh **Iron Man** account started 2026-12-20 on upstream rev 291 (local, members, 25x XP, Slayer 10x).
conductor3's §Now (2026-10-23 to 11-01, the run that measured most of §Max route) is in git:
`git show ad6d60760:conductor/roadmap.md`. This run **executes** §Max route with the measured promoted plans and
explores only the gaps: Slayer (new), Runecraft, the Herblore loop, Magic/Smithing by Watchtower + superheat.

**Status 2026-12-20 13:10 (retro #4): total 1279/1980, 43.9% of max XP.** Done since retro #3: Slayer 1 -> 60 (`slayer-vannaka`, Attack 95,
HP 82 riding along), Fletching 40 -> 99 (`fletch-99`, ~45 min), Crafting 80 (`crafting80`, 28 min). Left (XP to 99): Strength 908k, Defence 909k,
Prayer 918k, Slayer 931k, Magic 977k, Mining 990k, Smithing / Herblore / Runecraft / Ranged ~998k, HP 671k, Crafting 721k, Attack 189k.

**Status 2026-12-20 15:55 (retro #5): total 1426/1980, 49.2% of max XP.** Since retro #4: Slayer 60 -> 64 (two script faults, one death), Runecraft 1 -> 69
(air altar, no Earth talisman), Strength 74 -> 88 and HP 89 from the fights. **Re-ordered by wall-clock to max** (the bot is the only serial resource; author
and review time is parallel, so never leave it idle while an author is in flight):
A. **Runecraft 69 -> 99 on the earth altar (in flight)**: the runner re-hunts the talisman with free slots, then runs `earth-runecraft` (28 essence,
   292k/h measured on a worker). The air run's 91k/h is explained by air (5 vs 6.5 xp/ess), 24 essence and its trip; it is not the earth price. Conductor
   check: the earth run's RC/h after ~20 min from its digest; below 200k/h, stop it and switch to B.
B. **Then the quest lump sweep (Next goals 1 below)**: ~5M XP in 3-4 h. Order vs Runecraft does not change total time to max (both are needed), so it
   goes next, while Chaeldar lands.
C. Slayer 64 -> 99 via Chaeldar stays the long pole (11-13 h); land the plan, then run it unattended with the watchdog.

**Status 2026-12-21 (retro #7): total 1713/1980, 71.5% of max XP.** Left (XP to 99): Ranged 998k, Magic 975k, Herblore 942k, Slayer 856k, Prayer 638k, Crafting 595k,
Smithing 551k, HP 146k (~5.7M). **Defence, Strength, Attack are 99, so retro #6 step 3 (Dragon Slayer for +466k Defence) is dead; Watchtower and nature-runecraft are
dropped.** Dragon Slayer is only the anti-dragon shield (needed solely if the ranged blue-dragon re-test is run), so it is off the route. **Order to max, revised
(bot wall-clock; authors run the next item in parallel):**
 1. **Finish the Dragon longsword errand (in flight, coins50k runner)**, then **Slayer 70 -> 99 unattended** with the watchdog: measured 146k Slayer/h with an adamant
    longsword, DL + sharks make it ~6 h, and HP 99 rides. Run it FIRST among the long jobs because it needs no author and every other block (below) is authored in the
    meantime; it also buries bloodveld/kurask bones (Prayer rides; measure Prayer XP/h from its digest). First digest rule: below ~100k Slayer/h, stop and fix the plan.
 2. **QP 32 via XP quests** (Grand Tree 5 + Witch's Potion 1 + Jungle Potion 1 + Shilo 2 = 33 QP; +54k +8k Magic, +97k Crafting; Jungle Potion also feeds Herblore).
 3. **Superheat block, Smithing 87 -> 99 + Magic 45 -> 99** (Magic 43 is enough to cast; natures from alching plates, Magic Guild only from 66): comes BEFORE Ranged
    because Smithing 90 (~52k from now) unlocks rune arrowheads (+31% max hit). Run the worker measurement below first (three conflicting per-cast numbers).
 4. **Ranged 1 -> 99** (~1 h, magic shortbow, adamant then rune arrows, per the 2026-12-21 skeptic). Shield-free.
 5. **Herblore**: measure the herb loop at Edgeville first (140 herbs/h measured vs 247 modelled); Eadgar's Ruse only if Troll Stronghold lands (see Backlog retro #7); Jungle Potion rides step 2.
 6. **Crafting 595k**: flax-gnome-spin (342k/h) after step 2's +97k = ~1.5 h.
 7. **Prayer last** (whatever Slayer bones and the Ranged block leave): baby blues 112k/h; blue-dragon ranged re-test only if the shield exists.
 Est. ~19-23 h wall. Slayer is ~6 h of it; the free 99s (HP) fall out of it.

**Status 2026-12-20 21:30 (retro #6): total 1693/1980, 67.6% of max XP, QP 24, bank ~5.7k coins.** Since #5: Runecraft 99, quest sweeps 1-2 (Druidic, Digsite,
Knight's Sword, Merlin, Grail, Waterfall, Lost City, EW: Def 88, Smithing 87, Crafting 85, Prayer 84, Str 99, HP 93). Left (XP to 99): Ranged 998k, Magic 976k,
Herblore 942k, Slayer 909k, Prayer 638k, Smithing 551k, Crafting 595k, Defence 527k, HP 326k (~6.5M). **Order to max, priced in bot wall-clock** (one bot, so
total time = the sum; order only decides risk, gating and what rides along; authors work in parallel on the next item while the bot runs the current one):
 1. **QP 24 -> 32** (Romeo & Juliet 5 + Ernest 4 or Goblin 5; all plans promoted, R&J 218 s from a fresh load): ~20 min with preps. Not Cook (1 QP).
 2. **Coins 40-50k** (`knight-thieve-bankfood`, ~1.6k gp/min, Iron Man safe): ~30 min. Gates natures (~16k for ~800), Dragon Slayer (ship + errands ~4k),
    Herblore secondaries (~10-15k), arrows. Do it before 3-6; it also tops up the thieving-held food.
 3. **(Obsolete 2026-12-21: Defence is already 99; see retro #7.)** **Dragon Slayer** (plan `dragon-slayer`, 695 lines, proven by conductor3 2026-10-31): ~1 h incl. prep. +466k Defence (88 -> ~97, Strength wasted) and the
    Dragonfire shield that Ranged needs.
 4. **Ranged 1 -> 99** (`ranged-prep` chickens 1 -> 40, then `ranged-dragons` at baby blues; measured on conductor4w7 2026-12-21: 1 -> 40 in ~3 min,
    steel 40 -> 60 ~570k/h, iron 60 -> 71, Willow shortbow + mithril 71 -> 78 ~1.28M/h, 100 Ranged XP per damage, ~1 arrow per swing): ~1 h block, no
    shield needed (baby blues are melee-only). **Ammo is the blocker**: shop mithril 250 = 18k gp (price ramps ~0.46%/unit per visit), so 78 -> 99
    (~1,800 arrows) is self-made: mine + smelt + smith adamant/mithril tips (Smithing XP on the way), 1,275 shafts banked, feathers from fishing
    shops (default stock), magic shortbow self-fletched. Author (w7) on the ammo pipeline; replaces Ranged-while-Slayer (decision below).
    Skeptic (2026-12-21): magic shortbow (rangeattack 69 vs willow 20) is the biggest lever; rapid style; adamant (+31) over mithril (+22), rune heads
    need Smithing 90 (so Smithing 99 before Ranged makes self-made rune arrows, +31% max hit); Dargaud/Aaron (Ranging Guild) sell heads, studded
    armour, coif, vambraces at default stock; 11 fish/14 min is not from baby blues (attack bonus 0): find a safespot / range-7 tile.
    **Measured 2026-12-21 (w7, pipeline in review): Ranged 1 -> 95 on the worker; Magic shortbow + Iron arrows + Rapid ~1.6M/h at 84-95
    (Willow ~1.3M/h). Ammo was a pickup bug (second arrow on a tile ended ownership), not supply: ~20% lost, ~500 arrows for 78 -> 99,
    Lowe's Iron arrows suffice; no mining/smelting chain needed. Food 2 swordfish / 6 min. Block ~45 min, no longer waits for Smithing 90.**
 5. **Watchtower -> Magic ~82** (no plan exists: author it NOW while 1-4 run; `wiki/quests/watchtower.md`; Magic Guild natures need Magic 66 and sell 1,000 at
    20 gp, Lundail's Wilderness shop 250 at 20 gp), then **superheat iron at Varrock East** (`superheat-banked`/`khazard-superheat`, ~1.55M Smithing/h floor;
    ~55-60% measured): Smithing 87 -> 99 (551k) **and** Magic -> 99 (~460 casts, 1,325 XP each) together: ~1-1.3 h. Natures ~10-16k gp.
 6. **Herblore**: **Eadgar's Ruse first (no plan: author it; needs Death Plateau + Troll Stronghold, both plans promoted, Herblore 31 base) = +275k, plus Jungle
    Potion 19k** = Herblore ~83 for ~1-1.3 h of quests; then the herb loop for the remaining ~650k at chaos druids (247 herbs/h at melee 85+, 643 XP/herb with
    bought secondaries = ~160k/h): ~4 h. Without Eadgar it is ~6 h.
 7. **Crafting 85 -> 99** (595k): flax-gnome-spin loop 332k/h = ~1.8 h; crafting quests (Nature Spirit 75k, Shilo 97k, Observatory 56k, Murder Mystery 35k,
    Fremennik 70k + 70k Def/HP) run ~340k/h too, so take only those whose side lumps matter; flax for the rest.
 8. **Prayer ~480k left** (638k - ~155k from Ranged): baby blues melee ~112k/h = ~4.3 h and it **also finishes HP (253k/h) and Defence (764k/h)**. Experiment
    first (below): blue dragons drop dragon bones (1,800 XP each at 25x vs 750).
 9. **Slayer 64 -> 99** (909k, 11-13 h at 85k/h floor, unmeasured on main): last, unattended with the watchdog. Defence/HP/Prayer should be done before it,
    so its melee XP is the only gain; enable `bones` burial on its spots that drop bones.
 Total ~28-31 h wall. Biggest levers, in order: Slayer (12 h, only a faster spot choice or Ranged-while-Slayer shortens it), Prayer (4.3 h -> ~2 h if blue
 dragons work), Herblore (Eadgar saves ~2 h), Magic+Smithing together (saves ~1 h vs separate). The in-flight Slayer runner: let it reach 75 only as a
 measurement of the true Chaeldar XP/h (decides the 12 h estimate); if its first digest is below ~60k Slayer/h, stop and run 1-8 first.

**(Superseded by retro #6 above; kept for the reasons.)** **Next goals, in order** (milestone goals; cheapest XP/min first, the melee-dependent pole last because chaos-druid herb
rate scales with melee: 126/203/247 herbs/h at melee 40/60/85):
0. **Preflight fix first** (task-author, see Backlog Retro #4 (1)): 5 of 11 fletch-craft runs died on an axe, knife or coins left in the bank.
   Land it before further plan runs; every goal below crosses a bank-to-plan hand-over.
1. **Quest lump sweep** (plans promoted; ~3-4 h, ~5M+ XP): QP set to 32 (`qp32-set`), Druidic Ritual (Herblore 28) -> Digsite (Mining 1 -> 85,
   Herblore 57), Knight's Sword (Smithing 82), Elemental Workshop (Smithing 87, Crafting), Merlin + Holy Grail (Def 64 -> 85 +382k, Prayer 62 -> 81
   +275k), Waterfall (Str 64 -> 83+; Attack is 95 so only the Str/HP lump), Dragon Slayer (Dragonfire shield for the dragons; Chaeldar's path).
   Waterfall's plan needs its kit (adamant longsword + food, the slayer gear). Batch by area; one goal per quest group with `--until` on its
   skill. Iron Man audit after each.
2. **Mining 85 -> 99 + Smithing 87 -> 99 + Magic** (`mining-wc-99` iron phase 1.15M/h; Watchtower for Magic 44 -> 66+, then superheat iron at
   Varrock East, ~1.55M/h, Magic rides on it): ~2-3 h. Natures come from the Magic shop default stock (Iron Man safe), not a trade.
3. **Ranged 1 -> 99 + Prayer + HP at the baby blue dragons** (`ranged-prep` chickens 1 -> 40, then `ranged-dragons`; Dragonfire shield worn; dusty
   key errand = the jailer, see Unlocks): ~3 h; Prayer ~71-100k/h alongside, finished with `prayer-99`.
4. **Slayer 60 -> 99 with Chaeldar** (Lost City + Dramen staff first; combat 70 held): 11-13 h, carries Str/Def/Att/HP 99. Needs a Chaeldar plan
   authored (only Vannaka and Turael plans exist) and the 60-99 gear list. Until it lands, fill with Vannaka 60 -> 75.
5. **Herblore** 57 -> 99 (long pole ~19 h at 33k/h; run after melee 99 for 247 herbs/h) and **Runecraft** 1 -> 99 (~7 h, unmeasured at this tick
   rate: price it with the Experiments entry before Slayer; it is also the thing to run while a task-author fix is pending).
Prayer is the last fill with `allowMaxed`. Done: Thieving, Woodcutting, Cooking, Agility, Fishing, Firemaking, Fletching.

**The XP curve.** This server's 99 is 998,458 XP (`conductor/lib/xp.ts`; it doubles every 10 levels, not 7), so a
max is ~20M XP. Quest XP goes through `stat_advance` at 25x, so quest lumps skip whole bands (Waterfall: Att/Str 83).

**Iron Man** (`server/engine/src/engine/entity/Ironman.ts`; research `.durable-state/research-ironman-2026-12-20.md`):
eligibility is lost silently and for good on a trade or staked duel, the Grand Exchange, picking up another player's
drop (own drops, own-kill loot and world spawns are safe), burning another player's logs, buying an item a shop does not
stock by default (base stock 0 counts: Hickton's mithril arrows; Dargaud's are fine), saving >1,000 gp in all on
overstocked items, or >10k PvP XP. Check `curl -s "localhost:8888/api/ironman?player=conductor4"` after every goal.
Workers never sell to shops and never drop items where conductor4 loots. Every promoted plan passed the audit; combat
`loot` and the `pickup` task had no owner filter (combat fixed by own-kill-tile looting).

**Slayer is the new long pole and it carries melee** (research `.durable-state/research-slayer-2026-12-20.md`): a task
kill pays monster HP x 10 Slayer XP, ~85k/h floor at ~7.5k damage/h, ~11-13 h to 99. The same damage is ~10M melee XP,
which covers Attack, Strength, Defence and Hitpoints 99: **no dedicated melee/HP training past the quest lumps**; Prayer
last with `allowMaxed`. Masters: Vannaka (Edgeville Dungeon, no reqs) to ~60, then Chaeldar (Zanaris: combat 70, Lost
City + Dramen staff); Duradel is poor for a bot (55% dragon/kalphite). No skips or points; Turael rerolls to an easy
task. Gear is default stock (earmuffs/nose peg 200, mirror shield 5k, leaf-bladed spear 31k). The client never sees the
task varps: assignments are read from dialog. Catalog support: `slayer-master` task (authoring 2026-12-20).

**Rev 291 changes the plans hit:** NPC "Giant" is now "Hill giant" (`hill-giants`, `giants-att-def`,
`magic-blast-giants` and four tests name 'Giant': fix queued). New quest: Fenkenstrain (250k Thieving lump; needs Priest
in Peril, Restless Ghost, Crafting 20, Thieving 25; no plan).

**Status 2026-12-20 08:20 (retro #3):** engine at NODE_TICKRATE=200. Total 943/1980. Done since retro #2, one plan each:
Fishing 99 + Cooking 99 (16 min; `fish-cook99`), Firemaking 99 + Woodcutting 99 (26 min after a 12-min first attempt; `fm-wc-99`),
Agility 99 (36 min: gnome course to 52, Wilderness course 52 -> 99 at ~2.2M/h; `agility-99`). Overheads were small (agility: 1575 s laps,
~290 s travel/bank). **Slayer 1 -> 60 is blocked**: `slayer-gear` (mithril helm/body/legs + adamant longsword, 12.4k gp, Att/Str 64 Def 20) is
bought and worn, but `slayer-vannaka` stuck at the Al Kharid toll gate dialog (task-author fixing; Louie's legs are in Al Kharid, so the
errand itself leaves the bot on the wrong side of that gate). The gear also covers the Waterfall `bank-gear` need (Rune scimitar is not
required: adamant longsword); revisit Waterfall after the first Slayer levels.
**Next goals:** (1) Slayer 1 -> 60 (`slayer-vannaka`) once the toll gate fix lands, gear is already worn; (2) after Slayer, the batch of
cheap gathering/production 99s by §Max route: Mining/Smithing, Crafting, Fletching, Herblore, Runecraft; (3) quests with XP lumps
(Waterfall, Fenkenstrain) while Slayer melee rides along. The three goals' plans are promoted: `catherby-shark-fallback`
(3cb971027), `fm-wc-99` (5419f9388), `agility-99` (5ed8ba4fe).

**Opening queue** (milestone goals, in order; revise as goals report):
1. Melee 20 (`melee-chickens`) + Thieving 40 (`thieving-40`).
2. Tools and food (`tools-food`): Fishing 60, Cooking 55, 50 cooked fish banked.
3. Quests: Restless Ghost, Rune Mysteries, Imp Catcher, Priest in Peril done; Waterfall parked (needs gear, see Now).
4. Thieving 99 + 100k gp banked (`guard-thieve`, `knight-thieve-bankfood`: 2.96M/h at knights).
5. Priest in Peril (Mazchna).
6. Slayer 1 -> 60 with Vannaka (`slayer-vannaka`, once reviewed).
7. Lost City + Dragon Slayer, then Chaeldar Slayer 60 -> 99 with melee/HP riding along.
8. Gathering/production 99s by their measured plans (§Max route), batched by area; Runecraft and Herblore as long poles.

## Unlocks

Skills and areas gated behind something other than levels, and quests whose 25x XP reward skips a band. Check the
quest page for its own requirements before planning it. Status is conductor3's.

| Unlock | Needs | Status | Page |
|---|---|---|---|
| Runecraft (essence mine) | Rune Mysteries (plan rune-mysteries) | done (conductor3 2026-10-23, 342 s) | `wiki/quests/rune-mysteries.md` |
| Herblore | nothing: identify and brew check only members + level (worker conductor3w5, 2026-10-23); Druidic Ritual only for its XP lump | done (conductor3 2026-10-24: Druidic Ritual Herblore 1 -> 28 in ~9 min, plan druidic-ritual with its bank-food phase) | `wiki/quests/druidic-ritual.md` |
| Prayer 47 | Restless Ghost (plan restless-ghost, ~5 min) | done (conductor3 2026-10-23: Prayer 20 -> 49, 359 s) | `wiki/quests/` |
| Magic 44 (superheat) | Imp Catcher (four bead drops from imps) | done (conductor3 2026-10-23 23:50: Magic 1 -> 44, Strength 42 -> 54; best plan = r55 camp at the Falador-south spawn cluster, ~85 kills/h) | `wiki/quests/` |
| Attack + Strength 83 | Waterfall Quest (no skill requirements; rope, runes) | done (conductor3 2026-10-24: plan waterfall-armour, 27.1 min one run, no deaths: Attack 40 -> 84 (+343,750), Strength 62 -> 87 (+367,550 incl. dungeon fights) at Defence 40 in bought mithril body/legs + adamant helm (11.3k gp), 20 swordfish, 3 eaten) | `wiki/quests/` |
| Defence 85 + Prayer 80 | Holy Grail (Merlin's Crystal first) | done (conductor3 2026-10-24: Merlin's Crystal 6 QP, final run 237 s; Holy Grail final run 282 s, Defence 40 -> 85 (+382,500), Prayer 49 -> 81 (+275,000), both in the RESULT; ~80 min of play for EW + Merlin + Grail incl. prep and debugging; plan bug: `holy-grail` uses coins (290-300 start) as its trip marker and loops ships with more) | `wiki/quests/` |
| Baby blue dragons (Prayer 60-99) | dusty key: kill the jailer (combat 47, 2933,9693, always drops the jail key, `jailer.rs2:10`), open Velrak's cell, and he gives it; aggressive black knights nearby | later | - |
| Anti-dragon shield | Dragon Slayer started: the Guildmaster inside the Champions' Guild, whose door needs 32 QP (`champions_guild.rs2:2`; Oziach has no QP check) | done (conductor3 2026-10-31: Dragonfire shield worn after Dragon Slayer) | - |
| 32 QP (rune sword, Dragon Slayer) | route quests (RG, RM, Imp, Waterfall, PiP, Druidic, Merlin, Grail) = 17 QP, plus Romeo & Juliet 5, Goblin Diplomacy 5, Ernest the Chicken 4, Cook's Assistant 1 = 32 exactly (no skill checks, goblins L2-5 only); spares Sheep Shearer, Doric's Quest. Plans being built in quest-library | done (conductor3 2026-10-31: QP ~41 after the qp32-set runner) | `wiki/quests/README.md` |
| Quest sweep for XP lumps (retro #4) | `wiki/quests/README.md` XP column: Att 1.13M, Str 1.04M, Def ~925k, Prayer 340k, Crafting ~530k, Ranged/Fletching 262k/432k, Magic 382k, Herblore 275k+ from quests alone (list in Now) | todo; promoted plans: Tree Gnome Village, Elemental Workshop, Merlin, Grail, PiP, Romeo, Goblin, Ernest, Cook; peer: Waterfall, Dragon Slayer, Ikov, Fremennik, Plague City, Grand Tree | `wiki/quests/README.md` |
| Smithing 1 -> 82 | The Knight's Sword (plan `knights-sword` proven on questw4, 761 s, committed fa7187248; a combat-55 start died at the blurite fight, so melee ~40+ and food first): Mining 10 only (blurite, `mining.rs2:58`); reward Smithing 318,125 (`quest_squire.rs2:223`); redberry pie, 2 iron bars, pickaxe; ice warriors (L57) near the blurite route. Mine to 10 just before it, do it before any Smithing training | done (conductor3 2026-10-24: plan ks-prep ~10 min from Smithing 1 (Rimmington ores, bronze to Smithing 20, Wydin flour + redberries, pie dish fired at Barbarian Village), then knights-sword 706 s; ice-dungeon fight at combat ~60 with swordfish not lethal, flee-to-ladder fired once) | `wiki/quests/README.md` |
| Mining 1 -> 85, Herblore 28 -> 57 | Digsite (members): Thieving 25, Agility 10, Herblore 10, checked mid-quest and boostable; reward Mining 382,500 + Herblore 50,000 (`quest_itexam.rs2:41-42`), no fights. So Druidic Ritual first; do it before any Mining training past 10 | done (conductor3 2026-10-24: plan digsite ~20.7 min in two runs; Mining 1 -> 85, Herblore 28 -> 57; the `grind` phase's combine misreports "Nothing interesting happens" though the charcoal is ground, so the first run failed and a rerun resumed) | `wiki/quests/README.md` |
| Ranged 79, Fletching 75 | Temple of Ikov | todo, from scripts | `wiki/quests/README.md` |
| Morytania, Nature Spirit | Priest in Peril stage 61: one more talk to Drezel after completion (`holy_barrier.rs2`); the PiP plan includes it | done (conductor3 2026-10-31: PiP 505 s, ends on the Morytania side (3423,3485)) | `wiki/quests/README.md` |

Quest index facts above are from the server scripts, unverified in game (quest-library, 2026-10-23). Leave out of
any route: Shield of Arrav, Hero's Quest, Throne of Miscellania and Legends' Quest each need two players (one per
gang). Order traps: Ned won't help with Prince Ali Rescue while hired for Dragon Slayer; starting Biohazard before
Plague City's dig blocks Plague City. Other top quest XP after the route: Dragon Slayer, Fremennik Trials.

## Backlog

- **Retro #9 (1) Save-assumed items in promoted plans (witchs-potion, 5 failed runs 08:32-08:42Z).** Proven from `lib:witchs-potion-start` (holds Burnt meat), promoted, never run from the account's real state. It failed at start (walk), talk (Hetty), set-style (no Strength style), Ranged preflight, and "no free reachable Rat" (rats are inside Hetty's house). Fixes: (i) promotion gate: the author also smokes from `save.ts snapshot conductor4` of the current account (loaded into a worker), not only a lib scenario save (line for `.claude/agents/task-author.md` and the task-review lens). (ii) plan-lint `unsupplied-item`: each phase that consumes a named item (quest hand-in, use-item-on, `kit`) needs an earlier producing phase or a `bankNeeds`/`obtain` declaration (`Phase.obtain`, e20ee0022); items present only in the author's start save are flagged. (iii) lint `weapon-vs-style`: a combat phase whose skill has no style the kit's weapon trains.
- **Retro #9 (2) Landing from sandboxed worktree agents.** 3 general-purpose agents (a4fac1a22 instances, a20ffd549 stale test, a9d3503a6 plan-coverage) ended "my sandbox refuses git commands that run outside my own worktree" and the conductor ran `merge --ff-only`. Fix (brief and conductor skill): for general-purpose worktree agents the standard is commit, `git rebase main` in the worktree, stop, report branch + tip sha; the conductor lands (merge --ff-only, `git worktree remove`, `git branch -d`). Keep "land it yourself" only for agentTypes that did land (task-reviewer/task-author/sdd). Optional `conductor/tools/land.ts <branch>` doing those steps and the journal line.
- **Retro #9 (3) Agents ending turns to wait on children:** a4fac1a22 turn 134 "Reviewers are running; I'll wait for their completion notifications" and aa6449f10 turn 194 "Arm A is running. I'll wait for it to finish" both resumed on the notification (turns 136, 196), so no loss; no prompt change.
- **Retro #9 (4) Spend, window 07:57-08:50Z:** main 212k out / 46M cache-read; task-author 12 agents 232k / 38M; general-purpose 11 (delegated author+review loops) 218k / 38M; task-reviewer 28: 127k / 6.9M; sdd-implementer 4: 133k / 9.4M; task-runner 4: 28k / 4.0M (4% of cache-read). Authoring and review are ~90%; 5 of 13 bot runs were witchs-potion failures, so gate (1) is the cheapest saving.
- **Retro #9 (6) Identical preflight failure repeated:** ranged-dragons `fight-magic-iron` failed 10 times in a row on "no prayer points left for prayers" (07:57Z). Cap identical preflight failures at 2 in `plan.ts` and add an altar phase to restore points.

- **(DONE in #9: L1 lint b422aa5ba, L2 telemetry 7d91a98ea, coverage lint 8590d84cd; remaining: run the lint in preflight of every promoted plan.)** Retro #8 setup checks: L1 plan coverage (every master kind has a spot or skip; a phase for every level in a range: rows 45, 51); L1 style-at-99 (Aggressive); L2 detour check (Stronghold -> Zanaris via Yanille); lint must run in preflight of every promoted plan so the user stops being the catcher.
- **Plan-coverage lint:** the "no phase applies" / "requires a task with a spot" failures in the journal are one script-side class; one lint over plans, not per-plan fixes.

Tasks the catalog needs, roughly in the order the account needs them. Each line: what, why,
- **Retro #7 (conductor4, 2026-12-20 21:31 to 2026-12-21 ~12:00; Slayer 70, coins, refactor, method-skeptic)**:
  - **(1) Authors hand back "PARTIAL" on machine load, not on the task** (Eadgar author a152b2624fcc091de turn 460: "I stopped here because the machine was
    overloaded and the worker was left in a messy state", 100 min in, 37M cache-read, Troll Stronghold still failing, no smoke run). Cause: the conductor started
    5+ sdd-implementers and authors at once (main turn 2495-2507: load 37 on 16 cores, then a SendMessage "Throttle" to each). Fix (conductor SKILL + brief): cap
    concurrent heavy agents at 3, and put `kx-build-slot --label <what> --` in the standing brief (it is in CLAUDE.md, but the briefs did not repeat it until
    after the overload). Task-author prompt line: "Machine load is not a stopping reason: wait on `kx-build-slot`, run targeted `bun test <file>`, finish the smoke or
    say which exact command is blocked." Rerun Eadgar/Troll Stronghold as an author with a worker save; today's partial leaves the Herblore chain unproven.
  - **(2) A quest-plan author ran 80 min / 43M cache-read to a dead end** (Watchtower author afbbf4f7231e4e075: city entry needs Toban's dragon bones -> shield). The
    dependency was in the quest script the brief pointed at; only the draft remains. Rule: before dispatching a quest author, a 10-minute read-only prerequisites check
    (`wiki/quests/<q>.md` plus the quest script's gates for items drop-only or behind another quest) answers "can the account do every stage"; do not author in
    parallel with an unresolved route decision.
  - **(3) Method-skeptic runs after the measurement, not before.** The Ranged skeptic (agent-ade40b525cd3ad2ab, 98 s, 0.5M tokens, cheap) found the biggest levers
    (magic shortbow 69 vs willow 20 rangeattack, adamant/rune arrows, safespot) after w7 had already measured with willow + mithril, and the blue-dragon miss before it
    was a user catch. Move step 4 of Optimizing a method to **brief time**: the author's brief includes the skeptic's setup list, so the first measurement is on the
    strong setup. Also: the audits ran as general-purpose "Act as method-skeptic" prompts (main turns 2483-2484), so they are not counted as agentType method-skeptic.
  - **(4) coins50k runner drafted `buy-dragon-longsword` that started at Ardougne and walked to Jakut's coordinates**: runs 1-2 failed in 16 s and 11 s with the same
    `No connector from level 0` (journal 23:07-23:08), run 3 reached Zanaris but `Shopkeeper not found Jakut`. Root cause was world data (Zanaris not a named connector
    area, fixed 043e338ed), diagnosed by the runner at turn 71 and cost ~2 min, so the "3 failed plans" cap worked. Gap: `wiki/shops/jakut.md` lists coordinates with no
    Requires (Dramen staff, shed entry); add a Requires for Zanaris shops at the source (`wiki/world/areas.ts`), and plan-lint a shop phase whose coordinates are in an
    underground/Zanaris area with no earlier travel phase.
  - **(5) Review/refactor spend is the largest non-play line**: task-author 65 agents 488M cache-read (top: slayer assignment coverage 46M, Watchtower 43M, gear-gated 39M,
    Eadgar 37M), sdd-implementer 17 + Plan 3 + spec/code reviewers ~95M for the runtime refactor, task-reviewer 139 agents 42M (cheap each; 5 lenses x ~10 landings), runners
    92M for 14 runs. Defer further refactor slices until the Slayer run is under way and cap them at one implementer at a time.
  - **(6) Eat-under-attack death** (journal 22:31, bloodveld at the Morytania gate, `Failed to use inventory item`): the eat fix is in review (author 23:04, smoke w5 24 eats
    0 failures). Landing it gates the unattended Slayer run: do not start step 1's long run on main before it lands.

- **Retro #5 (conductor4, 2026-12-20 13:12-15:55; goals slayer75, runecraft99, Chaeldar authoring)**:
  - **(1) Runecraft price vs reality (experiment first)**: air plan 126k RC in 81 min (journal 15:31), the `stats` row for it reads 45k RC/h over 162 min incl.
    the earlier run; roadmap Max route says 292k/h. Causes to separate: altar (air 5 vs earth 6.5 xp/ess), 24 not 28 essence (`stop-full: inventory full: 24
    ores`, 83 of 85 trips), trip time 1.9 min vs ~0.9 min priced. Task-author: the pack should hold 28 essence (deposit the pickaxe? mine with the
    pickaxe equipped; wield it, leave the talisman in the bank once the altar is reached by the ruins click) = +17% for free.
  - **(2) Talisman hunt cost 40 min + a full pack** (journal 15:32-15:52 `hunt-talisman`: +140k Strength, so not wasted XP, but zero RC); the drop left on the
    ground by combat `onFull: continue`. In flight: RESULT warning. Add: any plan with an item-gated phase fetches the item through `kit` or a
    banked-item check at plan start, so a missing talisman fails in preflight, not after 40 min of runs.
  - **(3) Script faults each cost a run or a death**: Vannaka refusal (fixed c3dc9f5b2), Canifis bank walk `No path to (3512,3480) from (3422,3564)`,
    Tower exit at HP 15 with no food killed the bot and lost a gem, helm, amulet, shield (fixed 1ac705e15). Rule for the Chaeldar plan: every phase that
    leaves a dungeon has a preflight food count, and a plan run on the main account for the first time goes `--until minutes:10` with a digest.
  - **(4) Review spend still above the retro #3 rule**: 18 task-reviewer + 3 verifiers + 5 general-purpose wrappers, 4 landings (watchdog 10 found/3 fixed,
    kit 12/8, restock 6/3), vs one runner. Apply the rule: tooling-only diffs and diffs < 100 lines get contract + robustness lenses only.
    Task-author 9 agents 59M cache-read; the Chaeldar author alone 29M (+12.5M gap-fix): give it a milestone cut like Vannaka's.
  - **(5) Stale facts**: `save.ts snapshot: save version 10 is newer than the engine's 9` (main turn 89) means the saves tool and engine disagree on
    version; fix or the library loads of worker saves break silently.
- **Experiment (retro #6, Prayer)**: blue dragons (Taverley Dungeon, the `blue dragons` Vannaka/Chaeldar spot, Dragonfire shield, `buryBones`) vs baby blues
  (112k Prayer/h, 54% of floor). A blue dragon drops Dragon bones (72 xp = 1,800 at 25x); at ~2 kills/min that is ~200k+ Prayer/h if the kill rate holds. Measure on a
  worker with 10 min `combat` (food + antifire/shield) before step 8; if >=180k Prayer/h, Prayer replaces the baby-blue block.
  **Result 2026-12-20 (conductor4w5, Dragonfire shield, Att/Str 99 Def 88, adamant longsword): blue dragons ~44k Prayer/h over a 437 s plan run (3 bones buried), ~760k Def/h, ~350 swordfish/h; baby blues on the same save ~160k Prayer/h, 1.33M Def/h, ~25 food/h. Rejected: keep the baby-blue block.** The Iron Man needs 32 QP for the Guildmaster -> Oziach -> Duke shield route (Dragon Slayer start), so QP32 precedes the dragons. The low-HP guard's eat failed twice there (`Failed to use inventory item`, 19 fish held): eat-fix author on it. **That test was melee (adjacent, so the dragon's melee did most of the damage). Re-test ranged + shield from out of melee reach once Ranged is ~70 (user 2026-12-21): the Crossbow (Lowe's/Hickton's, +6 Range attack, Bolts) is weak, so the best Iron-legal bow + arrows; if food drops to baby-blue levels, 1,800-XP bones may beat 160k Prayer/h.**
- **Experiment (retro #6, Ranged while Slayer)**: Att/Str are 99, so every Slayer kill could be shot instead: Ranged + Slayer + HP all gain ~100 XP/damage, Ranged
  99 (998k) would ride on ~1.5 h of the 12 h. Cost: ~6k arrows over the whole pole (self-fletched, Smithing 87 tips) and spots that need a melee weapon (gargoyles).
  Price on one task with `combat` `weapon/ammo/skill:'Ranged'` before step 4; keep step 4 as the default.
- **Experiment (retro #5)**: the earth-altar price (292k/h, worker) is checked on the main run's first ~20 min instead of a separate worker run; below
  200k/h, evaluate nature/cosmic/law altars (9/8/9.5 xp per essence) behind their quests before the remaining XP.
- **Retro #4 (conductor4, 2026-12-20 08:18-13:10; goals slayer60, slayer-gear review, fletch-craft)**:
  - **(1) Plans fail preflight on tools the previous goal banked (task-author + engine, systemic)**: fletch-craft 11 runs, 5 died on a kit item
    (journal 11:52 `chop-lumbridge: preflight: no axe in inventory or equipped`; 11:52 `plan needs 1 Adamant axe (held 0, bank 0)`; 12:01
    `buy-shears: preflight: cannot buy: no coins in inventory`; 12:33 `cut-and-string: preflight: no knife`; the knife retry `Knife skipped (no free
    inventory slot)`), plus `spin: flax needs crafting 10, bot has 1` (stale start state) and `to-seers: No path` (start point). Two causes:
    `needs` reads the pack and worn gear only, so a banked tool fails a preflight the plan could fix with one withdraw; and plans name their
    own tools in `depositAllExcept`, so a previous plan strips the next one's tools and nothing walks to the bank. The per-plan patches
    (`get-axe.ts`, `get-knife`, coins phases, `leave-ice.ts`) are the symptom. Fix in the engine: (a) a plan-level `kit: [{item|pattern,
    count?, coins?}]` resolved before `needs`: held 0 and in the bank record -> open the nearest bank, deposit junk if the pack is full,
    withdraw, then evaluate `needs`; in neither -> `needs` fails with the reason; (b) a global `TOOLKIT` (axes, pickaxes, knife, tinderbox, hammer,
    needle, shears, rope, 200 coins) that `bank` `depositAllExcept` and plan-lint treat as implicit keeps; (c) plan-lint `kit-assumed`: a phase whose task
    preflight needs a tool (chop/mine/fletch/spin/shop) with no earlier phase that obtains it and no `kit` entry warns (67 of 100 plans declare
    neither `needs` nor `bankNeeds`); (d) a `startAt` check that travels to the first phase's region before the run (fixes `to-seers` and the
    Restless Ghost walker case of retro #2).
  - **(2) Watchdog false positives on plans with no `until`/`progress`**: `crafting80` (no `until`, run with CLI `--until level:crafting:80`) fired
    `loop ... progress unchanged; xp meanwhile: Crafting +24000` and `stall ... no progress for 15m` while Crafting rose steadily;
    `werewolves` fired `stall ... gained XP only in other skills (Attack +66100, Slayer +3000)` at 08:48 and 10:57 though Slayer was the goal.
    `slayer-vannaka` `loop fight-lesser-demons-attack` (11:28) was a real reroll loop (keep). Cause: `lib/plan.ts:1010` records `planReads` only
    from the plan's own `until`; CLI `--until` stops never reach the `select` event, so `goalSkills()` (`lib/run-watchdog.ts:144`) is empty.
    Fix: put the run's stops into `planReads`; with neither, treat XP in any skill as a move unless the phase repeats with no XP; plan-lint warns
    on a plan with no `until` or `progress`.
  - **(3) Vannaka refusal**: `slayer-assign failed 4 times in a row: Vannaka refuses a new task until the current one is finished` (11:36) came after
    a SIGTERM mid-task; the Chaeldar plan should treat that dialog as "task continues, go fight", not an assign failure.
- **Retro #3 (conductor4, 2026-12-20 06:19-08:20; goals fish-cook99, fm-wc99, agility99, slayer60 start)**:
  - **Where the time went**: no idle gaps worth a fix. Plan time was 16 / 38 / 36 min for goals worth 1.1M / 1.5M / 1.0M XP; the loss was
    (a) fm-wc-99 first attempt: Lumbridge `chop-trees` left 17 logs in the pack, so Draynor willow hauls were 8 logs not 25 (journal
    06:39-06:51, ndjson `chop-willow` reasons "inventory full: 8 logs" x14); the runner saw it in the 10-min digest, SIGTERMed and
    added `burn-leftover` (runner aa2422a4 turn 74); `starved` did not fire because burn is in the loop and overhead < 2x gather. Same
    "pack not cleared before a carry loop" shape as retro #2: a `when`-less gather after a different gather needs a clear/burn phase;
    (b) agility-99 first launch failed at load (`phase name(s) used twice: agility`, a3446c22 turn 21): the plan loader catches it,
    plan-lint should flag it in the draft the author writes (a cheap `bun run-task.ts --lint <plan>`); (c) slayer gear errand, 5 min:
    `bank --deposit []` refused ("nothing to deposit or withdraw", ad9c873d turn 16), then `shop` "Cannot reach Peksa" (the helmet shop
    door at (3076,3427) is closed; the runner fixed it with an `interact` Door phase). Peksa's door is now in `learnings/equipment.md`
    (0c8661836). Louie legs (Al Kharid) in the same errand forced a toll-gate crossing both ways: prefer a shop on the Varrock side.
  - **Runner `pkill -f` killed the conductor's Monitor (orchestration)**: task-runner.md line 56 says never `pkill -f` a watchdog, but the
    agility runner ran `pkill -f "watchdog.ts conductor4"` at 07:23:04 (a3446c22 turn 23) and the slayer runner the same at 08:14 (ad9c873d
    turn 72); the conductor's own Monitor watchdog died "exit 144" ten seconds after (main 94b4fceb turn 898, "script failed (exit
    144)"). Three watchdogs run per goal (in-process `live-watchdog`, runner's `--exit-on-finding --digest-every 10`, conductor Monitor)
    and all are started by prompt line. Fix in the tool: `watchdog.ts --stop <bot>` / pidfile-based stop that only matches its own
    pidfile, and drop the runner's separate process: `run-task.ts --plan` prints the digest itself every 10 game-min on stdout, so the
    runner reads its own background output and needs no second process (runner watchdog restarts: 6x per goal, "repeat-command" friction
    in aa2422a4/a3446c22).
  - **Conductor false alarm**: main turn 903-910 `pgrep -af ... | cut -c1-140` truncated `minutes:120` to `minutes:1`, the conductor told
    the runner "no 1-minute test runs" and had to retract (turn 910). Conductor skill: read the command line with `ps -o args= -p <pid>`
    (what the runner did), never `cut`. A line for `.claude/skills/conductor/SKILL.md`.
  - **Review spend (in-window)**: 20 task-reviewer + 10 general-purpose task-review wrappers + 4 verifiers = 34M cache-read, vs 7M for the four
    runners that played ~100 min. `plan-lint` review: 5 lenses, found 10, fixed 0, dropped 10 (journal 07:08); `tickrate` 17 found /
    13 fixed is fine. The retro #2 proposal (one robustness+contract lens for diffs < 100 lines) is not applied: plan-lint was 573 lines
    over 15 files so would not qualify either; so add a rule: tooling-only changes (conductor/tools, no task or catalog code) get
    contract + robustness lenses only. Slayer plans author: 18M cache-read for round-0 fixes alone.
- **Experiment (retro #3)**: Agility 52 -> 99 on the Wilderness course measured ~2.2M XP/h; Thieving at knights 3.0M/h. Before the
  Slayer-lower skills, test whether Runecraft (Rune Mysteries done) via the earth altar at 25x beats 1M/h; one 20-min run on a worker.

- **Retro #2 (conductor4, 2026-12-20 04:50-06:15)**:
  - **Pack not cleared before a carry loop (task-author, plan-lint)**: `priest-in-peril` ran 14 min with 3 rune essence per trip (pack held
    swordfish, coins, junk) and was killed twice by the conductor (runner turns 391-404); fixed in the draft by `wear-amulet` + `bank-junk`
    (promoted ae6c9a4d0), run time 14 min -> 4. Same shape exists wherever a plan gathers then carries: `earth-runecraft`, `earth-runecraft-28`
    (ESS loops after a bank errand with no clear-pack phase before the mine). Guard: a `carry` loop check in `plan-lint` (a phase using
    `essence-mine`/`mining`/`woodcutting` with `onFull` stop must be preceded by a bank phase with `depositAllExcept` or a `free >= N` `when`),
    and the plan header should state free slots needed. 12 min of that run were wasted before anyone looked: the watchdog `starved` signal
    is the runtime catch, the lint is the cheap one.
  - **Plans without `needs` (task-author)**: 96 plans, ~55 have no `needs`, including the three next on the route (`fish-cook-bank`,
    `catherby-*`, `earth-runecraft`); `requires` only holds throughout. After the Waterfall loss (43 min, journal 03:34-04:17), run the lint
    from Retro #1 (a) over all promoted plans and print missing `needs` as a warning in `--list`.
  - **Restless Ghost first run failed in the walker**: `urhney: can't walk to (3235,3153): No path ... path ends 129 tiles away at
    (3113,3160)` (05:45); a 3 s `travel` to (3109,3168) fixed it and the rerun took 3 min. Starting point was Draynor-west; a connector or
    start-point check in the plan (`to-urhney` phase with waypoints) would stop a runner burning a failed run. idea
  - **Runner idle time**: the runner's longest gaps were waiting (turn 46: 2559 s, 43 min inside the fish/bank loop; turn 326: 758 s).
    The watchdog was run per plan by hand (7x the same `watchdog.ts ... --watch --exit-on-finding` command, turns 313-427); make `run-task.ts
    --plan` start it itself and print findings in the RESULT, not a runner step.
  - **Spend (retro #2 window)**: task-author 23 agents, 126M cache-read, 712k output (the Slayer-plans author alone 46M / 165k out); task-reviewer
    47 agents, 15M; main sessions 51M; runner 5, 20M (early-quests runner 17.8M of it, mostly the Waterfall patch loop). Reviews are 70 agents
    for ~8 changes: five lenses on a 10-line combat/travel fix (12aba0cb9) is the cost to cut (one robustness+contract lens for diffs < 100 lines).
- **Retro #1 (conductor4, 2026-12-20)**:
  - **Promoted quest plans assume their proving save (task-author + plan-lint)**: `waterfall-quest` was proven from `lib:waterfall-start`
    (20 swordfish in the pack, rune scimitar + adamant set in the bank, 500 coins, Fishing 79, Att/Str/Def 45) and declares only
    `requires: QUEST_TAB_REQUIRED`, no `needs`. On conductor4 (Fishing 66, empty bank, coins 3k, pack full of raw fish) it failed
    five ways: run 1 `bank-start` deposited the Harpoon and coins ("no phase applies"); run 2 looped fish -> bank-start for 43 min
    (`bank-start` fired on raw fish); `buy-rope` "No inventory space" x3; `cell-key` "in combat ... handle the attacker first" x3
    (no weapon, cellar hobgoblins); the runner wrote `waterfall-prep.ts` and three draft edits (journal 03:33-04:46). Cheap guards,
    in order: (1) `plan-lint` rule: a promoted plan whose header or `method` names a proving save must declare `needs`/`requires` for
    what that save held (weapon, food count, Fishing level, coins), so a fresh account fails in preflight with a reason, not after 40 min;
    (2) a `provenFrom: 'lib:<save>'` field on `definePlan` and a plans test that loads the plan's `phases` against a minimal fresh
    view (empty bank, pack with only starter items) and asserts some phase applies or preflight refuses (the simulate harness in
    `conductor/test/simulate.ts` runs scripted worlds with no server); (3) the task-runner brief says: first run of a plan from another
    account is a "new draft" (check-in at 120 s), not "a promoted plan run unchanged". Evidence: transcript 94b4fceb runner
    abc1de1d turn 22/24 "no phase applies (last: bank-start done ...)", turn 54 conductor kill message, lessons "waterfall-quest needs
    Harpoon+Coins held at start; bank-start deposits everything else".
  - **Watchdog gaps (judged from its code, branch `watchdog`)**: it would have caught the 42-min fish/bank loop (loop signal: cycle <= 4
    phases x3 over >= 2 min with no `progress` change; `progress` was added to waterfall-quest) within ~10 min, if the runner starts it
    (a prompt line, not enforced) and the conductor's Monitor backstop is up. It would **not** have caught the thieving-40 `chicken`
    phase (12 min, Attack 20 -> 56, Thieving 1): `STALL_MS` is 30 min and `overrun` needs an earlier run of that phase (none: first
    run). Proposal: scale stall by the phase's `until` skill: a phase that gains XP only in a skill other than the goal skill and
    runs past ~2x its method's expected time is a finding; or give `PlanDef` a per-phase `budgetMinutes`. It also does not see a
    cross-run loop (the runner restarted the plan five times in 40 min: the `failed` -> fix -> restart pattern is a runner loop, not a plan
    loop): count consecutive runs of one plan with `failed`/SIGTERM in the runner state (`failedInARow` exists, 4 at 04:46) and have
    the runner return to the conductor at 3, not keep patching drafts at 4 (pendingDecision was set but the runner kept running
    combat/travel one-offs at 04:30-04:46 with HP 15/49 and no food).
  - **`combat` accepts `food` as a string? (task-author)**: `food: "Swordfish"` fails `expected array, received string` (journal 04:32);
    accept a string and wrap it, as the runner is the third author in a row to write it that way.
  - **`travel` flee at HP < 50% with no food dies slowly**: `interrupt:low-hp` fired 109 loops in 4 min (journal 04:46, "not
    regenerating after 500 ticks"); travel with `flee: true` and no food should bank/eat or end, not spin. idea
  - **Review spend**: one author (`Slayer plans: assignment coverage`) ran 526 turns / 100 min / 40M cache-read tokens, 6.4x the next
    author; give plan-authoring a milestone cut (one master, one plan per dispatch).
status (`idea` / `authoring` / `in review` / `in catalog`).

- Retro #9 (task-author): (1) `combat` RESULT reports `kills` (NPC deaths seen, plus `lootPicked`, `fullPackTicks`): the runner divided Strength XP by `stepRuns.fight` and reported 1,190 kills/h for a true ~450. (2) `combat` with `loot` set and a full pack for over ~60 s ends `failed: pack full, loot skipped` (or sets a RESULT warning) instead of fighting on: the 85-min `herblore-druids` run (11-01) fought 85 min with 9 herbs. (3) Wilderness-margin opt-in for combat at Wilderness level <= 3 (Edgeville dungeon chaos druids: 11 spawns, bank 20 tiles away, `WILDERNESS_MARGIN` refuses today). (4) Eadgar's Ruse plan: stairs connectors, free Eadgar, the ridge (see Queue retro #9). (5) Shades of Mort'ton and Watchtower plans (none in `conductor/plans/`). (6) Index gap: the chaos druid clusters at (2613,9485) and (2614,9522) (11 spawns) and the druid warriors (2584,9500) sit in an unnamed area (place column `-`); name it and give its entrance and requirement so kill-speed research can price it.
- Retro #8 (task-author / curator): (1) `combat` caps one fight at 90 s (`FIGHT_TIMEOUT_MS`), which killed `ranged-dragons` at Ranged 45 with an oak
  shortbow (`fight lasted over 90s`): make the cap scale or retry once (runner 15:21 and the ranged-prep lessons). (2) Plans that end on `until minutes` finish in combat at
  HP 50/98; add a tail phase `leave` (flee to Falador West) to `ranged-dragons` / `baby-blues-prayer`. (3) A plan gate `/axe$/` matches "pickaxe": add a note and a
  lint in `plan-lint` for unanchored item regexes. (4) Re-run `knight-thieve-bankfood` for one run to confirm the clear-pack fix pays (~100k gp/h) before it is quoted again.
  (5) Rate model: baby-blue-dragons Ranged record has a measured 480k/h; add Magic and melee records so `bestMethods` offers Prayer paths.
- Walker: `lgancientwalldoor` (Legends dungeon, shape 9) is a cross move planned to a diagonal landing that its `enter_marked_wall` teleport never produces; check `cross.ts` replans or is bounded before a Legends' Quest plan uses it (review of e6bcec877). idea
- In catalog: `woodcutting`, `pickup`, `firemaking` (line burn with wall-edge check), `fletching`,
  `mining`, `combat` (melee, Ranged, Magic), `bank`, `shop`, `smithing`, `cooking`, `fishing`,
  `thieving`, `crafting` (pottery), `fill`, `agility` (Gnome course), `walkTo` stairs/ladders.
- In review / landed: firemaking wall-edge fix (bb9c4f533), cooking reach fix (25143a7db), travel +
  `passGate` (0d241f745), death ends a plan / idle rail / travel flee (ba9df8a92): all committed.
- **Flee with no food (done, 4882c35a3)**: `travel` with `flee: true` in combat at low HP and no food fails at once
  in `lowHpGuard` (`interrupts.ts`: `if (p?.combat.inCombat || hpFell) return { fail: ... no food }`),
  which left the bot standing in the fight. 4882c35a3 added `TaskDef.keepGoingWithoutFood`, which `travel`
  sets for `flee`: the guard no longer fails in combat or after a recent hit with no food, and (follow-up 48e1a19eb) the hold
  applies out of combat too, so a fleeing bot at low HP walks on instead of resting in place (death and
  wilderness guards unchanged), with unit and smoke tests.
- **Plan gate bugs, three in one morning (idea, task-author/runner fix)**: (a) `guards` phase with no `until` kept
  thieving past 55 (run killed by hand); (b) tools-food `buy-axe` re-fired after the axe was banked, `when` gated on
  `inv` only, and the bank `upTo` took 27 of 155 feathers (fixed f2491ac8a); (c) `runs()` resets on restart. Proposal:
  `plan` validator (in `run-task.ts --plan` load) warns on a phase that is the last of its skill with no `until`, and
  on a `shop buy` whose `when` lacks a coin or bank-held check; document in `conductor/docs/plans.md`.
  Partly done: the plan lint, `tools/lib/plan-lint.ts` (run by `test/plans.test.ts` over every promoted plan) checks
  params, phase names and axe patterns, and `plans.md` documents `retry`, `wait` and the view members; the unbounded
  last-of-skill phase and the `shop buy` coin check are still not linted.
- **Runner wait idiom (done: task-runner.md already says so since 1e8b41494/fafa3391d; that runner predates them; Monitor note added)**: the thieving runner lost ~30 turns to harness-blocked `sleep N;
  cmd` calls and a nonexistent Monitor tool (transcript aeed6c5a: turns 77/144/153/196/200); the plan run is a
  background command, so say in task-runner.md: wait with `while pgrep ...; do sleep 10; done` in one call (the form
  that worked 6x) or end the turn and be woken by the notification; never `sleep N` followed by a command.
- **Fishing/Cooking 91-99 and the high-gp track (next)**: sharks at the Guild or Catherby (fallback in review), then
  gp: ~25.5k banked covers the adamant pickaxe (3.2k) and the mithril scimitar (Zeke); more gp from knights when needed.
- **Waterfall dungeon connectors (retro #5, world/ops)**: three runs failed `No connector from level 0 (2603, 9912) to
  (2946, 3369)` / `(2566, 9901) to (2604, 9901)` / `No path to (2575, 9861) from (2511, 3463): no waypoints`
  (journal 03:15:40-03:18:09). The chalice room has regions in `lib/connectors.ts` (`waterfall-chalice`) but no exit: the
  runner worked around it with its own `grail-exit-prep` plan (Door (2604,9900) teleports to (2566,9901); a key on Door
  (2568,9893) from the north). Task-author: add the chalice-room exit and the dungeon <-> Glarial's tomb ladder to
  `lib/connectors.ts` (or a travel gate), so no plan needs a hand-walked exit; same class as the Wizards' Tower connectors.
- **Walker says unreachable for a wandering quest NPC (retro #5)**: `talk` ends `no reachable /^Sir Gawain$/ in sight (1 in view but
  unreachable from here)` twice (03:41, 03:42): Gawain wanders into a garden behind Door (2766,3504). Runner fixed it with a
  `gawain-door` phase; a task-author fix is for `talk`/`interact` to open the one closed door on the path to an NPC the walker flags
  unreachable. A peer session is on NPC wandering in the world index: leave the modelling to it.
- **Plan bugs, not game bugs (retro #5)**: the elemental-workshop plan took six runs on conductor3 (`nothing left to do`, `drop-sword`,
  `drop-gem` no progress, `Eat on Swordfish no effect`, `no reachable Crate at (2724,9894)` because it is `Boxes`), then 86 s;
  the promoted plan carries the fixes (7e38bc393). Brief rule: a promoted plan's foods, tools and loc names come from the state
  notes; the conductor's brief for a chain names the food the bot holds (Swordfish) so a runner does not sed it in per plan.
- **Host memory SIGTERMs (retro #5)**: three runs killed at 03:25 and 03:56 (oak worker, EW, merlins-crystal 13 min in) while another
  session's `bun test wiki/world` held ~12 GB. Not a task fault. Fix is outside the bot: the peer worktrees run heavy tests with
  `ulimit -v` or `systemd-run -p MemoryMax=8G`, and the conductor skill checks `free -g` before dispatching a long run.
- **Jail-guard interrupts (done, retro #5)**: three adamant-tools runs failed `under-attack` (02:35-02:41) at the Draynor oak cluster;
  fixed by the north oaks area (552bf14cb) and measured 1.1M/h with no attacks. Closed.
- **White Wolf Mountain crossing (idea)**: every overland walk Asgarnia <-> Kandarin crosses it, and the wolves
  (cowardly, huntrange 2) hunt players up to combat 50 (lvl 25) and 76 (lvl 38). An `avoid` zone can't help with no
  other overland path; the options are combat 51+ (then only the lvl 38s), plenty of food with `travel` flee:true and
  minFood, or the boats (Port Sarim -> Karamja -> Brimhaven -> Ardougne, 30 gp each, unverified for bots). Batch the
  Kandarin goals (knights, gnome agility, Catherby fishing, Seers flax and longbows, moss giants (2549,3408)) so the
  account crosses once each way.
- **Net-progress watchdog (retro #6, task-author / engine)**: the watchdog (`engine.ts` ~172, `DEFAULT_STUCK_AFTER_MS`) counts any change
  in XP, position, inventory or HP as progress, so a walker bouncing between two tiles (the `stronghold_ent` loop: 13 walk steps,
  18 min, journal 05:39-05:57, `walk: no-move: loc-op 1 stronghold_ent ... planning without it` repeated) never trips it, and the
  user noticed, not a log. Add a displacement check: `stuck` when, over N minutes (4-5), the bot stays within a few tiles of where
  it was, with no XP, inventory-count, quest-tab or phase change; plus a walk rule: the same loc-op logged `no-move` twice in one
  walk fails the walk `no-progress` naming the loc. The runner brief also needs a check cadence for long plans (one look every
  5-8 minutes at the log tail and position, stopping a run whose position is unchanged), because the runner waited 14 min blind.
- **Plan start check for held items (retro #6, task-author)**: the plans' header comment says "Needs: a Pot, a pickaxe, 2+ coins"
  (priest-in-peril.ts:12) and `requires` can only hold throughout, so a consumed prep item cannot be listed. Three misses in the
  qp32-set alone: TGV needs 6 logs held (no gather phase), PiP's Pot and pickaxe not fetched (pip-prep, runner turn 281), Holy
  Grail's coin marker (retro #5); Dragon Slayer's brief had to list the pack by hand. Add `needs: { 'Pot': 1, 'Coins': 2 }` to
  `definePlan` (start-only; the run fails at load with `plan needs 1 Pot` before moving) and print it in `--list`; wiki/quests pages
  already carry the item lists. Cheaper than a prep plan per quest for the runner to discover.
- **Harness memory reap (retro #6)**: Claude Code stops idle background shells at critically low memory (the task notification names
  `CLAUDE_CODE_DISABLE_BG_SHELL_PRESSURE_REAP=1`); it killed `priest-in-peril` at 18 min and the instruction is "do not restart on your
  own". Start plan runs with `setsid -f` like `up.sh` (the up-sh-detach memory) so the reap cannot take the run, and let runners resume
  once after SIGTERM when `free -g` allows (already in the Dragon Slayer brief).
- **Stale plan header (retro #6)**: `conductor/plans/dragon-slayer.ts` still carries "KNOWN GAP (DECISION NEEDED): ... Gangplank" although
  the quest page says 8c1819d62 fixed it and the plan was proven through the sail; delete the paragraph.
- **Generated Goblin drop page merges two tables (retro #6, wiki/world generator)**: `wiki/npcs/goblin.md` lists one drop table (Goblin mail
  5/128) for five variants, but `goblin_greenarmour` / `goblin_redarmour` (Goblin Village) use `goblin_village_drop_table` with mail
  at 10/128 (`server/content/scripts/drop tables/scripts/goblin.rs2`, 96..105 of 128). Fix in the page generator so the two tables show
  separately; the quests README already says "10/128 in Goblin Village".
- **Combat refuses a maxed style (retro #7, task-author)**: `combat` with `skill: 'Strength'` ran 48 min at Strength 99 and threw away ~660k XP
  (`baby-blues-prayer`, runs 09:51 and 11:09; the plan was a runner's copy of the giants plans, the brief named no style). Preflight:
  when `skill` is Attack/Strength/Defence/Ranged and the level (`levelForXp(xp)` from `conductor/lib/xp.ts`) is 99, fail `Strength is 99: train
  Attack or Defence (allowMaxed: true to override)`; the plan loader warns the same for a phase literal. Brief rule (conductor): a combat goal names the
  style and its cut-over (Attack until 99, then Defence).
- **Plans check their weapons at start (retro #7, task-author)**: `needs` is hand-written, so DS's `weapon: 'Rune scimitar'` was never listed
  (`needs` landed in 30a5d3535 after the death). At load, derive `needs` from every combat phase's `weapon`/`shield`/`ammo` (pack plus worn) minus
  those a prior phase buys or takes, and fail before the first phase. Also: a combat preflight failure in a fight already under way (`inCombat`)
  should fall back to the worn weapon rather than end the plan; `plans/` grep shows the same hard-coded-weapon pattern in giants-att-def, hill-giants (Mithril scimitar)
  and temple-of-ikov (Yew shortbow).
- **Epilogue covers signals and combat-ending done runs (retro #7, task-author, `run-task.ts` ~182-190)**: the signal handler prints the RESULT and exits
  after 6 s with no epilogue; give a first SIGTERM/SIGHUP the epilogue (cap 20 s, second signal exits) and run it for `done` results whose final state is
  `inCombat` with HP under 60%. Evidence: 11:08 reap (bot left at 67/79, 0 epilogue lines), 11:34 `done: reached 25 min` idle in combat 66 s. A harness
  reap may SIGKILL: also start plan runs detached (`setsid -f`, up-sh-detach) so a reaped shell does not take them (already a retro #6 item, still open).
- **Dragon Slayer plan ends on Crandor (retro #7, task-author)**: add a `leave-crandor` tail (rope (2833,9657), the secret door to the Karamja volcano,
  `karamja-home`) so the account ends at Port Sarim; today the next objective's first 10 plan runs fail `No connector` from the island.
- **Out-of-food message (retro #7, task-author)**: `chooseTarget` reports `${npc} is level 48, above limit 5` when the cap is `NO_FOOD_MAX_NPC_LEVEL`;
  say `out of food (level cap 5 without food)`. Plans with a bank trip should restock at `foodN < 4 && bones === 0` AND at `foodN <= 1` mid-fight.
- **`world.json`/`methods.ts` calibration for `baby-blue-dragons-taverley` (knowledge, wiki/world)**: add a CALIBRATIONS record from the 25.3-min run (8 Swordfish,
  61 kills, 112k Prayer/h) so the page stops saying "unmeasured and uncalibrated"; the 206k/h floor is 1.8x the measurement.
- **Memory (retro #7)**: `bun test conductor wiki` reached 10.4 GB (pid 2636834, another session) and reaped the dragon run; the quest-library
  brief now says one test file at a time. For our side: a `run-task.ts` is ~600 MB RSS (six concurrent = 3.6 GB) and `bun wiki/world/build.ts` 4.2 GB;
  profile what run-task loads (the world index JSON?) and lazy-load it, and add `free -g` + available >= 6 GB to the conductor skill's dispatch check.
- **zsh flag variable (retro #7, agent prompt)**: runner turn 116 passed `$J` (journal flags) and zsh did not split it: `unknown flag --objective dragons-prayer --journal ...`.
  Add to `.claude/agents/task-runner.md`: write `--objective X --journal PATH` out in full, never through a shell variable.
- **Run-task auto-journal + plan nudge (idea)**: runners still journal in batches and chain plain runs
  after four prompt fixes; make it structural (see the retrospective #4 proposals): `run-task.ts
  --objective <title> --journal <path>` appends the mechanical journal line itself, and the RESULT
  carries a `hint` after the 2nd plain run in a row on a bot since its last plan run.
- Next ideas, in order: `thieving` higher tier (Paladin/Hero at 70-80+) if guards stop paying;
  `mining` coal/mithril mode; `woodcutting` bank mode; `smithing` steel/coal plan; `crafting` beyond
  pottery (leather, gems); `agility` second course for 40+; quest tasks (Druidic Ritual, Rune Mysteries);
  `combat` upgrades (real food from the bank, better target than chickens); `prayer`; `fishing`
  lure/bait for trout/salmon.
- Done: `fletching` Make 10 batching and mixed-log tolerance; gates for stairs/ladders.

- **Iron Man-safe `pickup`** (2026-12-20): `pickup` takes any matching ground item in its area; a foreign drop there disqualifies conductor4. Guard: take an item only on a known world-spawn tile for its id, which needs a ground-spawn index in `wiki/world` (from the engine map spawn data). Until then, plans using `pickup` run only where no worker or other player drops that item.

## Framework

Changes to the conductor system itself, decided with the user; not for the conductor to start
on its own.

- **Interruptible tasks: what is left.** Built on 2026-10-10 (`conductor/docs/interruptible-tasks.md`,
  which marks what was not built): generator steps, ops in `conductor/actions/`, guards at every
  wait, scripted-world unit tests, the integration suite, recording and replay. Left:
  - `conductor/tools/upstream-drift.ts`: list upstream `sdk/actions.ts` changes since the commit
    each op's "Ported from ... @ <sha>" header names, so fixes get re-ported. Drift is manual now.
  - Run `bun test conductor` inside `verify:conductor`, and require a green
    `bun run test:integration` before committing changes to `conductor/core` or `conductor/actions`.
  - A reactive simulator (the plan's "sim later") beyond `test/react.ts`'s scripted reactions.
  - walkTo crosses levels only through the curated table in `lib/connectors.ts` (Lumbridge castle, Falador -> Dwarven Mine, Wizards' Tower); no ferries, and a connector outside the table fails `no-connector`.
  - Recordings (about 2.8 MB per bot-hour) and integration leftovers (`conductor/runs/it*`, and
    one `it*` account and save per integration test in the shared engine) are never cleaned up.
- **Task → agent decisions.** Tasks can only end with a RESULT. Add a way for a task to raise a
  predefined decision to the supervising agent mid-run (pause with a question and options)
  instead of failing and making the conductor re-plan from scratch.
- **Account snapshot fixtures.** Built: the save library (`conductor/saves/`, `library.ts`),
  worker accounts (`load.ts`), live snapshots and server-side logout (`save.ts`), and the gateway
  controller lease; design in `conductor/docs/parallel-bots.md`. Left:
  - Record library saves automatically at important moments (before a quest, on reaching a
    combat zone).
  - Generated saves cover levels, inventory, worn, bank, position and varps through
    `sdk/test/utils/save-generator`; add quest-progress specs as quests come up.
  - A library save per committed task, including its failure branches (full inventory, no
    tool), so smoke tests can exercise them.
  - The library records no content version: a content repack that renumbers item or varp ids
    would change what a saved scenario means. Add one if repacks start happening.
- **Cleanup: the step tick budget outlived its job.** `stepTimeoutMs` was the only way to regain
  control from an `async` step stuck on an `await`; generator steps yield at every wait, where
  stops, the watchdog and guards already act, every wait has its own budget and every op its own
  cap (`WALK_MAX_TICKS`). What the budget still catches is a step that keeps yielding and never
  returns (a loop of ops that moves the bot or the inventory, so the watchdog never fires, and
  starves step choice). Yet legitimate steps keep hitting it (mining's respawn
  wait, shop trades, smithing, long walks, each once ending `stuck`), and the fix spread budget
  bookkeeping into ops: `ctx.stepTicksLeft()`, walkTo's `reserveTicks`, callers' `AFTER_WALK_TICKS`
  sums. Proposed: raise the default to a generous backstop (about 10 min, far above any op's cap)
  and delete `stepTicksLeft`/`reserveTicks`, so walks fall back to their own cap. Alternative: drop
  the budget and make "a loop inside a step is bounded" a review-lens criterion. Touches
  `lib/engine.ts`, `lib/task.ts`, `actions/walk.ts` and `context.ts`, the walking tasks (combat,
  smithing, shop, firemaking, `lib/area.ts`) and their tests; re-review the tasks.
- **Plan-primitives follow-ups** (design: `conductor/docs/plan-primitives.md`):
  - Quest layer: done 2026-11-14 (`defineQuest`, `step`, the `journal` task; design `conductor/docs/quest-layer.md`, how-to
    `conductor/docs/plans.md` Quests; `gertrudes-cat` converted and run live). Follow-ups:
    - Convert the remaining quest plans as each is next run.
    - Browser-client journal text: its `debugInfo` lists buttons only, so the journal read is lite-client only (a `server/webclient` change).
    - Quest requirements (skills, other quests, items) declared once and checked from `lib/quests`.
    - Step skeletons generated from a quest's `*_journal.rs2` script.
    - Lite-client bug: `captureDialogToHistory` (`server/webclient/src/lite/actions.ts`) records a dialog page only when its chat
      interface differs from the last one recorded, so a message box straight after another never reaches `recentDialogs` and a
      task's `expect` cannot see it (`learnings/dialogs.md`); the fix is in `server/`, which conductor work does not change.
    - A plan the idle rail ends with an unmet `until` reports status done ("plan until not met"), which reads wrongly for a quest
      that did not finish.
    - The wiki page for Gertrude's Cat is misspelt `wiki/quests/gertudes-cat.md`.
  - Named places: done in part 2026-11-15 (`place()` in `lib/places.ts`, `tools/places.ts`; design `conductor/docs/named-places.md`, how-to `conductor/docs/plans.md` Places by name). Follow-ups: plan parameters; level-band stages; a curated table of unindexed gathering and fighting areas; the coordinates 1 to 3 tiles off a stand (plan-migration); quest-plan coordinates.
    Plan-migration near-misses (task 3 left these literal). Each `to` point listed is 1 to 3 tiles off a place's stand (file:line (x,z) d=tiles off); they may be the same spot, so check the stand in game before moving one. Four `travel` `to` points exactly on a stand (agility-from-ardougne.ts:19, gnome-agility.ts:25, iron-bulk.ts:111, khazard-superheat.ts:32) also stay literal, because waypoints were out of scope:
    - bank:edgeville-bank: agility-wilderness.ts:9 (3094,3492) d=1, agility-wilderness.ts:45 (3094,3492) d=1, giants-att-def.ts:11 (3094,3492) d=1, hill-giants.ts:11 (3094,3492) d=1, magic-blast-giants.ts:14 (3094,3492) d=1
    - bank:catherby-bank: catherby-swordfish.ts:29 (2812,3441) d=3, catherby-shark-fallback.ts:24 (2812,3441) d=3
    - range:east-ardougne: catherby-swordfish.ts:31 (2650,3295) d=3, catherby-shark-fallback.ts:26 (2650,3295) d=3
    - bank:falador-west-bank: herblore-finish.ts:9 (2947,3367) d=1, baby-blues-prayer.ts:109 (2947,3370) d=2, baby-blues-prayer.ts:115 (2947,3367) d=1, iron-varrock-99.ts:25 (2947,3367) d=1, ranged-dragons.ts:84 (2947,3370) d=2, ranged-dragons.ts:108 (2947,3367) d=1, prayer-99.ts:66 (2947,3370) d=2, prayer-99.ts:72 (2947,3367) d=1, wc-oaks-99.ts:21 (2947,3367) d=1
    - water-source:asgarnia: herblore-finish.ts:32 (2891,3438) d=1, pottery-craft.ts:67 (3038,3353) d=1, pottery-craft.ts:72 (3038,3353) d=1
    - spinning-wheel:seers-village: fletch-99.ts:53 (2711,3471) d=1, flax-spin.ts:26 (2711,3471) d=1
    - bank:seers-village-bank: fletch-99.ts:59 (2727,3494) d=1, fletch-99.ts:74 (2727,3494) d=1, flax-spin.ts:31 (2727,3494) d=1, willow-longbows.ts:33 (2726,3495) d=2
    - bank:ardougne-south-bank: knight-thieve-bankfood.ts:9 (2657,3285) d=2
    - anvil:varrock: iron-smith.ts:10 (3188,3421) d=3, iron-smith.ts:74 (3188,3425) d=1, iron-bulk.ts:10 (3188,3421) d=3, iron-bulk.ts:55 (3188,3425) d=1, superheat-mine.ts:35 (3247,3406) d=2, superheat-banked.ts:32 (3247,3406) d=2
    - furnace:lumbridge: iron-smith.ts:11 (3225,3256) d=1
    - spinning-wheel:tree-gnome-stronghold: melee40.ts:79 (2475,3401) d=3, crafting80.ts:17 (2475,3398) d=1, crafting80.ts:66 (2475,3401) d=3
    - anvil:port-khazard: khazard-superheat.ts:9 (2651,3165) d=1
    - range:varrock: earth-runecraft.ts:54 (3238,3404) d=1, earth-runecraft-28.ts:40 (3238,3404) d=1
    - pottery-oven:barbarian-village: pottery-craft.ts:14 (3086,3408) d=2
    - furnace:falador: ks-prep.ts:15 (2975,3368) d=1
    - water-source:rimmington: ks-prep.ts:18 (2966,3209) d=1
    - furnace:al-kharid: iron-bulk.ts:14 (3272,3185) d=2
    - bank:varrock-east-bank: magic-blast-giants.ts:119 (3254,3418) d=2
    - water-source:al-kharid: thieving-40.ts:20 (3292,3172) d=1
    - range:al-kharid: thieving-40.ts:29 (3271,3180) d=1
  - Task catalog: done 2026-11-14 (every param described on its schema field, `rules` and `spots`, `--list` an index and `--list <task>` an entry, a guard test; design `conductor/docs/task-catalog.md`). Follow-ups:
    - `MAX_FAILURE_DAMAGE = 2` in `conductor/tasks/thieving.ts` understates the pickpocket damage of Knights, Watchmen and Paladins (3) and the Hero (4) in the pickpocket dbrow, so a no-food run on those targets can drop below the low-HP line after one caught attempt and end "no food" where it should have waited to regenerate. The `STUN_TICKS` comment in `conductor/actions/pickpocket.ts` says 8 for every target though the Hero's stun is 10, and the task's wait of 8 + 2 ticks leaves no slack for it.
    - `fletching` stringing XP is 0.1 below the cut for willow shortbows and maple longbows; the catalog says "about the same", a wording note.
    - Game knowledge still held in catalog entries (respawn times, shops, spots) could move to the knowledge base.
    - Plan descriptions are set by all 95 plans and printed by nothing.
  - Task bookkeeping: done 2026-11-15 (`failStreak` and `TaskDef.silent` with the window computed, `waitForRespawn`, `eatStep`; design `conductor/docs/task-bookkeeping.md`). Windows that grew: herd 90 s default -> 460000 ms (a real gap: four blocked approach walks of up to 200 ticks ended the run `stuck` before herd's own reason; fixed, test in `herd.test.ts`); locate 124000 -> 380000 (a real gap: the return-to-area walk streak was missing from the hand-summed list); fletching 90 s default -> 136800 (margin only). All others unchanged. Follow-ups:
    - herd has stretches the watchdog cannot see: a wandering NPC clears the approach count, so the stretch is unbounded in theory.
    - Prayer toggles change nothing the watchdog watches.
    - fishing can in theory pass its 800 silent ticks with about six cast timeouts interleaved with spot-moved casts onto adjacent spots with no walk.
    - `conductor/test/tools/plan-view/server.test.ts` has a timing-flaky RunsStore assertion under full-suite load (seen once, passes alone).
  - Outcome codes and param naming: done 2026-11-15 (design `conductor/docs/naming-outcomes.md`): the three plans branch on `v.last.code`, `onFull` in thieving and combat, `maxWaitTicks` in pickup, unknown params refused, plan-view shows `code` and `endedBy`. Open items are under Review follow-ups.
  - Audit: places by name from the world index (216 literal coordinate pairs in training plans), plan parameters, level-band stages.
  - Migrate promoted plans to the view members and primitives (`retry`, `wait`, `defaults`, `v.said`, `v.held`) when next touched or re-run.
  - willow-burn and oak-draynor-drop count an axe with `v.inv` (the pack only), so a wielded axe reads as none and triggers a needless fetch or purchase; `v.held` (pack plus worn) fixes it, to be changed with a run.

## Max route

The plan to max as fast as possible (conductor skill: Explore, then Execute). One row per skill: the planned route
by band with its model floor (research 2026-10-23, world index; ~55-85% of floor is what bots measure), floor hours
to 99, what conductor3 measured, and the next step. Explore goals target the long poles and the unmeasured rows.

| Skill | Lvl | Planned route (bands, floor XP/h) | Floor h | Measured (conductor3) | Next |
|---|---|---|---|---|---|
| Thieving | 99 | Man 1-25 -> Al-Kharid warrior 25-40 (476-633k) -> guards 40-55 (Falador or Ardougne, 0.76-1.13M) -> Knight of Ardougne 55-99 (2.0-7.0M; food 155 lobster-equivalents/h at 55, 52 at 99) | 0.28 | thieving-40: 1-40 in 11 min; Falador guards 40-62 ~678k/h; knights 72-99 in one 17-min run (plan knight-thieve-bankfood, area (2659,3308) r20, banked swordfish/tuna): 2.96M/h = 96.8% of floor, ~1,160 gp/min | done (conductor3 2026-10-23). **conductor4 (Iron Man, 2026-12-20): plan `thieving99` 40 -> 99 + 60k coins in one 50.5-min run** (guards 40-55 175 s, travel 171 s, knights 2,565 s incl. ~12 min of coins after 99 at ~1.6k gp/min); 1-40 `thieving-40` 9.3 min |
| Agility | 52 | gnome course 1-52 (319k) -> Wilderness course 52-99 (1.58-1.91M, salmon) | 0.66 | gnome 1-52 in 550 s of laps (+37.8k, ~247k/h, 77% of the 319k floor; plan agility-from-ardougne, travel from Ardougne 107 s by the west route) | Wilderness course 52-99 next time the account is north-east (needs food; hazards) **conductor4 (Iron Man, 200 ms ticks, 2026-12-20): Agility 1 -> 99 in one 35.8-min run, plan `agility-99`**: gnome 1-52 275 s, Wilderness course 52-99 1,575 s (~2.2M/h real time at 2x), travel+bank ~296 s, 12 swordfish eaten (28 taken; no mid-course bank trip needed) |
| Woodcutting | 99 | normal trees 1-15 -> oaks Draynor dropped 15-99 (672k-1.59M, steel axe); willows only beat oaks with an adamant (88+) or rune (69+) axe, which only Smithing 71/86 or drops give | 0.72 | plan `oak-draynor-drop` (steel axe, Draynor cluster, area (3112,3240) r16): 1-50 in 328 s; oaks phase 15-50 +30.9k in 143.6 s = ~775k/h, no idle waits; whole run 360k/h incl. the axe walk (conductor3 2026-10-24); **adamant axe** (smithed: Dwarven Mine ore + coal, Falador furnace, Dwarven Mine anvil): oaks WC 51-68 +81.6k in 270 s = ~1.09M/h, ~40% over steel; three runs there were stopped by the jail guards hitting through the fence; the plan moved to the north oaks `tree:draynor-village:1` area (3095,3283) r16 (552bf14cb): conductor3w1 WC 68-74 +67.5k in 247 s, ~1.1M/h chopping, no attacks | **WC 73 -> 97 on conductor3 (draft plan `wc-oaks-99`, north Draynor oaks, adamant axe, logs dropped, 2026-10-31): ~900k/h at 73-97** (15.6k XP/min seen at WC 77; the run's own RESULT is +727,500 in 35 min = 1.25M/h average incl. the axe fetch, so the rate climbs with level and the 900k/h is the conservative figure); stopped at 97 for the dragons. 93k left to 99 (~6 min): finish as a filler when the bot waits on anything; Monk's Friend 50k + Fremennik 70k **conductor4 (Iron Man, 200 ms ticks, 2026-12-20): FM 1 -> 99 and WC 1 -> 99 together in ~33 min of play, plan `fm-wc-99`** (Bob's steel axe 200 gp, Lumbridge general store tinderbox 1 gp; trees to FM 30, Draynor willows chop 28 s + burn 27 s per 25-log haul, north oaks dropped WC 96 -> 99 ~5 min; leftover normal Logs cut willow hauls to 8 until a `burn-leftover` phase); ~2.3M combined XP/h. |
| Firemaking | 99 | trees-lumbridge-burn 1-30, willow-draynor-burn 30-99 (with WC) | 0.56 with WC | **1 -> 99 in one 50-min run (conductor3 2026-11-01, plan `fm-99`, since superseded by `fm-wc-99` and deleted, adamant axe + tinderbox from Falador West)**: 1-30 one Lumbridge cycle (8k XP, ~3.5 min incl. 140 s chop); willows 30-99 chop (3085,3232) r9, burn (3088,3247) r6: 992k in 56 cycles of 24 logs, ~48 s per cycle (~28 s chop, ~20 s burn incl. line walks), ~1.3M/h (~70% of the 1.95M floor at 99) | done; idle ticks in the burn line walk not located (step logs unread) **conductor4 (Iron Man, 200 ms ticks, 2026-12-20): FM 1 -> 99 and WC 1 -> 99 together in ~33 min of play, plan `fm-wc-99`** (Bob's steel axe 200 gp, Lumbridge general store tinderbox 1 gp; trees to FM 30, Draynor willows chop 28 s + burn 27 s per 25-log haul, north oaks dropped WC 96 -> 99 ~5 min; leftover normal Logs cut willow hauls to 8 until a `burn-leftover` phase); ~2.3M combined XP/h. |
| Fletching | 99 | cut + string at a bank 1-40, willow-seers-longbow-bank 40-99 (474 strings from flax) | 0.54 with WC | **1 -> 99 in ~71 min over 3 runs (conductor3 2026-11-01, plan `fletch-99`)**: 1-41 Lumbridge knife spawn + trees + arrow shafts (~15 min incl. the 174 s walk to Seers); 41-99 Seers willows, Willow longbow cut + strung (2,075 XP per log), 13 per trip, ~1.06M/h (55-75% of floor), banked strings (468, from the Crafting work) so the flax/spin phase never ran; trip ~90 s: chop 48.5 s (9.3 ticks/log, the bottleneck), cut+string ~30 s, bank ~12 s ; **conductor4 2026-12-20: 40 -> 99 in ~45 min (one run, Steel axe, strings from the crafting80 flax), plan revised d4ad94bee (Steel axe, bank-axe, descend, get-knife)** | done (conductor4 99). Gap left: chop is the bottleneck; a Steel axe is slower than the Adamant one conductor3 used, so a better axe for the next account matters more than the plan |
| Mining | 99 | copper/tin 1-15 -> iron from a 3-rock stand tile, Al Kharid, dropped 15-99 (679k-1.07M, respawn-bound from 57); adamant pickaxe only (3.2k, rune doesn't pay back) | 0.98 | Digsite 1 -> 85 (382.5k quest lump, ~20.7 min incl. the quest) | adamant pickaxe bought (2026-10-24); 85-99: best floors now `iron-se-varrock-drop` 1.43M at 85, then `coal-mining-guild-drop` 1.16-1.30M (8e35c441e; mithril/adamantite are respawn-bound, 215k/77k); Plague City 60k and Doric 32k are quest lumps; **99 done 2026-10-31: plan mining-wc-99 iron phase (3286,3369) r4, method iron-se-varrock-drop, 87 -> 99 in ~50 min at ~1.15M/h (adamant pickaxe), then 25 min wasted past 99 (phase had no `until`)** |
| Smithing | 87 | bronze then iron 1-33 -> superheat iron platebodies at Varrock East 33-99 (Magic alongside; ~1,055 natures, ~22k gp) | 0.64-1.15 | ks-prep bronze 1-20 (13 bars, 2,015 XP), Knight's Sword 20 -> 82 (318k lump) | Elemental Workshop done (+125.7k, 82 -> 87); 87-99 superheat: `superheat-mithril-varrock-east-platebody` 1.61M vs iron 1.55M (8e35c441e; mithril costs 804 ore + 3.2k coal + 804 natures an hour, so iron unless ore is cheap; adamant 88+ unmodelled) (Magic 44 ok for superheat 43); an adamant axe (Smithing 71) is the one smithing side-trip that pays (see Now) |
| Magic | 44 | Imp Catcher to 44, then superheat with Smithing; fire strike/bolt/blast 0.43 h as the alternative (~45k gp) | ~0.4 | Imp Catcher 1 -> 44 (21,875 XP quest lump) | **Watchtower first** (Magic -> 85; natures need Magic 66 at the Guild, none reachable below it outside the Wilderness), then ~450 superheat casts to 99 |
| Fishing | 99 | small net 1-20 -> fly fishing Lumbridge dropped 20-99 (`lure-lumbridge-drop`, 547k-2.16M; banking +10 min) | 0.53 | net 1-10 in thieving-40; lure-cook-bank cycle (tools-food) 54-68 ~551k/h, ~85% of the `lure-lumbridge-cook-bank` floor; Catherby swordfish 68-91 +466.5k in ~48 min (~580k/h, radius-5 area idle); 91-99 with plan `catherby-shark-fallback` (harpoon + shark fallback, area (2848,3427) r15): +413.5k in 28.2 min, 880k/h = 92.9% of the `swordfish-catherby-cook-bank` floor, no idle phases, fallback never needed | done. **conductor4 (Iron Man, 200 ms ticks, 2026-12-20): Fishing 92 -> 99 + Cooking 81 -> 99 in one 979-s run** (plan `catherby-shark-fallback` with fresh-start errands, 3cb971027; 131 s of it the walk from Morytania; 86 banked raw fish cooked first; 137 swordfish + 108 tuna banked for Slayer). Gap left: the Fishing Guild variant (shorter legs, unmeasured) for the route's 68-99 band |
| Cooking | 99 | lure-lumbridge-cook-bank 25-60 -> swordfish Catherby harpoon + range 60-99 (`swordfish-catherby-cook-bank`, 0.83-1.36M plus Fishing) | 0.85 with Fishing | shrimps 1-34 in thieving-40; lure-cook-bank 54-71 ~746k/h, ~80% of floor (tools-food); Catherby swordfish 71-93 +547k in ~48 min (~680k/h); 95-99 +262.5k in 186 s of cooking phases (~5.1M/h of range time) riding on Fishing | done. Cooking finishes before Fishing on this method: at 99 the plan banks raw fish and skips the range |
| Crafting | 99 | pottery 1-10 -> flax picked and spun at the Gnome Stronghold 10-99 (490k flat) | 1.3-2.0 | plan `crafting80` (Khazard shears, Ardougne sheep `npcId` 43, wool spun to 10, then the Stronghold flax loop): 1-80 in 55.8 min; flax loop 10-80 +266k in 48 min = ~332k/h, 68% of the `flax-gnome-spin-bank` floor (conductor3 2026-10-24); **conductor4 2026-12-20: 1 -> 80 in ~28 min (one run, 2x tick rate), plan revised d4ad94bee (200 Coins withdrawn for shears)** | **done: conductor4 2026-12-21 85 -> 99 by the Stronghold flax loop, one run, 901,875 XP in 78.1 min = ~692k/h at 200 ms ticks (86 cycles of ~54.5 s; waste is the staircase transitions)**. Quest Crafting XP now spare |
| Herblore | 65 | herbs from chaos druids, Edgeville dungeon (11 spawns, 0.445 herbs/kill; 126/203/247 herbs/h at melee 40/60/85; Wilderness 2 at the thugs beside them), with melee trained there (0.9-1.1M Str/h). Yanille druid warriors (Agility 40) are second, at 50-144/h; Taverley has only 6 spawns. XP per herb: 146 identify-only, 643 with buyable secondaries (eye of newt, chocolate dust), 1,261 with snape grass and limpwurt (tribesmen on Karamja give both at 37-50 and 22-30/h, and poison). Druidic Ritual 28 then 1,542 herbs: 6.2 h at melee 85; Eadgar's Ruse 80 cuts it to 4.6 h | 6-8 | Druidic Ritual 1 -> 28, Digsite 28 -> 57 (56.4k); **Taverley druids 57 -> 65 (conductor3 2026-10-31/11-01)**: kill stage (plan draft `herblore-stockpile`, area (2933,9849) r16, 4 food, Falador West bank) ~450 kills/h (8 s/kill vs the 6-spawn ceiling of ~1,080/h), 0.47 herbs/kill, ~18 herbs per 7-min trip, ~140 herbs/h incl. trips; brew (plans `herblore-brew` clean, `herblore-finish` promoted: Guam + Eye of newt at Jatix/Taverley fountain) clean 0.83 s/herb, Attack potion 625 XP, 8 per 13.8 s, brew wall clock ~265k/h incl. supply trips; **whole loop ~33k Herblore/h** (kill time 8:1 over brew; only Guam had a buyable secondary, ~240 XP per herb, no Irit dropped); ~50 clean herbs banked without secondaries | **long pole, ~19 h at the measured loop (retro #9)**: next, in order: (1) add Harralander + Chocolate dust (Energy 1,687 XP; dust 2 gp at Funch's) to the brew pairs: ~2x XP/herb, no code; (2) Eadgar's Ruse 275k (author the Eadgar free + ridge with Protect from Missiles); (3) kill-speed experiments (Experiments below); (4) limpwurt (hobgoblin 22/128, giant 11/128) would add Tarromin/Kwuarm potions (+~1,450 XP per root) but ~1,500 hobgoblin kills for the roots is no better than druids per kill: skip unless a dense hobgoblin spawn sits by a bank **Current rate (2026-12-21, worker): Edgeville ~33k Herblore/h, cleaning only (no brewing yet); the herb A/B with Harralander + Chocolate dust is the next measure.** |
| Runecraft | **99 (done 2026-12-20, conductor4)** | Rune Mysteries, then earth via Aubury's essence | 5.6 | conductor4 `earth-runecraft-28` Rc 69 -> 99 + Mining 70 -> 95 in ~2.7 h wall (~290-310k RC/h wall at 200 ms; `stats.ts --methods` 136,895/h = 83.1% of floor, methods.ts measured). Air altar first (Rc 20 -> 69, ~96k/h) while no Earth talisman: the hunt missed 3 drops to a full pack. | Done. Gap left: 25 not 28 essence per trip (talisman + stacks hold 3 slots); idle in the Aubury walk and enter-mine. Next account: hunt the talisman first (free slots), skip air. |
| Attack / Strength / Defence | 95/99/96 | cows Falador 1-25 -> scorpions Dwarven Mine 25-50 -> moss giants Kandarin (2549,3408) 50-99 (1.03-1.59M, rune scimitar); Waterfall Att/Str 83; maybe chaos druids alongside Herblore instead | 0.77 each | chickens 1-20 in 7 min (Att ~58k/h incl. the walk, Str ~110k, Def ~122k; melee-chickens); cows Falador (`melee40`, Zeke mithril scimitar, combat targetRange visible r22) Att 28-40 + Def 20-40 in 9.6 min: fight phases ~441k/h Att, ~403k/h Def, above the steel-scimitar floor (~430k at 40), no idle waits (conductor3 2026-10-24) | no scimitar hunt: mithril scimitar (Zeke), then the rune sword at 32 QP (Str 1,083k at 60 vs 1,098k for the rune scimitar); chaos druids for 50+ (herbs) |
| Slayer | 60 | Vannaka 1-60 (~1 h, no reqs) -> Chaeldar 60-99 (Lost City + Dramen staff, combat 70); HP x 10 Slayer XP per task kill, ~85k/h floor at ~7.5k damage/h; carries Attack/Strength/Defence/HP 99 (~10M melee XP) | 11-13 (estimate, unmodelled) | **conductor4 2026-12-20: 1 -> 60 (67k XP) on Vannaka + Turael rerolls, ~95 min of play incl. a gear errand (12.4k gp mithril + adamant longsword) and debugging**: scorpions (train lowest) Def 20 -> 64 + Slayer 1 -> 31 in 280 s; werewolves (Canifis `Man` -> Wolfman) 25 kills ~1,000 Slayer XP each but ~5 kills per 26 fish; moss giants 38 kills in 670 s (~600 Slayer each); Attack 64 -> 95 alongside. Blocks hit: toll gate (fixed 3b1f836cb), low-HP bank (4d62b6e21), caged Taverley lesser demons (rerolled) ; **Chaeldar 2026-12-20 22:00-22:31: 64 -> 70, ~146k Slayer/h on bloodveld (8 kills per 160 s, 80 s Canifis restock), Def 93 -> 99; died at the Morytania gate (bloodveld followed out of the Tower, eat failed 'Failed to use inventory item'), lost Dramen staff + coins** | land slayer-plan efficiency (finish attacker, nearest bank, parked spots, barrier-first) + eat-under-attack fix; D long (x1.56-2.0 kills); resume Chaeldar last per retro #6 **Current rate (2026-12-21, worker): 143.7k Slayer/h on the rework (parked fault: Chaeldar Bronze Dragons / Turael Monkeys had no spot; rework awaiting review).** |
| Hitpoints | 57 | rides along melee (3 x 99 melee gives ~993k) | 0 | - | |
| Prayer | 99 | Restless Ghost 47 (done: 20 -> 49 in 359 s) -> big bones at hill giants to ~60 -> baby blue dragons 60-99 (dusty key); Priest in Peril, Holy Grail lumps | 3-6 (retro #4: bones 109-206k/h at 99) | **baby-blue-dragons-taverley measured (conductor3 2026-10-31, plan `baby-blues-prayer`, one 25.3-min run, Prayer 83 -> 85, Def 96, HP ~80): ~112k Prayer/h (61 kills = 61 Babydragon bones at 750 XP, ~2.4 kills/min), ~253k HP/h, ~764k/h in the trained melee skill; 8 Swordfish in 25 min.** That is ~54% of the 206k/h floor. The run before it (23 min, 09:51) buried nothing (bones named `Babydragon bones`, fixed in 0643ee05b) and trained maxed Strength | **long pole**: Holy Grail done (49 -> 81, 2026-10-24); Dusty key held, gate walked (0643ee05b). 85 -> 99 is ~600k = ~5.4 h at 112k/h (HP 614k left is 2.4 h at 253k/h, Attack 142k + Defence 134k are 0.4 h at 764k/h, all in the same hours): the dragons are the critical path now, so every hour there must train a melee skill that is not 99. Experiment: Prayer/h with Attack 99 (kills die faster); **full run (plan `baby-blues-prayer` promoted 1d6bfbe0f, 2026-10-31): Prayer 83 -> 90, Att 95 -> 99, Def 96 -> 99 in ~107 min of fight, Prayer 104-112k/h = 70-77% of floor (145k/h); gap = restock walks 220 s per ~40 min + kill walking (~47 s/kill). Next: melee is 99, so the remaining 90 -> 99 (~463k, ~4.3 h) should train Ranged (or Magic) at the same time - research dispatched 13:10Z**; Ranged at the dragons (2026-10-31, 90 min): Prayer 90 -> 92 at only ~71k/h (kills slower than melee's 104-112k/h). After Ranged 99, 353k left: melee with `allowMaxed` (~3.3 h) unless Magic at the dragons pays; **plan `prayer-99` (promoted 2026-10-31: baby blues, melee `allowMaxed`, Excalibur): Prayer 93 -> 95 +91.5k in 55 min = ~100k/h**; **99 done 2026-10-31: 95 -> 98 in ~145 min (~91k/h with 5 restocks, ~105k/h fighting; the bank's 54 fish ran out at ~21 food/h), 24 fish fished+cooked at Catherby in ~5 min (catherby-swordfish with a 40-fish until), last 9k in 2 min** **Current rate (2026-12-21, worker): ~239k Prayer/h with the Dragon longsword (Excalibur ~112k/h).** |
| Ranged | 99 | chickens 1-40 (shortbow, iron arrows) -> baby blue dragons 40-99 with bones buried (Oak shortbow, steel then iron arrows from Lowe's) | 0.48 (measured) | ranged-prep chickens 1 -> 40 in 398 s (~143k/h, arrow pickup costs ticks); **plan `ranged-dragons` (promoted 2026-10-31, method baby-blue-dragons-taverley): Ranged 45 -> 95 in ~90 min, ~480k Ranged/h, ~71k Prayer/h, ~160k HP/h**; ~800 arrows used in ~90 min (300 steel in 36 min, then most of 500 iron) | 226k left (~28 min): ~300 iron arrows; the first run failed on combat's 90 s fight cap at Ranged 45 (oak shortbow), harmless at 90+. **99 done 2026-10-31: draft ranged-99 (ranged-dragons + a Lowe's iron-arrow phase, 300 arrows 2,082 gp), 95 -> 99 +226.7k in 29 min (~470k/h incl. the shop trip)** **conductor4 pipeline landed 18c66a6f7 (2026-12-21): ranged-prep, dusty-key, ranged-bow (Magic shortbow from Seers magic trees), ranged-dragons (Rapid); worker measured 1.3-1.7M/h before review; strict Iron Man own-ammo-pile rule added in review, untested live, so watch arrow loss on the first run.** **conductor4 99 done 2026-12-21 (90 -> 99, plan ranged-dragons promoted 98edc883b, Magic shortbow, Protect from Melee flick, no armour): ~1.37-1.39M Ranged/h, +~100-230k HP/h, ~35-97k Prayer/h; 750 Lowe's iron arrows for 93 -> 99 (~240/100k XP). Gaps: no prayer-restore phase (0 prayer fails preflight 10x; Druids' Circle altar (2924,3483) restores in ~2 min), Lowe's partial-fill (750/800) ends the run as failed; methods.ts floor reads 'gear has no combat style' for bow runs.** |

Model gaps the research found (fix where a route row leans on them): no walk between a site's features is priced
(multi-rock sites overstated: `iron-se-varrock-drop` 1.43M where no tile reaches all 4 rocks); `BANK_TICKS = 0`
inflates bank-standing floors (the training pages rate every Woodcutting level with a rune axe, and that is right: no
axe has a level check, `woodcut.rs2:197`; a smithed or dropped rune axe works from level 1);
Ranged and Magic combat unmodelled; no family for herblore, arrows, gems; chaos druids (and men, druids, unicorns)
are not combat npc features, and their drop table needs `%itgronigen`, which the drop varps don't set; the
combat model can't do food with no bank trip (hill giants); the stall family ignores being caught; pickpocket with food can't rate non-stackable loot; adult
dragons and trolls are ModelErrors.

Method records missing (world index data audit 2026-10-23, `conductor/docs/world-index-data-audit.md` §3; the
conductor adds them through method research, not the data fixes): the family models rate these, but `methods.ts` has no
record, so `bestMethods` can't offer them: sharks (`harpoon@76` on memberfish, Catherby and the Fishing Guild),
lobsters (`lobster_pot@40`), pike, slimy eels; every ore but iron and essence (tin, copper, coal, mithril, adamant,
gold, silver, clay, limestone, runite, blurite); maple, yew and magic trees; every stall (13 types, 17 sites; fix the
stall family's guard check first). Big-net, karambwan and lava eel catches are ModelErrors until `parseCatch` reads
their shapes. Miscellania's coal, maples and fish need the kingdom quest and lose their yield to the intercept procs.

## Experiments

- **Prayer 99 vs Slayer bone XP (retro #9):** measure Prayer XP/h from the first Slayer digest; if above ~120k/h, skip the dedicated prayer-99 block.
- **Coins target (retro #9):** after the superheat per-cast experiment, goal coins = casts x 20 gp + Herblore secondaries; stop `coins-84k` there.

- **Ticks vs minutes stop (retro #8):** rerun one plan with `--until ticks:` across a VM pause and confirm it does not fire early.

- **Superheat per-cast price (retro #7, run on a worker before step 3).** Three numbers conflict in this file: "~1.55M Smithing/h floor" (Max route), "~625 Smithing XP a
  cast for iron, ~937 with the plate" (skeptic) and "463k/h measured at 60" (line ~602), while `smelting.struct` gives iron `productexp,125` = 312 XP/bar at 25x. At 312/cast
  Smithing 551k needs ~1,770 casts, not the ~700 Magic needs, so Magic overshoots and the block may be ~1.2 h, not 1.3 h and not shorter. Measure 10 min of iron, mithril and
  adamant (6 coal) superheat + smith the bar on a worker: Smithing XP/h, Magic XP/h, gp of natures/h. Pick the ore from the numbers; fix the Max route row.

- **Method-skeptic audit, skilling (2026-12-21); decisions, reconciled with the combat audit:**
  1. **Watchtower dropped.** Magic 66 (Magic Guild natures) = Grand Tree (+53,750 Magic, 5 QP) + Witch's Potion (+8,125) + ~15k of combat casts; then superheat **iron** at Varrock East carries both: Magic needs ~690 casts from 66 (fewer with alch), and at ~937 Smithing XP per iron cast that covers Smithing's 551k. (The combat audit's "adamant ore" fix assumed Watchtower's Magic lump; without it iron is enough and its ore is the easy one.) Add the missing "mine ~600 iron and bank it" phase (~25 min); High Alch the plates from Magic 55 (+1,625 Magic, 336 gp each) to pay for natures.
  2. **QP 32 through XP quests** instead of Romeo & Juliet + Ernest: Grand Tree 5 + Witch's Potion 1 + Jungle Potion 1 + Shilo Village 2 (+96,875 Crafting) = 33.
  3. **Herblore loop unmeasured**: 247 herbs/h is modelled, 140/h measured (Taverley) -> 4 h may be 7 h; measure at Edgeville before committing (herblore author told). Chocolate dust stock 5, restock 1/100 ticks.
  4. Blue dragon hides (1 per kill, ~1,750 Crafting each as d'hide bodies) could replace the flax hour if the ranged + shield + flicked-prayer re-test pays.
  5. Coin target drops to ~15-25k once alching pays for natures.

- **Herblore (2026-12-21, plan `herblore-loop` landed 81185172d):** Taverley chaos druids, Guam/Irit brewed with Eye of newt, rest cleaned: ~850 kills/h, ~290 herbs/h, ~459 XP/herb, ~130k/h projected (5.1 h after Eadgar). Skeptic: Edgeville Dungeon druids (11 spawns, low Wilderness) for +25-50% herbs/h, and Harralander + red spiders' eggs (Edgeville ground spawns) as Restore potions lift ~459 -> ~640 XP/herb; together ~4 h -> ~2.6 h. A/B on w6 in progress. Slayer run loots herbs and secondaries. Extra lumps: Druidic Ritual 6,250, Digsite 50k, Shades of Mort'ton 58k.
- **Method-skeptic audit, combat (2026-12-21, after the melee blue-dragon miss).** Verified in server content; decisions:
  1. **Superseded 2026-12-21 by the w7 measurement (~1.28M Ranged/h with mithril at baby blues: the block is ~1 h, no gear switching in Slayer plans).** Was: **Ranged rides on Slayer** instead of the 2.3 h baby-blue block: chickens 1 -> 40 for feathers and the first levels, then a self-fletched yew (40) / magic (50) shortbow with self-smithed adamant arrows (Smithing 87; rune heads at 90) on Chaeldar tasks. Slayer XP is HP x 10 per kill whatever the style, so the 99 melee skills add nothing now. Price one Chaeldar task (ranged vs Dragon longsword, damage/h and food/h) before switching; within 15% -> Ranged is free.
  2. **Superheat adamant (6 coal) or mithril ore, not iron**: iron gives ~625 Smithing XP a cast, so 460-740 Magic casts leave ~260k Smithing short; adamant ~1,875 a cast finishes both together. From Magic 55 high-alch the plates (1,625 Magic XP, adamant platebody +7,680 gp) to pay for natures. Re-test on a worker before step 5.
  3. Slayer estimate is ~6-9 h at the measured 146k/h, not 11-13 h; upgrades in order: Dragon longsword (in progress), sharks (cooking fixed 664c991a2, slayer food list now Shark first), adamant armour.
  4. Blue dragons re-test needs: eat fix landed, Dragon longsword or magic shortbow, shield, Protect from Melee (drains 1 point / 5 ticks: only flicked or with potions). Break-even is ~90 kills/h. The anti-dragon shield does nothing at baby blues (melee-only).
  5. Cannon ruled out (750k gp, 2 XP/damage, no HP XP).

- **Nature runes self-supplied (2026-12-20, conductor4w4, generated save with a Nature talisman):** a bank -> Aubury essence -> Port Sarim ship -> Karamja ruins -> Musa ship back loop made ~780-880 natures/h (52 a trip, ~3.5-4 min, sailing and walking dominate) = ~16-18k gp/h of runes, vs Knights of Ardougne thieving ~96k gp/h. **Rejected: buy natures (Magic Guild after Magic 66).** The Nature talisman is drop-only (surface gem-table roll), so the account cannot run it anyway; law/chaos/cosmic loops price the same or worse. Plan not landed (draft kept in the author's report). Walker gap found: from Musa Point the route west round Brimhaven sticks on the (2766,3147) -> (2803,3110) diagonal; queue a walker fix after the spell-teleport change lands.

Variants worth comparing with `bun conductor/tools/stats.ts`. Each line: hypothesis, variants, status.

- Runecraft price (retro #4): **measured 292k RC/h wall (+225k Mining/h) at 200 ms ticks, 88.6% of floor** (see §Max route Runecraft row). Next gap: the walk legs (~50% of a trip); a rune pickaxe or a higher altar untested.
- Herblore after melee 99 (retro #4): hypothesis, 247 herbs/h at melee 85+ halves the 19 h pole. Metric: herbs/h of `herblore-stockpile` at melee 90+.
- Druid kill speed (retro #9): hypothesis, the stockpile stage's 8 s/kill and 18 herbs per 7-min trip can reach ~4-5 s/kill and ~25+ herbs per trip. Variants on a
  worker with the herblore save (never the main bot): (a) `respawnWaitTicks` 60 vs 0 and area radius 16 vs 9, (b) `loot: ['Herb']` only (no Vial/Snape grass: three slots and
  three pickups per trip) with 10 food instead of 13, (c) the Yanille dungeon chaos druids (11 spawns at (2613,9485)/(2614,9522), Yanille bank beside the entrance;
  Agility 56 held, entrance and requirement unverified), (d) Edgeville dungeon (11 spawns, Wilderness margin opt-in needed). Metric: kills/h as Strength XP / 2,000, herbs/kill, herbs/h incl. trips,
  from the run's `diagnostics.idleTicks`; baseline 450 kills/h, 0.47 herbs/kill, 140 herbs/h.
- Energy-potion pairing (retro #9): hypothesis, Harralander + Chocolate dust doubles Herblore XP per herb (~240 -> ~490). Metric: Herblore XP per cleaned herb over 150 herbs; baseline 240.

- Prayer rate with Attack 99 (retro #7): hypothesis, baby blues die faster once Attack 95 -> 99 and the style is not wasted on a 99 skill; 112k Prayer/h
  (Prayer 83-85, Def 96, 61 kills in 25.3 min) is the baseline. Metric: Prayer/h and kills/min over the next two 25-min runs; also bones per food. If it stays
  under ~130k/h, 600k Prayer is 4.6+ h: price the adult blue dragons (1,800 XP a bone, Dragonfire shield, same dungeon) and the Wilderness green dragons
  (modelled 170k/h, out of bounds) before committing the hours.
- Goblin mail source (retro #6): Lumbridge goblins (3254,3236) r20: mail 5/128 (3.9%), 1,241 damage / ~247 kills / 3 mails in 1,441 s (5.8 s
  = 9.7 ticks per kill, ~82 kills per mail against 26 expected: unlucky, p ~0.4%, other drops matched their rates: Water rune 16 seen
  vs 12, Bronze sq shield 9 vs 6; the questw1 461 s run was ~56 kills). Expected for 3 mails: 77 kills = ~10.5 min at that kill rate,
  and the tail is long (95th percentile ~120 kills). Alternative: Goblin Village goblins (15 spawns, x 2951-2964 z 3491-3511, 70-tick
  respawn, 12 HP each, level 5, attackable) drop it 10/128: 38 kills expected, perhaps 10 s each at 12 HP, ~6 min, beside the generals where the
  mails are handed in. Variant plan: mails phase at (2958,3501) r15 after the woad (Falador) and before Aggie, instead of Lumbridge.
  Metric: seconds to 3 mails over 3 worker runs. Do not pre-spend a tool/area search on the Lumbridge cluster: a denser one only cuts
  the walk, kills per mail stay at 26.
- Looping walk detector (retro #6): hypothesis, a displacement watchdog catches the `stronghold_ent` class within 5 min instead of 18
  (see Backlog). Metric: minutes from first repeated no-move to the kill, over the next 5 walker failures.
- Quest lumps vs grinding (retro #4): hypothesis, for every skill still under ~85 the cheapest XP is the quest list in Now;
  metric: XP per bot-minute of each promoted plan (druidic 28 Herblore levels in 9 min; Digsite Mining 1-85 in ~21 min;
  Knight's Sword Smithing 20-82 in 12 min vs crafting80 267k in 56 min). Record each lump's measured XP.
- RESULT undercounts quest lumps (retro #4): the Knight's Sword RESULT lists `+4400 Strength ... +625 Agility` and no Smithing,
  though Smithing went 20 -> 82 (+318k, progress.ts); Digsite's run 2 lists `+187 Herblore, +100 Agility` and no Mining 19 -> 85;
  the squire-finish phase has `xpGained {}`. Phase XP seems to come from XP drops, which `stat_advance` does not send. Task-author
  fix: compute plan/phase `xpGained` from the skill XP before and after (state.skills), so journal lines and `stats.ts` show quest
  lumps. Metric: a quest run's RESULT names its lump.
- Adamant axe (retro #4): one trip (Dwarven Mine: 1 adamantite ore + 6 coal, Falador furnace Smithing 70, anvil Smithing 71) then
  WC oaks/willows with it. Model: +50% on oaks, +37% on willow-burn. Measure the first oak run with the adamant axe against the
  steel run (WC 15-45) with `stats.ts --methods`.
- Smithing 82-99 with mithril or adamant bars (retro #4, unmodelled): per bar a smelt (adamant 37.5) plus a smithed platebody
  (5 bars) pays about 2x the XP of an iron bar superheated, and the ore doubles as Mining XP (adamant 95 x 25), but adamantite
  respawns in 800 ticks and rocks are few (3 at the Dwarven Mine): add `coal`, `mithril` and `adamantite` method records and rate
  them before choosing, against iron superheat (463k/h measured at 60).
- Crafting 80-99 alternatives (retro #4): the training page has only the two flax methods (490k flat); no gem, glass or hide
  family. After the Crafting quests (~530k), ~200k is left: flax-gnome-spin-bank for 0.6 h is fine; do not model more.

- Area undershoot check at the first run (retro #3): Catherby fishing r5 -> r14 and Imp Catcher r22-35 (including an r22 the
  conductor wrote into a brief) -> r55 (~30 kills/h -> ring ~19/h -> camp ~85/h) were each caught by the user, not a log. Hypothesis:
  a gather/combat task that logs "targets in view outside the area: N of M ticks" in its RESULT (the tick records
  already hold it; the runner computed it by hand after the user's message, runner turn 1522) lets the runner widen
  the area in run 1 with no user. Variants: (a) task RESULT counter `seenOutsideArea`, runner brief rule "if > 10% of
  idle ticks, widen to cover every seen target tile + margin before run 2"; (b) `combat` `targetRange: "visible"`
  (user's idea, in review) which removes the area as the limit. Metric: idle ticks per kill and runs before the area stops growing.
- Runner restart after a harness kill (retro #3): the imp run was SIGTERMed at 61 min by low-memory (another session's world
  build), the runner reported and waited for the conductor (the notice told it not to restart), cost ~2 min and a
  conductor turn; the plan was resumable. Hypothesis: a runner may resume a resumable plan once when RESULT is
  `killed by SIGTERM` and `free -g` shows >8 GiB free. Status: proposal for task-runner.md.
- Runner wait pattern (retro #5): the grail-chain runner (agent-a3143008830c82503, 175 turns, 10.3 M cache reads, 45 min) launched 28
  background commands and ended 28 turns with a text-only "Waiting." (turns 21, 23, 36, 41, 43, 50, 57, 62, 66-68, 70-72, ...), each a
  notification to the conductor; 9 were `sleep N; tail` check-ins (turns 35, 37, 42, 44, 49, 58, 59) and two `sleep 1`
  no-ops (22, 117, 148), one blocked foreground `sleep 100` (turn 57) although task-runner.md item 3 allows one check-in per NEW
  draft. Hypothesis: with a proven plan plus `--until`, zero check-ins and no text-only turns cuts runner turns by about a third.
  Metric: text-only turns and `sleep` calls per runner.
- Review delegate hygiene (retro #3): `Task-review: fishing shark fallback` (general-purpose, 354 turns, 39.8 M cache reads,
  267 Monitor calls) polled a fix author with `Monitor sleep N; echo` loops; its sibling reviews cost 0.9 M. Fix proposed in
  the task-review skill brief: "while a dispatched agent runs, end your turn; do not poll", and "never edit task files
  yourself: dispatch task-author for fixes" (the interact review committed 4778e2480 with the reviewer's own C fixes).
  Metric: cache reads per review.

- Catherby swordfish idle gaps (retro #2): the 08:12 run (87.8% of Fishing floor, 70% of Cooking) cycled fishing 152 s,
  339 s, 180 s for the same 26 fish, then 60-100 s of cook-swordfish, cook-tuna and bank per cycle (about 25% of the
  wall time not fishing). Cause of the 339 s cycle (conductor, from its ticks): no Cage/Harpoon spot in view for ~130 s while 4-5
  Net/Harpoon (shark) spots were; the fishing task's shark fallback (in review) closes it. Variants: (b) Fishing Guild sharks/swordfish
  (`shark-fishing-guild-cook-bank`, `swordfish-fishing-guild-cook-bank`: records exist, no runs; Guild needs Fishing 68,
  range and bank beside the dock) for 91-99 on a worker first; (c) cook while fishing is impossible, so shrink the
  non-fishing 25% with one cook phase for both fish. Metric: Fishing XP/h vs 561k/h measured. Needs the shark fallback
  in fishing.ts landed.
- Goal sizing (retro 07:30): hypothesis, runner overhead (0.7-9 M cache reads each, ~6 min goals) dominates at this
  server's XP curve; milestone-sized goals with a runner, and known plans run by the conductor, cut tokens per XP
  at equal XP/h. Metric: cache-read tokens per 100k XP over the next 10 dispatches. Status: confirmed on two goals (retro #2): ~1 M cache reads per 17-50 min runner.
- Thieving gp: Falador guards 540k/h with 9 trout per 6 min (~1.5 trout/min, ~280 gp/min) vs knights at 62+; measure
  knights XP/h and gp/h once at Ardougne, and compare with staying at Falador guards until 70 (no mountain crossing).

- Orphaned runner stop (retro #9): after a Claude Code restart the conductor called TaskStop on dead runner agents (turns 4492/4496) and the harness SIGTERMed their live child `run-task` (w4 Wilderness plan, 40 min cap, stopped at 28). Fix proposed in the conductor skill: after a restart never TaskStop a runner whose run-task pid is live (`pgrep`); resume a new runner that waits on the pid. Metric: `killed by SIGTERM` lines whose cause is a stop.
- Runner handback discipline (retro #7): the smithing runner called SubagentHandback with message "placeholder"
  right after launching a background run (turn 38): the harness reminder says handback is how a turn ends, and
  "end your turn and wait" in task-runner.md reads the same. The tool then refused the real report. Fix proposed:
  task-runner.md items 3/4 say "end your turn with one plain line of text; SubagentHandback only for the final
  report". Metric: handbacks without a RESULT in `reported`.
- Smithing bulk vs loop: measured (retro #8): iron-bulk 112k/h incl travel vs iron-smith 140k, so bulk iron is not the route. Next: steel bars on a worker (coal from the bank, Mining 99), per-phase ticks, vs Ring of Forging iron; target >300k/h. Status: not started.

- Skill speed ranking at the current levels (XP/hr): Thieving guards 1.27M (with food), Mining iron adamant
  875k, WC oaks 780k, Cooking pot 345k, Smithing 140k, Fishing 95-200k, Crafting 65k, Fletching 70k.
  Hypothesis: Agility (Gnome ~2.2k XP/lap) beats the slow ones at level 1. Status: measure on the first run.
- Fletching: arrow shafts are the slowest gain. Hypothesis: shortbow/longbow (u) on oaks is 2-4x
  XP/log. Variants: shafts vs oak longbow (u) at Fletching 30+. Status: untested.
- Crafting past 35: pottery caps near Crafting 40 for useful XP; compare leather/gem cutting. Status: untested.
- Combat target: chickens Def 108k/h, Str 83k/h, Att 55k/h vs 300k-1M/h for gathering. Hypothesis:
  cows/goblins and a better weapon give 3-5x. Status: untested; run after Ranged/Magic.
- Mining rock: iron with the adamant pickaxe ~875k/h vs bronze 541k (different start level). Next: coal
  and mithril at 55-70+. Status: iron done.
- Woodcutting: oaks steel ~780k/h done; next willows/yews at WC 60+ and an oak -> bank loop vs drop.
- Firemaking: line burn: 26 logs Lumbridge field 5 lines 91.6s -> 9 lines 79.6s once wall edges are
  checked (author result). Compare against sidestep at the FM 60+ rate. Status: pending review.
- Cooking at the Lumbridge Cooking pot beats the range (west-side unreachable); done (345k/h).
- Tool tier skipping: steel axe done; test steel -> mithril directly beats stepping.
- Smithing method: iron kiteshield loop 140k/h (bars 50% smelt fail) vs smelt-only 131k/h. Variants: ring of
  forging, steel bars (coal), smithing bigger items per bar (platebody 5 bars). Status: untested.
- Tick-perfect pass on combat (priority): from a `melee40` and `ranged-magic` replay compute idle ticks per kill
  (walk, loot, eat, bury, re-target). Spot search for cows/goblins vs stronger targets (hill giants, guards)
  and weapon tier; A/B on a worker at one spot. Metric: XP/h per skill. Status: not started.
- Tick-perfect pass on willow-burn and Fishing/Cooking (cheap, ~1 h each left): burn line next to the trees,
  cook while fishing. Status: not started.
- Hand-curated connectors (`lib/connectors.ts`, 176 lines; Wizards' Tower door c0593d7f1, Taverley 2026-10-16)
  have cost two blocked goals. Hypothesis: the world-index phase 2 spec (connectors from the scripts) removes
  the class; schedule it before the next quest goal. Status: spec drafted, not authored.
- Runner process: plan-first from loop 1 and run to goal in the background. Metric: plain runs per goal
  and idle minutes between a RESULT and the next run (journal `at` gaps). Status: after the checklist
  restructure (retro #4) and `--objective` auto-journal; measure on the next three runners.
- Chain robustness: plans (`when` predicates on inventory) replaced numbered chains; one failure
  mode left: plan `when` bugs (pottery-craft craft-bowl matched an unfired pot). Status: watch.

## Review follow-ups

Review findings `task-review` deferred because their fix needs work outside the reviewed change
(most findings are fixed in the same pass).

- agility: the eat-fail count is not cleared by a successful eat (`keepOnSuccess` keeps the old behaviour), so three failed eats that are not consecutive end a lap run with a text that says "in a row"; fix is to drop `keepOnSuccess`, a behaviour change that needs its own test
- shop: ignores `at.level`, so a shop on plane 1 (Tree Gnome Stronghold grocers) needs a `travel` with `level: 1` phase first (herblore-energy 2026-11-01; contract)
- combat: the smoke itest "stopOnDialog beats Sir Mordred" failed in its follow-on `talk` ("continue-dialog: no dialog is open to continue") during the 3ddba6293 review; not run against HEAD, so unknown whether it predates it (robustness, test)
- walkTo: the Wizards' Tower stairs/ladder room (x 3103..3107, z 3159..3163) is entered by a diagonal elf door (3107,3162) that `sdk/collision-data.json` lacks, so `collisionPaths` finds no route in from outside and `walkTo` into the tower ends `no-path` (connectors work from inside the room); needs diagonal-door support in the SDK collision data or in `walkOnPlane` (game G3)
- combat itest: the Mordred case's bot is left standing by Sir Mordred after the run; he respawns (100 ticks), attacks it, and the logged-off player cannot leave combat, so a combat smoke re-run within a few minutes fails `no free reachable Sir Mordred` until that player dies; needs integration-harness teardown that moves or logs out a fixture bot left in an aggressive NPC's range (contract T8)
- walkTo: connector `hazard` is only logged (`walk: WARNING at ...`); add an opt-in `WalkOptions` gate (e.g. a combat floor on the Falador mine stairs: scorpions hunt combat 28 and under) that returns a distinct reason, and make the shop task use it before walking into the Dwarven Mine; touches tasks outside the walk change (safety S1)
- combat itest: "a stop that lands mid-fight ends after the fight settles, and the next run starts" asserts a duration > 5200 ms that the 200 ms/tick engine misses (4793 seen 2026-12-20, test untouched by 48e1a19eb); express the threshold in ticks (contract T8)
- walkTo: a quest-stage gate above the quest's completion value (`quest:priestperil>=61`, the holy barrier; `quest:mm>=10`) is met only when the caller lists it in `met` (lib/account.ts `meetsToken`), so a walk through one for an account with the quest done but the token unlisted ends a bare `no-path` that does not name the gate; make the no-path diagnosis name the unmet requirement tokens of the dropped edges, and have the first task or plan that crosses the barrier or goes to Ape Atoll pass the token (robustness R6)
- crafting: station helpers (find/walk-to wheel and oven) are local copies of the ones in smithing.ts; refactor both into lib/ (touches smithing.ts, out of the crafting review's scope) (code-quality Q4)
- fishing: learnings/fishing.md:76 labels the Al Kharid spot (3267,3148) Lure/Bait but map data says Net/Bait (npc 330); River Lum Lure/Bait spot (3238,3252) and the Draynor four hop tiles + dark-wizard hazard are missing (contract T6)
- bank: `bankInView` in `tasks/bank.ts` (/^bank booth$/, /banker/) is looser than `findUsableBooth` in `actions/bank.ts` (bank chests, Closed booths, usable options); export one shared predicate from the action so the no-walk shortcut cannot skip a walk and then fail no-bank-found (game G3, contract T5, code-quality Q3).
- Knowledge: `learnings/banking.md` lacks the stand tiles in `lib/banks.ts` (Varrock East verified by smoke 2026-10-10T01-34-59-869Z-bank; Falador West/East, Edgeville map-data only; Draynor/Al Kharid skip reasons) (contract T6).
- essence-mine: done 2026-10-16: `interactNpc(npc, option)` is in `conductor/actions/interact.ts` (with tests) and the Aubury Teleport uses it; the other raw `interactNpc` sends (bank, shop, fish, attack, pickpocket) still inline theirs.
- Knowledge: no `wiki/skills/runecraft.md` or learnings entry for the essence-mine landing spots, the portal exit coord (defaults to Sedridor when unset), or talisman-on-ruins entry (contract T6).
- interact/talk: `at.met` (lib/spot.ts AtSchema, requirement tokens such as `quest:priestperil>=4` passed to the walk) reaches both tasks but neither description mentions it; add the sentence from travel's description (interact.ts/talk.ts were owned by other changes during the quest-routing review) (contract T3).
- Engine/lib: `Counter` has no read method (tasks read with `add(0)`); add `value()` (shop review).
- Lib: pickup and fletching copy the same `attacked` step (fail on any `inCombat`); make it a
  shared guard in `lib/interrupts.ts` beside `underAttackGuard` (code-quality Q4, contract T1).
- Actions: the fletch op (`conductor/actions/fletch.ts`, ported from `bot.fletchLogs`) clicks the
  product's make-1 button, so the fletching task cuts one log per call (~4 s/log against 0.8 s);
  add Make 10 / Make X to the op and let the task batch (game-semantics G5). No SDK change needed.
- Lib: `tools/lib/saves.ts` builds its own copy of the engine XP table (`LEVEL_XP`, tenths) and a
  private `levelForXp`; have it use `xpForLevel`/`levelForXp` from `lib/xp.ts` (scaling tenths)
  and drop the copy, which also gives the `lib/xp` exports a caller outside their test
  (code-quality Q3).
- Knowledge: `learnings/hazards.md` has no White Wolf Mountain entry (white wolves lvl 25/38 attack combat-22 bots on the Lumbridge -> Gnome Stronghold route; the `travel` task takes the HP hit and relies on carried food; ~8 HP lost over a 270 s run with 10 shrimps eaten) (safety S1).
- Actions: `clean` (dialog text strip) in `actions/gate.ts` duplicates `actions/climb.ts`; export one shared helper (touches climb.ts, out of the travel review's scope) (code-quality Q3).
- Lib: thieving copies combat's `foodInInventory`/`wantsToEat` (`tasks/combat.ts`); move both to
  a shared `lib/food.ts` taking `{ food, eatBelow }` and have both tasks import it (contract T5).
- Brief accuracy: the conductor's dispatch told a runner "Falador has a furnace, an anvil" (false: no
  Falador anvil, `learnings/smithing.md:48`) and cost it ~25 turns; briefs state only facts a page confirms.
- World index: make a new unreached site a `bun wiki/world/build.ts --check` failure, as the report is expected
  to be empty (`build.ts` prints it as a warning only).
- World index: derive the moves of side-effect gate candidates, which give no edge (`reach.ts` takes only
  `kind: 'gate'`): the Dwarf Cannon cave (`mcannoncave`, `mcannon_cave.rs2:10`), the Regicide pit traps
  (`quest_regicide.rs2:239`), the desert mine cart (`quest_desertrescue.rs2:829`), the Underground Pass pipes
  (`upass_pipe4`, `upass_pipe6`).
- World index: give the desert mining camp's mine doors (`thttmineentrance*`) their teleport into the mine
  (`quest_desertrescue.rs2:435`); their gate rows have no `to`, so the fill crosses them as a surface door.
- World index: Holgart's boat to the fishing platform (`holgart_ardougne.rs2:105`) as a curated crossing under
  its Sea Slug stage; it is in `TRANSPORTS_OUT_OF_SCOPE`.
- World index: settle the Underground Pass obstacles: the spear traps' and collapsed bridges' moves no bound run
  settles (`upass_obstacles.rs2:150`, `:368`), then recheck the three pockets' entries.
- World index: the Kharazi jungle cuts as chained moves: each cut moves the player two tiles on, onto open ground
  or the next jungle loc (`jungle_tree.rs2:141`, `:149`), and the locs stand on tiles the map flags blocked, so
  the `opens` rows free no way through.
- World index: approach-op gates used from range get their stands from the script: the Baxtorian Falls crossing
  rock is thrown from the bank 8 tiles north (`quest_waterfall.rs2:222`), so its row derives no landing and the
  islet the overhanging tree's rope row is used from (`:254`, landing on the ledge) is never reached; the
  Underground Pass guide rope is shot from z 9720 on (`upass_bridge.rs2:38`) while the tiles beside it are the
  chasm's.
- World index: the Hazeel Cult sewer raft as a crossing behind puzzle state: it reaches the passage's end only
  with all five valves turned right (`quest_hazeelcult.rs2:38`).
- World index: the Regicide dense-forest crossings at (2165, 3189) and (2173, 3156) exactmove onto tiles off
  walkable land (`quest_regicide.rs2:462`), which leaves tree:tirannwn:1 unreached.
- travel: `tasks/travel.ts:23` keeps its own `GATE_STAND_TOLERANCE`; import it from `actions/gate.ts` (code-quality
  Q3, from the gnome-exit fix).
- travel itest "enters the Wilderness only with wilderness: true" can flake: its 10 HP save is attacked in the
  Wilderness and ends `interrupt:low-hp` (run itpt9hcvdl8e, 2026-10-22); give the fixture more HP or food.
- World index: `distance.ts` `nearestSinks` ignores sink use gates (`gates.ts` USE_GATES): `furnace:falador:0`'s nearest anvil is Doric's quest-locked `anvil:asgarnia:1`, priced with no requirement; method records name their step sites explicitly to avoid it.
- World index: random landings at their chance-weighted mean and teleports at their script ticks are applied to method legs only (`model/legs.ts`); `distance.ts` nearest-bank figures still use the worst-landing pricing (out of scope of phase 3b).
- World index: random-landing rows from sources other than npc-teleports carry no `chance` (equal weights); a leg needing two random rows falls back to the whole-graph price; coin requirements may count more than once across landings.
- World index: measured figures pending (seed from `stats.ts --methods`, or `--phases` where a prologue ran): `agility-gnome-course` and `earth-runecraft-aubury-essence` (prologue runs; `--phases`), `agility-barbarian-course` (no plan), `iron-se-varrock-smelt-lumbridge-kiteshield` (no usable run; one 0.03 h run at 99.8% of floor: recheck), `trees-lumbridge-burn` (no runs).
- willow-longbows: the floor cuts and strings each bow as it is chopped (26 logs a trip) where the plan carries 13 strings and chops 13 a trip; a plan lever.
- Levers, not model gaps: the Wilderness ridge gates (excluded from the `agility-wilderness-course` lap floor; the agility task crosses them each lap) and the runecraft landing (the floor takes the mean over the mine's landings, about 150 tiles from 22 squares; the plan mines whichever rock it finds).
- Phase 4 note: the Wilderness combat opt-in comes later, with Prayer (user decision).
- combat task (tick-perfect): the between-kill overhead at the hill giants is 16.4 ticks measured against 7.5
  modelled (Task 8 calibration, 72 kills over runs itbxt3d6mz3d, itjtbdy3yqle, itfdyu1jmi8j): the walk to the bones,
  the pickup and the bury run one after another, leftover bones are buried too, and the next attack comes 2-3 ticks
  after the decision. The world index calibrates the fight only; this is the task's to close.
- combat task: the low-HP eat double-sends. In run itfdyu1jmi8j/2026-10-23T02-38-12-489Z-combat the guard sent Eat at
  tick 501 and again at 502, inside the eat delay, so the server refused the second and the run ended "could not eat
  Lobster: Failed to use inventory item"; the same ended the first calibration's run 2, one outside the pooled three.
  Gate the second eat on the first's effect.
- combat: the `visible` target mode is uncommitted (in review) in the tree (combat.ts, combat.test.ts, combat.itest.ts);
  the Mordred/Monk itests failed in default mode when authored (unverified against HEAD): re-run them on HEAD before committing.
- Plans: promote `imp-catcher` camp variant only (the roaming ring plan in `conductor/runs/conductor3/plans/` stays a draft: ~19 kills/h).
- Runner token use (retro #3): after the 2026-10-23 prompt fixes runners cost 0.1-0.9 M cache reads (fishcook99 0.34 M, imp roaming
  0.92 M, resume 0.10 M) against 5-14 M for the three before (thieve-55 13.9 M, melee-20 9.1 M, crafting80 6.9 M). Fixed; the leak
  moved to review delegates (above).
- Naming and outcomes: selector names are kept (`npc`, `target`, `name`, `item`, `food`, `product` mean different kinds per task).
- Naming and outcomes: the op reason synonyms are kept (about 90 values; the groups are in `conductor/docs/naming-outcomes.md`).
- Naming and outcomes: more codes are added with the plan that needs one.
- shop: still walks with its own `{x, z}` `at`; it could move onto the shared walk step and `AtSchema`.
- under-attack guard: the stalled-fight ending shares the code `attacked`; a plan that wants to tell it apart needs its own code.
- monks-friend: the door phase no longer fires after a failed walk whose reason said "unreachable" (not run live).
- troll-stronghold: a `dad` fight failing with "dialog open before any fight" now takes the generic dialog phase (not run live).
