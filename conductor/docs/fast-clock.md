# The fast clock: rehearse at 400 ms ticks, without the wait

A **fast stack** runs the unmodified engine, gateway and lite client, with the real server's 400 ms tick, on a virtual
clock. The clock stands still while any of them has work and jumps to the next timer when none has. So a slow computer
makes a run slower and never costs it a tick, and a quick one plays 10 to 15 times as fast as the real server.

A short tick (`NODE_TICKRATE=50`) is a different game: the client's 20 ms loop then eats a tick per command, and what the
client times itself (the combat flag, hit splats) lasts eight times as many ticks. On a fast stack every ratio between
server tick, client loop and bot timer is the real one. It is a rehearsal tool: nothing under `server/` knows about it,
and a bot on any other server runs without it.

## Use

```bash
setsid -f conductor/local/up.sh --instance 6 --fast      # instances 1..9; --fast 20 limits it to 20x real time
bun conductor/tools/load.ts <worker> lib:<save> --instance 6 --client
bun conductor/run-task.ts <worker> --route ironman       # as on any stack: it finds the clock by itself
bun conductor/local/clock/clock.ts status 6              # ticks per second, or who holds the clock and for how long
conductor/local/down.sh --instance 6                    # the engine saves who is logged in, then the clients end
```

A run's `RESULT` and log then hold `clock` beside `tickMs: 400`. `clock.speed` is the limit (null: none). `clock.slow`
counts the steps in which the run's own code took over 200 ms of real time: on the real server each would have cost a
tick or more, here it costs nothing. (A busy computer inflates it.) All durations and times inside logs are virtual, so
`stats.ts` and `progress.ts` read them as they are.

**Time passes only while a run is on**, or while `load.ts` or `save.ts --logout` waits for a login or logout (at 8x). With
no run the world stands still and uses no processor. Read-only tools (`sdk/cli.ts`, `clock.ts status`) work on a
standing world.

## What happens when a process dies

| Killed (`kill -9`), checked 2026-12-23 in a fight | Then                                                                                                                                                                                            |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the run                                           | the bot freezes in place (each process looks for dead ones twice a second); tick, HP and tile were the same 6 s later; a new run goes on from there                                             |
| the lite client                                   | time goes on, as on the real server, until the run sees no tick for 30 s of game time (75 ticks) and ends; then it freezes                                                                      |
| the gateway                                       | the run ends with an error, then it freezes                                                                                                                                                     |
| the engine                                        | the clock stops and the run ends (`stuck`); play since the last save is lost. The engine saves every 1,500 ticks, as upstream: after a few minutes of play in a new account nothing was on disk |
| a process that hangs (`kill -STOP`)               | the clock stands; `status` names it (`heldBy`, `stillMs`), and after 10 s so does every process's log                                                                                           |

`down.sh` is not a kill: it gives the engine the ticks it needs to log everyone out and save them.

Saves are ordinary: a live snapshot, a logout and its save, and a move of an Iron Man from a fast stack to an ordinary
one and back all worked, with `/api/ironman` true throughout.

## How it works

`conductor/local/clock/`. `up.sh --fast` starts the engine and gateway with `bun --preload preload.ts`, `startLiteClient`
does it for the client, and `run-task.ts` imports `run.ts` first. Each joins the clock in `/dev/shm/rs-sdk-clock-<n>`, a
file they all map as shared memory (`lockstep.ts`):

- A process is **busy** from what wakes it (its turn, a message, a signal) until its event loop has drained.
- A WebSocket message between two of them is counted **before it is sent** and taken off by the receiver **after it marked
  itself busy**, so work never disappears from the count on its way. A `fetch` holds the clock until its body is read (2 s
  at most).
- The process whose release leaves no work anywhere sets the time to the earliest timer of all and wakes its owner with a
  UDP packet. There is no clock server, and the client's 20 ms loop costs no messages while nobody else has a timer.
- Every process checks twice a second for dead ones, frees what they held, and picks up a lost wake-up.

`conductor/test/local/` pins the rule: against a model with its own books, over random runs, the clock never moves while
anyone has work left; and with real processes that dawdle at random every reply arrives at the same virtual time.

What reads or waits for real time in the four processes, and what becomes of it (`install.ts`, `net.ts`):

| What                                                                        | Where                                           | On a fast stack                                                                                              |
| --------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| the tick: `Date.now`, `setTimeout`                                          | engine `World.ts` `cycle`                       | virtual: exactly 400 ms apart                                                                                |
| 20 ms loops: `Bun.sleep`, `setInterval`; animation speed: `performance.now` | lite `session.ts`, `runner.ts`, `LiteClient.ts` | virtual: 20 per tick                                                                                         |
| combat flag (400 cycles), hit splats (70), idle logout                      | lite client, in cycles of that loop             | follow from it                                                                                               |
| action, connect and reconnect timeouts, `waitForCondition`, state age       | `sdk/`, `ActionQueue.ts`                        | virtual                                                                                                      |
| tick stall (30 s), run watchdog, `minutes:` stops, awake clock              | `core/drivers/live.ts`, `lib/`                  | virtual                                                                                                      |
| login and socket timeouts, takeover, stale state, chat pacing               | gateway, `ClientStream.ts`, `WSClientSocket.ts` | virtual                                                                                                      |
| world watchdog (60 s without a tick)                                        | engine                                          | virtual, so a standing clock never trips it                                                                  |
| `process.hrtime`, `Bun.nanoseconds`, `node:timers`, `timers/promises`       | libraries                                       | virtual                                                                                                      |
| `AbortSignal.timeout` on HTTP requests, Bun's socket idle timeouts          | all                                             | real: they guard against a dead server                                                                       |
| worker threads (login, friends, logger, map cache)                          | engine                                          | real, and not waited for: file work. The web transport worker is switched off (`WEB_TRANSPORT_WORKER=false`) |

## Fidelity

1,500 ticks each, same saves and plans, machine load 20 to 35 on 16 cores, 2026-12-23. 400 ms runs in real time by
TickTest (conductor4w5) and here (c5time2, instance 7); fast runs c5time1, instance 6.

| Test                                                                           | 400 ms server          | Fast stack             |
| ------------------------------------------------------------------------------ | ---------------------- | ---------------------- |
| cooking lobster at Catherby: fish                                              | 280, 280, 280          | 280, 280               |
| Knight of Ardougne: attempts                                                   | 472, 464, 464          | 467, 486               |
| ... gap of two picks on a knight that stands still                             | always 2 ticks         | 2 ticks, 599 of 600    |
| chickens, one fight at a time: kills                                           | 152                    | 162, 147               |
| ... swings per 100 fighting ticks                                              | 20.5                   | 20.4, 20.6             |
| ... from the kill to the combat flag's end, median                             | 20 ticks               | 19 ticks               |
| Hill Giants, rune scimitar, two prayers flicked: swings per 100 fighting ticks | 23.5, 23.7             | 23.2, 23.1             |
| ... swings exactly 4 ticks after the last                                      | 278 of 328, 278 of 323 | 277 of 327, 278 of 329 |
| ... prayer points lost                                                         | 0, 2                   | 0, 0                   |

## Limits

- **Thinking is free.** Virtual time does not pass while a process computes, and messages take none. `clock.slow` shows
  where that flatters a run. The real server also has network latency, which this does not model.
- The client's loop is exactly 20 ms; in real time each turn is a little longer, so what it counts in cycles ends up to a
  tick earlier here.
- **Dates inside a fast stack are not real time**: they advance with game time and only while a run is on, so they run
  ahead of real time after long runs and behind it after a long pause. They do not go back over restarts of the stack
  (until a reboot clears `/dev/shm`). Run ids, save and screenshot names carry **real** time, so the newest file is the
  newest run, also for a bot that moves between stacks. The times inside the logs do not: the plan viewer orders sessions
  and counts a live run's elapsed time by them, and `conductor/tools/watchdog.ts` compares them with the real date and
  cannot follow a fast run.
- **Only messages and requests are waited for**, not other native async work: a file or module loaded asynchronously, or
  the engine's login worker answering a login or logout, costs game ticks in proportion to how busy the computer is. A
  run loads the world model before it joins the clock.
- A tool in real time that waits for the game by itself (`sdk/chat.ts --watch`, MCP) sees nothing move without a run.
  The rendering client (`conductor/tools/client.ts`) is not on the clock.
- Not bit-for-bit repeatable: the game's dice are not seeded.
- One clock takes 16 processes and 64 connections.
