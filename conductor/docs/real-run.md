# The real run: a route on a server that is not ours

How to start, watch, stop and resume a route on a remote server (400 ms ticks). `[run]` marks a step played as written on
2026-12-23 against the public server; `[local]` one played only against our own server behind a TLS relay; `[not run]` neither.

## What runs where

| Process                                      | Where                           | Talks to                                                                   |
| -------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------- |
| Game server                                  | the remote host                 | -                                                                          |
| Our gateway (`server/gateway`)               | here, one port of its own       | nothing else                                                               |
| Lite client                                  | here, started by the supervisor | the game server (wss) and our gateway                                      |
| Supervisor and route (`run-task.ts --route`) | here                            | our gateway; of the game server only its web pages for the Iron Man status |

Play from a checkout nobody edits: the supervisor loads changed code at its next start. It must be a git checkout (a clone
will do, a plain export will not): the world index reads the last commit of `server/content`.

## Before the first login

1. `[run]` A clone, with `bun install` in the root, `server/webclient` and `server/gateway`.
   `git clone --branch <branch> --single-branch <repo> <folder>`
2. `[run]` The account: `bun bots/create-bot.ts [name] --no-chat`. Without a name it makes one up. `--no-chat` keeps other
   players' chat away from whoever reads the logs. The first login registers the account; it asks for no email.
3. `[run]` Two more lines in `bots/<name>/bot.env` (the file already has `SERVER=<host>`, `LITE_PUBLISH=tick-end` and
   `LITE_PAIR_PRAYERS=1`):
   `GATEWAY_URL=ws://localhost:<port>` and `TELEMETRY=false`. The file holds the password: never commit or print it.
4. `[run]` Our gateway, detached, in a loop that starts it again. Nothing else restarts it, and without it nothing plays:

    ```bash
    cd <folder>/server/gateway
    while :; do AGENT_PORT=<port> GATEWAY_HOSTNAME=127.0.0.1 ENGINE_MANAGEMENT_URL=http://127.0.0.1:1 bun run gateway.ts; sleep 1; done
    ```

    `curl -s localhost:<port>/status` answers `"status":"running"`. The management address is off on purpose: the default is a
    local engine's, which knows nothing of this account.

## Start

`[run]` From the clone:

```bash
setsid -f bun conductor/tools/supervise.ts <name> --route ironman > supervisor.out 2>&1 < /dev/null
```

Nothing to choose in the tutorial: every new account is an Iron Man, and the first leg skips the tutorial. Never add
`--not-ironman`, `--any-gateway`, `--any-xp-rate` or `--any-client`: what they pass over is what must stop the run.

What `conductor/runs/<name>/` shows in the first half minute:

- `supervise.log`: `supervising route ironman`, `starting a client: no client is in the game`, `client connected`, `route started`.
- `lite-client.log`: `logged into <host>, state published at tick-end, prayer flicks paired`.
- `supervise-route.log`: `Iron Man status read from the live world: an Iron Man, 0 coins saved in shops`, then
  `LEG {"leg":"skip-tutorial",...,"status":"done",...}`.

`supervise.log` with the client started again every ten seconds and no `LEG` line means the supervisor does not see the bot in
the game: check `GATEWAY_URL` and the gateway.

## Watch, stop, resume

- Watch: `tail -F` on `supervise.log` (every stop is a line) and on the `LEG`, `PUT-OFF` and `RESULT` lines of
  `supervise-route.log`.
- `[run]` Stop: SIGTERM to the pid in `supervise.pid`. The route ends, the bot is logged out; the log ends with `the bot is out
of the world` and `stopped`. Never kill the client or the route alone to stop.
- `[run]` Resume: the start command again. It goes on at the first leg not done, and inside a quest where the quest stands.
- `[run]` New code: commit, stop, pull into the clone, resume. `touch conductor/runs/<name>/route-reload` loads it at a leg's end.
- A crash of the machine: start the gateway, then the start command. `[not run]`

## Interruptions

Played on our own server behind the relay, in the middle of a Slayer fight. Ticks are from the cut to the next XP drop.

| What                                      | What happens                                                                                                                                                                                       | Ticks                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Line dead for 5 s                         | client and route start again by themselves                                                                                                                                                         | 22                                                      |
| Line dead for 90 s                        | the same, 13 s after the line is back                                                                                                                                                              | 258, of them 225 the cut                                |
| Client killed                             | the same                                                                                                                                                                                           | 37                                                      |
| Gateway restarted                         | the route ends `failed`, starts again in 5 s; 30 s after several ends with no leg done between                                                                                                     | 161, with the 30 s                                      |
| Supervisor killed                         | the route plays on alone; a new supervisor waits until it ends and then takes over                                                                                                                 | 0                                                       |
| Server stopped, once 2 min and once 8 min | knocks every 5 s for a minute, then up to every 30 s, after ten minutes every minute (measured when it was every 5 s throughout), resumes the quest or skill where it stood; playtime stands still | 31, from the server's first answer to the route's start |

An own server that ran with `LOGIN_SERVER=true` leaves `market.sqlite` behind, and `up.sh` then refuses to start it: retire the file as it says.

Not tried: a server that crashes without saving (it saves every 1,500 ticks), this machine asleep.

## What needs a local server

Read from the import closure of `run-task.ts`, `supervise.ts` and every task, route and plan.

| What                                                               | On a remote server                                                                                                           |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `/status` (supervisor, lease check, log-out, tick length)          | asked of the bot's own gateway (`gatewayOrigin`), never of the game server                                                   |
| Save before each leg (management port)                             | skipped: no replay, shadow or load of a leg from this run                                                                    |
| `save.ts`, `load.ts`, `shadow.ts`, `library.ts`, `supply-audit.ts` | no use; the route does not call them                                                                                         |
| Playtime                                                           | in the `.sav` only. Here: the `ticks` of the `LEG` lines, which miss logins and the waits between runs                       |
| Iron Man status (`/api/ironman`)                                   | asked of the game server. An answer from its database, given while the bot is logged out, counts as none: `ironman-not-live` |
| World panel of `plan-view.ts`                                      | empty unless the server has its feed on                                                                                      |
| Fast clock                                                         | none: 400 ms                                                                                                                 |
| Maps, shop stock, item data                                        | read from this checkout: it must be of the server's revision, or the client exits with code 3                                |

What the run remembers and the server does not is in `conductor/runs/<name>/`: `bank.json`, `bank-tick.json`, `deaths.json`,
`route-failures.json`, `route-status.json`, `shop-advantage.json`. Keep the folder with the account.

Every death is a ping: leg, tile, what hit last, what was lost; one that came while the line was down is found at the next login. After the fourth, or once deaths hold back every leg left, the
supervisor logs the bot out and waits (`waiting for changed code or a route-reload`). See to the bot's gear and what killed it,
then change the code or make `conductor/runs/<name>/route-reload`; a supervisor that was stopped is started with `-- --looked`.

## What differs from our own server

- **Shelves are emptied.** Seen on 2026-12-23: Betty in Port Sarim held 0-5 of 1,000 Earth and Water runes and no Mind, Chaos or
  Death rune; the Ardougne Baker had nothing at all. Under half stock a shop like Betty's asks six times the price (24 coins a
  rune, not 4), and the coins that go there are missing in a later leg: the Khali brew of Fight Arena could not be paid.
- The Baker's east stall, which can be stolen from, stood full nearly all the time: `knights-99` eats from it alone and must
  never open his shop, or he calls the guards (learnings/hazards.md). Gerrant in Port Sarim had full shelves.
- **The knights are robbed by many.** In 14 to 16% of the looks every one in view was in a fight; that does not stop a theft.
- **Zeke's one Mithril scimitar was gone** (2 Steel, 3 Iron and 5 Bronze ones left; one Mithril comes back in 4,000 ticks). The leg
  failed, and with it waited every leg that spends coins; the supervisor logged the bot out and looked again now and then.
- `[run]` Aubury's Mind, Chaos and Death runes were at 0 in all 17 openings between 08:11 and 08:29Z. With the shop open for 53
  ticks on end, Fire and Air came back five times and Mind was never on the shelf at the end of a tick: somebody buys each one
  as it arrives. Do not wait there in the game: log out, or train Magic on runes from elsewhere. 141 Fire runes cost 959 coins.
- `[run]` Agility 99 took 7,901 ticks (7,156 on our own server), the difference all on walks without teleport runes. The Wilderness
  course itself was as fast (68 laps, 12 falls), with nobody else on it from 09:04 to 09:38Z. The plan now banks what is worn before it.
  Players with skulls stand at the edge above Edgeville. The plan has no answer to them but to eat and go on.
- `[run]` Magic short of 66: the dead end `runes-short` passes the leg and the route goes on in order. A Magic leg that _fails_ is put
  off instead, and nearly every leg after it waits for it.
- **A click sent when a tick's state arrives is near the edge of the next tick.** The round trip is about 235 ms (the client
  socket's `rtt`), and a state that comes 50 ms late already costs a tick: of 672 beats of 3-tick fishing 365 were handled on time.
  Fishing 75 to 85 gave 171 XP a tick, against 286 on our own server. Beats now go
  out half a tick after the state (`Driver.midTick`) [run]: 95 of 100 harpoon cycles then rolled, against 59 before. About 2 states in 100 come more than 110 ms late, none of 12,225 more than 330 ms.
- The server's own words (README): a bot-only world, no manual play, no promise that accounts last.
