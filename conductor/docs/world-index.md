# World index

`wiki/world/` generates a picture of the game world from `server/content`: every bank, shop, tree, rock, fishing spot,
service, npc spawn and connector, with tiles and access requirements, and a floor XP/hr for the curated training
methods. It emits `wiki/world.json` (read by code, `conductor/lib/world-index.ts`) and the generated wiki pages. The
reference, including the data model, the reach rules, the methods and where corrections go, is
[`wiki/world/README.md`](../../wiki/world/README.md). `bun run world` builds it.

## Classification

A loc or NPC is a feature kind because the game says so, by the trigger and data that make it
usable:

- Trees: locs in `woodcutting_trees` dbrows (subtype from the row); rocks: locs in `mine.dbrow`;
  fishing spots: NPCs with fishing params/structs.
- Banks: locs and NPCs whose op reaches `@openbank` (`bankbooth`, `newbiebankbooth`, bank chests,
  `category=bank_teller`, the fairy, Shilo, Fadli, Gundai, Miscellania and tutorial bankers).
  Closed and "private" booths have no such op and are not banks.
- Services: the processor triggers (`smithing_furnace`, anvils, ranges and cooking fires, spinning
  and pottery wheels, ovens, `watersource`, `prayer_altar`, `rc_altar`/`rc_ruins`), tanners and
  shops (`category=shop_keeper` and NPCs whose op opens a shop).
- Thieving: stalls and pickpocketable NPCs from the thieving scripts.
- Combat: NPCs with combat stats and an attack op.
- Connectors: locs handled in `ladders+stairs` scripts.

A rule table maps each trigger/dbrow to a kind; a placement matching no rule is ignored, and a
placement matching two is a build error.

## Placement

- World coordinates: `x = 64 * mx + localX`, `z = 64 * mz + localZ`; underground areas are drawn at
  z + 6400 on level 0 and are their own planes (as in `conductor/lib/connectors.ts`).
- Bridge flag: where the level-1 tile carries `f2`, that column's layers drop one level, so a
  level-1 loc there is on level 0 in game.
- Clustering: same-kind features on one plane within a kind-specific radius (bank 10, trees and
  rocks 8, NPC spawns 6) form a site; a site never spans two areas.
- Stand tile: a walkable tile adjacent to the feature on the public side (for booths, opposite the
  bankers), chosen from the collision data.
- Flags per site: `f2p` from `free2play.csv`, `multiway` from `multiway.csv`, `wildernessLevel`
  computed from z inside the Wilderness bounds.

## Analysis: training methods

A **method** is a site, an action and a sink (drop, bank at the nearest reachable bank, or process on the way). Methods
are curated records in `wiki/world/methods.ts`, not enumerated. The model is the floor: the tick-perfect rate over the
shortest way. `wiki/world/query.ts` (`bestMethods`) ranks them; `stats.ts <bot> --methods` sets measured runs beside it.

## Known gaps

- Not modelled: prayer drain, potion decay, cannon, specials, multi-target attacks, dragonfire, Wilderness combat,
  damage from other aggressive npcs in multiway, HP regeneration, pottery, firemaking line resets. A retreating npc is
  priced as if it fought on. Legends' Quest counts as not complete in drop tables.
- Only the axe and pickaxe are profile tools: fishing rods and the axe or pickaxe wield level are not checked.
  Hitpoints does not enter the floor. A level gained during a run makes a start-level floor understate it.
- A long-lived process caches `world.json` until restart.
- The Wilderness ridge gates are not in the agility lap floor, and the runecraft landing is the mean of its landings.
- Combat food is counted only for calibrated npcs (`CALIBRATIONS` in `methods.ts`). The hill giant: 72 kills,
  damage 7.99 measured against 6.69 modelled, fight 25.9 ticks against 23.0, gap between kills 16.4 against 7.5. The
  moss giant and the chicken are not calibrated.
- `iron-se-varrock-bank`'s and `knight-ardougne-pickpocket`'s measured figures were assembled by hand from older
  plans' phases.
- The unreached report (sites no walk reaches) keeps its expected rows in `areas.ts`, each with its reason.
