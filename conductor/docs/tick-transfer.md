# Do tick counts transfer between tick lengths?

**Yes from 100 to 400 ms on this machine, for click-paced work and short fights. No at 50 ms.** Counts measured at
100 or 200 ms are a fair budget for the 400 ms server, provided the bot's network delay fits inside a tick (see
"Real server": that is the part that can cost ticks).

Measured 2026-12-22 on worker conductor4w5, isolated instance 3, 1,500 ticks a run, every run of a method from the
same generated save. Load average (16 cores) was 10-43, other agents' work, so the 100 and 50 ms figures are
pessimistic for a quiet machine.

- knights: `thieving` Knight of Ardougne at Thieving 99, area (2660,3306) radius 14.
- cooking: raw lobster at Cooking 99, Catherby range and bank, looping.
- fights: one chicken (`combat`, 99 melee, rune scimitar), then wait for the combat flag, looping.

## Results

XP/tick, attempts and load (mean 1-minute load average) are per run; the gap is ticks between XP drops.

| method  | tick ms | runs | XP/tick       | median gap | mean gap         | attempts (or kills) per 100 ticks | load       |
| ------- | ------- | ---- | ------------- | ---------- | ---------------- | --------------------------------- | ---------- |
| knights | 50      | 1    | 387           | 3          | 5.26             | 20.0                              | 36         |
| knights | 100     | 2    | 720, 636      | 2, 2       | 2.91, 3.26       | 36.0, 32.3                        | 10, 25     |
| knights | 200     | 2    | 525, 605      | 2, 2       | 3.97, 3.44       | 27.1, 30.5                        | 13, 43     |
| knights | 400     | 3    | 629, 614, 607 | 2, 2, 2    | 3.33, 3.41, 3.36 | 31.5, 30.9, 30.9                  | 13, 16, 28 |
| cooking | 50      | 1    | 392           | 5          | 6.88             | 13.1                              | 39         |
| cooking | 100     | 2    | 560, 548      | 4, 4       | 5.16, 5.28       | 18.7, 18.3                        | 10, 22     |
| cooking | 200     | 2    | 559, 560      | 4, 4       | 5.17, 5.19       | 18.6, 18.7                        | 17, 40     |
| cooking | 400     | 2    | 560, 560      | 4, 4       | 5.26, 5.16       | 18.7, 18.7                        | 21, 23     |
| fights  | 50      | 1    | 22.2          | 7          | 11.7             | 7.4                               | 32         |
| fights  | 100     | 2    | 24.1, 27.1    | 6, 7       | 11.1, 10.0       | 8.0, 9.0                          | 27, 23     |
| fights  | 200     | 2    | 25.4, 26.8    | 7, 6       | 10.9, 10.3       | 8.5, 8.9                          | 32, 23     |
| fights  | 400     | 2    | 28.0, 27.8    | 7, 6       | 9.4, 9.3         | 9.3, 9.3                          | 26, 20     |

- **Cooking** is deterministic here: 280 fish a run at 100-400 ms (one 100 ms run got 274, from late sends), 196 at 50.
- **Knights**: a cycle with no stun and no walk is exactly 2 ticks at 100, 200 and 400 ms and 3 at 50 ms. The
  totals differ by stuns and by walking after knights, not by tick length.
- **Fights**: start to kill is 4-5 ticks at every length. After a kill where the chicken had hit the bot, the wait
  costs 31 ticks at 50-200 ms and 20 at 400 (the settle phase itself 21 and 10), so fast servers overstate it.
- Body-runecraft, one 100 ms run only: 8 trips, median 180 ticks.
- Prayer-flick combat (conductor4w3, 2,000 ticks, one run each): 100 and 400 ms match (644 and 645 flick
  interrupts, 103 and 101 kills).

Runs: cooking-400 run 1 was live while the machine slept (00:32Z to 10:14Z) and is discarded; the two 400 ms rows
are its repeats. Commits: c1b3c77e9 to 9aa404445; thieving, cooking and the walker did not change between them,
`combat` did (ec8601112, after the 200 and 400 ms fights).

## The route's biggest blocks at 400 ms with 215 ms delay

Measured 2026-12-23 at d3e1c6891. **None of the seven is more than 5% slower.** Each block was played twice from the
same save with the same plan, `--until ticks:1500`: on a `--fast` stack, and on an ordinary 400 ms stack with a TCP relay
between the lite client and the engine (108 ms each way, ±15 ms, 1% of packets 150 ms later; gateway local). Both arms
published at tick-end. Ticks and XP are the change in the save from just before the run to just after it, XP in the
save's own units. One run an arm, three for knights; load 7-21 on 16 cores.

| block                                   | ticks (fast, delayed)  | recorded on `--fast`                                           | same save, `--fast`            | 400 ms + 215 ms                | difference                  |
| --------------------------------------- | ---------------------- | -------------------------------------------------------------- | ------------------------------ | ------------------------------ | --------------------------- |
| Slayer from 85 (hellhounds, flicked)    | 1,570, 1,555           | 15.1 Slayer XP/tick (c5time5 slayer-85 to -90)                 | 17.7 (17.9 a fight tick)       | 17.2 (18.2)                    | -3.2% (+1.7%)               |
| body-runecraft, after the Law trips     | 1,505, 1,507           | 25.1 Runecraft XP/tick (c5time5 law-trips-done to water-short) | 23.9                           | 23.9                           | 0% (XP of all skills -1.4%) |
| goutweed/herblore loop, its first 1,500 | 1,516, 1,509           | 30.3 Herblore XP/tick (c5time5, the whole leg)                 | 1,411 ticks to the same point  | 1,413                          | +0.1%                       |
| ghasts by bow                           | 1,580, 1,586           | 66.3 Ranged XP/tick (c5time5 ghast-start to ranged-99)         | 57.5 (walk in and bank)        | 58.1                           | +0.9%                       |
| Bone Yard Prayer                        | 1,619, 1,626           | 28.4 Prayer XP/tick (c5time5)                                  | 20.3 (24.1 while gathering)    | 20.6 (24.7)                    | +1.5%                       |
| Knights of Ardougne, three runs         | 1,510 each, 1,511 each | 694.5 Thieving XP/tick (c6fresh1 opening-coins)                | 724.8, 668.9, 688.6 (mean 694) | 687.7, 654.5, 737.0 (mean 693) | -0.1%                       |
| Mort'ton temple, from the start         | 1,504, 1,507           | 107.5 XP/tick (c6fresh1, the whole leg)                        | 51.2                           | 52.0                           | +1.6%                       |
| Mort'ton temple, its middle             | 1,505, 1,508           |                                                                | 152.0                          | 151.7                          | -0.2%                       |

- The recorded rates are longer stretches of the leg by older code; compare the two arms, not a sample with a recording.
- **Slayer**: the -3.2% is this harness, not delay. The delayed bot stood logged in among the hounds for a few seconds
  before its run (a fast stack's world stands still then), so its first `slayer-check` was refused in combat and about
  90 ticks went on getting clear. Once fighting it lost 1 prayer point in 1,463 ticks: the flicks landed.
- **Goutweed/herblore**: XP comes in lumps at each brew, and the delayed sample stopped just before its third, so XP
  over the 1,500 ticks reads -19%. The phases both arms finished took the same ticks.
- **Knights**: the earlier gap does not show. Three runs an arm differ among themselves by 12% (stuns and walking).
  The delayed rows under "Real server" were taken with the older publish mode.
- **Route**: with no block over 5%, the 244,658 ticks of `route-342k.md` stand. Applying the point differences to the
  seven blocks (170,953 of the ticks) would take off about 1,500, which is inside their noise. Not covered: a gateway
  on the remote server (above, a tick more on every click), and the 3-tick methods.

## The 3-tick legs at 400 ms with 215 ms delay

Measured 2026-12-23 as the seven blocks above: one mid-leg save per leg, the 3-tick method already running, the same
plan, 1,500 ticks. XP a tick, one figure a run. "Before" is 2612cc549, each of a beat's packets sent on its own; "now"
sends a beat as one batch (3c30023e6) and, for fm-wc-99, has the walk fix below (60f54f99a).

| leg (the beat)                                | `--fast`                   | 215 ms delay, before | 215 ms delay, now |
| --------------------------------------------- | -------------------------- | -------------------- | ----------------- |
| harpoon-99, harpoon and cooking (every tick)  | 343.2, 354.5, 332.6, 351.5 | 276.9, 298.4, 316.0  | 332.2, 312.6      |
| fm-wc-99, willows chopped and burnt (every 3) | 308.8, 330.0, 323.1, 310.6 | 302.5, 302.5, 299.3  | 310.1, 294.6      |
| yew-alch, yews cut to bows (every 3)          | 274.3, 259.6               | not measured         | 275.0, 291.4      |
| fly-85, fly fishing and cooking (every 3)     | 215.8, 212.8               | 209.6, 220.5         | (not run again)   |

- **A run's XP is noisy** (fish caught, logs chopped, whole burn cycles in the window): runs of one arm differ by up to
  10%. Read the beats below, not a difference of that size.
- **The send time was the harpoon loss.** A beat's packets sent one at a time reached the engine 290 to 355 ms after its
  tick's output, of the 400. Batched, the one packet arrives at 286 ms (p95 310, p99 329).
- **A search the fast clock hid.** fm-wc-99's fire area centre at Seers is inside a house, and a walk to a tile nothing
  leads to searched the whole map (0.5 s, twice). A standing clock waits for that; a real one does not: every burn began
  3 to 4 ticks late. With the fix the first fire comes within a tick of the fast clock's (15 against 15, 19 against 18).
- **What is left is the relay's late packets** (1% of chunks held 150 ms more, about 5% of the engine's ticks): the beat
  they delay lands in the next tick. Harpoon, delayed, 506 beat ticks of one run: 27 without a send, 25 with two.
  Two runs with no late packets: 5 of 860 and 4 of 947 beat ticks without a send, one tick in all with two
  (XP 384.8, 331.0).
- **Not fixable by the bot**: a send 286 ms into the tick has 114 ms to spare, less than such a hold. Over a real line
  the figure to watch is the ping: a beat is on time while the round trip stays under about 330 ms.
- **Since then** a beat is held so that it arrives mid-tick: next section.

## The public server's line

Measured 2026-12-23. The public server is further away in the tick than the relay above: 235 ms there and back, 75 ms
from the start of its tick to the last of its output, 70 ms in our own client (three 20 ms polls: read, action queue,
write). A click sent on arrival of the state gets there about 380 ms into a 400 ms tick, and the ticks' own lateness
(p95 72 ms) puts many of them in the next one.

- **One late beat costs a cycle or more, not a tick.** Nothing is read on the tick it was due, so the click on the spot
  from the beat before carries on by itself, starts an ordinary cast, and sets the skill clock 4 or 5 ticks ahead.
- **The cure is `Driver.midTick`**: a beat goes out half a tick after its state (at most 250 ms) and arrives in the
  middle of a tick. 8f3030b1b had it, but the engine's own view of the driver dropped the method, so it took effect only
  with f2a3f3029.

harpoon-99 from one mid-leg save, 600 ticks an arm, one run each, through `conductor/local/line-relay.ts`:

| line | client                         | half-tick wait | cycles in which the harpoon shows                | engine ticks that read two beats |
| ---- | ------------------------------ | -------------- | ------------------------------------------------ | -------------------------------- |
| yes  | polls                          | no             | 70 of 126                                        | 69                               |
| yes  | answers on arrival (e7bee5496) | no             | 106 of 131                                       | 22                               |
| yes  | polls                          | yes            | 120 of 125                                       | 0                                |
| yes  | answers on arrival             | yes            | 125 of 135 (5 of the 10 missing: the spot moved) | 0                                |
| no   | polls                          | yes            | all, about 128                                   | not measured                     |

- **A held beat leaves before the last one's roll is seen**, so after a felled tree its click goes to the stump, and nothing
  rolls. And a run that began its own tick clock sent its first two beats unheld. On the public server that was most of the
  12% of willow beats and 23% of yew beats without a roll (2026-12-23). The cure: `timedBeat`'s `lost` clicks the next tree
  in the tick that shows the stump, which rolls as if clicked in time (27 of 45 such beats paid, 59% expected), and the
  driver keeps one clock per bot. Through the relay at 400 ms, 2,500 ticks an arm, one run each, beats without a roll:

  | trees | before | after |
  | --- | --- | --- |
  | Seers willows | 74 of 647 (11.4%) | 14 of 644 (2.2%) |
  | Catherby yews, alone | 43 of 752 (5.7%) | 7 of 738 (0.9%) |
- **The wait is fixed, not measured from the line, and on a shorter line it does harm.** With 125 ms there and back and
  5 ms of server work a click on arrival lands about 200 ms into the tick; the wait moves it to the edge: the harpoon
  shows in 89 of 134 cycles with it and 120 of 123 without. It fits the two lines in use, a local engine and this public
  server. From a machine or to a server with another round trip, measure first; a wait is right when the click on arrival
  lands in the first or the last quarter of the tick.

Fights and the other methods on the same line, one run an arm, without line / with line:

| what                                                                     | without    | with                                                  |
| ------------------------------------------------------------------------ | ---------- | ----------------------------------------------------- |
| prayer flicks, Hill Giants, 900 ticks: hits, damage, prayer points       | 101, 0, 0  | 102, 0, 0                                             |
| prayer flicks, the three Fight Arena fights: hits, damage, prayer points | 48, 0, 3   | 43, 0, 3                                              |
| eats that landed a tick late, Blue dragons                               | 0 of 12    | 5 of 13; client that answers on arrival 1 of 23       |
| fight-arena plan, ticks                                                  | 758        | 777                                                   |
| restless-ghost plan (no fight in it), ticks                              | 638        | 700                                                   |
| fm-wc-99, chop beats 3 ticks apart                                       | 144 of 144 | 129 of 138                                            |
| yew-alch, casts that landed a tick late                                  | 0 of 30    | 6 of 15                                               |
| knights, pickpockets paid on the first tick they can be                  | 80 of 89   | 105 of 171; client that answers on arrival 123 of 138 |

- **Flicks need no wait.** Most of their clicks come a tick late, but off and on leave in one message, so a late flick
  leaves the prayer on.
- **What waits for nothing is where the client that answers on arrival helps**: eats and pickpockets. Knights XP a tick is
  not compared: one run an arm, and the stuns decide it.
- **A late eat is one more tick under attack.** Nobody died; the lowest Hitpoints of 99 were 72 to 75 with the line, 57 without.

## A dropped connection

Measured 2026-12-23 on the same code with e997b2be3, under `tools/supervise.ts`, the relay cut in the middle of a run:
both sides closed and refused for 5 s or 60 s, the client's side closed and the engine's left open and silent, and
nothing closed but nothing passed for 5 s. **All 12 cuts recovered by themselves: no death, no leg put off.** Ticks are
from the cut to the next XP.

|                                | 5 s cut | 60 s cut | client's side only | 5 s stall |
| ------------------------------ | ------- | -------- | ------------------ | --------- |
| Knights                        | 56      | 297      | 114                | 12        |
| Slayer, hellhounds, prayers on | 98      | 184      | 61                 | 12        |
| Bone Yard (Wilderness)         | 27      | 188      | 27                 | 15        |

- **The bot stays in the world.** It finishes a walk it had started, its prayers stay on and drain, and nothing lowered
  its Hitpoints in these runs (lowest after a cut: no lower than the method's own).
- **A stall costs only its own length**: no socket closes, so nothing restarts.
- **A closed socket ends the lite client**; only the supervisor logs in again, and the route then goes on.

What still costs, or could cost, worst first:

1. **Protection prayers drain with nobody there**, about 0.2 points a tick with a second prayer on (Slayer: 80 to 43
   over the 60 s cut). From 99 points that is roughly 3 minutes. Longer outages in a fight were not tested.
2. **The supervisor backs off to 60 s** between logins (0, 5, 15, 30, 60): after the 60 s cut Knights were back 57 s
   after the line was. A cap of 5 s would remove it.
3. **The dying route takes 15 s to stop** when a fight or a pickpocket was on: its kill epilogue ("keeping it alive")
   runs on a closed driver until the supervisor's SIGKILL, and no RESULT or journal line is written. The Bone Yard run
   exits in 3 s. The epilogue should give up once the driver is closed.
4. **Not tested**: a link that stays open and silent for longer than the supervisor's 20 s `--hang` or the client's
   60 s idle limit.

## Where the extra ticks come from

Line numbers are at 9aa404445.

1. **Inventory, XP and NPC positions reach the bot one tick late, at every tick length and against a remote
   server.** The engine sends PLAYER_INFO before NPC_INFO, inventories and stats
   (`server/engine/src/engine/World.ts:1357-1372`), and the client publishes the state as soon as PLAYER_INFO is
   decoded (`server/webclient/src/lite/protocol/incoming.ts:352-358`, `lite/runner.ts:62-81`; the browser client
   does the same, `client/Client.ts:9097`). The later frame for the same tick does not wake a waiting op
   (`conductor/core/drivers/live.ts`, `onState`). Game messages are not late. In every drop of the pickpocket and
   cooking runs, the XP showed exactly one tick after the success message.
    - Cooking's 4 ticks are 1 for the send, 2 for the server's `p_delay(1)` and 1 of this lag. The floor is 3.
    - `conductor/actions/cook.ts` waits on the inventory count; `pickpocket.ts` waits on the message (1ddb5a93b)
      and so gets 2.
2. **The send misses the next server cycle** when polling and processing take longer than the tick. The lite client
   reads and flushes its socket every 20 ms (`lite/session.ts:25`, `:212`) and runs queued actions every 20 ms
   (`lite/runner.ts:29`, `:84`): up to 60 ms of fixed delay. At 50 ms every pickpocket took 3 ticks or more and
   cooking 5. At 100 ms under load a few did (cooking: 22 of 274 fish in one run, none in the other). At 200 and 400 none did. This is the only one of
   the causes that network delay makes worse.
3. **Waits in real time** (below). Only the combat flag showed in these runs.

### Waits that do not scale with the tick

| where                                                            | what                                                                                                                                                                                                                   |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server/webclient/src/lite/protocol/entities.ts:278,348,500,530` | combat flag held 400 client cycles of 20 ms (8 s: 20 ticks at 400 ms, 160 at 50). `conductor/lib/combat-flag.ts` (23ec74472) ends it 32 ticks after the last hit when there is no target, still 12 more than at 400 ms |
| `server/webclient/src/client/Client.ts:10642,10731,10899`        | the same in the browser client, 300 cycles (6 s)                                                                                                                                                                       |
| `server/webclient/src/bot/StateCollector.ts:110`                 | a faced target is kept 500 cycles (10 s); `combat-flag.ts` leaves a flag with a target alone                                                                                                                           |
| `lite/session.ts:25`, `lite/runner.ts:29`                        | the 20 ms polls                                                                                                                                                                                                        |
| `lite/LiteClient.ts` `ageEntityAnim`                             | animations age per 20 ms cycle times `ceil(420 / tick ms)`, so `animId` lasts a different number of ticks at each length; `conductor/actions/use.ts:55` and `interaction.ts:103` read it                               |

`conductor/lib/util.ts` `TICK_MS = 400` only converts millisecond constants into tick budgets, which then scale.
The count-dialog poll (`bot/ActionExecutor.ts:515`) and the stall, screenshot and watchdog timers are caps, not
per-action costs.

## Real server: network delay

A remote server can cost a whole tick on every click, and the gateway's place decides it. A ping from this machine to
`rs-sdk.maxbittker.com` averaged 215 ms (5 packets). A TCP relay added 107 ms each way on instance 3 at 400 ms,
one run per cell:

| delayed path                                                     | knights XP/tick, clean cycle | cooking XP/tick, median gap |
| ---------------------------------------------------------------- | ---------------------------- | --------------------------- |
| none (the 400 ms rows above)                                     | 607-629, 2 ticks             | 560, 4                      |
| lite client to game server only (gateway local)                  | 574, 2 ticks                 | 546, 4                      |
| that and both gateway legs (the default against a remote server) | 414, 3 ticks                 | 422, 5                      |

- With the default config the lite client and the SDK both use the remote server's gateway (`sdk/index.ts:85-90`,
  `deriveGatewayUrl`), so a state goes server, client, gateway, SDK and the action comes back the same way: three
  round trips, about 640 ms, more than a tick.
- With `GATEWAY_URL` pointing at a gateway on the bot's machine it is one round trip, which fits in 400 ms. A few
  actions still arrived late (44 of 441 pickpockets against none or nearly none without delay), so a slower or
  jittery link would cost more. Measure the ping to the real server from the machine that will run it.
- The relay adds a fixed delay with no jitter or loss, so these are best cases.

## Knights: where the ticks go

| run    | clean 2-tick cycles | stunned       | walking       | eating | other               |
| ------ | ------------------- | ------------- | ------------- | ------ | ------------------- |
| 50 ms  | 37%                 | 15%           | 26%           | 0%     | 21% (the late tick) |
| 100 ms | 61%, 55%            | 20%, 22%      | 16%, 20%      | 0%     | 3%, 3%              |
| 200 ms | 41%, 46%            | 23%, 18%      | 28%, 31%      | 0%     | 7%, 5%              |
| 400 ms | 48%, 44%, 51%       | 17%, 19%, 24% | 31%, 34%, 21% | 0%     | 4%, 3%, 3%          |

Walking is mostly the same knight wandering a step or more (more than half of the walking ticks). A knight leaving
our radius-14 area, so that the task switches, is 62-112 ticks a run (4-7%); switching from a knight that was still
adjacent is up to 5%. `conductor/plans/thieving99.ts` uses radius 20.

**Thieving 99 with one knight always in reach would take about 3,900 knight ticks against about 5,200 now, saving
about 1,250 of the leg.** 1,200 successes (the 60k coin target), 2 ticks each, 11 more per catch at the level's
success rate, about 136 catches. The 5,200 is conductor5's 6,363 knight ticks less one tick a success for
1ddb5a93b; the leg was 7,148 on the old code.

No knight is held in place without doing something first. The four spawn in the open market, at (2652,3318), (2653,3300),
(2669,3298) and (2671,3313), with `wanderrange` 15, and take a new random target about every 8 ticks. No other
target is worth a fixed spot: at 99 the expected XP per tick is 31 for a knight, 17 for a guard, 16 for a paladin
or watchman and 13 for a hero (before the server's XP multiplier).

A knight can be shut in: rooms with doors inside the wander squares are x2673-2676 z3306-3310 (14 tiles, one door
at (2674,3305)), x2646-2651 z3310-3314 (19, door (2645,3314)), x2668-2674 z3315-3319 (24, doors (2669,3316) and
(2670,3320)) and x2653-2665 z3319-3323 (33, door (2659,3320)). Knights spent about 5% of their time in such rooms
in these runs, so the bot would have to open a door, wait for one to walk in and close it.

Tried once at 200 ms with a draft plan of existing tasks (walk in, open the door, wait, close it), in the
x2646-2651 z3310-3314 room. The pen works, the lure does not pay:

- Shut in, the knight stayed next to the bot for 868 of 895 ticks: no walk was sent, 305 pockets picked, 296 of
  the gaps exactly 2 ticks, 718 XP/tick against 525-605 roaming at 200 ms. Four unexplained pauses cost about 120
  ticks of the window.
- It left after 501 ticks pinned in a corner: the engine teleports an NPC that has not moved for that long back to
  its spawn (`server/engine/src/engine/entity/Npc.ts:729-734`). Each pen is therefore temporary.
- Getting it cost about 590 ticks (543 of them waiting). Other tries: a knight in after 34 ticks that left before
  the door shut, and none in 1,500 ticks.

At that price several pens a leg cost more than the 1,250 ticks of walking they remove. The room at
(2674,3305) is behind a locked door.

## Fixes, by how much of the route they touch

1. **Run the real attempt with a gateway on the bot's own machine** (`GATEWAY_URL`, no code). Every click of the
   route. See "Real server". `run-task.ts --route` refuses to start on a server elsewhere without it (`--any-gateway`).
2. **Publish the state after the whole tick's packets.** Every op that waits on the inventory, XP or an NPC:
   cooking, banking, shops, item spells, item-on-item work, and walking to NPCs. 088ffe828, which landed during
   these runs, adds this as `LITE_PUBLISH=tick-end` (off by default, lite client only). Every run here used the
   default, so its saving is not measured here. It saves ticks against the current budget; ops tuned to the lag
   (`cast-item.ts` hold ticks) need checking.
3. **Or per op, wait on the game message** as `pickpocket.ts` does: cooking 4 ticks to 3 (it must also not reuse
   the cooked slot). Only the cooking legs.
4. **Hold one knight.** The thieving99 leg only, about 1,250 ticks at most; shutting one in cost more than it
   saved in the one try.
5. **Do not measure at 50 ms**, and read fight-ending waits measured at 100-200 ms as up to 12 ticks long. No fix
   is needed for the budget.
