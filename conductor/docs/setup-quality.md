# Setup quality: catching what a strong player would

The run kept missing setup faults that a strong player would see at a glance, and the user caught
them on spot checks. The system optimised each method inside a fixed setup and never questioned
the setup itself. This doc turns that into four layers: cheap deterministic checks first, then
measurement, then expert judgement. A ledger makes sure every miss becomes a check.

| Layer | What | When it runs | Catches |
|---|---|---|---|
| L1 setup lint | Deterministic: compares a combat phase's gear, prayers, weapon, ammo and food with what the account holds and what the monster does | `plan-lint` on every plan, and combat preflight on every run (`setupWarnings` in RESULT) | the wrong armour for the style, an unused protection or offensive prayer, food a flick would make unnecessary, a better weapon or ammo held but not used |
| L2 time-share telemetry | Splits each cycle into work / travel / bank / idle and measures each walk against its shortest route | the watchdog during runs, and RESULT at the end | detours (the Yanille walk to Zanaris), travel-bound loops, below-floor XP/h |
| L3 expert audit | `method-skeptic`: how a strong player would run this with this account | before every goal's runner brief (combat: always), and over the whole route after each retrospective and each unlock (a quest, an item or a level that opens a better setup) | method and monster choice, spot, unlock ordering, things the lint cannot know |
| L4 catch ledger | One row per miss: what was missed, who caught it, which layer should have, and the check added | on every catch, user or agent | keeps the layers growing; the retro counts user catches, which should trend to 0 |

## L1 rules (first set)

For each combat phase, take its `skill`/style, its target NPCs, and the account's levels,
worn items, inventory and bank:

- **Slot vs style.** A worn item whose bonus for the phase's style is negative is a warning.
  A held item that beats a slot's style bonus, and can be worn at the account's levels, is a
  warning that names the item.
- **Weapon and ammo.** A better weapon or ammo the account holds, or can buy from default shop
  stock, for that style.
- **Protection prayer.** The target's attack style comes from its attack scripts, not
  `damagetype`. If the Prayer level allows the matching protection prayer and the phase doesn't
  flick it, that is a warning. A monster whose attack no prayer stops (specters) is exempt.
- **Offensive prayers.** Melee only in rev 291: the best Strength and Attack prayers the level
  allows are missing from the flick set.
- **Food.** A food minimum above what a flicked fight needs.

Item bonuses come from the server's obj configs, the same source as `wiki/items`. NPC attack
styles come from the server scripts. The bank comes from the account read (`bankNeeds`).

## L4 ledger

| Date | Miss | Caught by | Layer that should have | Check added |
|---|---|---|---|---|
| 2026-12-20 | Melee on blue dragons; a crossbow and dragonfire shield wanted | user | L3 | skeptic agent created |
| 2026-12-21 | No prayer flick (food-bound slayer) | user | L1 (protection prayer) | flick landed; L1 `no-protection-prayer` (b422aa5ba) |
| 2026-12-21 | Offensive prayers not flicked | user | L1 (offensive prayers) | L1 `no-offensive-prayer` (b422aa5ba); multi-prayer flick landed 718a0311d |
| 2026-12-21 | Mithril plate on ranged-dragons (-17 Range Attack) | user | L1 (slot vs style) | skeptic reads every slot; L1 `slot-vs-style` (b422aa5ba) |
| 2026-12-21 | Herblore loop made only 2 potions; Edgeville has more druids | skeptic | L3 | worked |
| 2026-12-21 | Slayer walked Stronghold -> Zanaris via Yanille (0 XP for an hour of game time) | conductor | L2 (detour) | `detour` watchdog signal (`lib/detour.ts`), RESULT `timeShare` and `floorCheck`, `tools/time-share.ts`; by game ticks the walk was 689, the planner's own route (the wall-clock hour was a VM suspend), so it is flagged as `long` (a repeated leg), not `over-route` |
| 2026-12-21 | Slayer plan stuck on kinds without a spot (Monkeys, Bronze Dragons) | runner | L1 (plan coverage: every master kind has a spot or a skip) | L1 `coverage-slayer-kind` (lib/plan-coverage.ts); the plan fix is in the slayer rework |
| 2026-12-21 | Herblore skipped Harralander + Chocolate dust (Energy potion, +45% XP/herb) | skeptic | L3 | folded into the herb A/B |
| 2026-12-21 | Prayer 99 fights 3 baby spawns; 2 more clusters and real Blue dragons (2.4x bone XP) unused | skeptic | L2 (below floor) + L3 | L2 floorCheck in RESULT (7d91a98ea); prayer-99 A/B |
| 2026-12-21 | Melee at 99/99/99 not on the max-damage style (Aggressive) | skeptic | L1 (style when the trained skill is 99) | L1 `style-at-99` (b422aa5ba) |
| 2026-12-21 | Protect from Melee flicked on baby blues (max hit 5) | skeptic | none: not a miss, the flick is zero-drain | rule dropped in review |
| 2026-12-21 | prayer-99 wielded Excalibur (+29/+25) while a Dragon longsword (+69/+71) sat in the bank: ~112k vs ~239k Prayer/h | conductor (A/B) | L1 (better weapon held) | L1 `better-weapon`, per-tick compare (b422aa5ba) |
| 2026-12-21 | ranged-dragons skipped the Shortbow tier (no phase at Ranged 45-49) and never restocked coins for arrows | runner | L1 (plan coverage: a phase for every level in range) | L1 `coverage-level-gap` (lib/plan-coverage.ts) |
| 2026-12-21 | ranged-dragons preflight failed 10x in a row at 0 Prayer (no prayer-restore phase) | runner | L1 (plan: a phase restores what a flick needs) + engine (cap identical preflight failures) | preflight cap + lint in progress (retro #9) |
| 2026-12-21 | witchs-potion promoted from a save that held Burnt meat; 5 failed runs on the real account | runner | L1 (`unsupplied-item`) + promotion gate (smoke from a live copy) | task-author rule (ebfd866da); lint in progress |
