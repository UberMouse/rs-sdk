# RS-Agent Bot Guide

You're here to play the mmo game through the progressive development of botting scripts, starting small then adapting to your desires and ideas.
It is strongly recommended to get started and make the first step towards your goals, then researching and learning as you go.

**Codex:** read [docs/codex.md](docs/codex.md) first. **Claude:** the same page says how to ask Codex for a second opinion, a review or a small build.

## First Time Setup

**Create a new bot using the setup script:**

Ask the user for a bot name (max 12 chars, alphanumeric). If they skip, use the command without a username to auto-generate a random 9-character name.

```bash
# With custom username
bun bots/create-bot.ts {username}

# Auto-generate random username
bun bots/create-bot.ts

# Use local server (sets SERVER=localhost in bot.env)
bun bots/create-bot.ts {username} --local

# Use a custom server
bun bots/create-bot.ts {username} --server=myserver.example.com
```

This automatically creates:

- `bots/{username}/bot.env` - Credentials with auto-generated password
- `bots/{username}/lab_log.md` - Session notes template
- `bots/{username}/script.ts` - Ready-to-run starter script

### Start a Game Client (scripts only)

Scripts (`bun bots/{username}/*.ts`) and `bun sdk/cli.ts` need a running game
client; they never start one. Before running a script, start the headless lite
client in the background and leave it running:

```bash
cd server/webclient && bun install && bun src/lite/runner.ts {username}
```

It logs `Gateway connected, registering as '{username}'` once it's ready. One
process per bot; it exits non-zero if the game session ends. Without it, a
script exits with `No game client is attached`. MCP `execute_code` doesn't need
this step; it opens a browser client itself.

For a client you can watch, or that agents can screenshot
(`bun conductor/tools/screenshot.ts {username}`), run the rendering client instead:
`bun conductor/tools/client.ts {username}` (Chrome window; `--headless` for none).

### Quick Start

1. Install dependencies: `bun install` (from project root)
2. Open project in your AI coding tool — the MCP server will be available automatically
3. Control your bot with suggestions.

### Tools

| Tool                           | Description                                    |
| ------------------------------ | ---------------------------------------------- |
| `execute_code(bot_name, code)` | Run code on a bot. Auto-connects on first use. |
| `list_bots()`                  | Bots this MCP server has connected (live or dropped) |
| `disconnect_bot(name)`         | Disconnect a bot and release its controller lease |

### Example

```typescript
// Just execute - auto-connects on first use
execute_code({
  bot_name: "mybot",
  code: `
    const state = sdk.getState();
    console.log('Position:', state.player.worldX, state.player.worldZ);

    // Chop trees for 1 minute
    const endTime = Date.now() + 60_000;
    while (Date.now() < endTime) {
      const tree = sdk.findNearbyLoc(/^tree$/i);
      if (tree) await bot.chopTree(tree);
    }

    return sdk.getInventory();
  `,
});
```

See `mcp/README.md` for detailed API reference.

Code runs in an async context with `bot` (BotActions) and `sdk` (BotSDK) available as globals.

## Reporting SDK Bugs

When the SDK has a bug or rough edge, first find a workaround, then file a report. One command, no auth, no permission needed:

```bash
bun sdk/bug-report.ts "incorrect results from bot.foo(), had to use raw sdk.sendFoo() instead for xyz reason."
```

Important note: The game itself is extremely well tested and complete, it's not buggy. If you can't figure out how to do something, don't blame the game, blame your assumptions and keep investigating. File a bug report _after_ you figure out
what's going on, don't just assume the game is broken because you got confused, and give up. The SDK is a thin layer on top of the game, and the game is the source of truth.

After filing the bug, keep working on your goal!

## Conductor: autonomous play toward a maxed account

This fork adds a conductor system (overview: `conductor/README.md`). A Claude Code session
running the `conductor` skill picks objectives and dispatches subagents (`.claude/agents/`) that
run, write, review and learn from deterministic bot tasks in `conductor/tasks/`. A task's steps
are generators that act only through the ops in `conductor/actions/`, never the SDK; the engine
runs them and handles death, low HP, dialogs and stops at every wait (design:
`conductor/docs/interruptible-tasks.md`).

- Local stack: `conductor/local/up.sh` (gateway `:7780`, engine `:8888`); create bots with
  `--local`. One shared server runs from the main checkout, where its database and player saves
  live; worktrees use it as is (`save.ts` and `load.ts` ask the engine where its saves are). The
  Grand Exchange is off locally, so a `.sav` file is the whole saved state of an offline player. Need a world to yourself (no shared spots, shop stock or NPCs with the main bot)? `conductor/local/up.sh --instance <n>` runs an isolated stack and `load.ts <worker> <save> --instance <n> --client` moves a worker onto it (`conductor/docs/parallel-bots.md`).
- Tasks: `bun conductor/run-task.ts --list` for the catalog index, `--list <task>` for a task's params, rules and spots;
  `bun conductor/run-task.ts {username} <task> --params '<json>' --until ticks:300` to run one.
  Plans compose tasks into one looping run: `bun conductor/run-task.ts {username} --plan <file>
  --until ticks:300` (promoted plans in `conductor/plans/`, drafts in
  `conductor/runs/<bot>/plans/`; design: `conductor/docs/plans.md`). The last line is always
  `RESULT <json>`.
- Tools in `conductor/tools/`: `client.ts` (watchable client, GPU off by default),
  `screenshot.ts`, `stats.ts` (XP/hr per method), `progress.ts` (distance to max), `save.ts`
  (snapshot a live bot's save without a logout; restore it), `load.ts` (load a library save
  into a worker account), `library.ts` (the scenario saves in `conductor/saves/`). Design:
  `conductor/docs/parallel-bots.md`. Every task run is recorded next to its log; `replay.ts
  <run>.ticks.ndjson.gz` re-runs the current code on it and shows the first decision that
  differs. `capture-state.ts` saves a bot's live state as a unit-test fixture. `plan-view.ts` serves a
  page that follows the plan or task a bot is running, shows its past runs by session, and the bot
  in a live 3D world (read-only).

Rules for every agent working in this repo:

- **One controller per bot.** The gateway refuses a second control connection to a bot (the
  SDK's `connect()` rejects naming the holder) unless it asks for takeover (`--takeover` on
  `run-task.ts`, `RS_TAKEOVER=1` for a script). Never take over a bot another agent is driving,
  and never route around the refusal with an ad-hoc script: wait, or report back. MCP
  `execute_code` takes the lease on its first call for a bot and keeps it between calls until
  `disconnect_bot` or the MCP server exits, so `run-task.ts` is refused after an MCP call until
  you disconnect; `execute_code` itself is refused while a task or script drives the bot. An
  auto-reconnect after a drop re-takes the lease if it is free but never pre-empts a task
  (takeover applies to a first connect only). Read-only tools (`screenshot.ts`, `progress.ts`,
  `sdk/cli.ts`, chat) connect in observe mode and are always safe.
- **In a conductor run, test on a worker account, not the conductor's bot.** Smoke tests and
  experiments load a save into a worker (`bun conductor/tools/load.ts <worker> lib:<save> --client`);
  only the conductor's task-runner dispatches drive its bot. Workers never trade with other
  players: a worker can hold a copy of the main account's items.
- **Task code is reviewed before it is committed**, with the `task-review` skill. Write to its
  lenses in `.claude/review-lenses/`.
- **Task code is tested.** A new or changed task has unit tests on scripted worlds
  (`bun test conductor`, no server needed) and a smoke test in `conductor/test/integration/smoke/`
  (`bun run test:integration <filter>`, needs the local stack). What each must cover:
  `conductor/README.md` (Tests) and `.claude/agents/task-author.md`.
- **Game knowledge goes in the knowledge base** per the `knowledge` skill, not in task code
  comments or agent prompts.
- **Long runs keep state on disk** in `.durable-state/` (the `durable-state` skill), so they
  survive compaction and resumes. The `rs-ops` mod (`.claude/skills/rs-ops/README.md`)
  compacts an idle conductor over 25% context while its `inFlight` lists background work, and
  any idle session at 75% after a cancellable toast; `/rs-autocompact` shows or switches it.
- **`conductor/` and `wiki/world/` code is formatted and linted**: oxfmt (`.oxfmtrc.json`) and oxlint
  (`.oxlintrc.json`, warnings denied). Finish code edits with `bun run verify:conductor` and
  `bun test conductor`, unless your agent file, skill or brief says who runs them instead (in a conductor
  run the landing lane does). `bun run fmt` formats in place. A Claude Code hook formats and lints each
  edited file there, and the git pre-commit hook (`.githooks/`, enabled by `bun install`) refuses
  staged files that fail.
- **Heavy commands go through one queue.** A whole check of a change is
  `bun conductor/tools/check.ts <commit>`, which queues itself. Any other heavy run (more than two test
  files, `bun run verify:conductor`, a type check, `bun run world`, `wiki/world/build.ts --check`) goes through
  `conductor/tools/onetest.sh <label> <command...>`. It takes the machine-wide build slot itself: never wrap it in
  `kx-build-slot`, which skips the queue, nor in a timeout, which loses the place. Many agents share this
  machine; unthrottled suites took it to load 40 on 16 cores (2026-12-21).

## Session Workflow

This is a **persistent character** - you don't restart fresh each time. The workflow is:

### 1. Check World State First

Before writing any script, check where the bot is and what it has:

```bash
bun sdk/cli.ts {username}
```

This shows: position, inventory, skills, nearby NPCs/objects, and more.

**Exception**: Skip this if you just created the character and know it's at spawn.

**Tutorial Check**: If the character is in the tutorial area, call `await bot.skipTutorial()` before running any other scripts. The tutorial blocks normal gameplay.

### 2. Write Your Script

Edit `bots/{username}/script_name.ts` with your goal. Keep scripts focused on one task. you may write multiple scripts for different tasks and switch between them.

### 3. Run the Script

```bash
bun bots/{username}/script_name.ts
```

### 4. Observe and Iterate

Watch the output. After the script finishes (or fails), check state again:

```bash
bun sdk/cli.ts {username}
```

Record what you learned about the game (where things are, requirements, hazards, SDK
gotchas) in the knowledge base (see below), notes about this account (gear, bank, quests) in
`lab_log.md`, then improve the script.

### Chatting Without Taking Control

To talk in-game (or read chat) without disturbing whatever script currently
owns the bot, use the chat CLI — it connects in `observe` mode, which can send
chat (and nothing else) and never pre-empts (or gets pre-empted by) a
controller:

```bash
bun sdk/chat.ts {username} "meet me at the bank"   # send public chat
bun sdk/chat.ts {username} --to {player} "on my way"  # send a private message
bun sdk/chat.ts {username}                          # recent chat
bun sdk/chat.ts {username} --watch                  # tail live
```

Public chat is capped at 400 chars per message; `sdk.say()` auto-splits longer
text into wire-safe chunks.

Private messages (`sdk.dm(name, text)` / `sdk.sendPrivateMessage(name, msg)`)
reach the target anywhere in the world - no friends-list setup needed - and
show up in `getChat()` as type 3 (received) / 6 (sent). The server accepts one
social packet (say or PM) per tick; `dm()` paces its chunks automatically.

## Script Duration Guidelines

**Start short, extend as you gain confidence:**

| Duration      | Use When                                              |
| ------------- | ----------------------------------------------------- |
| **10s**       | New script, single actions, untested logic, debugging |
| **30s-1 min** | Validated approach, building confidence               |
| **5+ min**    | Proven strategy, grinding runs. USE SPARINGLY         |

A failed 5-minute run wastes more time than five 30 second diagnostic runs. **Fail fast and start simple.**

Look out for "I can't reach" messages - the solution is often to open closed gates or that the item isn't accessible.

Read and grep in the learnings/ and wiki/ folder for tips, skill guides, item and npc locations, and shop information.
To choose where to bank, shop, train or fight, use the world index: `wiki/services/` (banks, furnaces,
anvils, ranges, altars, ...), `wiki/resources/` (trees, rocks, fishing spots, stalls, pickpocket
targets) and `wiki/places/` (one page per area); `wiki/world/README.md` explains them. Their rows carry
a Requires column (what a walk from the Lumbridge spawn needs there: quests, coins, `members`, ...) and
resource and processor rows a Nearest bank column, so filter for what the account can reach.

These folders are the knowledge base, and agents keep it current. `wiki/items/`, `wiki/npcs/`,
`wiki/shops/`, `wiki/places/`, `wiki/resources/`, `wiki/services/`, `wiki/training/` and `wiki/world.json` are
generated (`wiki/generate-*.ts`, `bun run world`): never edit them. Fix a wrong world page in its
source (the curated inputs in the "Where corrections go" table of `wiki/world/README.md`, e.g.
`wiki/world/areas.ts`; a training method in `wiki/world/methods.ts` or the family modules) and rebuild; put any other correction in `learnings/` naming the page.
When you add or correct facts in `learnings/`, `wiki/skills/` or
`wiki/quests/`, follow the `knowledge` skill (`.claude/skills/knowledge/SKILL.md`): provenance
tags, fix wrong facts in place, one fact in one place.

## SDK API Reference

For the complete method reference, see **[sdk/API.md](sdk/API.md)** (auto-generated from source).

**Quick overview:**

- `bot.*` - High-level actions that attempt to observe method-specific evidence (chopTree, walkTo, attack, etc.). Check a result when the method returns one.
- `sdk.*` - State queries and low-level browser-client dispatches. A successful `send*` result does not prove the game server applied the effect.

### bot.\* Quick Reference

| Method                          | What it does                                                     |
| ------------------------------- | ---------------------------------------------------------------- |
| `walkTo(x, z, tolerance?)`      | Pathfind to coords, opens doors along the way                    |
| `talkTo(target)`                | Walk to NPC, start dialog                                        |
| `interactNpc(target, option?)`  | Walk to NPC, interact with any option (e.g. `'trade'`, `'fish'`) |
| `interactLoc(target, option?)`  | Walk to loc, interact with any option (e.g. `'mine'`, `'smelt'`) |
| `attack(target)`                | Walk to an NPC or player and start combat                    |
| `castSpell(target, spell)`      | Cast a combat spell on an NPC or player                         |
| `pickpocketNpc(target)`         | Pickpocket NPC, detects XP gain vs stun                          |
| `chopTree(target?)`             | Chop tree, wait for logs                                         |
| `pickupItem(target)`            | Pick up ground item                                              |
| `openDoor(target?)`             | Open a door or gate                                              |
| `openBank()`                    | Open nearest bank                                                |
| `depositItem(target, amount?)`  | Deposit item to bank                                             |
| `withdrawItem(slot, amount?)`   | Withdraw item from bank                                          |
| `closeInterface()`              | Close any open modal (shop, bank, book, quest scroll)            |
| `closeShop()` / `closeBank()`   | Close the shop / bank interface                                  |
| `openShop(target?)`             | Open shop via shopkeeper NPC                                     |
| `buyFromShop(target, amount?)`  | Buy item from open shop                                          |
| `sellToShop(target, amount?)`   | Sell item to open shop                                           |
| `equipItem(target)`             | Equip from inventory                                             |
| `unequipItem(target)`           | Unequip to inventory                                             |
| `eatFood(target)`               | Eat food, returns HP gained                                      |
| `useItemOnLoc(item, loc)`       | Use inventory item on loc (e.g. fish on range)                   |
| `useItemOnNpc(item, npc)`       | Use inventory item on NPC                                        |
| `burnLogs(target?)`             | Light logs with tinderbox                                        |
| `fletchLogs(product?)`          | Fletch logs with knife                                           |
| `craftLeather(product?)`        | Craft leather with needle                                        |
| `smithAtAnvil(product)`         | Smith bars at anvil                                              |
| `dismissBlockingUI()`           | Dismiss level-up dialogs (called automatically by all actions)   |
| `navigateDialog(choices)`       | Auto-click through dialog options                                |
| `skipTutorial()`                | Skip the tutorial island                                         |

### sdk.\* Commonly Used Directly

| Method                                              | What it does                                        |
| --------------------------------------------------- | --------------------------------------------------- |
| `getState()`                                        | Full world state snapshot                           |
| `getSkill(name)` / `getSkillXp(name)`               | Skill info                                          |
| `getInventory()` / `findInventoryItem(pattern)`     | Inventory queries                                   |
| `findNearbyNpc(pattern)` / `findNearbyLoc(pattern)` | Find nearby entities                                |
| `findNearbyPlayer(pattern)` / `getNearbyPlayers()`  | Find other players                                  |
| `findGroundItem(pattern)`                           | Find ground items                                   |
| `getDialog()`                                       | Current dialog state                                |
| `sendClickDialog(option)`                           | Click dialog option by its published `index`        |
| `clickDialogByText(pattern)`                        | Click dialog option by label — prefer this          |
| `sendClickComponent(id)`                            | Click interface button                              |
| `sendCloseModal()` / `sendCloseShop()`              | Close the open modal / shop                         |
| `sendDropItem(slot)`                                | Drop inventory item                                 |
| `sendUseItem(slot)`                                 | Use inventory item (bury, etc.)                     |
| `sendUseItemOnItem(src, dst)`                       | Combine two items                                   |
| `say(text)`                                         | Send chat, auto-chunked past the length cap         |
| `dm(name, text)`                                    | Send a private message, auto-chunked                |
| `getChat(opts?)` / `getNewChat(opts?)`              | Read chat history (500-deep) / only unseen messages |
| `waitForChat(opts?)`                                | Wait for a message (`{from, matching, timeout}`)    |
| `waitForCondition(pred)`                            | Wait for state predicate                            |
| `waitForTicks(n)`                                   | Wait n game ticks                                   |
| `scanNearbyLocs(radius?)`                           | Async extended-range loc scan; must be awaited      |

See `sdk/API.md` for exact async signatures, parameter defaults, and return
types.

### Code environments

MCP `execute_code` exposes `bot` and `sdk` directly. Standalone
`bots/{username}/*.ts` files must import `runScript` and receive
`{ bot, sdk }` in its callback. Do not paste runner-context expressions into
`execute_code`.

Only one control connection should own a bot. Use observe mode for read-only
monitoring, avoid overlapping action programs on the same bot, and inspect
`sdk.getStateAge()` before acting after a disconnect or long pause.

---

### Modals Hide the Inventory

A shop or bank modal replaces the inventory tab, so the server rejects
inventory packets sent underneath it as "component not visible" — with no game
message. Close the modal before doing anything else:

```typescript
await bot.closeInterface(); // any modal
await bot.closeShop(); // shop specifically
await sdk.sendCloseModal(); // low-level
```

Don't click the interface's own "Close Window" component id. It's a
client-side close button with no server trigger; the SDK now routes those to a
close for you, but the named methods above are what to reach for.

### Dialog Options Are Not In Product Order

Skill dialogs (fletching, crafting) publish four buttons _per product_ — Make
X, Make 10, Make 5, then one labelled with the product name. Arrow shafts are
option 4 of 12, not option 1. Never assume ordering:

```typescript
const dialog = sdk.getDialog();
console.log(dialog?.options.map((o) => `${o.index}: ${o.text}`));
await sdk.clickDialogByText(/arrow shaft/i); // or bot.fletchLogs('arrow shaft')
```

### Dismiss Level-Up Dialogs

All BotActions methods automatically dismiss blocking UI (level-up dialogs, etc.) before executing. You don't need to call this manually in loops.

```typescript
// Only needed if using low-level sdk methods directly:
await bot.dismissBlockingUI();

// Or manually check
if (sdk.getState()?.dialog.isOpen) {
  await sdk.sendClickDialog(0);
}
```

### Error Handling

```typescript
const result = await bot.chopTree();
if (!result.success) {
  console.log(`Failed: ${result.message}`);
  // Handle failure - maybe walk somewhere else
}
```

## Project Structure

```

bots/
└── {username}/
    ├── bot.env        # Credentials (BOT_USERNAME, PASSWORD, SERVER)
    ├── lab_log.md     # Session notes and observations
    └── script.ts      # Current script

sdk/
├── index.ts           # BotSDK (low-level)
├── actions.ts         # BotActions (high-level)
├── cli.ts             # CLI for checking state
└── types.ts           # Type definitions

learnings/             # knowledge base: how-to, gotchas, gear, hazards (agent-maintained)
├── banking.md
└── ...etc

wiki/
├── npcs/ items/ shops/ places/ resources/ services/ training/ world.json   # generated by `bun run world` - read only; see wiki/world/
├── skills/            # agent-maintained, incl. verified training spots
└── quests/            # agent-maintained

conductor/             # see conductor/README.md
├── run-task.ts        # run one catalog task -> RESULT <json>
├── tasks/             # catalog tasks (defineTask)
├── lib/               # task contract + engine
├── tools/             # client, screenshot, stats, progress, save
├── local/             # local stack bring-up
├── roadmap.md         # plan toward a maxed account
└── runs/              # per-bot run logs, screenshots, snapshots (gitignored)

.claude/
├── skills/            # conductor, task-review, knowledge, durable-state, session-forensics,
│                      # sdd-loop; rs-ops (a mod, no SKILL.md)
├── agents/            # task-runner, task-author, task-reviewer, review-verifier,
│                      # knowledge-curator, retrospective, method-skeptic,
│                      # sdd-implementer, sdd-spec-reviewer, sdd-code-reviewer (sdd-loop)
└── review-lenses/     # task-review criteria

```

## Troubleshooting

**"No game client is attached" / "No state received"** - No client is publishing state for the bot. Start the lite client (`cd server/webclient && bun src/lite/runner.ts {username}`), the rendering client (`bun conductor/tools/client.ts {username}`), or open the bot's browser URL, then rerun.

**"Client out of date" / "the server now runs revision N" / lite runner exits with code 3** - The game server was upgraded to a new game revision. Update your checkout (`git pull`, then `cd server/webclient && bun install`) and restart the lite runner. Browser clients only need a page reload.

**Script stalls** - Check for open dialogs (`state.dialog.isOpen`). Level-ups block everything.

**"Can't reach"** - Path is blocked. Try walking closer first, or find a different target.

**Wrong target** - Use more specific regex patterns: `/^tree$/i` not `/tree/i` (which matches "tree stump").

**Everything succeeds and nothing happens** - The two failure modes that return success. A
`send*` returning success only means the client wrote bytes; it is not an ack.

- **The op went out without a route.** The client pathfinds before every interaction, and when it can't route it still sends the op (approach ops like stairs trigger from tiles no route reaches, and the server owns the reach check). The result is a success with `data.routed: false`, and the console warns `[bot] cant_reach`. The bot doesn't move, and unless the target is in reach the server's only answer is the game message "I can't reach that!". Check `reachable` on the target before using it. `find*` already prefers reachable matches; pass `{reachable: true}` to get `null` instead of an unreachable one.
- **The server discarded the op.** A refused op (mid-action, stunned, target gone or out of view, bad option) gets `UNSET_MAP_FLAG` and nothing else - no message, no error. A blocking modal is worse: the op is accepted and the trigger never runs. Check `state.opFeedback.opRejectedCount` around a send, and gate loops on an observed effect rather than on a timer.

Start small and build up!
