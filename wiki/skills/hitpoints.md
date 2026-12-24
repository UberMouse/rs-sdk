# Hitpoints

Hitpoints determine how much damage you can take before dying. All players start with 10 Hitpoints.

## Training

Hitpoints XP is gained passively during all combat. For every point of damage dealt, you receive **1.33 Hitpoints XP** regardless of combat style.

## Death

When hitpoints reach 0, you die and respawn in Lumbridge. You lose all items except your 3 most valuable (or 4 with Protect Item prayer).

## Recovery

| Method | Effect |
|--------|--------|
| Food | Restores varying HP depending on food type |
| Rapid Heal prayer (level 22) | Doubles natural HP regeneration rate |
| Monks at monastery | Heal you for free |

## Poison

Some monsters and weapons inflict poison, causing gradual HP loss over time.

| Cure | Source |
|------|--------|
| Antipoison potion | Herblore (level 5) or shops |
| Superantipoison | Herblore (level 48) |
| Curing prayers | Prayer book |

- "You have been poisoned!" is printed only on the not-poisoned to poisoned transition; a hit that poisons an already poisoned player says nothing (`server/content/scripts/skill_combat/scripts/poison.rs2`).
- A cure prints no message about the poison: drinking antipoison says only "You drink some of your antipoison potion." and the doses left, and poison wearing off is silent (`player/scripts/consumption/effects/scripts/anti_poison.rs2`, `player/configs/consumption/consume_messages.dbrow`).
- A logout keeps the poison and nothing at the login says so: the login starts its timer again (`login_logout/login.rs2` `set_poison_login`), so the first hit shows at the client's tick 32 and then every 30 ticks; a busy player (a bank open) takes it when free. `conductor/lib/poison.ts` reads it from that first hit. [v 2026-12-24 c5slay local]
- A bot whose client died stays in the world for a while ([local server](../../learnings/local-server.md): 500 ticks), and the poison goes on: one left at 24 of 57 Hitpoints or fewer had died when its next client came some 400 ticks later. A client that comes back sooner finds the old beat, not a hit at tick 32. [v 2026-12-24 c5slay local]

## Verified training spots

- Lumbridge chickens (3231, 3295) train Hitpoints as a by-product of melee: about a third of the melee XP; details in [strength](strength.md#verified-training-spots). [v 2026-10-09 conductor1 local]
