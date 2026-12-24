# Lens: game semantics

Does the code's model of the game match how the game and the SDK actually behave?

## Criteria

- **G1 Dispatch is not effect.** A `send` success (or an `ActionResult` with phase
  `dispatch`) only means the client wrote a packet. Every action whose outcome matters is
  followed by a wait on an observed effect — XP, inventory, position, dialog, message, or
  `state.opFeedback.opRejectedCount` — not by a fixed sleep or by trusting the result.
- **G2 Targets match exactly what is meant.** Name patterns are anchored and specific
  (`/^tree$/i`, not `/tree/i`, which matches "Tree stump"); locs that have inert duplicates are
  filtered by option (`withOption`); item patterns can't match items that must be kept
  (`/logs$/` vs a "Logs" quest item; `/axe$/` vs "pickaxe").
- **G3 Reachability.** Targets are found with `{ reachable: true }` or the code handles an
  unreachable target (gates, doors, fences, other floors); "I can't reach that" and
  `cant_reach` results are handled, not retried blindly.
- **G4 Modals and dialogs.** Inventory, equipment and interaction packets are not sent while a
  bank, shop or other modal is open (the server drops them silently); the interface guard closes
  leftover informational modals, never a shop or bank. Skill dialogs are driven by
  option text (as `fletch` picks its product), never by assumed option order. A task
  that opens a dialog on purpose sets `allow: ['dialog']` so the dialog guard doesn't close it
  (a skill make menu an op answers itself, like `fletch`'s, needs none: the guard leaves it), and
  one that leaves an informational interface open on purpose (one bot.dismissBlockingUI would
  close) between steps or inside a wait sets `allow: ['interface']`. A main modal an op opens and
  owns (`OP_OWNED_INTERFACES` in `actions/dismiss.ts`, like `smith`'s anvil interface) needs none:
  the guard leaves it, and the op closes it on every path that leaves it open.
- **G5 Game time.** Waits are in ticks (`wait`/`ticks` ops) and
  sized to the action (a tree can take many ticks; a respawn longer). Timeouts exist and are not so short that
  slow-but-normal actions fail. Tick length is in `learnings/local-server.md` (200 ms locally by default);
  ms-per-tick constants of 600 are wrong here. Level, XP and respawn data live in
  `server/content/scripts/skill_<name>/` — check a suspected requirement there before banding it.
- **G6 State freshness.** Decisions read `ctx.state()` after the previous action settled, or
  the `state` a wait returned (`w.state`), not a snapshot taken before a `yield*` or `await`; positions use `worldX/worldZ` and check
  `level` (floor) where floors matter.
- **G7 Requirements are the game's.** Level, item, quest and membership requirements claimed in
  preflight, params or description match the game data (`wiki/`, `learnings/`), not guesses.
- **G8 Quest stage.** A quest plan reads a stage the quest tab cannot tell from the `journal` task,
  not from items held, position or dialog history: those are stand-ins that a rerun, a death or a
  banked item makes wrong.
- **G9 The server's other answers.** For each new op on an NPC, loc or shop, open its trigger script and
  list the branches whose condition another player or an earlier act of this account sets (busy, taken,
  sold out, a stall robbed before). Each is handled and tested, a purchase at every stock from 0 to what
  it asks. A target filter stricter than the script's own check is a finding too: it idles the bot.

## Bands

- **A** — a G1–G4 error you traced to a normal-run path: the step reports success without the
  effect, targets the wrong thing (drops the axe, chops a stump forever), or sends into a modal
  so every action silently fails.
- **B** — the wrong model bites on a common-but-not-every-run path (a door that is sometimes
  closed, a dialog that appears on level-up, a G9 branch), or a timeout that a normal action exceeds.
- **C** — correct today because of the spot or params used, wrong in a spot the params allow;
  a requirement that is stated imprecisely but not wrongly.
- **D** — relies on game behaviour you could not confirm either way.
