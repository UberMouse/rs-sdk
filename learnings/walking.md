# Walking & Navigation

Successful patterns for movement and pathfinding.

## The published state trails the server by a tick (lite client's default)

By default the lite client publishes each tick's state on PLAYER_INFO, before it has read the rest of the tick and before it snaps its own player: at tick T the chat is T's, but `nearbyNpcs`, `player.worldX/Z`, ground items, inventory, XP, dialogs and shops are the server's at the end of T-1. A walk sent at T arrives at the end of T+1 and shows at T+2. A client started with `LITE_PUBLISH=tick-end` (env or `bot.env`) publishes the whole tick instead, and its states say `tickEnd: true`: the same walk shows at T+1. The server sends each tick's output as one websocket message, so its end is exact. Lumbridge - Varrock West - Falador (520 tiles, 120 clicks) took 304, 304, 305 ticks by default and 273, 273, 271 with it. Code whose timing depends on this asks `conductor/lib/state-lag.ts`. [v 2026-12-23 c5lag local]

## The conductor's walk goes round the Wilderness

`walkTo` (conductor/actions/walk.ts) from outside the Wilderness to outside it plans no route and sends no click that enters it: near the edge it clicks only walkable tiles the client's own way to which stays out, judged from each tile the bot may be on (its shown tile, the one before, the last click and 2 and 4 steps toward it, also across walks). The client routes a click by itself, so within 18 tiles of the edge a click on a later turn can cut the corner through the Wilderness. The shortest route from Edgeville bank (3111,3497) to the Dwarven Mine entrance (3018,3450) crosses the ditch near (3065,3527), 152 tiles, so the walk takes the 187-tile way round by Barbarian Village. It is `no-path` only when no way round exists. Only the walk's own clicks are checked: the client walks to a door it opens by its own way. A walk into the Wilderness, or one that starts in it, takes the shortest route. [v 2026-12-23 walk-around]

## Basic Walking

`bot.walkTo()` performs pathfinding for both short and long routes:

```typescript
const result = await bot.walkTo(3222, 3218);  // Walk to Lumbridge
if (!result.success) console.warn(result.reason, result.message);
```

## A target in view can be unreachable from where you stand

`reachable` on a loc or NPC is judged from the player's current tile, so the same target flips as you move. A Range open on one side only reads `false` from the other: the Lumbridge Range at (3230,3196) is reachable from its east (x 3231) and from (3230,3195) but not from the west tiles (3229,3195..3197), though the west tile is adjacent. `walkTo(x, z, tolerance)` aimed at such a loc does not help: the pathfinder stops next to it on the near side. Instead stand on tiles around the loc, one at a time, and re-read `reachable` after each (the cooking task's `approach`). [v 2026-10-11 conductor2w3 local]

Ground items can sit on blocked tiles (on a Table or counter): the state flags them `[UNREACHABLE]`, which is only the client's 0x0-footprint route test. The server accepts a take from a cardinally adjacent tile with no wall between (`Player.inOperableDistance`), and `pickup` does this: when no routable item is left it walks to a side of the item (N, E, S, W) and takes it, failing after 4 refused sides. A side behind a wall is refused ("I can't reach that!"): the Lumbridge kitchen Pot (3210,3212) is taken from (3210,3213) inside, not from (3210,3211) outside the south wall. Verified: Pot (3210,3212), Digsite Panning tray (3369,3378) from (3369,3379); the Catherby Insect repellent (2807,3450, bigtable) is the same case. [v 2026-10-24 questw7 local]

## Long Distance Walking

`walkTo()` supports long routes. Use waypoints when you intentionally need a
safer route, want progress checkpoints, or need to avoid a dangerous area:

```typescript
const WAYPOINTS_TO_BANK = [
    { x: 3270, z: 3380 },  // Step 1
    { x: 3250, z: 3395 },  // Step 2
    { x: 3230, z: 3410 },  // Step 3
    { x: 3210, z: 3425 },  // Step 4
    { x: 3185, z: 3436 },  // Final destination
];

async function walkWaypoints(waypoints) {
    for (const wp of waypoints) {
        // Try up to 3 times per waypoint
        for (let attempt = 0; attempt < 3; attempt++) {
            await bot.walkTo(wp.x, wp.z);
            await new Promise(r => setTimeout(r, 500));

            const player = sdk.getState()?.player;
            const dist = Math.sqrt(
                Math.pow(player.worldX - wp.x, 2) +
                Math.pow(player.worldZ - wp.z, 2)
            );

            if (dist <= 5) break;  // Close enough
        }
    }
}
```

## Verifying Arrival

Always check if you actually arrived:

```typescript
const result = await bot.walkTo(targetX, targetZ);

const player = sdk.getState()?.player;
const dist = Math.sqrt(
    Math.pow(player.worldX - targetX, 2) +
    Math.pow(player.worldZ - targetZ, 2)
);

if (dist > 5) {
    console.warn(`Walk failed: still ${dist.toFixed(0)} tiles away`);
}
```

## Known Routes

### Lumbridge to Varrock West Bank

- From (3235, 3220) to Varrock West bank (3185, 3436) the conductor `walkTo` op arrives in one walk
  of 133 ticks with 38 sends, opening no door on the way. [v 2026-10-10 integration-tests local]

### Varrock: general store to the palace (fixed: doors in a straight run)

- The plain walk from the Varrock general store, or from beside Aubury (3253, 3401), to King Roald (3222, 3476) failed `Stuck at (3213, 3438)` (also (3212, 3438) on a Reldo walk) with no waypoint needed once fixed. The alley at x 3212-3213 from the market north ends in a double door at (3212, 3470) and (3213, 3470) (locs 1516 and 1519, `Large door`), which the route crosses in one straight run: a route's waypoints are only its turns, so the walk had none near the door, sent one 34-tile leg through it, and the client's route finder (`tryNearest` accepts only the destination or a tile beside it) finds nothing reachable behind a closed door and does not move the bot at all. Why the unfixed walk sometimes still reached the door is not established (the bot's login scene differed): a login beside Aubury reproduced it every time, a login at (3219, 3415) or (3254, 3420) walked it. Fixed in `withDoorStops` (`conductor/actions/paths.ts`): every door of the SDK's index, not only the masked ones, gets a waypoint on it and one before it, counting the segment from the bot's own tile, so the walk opens it on arrival. The workaround waypoint (3236, 3437) is no longer needed. A walk that makes the same hop sequence four times in a row without arriving now ends `stuck` naming the hops (`HOP_REPEAT_LIMIT`, `conductor/actions/walk/progress.ts`; history per run, cleared on arrival). `(3212, 3428)` is inside the fenced Varrock square garden (every tile blocked), so no walk starts or ends there. [v 2026-10-23 questw5 local]

### Lumbridge cooking pot to Varrock East bank

- Pot (3232, 3238) -> Varrock East bank (3254, 3420) walked cleanly on every trip of the lure-cook-bank plan (3 trips per run), no hazards met. [v 2026-10-11 conductor2 local]

### Varrock East bank to the Gnome Stronghold course

- Varrock East bank (3254, 3420) -> course start (2474, 3436): `travel` to {x:2474, z:3436}, tolerance 3, no waypoints. 250 s; the task's `gnome-gate` step opens the Stronghold gate itself (a few dialogs, suspended by the dialog guard). Arrived (2473, 3436) with HP 19/23 at combat 25; no food eaten, no combat logged, the travel log records no damage event. White-wolf trouble is not confirmed or ruled out by one trip (HP was 19/23 on arrival, cause not logged). Repeat at combat ~50: 245 s, no attack, 16 fish carried and none eaten. [v 2026-10-16 conductor2 local]

### Ardougne, Gnome Stronghold and Catherby legs

- Ardougne market (2650, 3295) -> Gnome Stronghold course (2474, 3436) by `travel`: 107 s, no attacks. Stronghold -> Catherby by `travel` via waypoints (2650,3295), (2725,3485), (2800,3440): 220 s, no attacks (stays west of White Wolf Mountain's wolves, see `learnings/hazards.md`). [v 2026-10-23 conductor3 local]
- Falador -> Ardougne by `travel` via waypoints (2800,3440), (2725,3485): 171 s. [v 2026-12-20 conductor4 local]

- Camelot first floor (Lancelot's, L1) -> Catherby: the walk stops 54 tiles short at (2767, 3497). `travel` to the level-0 courtyard (2762, 3508) first, then on. See [Merlin's Crystal](../wiki/quests/merlins-crystal.md). [v 2026-10-23 questw3 local]

- Hadley's house (Waterfall Quest) -> Tree Gnome Village ladder: the walk finds no path. `travel` to (2533, 3157) first, then climb down. [v 2026-10-23 questw2 local]

### Smithing loop legs (avoid the Varrock stone circle)

- Mine -> Lumbridge furnace (3225, 3256) is not a travel leg: the smithing task's `smelt` phase walks it itself (area at the furnace).
- Furnace -> Varrock West anvil: travel to (3188, 3425), tolerance 3, via (3200, 3300), (3180, 3350).
- Varrock West bank -> SE Varrock mine: travel to (3286, 3368), tolerance 4, via (3260, 3400); ~44 s.
- Falador furnace -> Varrock West via (3035, 3385), (3100, 3420): ~86 s.
[v 2026-10-11 conductor2 local]

### Varrock Mine to Varrock West Bank (~100 tiles)

```typescript
const MINE_TO_BANK = [
    { x: 3270, z: 3380 },
    { x: 3250, z: 3395 },
    { x: 3230, z: 3410 },
    { x: 3210, z: 3425 },
    { x: 3185, z: 3436 },
];

const BANK_TO_MINE = [
    { x: 3210, z: 3425 },
    { x: 3230, z: 3410 },
    { x: 3250, z: 3395 },
    { x: 3270, z: 3380 },
    { x: 3285, z: 3365 },
];
```

## Opening Obstacles

- Lumbridge castle's front doors are a pair of `Large door` locs at (3217, 3218) and (3217, 3219),
  shut (option Open) unless someone opened them; the entrance hall behind them (x 3214..3216) is
  reached only through them. A second shut pair stands at (3213, 3220) and (3213, 3221). The
  conductor `walkTo` op opens the front pair on its way in, and `bot.walkTo` gets back out through
  them shut again. [v 2026-10-10 integration-tests local]
- A diagonal door (shape 9, e.g. the Varrock house door at (3160, 3440)) opens with op1 and the
  script steps the player aside. [v 2026-10-19 t9check1 local] `sdk/collision-data.json` lists every
  diagonal door (upstream `becf9a8ef`, `a31129887`): the SDK pathfinder routes through its tile and
  marks the tile the open door swings onto blocked, so `bot.walkTo` and the conductor's walker find
  paths through them.
- The Lumber Yard's broken fence at (3305, 3493), climbed from the south (members), leaves the
  player standing on the fence's own tile; from there a walk goes on into the yard. [v 2026-10-19 t9check1 local]
- Plan steps (`interact`, `talk`) take `at: {x, z, tolerance}` with a minimum tolerance of 1. A stand tile right beside a wall therefore lets the walker open the door itself and walk through. For a door step omit `at`, or put it two tiles from the door on the near side. Item pickup on level 1 works with `area.level: 1`. [v 2026-10-23 questw1 local]
- `interact`'s `at` counts as arrived by Chebyshev distance to the stand tile, not by path. When the stand tile is behind a wall or door, pick a stand farther than the tolerance so the walker really walks. [v 2026-10-24 questw1 local]

### A loc opened by an `interact` shows its new options late

After `interact` Open on a cupboard (Morgan's, (3096,3268) level 1) the client's loc list kept offering only "Open" for ~10 s, so an immediate Search failed "offers: Open" and a second Search 10 s later succeeded. Gate the follow-up on the game message ("You open the cupboard.") and give the phase a retry rather than treating the first failure as final. The same lag hit the Tribal Totem chest (2638,3324) level 1 (Search missing for over 10 s standing still after Open); stepping two tiles away ((2638,3321)) and back made Search appear at once, a faster refresh than waiting or a failing first Search. [v 2026-10-31 questw4 local]

### `talk` and fenced areas

- `talk` approaches an NPC in view that the client cannot route to, however near by distance, opening doors on a first route of at most 30 tiles. Where no door leads there (a counter, a fence squeeze) it still fails "unreachable": put a `travel` phase first to stand where the NPC is really reachable (plague-city's Clerk). [s conductor/actions/approach.ts]
- McGrubor's Wood (Seers' Village, north of the Ardougne road) is fenced at x=2662 (z 3494-3501). The south gate (2649/2650, 3469) is permanently locked (Forester: "Hey! You can't come through here!") and traps `walk`. The gate is locked from both sides and the walker keeps routing through it ("Stuck at (2649,3469)"; five plan runs failed that way; the world index treats it as passable). The way in and out is the Loose Railing (2662, 3500), op "Squeeze-through": from (2664,3500) it lands near (2661,3500) inside, from (2660,3500) it lands near (2664,3500) outside; (2666,3500) is blocked. Reach the railing from the south with waypoints (2675,3465) -> (2680,3485) -> (2664,3500) and reverse them to leave. The position view lags the squeeze by a tick or two, so do a short settle travel after each squeeze. [v 2026-10-31 questw7 local]

`bot.walkTo()` attempts to open doors and gates on its route. If a route fails,
inspect nearby objects and open the specific obstacle before retrying:

```typescript
let result = await bot.walkTo(3250, 3260);
if (!result.success) {
    const gate = sdk.findNearbyLoc(/^gate$/i);
    if (gate?.optionsWithIndex.some(option => /^open$/i.test(option.text))) {
        await bot.openDoor(gate);
        result = await bot.walkTo(3250, 3260);
    }
}
```





## Cow Field to Draynor Bank

Draynor Bank (3092, 3243) is the closest bank to Lumbridge cow field.

### DANGER: Dark Wizards
**AVOID** the area around (3220, 3220) - aggressive Dark Wizards here will attack and likely kill characters under combat level 20.

### Safe Route Strategy
Stay **north of z=3240** when walking west from cow field to Draynor. Use `walkTo` with intermediate points that curve north around the danger zone rather than walking in a straight line.

```typescript
// Safe: curve north around Dark Wizards
await bot.walkTo(3230, 3270);  // Go west, stay north
await bot.walkTo(3150, 3250);  // Continue west
await bot.walkTo(3092, 3243);  // Draynor Bank

// DANGEROUS: straight line cuts through wizard area!
await bot.walkTo(3092, 3243);  // May path through (3220, 3220)
```

## Key Coordinates

| Location | Coordinates |
|----------|-------------|
| Lumbridge spawn | (3222, 3218) |
| Lumbridge cows (field center) | (3253, 3290) |
| Cow field south gate | (3253, 3266) |
| Draynor fishing | (3087, 3230) |
| Varrock West bank | (3185, 3436) |
| SE Varrock mine | (3285, 3365) |
| Lumbridge general store | (3212, 3247) |
| Lumbridge castle (thieving) | (3222, 3218) |
| Falador center | (2951, 3380) |
| Falador north gate (to Taverley and wester side of map) | ~(2935, 3460) | 
| Taverley (stone circle) | (2935, 3479) |

### Al Kharid toll gate and talk

Every walk crosses the toll gate in both directions, `talk`'s own `at` walk included: the toll op clicks the border guard's continue pages itself, since `talk` runs with the dialog guard off (fixed 3b1f836cb; before it, `talk` stuck with "A dialog is open at the toll gate with no Yes choice"). Prince Ali Rescue does not exempt the toll until done (10 gp each way). [v 2026-11-01 questw3 local; v 2026-12-20 conductor4w1 local]

Keep 15+ coins in the pack before a trip that starts in Al Kharid and crosses the gate: a run of the former plan tools-food failed at its Port Sarim buy-rod step with 3 coins left after the toll, because the bank-start step did not withdraw the banked coins. [v 2026-12-21 conductor5 local]

### Al Kharid Coordinates

| Location | Coordinates | Notes |
|----------|-------------|-------|
| Toll gate (Lumbridge side) | (3268, 3228) | Pay 10gp to enter |
| Toll gate (Al Kharid side) | (3277, 3227) | Walk here after paying |
| Al Kharid bank | (3269, 3167) | x=3269 is 1 tile west of typical "in Al Kharid" check |
| Kebab seller | (3273, 3180) | Dialog-based shop, 1gp per kebab.
| Scimitar shop (Zeke) | (3287, 3186) | Bronze to Mithril scimitars |
| Al-Kharid warriors (palace) | ~(3293, 3170) | Good thieving/combat training.
| Fishing spots | (3267, 3148) | Shrimp fishing; use this north spot, not (3276, 3140) where lvl 14 scorpions attacked a combat-29 bot [v 2026-10-23 conductor3 local]

### Al Kharid Detection

```typescript
// Simple check: x >= 3270 means inside Al Kharid
// BUT note the bank is at x=3269, so use x >= 3267 for safety
function isInAlKharid() {
    const player = sdk.getState()?.player;
    if (!player) return false;
    return player.worldX >= 3267 && player.worldZ < 3220;
}
```

## Stairs and ladders (`walkTo` between levels)

`walkTo` climbs stairs and ladders when the target is on another level or region. Its connectors are the world index's (`wiki/world.json`, read by `conductor/lib/connectors.ts`), and it picks them as the shortest way over the index's graph (`conductor/lib/walk-graph.ts`), so it may take a staircase this table does not list (Lumbridge castle's north tower stairs at (3204,3229) to the Duke; the Ice Mountain trapdoor at (3019,3450) into the Dwarven Mine's north end). Facts the connectors rest on (stand = tile to stand on before the op; inside a building stand on the exact tile):

| Connector | Surface/upper loc, option | Stand / landing | Lower/other loc, option | Stand / landing |
|---|---|---|---|---|
| Falador mine stairs | (3059,3376) `Climb-down Staircase` | stand (3062,3376) | (3059,9776) `Climb-up Staircase` | landing (3058,9776) |
| Wizards' Tower ladder | (3104,3162) `Climb-down Ladder` | stand (3105,3162), lands (3104,9576) | (3103,9576) `Climb-up Ladder` | lands (3105,3162) |
| Wizards' Tower stairs | (3103,3159) on levels 0 and 1 | stand/landing (3105,3160) | top floor (3104,3160) | stand/landing (3104,3161) on level 2 |
| Lumbridge castle SW tower stairs | (3204,3207) levels 0 and 1, (3205,3208) level 2 | stand/landing (3205,3209) on every level | | |
| Edgeville Dungeon trapdoor | (3097,3468) closed: `Open`, then `Climb-down` | stand (3096,3468), the west opening of the ruined house ((3096,3467) is across a wall and the open fails); lands (3096,9868) (`trapdoors.rs2:11` moves the player's own tile) | ladder (3096,9867) `Climb-up` | stand (3096,9868); lands (3096,3468), inside the ruined house (leave by its west opening) [v 2026-10-18 server data] |

- Both Falador mine directions were walked live (shop task: Nurmof's Iron pickaxe 140 gp, then back up and a sale at the Falador general store). Wizards' Tower and Lumbridge stairs/ladder were exercised only in integration tests. [v 2026-10-11 conductor2w1 local]
- Lumbridge level 1 offers `Climb-up` and `Climb-down`; a plain `Climb` asks a "Climb up or down?" dialog. [v 2026-10-11 conductor2w1 local]
- Underground areas sit on level 0 at the surface x with z + 6400 (Falador mine 3059,3376 -> 3059,9776; Wizards' Tower basement 3104,3162 -> 3104,9576). The Dwarven Mine region is x 2880..3071, z 9728..9855, not the Wilderness (the Edgeville dungeon, x 2944..3391, z >= 9920, is). [v 2026-10-11 conductor2w1 local]
- A ladder `interact` (Climb-down/Climb-up) ends on the animation, before the view shows the new level: follow it with a settle phase (`travel` with `onFail:'continue'`) before the next op. With no `tile`, `interact` picks the nearest ladder of that name, which can be the wrong one (Monk's Friend: use `tile`; see [Monk's Friend](../wiki/quests/monks-friend.md)). [v 2026-10-24 questw3 local]
- Ladders and stairs shift the player's own tile by +/-6400 in z (`ladder_from_cellar` in `server/content/scripts/ladders+stairs/scripts/ladders.rs2`), not the ladder's: you land at your stand tile +/-6400, so the stand tile decides where you arrive. Some ladders have a forceapproach side that must be used (Taverley Dungeon surface ladder: approach from the east). [v 2026-10-16 server data + review]
- Diagonal (shape 9) ground-layer doors: since the rev 291 collision refresh `sdk/collision-data.json` lists every one, `sdk/pathfinding.ts` masks each open and blocks the tile it swings onto, and the walker masks only `SLASH_WEBS` itself (the former `EXTRA_DOORS` patch, commit c0593d7f1, is gone). The Wizards' Tower stairs/ladder room (x 3103..3107, z 3159..3163) is entered through the door at (3107,3162) (loc 1536, swinging onto (3106,3162)); a bot walked Lumbridge -> tower -> basement -> Sedridor in the Rune Mysteries plan through it, before the refresh. [v 2026-10-11 conductor2w3 local; collision data 2026-12-20 code]
- The Asgarnian Ice Dungeon (Thurgo's ladder, `Climb-down` (3008,3150) stand (3009,3150), lands (3009,9550); `Climb-up` (3008,9550)): both ladders are connectors in the index now, but the dungeon floor is off the walk graph, so any walk to or from a floor tile on a different plane ends `no-connector` (`combat` from Edgeville to the ice giants at (3055,9567): "No connector from level 0 (3094, 3492) to (3057, 9572)"; `travel` out from (3049,9567) to the surface likewise). Climb it with `interact` (`^Ladder$`, `^Climb-down$` at (3009,3150), `^Climb-up$` at (3009,9550), tolerance 1), which walks to the foot on the plane; the ladder is refused in combat, so fight off the attacker first. The `slayer-vannaka` plan does so (`lib/slayer/phases.ts`, ladders in `lib/slayer/spots.ts`). [v 2026-12-20 conductor4w3 local]
- Slayer Tower floor 1 (Morytania, level 1) to Canifis: no walker path. `travel` and `bank` (walk-to-bank) from (3422,3564) to the Canifis bank (3512,3480) both end "No path ... Destination is unreachable — path ends 115 tiles away at (3452,3535)" (the nearest reachable tile; two tries, 10-11 s each). A plan that fights bloodveld there cannot restock at Canifis from that spot: leave through the Tower stairs to the ground floor first, or bank elsewhere. Which exit connects the Tower to Canifis is unverified. [v 2026-12-20 conductor4 local]
- Falador castle level 2 (Sir Vyvin's cupboard, (2987,3341)) has no walk path to the Falador bank ("No path to (3013,3355) ... no waypoints"): `travel` down to level 0 first. [v 2026-10-23 questw4 local]
- Watchtower (Yanille): the walker has no route down from the tower's floors 1-2; explicit ladder steps work (L2 ladder (2549,3112), then L1 ladder (2544,3112)). Any walk to Gu'Tanoth city tiles routes through the west gate, and the guard (no Ogre relic) pushes the bot back down the hill: travel to (2505,3012), (2506,3024), (2506,3021) ended at (2505-2526,3062). The fenced pen (x2521-2533, z3015-3025) with the rock (2530,3026) and the strip z3012-3013 east of (2529,3013) are unroutable (fence at z3013/3014); a collision-flag gap, no connector found. Details: [watchtower](../wiki/quests/watchtower.md). [v 2026-12-20 conductor4w1 local]
- Hazards at the landings (Falador mine scorpions, Wizards' Tower lesser demon): `learnings/hazards.md`; a combat-20 worker was not attacked on its Falador mine trips (safe level still unverified).
- Draynor Manor: the whistle room (south of the door at (3106,3361) L2) and the upper floors have no walker exit. Hand steps: `interact` Door Open (tile 3106,3361) swings the player north; Staircase Climb-down (3105,3363) L2 -> L1; Staircase Walk-down (3108,3364) L1 -> ground; then `travel`/`talk` walks work. See [Holy Grail](../wiki/quests/holy-grail.md). [v 2026-10-24 questw5 local]
- Merlin's workshop (Camelot L1, door (2764,3503)): a `talk`'s own walk does not carry `met` tokens, so after Merlin the next long walk fails "No path ... ends 541 tiles away at (2768,3498)". Run a `travel` with `met:["quest:grail>=1"]` to (2760,3512) first. [v 2026-10-24 questw5 local]

- After Tree Gnome Village, `stronghold_ent` (2543,3168) is a Spirit tree whose op opens a destination menu, and `travel` east from Ardougne plans through it ("walk: crossed loc-op 1 stronghold_ent at (2543, 3168)"). Before b4d25b0b9 the walker looped there; if a walk still loops on it, the legs Ardougne -> Catherby bank (2809,3440) -> Falador West (2946,3369) complete. [v 2026-10-31 conductor3 local]

### Gnome Stronghold exits and the Zeke leg
- A `travel` from Draynor Manor level 1 can end inside a Rimmington house on level 1 at (2967,3209); go down by its Staircase Climb-down (2966,3215) on level 1 -> (2964,3215). [v 2026-12-21 conductor4 local]
- Stronghold bank (2445, 3425) level 1 works as a bank area. The Staircase Climb-down at (2475, 3401) level 1 lands at (2474, 3400) level 0 (11.6 s in former plan `melee40`). Stronghold -> Zeke's shop (Al Kharid) takes 270 s, crossing stiles by loc-op; Zeke -> Falador farm (3027, 3307) 82 s. [v 2026-10-24 conductor3 local]

- The Kandarin prayer altar (2454, 3230) from the Stronghold wheel floor (level 1, bank (2445, 3425)): descend the staircase (2475, 3401) first, then `travel`. A `travel` straight from level 1 at (2445, 3424) fails "path ends 194 tiles away". The `slayer-prep` draft (altar recharge) worked this way on its second run. [v 2026-12-21 conductor4 local]

### Zanaris: in by the shed door with the staff worn, out by the ladder at (3222, 9588)
- The shed door (3202, 3169) of Lumbridge Swamp is a crossing the walker makes only with a Dramen staff WORN (`item:dramen_staff:worn`; a staff in the pack is not enough): `travel` to Chaeldar (3212, 9551) from Lumbridge took 28 s. The way out is the Zanaris ladder at (3222, 9588), which climbs up beside the shed at (3201, 3169) and asks the staff worn too; it was left out of the connector table (Zanaris was no named underground area, so the row counted as "into an underground area planeOf does not name") and every walk from Zanaris ended "No connector from level 0 (3212, 9551) to ...". `conductor/lib/connectors.ts` now names the `zanaris` area. The attendant's ladder (3253, 9591) leaves to Al Kharid only through his dialogue and is no connector. The `slayer-chaeldar` plan wields the staff before a walk to Zanaris and takes it off once out (`regear-weapon-<metal>`). [v 2026-12-20 conductor4w2 local]
- Leaving Zanaris with the bank open to you: withdraw the Dramen staff at the Zanaris bank (3153, 9578), wield it, `travel` to (3202, 3173) outside the shed door, re-wield the weapon, then bank the staff at the Stronghold bank. Took ~2.5 min including the walk. [v 2026-12-21 conductor4 local]
- Jakut (Dragon Sword shop) stands at (3252, 9572) inside the Zanaris market, behind closed "Sturdy door"s: east door (3238, 9558), south door (3233, 9554). A `travel` or shop walk to Jakut's tile from outside Zanaris (from Ardougne, twice) fails "No connector"; first `travel` to the Chaeldar tile (3212, 9551) with the Dramen staff worn. A walk toward the market then runs out of ticks at the closed door (94 ticks ended at (3237, 9558)), and the shop task without `at` fails "cannot open shop via \"Jakut\": Shopkeeper not found". Open the door by `interact` (`^Sturdy door$`) with dialog choices `['Okay']`: the Door man takes one cut Diamond (not uncut) per pass in; passing out is free (east door: player x equals the door's; south door: player z below the door's; `[oploc1,zanarismarketdoor]` in `area_lostcity/scripts/doorman.rs2`). Then run the shop task with `at` set. The Zanaris bank (3153, 9578) is outside the market. The plan (then `buy-dragon-longsword`, now `buy-dragon-dagger`) bought the longsword for 100,000 coins in one run. [v 2026-12-21 conductor4 local]

- **A walk past the client's 104x104 scene goes nowhere (2026-12-21, conductor4w9; [measured] on the local server).** The lite client clamps a `walkTo` target beyond its scene to the scene's edge tile, and when that tile is water or rock its route fails with no message: the bot stays put. The Musa Point -> nature ruins walk stuck at (2766,3147) on the route's 37-tile diagonal to (2803,3110) for this reason (not a gate or a missing link: the same tile walks fine in two shorter legs). `walkTo` now sends a waypoint outside the scene as hops that end inside it (as far as the scene reaches, at least `HOP_TILES` = 14; 14-tile hops only where the state has no scene position; `walk toward ... via ...`); a waypoint inside the scene stays one send. In a client that publishes on player-info, a new `walkTo` sent to a moving bot often costs a standing tick, so hops are minimised; with `LITE_PUBLISH=tick-end` 46 and 57 clicks on two walks cost none [v 2026-12-23 c5lag local, 400 ms ticks]; Musa Point -> (2790,3178): main 74 ticks, 14-tile hops 78, scene-aware 74.

## Item actions while running

- Held-item actions with no script delay are free during a run: feathers on shafts, arrowheads on headless arrows, bow string on an unstrung bow, identifying a herb, herb into a vial of water, and the second ingredient into an unfinished potion. A 48-tile run took 25 ticks in every arm, with or without one action per tick (3 repeats each), and the walk needed no resend. [v 2026-12-21 conductor4w2 local, 200 ms ticks]
- Several per tick work: two per tick were all processed (identify, feathers, strings, herb into water), and identify reached 5 per tick, the engine's user-packet cap. [v 2026-12-21 conductor4w2 local, 200 ms ticks]
- In plans, a phase's `carry` does this (`conductor/docs/plans.md`): it sends 2 uses together and waits for the inventory to show a change, usually 2 ticks, so about one use a tick while walking (400 ms untested) [v 2026-12-22 conductor4w8 local, 200 ms ticks]. Standing (`workQueue`) it sends every use the pack allows at once and the server reads five a tick (one tick's five a round in combat) [s conductor/actions/held-queue.ts]; trips measured walking: `wiki/skills/herblore.md`, `wiki/skills/fletching.md`.
- High Alchemy is free on a walk too: the cast holds the player for its delay but does not stop a path already clicked. The server refuses a walk click sent in the delay (the old path runs on to its end), and a cast in the same tick as the walk click leaves the bot standing, so cast only once the bot is moving and where the next click comes after the delay (`HeldQueue.step`, `actions/held-queue.ts`). [v 2026-12-22 conductor4w2 local, 200 ms ticks] The server takes the next cast 5 ticks after the last one, walking or standing (Low Alchemy and Superheat Item: 3); one sent sooner is dropped with no message. [v 2026-12-23 c5lag local, 400 ms ticks]
- **A crossing's script holds the player after he stands on the other side, and every click in that time is dropped** (`MoveClickHandler`: `player.delayed`), told only by `opFeedback.opRejectedCount` one tick later. Ticks after the landing in which a click is dropped: the druid's bridge 4; troll and Death Plateau rocks (`troll_climbingrocks`, `_top`) and the Falador crumbling wall 3; the rocks by the Secret Door (`troll_mountain_shortcut_climbingrocks1`/`2`) 2 down and 1 up; `troll_climbingrocks_bottom` up, the tree door, the Karamja vines and stones and the coal trucks' log 1; stairs, ladders, caves, the Stronghold's doors and stiles 0. A hit in the hold turns an idle player back: auto-retaliate runs as the hold ends (`busy2`). The walker clicks again each tick there (actions/walk/legs.ts `offLanding`). [s quest_troll.rs2, upass_obstacles.rs2, agility.rs2, barbarian_course.rs2, karam_dungeon.rs2, gnome_gate.rs2, quest_druidspirit.rs2; v 2026-12-24 wayout1 local (the ridge's rocks, clicks dropped at 1 to 3)]
- **A held player freezes at a map square's edge.** Entering a 64x64 square (world x or z a multiple of 64) queues its music script (`[mapzone,...]`), and a player who is delayed (a cast's `p_delay`) or has a main or chat window open does not move while a script is queued: he stands until the delay ends, then runs on along the same path. [s engine Player.updateMovement, busy, NetworkPlayer `lastMapZone`; music/scripts/move.rs2] A High Alchemy sent up to 4 ticks before the edge cost up to 4 ticks, and clicking again meanwhile made it 10 to 16 on a 42-tick leg ((3040,3436) to (2966,3396), edge at x 3008): the same at 400 ms and with a 216 ms round trip. Carried casts now keep clear of edges (`castMeetsEdge`) and a walk waits a hold out instead of clicking again; that leg takes 42 with 4 casts. Freezes of 4 ticks still came on 3 of 72 casts sent clear of edges; what is queued then is unknown. [v 2026-12-23 simplify1, esscast1 local]
- Potions, stringing and identifying herbs do not freeze at an edge: their scripts have no delay. [s skill_herblore, skill_fletching scripts] 121 such sends on goutweed-potions' runs, none followed by a standstill. [v 2026-12-22 c5time5 local]
- A make queue (glassblowing) runs while walking, but every walk click and held action empties it: click long legs and restart it after each. [v 2026-12-22 conductor4w2 local, 200 ms ticks]
- Each use drops the bot's pending loc or NPC interaction (a door open, a bank booth click) but not its walk, so send them only while nothing else is being reached. Brewing and stringing remove the first item of the kind, not the one clicked (identifying a herb rewrites the clicked slot, `identify.rs2`): send several uses in slot order. [server source, 2026-12-22]
- Darts have no delay in `darts.rs2` either. [server data, unverified in game 2026-12-21]
