# Parallel bots: a save-state library, worker accounts, live saves, a controller lease

Several agents work on bots at once. Three things make it safe: the gateway lets one controller drive a bot, a
library of saves gives each test a fixed starting state, and tests run on worker accounts or on a stack of their own.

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

With the GE on, `data/market.sqlite` is a second save store: a login replaces the `.sav` it was handed with the
`accounts` row, and every autosave enrolls every online player, so a restored `.sav` would be silently undone.
`GE_ENABLED=false` alone is not enough: `playerSaveStore()` still opens the database while the
file exists. Now:

- `conductor/local/up.sh` starts the engine with `GE_ENABLED=false`, and refuses to start it
  while the GE database (`GE_DATABASE`, default `data/market.sqlite`) exists, printing the
  command that retires it.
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
    - `pre-` snapshot labels are reserved for those backups (`save.ts snapshot` refuses them);
    - every read checks the body against the engine's `X-Save-Sha1`.
- `conductor/tools/lib/save-file.ts`, the bytes of a save: `verifySave` (magic, version and CRC) and
  `decodeSave`: position, base levels, inv/worn/bank with item names from the content pack,
  and non-zero varps; save versions 5–10, and the v10 Iron Man block (eligible and reason, null if absent).
- `conductor/tools/lib/save-library.ts`, the library: `writeLibrarySave` (refuses to replace an entry unless asked; a failed replace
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
- The management origin is the bot's engine host on the web port + 10 (8898 for the shared stack); `RS_MANAGEMENT_ORIGIN` overrides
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
with shifted ports and their own state; nothing of the shared stack is read or written.
With agents beside each other, claim one: `up.sh --instance auto --owner <name>` takes the lowest free instance,
`--list` shows the claims and `--dry-run` only says which it would take. `auto` knows only claims and open ports: a number kept for
another session needs a claim of its own (`bun conductor/local/claims.ts take <n> <session>`), or it is offered while that session's stack is down.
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

## Several bots on the public server

The accounts are named `UberBot<n>`, beside at most one other bot (the live run). All play from one clone per build, each with its own
`bots/<bot>/`, `conductor/runs/<bot>/` and gateway (port 7800 + n). Commands are run in that clone, today `~/code/rs-sdk-uber`:

```bash
bun conductor/tools/bots.ts new UberBot2                                      # the account; its password stands in bot.env alone
bun conductor/tools/run-host.ts start UberBot2 --route <r> --owner <agent>    # a route; every later start is `start UberBot2`
bun conductor/tools/run-host.ts start UberBot2 --script <file> --owner <agent> -- <its arguments>   # a small script in its place
bun conductor/tools/run-host.ts stop UberBot2                                 # ends the work, logs it out, ends every process
bun conductor/tools/bots.ts list                                              # all of them: best skill, level, ticks, last trouble
bun conductor/tools/bots.ts allow                                             # after a refused login, once somebody has looked
```

- **What the hash lacks.** A start is refused until each commit on any local branch that changes a file the run loads is taken in or
  waived: [`real-run.md`](real-run.md), Start.
- **Iron Man.** Every new account is one; a route reads it from the live world at its start and after each leg. A script does not: send a
  new account through a route that has the leg `skip-tutorial` first (`uber-aemad`).
- **Trouble** goes to `--owner`, a name in the swarm, and to the session that started the bot, as a sub-agent at work is not woken: findings of the watchdog, more than 5 restarts in an hour, nobody playing for 10
  minutes, an end for good. A script may stand still and earn nothing; a route may not.
- **Logins** (`lib/login-turn.ts`). The server counts them by address and by device, and every lite client says the same device number.
  The UberBots take turns, 30 s apart, with 65 s after eight in a row. A refusal that may be meant for the address (codes 4, 7, 9, 11,
  16, 18) stops every bot's next login, an UberBot's or not, until `allow`: each supervisor stays up and goes on by itself then
  ([`real-run.md`](real-run.md), Logins). The UberBots are held too by a login nobody saw the end of, until that bot
  is seen in the game, and by a file that cannot be read (`~/.local/state/rs-sdk/logins/<server>.json`). A bot that is not an UberBot never
  waits for a turn, for such a login or for the file: it notes its logins there if it can. A client
  whose line breaks in the game logs in again without a turn, of any bot: not after a refusal, and beside a login nobody saw the end of
  only once that is 65 s old. While the client of a bot that is no UberBot plays (`first` in the file), the UberBots take at most one of
  the two places such logins have by device in 20 s, so one cut for all leaves that bot a place. It does not wait for a login under way, which has its place in the counts;
  an UberBot leaves its own to its supervisor then.
- **A script** gets the bot's name as its first argument and SIGTERM as its order to stop. It is started again when it ends. To wait
  logged out first, or to end for good, its last line is a `RESULT` (`tools/supervise.ts` has the form). What it prints stands in
  `supervise-route.log` as it is: print no password. A script that asks the gateway for
  `/state/<bot>?password=` passes every error through `redactCredentials` (`sdk/redact.ts`) before it prints it: a failed request names
  its whole address.
- **New code**: commit, stop the bots, pull into the clone, start them. Bots on different builds need a clone each; move `bots/<bot>` and
  `conductor/runs/<bot>` together while it is stopped.
- **Memory** (resident MB, 2026-12-24, our own server; the live run's are from the public one, before the refactoring):

    | Process    | Live run | Route | Script |
    | ---------- | -------- | ----- | ------ |
    | work       | 381      | 507   | 203    |
    | client     | 99       | 124   | 127    |
    | supervisor | 110      | 131   | 77     |
    | gateway    | -        | 88    | 73     |
    | world feed | 95       | 0     | -      |
    | unit       | -        | 716   | 320    |

    The unit is what systemd counts, shared pages once; a route's peak at its start was 954. The live run had 390 MB more in swap; these
    units are never swapped. One world feed serves all bots: a run starts its own only when no other asks. A script's 200 MB are mostly
    the walking map that `runScript` loads. `start` refuses an UberBot that would leave less than 3,000 MB available. A test server
    takes 510 to 585 MB, without its gateway and workers.

## Worktrees and scratch

`conductor/tools/worktree.ts`, run inside the agent's own worktree. `new <branch> <commit>` is `git switch -c` (it refuses a
dirty tree, a branch that exists, and a worktree named `next` or `staging`) and `bun install` in the root and `server/webclient`. `done <name>` copies
`conductor/runs` to `<main checkout>/.durable-state/worktree-runs/<name>/`; with `--scratch <dir>` it lists the source
extracts below that folder, and with `--remove` deletes those that are no git worktree, have no process in them and hold
nothing the repository lacks. Give your own folder, not the whole scratch directory: other agents' extracts are in it.

## Risks and open questions

- **Shared world.** Workers share one world with the main account:
    - They compete for the same rocks, trees and NPCs, so a worker's smoke test can be starved by
      the main bot at the same spot.
    - Shop stock moves for everyone.
    - Ground items are visible to all accounts.

    The conductor avoids sending a worker to the runner's spot.

- **Client cost.** Each worker needs its own lite-client process; this is unmeasured. Measure
  before raising the pool above 5.
- **Content version.** A library save records content ids (items, varps), but no content
  version. A repack that renumbers ids would silently change a scenario's meaning; add a
  version to the JSON if repacks start happening.
- **Temp-inv items.** A save exported mid-trade misses the offered items.
