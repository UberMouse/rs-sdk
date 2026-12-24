# Plan viewer

A local web page that follows what a bot is running (a plan, or a task run on its own), shows its
past runs grouped by the conductor session that ran them, and shows the bot in a live 3D view of
the game world.

```bash
bun conductor/tools/plan-view.ts            # http://127.0.0.1:7790/
bun conductor/tools/plan-view.ts --port 7791 --root /path/to/checkout   # one checkout only
```

It is read-only: it reads the run logs and watches the bot in observe mode, which never takes
control, so it is safe beside a running plan or task-runner. It binds to 127.0.0.1 unless given
`--host`.

## What it shows

- **Bot picker and Follow live.** The bot list is every bot with plan or task logs, running ones
  first. Integration tests' throwaway bots (`it` and ten characters) are listed apart, last.
  Following, the page shows the bot's newest run, plan or task, and switches when a new one
  starts. Picking a past run turns following off; "Back to live" or the toggle turns it on again.
  The URL hash (`#bot=<bot>&run=<runId>`) keeps the view across a reload.
- **Sessions sidebar.** The bot's plans and its task runs of their own (marked `task`), grouped
  by Claude Code session and newest first. A plan's phase runs are not listed: they are inside
  their plan. Logs from before runs were stamped are grouped by day as "Untagged". A session that
  a checkout's `.durable-state/state.json` names is labelled as the conductor's, with its goal.
- **Right now** (while following). What the bot does at this moment, first on the page and big: what it is on, how much is left, how
  fast against the plan, food and materials, what comes next and what looks wrong (below).
- **World.** rs-world, a live 3D view of the game, following the bot: its body, the NPCs and
  players around it, their animations, chat and hitsplats. It streams the engine's world feed
  straight from the browser, so it needs the engine started with `WORLD_FEED=true`
  (`conductor/local/up.sh` does); the panel says when the feed is off or the bot isn't logged in.
  "3D view" turns it off (remembered per browser); "Open in a new tab" opens it full size.
  The bot panel sits to its right, as tall as the view (drag the handle under it to resize both);
  with the view off it runs down beside the plan.
- **Path to max.** The route's legs against the best run, as a speedrunner's split timer (below).
- **Run header.** State (running, ended with its status, or "no result" for a run whose process
  is gone without one), duration, the run's stops (`run until`), the plan's own `until` as its
  source writes it with what it read at the latest choice, `requires`, session, and on the end,
  the result's reason, XP, levels, inventory delta and (plans) bank delta.
- **Timeline** (plans). One lane per phase in plan order, a bar per phase run coloured by status
  (with an icon and label in the legend and the tooltip), and a "now" line while it runs. Click a
  bar to open that run below.
- **Phases** (plans). Why each phase runs and what it is worth, in selection order. Its `when`
  and `until` as the plan source writes them (read from its `phase(...)` call; a phase a helper
  builds says so), each marked ✓ or ✗ by what it answered at the choice that started the phase
  run shown below, with the values it read there (`inv('Raw tuna') = 0`). Then its runs and
  failures, its share of the plan's time, time per run, XP and XP/h (each finished run's XP is on
  its `phase-end`, the run in progress's on its log's latest `progress`, rated over the time to
  it; the result's totals once the plan ends). Under it, the
  plan's time split into productive (phases that gained XP), overhead (phases that gained none),
  unrated (XP not known yet) and between phases, and its XP/h. The running phase is highlighted.
- **Phase run, or task run.** The open run (or the one picked): for a phase, the selection that
  started it (each phase's answer, the inventory, free slots and the bank as last seen); for a
  task run, its params. Then the steps entered and the last 200 lines of its log.
- **Bot** (beside the 3D view). Live position, HP, combat, inventory, equipment and skills, from
  an observe-mode connection. It is the bot now, not at the time of a past run.
- **Plan source** (plans). The copy of the plan file that ran; clicking a phase name highlights
  its line.

## Right now

`lib/now/` works it out from what the run has written, so it shows a run of an older build too; the server sends it as the live
stream's `now` event when it changes (looked at every second). `tools/plan-view/now-panel.ts` draws it, `now-logs.ts` gathers it.

One shape for all work (`Now` in `lib/now/now.ts`): a title and kind, one line of what it does, a count with its total, a pace with
what was planned, a few labelled facts, what comes next (with a countdown where a wait has an end), what ends it, and alarms. A
fact that is not known is left out or shown as a dash.

| What                                                                                                               | From                                                                                                     | Where                   |
| ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ----------------------- |
| Any leg: its goal, level progress, "about 246 fish to go", its pace against its figure                             | the plan's own `until` (else the leg's), asked with `tools/plan-view/plan-about.ts`                      | `basics.ts`, `goals.ts` |
| What the phase does, the materials left, what is still to buy, a sold-out shelf                                    | the task's params, log and pack; one row a task                                                          | `tasks.ts`              |
| A quest's step                                                                                                     | `quest-steps.json`, the phases of the best run in order (`tools/plan-view/quest-steps.ts` makes it)      | `basics.ts`             |
| Slayer: kills left, master, Slayer XP a tick with trips, food and the food it leaves at, time fighting, food trips | below                                                                                                    | `slayer.ts`             |
| Logged out for a shelf                                                                                             | the end of `supervise.log`                                                                               | `now-logs.ts`           |
| Alarms                                                                                                             | a pace too slow (`pace.ts`), under half the time in fights, a sold-out item, the run watchdog's findings | `describe.ts`           |

A task gets its line and count by a row in `tasks.ts` (a test asks one of every catalog task); a plan with facts of its own gets a
pure function beside `slayer.ts` and a line in `describe.ts`.

**Kills left** is the game's figure less the kills since. The master says the count and the Enchanted gem what is left; every rise of
Slayer XP after that is a kill (one shared with another player pays half and still counts), from the plan's choices up to the open
phase and from its recording since. The rises must add up to the XP gained, else no number is shown. After a restart the gem says only
what is left, so the count and the master come from the run before. On the public run of 2026-12-23 the rises equalled the count
asked for in all eight tasks it finished, and the gem agreed after a restart (80 less 23: 57). Runs older than the task's logged XP
show no kills.

**The pace** is the run watchdog's own verdict (`lib/leg-pace.ts` `paceVerdict`, worded by `lib/now/pace.ts`): from the same log, the
same tries before and the same figures (`docs/plans.md`, lowrate), so the page says "Slow" exactly when the alarm goes. All ticks
count, trips and restarts too. A leg is held to its figure in `lib/leg-pace.json`, a Slayer task to its kind's row of `KIND_YIELD`, or
to the plan's average where the plan would swap it; the panel names which. "Behind the plan" is over 1.3 times the expected ticks, but
by less than the alarm's 600. "Poor task", an alarm too, is a kind whose own plan is under 60% of the average over all tasks: the bot may
keep that plan and still lose the run time. Turael's kinds are never poor, as no plan can swap them.

A run that plays but has written nothing for 15 s, or that can't be read, is headed "Last seen 40 s ago" and no longer "Right now". What
a leg says of itself is read again for each run, and a minute after it could not be read.

## Path to max

The panel on the left of the World shows, for a bot that has played a leg of the Iron Man route, how far it is and how it
does against the best finished run (`c6fresh2`, 228,656 ticks). Ticks are the unit; the hours beside them are at 400 ms.

- On top, **how far behind or ahead** the run is.
- One line per **split**: a fixed list of 18, always the same ones in the same order (`SECTIONS` in `split-sections.ts`).
  That file alone says which leg belongs where and what every split and leg is called; a test fails for a leg of the route
  with no split or no name. A leg nobody listed counts in the split it is played in, as "Extra work". Click a split for
  its legs.
- **The split being played** has a pace from its first ticks on: behind or ahead of the best run at the same XP, or for a
  quest at the last step done, and where it will end if it goes on as it has. Where the best run has nothing to compare
  with, the panel says so. These lines are about the leg being played, and "Rest of this split" is what its other legs
  took: together they are the row's figure. Herblore gets no projected end, as its XP comes in bursts, and Crafting only after
  a third. Only the `ironman` route (and its opening) has this panel.
- `‖` marks a split left half way ("paused at 90"): it counts for the part that is done. A phone shows the splits around the
  one being played and those left half way; a button shows all.
- **Gold** (★): fewer ticks than that split took in any reference run. A reference run is itself shown against the others.
- Below, the ticks so far, the **projected end**, what it leaves under the record to beat (290,525) and under our own aim
  (252,000), and the skills at 99.

**The counting rule** (`split-pace.ts`):

1. Every tick belongs to one split, by the leg it was played in. Coins stolen inside another leg (`leg-coins`) are coin work.
2. A split is given credit for what it has got done: the ticks the best run had needed to get as far. For a skill that is
   read off the best run's XP curve, whichever leg trained it; for a quest it is that leg's ticks once it is done, and up to
   the last step done before that.
3. Behind or ahead = its ticks less its credit. The run's figure is the sum of its splits', and the projected end is the
   best run's end plus that figure.
4. Work not done earns no credit, so a leg skipped, put off or stopped half way is never time won. What the run turned out
   not to need is settled when its split closes: its goal reached and no leg of it open. How many coins are needed shows
   only when Runecraft begins: until then their ticks are taken as the best run's.
5. Work done again costs its ticks and earns nothing twice.

Between two XP readings or steps the figure stands until the next one is overdue. The end a split is heading for goes by its
own rate; the projected end of the run takes everything left at the best run's.

**How ticks are counted** (`countRun`). The plan logs' `tick` is the client's own count: it starts at 0 with each login and
goes on between plans, so nothing is missed that the `LEG` lines miss (killed plans, gaps, waits logged in). Every tick up to
a leg's start is the leg's before it.

- With saves (our own servers) each `before-<leg>` save's playtime sets the count right: exact at every leg's start, within
  4 ticks in between.
- Without (a remote server) the end of each login is taken from `supervise.log`, at the tick length the session has shown.
  Logged out nothing counts. A login can hide up to 6 ticks (measured against c6fresh1's saves), so the panel marks the
  count `≈`. The public run's 28,264 ticks after 18 logins were 2 off its logged-in wall
  time.
- On a fast clock the wall clock says nothing: the figures move only as the logs do (every 30 game seconds).
- A run is taken as stopped when its processes are gone, or its logs have been silent for 5 minutes.

**The reference runs** are `reference-runs.json`, written by a script from a finished run's directory. Add one with:

```bash
bun conductor/tools/split-reference.ts <runs directory> --name <run>   # --dry only prints
```

It holds the ticks of each leg, the XP curve of each skill split and the steps of each quest leg, thinned to what the figures
need (a curve is within 0.5% of its split). Run it again for both runs when a leg changes its split.

`c6fresh1`'s legs include what it stood logged in between its parts. The preps of a leg are the leg's: `slayer-99`'s
bank-pack after `power-amulet` is in `slayer-99`.

`splits.ts` holds the clock, `split-pace.ts` the counting, `splits-logs.ts` reads the files, `splits-panel.ts` and `splits.css`
draw. `route-legs.ts` lists the legs in a process of its own (importing the route takes 450 MB), from the checkout the run
plays in, again when its routes change.

## Where the data comes from

The plan log (`conductor/runs/<bot>/<runId>-plan-<name>.ndjson`, events in
[`plans.md`](plans.md)) is enough to rebuild a plan's view; each phase run's own log adds its
steps. A task run's log (`<runId>.ndjson`, `<runId>` being `<fileStamp>-<task>`) is the same
whether it ran on its own or as a phase; the viewer shows it as a run of its own unless its
result names a plan (`partOf`) or a plan log names it as a phase (`phase-start`, `phase-end`, the
result's `recent`, or the open phase of a log from before `phase-start`). It reads task logs
before plan logs: `runPlan` logs `phase-start` before the phase's log exists, so a running phase
is never mistaken for a run of its own.

Two additions make following a live run exact:

- `phase-start` (`{ phase, index, runId, logFile }`), logged by `runPlan` when a phase run
  opens, names the log to tail while the run is in progress. Logs from before it name a run
  only at `phase-end`, so for those the viewer takes the first log of the phase's task stamped
  at or after its selection.
- The CLI's `source` event carries `pid` and `session`: first in a plan's log (with the plan file
  and its copy), and in a task run's own log (not in a phase's: its plan's has it). `pid` tells a
  running run from one hard-killed without a result (a dead pid). `session` is
  `$CLAUDE_CODE_SESSION_ID` (task-runners are subagents, so they share the conductor's), else the
  checkout's durable-state `sessionId`, else null. Logs without a pid count as running while they
  (or a plan's open phase's log) or their recording changed in the last 5 minutes.

The viewer reads `conductor/runs/` in this checkout and every worktree of it (`git worktree
list`), so runs from any worktree show up; `--root` narrows it. `bot.env` for the observer and the
world panel is looked up in the same checkouts.

### The world panel

rs-world ([github.com/maxbittker/rs-world](https://github.com/maxbittker/rs-world), a fork of
dennisdev's rs-map-viewer) renders the map from rs-sdk's rev 289 cache and streams players and
NPCs from the engine's world feed (`ws://<engine>/worldfeed`, `server/engine/src/web/worldfeed.ts`).
It shares memory with its workers (`SharedArrayBuffer`), which a browser allows only on a
cross-origin isolated page, and a page framed by one. So the viewer:

- serves its own page and chunks with `Cross-Origin-Opener-Policy: same-origin` and
  `Cross-Origin-Embedder-Policy: require-corp` (it bundles the page with `Bun.build` on first
  request: Bun's HTML-import routes can't set headers);
- serves rs-world from its own origin at `/rs-world/`, proxied from the published build
  (`https://maxbittker.github.io/rs-world/`, the cache included) with the same headers. Files
  are cached under `$XDG_CACHE_HOME/rs-sdk/plan-view/rs-world` (else `~/.cache/...`):
  content-hashed ones (`static/`) are kept, the rest revalidated by ETag, and served from the cache
  when GitHub Pages can't be reached. The first load needs the network;
- frames `/rs-world/?live=<feed>&follow=<account>`, the feed from the bot's `bot.env` `SERVER`.

**From another device.** Keep it bound to loopback, put an HTTPS proxy in front, and name the host
the proxy is reached by: `--allow-host <name>` (repeatable, exact, none by default; any other Host is
refused, so a page that rebinds its name can't read the logs). The page needs HTTPS there, or no 3D
view. Whoever reaches the proxy reads the run logs and the live bot. A bot on a local engine
(`ws://localhost`) shows no 3D view from another device: its feed address is this machine's own.

A browser isolates only a secure context, so open the viewer at `localhost` or `127.0.0.1`; from
another machine (`--host`) the panel says it can't, and the feed URL is the engine as the viewer
sees it. `GET /api/world?bot=` tells whether the feed is on: it opens the feed and waits for its
hello, else reads the refused handshake's status (404 off, 403 needs `WORLD_FEED_TOKEN`, 503 full).

**A bot on a server that isn't ours** (its `SERVER` is not on this machine). The viewer process sends
that server nothing: its feed is never probed, and the bot's item icons come from the shared local
engine. The one remote feed the page may watch is the public server's, listed in `world.ts`
(`ALLOWED_REMOTE_FEEDS`); it is the feed the published rs-world connects to by default. The browser
opens that one connection per open page and lets it go 30 seconds after the page is hidden ("Open in
a new tab" is rs-world itself, and keeps its connection while that tab is open). Never frame
`/rs-world/` without `live=`: it would connect to that default. To watch a run that plays from
another checkout through a gateway here:

```bash
bun conductor/tools/plan-view.ts --root <checkout>   # then http://127.0.0.1:7790/#bot=<bot>
```

## How it is built

`conductor/tools/plan-view/`:

- `model.ts`: pure folds of plan, task and phase logs into what the page shows (a task run of its
  own folds as a run of one phase, its own log), session grouping and which run to follow. No
  Node imports: the server and the page fold with the same functions.
- `store.ts`: finds the checkouts, lists and folds plan and task logs (cached by size and mtime),
  tells a task run of its own from a phase, decides liveness, tails growing logs (a half-written
  line waits for its newline).
- `observer.ts`: one observe-mode connection per viewed bot, a snapshot a second, closed 10
  seconds after its last viewer leaves.
- `world.ts`: the rs-world proxy and its cache, and the world feed probe.
- `server.ts`: `Bun.serve`: the page (built once, served cross-origin isolated), `GET /api/bots`,
  `/api/sessions?bot=`, `/api/run?bot=&runId=`, `/api/phase?bot=&runId=`, `/api/world?bot=`,
  `/api/splits?bot=` (Path to max, asked for every 2 seconds), `/api/item-icon`, `/rs-world/*`, and `/api/live?bot=`,
  a Server-Sent Events stream: `runs` when the list changes, `run` (a snapshot) when the followed
  run changes, `run-events` as its log grows, `run-state` when its process is found gone, `phase`
  and `phase-events` for its open phase run (a task run's own log), and `bot` snapshots.
- `app.ts`, `page.html`, `style.css`: the page, plain DOM, light and dark.
- `splits*.ts`, `splits.css`, `route-legs.ts`: Path to max (above).
- `now-panel.ts`, `now-logs.ts`, `recording.ts`, `now.css`: the Right now panel; what it says is worked out in `lib/now/`.
- `plan-about.ts`, `quest-steps.ts`, `source.ts`, `reference-runs.json`: a leg's goal and Slayer spots, the recorded
  steps of each quest, a plan's source as text, and the runs that splits are compared with.

Tests: `conductor/test/tools/plan-view/` (folds over a real plan log in
`conductor/test/fixtures/plan-view/`, task runs and how they are told from phases, liveness, the
tail, the endpoints, the isolation headers, the rs-world proxy and feed probe on stubs, and a live
stream).
