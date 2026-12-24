# Combat

Successful patterns for combat training.

## Attacking NPCs

Use `bot.attack()` for cleaner code, or raw SDK for more control:

```typescript
// Porcelain method (recommended)
const attack = await bot.attack(/cow/i);
if (!attack.success) console.warn(attack.reason, attack.message);

// Raw SDK dispatch (observe combat state afterwards)
const state = sdk.getState();
const npc = state?.nearbyNpcs.find(n => /cow/i.test(n.name));
const attackOpt = npc?.optionsWithIndex.find(o => /attack/i.test(o.text));
if (npc && attackOpt) {
    await sdk.sendInteractNpc(npc.index, attackOpt.opIndex);
    await sdk.waitForCondition(s => s.player?.combat.inCombat === true, 5_000);
}
```

The `combat` task's `target` is a plain NPC name (`'Giant rat'`, `'Elvarg'`), not a regex. `eatBelow` is a fraction 0.1-0.9 of max HP, not hit points; `prayers: ['Protect from Melee']` turns a prayer on for the fight. [v 2026-10-24 questw1 local]

## Combat Style Cycling

Combat-style indices depend on the equipped weapon the SDK reads
the table from the combat tab the server installed, so resolve indices from state

```typescript
const targetSkill = 'Defence';
// A controlled style lists every skill it trains, so match against trainsSkills.
const style = sdk.getState()?.combatStyle?.styles.find(
    candidate => candidate.trainsSkills.includes(targetSkill),
);
if (!style) {
    throw new Error(`No ${targetSkill} style is available for the equipped weapon`);
}
await sdk.sendSetCombatStyle(style.index);
await sdk.waitForCondition(
    state => state.combatStyle?.currentStyle === style.index,
    5_000,
);
```

## Checking Combat State

```typescript
const state = sdk.getState();
const inCombat = state?.player?.combat.inCombat ?? false;

// Animation is a useful heuristic, but is not specific to combat.
const isAnimating = (state?.player?.animId ?? -1) !== -1;
```

`combat.inCombat` stays true for ~20 ticks (at 400 ms) after a kill while the target index is already -1, so do not use it to decide that the next fight has started or that the bot is still busy; check the target. [v 2026-10-16 conductor2w3 local]

The client holds the flag for a fixed real time after a hit (lite 8 s, browser 6 s), whatever the server's tick length. With no target, conductor states end it 32 ticks after the last recorded hit (`conductor/lib/combat-flag.ts`); raw `sdk` reads do not. From the client code (`server/webclient/src/lite/protocol/entities.ts`, `client/Client.ts`), not measured in a run.

## Hits and open windows

Every NPC hit, a 0 too, shuts whatever window or dialog is open when it lands, and none waits for one to close (they are
strong-queued, `npc_combat.rs2`; a death is too). An attack also shuts it as it is made. So a make menu, a gem's dialog or a
shop under attack may have to be opened again, and an arrow or spell in flight shuts one opened behind it. [server data 2026-12-23]

## Safe Training Locations

| Location | Coordinates | Targets | Notes |
|----------|-------------|---------|-------|
| Lumbridge cows | (3253, 3290) | Cows | Safe, good for all levels. South gate at (3253, 3266) |
| Lumbridge goblins | (3252, 3230) | Goblins, rats | Mixed enemies. Cluster runs NE from here — nothing at the old (3240, 3220) waypoint |
| Lumbridge chickens | (3231, 3295), radius 8 | Chickens | Very safe, feathers drop; verified to combat 21 ([strength](../wiki/skills/strength.md#verified-training-spots)) |
| Al Kharid warriors | ~(3293, 3170) | `Al-Kharid warrior` (lvl 9) | Faster XP, kebabs nearby for food, can hit hard via multicombat vs low combat levels. |

## Chicken spawn areas the wiki mislabels

Chickens spawn at (3185..3191, 3277..3279) (map square m49_51); the attack integration test fought them there. [v 2026-10-10 integration-tests local]

The combat smoke fought chickens at (3231, 3295), radius 8. [v 2026-10-10 integration-tests local]

Derived from coordinates, not observed in game: `wiki/npcs/chicken.md` labels (3185, 3277) "Barbarian Village" and (3225, 3300) "Varrock (south)", but both lie within ~50 tiles of the Lumbridge chicken spot (3231, 3295), far from Barbarian Village (~3080, 3420) and Varrock (z > 3400). The labels look wrong.

## Cow Field Details (Proven from 200+ kills)

The cow field is fenced with a gate on the south side:
- **Field center**: ~(3253, 3290)
- **South gate position**: (3253, 3266)
- **Inside cow pen**: x between 3242-3265, z between 3255-3298

```typescript
function isInsideCowPen(x, z) {
    return x >= 3242 && x <= 3265 && z >= 3255 && z <= 3298;
}
```

## Opening Gates

The cow field has a fenced gate. The chicken coop needed no gate handling: `bot.walkTo` reached it from (3206, 3237) [v 2026-10-09 conductor1 local]. Ducks and cows seen from inside the coop were `[UNREACHABLE]`.

```typescript
// Check for gate blocking path
const gate = sdk.getState()?.nearbyLocs.find(l => /gate/i.test(l.name));
if (gate) {
    const openOpt = gate.optionsWithIndex.find(o => /^open$/i.test(o.text));
    if (openOpt) {
        await bot.openDoor(gate);
    }
}
```

## Teleporting out of a fight

A teleport spell casts while the bot is under attack: `skill_magic/scripts/spells/teleport.rs2` checks requirements, Wilderness level (over 20 blocks) and quests, not combat (seen with Falador Teleport among Taverley blue dragons, [herblore](../wiki/skills/herblore.md)). Poison keeps ticking after the teleport ([hazards](hazards.md)). [v 2026-12-21 conductor4w3 local]

## Timed stops end mid-fight

A `--until minutes:N` stop can land while the player is fighting. The next `combat` run is then refused ("in combat at (x,z)") until the fight ends; wait for `player.combat.inCombat` to clear (or kill the target) before relaunching. Level-up dialogs during fights (10 in 2 min at low levels) are handled by the engine's dialog interrupt. [v 2026-10-09 conductor1 local]

A level-up dialog can interrupt the until-level check, so a plan's combat phase may end one kill late and overshoot its target by a level (Attack 21 for a goal of 20). [v 2026-10-23 conductor3 local]

## Refused attacks in single-way combat

`player_combat.rs2` refuses an attack for 8 ticks after another fight's last hit: "I'm already under attack!" (another NPC is hitting the bot: nothing else can be attacked until it is dead or gone) and "Someone else is fighting that." (another player's target). The bot faces the target all the same, on the tick of the refusal, so `player.combat.targetIndex` does not show that an attack was taken: read the message. One "already under attack" right after a kill is only the last NPC's death not yet run; several in a row are a stray. Fighting the stray instead of re-clicking the target made 72-84k Attack XP in 500 ticks (4 runs) on Canifis `Man` (they turn into Wolfmen) against 37-58k (2 runs). [v 2026-12-23 hxc4w10 local instance 2]

## Finding New Targets

After killing an NPC, find the next one quickly:

```typescript
async function findTarget(pattern) {
    const state = sdk.getState();
    if (!state) return null;

    return state.nearbyNpcs
        .filter(n => pattern.test(n.name))
        .filter(n => n.optionsWithIndex.some(o => /attack/i.test(o.text)))
        .sort((a, b) => a.distance - b.distance)[0] ?? null;
}
```

## Looting Ground Items

- A combat loot hunt needs a free pack slot, or `onFull: "stop"`: with `onFull: "continue"` and a full pack, wanted loot stays on the ground (200 Man kills, 3 Earth talismans dropped, 0 picked up). [v 2026-12-21 conductor4 local]

- A kill's drop spawns as the NPC leaves the list, a few ticks after it shows 0 HP, and auto-retaliate can turn to another attacker before then, so looting only when nothing fights leaves drops lying. `combat` `takeDrop` (on by default) takes the drop first. A/B, 2 runs a side of 1,500 ticks each, total XP and pickups: adult blue dragons +6%, bones and hides taken for 30 of 32 kills against 21-26 of 30 without; hill giants +4.5% XP. [v 2026-12-22 conductor4w8 local]

**CRITICAL**: Use `sdk.scanGroundItems()` NOT `state.nearbyLocs` for dropped items!

```typescript
// WRONG - nearbyLocs is for static objects (trees, rocks, etc.)
const wrongLoot = sdk.getState()?.nearbyLocs.filter(i => /hide/i.test(i.name));  // Won't work!

// CORRECT - scanGroundItems() for drops
const groundItems = await sdk.scanGroundItems();
const loot = groundItems.filter(i => /hide|bones|coins/i.test(i.name));
```

### Limit Pickups Per Loop

Pick up a few items (e.g. 3), then return to combat. Prevents getting stuck in infinite loot loops:

```typescript
const MAX_PICKUPS = 3;
const groundItems = await sdk.scanGroundItems();
const loot = groundItems
    .filter(i => /hide|bones/i.test(i.name))
    .filter(i => i.distance < 5)
    .slice(0, MAX_PICKUPS);

for (const item of loot) {
    await bot.pickupItem(item);
    await new Promise(r => setTimeout(r, 500));
}
// Back to combat
```

## Error Handling for Long Runs (Critical!)

Timeouts and errors are frequent in crowded areas. Wrap attacks in try/catch:

```typescript
// This pattern enabled consistent 10-minute runs
try {
    await bot.attack(/cow/i);
} catch (err) {
    console.log(`Attack timed out, trying next cow`);
    continue;  // Don't crash - just find another target
}
```

### Common Messages and Handling

| Message | Meaning | Response |
|---------|---------|----------|
| "I'm already under attack" | Crowded area, NPC in combat | Find different target |
| "I can't reach that!" | Obstacle or fence | Move closer, check gates |
| Attack timeout | Target died/moved | Try next NPC |
| No message and no swing, the target right beside the bot | A wall's end is between the bot and an NPC of two or more tiles: the server walks a player to it in a straight line and drops the client's route round the wall (`Player.ts` naivePathToTarget), and an attack sent again changes nothing | Walk to a side of it with no wall before it, then attack; the `combat` task does (`tasks/combat/walled.ts`). An aberrant specter at (3418,3551) L1 and the bot at (3420,3551) stood so for 200 ticks [v 2026-12-24 c5slay local] |

### State Validation

Browser glitches sometimes return invalid positions. Validate state before acting:

```typescript
const player = sdk.getState()?.player;
if (!player || player.worldX === 0 || player.worldZ === 0) {
    console.log('Invalid state - waiting for sync');
    await new Promise(r => setTimeout(r, 2000));
    continue;
}

// Also catch impossible position changes (>500 tiles = glitch)
if (Math.abs(player.worldX - lastX) > 500) {
    console.log('Position glitch detected, skipping action');
    continue;
}
```

## Auto-Train Lowest Combat Stat

For balanced progression, automatically train whichever stat is lowest:

```typescript
function getLowestCombatStat(state) {
    const skills = state.skills;
    const atk = skills.find(s => s.name === 'Attack')?.baseLevel ?? 1;
    const str = skills.find(s => s.name === 'Strength')?.baseLevel ?? 1;
    const def = skills.find(s => s.name === 'Defence')?.baseLevel ?? 1;

    if (def <= atk && def <= str) return 'Defence';
    if (str <= atk) return 'Strength';
    return 'Attack';
}

const state = sdk.getState();
if (!state) throw new Error('No world state');
const stat = getLowestCombatStat(state);
const style = state.combatStyle?.styles.find(option => option.trainsSkills.includes(stat));
if (!style) throw new Error(`No style trains ${stat} with the equipped weapon`);
await sdk.sendSetCombatStyle(style.index);
console.log(`Training ${stat} with ${style.name}`);
```

This pattern enabled balanced 60+ in all melee stats.

## Ranged and Magic through the combat task

- Ranged: wield the bow and the arrows (`weapon`, `ammo`), then a normal Attack; XP at the chickens was about 1000 Ranged XP (level 1 to 10) per minute with a Shortbow and Bronze arrows. Fallen arrows land in the inventory, not the quiver, and are wielded again by the task. [v 2026-10-10 conductor2w5 local]
- Ranged ammo: the task picks up the bot's own fallen arrows (`loot: [ammo]`), and a pile that grows under the target stays the bot's own while no other player is in view (`ownAmmoPile`); before that fix the second arrow on a tile ended the Iron Man ownership and almost nothing was picked up (250 Mithril arrows gone in 4.5 min; afterwards 88 of 400 Iron arrows lost in 6 min, the game's 20%). Ranged takes the Rapid style (same XP per hit, a tick faster). [v 2026-12-21 conductor4w7 local]
- The `combat` task's FIGHT_TIMEOUT_MS is 90 s per fight: at Ranged 45 with an Oak shortbow, a baby blue dragon (Taverley) fight ran over it and failed the plan phase ("fight lasted over 90s at (2894,9771)"; `ranged-dragons`, "no phase applies"). A rerun was fine, so a slow fight at low Ranged can trip it by chance; give such a plan fallback phases or train Ranged higher first. [v 2026-10-31 conductor3 local]
- Magic: a manual cast (spell on NPC) is one cast per send, with a 5-tick delay before the next (`%action_delay` in `player_magic.rs2`); the XP is paid before the hit roll, so a splash still pays. Wind Strike at the chickens: about 2900 Magic XP (level 1 to 19) in a minute, using 15-17 Air and Mind runes. The retaliating chicken also trains melee (Attack +600 with no weapon). [v 2026-10-10 conductor2w5 local]
- Missing runes answer "You do not have enough Air Runes to cast this spell."; too low a level "Your Magic level is not high enough for this spell." The free strike/bolt/blast spells, levels and runes are in `server/content/scripts/skill_combat/configs/magic/magic_combat_spells.dbrow`; the wave spells are members-only. [v 2026-10-10 conductor2w5 local]

- The engine refuses to start any task in combat unless its `startInCombat(params, state)` allows it. `combat` allows it when something faces the bot and every such attacker is a target or winnable (level <= bot combat, HP above the eat threshold); an unknown or stronger attacker keeps the refusal. `travel` has `flee`. Verified on the Edgeville hill giants (2026-10-16 conductor2w3 local).
- A Staff of air carried in the inventory is not counted by the `combat` task's rune preflight, which runs before it wields the `weapon` param: Wind Blast reported "needs 3 Air rune, the bot has 0". Wield the staff in an earlier phase. [v 2026-10-16 conductor2 local]
- Hill giants are named exactly `Giant`. `combat` refuses a level-28 NPC when the inventory holds no food (its level cap drops to 5); plan fight phases use `onFail: 'continue'` so a restock phase can run. [v 2026-10-16 conductor2 local]
- That cap, not a default `maxLevel`, is what refuses a target (`maxLevel` only filters targets; with food the cap is combat level + `maxLevelGap`, default 5): a combat-52 bot with its salmon eaten was refused "Ice warrior is level 57, above limit 5". Keep food in the inventory for real fights. [v 2026-10-23 questw4 local]
- The engine refuses to start any task while the bot is under attack unless the task allows it (`startInCombat`, engine.ts:489); `combat` and `talk` with `continue` opt in (below), a `travel` with `flee` is allowed. So an in-task mining/walking phase cannot be rescued by a follow-up fight task: put the flee exit in the plan, at an HP well above the low-HP guard (it fired only at 16 and 4 of 49 while several monsters hit for ~40 HP in seconds), and an eat can fail ("Failed to eat Lobster") at HP 4. [v 2026-10-23 questw4 local]
- `combat` starts under attack whenever an attacker is one of its targets (or every attacker is at or below the bot's combat level), at any HP: the low-HP guard eats during the run, and with no food it fails "no food". `talk` with `continue: true` starts under attack when a dialog is open; `travel` with `flee` is the exit for everything else (`interact`/`items` stay refused). The low-HP guard's line rises with the attackers on the bot (0.5 for one or none, 0.65 for two, 0.8 for three or more, `lib/threat.ts`). [unit tests only; the combat-under-attack smoke starts the fight from the scorpion save but did not capture the start-under-attack state]
- "Failed to eat" at low HP is a bite sent inside the eat delay of the one before ([food](food.md#the-eat-delay)). The low-HP guard sends each bite at the first tick the server takes it, sends an unanswered one again up to 3 times (once out of fire, only if the player was held), and carries on without failing once HP is over the line for the attackers then in reach. Troll Stronghold: two bites sent inside the delay failed the phase at 18 of 88 HP with 10 Tuna held. [v 2026-12-22 c5quest3 local]
- The engine's low-HP guard runs ahead of every other step and, with no food, only regenerates in place: an `interact` Climb-up errand at the foot of a ladder at 16/49 HP ran 60 guard steps through its 2-minute stop without climbing. Get HP back up (eat, rest) before an errand that follows a flee. [v 2026-10-23 questw4 local]

- Protect from Melee with 43 Prayer points lasts about 100 s of fighting. Against the Black Knight Titan (142 HP) it ran out with the Titan at 7 HP, so plan melee plus food to finish (Prayer 70 would cover the whole fight). [v 2026-10-24 questw5 local]

- Prayer flicking costs no points: `prayer.rs2` starts the `prayer_drain` timer (5 ticks) when a prayer turns on with none running and clears it when the last prayer turns off, and points only come off when the timer fires. An off and an on sent back to back in the same tick (two `togglePrayer` sends, no gap) restart the timer and leave the prayer up at every hit: 400 ticks at a flick every 4 ticks (and every 5) drained 0 of 84 points, 400/401 ticks on; an unflicked Protect from Melee drained 20 points per 100 ticks. An off, a one-tick gap, then the on drained nothing but was up only 161 of 201 ticks. `combat` `flick: 'Protect from Melee'` (named in `prayers`: the timer is cleared only when the last prayer turns off and an activation only sets it when none runs, so the flick holds when every prayer that is on is in `prayers`, and a prayer on outside the set keeps draining; at most 2 recommended, protection plus Ultimate Strength, since the server takes 5 prayer clicks a tick and a third prayer comes back a tick late; the protection is clicked first) does it every 3 ticks through the fight, the walk in the area and the end-of-run settle; it pauses while a dialog or interface is open, since every prayer click closes one. Hero (level 69, East Ardougne, unarmed Att/Str/Def 99, HP 96): 847 ticks in combat with no prayer cost 251 HP in 49 hits (0.30 HP/tick, about 5 per hit, 18 food); with the flick 879 ticks in combat cost 0 HP and 906 of 908 ticks had the prayer on, 84 points before and after. [v 2026-12-20 conductor4w4 local] Bloodveld A/B, Strength XP/h: Protect from Melee flicked 2.76M, plus Ultimate Strength flicked 3.0M. [v 2026-12-21 conductor4w9 local]

- A run that ends `done` in a fight waits up to 100 ticks for it to end, and the bot fights back meanwhile. With no prayer on at the start of that wait the engine flicks the protection against the attacker by itself (hardest hit 5 or more, or unknown) and switches it off after; a prayer that is already on is never touched, so a plan that wants one through the wait (Dad in the Troll Arena) switches it on before. With 0 Prayer points the wait ends after the first bite at the eat line and the plan chooses again. Three waits beside a Mountain Troll, 161 ticks in all: 0 points spent, 0 damage after the first click; without it 45, 25 and 8 damage in waits of 55 to 95 ticks. [v 2026-12-23 hxc4w10 local]

- A ground-item take is observed 2-4 ticks after its send (item 1-2 tiles off, running), so a flick every 3 ticks landed in every take and dropped it: conductor5's recordings show one re-sent take per take. A flick is now fired just before a take that would not finish within 4 ticks of the last one, and the next is held until then. Hellhounds, 2,200 ticks a run, one run each, bones buried: re-sent takes 14 of 27 before (longest take 8 ticks) and 9 of 28 after (longest 4, the re-sends on the arrival tick), "already under attack" 11 before and 3 after, Strength XP 326,600 before and 338,100 after, prayer points 99 to 94 before and 99 to 99 after. [v 2026-12-23 conductor4w8 local]

- Potions cost the fight nothing: a dose adds nothing to the next swing (`consume.rs2` `_potion`), so an Attack and a Strength dose go down 3 ticks apart ([food](food.md#the-eat-delay)). Super attack and super strength add 5 + 15% of the base level (19 at 99), the plain ones 3 + 10% (12 at 99) (`consume_effects.dbrow`). In a plan, stop the `combat` run for the `drink` task between kills only: a run stopped mid-fight waits up to 100 ticks for that fight to end, with no prayer on. [v 2026-12-21 c5slay local]

## combat `targetRange: "visible"`
- Works for cows at the Falador farm (area (3027, 3307) radius 22): the cows were not thin, the first fight settled in 17 ticks, and two phases (Attack 79 s, Defence 115 s) had no "no free", wait or walk-back lines. [v 2026-10-24 conductor3 local]
- A plan's watchdog reports "overrun" on a long single fight phase (`fight-strength` in `prayer-99` ran ~2 h as one phase); that is expected, not a stall, when the log still shows kills and XP rising. [v 2026-12-21 conductor4 local]
