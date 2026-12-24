# Thieving

Successful patterns for thieving training.

## Pickpocketing Men (Level 1-40)

Men at Lumbridge castle are excellent for early thieving. Proven: 1 → 43 in ~10 minutes.

### Location

| Target | Coordinates | Notes |
|--------|-------------|-------|
| Men at Lumbridge castle | (3222, 3218) | Multiple men, "Pickpocket" option |

### Basic Pickpocket Pattern

```typescript
// Find a man to pickpocket
const man = sdk.getState()?.nearbyNpcs.find(n => /^man$/i.test(n.name));
if (!man) {
    console.log('No man found nearby');
    return;
}

// Find the Pickpocket option
const pickpocketOpt = man.optionsWithIndex.find(o => /pickpocket/i.test(o.text));
if (!pickpocketOpt) {
    console.log('No pickpocket option on this NPC');
    return;
}

// Execute pickpocket
await sdk.sendInteractNpc(man.index, pickpocketOpt.opIndex);
await new Promise(r => setTimeout(r, 1500));  // Wait for result
```

### XP and Gold Rates

| Outcome | GP Gained | XP |
|---------|-----------|-----|
| Success | 3 GP | 8 XP |
| Success (bonus) | 6 GP | 8 XP |
| Stunned | 0 GP | 0 XP |

- ~52 successful pickpockets = 200+ GP and level 43
- A failed pickpocket stuns for `stun_ticks` (8 ticks = 3.2 s for most NPCs, 10 for Heroes) and
  deals `stun_damage` (Man 1, Warrior/Guard 2, Knight of Ardougne/Paladin 3, Hero 4); the NPC
  does not attack. Success chance per attempt uses the same `stat_random` roll as Woodcutting
  (`wiki/skills/woodcutting.md`, Chop speed) with each NPC's `success_chance`; level, XP, coins
  and chance per NPC are in `server/content/scripts/skill_thieving/configs/pickpocking/pickpocket.dbrow`
  (Man 1 / 3 gp, Farmer 10 / 9 gp, Warrior 25 / 18 gp, Guard 40 / 30 gp, Knight of Ardougne
  55 / 50 gp, Paladin 70 / 80 gp, Hero 80 / 200-300 gp). [v 2026-10-10 conductor2 local; read from content]
- Five Paladins on the first floor of Ardougne castle (2585, 3289, level 1) give 80 coins and 2 Chaos runes a pocket: 166 runes
  in 2,054 ticks at Thieving 85 to 93 with 10 Hitpoints, three trips back to the baker's stall included; no death (plan
  `fresh-knights`, one run). [v 2026-12-24 MagicRec3 local]
- A repeated pickpocket is 2 ticks a success: the server pays on the tick after the op
  (`p_delay(0)`, `scripts/thieving.rs2`), so send the next op on the "You pick the ... pocket."
  message. The XP reaches the client state a tick after that message (lite client's default, see
  `learnings/walking.md`); waiting for it makes 3 ticks.
  After a catch, the stun ends 8 ticks after "You've been stunned!", which follows "You fail to
  pick" by 2. At Thieving 99 on knights: 240 successes in 700 ticks against 180 when waiting for
  XP. [v 2026-12-22 conductor4w5 local, 200 ms]
- Food is accepted during a stun, but its 3-tick delay is added to `%action_delay` (`consume.rs2`),
  which a catch sets to the end of the stun, and a pickpocket op sent while it is ahead is held until
  it passes: an eat inside a stun costs 3 ticks (14 to the next attempt instead of 11). Eating from
  the second success after a stun, in the same tick as the next pick, costs nothing.
  [v 2026-12-23 conductor4w2 local, 200 ms]
- Send the pickpocket to a knight at any distance: the server follows the NPC the op is on. An NPC is
  not picked across a corner, so a diagonal one costs a tick. [v 2026-12-23 conductor4w2 local, 200 ms]
- An alch in each stun is free. A catch on a pick the server reads on tick T holds the player to T+3, when the stun
  begins; packets are taken from T+4 and the next pick from T+11. High Level Alchemy looks at neither `%stunned` nor
  `%action_delay` and blocks 5 ticks (`p_delay(3)`), so one cast sent on "You fail to pick" + 2 is over at T+9; a second
  would make the next pick 3 ticks late. 163 stuns gave 163 landed alchs and no late pick, with a 215 ms round trip too:
  about 23 per 1,000 ticks at Thieving 99, each 5 ticks at a bank otherwise and 1,625 Magic XP. Between picks an alch
  costs its 5 ticks. Notes can be alched and pay the item's price, so a whole stock takes one slot: `thieving`'s `alch`,
  bank `asNotes`, plan `knight-coins`. [v 2026-12-23 simplify1 local, 400 ms fast stack]
- Nothing lowers the catch chance at 99 or shortens the stun: `stat_random` caps the level at 99
  (`PlayerOps.ts`), so a boost past it does nothing, and `thieving.rs2` reads no gloves or other gear. An op is refused
  while a pick is being resolved, so a second knight cannot be picked in its tick either. 5.9% of picks on knights are
  caught, for a ceiling of 18.6 coins a tick. [v 2026-12-23 simplify1 local; read from source]
- Coins a tick on knights at 99, thieving phase only, by what the client publishes: 11.9 on the default (a tick lost on
  nearly every pick), 17.0 to 17.9 with `LITE_PUBLISH=tick-end` (17.2 over 6,510 ticks, 6.4% caught, with and without a
  215 ms round trip); with a round trip over a tick (460 ms) 11.1. What is lost past the catches is 3 to 9%: a knight
  that steps away, and the walk from the bank to the first one. [v 2026-12-23 simplify1 local, 400 ms fast stack]
- The four market knights wander 15 tiles from (2652,3318), (2653,3300), (2669,3298) and (2671,3313): the area is
  (2661,3308) radius 35 (`conductor/plans/lib/knights.ts`). With radius 21 the task stood idle beside a knight just
  outside it for 97 of 1,975 ticks. [v 2026-12-23 simplify1 local; map data]
- Lumbridge castle Men: four spawns lie within 15 tiles of (3222, 3218): (3216, 3219),
  (3221, 3219), (3231, 3207) and (3235, 3219); each wanders up to 5 tiles. Radius 6 left a run idle with Men
  just outside, and some stand behind shut doors (the `thieving` task opens them).
  [v 2026-12-22 conductor4w3 local; map data]
- A full pack with no Coins stack loses every coin payout, silently: the reward goes through
  `inv_add` (`thieving.rs2:182`), which drops it when no slot is free, and the success message and
  XP still come. One knight run started 28/28 full of tools and logs and banked 1,650 gp for 502
  successes (33 paid, after eating freed a slot). Every success pays exactly 50 gp at a knight (the
  loot roll's weight equals its denominator). Clear the pack before thieving: the
  former plan `knight-thieve-bankfood` had a `clear-pack` phase. [v 2026-10-31 conductor3 local; ticks log]

### Handling Stuns

When caught, the character is stunned for ~5 seconds:

```typescript
// Check for stun (player can't act)
const messages = sdk.getState()?.gameMessages ?? [];
const wasStunned = messages.some(m => /stunned|caught/i.test(m.text));

if (wasStunned) {
    console.log('Stunned! Waiting for recovery...');
    await new Promise(r => setTimeout(r, 5000));  // 5 second stun
}
```

### Full Thieving Loop

```typescript
async function pickpocketLoop(duration) {
    const startTime = Date.now();
    let successCount = 0;

    while (Date.now() - startTime < duration) {
        // Dismiss any dialogs first
        if (sdk.getState()?.dialog.isOpen) {
            await sdk.sendClickDialog(0);
            continue;
        }

        // Find target
        const man = sdk.getState()?.nearbyNpcs.find(n => /^man$/i.test(n.name));
        if (!man) {
            // Walk to Lumbridge castle
            await bot.walkTo(3222, 3218);
            await new Promise(r => setTimeout(r, 1000));
            continue;
        }

        // Pickpocket
        const opt = man.optionsWithIndex.find(o => /pickpocket/i.test(o.text));
        if (opt) {
            await sdk.sendInteractNpc(man.index, opt.opIndex);
            await new Promise(r => setTimeout(r, 1500));
            successCount++;
        }
    }

    console.log(`Completed ${successCount} pickpocket attempts`);
}
```

## Thieving + Banking Loop

Bank when you hit 200-500 GP to avoid losing progress on disconnect:

```typescript
const GP_BANK_THRESHOLD = 500;

// Check GP in inventory
const coins = sdk.getState()?.inventory.find(i => /coins/i.test(i.name));
const gp = coins?.count ?? 0;

if (gp >= GP_BANK_THRESHOLD) {
    console.log(`Have ${gp} GP - banking!`);
    await bankTrip();  // Walk to Draynor, deposit
}
```

Draynor Bank is closest to Lumbridge thieving spot.

## Al Kharid Thieving (with Kebab Sustain)

Al Kharid is excellent for sustained thieving because kebabs cost only 1gp and can heal the stun damage. Warriors can also be thieved.

### Location
| Target | Coordinates | Notes |
|--------|-------------|-------|
| Al-Kharid warriors near palace | ~(3293, 3170) | Area (3292, 3172) radius 11 holds all 9 spawns, with no other NPC to pickpocket or fear there but Osman (harmless). Good density. NPC name is `Al-Kharid warrior` (id 18) — **not** "Man". Has a Pickpocket option |
| Al Kharid men | ~(3277, 3187), (3294, 3196) | NPC name `Man` (id 16), also pickpocketable, but scattered — 15+ tiles north of the warriors |
| Kebab seller (kebabs) | (3273, 3180) | 1gp per kebab (dialog shop).

### Thieving + Kebab Loop

```typescript
const MIN_KEBABS = 3;
const EAT_HP_THRESHOLD = 7;

// Check if we need food
const state = sdk.getState();
if (!state?.player) throw new Error('No player state');
const hp = state.player.hp;
const kebabCount = state.inventory
    .filter(item => /kebab/i.test(item.name))
    .reduce((total, item) => total + item.count, 0);
const coins = state.inventory.find(item => /coins/i.test(item.name))?.count ?? 0;

if (hp <= EAT_HP_THRESHOLD) {
    // Eat food if available
    const food = sdk.getState()?.inventory.find(i => /kebab/i.test(i.name));
    if (food) {
        const eatOpt = food.optionsWithIndex.find(o => /eat/i.test(o.text));
        if (eatOpt) await sdk.sendUseItem(food.slot, eatOpt.opIndex);
    }
}

// Restock kebabs if low
if (kebabCount < MIN_KEBABS && coins >= 3) {
    await bot.walkTo(3273, 3180);  // Kebab seller
    // ... buy kebab dialog (see dialogs.md)
}

// Walk to the warriors if not nearby
const distToTargets = Math.hypot(
    state.player.worldX - 3293,
    state.player.worldZ - 3170,
);
if (distToTargets > 15) {
    await bot.walkTo(3293, 3170);
}

// Pickpocket - match the actual NPC name, /^man$/i finds nothing here
const target = sdk.getState()?.nearbyNpcs.find(n => /^al-kharid warrior$/i.test(n.name));
// ... standard pickpocket pattern
```

### Results from calk Character

- Thieving 1 → 54 in ~15 minutes total
- ~3gp per successful pickpocket
- ~70% success rate at higher levels
- Kebab sustain works well (bought 14, ate ~28 including starting food)


### Baker's Stall Cake Stealing (Safe Spot)

The west side of the east stall is not that spot: from (2666, 3310) one steal in two drew a guard, and at 10 Hitpoints the guards killed the bot in 40 ticks. [v 2026-12-22 simplify1 local] Buying from the Baker is safer and enough on a local server, for a bot that has robbed him never or not in the last 1,500 ticks (below): 10 Bread, 3 Cakes and 8 Chocolate slices a visit (533 gp, about 120 Hitpoints; Bread restocks one per 100 ticks) fed Knights of Ardougne from Thieving 57 to 99 in four visits, 31 Hitpoints, no bank. [v 2026-12-22 simplify1 local]

From (2669, 3310) 33 thefts drew no guard and fed Knights of Ardougne from Thieving 57 to 99 with no coins: about 10 ticks a theft, 370 of the leg's 2,937 ticks, lowest Hitpoints 13 of 31. [v 2026-12-23 knt1 local] On the public server the Baker's shelves stood empty and this stall full in all of 56 looks. [v 2026-12-23 public]

**Never talk to or trade with the Baker within 1,500 ticks of a theft from his stall**: he calls every guard within 5 tiles instead of opening the shop, and the timer starts anew at a login (`baker.rs2`, `stealing.rs2`). One Trade click cost a bot 13 of 19 Hitpoints. The same holds for the silk, spice, fur, silver and gem merchants. [v 2026-12-23 public]

Stand on **(2669, 3310)** to steal from the **east** Baker's stall at (2667, 3310) without guards aggroing. No guard came in 479 ticks of a crowded public market. [v 2026-12-24 public]

- **The Baker refuses a theft by line of sight, not by where he faces** (`stealing.rs2`): within 5 tiles and seeing the thief, his "Hey! Get your hands off there!" shows over his head, nothing is stolen and no message comes. He covered (2669, 3310) in 54% of those 479 ticks, up to 30 in a row, mostly from the open ground to its east; in 61% of them neither he nor a guard saw **(2668, 3312)**, 2 to 3 steps away. The `stall` task (`conductor/tasks/stall.ts`) keeps both tiles' sight maps and moves between them. [v 2026-12-24 public, UberBot3's recording]
- **Another thief**: the stall holds one theft and fills again in 4 ticks on the public server, 8 on an empty local one. Of several who click, the first the server handles gets it, so the click goes out on the tick the stall is seen full; a later one always loses to a thief who does that. [v 2026-12-24 public and local]

- **Heads up on the stand tile**: (2669, 3310) is the Baker's own spawn tile, and Baker (id 571) is `blockwalk=yes`. You can only stand there once he has wandered off it — expect the walk to fail or stop short while he's home. Retry, or accept an adjacent tile.
- **Only use the east stall** — the west stall at (2655, 3311) has no safe spot and guards will attack.
- Stall id: 2561, steal opIndex: 2
- Gives cakes, bread, chocolate slices (all heal HP)
- Use cakes to sustain HP while pickpocketing knights/heroes

```typescript
// Safe spot cake stealing
const SAFE_X = 2669, SAFE_Z = 3310;
const STALL_X = 2667, STALL_Z = 3310;

// Make sure you're on the safe spot
await sdk.sendWalk(SAFE_X, SAFE_Z, true);
await sdk.waitForTicks(5);

// Steal - find stall by coords to avoid targeting wrong one
const locs = sdk.getState()?.nearbyLocs ?? [];
const eastStall = locs.find(l =>
    l.x === STALL_X && l.z === STALL_Z &&
    l.optionsWithIndex.some(o => /steal/i.test(o.text))
);
if (eastStall) {
    await sdk.sendInteractLoc(STALL_X, STALL_Z, eastStall.id, 2);
    await sdk.waitForTicks(4);
}
```

## Why Thieving for Money?

Thieving requires no tools or equipment - making it ideal for:
- Early game gold farming
- Recovery after death (lost all items)
- Characters with no starting capital

With Attack 70+ you could easily farm goblins for drops, but thieving works from level 1 with nothing in inventory.

## Company at a stall or chest

- A looted castle chest (object 2572) has the name and options of a full one (2570): only the id tells them apart. Two searches at
  once: both play to the end, and only the first to finish gets the loot; the other gets no message and no XP. [v 2026-12-23 lonetree local instance 8]
- A bot that stands idle can lose its next click on a chest: every 500 ticks the server marks an idle player with a chance of 1 in 24
  (1 in 12 after 1,000 ticks in one area), and the next search goes to a random event instead, without a word when those are off.
  Click again. [server data `trapped_chest.rs2`, `World.ts`; one lost click v 2026-12-23 lonetree local instance 8]
- The Silver stall at Ardougne: while the Silver merchant stood at (2658, 3316) (somebody trading with him) he saw every tile the stall
  can be robbed from, and a guard did 95 to 100% of the time (4,557 ticks), so a theft there is always stopped. [v 2026-12-23 lonetree local instance 8]
