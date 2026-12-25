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
   `GATEWAY_URL=ws://localhost:<port>` and `TELEMETRY=false`. The file holds the password: never commit or print it, and
   no script prints a gateway error: read each script of the run for it before the start.
4. Not in a worktree under `.claude/worktrees/`: `wt-reap` runs every hour and removes any with nothing unpushed that no
   process works in, ignored files and `bot.env` with them, as a run that is down leaves it. Not in `/tmp` either.
5. `[not run]` **Rule for every public start: supplies are counted through to the goal, with a margin, at public prices.** A
   shelf others have emptied costs up to six times the base price (50 Laws took 12,000 coins on the public server). Count
   every rune, food, cure and coin from the start to the goal, the last legs too. `test/routes-ironman-ledger.test.ts` prices
   the Magic Guild as if nobody else bought there: price each visit at six times base instead (`runesCostEmpty`,
   `plans/lib/guild-runes.ts`). `bun conductor/tools/rehearse.ts --route <r> --saves <dir> --shelf empty` plays the buying
   legs at bare shelves.

## Start

`[local]` From the clone, in a terminal (`nix develop <clone>` where `bun` is not found):

```bash
bun conductor/tools/run-host.ts start <name> --route ironman --thread <Inbox message id>
```

It starts the gateway, on the port of `GATEWAY_URL`, and the supervisor, and keeps both running. `--thread` is the Inbox
thread that hears of a stop; `--notify '<command>'` sends the messages with another command, which gets them as JSON on stdin.
The settings are kept: every later start is `start <name>`. Arguments for `supervise.ts` go behind `--`, those for `run-task.ts`
behind a second one, both with `--route`: `-- --hang 30 -- --until ticks:9000`.

`[not run]` **After every start, run `bun conductor/tools/wake.ts <name>` in the session that watches the run**, also when
`conductor/runs/<name>/wake.json` names it already. It writes that session there and sends it a message; when that arrives, the way is
proved. Without it a run wakes only the session whose shell gave the start command: `--thread` does not set it, and a start from a
person's terminal wakes nobody. `WATCHDOG` lines go to that one session alone.

`start` first sends a message that says so, and starts nothing where that is not taken. It refuses while another bot plays on the
same remote server from this machine, from whatever checkout, and names it; the accounts named `UberBot<n>` do not count
([`parallel-bots.md`](parallel-bots.md), Several bots on the public server). There is no way past it: stop the public test run
before the real start. The other way round nothing refuses: a `supervise.ts` or a client started by hand beside the real run logs
in, so start none.

Before the start of the real run no refused login may be on file: `bun conductor/tools/bots.ts list` ends with it where one is, and `start`
refuses then. And no UberBot logs in during the run: a refusal of one keeps the real run out too, at its next login.

`[not run]` The day before, on the exact hash that will play, run the start check below and write its waivers. Before any
start that reaches Slayer the first two of these find a commit, and before every start on a public server the third (`<hash>` is
the clone's). They search for the merge that brings the whole cure; a part of it is not enough:

- Poison: a poisoned bot knows it from its hits, walks to the nearest bank and fills its pack again where it ate up.
  `git log <hash> --oneline --grep='poisoned bot is looked after to the end'`
- The end of a run: it does not end safe, and so logs out, beside a foe that is still after the bot, in view or not
  (with the first of its cures alone, half of the bots still died).
  `git log <hash> --oneline --grep='end of a run keeps the bot alive'`
- A cut line: the real run's own login goes before the UberBots'. A build without it writes no sign that it plays, and may have
  to wait for them. `git log <hash> --oneline --grep='the real run logs in first'`

On a public server `start` also refuses while any local branch of the repository the clone came from, merged or not, has a commit that
changes a file the run loads and that the clone's hash lacks: the cure for a stop may exist and be on no `next` yet. See the list first
with `bun conductor/tools/start-check.ts --route <r>`. Take in what the run needs; waive the rest in a file given with `--waive <file>`,
one a line: `<commit> <reason>`, `<branch>@<tip> <reason>` as the list prints it, or `before <time> <reason>` for old leftovers. The
hash, the waivers and their reasons go into `conductor/runs/<name>/start-checks.ndjson`; a later start of the bot asks only about commits that are new
since. Left out unseen: merges, so also what was changed in one by hand, and older copies of a commit that came in. A run that dies and is
started again by its own check is asked nothing.

`[not run]` When the clone goes to another hash, the bot is logged out and its client process gone first, then `start`. A code
reload starts only the run again, and the supervisor keeps a client that runs, whatever build it is of; an old one sends no poison
mark, and the bot can then take a poison that still works for one that is over.

Nothing to choose in the tutorial: every new account is an Iron Man, and the first leg skips the tutorial. Never add
`--not-ironman`, `--any-gateway`, `--any-xp-rate` or `--any-client`: what they pass over is what must stop the run.

What `conductor/runs/<name>/` shows in the first half minute:

- `supervise.log`: `supervising route ironman`, `starting a client: no client is in the game`, `client connected`, `route started`.
- `lite-client.log`: `logged into <host>, state published at tick-end, prayer flicks paired`.
- `supervise-route.log`: `Iron Man status read from the live world: an Iron Man, 0 coins saved in shops`, then
  `LEG {"leg":"skip-tutorial",...,"status":"done",...}`.

`supervise.log` with the client started again every ten seconds and no `LEG` line means the supervisor does not see the bot in
the game: check `GATEWAY_URL` and the gateway.

## Watch, stop, look and go on, reboot

**Rule for every public start: one single place may stop a run.** It stops at a bank after a finished visit, 20 ticks without
a hit, no monster at the bot: a stop in or just after a fight can take the prayer off beside a foe. The rule is about what
agents put beside the run (their watchers, scripts and stops by hand), not what the run ends by itself (goal reached, gain
watch, repeat failure, the supervisor's own). Every other watcher only watches: read each one of yours, before the start, for a
`stop` or a signal it sends.

Why: in some legs of `ironman` the bot can stand beside a foe it cannot outlast without its prayer (read in the code, not
played). Nobody stops the run by hand in fight-arena and waterfall-rush (about 10 Hitpoints, no teleport), troll-stronghold,
holy-grail (Black Knight Titan), the scale trip of goutweed-potions, ranged-dragons, or a Slayer fight. Wait for the next bank.
Nor in mortton-temple before the altar is reached, and no code reload there either: Razmire falls ill again in the pause, each time a
dose of the serum, and about one is to spare (read, not played). Without serum the leg is lost for good; glass takes its place, some
9,500 ticks in the public run of 2026-12-23.

**A player who camps the Wilderness Agility course.** The alarm is `WATCHDOG <name> short-trip agility-99 2 trips running went
back to the bank with ... food uneaten`: the bot got away twice, and each such meeting costs about 600 ticks without a lap, as much
as a death there `[local]`. The leg goes back again and again: only 10 attacks in a row end its plan, and the route plays it twice, so some
12,000 ticks may go (read in the code). To leave the player waiting alone:

1. Wait until the bot stands at the Edgeville bank after its visit: 20 ticks without a hit, no player or monster at it. Nobody stops it inside
   the Wilderness, nor on the way out.
2. `run-host.ts stop <name>`, and see that it says the bot is out of the world.
3. Ten minutes logged out. Longer is free for the record, which counts time logged in, and costs only the clock.
4. `run-host.ts start <name>`. It goes on with agility-99; no other leg is played instead.

The stop and the start cost 29 played ticks `[local]` (five minutes out, nobody waiting there): out of the world 2 s after the command, on the
course again 2 minutes after the start. Not played: the same with the player really there. After two such rounds with the player still
there, leave the leg to run: up to about 25 meetings it is cheaper than another course.

**A leg refused after a death.** `supervise.log` says `leg-refused`, and in the end `nothing-left`: the leg failed the same way twice, and
`route-failures.json` has it with count 2 and no `refusedTill`. A cause seen `[local]`: a client that stays in the game over a death keeps its old
chat lines, and the plan takes them for new ones (Merlin's Crystal, cured since). By reading, Holy Grail after the Fisherman's line can end so too;
nobody has seen it. The way out is a fresh client and one more try:

1. `run-host.ts stop <name>` at a bank, by the rule above, and see that it says the bot is out of the world: the next client is then a new one.
2. `run-host.ts start <name> --route ironman -- -- --retry`. It sets the count to 0; leave `route-failures.json` alone.
3. Once the leg is done: stop at a bank again, and `run-host.ts start <name> --route ironman`. Name the route: a plain `start` keeps the
   `--retry` of the last one, and with it every restart sets the counts to 0, so that a leg that fails for good is played again and again (read).

Played `[local]` with `supervise.ts` alone, stopped with SIGTERM and started with `--from merlins-crystal --retry`: new client, the leg done in 855 ticks, no
death. Not played: the same through `run-host.ts`; and `--retry` with the old client still in the game, which should fail again.

`[not run]` An errand (a hand route between two stretches of the run) is rehearsed first: in full on our own server, from a
copy of the account (`tools/load.ts <worker> <save>`), then the main route started on that copy from where the errand left it.

- A finding of the leg's watchdog (a slow leg or Slayer task, a loop, danger: `plans.md`, The watchdog) is a `WATCHDOG` line in
  `supervise.log` and wakes the agent session that started the run (`wake.json`; `tools/wake.ts <name>` for another one, which
  works for a run of `run-host.ts`: a plain `supervise.ts` wakes the session it was started in alone, so stop it and start it again from
  the new session). A run
  started by no session wakes nobody until one is named.
  `nobody could be woken` there means it is tried again each minute; the run never waits for it. What is not sent is in
  `wake-owed.json` (the latest 40 lines) for the next start.
- A leg that ended more than 250 ticks and 15% over its figure, or short of its goal, is a `LEG-REPORT` line there: its ticks, tries,
  why it ended short (dead end, code, last phase: the reason in full is in the leg's log) and
  the waits between them, and what cost more than in the best run (`lib/leg-report.ts`). It is no alarm: the lines go out with
  the next finding, or once an hour. `tools/leg-pace.ts --report <runs directory>` gives them for a run that is over. A walk
  inside a `talk` or `interact` step counts as the work itself; a killed try is known up to its last half minute.
- Watch: `run-host.ts status <name>`, and `tail -F` on `supervise.log` (every stop is a line) and on the `LEG`, `PUT-OFF` and
  `RESULT` lines of `supervise-route.log`. `gateway.log` and `supervisor.out` are beside them.
- A loop that gains nothing (no XP, no new quest step, no item more; `lib/gain-watch.ts`) ends by itself. `supervise.log` says
  `no gain for N ticks at <plan>/<phase>` each 1,000 ticks. At 3,000 the run ends and the plan chooses again; 1,500 later, or at the
  third such end in one plan run, the plan gets out of its fight and ends, and the bot logs out and in, once a leg (its preps
  included). The next time the leg is put off for an hour, also when other legs are done in it; with nothing else to play the supervisor looks again every ten minutes. A leg starts with the whole time.
- `hardly any gain for 10000 ticks at ...` is only a line (`slow` in `alarm.json`): the leg makes under a tenth of its own XP a tick
  so far. Nothing ends it. A leg that crawled from its first tick has no pace to compare with and is not said.
- `[local]` Stop: `run-host.ts stop <name>`. The route ends, the bot is logged out, then everything ends. It says whether the bot
  is out of the world. Nothing else stops a run: a process that is killed, by SIGTERM too, is started again.
- `status` says `check down` for a run that is up: nobody would be told of a stop. `run-host.ts start <name>` starts the check alone.
- `[local]` Resume: `run-host.ts start <name>`. It goes on at the first leg not done, and inside a quest where the quest stands.
- It waits for a look (a message says so): see to the bot's gear and what killed it. Then change the code or
  `touch conductor/runs/<name>/route-reload`. Where it was stopped meanwhile: `run-host.ts start <name> --looked`.
- `[run]` New code: commit, stop, pull into the clone, resume. `touch conductor/runs/<name>/route-reload` loads it at a leg's end.
- `[local]` Before a reboot or a shutdown that is planned: `run-host.ts stop <name>`. A shutdown ends the gateway, the client and the
  supervisor at once, so nothing logs the bot out and it is left standing where it is, in a fight too.
- After a reboot: unlock the disk, log in, open a terminal, and

    ```bash
    nix develop <clone> -c bun <clone>/conductor/tools/run-host.ts start <name>
    ```

    `[local]`, with every process killed and the units gone in place of the reboot. All it needs is on disk: `bot.env`, and
    `host.json` with the rest of `conductor/runs/<name>/`. Nothing tells anybody that the machine is down.

A message comes once for each of these: the route is complete, has stopped for good or reached its `--until`; it waits for a look;
more than 5 restarts in an hour; 400 s (1,000 ticks) with no XP, no new tile and no new task while the route plays; 40 minutes
(6,000 ticks) with neither XP nor a leg done; nobody has played the bot for 10 minutes; it could not be seen for 10 minutes; all
its processes were gone; under 3 GB of disk. The 40 minutes are three times the longest such stretch of a whole route `[run]`:
1,849 and 1,866 ticks, the Waterfall Quest, in the recordings of c6fresh1 and c6fresh2. Restarts, nothing left
to play, no progress, no gain, nobody plays, not seen and processes gone but started again share one message an hour: it names all
that is on, and what began since the last one, also where it is over by now. The others come at once, and again each hour while they
last. A wait for a shelf is no "nobody plays", but it counts towards the 40 minutes. A message that cannot be sent is tried again each minute, and neither the run
nor the other messages wait for it. The conditions are in `lib/run-alarm.ts`.

A check that fails is said by a unit of its own (`rs-run-<name>-check-failed`), once an hour until a check ends well. Nothing watches the
timer itself: whoever conducts the real run looks at `at` in `conductor/runs/<name>/alarm.json` each hour, or at the age that
`status` prints. Over two minutes old, it is dead: `run-host.ts start <name>` starts it again and leaves the run alone.

## What keeps it running

`rs-run-<name>.scope` is a systemd unit of the user that holds every process of the run, apart from the shell it was started in.
In it `run-host.sh` starts the gateway and the supervisor again, and the supervisor the client and the route. Outside it, the
timer `rs-run-<name>-check` looks each minute: it sends the messages, starts the whole unit again when it is gone, and ends a
route whose supervisor and client are both dead.

What a user can do about memory, and what not:

- **Killed last.** The kernel, and `earlyoom` here, kill by size plus `oom_score_adj`. Nobody but root sets that under 0. A
  systemd _service_ of the user gets at least 100, which weighs as much as 6 GB here, so the run would go before any test run. The
  unit is a _scope_, which keeps the 0 of the terminal. Start it from a terminal therefore; one the timer had to start again has
  100 (`status` shows it): `stop` and `start` at the next chance.
- `bun conductor/tools/oom-scores.ts` raises an agents' session's own test runs and scratchpad scripts to 800 and its test
  servers and bots to 400, so that they go before the run. `--under` once per folder: the worktrees and
  `<main checkout>-checks`. What `check.ts` and `onetest.sh` start has its 800 from the start.
- **Never swapped out**: `MemorySwapMax=0`. **Bounded**: over 3 GB (its peak was 0.9) the kernel kills its biggest process alone.
- `MemoryMin` is no use to a user: `user@1000.service` is granted 64 MB for all its units, and the machine's own governor needs it.

## What else on this machine could end it

| What                                                                   | What happens now                                                                                                                                                                                           | Left to do                                                                             |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Memory runs out                                                        | above                                                                                                                                                                                                      | root: see below                                                                        |
| The machine is paused by its host, and the clock jumps when it goes on | frozen for 60 s in the middle of play it went on by itself, 7 s after the thaw `[local]`. The pause counts as no idle time for the messages. A long one drops the line, which is the row "line dead" below | the host must not sleep for the length of the run: its own setting, not seen from here |
| Suspend of the VM itself                                               | none in the last ten days, and no idle action is set                                                                                                                                                       | -                                                                                      |
| Disk full (34 GB free of 335, 90% used on 2026-12-23)                  | the run writes 8.6 MB an hour with its recordings (the public test run, 14.5 MB in 1 h 41 min): 330 MB in 38 hours. Agents' checkouts are what fills the disk. A message comes under 3 GB                  | -                                                                                      |
| Logs that grow                                                         | in that number, but for `gateway.log`: a line or two for each action, some 20 MB in 38 hours                                                                                                               | -                                                                                      |
| `nix-gc`, each night at 03:15                                          | keeps the `bun` of a process that runs, and of a dev shell that is rooted                                                                                                                                  | -                                                                                      |
| `nixos-rebuild`                                                        | not automatic; by hand it restarts changed units, and a transient unit is none of those `[not run]`                                                                                                        | none during the run, and no reboot                                                     |
| `wt-reap`, each hour                                                   | removes a worktree with the run's clone in it while the run is down                                                                                                                                        | the clone elsewhere                                                                    |
| `/tmp` is cleaned after 10 days                                        | nothing of the run is in it                                                                                                                                                                                | -                                                                                      |
| `pkill bun`, or an agent that stops "its" processes                    | each is started again                                                                                                                                                                                      | -                                                                                      |
| The user's service manager ends                                        | the unit, the check and all else of the user's go with it. Lingering is on, so a logout does not do it                                                                                                     | the start command                                                                      |
| The machine is off, or waits for the disk's password after a reboot    | nothing here can tell anybody                                                                                                                                                                              | the start command                                                                      |

Drills of `run-host.ts` on our own server at 400 ms, stealing from knights, 2026-12-23. Ticks are the longest time without XP:

| What                                                                                                   | Ticks                                                |
| ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| Client killed; gateway killed                                                                          | 44; 44                                               |
| Supervisor killed                                                                                      | 14, which play has by itself                         |
| Supervisor killed, and the client 8 s later                                                            | 155; 499 before the check ended the route left alone |
| The whole unit stopped                                                                                 | 117, up to a minute of it until the next check       |
| Memory of the unit filled by another process                                                           | 8: that process was killed                           |
| Its limit under what the run needs: route, client and supervisor killed                                | 56                                                   |
| Frozen for 60 s                                                                                        | 168, of them 150 the freeze                          |
| Every process killed and the timer gone, a minute's pause, the start command from an empty environment | 198, of them 150 the pause                           |
| Server stopped for 403 s                                                                               | 1,085, of them 1,007 the stop                        |

The same with a fresh account on route `ironman`, first legs, our own server at 400 ms, 2026-12-23 `[local]`:

| Case                                                                    | Ticks without play                  |
| ----------------------------------------------------------------------- | ----------------------------------- |
| Client killed / supervisor killed / gateway killed                      | 13 / 1 / 12                         |
| Line silent for 30 s / for 5 minutes                                    | 77 / 752, of them 75 / 750 the drop |
| Game server down for 38 s                                               | 105, of them 95 the outage          |
| All units stopped as by a shutdown, a minute's pause, the start command | 258, of them 150 the pause          |

`stop` in a fight logged the bot out in 8 s, and `start` went on at the same leg and the same monster. On top of these comes what a
new client costs: it does not trust the stored bank and walks to the nearest one first, 137 ticks after the server's restart.

`[not run]`: the real Inbox, a full disk, a real reboot, and the messages for no progress, no gain and a bot that is not seen with a
real client.

**Logins.** Every login of a supervisor goes through one count (`LOGIN_WAIT_MS` in `lib/supervise.ts`): a dropped line is picked up
at once, and logins that each fail or drop within a minute make ten in the first hour and six in each later one `[simulated]`. A
server that is down is knocked at more often, as nothing logs in. A wrong password (3) ends the run for good. A `route-reload` ends
such a wait, once. A new supervisor counts from 0, so do not start one over and over by hand.

On a public server no bot of this computer logs in any more after a ban (4), a full world (7), a login limit (9), a refusal of the login
server (11), too many logins (16) or a locked account (18), whichever bot got it. `WATCHDOG <bot> login-refused` says so at once, with the
code and how long ago the bot was last in the game, and `loginRefused` in `alarm.json` holds it. The supervisor stays up and never tries by itself.
Look at the end of `lite-client.log` and find the cause; once it is gone, `bun conductor/tools/bots.ts allow` is all it takes: the run goes on by itself within
5 s. The server also answers 16 while a login of the same name is still under way, so a bot whose last login got no answer (killed or cut in
the middle, given up after 60 s) waits 30 s for its next. A login file that cannot be read does not keep the real run out. Any other code is tried again as above, and after ten minutes
without a login `WATCHDOG <bot> no-login` says so once (`noLogin` in `alarm.json`, until it is in again).

After a crash during a login (`WATCHDOG <bot> login-note`, `loginNote` in `alarm.json`): look at the hiscores or the gateway whether the
bot is in the game, and at the last login's answer in its `lite-client.log`, then `bun conductor/tools/bots.ts allow`; after a refusal only once its cause is gone.

A client whose line is cut logs in again by itself, the real run's before the UberBots'. Known limit: if an UberBot did so just before the
real run, and the real run is cut again within 20 s, it is back up to about 10 s later. Safe is no companion on the public server during the real run.

What needs root, and so the person's own configuration:

- `oom_score_adj` under 0 for the run. `earlyoom` and the kernel then never pick it.
- Real `MemoryMin` for the run: 1 GB more on `user-1000.slice` and on `user@1000.service` both, or the claim takes from the desktop's.
- A start by itself at a boot: a unit file in `~/.config/systemd/user`, which home-manager writes. It would still wait for the disk's
  password, and would run with a score of 100.

## Interruptions

Played on our own server behind the relay, in the middle of a Slayer fight. Ticks are from the cut to the next XP drop.

| What                                      | What happens                                                                                                                                                                                       | Ticks                                                   |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Line dead for 5 s                         | client and route start again by themselves                                                                                                                                                         | 22                                                      |
| Line dead for 90 s                        | the same, 13 s after the line is back                                                                                                                                                              | 258, of them 225 the cut                                |
| Client killed                             | the same                                                                                                                                                                                           | 37                                                      |
| Gateway restarted                         | the route ends `failed`, starts again in 5 s; 30 s after several ends with no leg's goal met between                                                                                                     | 161, with the 30 s                                      |
| Supervisor killed                         | the route plays on alone; a new supervisor waits until it ends and then takes over                                                                                                                 | 0                                                       |
| Server stopped, once 2 min and once 8 min | knocks every 5 s for a minute, then up to every 30 s, after ten minutes every minute (measured when it was every 5 s throughout), resumes the quest or skill where it stood; playtime stands still | 31, from the server's first answer to the route's start |

An own server that ran with `LOGIN_SERVER=true` leaves `market.sqlite` behind, and `up.sh` then refuses to start it: retire the file as it says.

**Keep the connection steady**: when the line breaks, the client logs in again within seconds, but if nobody can log in for
minutes the bot stands where it was. The worst places are the Slayer trolls, where Protect from Missiles lets the melee trolls hit
(4 of 5 bots without a prayer that helps died from 60 HP before the server logged them out), and the scale trips for the goutweed
potions in Taverley, with about 220 to 260 ticks of a blue dragon facing the bot under Protect from Magic, without a dragon shield.
In two whole runs (22 and 23 December) a breathing dragon faced the bot for 268 and 371 ticks in all.

Not tried: a server that crashes without saving (it saves every 1,500 ticks), this machine asleep.

## What needs a local server

Read from the import closure of `run-task.ts`, `supervise.ts` and every task, route and plan.

| What                                                               | On a remote server                                                                                                           |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `/status` (supervisor, lease check, log-out, tick length)          | asked of the bot's own gateway (`gatewayOrigin`), never of the game server                                                   |
| Save before each leg (management port)                             | skipped: no replay or load of a leg from this run                                                                    |
| `save.ts`, `load.ts`, `library.ts`, `supply-audit.ts` | no use; the route does not call them                                                                                         |
| Playtime                                                           | in the `.sav`; the server's `/api/hiscores?ironman=1&player=<name>&limit=1` shows it as of the last level it took in. Here: the `ticks` of the `LEG` lines, which miss logins, waits between runs and stopped tries                       |
| Iron Man status (`/api/ironman`)                                   | asked of the game server. An answer from its database, given while the bot is logged out, counts as none: `ironman-not-live` |
| World panel of `plan-view.ts`                                      | empty unless the server has its feed on                                                                                      |
| Players at the Slayer spots (`tools/world-feed.ts`)                | counted beside the run from the server's own map page, one request a minute; `RS_WORLD_FEED=off` runs without                |
| Fast clock                                                         | none: 400 ms                                                                                                                 |
| Maps, shop stock, item data                                        | read from this checkout: it must be of the server's revision, or the client exits with code 3                                |

What the run remembers and the server does not is in `conductor/runs/<name>/`: `bank.json`, `bank-tick.json`, `deaths.json`,
`pace.json` (what a crowded Slayer spot paid so far, and the spots given up in the last two hours), `restocks.json` (the leg being played, which a new process goes on with, and the legs passed at a dead end), `route-failures.json`, `route-status.json`, `shop-advantage.json`. Keep the folder with the account: nobody clears it, and a move to another clone or host takes it along.
Without `bank.json`, a bot that stands where it can reach no bank (the Holy Grail's realm) stops for good: `bank not read`, nothing left to play `[local]`. A killed process leaves the file.
`lite-client.old.log` holds the last 100 clients' output, the end of each: why a line was lost.

Every death is a ping: leg, tile, what hit last, what was lost; one that came while the line was down is found at the next login. After the fourth, or once deaths hold back every leg left, the
supervisor logs the bot out and waits (`waiting for changed code or a route-reload`). See to the bot's gear and what killed it,
then change the code or make `conductor/runs/<name>/route-reload`; a run that was stopped is started with `run-host.ts start <name> --looked`, which
holds for that one start.
After two deaths in a leg with nothing gained between, that leg alone is not played again: a `WATCHDOG <bot> leg-barred` line says so once, and
`WATCHDOG <bot> deaths-wait` that the route waits; `barred` and `deathsWait` in `alarm.json` hold both until somebody has looked as above.

**A player's kill is counted apart** (lib/deaths.ts): it counts for neither of the two rules above and never ends the route. A
`WATCHDOG <bot> player-kill` line says each one: the leg, the tile, the killer's combat level where seen (no name) and the count;
`playerKills` in `alarm.json` holds the last three, each with what was lost and the legs held for want of it (those wait for a
`route-reload`, not for `kills-looked`). The leg is played again once 1,000 played ticks have passed, the game's mark; with
nothing else to play the bot waits in the game beside a bank, and gives the wait up as soon as it does not go quietly: the
route ends `put-off`, its end gets the bot safe, and the supervisor starts it again, which waits out what is left. A death inside the mark is counted as any other. After the third kill no leg
that goes to the Wilderness is played (told by its plan's phases, lib/wild-leg.ts), and the rest of the route goes on. Once the
kills have been looked at, `touch conductor/runs/<bot>/kills-looked` opens the Wilderness again: a reload, `--looked` and changed
code do not.

It wakes in Lumbridge with 1 HP (the server's `death.rs2`); the run gets itself fit before anything else (lib/plan/wake.ts): the
food it holds, else a bank's, else kebabs, else it waits where it stands. That is done for a kill on record and for nothing
else, until the bot has been fit (85%) once or has played 1,000 ticks since the kill. Without food and coins it waits to half its
Hitpoints only, and a wait under way goes on past the 1,000 ticks `[run]`: from 3 to 21 of 42 in 12 minutes, then it stole on, slowly.

Two limits of this, known and left as they are:

- An ordinary death within those 1,000 ticks also wakes at 1 HP, and only the ordinary guard for low HP looks after the bot then. Worst
  case about 4,900 ticks of rest at 99 Hitpoints (reckoned, not played).
- A `player-kill` line may reach the conductor late: one message of findings goes out in 3 minutes, and it is read when the
  session's turn ends. The run does not wait for it.

Never played of the care after a player's kill:

- the process killed by SIGKILL between the kill and its line;
- food that came into the bank only after the process started;
- the end `deaths-wait`;
- a rest cut short by a hit (a unit test only).

## What differs from our own server

- **Accepted risk: another player's item on a map spawn tile.** If he takes the spawn and leaves one of the same item there, it
  looks exactly like the spawn. The bot takes it, and that ends the Iron Man status for good. The guard refuses the tile only if
  it can tell (lib/ground-owner.ts, learnings/ironman.md). Accepted as rare on 2026-12-25 (UTC) for the takes a route makes off
  spawn tiles, such as Snape grass, Dwellberries and the Spade for Plague City.
- **Accepted risk: Plague City after a death that took the Book, Bravek's note, the hangover cure or the Warrant** (read in plan and
  scripts, not played). The plan does not get them again and the quest stands still. The game does: Jethick gives another Book for the
  Picture, Bravek another Warrant ("They won't listen to me!"), and the cure is mixed without the note. So: change
  the plan, bring it into the clone (New code, above), and the account goes on. Accepted on 2026-12-25 (UTC), as nothing in the city was seen to attack.
- **Accepted risk: quest things in the bank.** A quest leg put off alive halfway, and a next leg that banks the pack: the quest does not
  take its things out again, and who gave them gives no second one (Death Plateau, Eadgar's Ruse, Troll Stronghold, Priest in Peril, Merlin's
  Crystal, Plague City, Rune Mysteries, Holy Grail; read, not played; in none of four recorded runs). So: `run-host.ts stop <name>` at a
  bank, take the things out, `run-host.ts start <name>`. Accepted on 2026-12-25 (UTC).
- **Shelves are emptied.** Seen on 2026-12-23: Betty in Port Sarim held 0-5 of 1,000 Earth and Water runes and no Mind, Chaos or
  Death rune; the Ardougne Baker had nothing at all. What that costs: the supplies rule under Before the first login.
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
- `[run]` The White berry walk of Herblore was the bot's second death: a player froze it at (3048,3642), Wilderness level 16, and killed it on
  the way out, 7 Swordfish eaten. In five looks over four minutes two to five players were between there and the berries. That run ended
  Herblore without berries, the banked herbs were enough for 99, and `goutweed-potions` no longer goes there.
- The server's own words (README): a bot-only world, no manual play, no promise that accounts last.
