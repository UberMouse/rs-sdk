# Investigation angles

The retrospective's log of ways to look for problems. Each retrospective asks the routine questions, carries out
at least one angle not yet in **Tried** (one it invented counts; so does one from **Untried**), and updates both
tables. One row each; details go in the roadmap or a knowledge page.

## Routine questions (every retrospective)

Taken from what the user had to point out on the conductor4 run.

| Kind | Question | What the user caught |
|---|---|---|
| Rules | What does `server/content` allow that we never do? Read the scripts behind the three costliest activities. | prayer flicking, quick prayers, faster ticks |
| Strong player | For each slot, style, stand tile, stop in an errand: what would a veteran do? | mithril armour while ranging, no dragonfire shield, iron V rocks, buying runes and arrows in one visit |
| Looks stupid | Per activity, what is the yield per trip and XP per tick, and would a watcher wince? | 2 free slots for essence, coins banked every 300, food not banked, idle fishing |
| Cheaper feedback | What makes a test or a run slower than it must be? | tick speed, more instances, 1-minute plan tests |
| Own process | Which finding did the user make that no check of ours could have? Add the check. | watchdog, code habits, slow reviewers |
| Start again | With today's corpus, what would we build differently? | declarative plans, functional core |
| Is it true? | Which generated or remembered fact does a run lean on, unchecked? | Catherby spots, sheep without wool |

## Tried

| Angle (date) | Question and data | Found | Repeat |
|---|---|---|---|
| Spend ledger (12-23) | Where did each coin go? Inventory and shop deltas in conductor4/5 tick recordings | c4 spent 291k, c5 312k: Dragon longsword 100k (6k ticks at the route's 0.06/coin, 10k at recorded knight gp), natures 73-76k, law 48k, rune pickaxe 32k. The longsword's value is still "prove first" in `speedrun-route.md` and was bought twice | after each full run |
| Server floor (12-23) | Ticks between XP drops against the server script's delay | Harpoon catches land every 6 ticks (2,100 intervals), the script's own floor. Standing stringing ran 2-3 ticks a bow and mixing 2 a potion against a cap of 5 sends a tick; today's held queue gets about 1. Gathering rolls on `%action_delay = map_clock`, shared with other actions (tick manipulation, untested here) | when a method or op changes |
| Run energy (12-23) | Moving ticks at walking pace with no energy, conductor4/5/c5fresh recordings | Nothing: no walking tick had energy under 1; one-tile steps are agility obstacles | only if agility order moves late |
| Best against usual (12-23) | Repeats of one activity compared, 11,190 runs (`.durable-state/spreadhunt/`) | Flicked swings slip at 100 ms ticks (16.4-17.2 per 100 ticks against 19.1-19.4), so 100 ms Slayer rates read low; Slayer without law runes walks legs of 323-595 ticks instead of 134-204; the Taverley prison door waits out 20 ticks in 114 of 154 crossings; Dramen staff left wielded | after each full run |
| Claim debt (12-23) | Every unproven number the route leans on, against the recordings (`.durable-state/claimdebt/`) | The route is about 366k clean, not 335.7k: Eadgar's Ruse 10,550 not 4,500, Slayer 86.6-92.6k/gh not 100k, overhead 11% not 2.5% (`route-joint.md`) | before the route is re-solved |
| XP source sweep (12-23) | Every `stat_advance` against the route's methods (`.durable-state/sourcesweep/`) | Nothing large: Edgeville monkeybars from Agility 16 to 52 save ~475 ticks (0 with an early Tourist Trap); wine, skullball, gnomeball, arena spikes, `watchshortcut` rejected with their arithmetic | when upstream content changes |
| No-delay census (12-23) | Every held, use and button script with no `p_delay` | A second held use per tick saves 0.5 a use, only while standing: likely under 500 ticks on the route | if a recording shows thousands of standing uses |
| Near misses (12-23) | Ticks with HP within one or two hits of an attacker present, 2.7M recorded ticks (`.durable-state/nearmiss/`) | 19 of 30 deaths followed a failed run's blocking screenshot (fixed in c531806c0); about one death expected in a full run (0-3). A phase that fails under attack gets one eat; prayer running out ends the run mid-fight | after each full run |
| Random stretches (12-23) | 47 random 200-tick windows read as a strong player would, each pattern then counted over 984k ticks (`.durable-state/randomwatch/`) | The client publishes before the tick is fully read, so bots may act a tick late (under test); free targets clicked while another monster attacks; packs full of uneaten fish block herbs | every retrospective, new seed |
| Server's complaints (12-23) | Every game message in 3,544 recordings, then streaks of one message | 910 refused attacks on a guard dog (2,767 ticks) with no detector; "already under attack" streaks 1,253 ticks | after each full run |
| Swarm waits (12-23) | Each agent's wall time by check, sub-agent and sleep, from transcripts | 58% of review time has a check in flight; a wait for 5 GB free in ten briefs; lens reviewers running the gate | while several agents land at once |
| Orphan methods (12-23) | Every plan no `routes/ironman*` reaches, against the methods the budget assumes | 74 of 139; `yew-alch` and `entrana-glass` proven live and unused (~18k and ~5k ticks) | when a plan is proven or a route part lands |
| Estate audit (12-23) | What is left in bank and pack at a run's end or now, priced in ticks to gather (tick recordings); eats against HP missing | 280-440 cooked fish unused (tuna no gate counts), 42.7k coins (conductor4); overheal negligible | after each full run |
| Counted against eaten (12-23) | For each consumable, the item list each gate counts against the list each consumer takes | `food-stock`, goutweed, `dk-prep` count or eat Swordfish/Shark only | when a supply gate or eater is added |
| Known and unused (12-23) | Measured rates in `learnings/`, `wiki/skills/`, `route-joint.md` against the methods the route legs run | At 14:10Z on 12-22: Bone Yard Prayer (~11k ticks) and tick3 (~5-7k) built and measured, on no route leg (both are in route plans since) | when a method is measured |
| Promise audit (12-23) | Each tick saving landed since 12-21 against later recordings and fresh-account legs | Per-op promises held where a later run exists; grind estimates sum right (-1%), quest legs +21%, mostly failed runs; most perf commits had no later fresh-account leg | after each fresh run |
| Stale plays (12-23) | Plans committed after the fresh account last played them | 15 of 37 at 14:10Z on 12-22 | while a fresh run exists |
| Leftover processes (12-23) | Background commands of subagents still writing after their report (805 reported agents) | 18 of 204 that used them; 16 of 22 commands are idle wait loops, one CPU hog (6-shard scan, 35 min); `pgrep -f verify` waits ran 43 min to 8 h | if slot waits grow |
| Real-server premortem (12-23) | What voids, charges or stops a 400 ms run among players | Another player's loot and overstocked shelves void an Iron Man; ticks stood logged in are charged, logged out is free | before each real run, after each upstream sync |
| Server-branch walk (12-23) | Each op's trigger script for branches others or an earlier act set, joined to who stands there | Abyssal demons: 36 players on 6 spawns; a Baker opened after a theft; another's Tree Spirit | per new plan, before each real run |
| Drop ledger (12-23) | What each kill dropped against what was taken (`[loot-skip]`, buries) | 137 Babydragon bones left with a full pack, ~3,300 ticks | after every Slayer block |
| `%action_delay` census (12-23) | Every setter in `server/content`, for tick manipulation | None beats essence's 3 ticks or the temple's 4 | when upstream content changes |

## Untried

| Angle | Question, data, hit | Likely prize |
|---|---|---|
| Rival's splits | What per-skill rates does the record run (32h 17m) imply; which skill are we furthest from | large: says where to look |
| Luck budget | P90, not mean, of drop-gated steps (talismans, keys, seeds) in the runs | failures, hours of tail |
| Stops per 10k ticks | Unattended stops per route-length and the cost of each recovery (reliability engineering) | 42k overhead |
| Stock dwell time | Items gathered long before use, or never (lean: work in progress) | medium |
| Unlock lag | XP earned on an old method after the better one unlocked | small to medium |
| Never-run code | Task params and branches no recording ever took | code to delete, latent failures |
| Counterfactual replay | `replay.ts` with a changed rule over old recordings: ticks where it decides otherwise | medium |
| Order constraints | Which route orderings the server scripts really require | medium |
| Agent economy | Tokens per tick saved, by dispatch type | tokens |
| Hand-off loss | What a brief or report dropped that the next agent had to find again | waste |
| Refused clicks without a message | UNSET_MAP_FLAG / `opRejectedCount` streaks, same method as the server's complaints | unknown |
| Route ledger | Simulate parts 1-9 as supply and demand from measured use; where does a balance go negative or end in surplus | medium, and catches stalls |
| Errand adjacency | For each buy or gather, which earlier leg passes within 100 tiles of the source (the bread case) | small to medium |
| Quest-leg anatomy | For each quest leg over estimate, split ticks into walking, fighting, dialog and failed runs | medium: quest legs are +21% |
| Unused params | Task params that save ticks (`tick3`, `carry`, `takeDrop`, `flick`) against the plan phases that could pass them and do not | medium |
| Refusal drill | Replay each leg with the server answering "no" once per op (sold out, busy, taken): which phase comes next | stops and loops |
