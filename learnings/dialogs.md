# Dialogs & UI

Successful patterns for handling game dialogs and interfaces.

## Dismissing Level-Up Dialogs

Level-up dialogs block all actions (a level-up page left open makes the next `talk` fail "Failed to click dialog option"; send `talk {continue:true}` when a dialog is open). [v 2026-10-24 questw3 local] Dismiss them immediately:

```typescript
if (sdk.getState()?.dialog.isOpen) {
  await sdk.sendClickDialog(0);
  continue; // Skip rest of loop iteration
}
```

## Dismiss at Arc Start

All BotActions methods automatically dismiss blocking UI before executing. Manual dismissal is only needed when using low-level sdk methods directly:

```typescript
await bot.dismissBlockingUI();
```

## Checking Dialog State

```typescript
const dialog = sdk.getState()?.dialog;

// Is any dialog open?
if (dialog.isOpen) { ... }

// Is dialog waiting for input?
if (dialog.isOpen && !dialog.isWaiting) { ... }

// Get available options
for (const opt of dialog.options) {
    console.log(`${opt.index}: ${opt.text}`);
}
```

## Navigating Multi-Step Dialogs

For NPC conversations with choices:

```typescript
// Click through until specific option appears
for (let i = 0; i < 20; i++) {
  const s = sdk.getState();
  if (!s?.dialog.isOpen) {
    await new Promise((r) => setTimeout(r, 150));
    continue;
  }

  // Look for target option
  const targetOpt = s.dialog.options.find((o) => /yes/i.test(o.text));
  if (targetOpt) {
    await sdk.sendClickDialog(targetOpt.index);
    break;
  }

  // Otherwise click to continue
  await sdk.sendClickDialog(0);
  await new Promise((r) => setTimeout(r, 200));
}
```

## Dialog text as evidence

- `state.recentDialogs` holds the last ~20 dialog pages [v 2026-10-24 questw7 local], and a page's text wraps across lines, so match markers on `d.text.join(' ')` [v 2026-10-24 questw2 local]; a plan predicate can test text a step left behind (e.g. a quest line) when the quest varp is not visible. Priest in Peril's plan tested "find the key to your cell" after the cell talk and advanced on it [v 2026-10-23 questw5 local]. Drezel's stage-61 line ("keep it equipped whenever I fight werewolves") did not show up in the proof run, so do not gate on it (`wiki/quests/priest-in-peril.md`).
- The lite client records a dialog page only when its chat interface differs from the last page it recorded (`captureDialogToHistory`, `server/webclient/src/lite/actions.ts`), however long ago that was; every mesbox shares one interface (356). So a mesbox whose last recorded page was a mesbox too is missing from the history, and `expect` cannot see it: Gertrude's Cat's "Fluffs has run off home with her offspring." after the crate's "You find a kitten!" [v 2026-11-14 conductor3w1 local]. Gate such a step on a game message or a state change instead (the plague-city pour and dig gates use the fill message and the bucket count; early gates use held/worn items and position). [v 2026-10-24 questw7 local]
- `interact`'s `expect` does not match a mesbox that the dialog guard closed first (the bucket pour at the mud patch); give such an interact no `expect` and let the inventory change show it worked. [v 2026-10-24 questw7 local]
- Dialog history entries are single pages with wrapped lines, so match a short phrase, not a whole sentence. [v 2026-10-23 questw3 local]
- Quest handouts need a free slot: with a full 28-slot pack Denulth (Death Plateau) "has given you a certificate" and no item arrived, silently. Start a quest run with a free slot per item handed out. [v 2026-10-24 questw2 local]
- Make dialog markers chain (each implies the earlier ones) so one that scrolled out of the ~20-page history is still known; a fast-clicked page can be missing entirely (Saba's "nettlesome Sherpa"), so prefer a later or alternative line. The Grand Tree plan needed a fallback line for the same reason. [v 2026-10-31 questw6 local]
- Stale inventory after a `talk` use phase: right after a `talk` phase with `use` ends, the plan's next phase selection can still read the old inventory, so the same use phase is chosen again and fails `use-items: no item matching #<id> in the inventory to use on <loc>` (seen on fill at the Well and pour at the Coffin, each repeated once, ~10 s lost). Give such phases `onFail: 'continue'`; the plan moves on. [v 2026-10-23 questw5 local]

## Shop Interfaces

```typescript
const state = sdk.getState();
if (!state) throw new Error('No world state');

// Check if shop is open
if (state.shop.isOpen) { ... }

// Check if any interface is open (bank, shop, etc.)
if (state.interface?.isOpen) { ... }
```

## sendClickDialog Index Behavior

- `sendClickDialog(0)` = special "continue" action (RESUME_PAUSEBUTTON)
- `sendClickDialog(1-5)` = click actual option buttons (1-based indices)

Always use `0` as fallback for "Click here to continue" screens.

## Al Kharid Toll Gate Pattern

Requires 10gp. Position west of gate: (3267, 3228).

```typescript
const gate = sdk.getState()?.nearbyLocs.find((l) => /gate/i.test(l.name));
if (!gate) throw new Error('No gate nearby');
await sdk.sendInteractLoc(gate.x, gate.z, gate.id, 1);
await sdk.waitForTicks(2);

// Click through dialog: 0 = continue, or pick "Yes" when available
for (let i = 0; i < 10; i++) {
  const yesOpt = sdk
    .getState()
    ?.dialog?.options.find((o) => /yes/i.test(o.text));
  await sdk.sendClickDialog(yesOpt?.index ?? 0);
  await sdk.waitForTicks(1);
}

await bot.walkTo(3277, 3227); // Walk through to Al Kharid
```

## Buying Kebabs from the Kebab Seller (Al Kharid)

Sold by dialogue, not a shop interface. Use the `kebabs` task; how it works and what a kebab heals: [food](food.md).

## Detecting Stuck in Dialog

If your script makes no progress, check for stuck dialogs:

```typescript
// In your main loop
if (sdk.getState()?.dialog.isOpen) {
  console.log("Dialog open, dismissing...");
  await sdk.sendClickDialog(0);
  continue;
}
```
- Engine view lag: inventory and position views lag a tick or more after a step, so a gate reading just-changed state re-fires the previous phase. Settle phases (a no-op travel) keyed on the last-phase marker and message markers fix it; the idle rail ended the Biohazard plan after a third same-position phase, and a talk phase between a cupboard Open and Search fixed that case. [v 2026-10-31 questw1 local]

## Several pages a tick

- The engine runs a dialogue script inside each click packet and reads 5 of them a tick from one player; the rest wait
  for the next tick (`ClientGameProtCategory.USER_EVENT`). A continue is refused while a choice is pending or the script
  is not paused (`p_delay`), so `converse` (`conductor/actions/talk.ts`) sends a continue and four more ahead at once:
  a run of pages takes one tick. Choices are read off their own page. [v 2026-12-23 conductor4w8 local]
- The server sends `IF_OPENCHAT` once a tick, so pages passed this way are never shown; the client rebuilds them from
  their `IF_SETTEXT` lines into `recentDialogs`, which plans read quest stages from, and says so with
  `dialogPagesKept`. A runner started before that is clicked a page at a time until restarted.
- Rune Mysteries, Plague City and Jungle Potion spent 409 ticks in dialogue with single clicks and the reopen wait,
  203 with both changes. [v 2026-12-23 conductor4w8 local]
- Many scripts close the chat and open it again 1 to 4 ticks later (`if_close`, `p_delay`: Harold, King Narnode,
  Golrie, Holgart, Luthas), so `converse` waits 4 ticks after a close, except for NPCs in
  `conductor/lib/dialog-closes.ts`, whose scripts only close the chat by ending. [v 2026-12-23 recordings local]
- A run killed with a talk's dialog open past its first choice fails that talk on the next run (`no option matching`,
  choice 1), closing the dialog; the run after completes. With single clicks too. [v 2026-12-23 conductor4w8 local]
