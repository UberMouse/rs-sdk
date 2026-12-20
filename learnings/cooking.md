# Cooking

## Cooking on a Range

Use `bot.useItemOnLoc(item, loc)` with raw food on a range:

```typescript
const raw = sdk.findInventoryItem(/^raw shrimps$/i);
const range = sdk.findNearbyLoc(/^range$/i);
if (raw && range) {
  await bot.useItemOnLoc(raw, range);
}
```

## Range Locations

| Location | Coordinates | Loc name | Notes |
|----------|-------------|----------|-------|
| **Lumbridge Cooking pot** | **(3232, 3238)**, area radius 6 (see `wiki/skills/cooking.md`) | `Cooking pot` | **USE THIS.** No quest needed, by the Lumbridge general store. 7 shrimps in 16 s; Cooking 1->22 in 1 min from held raw shrimps. [v 2026-10-11 conductor2 local] |
| Lumbridge (near Bob's Axes) | (3230, 3196) | `Range` | No quest needed. Open on one side only: see the Lumbridge Range row in `wiki/skills/cooking.md` for which tiles reach it (the cooking task walks round to them). [v 2026-10-11 conductor2w3 local] |
| Lumbridge Castle kitchen | (3212, 3215) | `Cooking range` | **REQUIRES Cook's Assistant quest completion.** The Cook stands next to it at (3209, 3215). |
| Al Kharid (Karim's kebab shop) | (3271, 3180) | `Range` | No quest needed, but 10gp toll gate to get there. |

**Unusable fireplaces** (`wiki/services/fire.md` lists them unreached): raw shrimps used on Elena's house's `Cooking pot` (2594, 3335) in East Ardougne and on the West Ardougne house `Fireplace` (2570, 3254) give "I can't reach that!" — each is used only from a nook its furniture closes in. [v 2026-10-19 t9check1 local]

**COMMON MISTAKE**: The range inside Lumbridge Castle kitchen — **(3212, 3215)**, ground floor, SW corner where the Cook stands — is locked behind the Cook's Assistant quest. Without the quest the Cook says *"Hey! Who said you could use that?"* and nothing cooks. Use the Cooking pot at (3232, 3238) or the Lumbridge Swamp range (3230, 3196) instead; the `cooking` task finds no usable range at the castle stand (3211, 3215) without the quest. [v 2026-12-20 conductor4 local]

**Name gotcha**: the quest-gated castle range is named `Cooking range`, not `Range`, so `/^range$/i` deliberately skips it. Usable cooking sources are `Range` (loc 2728-2731), `Fireplace` (2724-2726), `Cooking pot` (2727), and `Fire` (2732) — a wider match is:

```typescript
const source = sdk.findNearbyLoc(/^(range|fireplace|fire|cooking pot)$/i);
```

Nearest usable sources elsewhere: Fireplace (3205, 3220) in Lumbridge castle, Cooking pot (3232, 3238), Fire (3245, 3246), Fireplace (3100, 3256) near Draynor.
