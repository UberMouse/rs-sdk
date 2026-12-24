# Fishing

Successful patterns for fishing automation.

## Finding Fishing Spots

Fishing spots are **NPCs**, not locations:

```typescript
const spot = sdk.getState()?.nearbyNpcs.find((npc) => /fishing\s*spot/i.test(npc.name));
```

## Spot Types Matter

Different spots have different level requirements:

| Spot Options | Fish Type           | Level |
| ------------ | ------------------- | ----- |
| Net, Bait    | Shrimp, anchovies   | 1+    |
| Net, Harpoon | Mackerel, cod, bass | 16+   |
| Lure, Bait   | Trout, salmon       | 20+   |

Filter for the right spot type:

```typescript
// Level 1 fishing - need "Bait" option (indicates small net spot)
const fishingSpots = sdk.getState()?.nearbyNpcs.filter(
  npc => /fishing\s*spot/i.test(npc.name),
) ?? [];
const smallNetSpots = fishingSpots.filter((npc) =>
  npc.optionsWithIndex.some((opt) => /^bait$/i.test(opt.text)),
);
```

## Fishing Action

```typescript
const spot = sdk.getState()?.nearbyNpcs.find((npc) => /fishing\s*spot/i.test(npc.name));
const netOpt = spot?.optionsWithIndex.find((o) => /^net$/i.test(o.text));
if (spot && netOpt) await sdk.sendInteractNpc(spot.index, netOpt.opIndex);
```

## Continuous Clicking Works

Don't over-engineer wait conditions. Just keep clicking:

```typescript
while (true) {
  const state = sdk.getState();
  if (!state) {
    await sdk.waitForStateUpdate();
    continue;
  }

  // Dismiss any dialogs (level-ups)
  if (state.dialog.isOpen) {
    await sdk.sendClickDialog(0);
    continue;
  }

  const spot = state.nearbyNpcs.find((npc) => /fishing\s*spot/i.test(npc.name));
  if (spot) {
    const netOpt = spot.optionsWithIndex.find((o) => /^net$/i.test(o.text));
    if (netOpt) await sdk.sendInteractNpc(spot.index, netOpt.opIndex);
  }

  await new Promise((r) => setTimeout(r, 1000));
}
```

## Safe Fishing Locations

| Location            | Coordinates      | Spot Type    | Notes                                                                                                                                     |
| ------------------- | ---------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| **Draynor Village** | **(3087, 3230)** | **Net/Bait** | **USE THIS for level 1.** Shrimp/anchovies. Spots (npc 327) spawn (3085,3230), (3086,3227) and hop among (3086,3227), (3086,3228), (3085,3230), (3085,3231), up to ~530 ticks between hops (map/content data); the southern tiles (3086,3227 r2) net-fished fine, Fishing 1->13 in 1 min and a 27-fish full-inventory run [v 2026-10-10 conductor2w1 local]. Dark wizards at (3084, 3236)/(3085, 3238) — stay south of z≈3232 if you are low combat level! |
| Al Kharid river | (3267, 3148), (3276, 3140) | Net/Bait | Spots `0_51_49_saltfish` (npc 330), from map data; behind the 10gp Lumbridge/Al Kharid toll gate; bank (3269, 3167), range (3271, 3180) nearby. Scorpions (level 14) roam the south spot (3276, 3140) and attacked a combat-29 bot netting there (hp 25 -> 15; `under-attack` failed the run); the north spot (3267, 3148) with net area `{3268,3148,r5}` was fished to Fishing 10 unattacked [v 2026-10-23 conductor3 local]. A plan netting all five tiles (`{3273,3143,r11}`) does not wait for the spot, but a combat-26 account (Att 20, HP 23-24, 2 food) was drained to the low-HP line at the south spot more than once, and one scorpion came up to the north spot: the former plan `thieving-40` fled and retried (up to 8 in a row). Keeping to the north two after a flee was worse: both spots sat south past the fishing task's 700-tick give-up [v 2026-12-23 conductor4w3 local]. |
| Barbarian Village   | (3110, 3434)     | Lure/Bait    | Fly fishing (level 20+). Second spot at (3104, 3424).                                                                                     |

- Catherby harpoon spot yields swordfish, tuna and shark mixed (the Harpoon option of the Cage/Harpoon spot): 26 fish per 80 s at Fishing 99. A little under half are swordfish (about 12 per 26-fish load), the rest mostly tuna: banking about 69 cooked swordfish took about 4,200 ticks (100 ms ticks, range and bank included) [v 2026-12-22 conductor5 local]. At Cooking 99 a plan's bank-raw phase banks the raw fish, so a cooked-count `until` is never met by it. [v 2026-12-20 conductor4 local]

**COMMON MISTAKE**: Lumbridge area (3238, 3251) has NO level-1 fishing spots; the two spots there (River Lum, npc 329, both at (3238, 3252)) are Lure/Bait (level 20+). Use Draynor! Lure fishing there works from level 20 (area (3239, 3248) r10; see wiki/skills/fishing.md). [v 2026-10-11 conductor2 local]

**COMMON MISTAKE**: Lumbridge Swamp **(3239, 3147)** has NO fishing spots _at all_ — not net, not lure/bait. Verified against map spawn data: nearest spot is 28 tiles east at (3267, 3148) across the toll gate. Do not walk here to fish.

## Handling Drift

Fishing spots move. Check distance and walk back if needed:

```typescript
const START_AREA = { x: 3087, z: 3230 };
const MAX_DRIFT = 15;

const player = sdk.getState()?.player;
if (!player) throw new Error('No player state');
const drift = Math.sqrt(
  Math.pow(player.worldX - START_AREA.x, 2) +
    Math.pow(player.worldZ - START_AREA.z, 2),
);

if (drift > MAX_DRIFT) {
  console.log(`Drifted ${drift.toFixed(0)} tiles, walking back`);
  await bot.walkTo(START_AREA.x, START_AREA.z);
}
```

## Faster: 3-tick fishing

`fishing` with `tick3: true` (a knife and a plain Logs in the pack): see
[fletching.md](fletching.md#3-tick-gathering-the-knife-on-a-log-sets-the-skill-clock).

- The permanent fire by the Lumbridge lure spots (3245,3246) stands in a house with a door at (3246,3244). Once the
  door shuts behind a cook, every spot reads `reachable: false` and `fishing` waits its 280 s out; walk out first
  (`plans/fly-85.ts`). [v 2026-12-23 c5tick local]
- The server can end a fishing with the spot still there (c5rune stood 106 ticks idle at Catherby): `fishing` casts
  again after 10 idle ticks. [v 2026-12-23 c5tick local]

## Fishing and Cooking 99 together (`plans/fly-85.ts`, `plans/harpoon-99.ts`)

400 ms ticks, 215 ms delay proxy, an account at Attack 92. [v 2026-12-23 c5tick local]

| Piece | From -> to | Ticks | Banked at the end |
|---|---|---|---|
| `fly-85` | Fishing 1, Cooking 1 -> Fishing 85, Cooking 81 (two segments, not one run) | about 4,100 | 100+ trout and salmon |
| its logs step | chop and bank the harpoon's logs | about 300 | 10 or more Logs |
| `harpoon-99` | Fishing 85 -> 99, Cooking 99 (two segments, about 130 of it the restart) | 5,751 | 152 Tuna, 151 Swordfish (3,634 HP) |

- In all about 10,000 ticks, against about 12,200 for the former plan `tools-food` and the two Catherby legs before them.
- In the second `harpoon-99` segment (3,683 ticks): fishing 2,500, cooking 885, banking 115, walking there 128. A load
  of about 22 fish gave 48,000-53,000 XP in 200-420 ticks (about 180 XP a tick while fishing, not the 232 of a
  600-tick arm at level 99).
- The beats cut about one log a load, sometimes three; a load that runs out of Logs is fished the plain way to its end.
- Fly fishing with beats averaged about 175 XP a tick from Fishing 30 to 85; netting from 1 to 20 took 583 ticks.

## Whirlpools (random event)

A server with random events on can turn a spot into a whirlpool (NPC ids 403-406) that keeps the name, options and
tile; rolls on whirlpools destroy the rod or harpoon (`server/content` `scripts/macro events/`, fish_roll). The
`fishing` task skips those ids.
