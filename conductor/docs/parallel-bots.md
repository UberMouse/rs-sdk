# Parallel bots: a save-state library, worker accounts, live saves, a controller lease

Status: built (branch `parallel-bots`); see "Build status" for what is left. Source: conductor
run 1 (findings F13, F15, F36, F40 in that run's `.durable-state/process-findings.md`; report
problem #1).

## Problem

Run 1 drove one bot (`conductor1`) from up to four agents at once: runners, task authors' smoke
tests, and the fix authors that review orchestrators spawn. Each retried a refused `run-task.ts`
every 30 s for up to 15 min.

- ~30+ agent-minutes went on waiting, and some smoke runs were skipped.
- Every smoke test first walked the bot to its own spot.
- One fix author stepped around the refusal with an ad-hoc script, which pre-empted a running
  mining task and dropped items (F36).
- Stopping an orchestrator orphaned its fix author, which kept driving the bot (F40).

Smoke tests also had no fixed starting state. A woodcutting test ran wherever the main account
happened to stand, with whatever it happened to carry.

## What the engine gives us

1. **A save is not tied to its account.** `Player.save()` (`server/engine/src/engine/entity/Player.ts`)
   serialises position, stats, perm varps (tutorial and quest progress), every perm inv (bank
   included) and a CRC. It does not serialise the username: `PlayerLoading.load(name, bytes, client)`
   takes the name as an argument. Any save loaded under another name is an exact copy.
2. **Local accounts need no registration.** The local login is off (`LOGIN_SERVER` defaults to
   false, `server/engine/src/server/login/LoginThread.ts`), so any username logs in with any
   password:
    - no `.sav` file means a fresh account;
    - an existing `.sav` gets loaded.
3. **Web handlers run on the tick thread with direct access to `World`**, so an online player's
   save can be exported without a logout. `startManagementWeb` serves a second port,
   `WEB_MANAGEMENT_PORT` (default 8898), that is not exposed publicly.
4. **`player.requestLogout = true` is the engine's own logout.** If combat delays it, the engine
   drops the request after messaging the player, so a server-side kick renews it until the
   player has left.

## Decisions

- **Only the main account counts.** `conductor1` advances only through conductor-scheduled
  task-runner dispatches. Work on worker accounts is scratch and is thrown away; nothing is
  promoted back. Smoke-test XP, which drove most of run 1's levels, no longer counts, so the
  conductor schedules real runs for progress.
- **Smoke tests start from a library save.** The usual way to test a change is to load a scenario
  save into a worker, for example a woodcutting save to test the woodcutting task. A live copy of
  the main account (`bot:conductor1`) is one more source, for when a test needs the account
  exactly as it is now.
- **The Grand Exchange is off on the local server**, and `.sav` files on disk are the only save
  store (next section).
- **The gateway refuses a second controller** unless the newcomer asks for `takeover`. This flips
  "last controller wins".

## Grand Exchange off; `.sav` files are the only save store

With the GE on, a second save store existed:

- `PlayerLoading.load` replaces the save it was handed with the `accounts` row in
  `data/market.sqlite` whenever a row exists (`PlayerLoading.ts`, "Exchange participants use the
  atomic ledger checkpoint").
- `World.checkpointPlayers` enrolls every online player on each autosave, logout and reconnect.
- So a restore that only copied a `.sav` would have been silently replaced by the newer database
  row at the next login. Found by reading the code.

`GE_ENABLED=false` alone is not enough: `playerSaveStore()` still opens the database while the
file exists. Now:

- `conductor/local/up.sh` starts the engine with `GE_ENABLED=false`, and refuses to start it
  while the GE database (`GE_DATABASE`, default `data/market.sqlite`) exists, printing the
  command that retires it.
- On the shared server the database was retired on 2026-10-09 (to
  `data/market.sqlite.retired-20261009T2233Z*`; it held no offers or trades, only checkpoint
  rows that duplicated `.sav` files).
- `GET /save` reports a GE checkpoint as its own source (`checkpoint`), and `writeSave` refuses
  one, so a leftover database can't silently undo a write.

## Design as built

### Engine: two endpoints on the management port

`server/engine/src/web/pages/saves.ts`, routed from `startManagementWeb`'s fallback. Served only
when the engine runs with `SAVE_ENDPOINTS=true`, which `up.sh` sets (403 otherwise), so a
deployed server never exposes them, and only to loopback clients (the management port listens on
every interface) that are not browsers: a request with an `Origin` or `Sec-Fetch-Site` header, or
a `Host` other than `localhost`/`127.0.0.1`/`[::1]`, is refused, so a web page open on the same
machine can't kick a player or (by DNS rebinding) read a save. Names are validated (1–12 of `[a-z0-9_ ]`, not only `_`/spaces; 400 otherwise).

| Endpoint           | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /save/:name`  | The save that is current now. Online: `player.save(false)`, with no side effects. Mid-logout: the save in flight to the login thread. Offline: the GE checkpoint if one exists (the next login loads it), else the `.sav`. 404 with `{path, webPort}` for an account with no save. Headers: `X-Save-Source: live\|logout\|checkpoint\|file`, `X-Save-Path` (the absolute `.sav` path this engine reads), `X-Save-Sha1`, `X-Engine-Web-Port` (which engine answered; the tools refuse when it isn't the one the bot plays on). |
| `POST /kick/:name` | Renews `requestLogout` every 5 s until the player has left the world and its save is on disk, up to 30 s. 200 `{loggedOut: true}`; 409 when it did not leave (combat).                                                                                                                                                                                                                                                                                                                                                        |

`GET` does not call `closeModal()`, so an export never disturbs the bot. The cost is that items
in temp invs (an open trade or duel offer) are not in the export. Restoring into an online
player is out of scope: kick, write, relog.

### Conductor library code

- `conductor/tools/lib/saves.ts`, all through the engine (no local engine path to configure):
    - `saveStatus(env)` (`GET /save`, and a refusal when the engine that answered isn't the bot's),
      `exportSave`, `inWorld(status)` (live or logout), `kick`, and `logOut(env, { takeover })`
      (refuses while a controller is attached, or when the gateway can't say; then kicks);
      `controllerCount` (the gateway's `/status`) is in `lib/env.ts`;
    - `writeSave(env, bytes, { backupDir, label, onWrite })`: verifies magic, version and CRC; refuses
      while the player is in the world or has a GE checkpoint; keeps the save it replaces in
      `conductor-backups/<bot>/<stamp>-pre-<label>.sav` beside the engine's save (so it outlives the
      worktree that ran the tool) and in `backupDir`; writes atomically to the path the engine reported; then reads it back through
      the engine and fails unless the engine serves exactly those bytes from the file. A tool run
      from another worktree, or racing a login, can't report a write the engine never sees;
    - `decodeSave`: position, base levels, inv/worn/bank with item names from the content pack,
      and non-zero varps; save versions 5–10, and the v10 Iron Man block (eligible and reason, null if absent);
    - `pre-` snapshot labels are reserved for those backups (`save.ts snapshot` refuses them);
    - every read checks the body against the engine's `X-Save-Sha1`;
    - the library: `writeLibrarySave` (refuses to replace an entry unless asked; a failed replace
      puts the old pair back), `readLibrarySave`,
      `listLibrary` (lists invalid entries rather than failing); names are validated on every
      path; entries are schema-checked (zod) when read.
- `conductor/tools/lib/client.ts`:
    - `startLiteClient(bot, { timeoutMs, attached })` spawns the lite runner from this checkout's
      `server/webclient`, logs to `conductor/runs/<bot>/lite-client.log`, records its pid, and
      resolves on "Gateway connected". It is detached by default; `attached: true` ties it to
      the calling process, for tests.
    - `stopLiteClient(bot)` stops the recorded pid, but only if it is still that bot's lite
      runner. Clients started any other way are not tracked.
- The management origin is the bot's engine host on port 8898; `RS_MANAGEMENT_ORIGIN` overrides
  it for a stack on other ports.

### The save-state library

- `conductor/saves/<name>.sav` plus `<name>.json`, committed. A save is about 1 KB.
- The JSON is written by `writeLibrarySave`, never by hand:

    ```
    { name, purpose, source, sha1, createdAt, saveVersion, summary }
    source: {kind: "snapshot", bot} | {kind: "generated", spec} | {kind: "file", path}
    ```

    `summary` holds position, base levels above 1, inventory, worn, bank and varps.

- **How a save gets in:**
    - `save.ts snapshot <bot> <name> --library --purpose "..."`: a live bot, no logout;
    - `library.ts generate <name> --preset <NAME> | --spec '<json>' --purpose "..."`: built from a
      spec (schema-checked) by `sdk/test/utils/save-generator`'s `createSaveData` (levels,
      inventory, worn, bank, position, varps).
    - An existing entry is replaced only with `--replace`: other agents' tests depend on them.
- **Seeded:** `fresh-lumbridge` (exactly what the tutorial leaves: (3222,3222), starter kit, 25
  coins banked) and `wc-lumbridge-1` (woodcutting
  from level 1, in the castle courtyard; tests pass the verified tree `area`).
- **Naming:** `<skill-or-activity>-<where>-<detail>`.
- `conductor/runs/<bot>/saves/` stays as the private, gitignored timeline of an account.

### Worker accounts and `load.ts`

`bun conductor/tools/load.ts <worker> <source> [--client] [--create] [--takeover]`:

- **Sources:** `lib:<name>` (library), `bot:<bot>` (a live copy, no logout) or `path.sav`;
  anything else is a usage error.
- **A route leg's own save:** `load.ts <worker> --leg <leg>` loads `route-before-<leg>`, the account as c5time5 (a fresh
  Iron Man nobody helped) brought it to that leg of `conductor/routes/ironman.ts`. The load
  prints what differs from today's route; run the leg with `--from <leg>`. `load.ts --legs` lists every leg, and those
  with no save; `--leg` on one of them names the nearest earlier leg that has one. `library.ts legs <bot>` takes a route
  run's own leg-boundary saves into the library, in place of the older ones. Measuring from any other save, run
  `load.ts <save> --leg-diff <leg>` and put what it lists (errands banked, levels, coins) beside the figure.
- **After a death:** `--died` with any source loads the account as the server's death code leaves it where the save stands.
- **Only workers can be loaded into:** `load.ts` writes only to accounts whose `bot.env` has
  `WORKER=true`. `--create` makes one with `create-bot.ts --local` and marks it, and refuses a
  name the server already has an account for (`bots/` is per checkout, so the name could be
  another checkout's bot, even the main account). A failed or interrupted `--create` removes
  the bot directory it made, unless the save already reached the server.
- **Before touching the worker** it refuses a GE checkpoint, and a controller attached to the
  worker whether or not it is in the world (a waiting script would resume on the new save),
  unless `--takeover`.
- **A worker that is in the world** is kicked first, then its tracked lite client is stopped, so a failed kick never leaves
  it online without a client. The save it had is kept in `conductor/runs/<worker>/saves/`.
- **Record of the load:** it keeps a copy of what it loaded as
  `conductor/runs/<worker>/saves/<stamp>-loaded.sav`, writes `loaded.json`, and prints
  `LOADED <json>` with that `replay` path, so a fix is retested from exactly the author's
  starting state even when it came from a moving `bot:` source.
- **Client:** `--client` starts the worker's lite client and waits for it to connect.

Worker names: `<bot>w<n>`, e.g. `conductor1w1`, at most 12 characters. The conductor tracks the
pool in durable state (`workers`) and assigns one per task-author brief. It stays assigned
through that change's review, whose fix authors reuse it, until the review commits or reverts.

Rules on a worker (conductor skill, `task-author.md`; the first two also in `CLAUDE.md`):

- no player trades with other accounts;
- never drive the main bot;
- change the bot only through `run-task.ts`;
- a busy bot means wait or report back.

### `save.ts`

- **snapshot** exports the live save, with no logout. `--logout` still logs the bot out first
  (the conductor's unsafe-exit step relies on it); when combat keeps the bot in the world past
  the kick's 30 s, it still writes the snapshot (the live save) and exits 1 saying so. `--library --purpose` also files the save in
  the library (`--replace` to overwrite an entry). Flags given where they mean nothing are
  usage errors.
- **restore** checks everything before it touches the bot (the save's magic, version and CRC,
  a GE checkpoint, then):
    - restoring the bot's newest snapshot (the normal rollback) needs no flag;
    - skipping past a newer snapshot needs `--force` (its own `pre-*` backups don't count as
      newer, unless the pick is itself a backup);
    - a library save or a file over an existing save needs `--force`: nothing shows it came from
      this account (workers use `load.ts`);
    - a save with no or an ineligible Iron Man block over an Iron Man eligible account needs
      `--force` (it would silently strip the status; an unreadable save on either side is refused
      too).

    It refuses while a controller is attached, online or offline (a task waiting for its client
    would resume on the restored save), unless `--takeover`. Then it kicks a bot in the world, and
    `writeSave` keeps the replaced save as `pre-restore` and writes.

- **list** also lists the library. `list` and `snapshot` print each save's Iron Man state.

### Gateway controller lease

- `server/gateway/gateway.ts` refuses a `control` connect while another controller is attached,
  with `sdk_error` `code: 'controller_busy'` naming the holder and the time it attached.
  `takeover: true` pre-empts, as every connect used to. The refusal text tells agents to wait or
  report back, not to take over.
- A dead socket stops holding the lease when it closes. Bun's default websocket `idleTimeout`
  (120 s, with pings) closes half-open sockets. A socket that closes while the gateway is still
  authenticating it is never registered, so it can't leave a lease nobody holds (bot client
  registration has the same guard).
- **SDK:** `SDKConfig.takeover` and `RunOptions.takeover` are new; `run-task.ts --takeover`
  passes it through, and a script takes over with `RS_TAKEOVER=1`. Only the first attach sends
  it: an auto-reconnect never pre-empts whoever took the free lease meanwhile.
- **Reconnects:** a reconnect can be refused by the SDK's own not-yet-closed session, so the SDK
  keeps retrying `controller_busy` on reconnect for 150 s (`leaseRetryWindowMs`, longer than
  the idle timeout). On a first connect it is fatal, and `connect()` rejects with the gateway's
  message. `connect()` claims its attempt before its first await, so concurrent calls share one
  socket, and a fresh attach drops the state cached from an earlier session, so callers wait
  for the bot's current state (`getStateAge()` is 0 until it arrives: check `getState()`).
  `disconnect()` waits at most 3 s for the socket to close (Bun never reports the close of a
  socket still connecting to a host that drops packets), and a socket it lets go of can't touch
  the SDK's state or authenticate if it opens late. It also settles a `connect()` in flight
  (rejecting it), and an attempt superseded by a disconnect or a newer attempt never opens its
  socket. `connect()` resolves only once the gateway has accepted the session, never on a socket
  that is merely open.
- **MCP:** `execute_code` acquires the bot's control connection for the call and releases it
  when it ends, so an idle MCP session holds no lease. Concurrent calls on one bot share one
  attach (reference-counted; the last one out disconnects, which also stops any background
  reconnect; an acquire waits for a release still closing). A failed attach disconnects its SDK
  so nothing reconnects unseen. `disconnect_bot` is refused while a call holds or is attaching
  the bot (removing its entry would orphan the connection). A call against a bot that a task or
  script is driving is refused. Console output is routed per call with AsyncLocalStorage: only
  the user's code is captured (with the SDK listeners it registers, such as `waitForCondition`
  predicates), overlapping calls keep their own output, and anything else goes to stderr (stdout
  is the JSON-RPC channel; every console method that writes to stdout is routed).
- **Scripts:** `bun bots/<bot>/*.ts` scripts connect without takeover, so they are refused while
  a task runs.
- **Tests:** `server/gateway/lease.test.ts` runs the real gateway (refusal, observer, takeover,
  release on close); `sdk/test/controller-lease.test.ts` covers the SDK side (a first-connect
  refusal doesn't reconnect, a reconnect retries through its own stale session and gives up
  once the window passes, `takeover` only on the first attach; a superseded attempt never opens
  a socket, a joined `connect()` resolves only once accepted, `disconnect()` settles a pending
  `connect()`). The gateway's `/status` reports `controllerLease: true`, so a resuming run can
  tell it from an older gateway.

### Conductor process

- Concurrent bot claimants are capped at the worker pool plus the one runner.
- The pause/stop procedure is in the conductor skill:
    1. `ListAgents`, and stop every subagent.
    2. `pgrep -af` with a pattern anchored on the bun process and limited to this run's own bots
       (the skill has it), and kill those orphans only: other sessions share the machine.
    3. `save.ts snapshot --logout` for the main bot.
    4. Worker clients may keep running.

## Isolated instances

The shared stack is one world: workers and the main bot compete for the same spots, shop stock, ground items and
NPCs, and an Iron Man main must not be touched by a worker test. When a smoke test needs a world of its own, run a
second stack. `conductor/local/up.sh --instance <n>` (n = 1..9; detached with `setsid -f`) starts a gateway and engine
with shifted ports and their own state; nothing of the shared stack is read or written. Workers use 1..4: instance 5 is
reserved for the route runner's shadow lookahead, which `conductor/local/shadow.sh` starts at `NODE_TICKRATE=100` (its
`SHADOW_TICK_MS`; the tick chosen in "Shadow tick spike" below), and `tools/shadow.ts` runs on no other instance without
`--allow-instance`. Never load a worker onto instance 5 while a shadow runs.
`--fast` puts the stack on a virtual clock: real 400 ms ticks, 10 to 15 times as fast ([`fast-clock.md`](fast-clock.md)).

|                                       | shared (0)                                | instance n                                                                                                  |
| ------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| gateway                               | 7780                                      | 7780 + n*10000                                                                                              |
| engine web (`SERVER=localhost:<web>`) | 8888                                      | 8888 + n*10000                                                                                              |
| engine management (saves, kick)       | 8898                                      | web + 10                                                                                                    |
| node (game socket)                    | 43594                                     | 43594 + n                                                                                                   |
| state                                 | `server/engine/data/players`, `db.sqlite` | `conductor/runs/server-<n>/engine/` (own `data/players`, `db.sqlite`), logs in `conductor/runs/server-<n>/` |

The ports of instances 6 to 9 are those of the shared stack + (n-5)*1000, as n*10000 no longer fits.

The engine takes its saves and database from its working directory, so an instance runs in a directory of links to
`server/engine` with its own `data/players` and `db.sqlite` (no engine change). Same flags as the shared stack (tick
rate 200 unless `NODE_TICKRATE` is set, GE off, save endpoints, world feed). Run `up.sh` from the checkout that has the built content; stop an
instance with `conductor/local/down.sh --instance <n>`, which kills only the processes on that instance's ports.

```bash
setsid -f conductor/local/up.sh --instance 1 > /dev/null 2>&1        # start (log: conductor/runs/server-1/*.log)
bun conductor/tools/load.ts myworker lib:<save> --instance 1 --create --client   # a worker on it, save loaded, client up
bun conductor/run-task.ts myworker <task> --until ticks:300          # every tool follows the worker's bot.env
conductor/local/down.sh --instance 1                                  # stop it
```

`--instance` writes `SERVER=localhost:<web>` and `GATEWAY_URL=ws://localhost:<gateway>` into the worker's `bot.env`
(`--instance 0` points it back at the shared stack); run-task, save, screenshot, stats, `sdk/cli.ts` and the lite
runner all read those two keys, and the management port is derived from the web port. The tools start every lite client with
`LITE_PUBLISH=tick-end` and `LITE_PAIR_PRAYERS=1` unless `bot.env` or the environment sets them otherwise; a client started by hand
needs both lines in `bot.env`, as runs without them take more ticks (run-task warns and records it, a route refuses). A save from any stack
(`lib:`, `bot:<main>`, a `.sav` path) loads into the instance, which has no accounts until a worker logs in. The
instance has no hiscores or Grand Exchange state of the shared world, and its world is fresh: nothing a worker
changes there carries over.

## Shadow tick spike (instance 5)

Instance 5 is reserved for the route runner's shadow lookahead (`conductor/docs/route-runner-design.md`, B). Start it
with the tick length chosen below: `NODE_TICKRATE=<ms> setsid -f bash conductor/local/up.sh --instance 5 > /dev/null 2>&1`
from the main checkout (up.sh passes `NODE_TICKRATE` to that instance's engine only).

Measured 2026-12-22: worker `rrspike5` loaded from `lib:mining-iron-99`, `mining` of iron with `onFull: drop`,
`--until ticks:3000` (100 ms) or `ticks:6000` (50 ms), about 5 minutes wall each, with the lite client, run-task and
the probes under `nice -n 10`. Machine load was 7-14 (of 16 cores) throughout, so the numbers are pessimistic for a
quieter machine.

| NODE_TICKRATE | measured tickMs (run-task / gateway ticks over wall) | engine cycle p50 / p95 / max (ms) | cycle p95 / tick | run-task skipped ticks | state inter-arrival p50 / p95 / max (ms) | loadavg before / after (1 min) | forced logouts | verdict                                            |
| ------------- | ---------------------------------------------------- | --------------------------------- | ---------------- | ---------------------- | ---------------------------------------- | ------------------------------ | -------------- | -------------------------------------------------- |
| 100           | 100 (tick counter: 99.99 ms/tick over 3049 ticks)    | 15 / 19 / 36                      | 19%              | 0 of 3001              | 105 / 115 / 154                          | 11.0 / 8.4                     | 0              | engine ok; run-task half not evaluated             |
| 50            | 50 (tick counter: 50.00 ms/tick over 6099 ticks)     | 16 / 21 / 39                      | 42%              | 0 of 6001              | 45 / 68 / 83                             | 9.8 / 7.4                      | 0              | engine ok; run-task half not evaluated; less slack |

The env is honoured per instance: the measured tickMs follows `NODE_TICKRATE` (run-task reported `tickMs` 100 and 50).
No state update was ever dropped by run-task (its `.ticks.ndjson.gz` has every tick, none skipped) and the engine's
window reported `overBudget` 0 on both.

**Chosen shadow tick: 100 ms** (the conservative setting; 50 ms stays open). The rule's engine half passes at both
ticks (cycle p95 19% of the tick at 100, 42% at 50). The run-task half could NOT be evaluated for either row: no
per-tick processing time is recorded. The state inter-arrival column is only a relative indicator (it includes push
jitter, so the 50% rule is not applied to it): there is less slack at 50 (p95 68 ms against a 50 ms tick) than at 100
(115 ms against 100 ms). The 50 ms run also logged one "mine failed: timed out waiting for ore from rock"
(`conductor/runs/rrspike5/2026-12-21T12-50-50-799Z-mining.ndjson`, line 11), a single unrepeated occurrence the 100 ms
run did not have. On that basis 100 is chosen, and 50 stays open until run-task per-tick timing is recorded.
Below 50 ms is out (the lite client's `TICK_MS` is 20 ms, `server/webclient/src/lite/runner.ts` line 29).

Follow-up: record per-tick processing time in run-task (timestamp at state receipt and at step completion in the
`.ticks.ndjson.gz` log), then re-run this spike at 50 ms to evaluate the run-task half.

How measured, and what could not be:

- Engine cycle: the management port's `/tickstats` (`World.getTickStats`), polled every quarter tick, one sample per
  engine tick (`last.cycle`, integer ms, so p50/p95 are exact to 1 ms); the engine logs no cycle line of its own, and
  `/tickstats` itself only reports window avg/peak, so the percentiles are the sampled distribution.
- Run-task per-tick processing time was NOT measured: neither the run log nor `.ticks.ndjson.gz` records a per-tick
  timestamp or processing time. What was measured instead is that run-task saw every tick (0 skipped) and the state
  inter-arrival at a read-only observer (`BotSDK` `observe` mode, `getStateReceivedAt` changes, sampled every 3 ms),
  which is the stateAge a controller sees just before each new state, so "stateAge p95" in this table is that
  inter-arrival p95 (the sawtooth 0..tick of a polled `getStateAge()` says nothing about lag). It folds the lite
  client's push delay and the gateway, not run-task's own step time.
- Forced logout: no "logged out" or "timeout" line in the instance's engine log across both runs, and the lite
  client stayed up (one process) through each.
- One repeat per tick length; with load at 7-14 the p95s move by a few ms between runs.

## Risks and open questions

- **Shared world.** Workers share one world with the main account:
    - They compete for the same rocks, trees and NPCs, so a worker's smoke test can be starved by
      the main bot at the same spot.
    - Shop stock moves for everyone.
    - Ground items are visible to all accounts.

    The conductor avoids sending a worker to the runner's spot.

- **Client cost.** Each worker needs its own lite-client process; this is unmeasured. Measure
  before raising the pool above 3.
- **Content version.** A library save records content ids (items, varps), but no content
  version. A repack that renumbers ids would silently change a scenario's meaning; add a
  version to the JSON if repacks start happening.
- **Temp-inv items.** A save exported mid-trade misses the offered items.
- **Agent-definition reload (F38).** If `.claude/agents/*.md` load from the main checkout, the
  worker rules reach agents only once this branch is merged to main; until then they go in the
  briefs.

## Build status

| Step                                                                                      | State                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GE off; database retired on the shared server                                             | done 2026-10-09                                                                                                                                                                                                                                                                                                                                          |
| `GET /save`, `POST /kick` (opt-in, engine-reported path and identity)                     | done; tested on an isolated stack from this worktree (engine 18888/18898/43595, gateway 17780): live export, 404 with path, bad names refused, kick                                                                                                                                                                                                      |
| `conductor/tools/lib/saves.ts`, `client.ts`; `save.ts`                                    | done; tested: live snapshot without logout; restore refusals before any kick (library or file without `--force`, skipping a newer snapshot); forced restore kicks, backs up and survives a relog; a management origin pointing at another engine is refused                                                                                              |
| Library, `library.ts`, two seed saves                                                     | done; tested: generate, snapshot `--library`, replace guard, load into a worker, relog at the saved position                                                                                                                                                                                                                                             |
| Worker pool, `load.ts`                                                                    | done; tested: live fork into a worker with a backup, kick of an online worker, refusal to load into a non-worker, a failed `--create` leaves nothing behind                                                                                                                                                                                              |
| Gateway lease, SDK `takeover`, MCP release                                                | done; `server/gateway/lease.test.ts` and `sdk/test/controller-lease.test.ts` pass; MCP release not exercised against a live MCP client                                                                                                                                                                                                                   |
| Conductor skill, `task-author.md`, task-review fix brief, `CLAUDE.md`, READMEs, learnings | done                                                                                                                                                                                                                                                                                                                                                     |
| Branch review                                                                             | round 1: 7 reviewers + 2 verifiers, 34 findings confirmed, all fixed; round 2 (whole branch again): 32 confirmed, all fixed; round 3: 22 confirmed (1 B in a round-2 MCP fix), all fixed; round 4: 20 confirmed (SDK disconnect could hang on a black-holed host), all fixed; round 5 (mcp/ out of scope from here): 14 confirmed, all C or D, all fixed |
| Shared server running this code                                                           | needs a merge to main, then an engine (`up.sh` sets `SAVE_ENDPOINTS=true`) and gateway restart, coordinated with other sessions using the shared stack                                                                                                                                                                                                   |
| Automatic library saves at milestones; per-task failure-branch saves                      | open (roadmap)                                                                                                                                                                                                                                                                                                                                           |
