# Slayer 1 to 99: what is worth fixing, ranked (2026-12-22)

Units are ticks; 9,000 ticks are a game hour. **M** = measured, **model** = arithmetic from the engine's hit formulas on measured parts.
Extends `slayer-anatomy.md` (conductor4, Slayer 71 to 91) with the runs up to Slayer 94, live A/Bs on `c5slay` (instance 4, 100 ms ticks,
copies of conductor4's save) and a method-skeptic's challenge of the first draft.

## Answer

100k an hour is reachable on the model with the potions and the flick fix together (102k), with no margin. **125k is not shown by anything here.**
The model reads 89k for today's plan where the recordings read 75k, and that 15% gap is unexplained, so read every "saves" as a ratio of
the block, not a promise, and do not add the rows up.

## Evidence

62% of all Slayer XP lies above level 85 on this server's curve (71 = 143k, 80 = 267k, 85 = 378k, 99 = 998k), so the task mix there decides the block.
Chaeldar walks her list in order and rolls 1/weight per row (`slayer_task.rs2`), so the first rows dominate at 85+: hellhounds 8.7%,
fire giants 8.6%, bronze dragons 8.6%, trolls 7.8%, lesser demons, blue dragons, basilisks, pyrefiends, cave crawlers 7.7% each.
The Tower's second floor is 4.7% of tasks in all (abyssal 1.9, nechryael 1.4, gargoyles 1.4).

Fights, conductor4, 65,498 in-phase ticks, 605,540 Slayer XP (M):

| Kind | Kills | Ticks/kill | XP/tick |
|---|---:|---:|---:|
| Lesser demon | 314 | 47.9 | 16.5 |
| Cockatrice | 115 | 23.2 | 15.9 |
| Basilisk | 66 | 47.9 | 15.6 |
| Pyrefiend | 56 | 30.3 | 14.8 |
| Black demon | 85 | 122.7 | 12.8 |
| Baby blue dragon | 82 | 49.0 | 10.2 |
| Cave crawler | 68 | 22.0 | 10.0 |
| Hellhound, begun at 0 prayer points | 13 | 179.2 | 6.5 |
| Rockslug | 67 | 62.7 | 4.3 |
| Turael (spiders, monkeys, dwarves) | 194 | 31.1 | 2.6 |

Phases outside fights: assign 4,301 (19 x 226), via 2,137 (13 x 164), reroll 1,636 (5 x 327), boats 1,436, restock 1,209 (8 x 151),
leave Zanaris 576, settle and finish 664, failed phases 1,623. A Turael reroll costs far more than its trip: 15% of the ticks for 2.8% of the XP
(`slayer-anatomy.md` 1.1).

Remeasured on `c5slay` (M):

| Kind | Kills | Ticks/kill | Was taken to be |
|---|---:|---:|---:|
| Fire giants, Brimhaven's first layer | 17 | 94 (58 on the giant, 9 on wild dogs, 26 between fights) | 137, a 3-kill sample |
| Hellhounds, points up | 29 and 22 | 86 and 92 | 179 |

## Ranking (ticks saved over 1 to 99, each alone, model unless marked)

| # | Fix | Saves | State |
|---|---|---:|---|
| 1 | Pray before a fight begun without points | 0 normally, up to 8.5k if every hellhound task began at 0 | **built**; a death avoided |
| 2 | Attack and Strength potions, drunk between kills | 8.3k super (Strength 6.5k, Attack 1.9k), 5.8k plain | **built** (no combat.ts change); needs limpwurt and kwuarm |
| 3 | Flick fix (swing 6.73 to 5.95) | 7.7k | on another branch |
| 4 | Dragon dagger special (30,000 gp, Zanaris; 25% energy, two hits at +15%; 10% back per 50 ticks) | at most 2.4k | **dropped**: 0.73 swings gained a special, ~540 specials, before two weapon swaps each. The Dragon longsword's own: 0.7k |
| 5 | Adult blue dragons instead of babies (1,050 XP against 510) | 3.3-5.1k at 90-75 ticks a kill | needs a Dragonfire shield; to be measured |
| 6 | Overhead per task, 100 ticks less | 2-3k | the shed walk is not it: 177 tiles is the shortest way from the teleport landing (88 ticks, 108 taken) |
| 7 | Amulet of power | 2.5k | dropped for now: no shop stocks one, and the enchant's cosmic rune is a rare drop |
| 8 | Fire giants at another spot | 1-2k | the Waterfall Dungeon has 10 spawns and no dogs, but needs Glarial's amulet and a rope in, with no walker route |
| 9 | Tower floor 2; bronze dragons; Turael spots | 0.9-1.4k each | not built; floor 2 has cost deaths |

Both potions with the flick fix: 87.9k ticks, 102k an hour (model).

### Potion supply

A dose lasts about 1,000 ticks when drunk again at half the boost, so ~70,000 fight ticks take about 70 doses of each boost, some 23 potions.

- **Super attack** (irit, eye of newt): conductor4's bank holds 47.
- **Super strength** (kwuarm, limpwurt root): the bank holds 27 kwuarm and 1 root. No shop sells the root. Per kill (`drop tables/`, `skill_slayer/scripts/npcs/`):
  cockatrice 21/128, turoth 7/128, kurask 6/128 (two at a time), cave crawler 1/128, hill giant 11/128, Hobgoblin 22/128.
- **From Slayer itself, about 14 roots over 1 to 99** (model, on the task mix: 64 cockatrices give 10, 23 kurasks 2, 18 turoths 1, 129 cave crawlers 1).
  The cockatrice list left the root on the ground; it is looted now. They come spread over the whole climb, so not all are brewed in time.
- **A pickup costs 2 to 5 ticks** (M: kill to next hit, median, with against without a pickup, six kinds in conductor4's recordings), so ~70 ticks for these.
- **The rest from Hobgoblins at ~160 ticks a root** (M, `herblore-supplies`, wiki/skills/herblore.md): 9 to 22 roots are 1,400 to 3,500 ticks gross.
  Brewed, a root is worth ~1,650 Herblore XP, about what the herb loop makes in the same ticks, so the net cost is near nothing as long as Herblore still
  needs the XP. Past 99 Herblore it is the whole 160.
- The route has no hill giant leg worth the name (only `magic-blast-giants`, 1,304 ticks), so they are not a supply.

### What the flick costs today

Without prayers, hellhounds die faster (76 ticks a kill against 86): the flick stretches the 5-tick swing. What it buys is fish.
Until row 3 lands, prayers pay on monsters that hit hard, not on weak ones.
