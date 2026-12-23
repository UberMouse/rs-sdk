# Fletching

## Getting Started (Level 1)

### Knife Location
- Ground spawn at **(3224, 3202)**, beside Bob's Brilliant Axes, Lumbridge. `pickup` task with area `{x:3224,z:3202,radius:4}` took it in 35 s including the walk. It respawns 100 ticks (~40 s) after pickup: no `respawnrate` override for knives, engine default `ObjType.respawnrate = 100` (`server/engine/src/cache/config/ObjType.ts`). [v 2026-10-09 conductor1 local] [v 2026-10-10 conductor2 local: `pickup` task took it in 75 s]
- No Lumbridge shop sells a knife (General Store stock and engine `.inv` files have none). Nearest knife shops are far: Shantay Pass (6 gp), Bedabin, Yanille, Karamja, Gnome, Dal's. See the starter tools table in `learnings/shops.md`. [v 2026-10-09 conductor1 local]

### Training Method
1. Pick up knife from ground spawn
2. Chop logs from nearby trees (~3200, 3230)
3. Use knife on logs -> arrow shafts (15 per normal log) [v 2026-10-09 conductor1 local]
4. Use Feathers on Arrow shafts -> Headless arrows (1 feather + 1 shaft each, done in batches). [v 2026-10-09 conductor1 local]

## Arrows to 70 (plan `fletch-arrows`, the Iron Man route's way to the yews)

- 600 Steel and 159 Mithril arrowtips (Hickton, Catherby) plus 51 logs of shafts and 759 Feathers take Fletching 1 to 70 in about 1,020 ticks from the Gnome Stronghold, one restart included, against 3,570 for Seers willow longbows. Coins: 18,300 for the tips, 4,551 for 613 Feathers (Fishing Guild). [v 2026-12-23 c5quest2 local, 200 ms ticks]
- A shop price rises 1% of base for each unit under default stock, to 6x: 600 Steel arrowtips cost about 14,000, not 3,600. Hickton's tips restock one in 40 ticks, so a second buyer in the same world finds the shelf bare. [server data `catherby.inv`, `shop.rs2`; bare shelf v 2026-12-23]
- The same leg from Seers with rivals at Hickton's: 878 ticks at a full shelf, 1,223 at a third of the Steel and Mithril, 1,449 at none.
  What the tips leave is made up in willow longbows from Fletching 40 (146 XP a tick with banked strings); Iron tips give about 140 a
  tick and need a second Feather trip, Bronze about 100. [v 2026-12-23 lonetree local instance 8]
- Feathering and tipping have no delay, so a stack is made into arrows at five uses a tick and can gain twenty levels in one tick. Each queues a level-up page with the same text; only the dialog's `pageId` tells them apart (`dismiss` reads it). [v 2026-12-23 c5quest2 local]

## Notes
- `bot.fletchLogs()` returns at the first XP drop while the batch keeps running; wait for the logs to leave the inventory before the next step. [v 2026-10-09 conductor1 local]
- Observed: 13 logs -> 195 shafts, Fletching 1->17 in 1 min (~12 logs/min, ~139k XP/hr). 95 feathers on shafts -> 95 headless arrows, 17->27 in 40 s. Rates: `wiki/skills/fletching.md`. [v 2026-10-09 conductor1 local]
- Shortbows can be made at level 5.
- Knife on normal logs opens a 12-button make menu: Make X, Make 10, Make 5 and then the product's own button, for each of "15 Arrow Shafts", "Short Bow" and "Long Bow". The client publishes each product label with a literal `\n\n\n\n` in front ("\n\n\n\n15 Arrow Shafts"), so match a product by its words, never by equality or position; the `fletching` task also accepts "shortbow (u)". [v 2026-10-10 integration-tests local]
- Other logs offer only the two bows, labelled with the wood ("Oak Short Bow", "Oak Long Bow") (`server/content/scripts/skill_fletching/scripts/cut_logs.rs2`).
- Too low a level for the product is a dialog box ("You need a Fletching level of at least N to make a ..."), not a game message (`server/content/scripts/skill_fletching/scripts/cut_logs.rs2`, `~doubleobjbox`).
- A level-up that unlocks a product has a second page ("You can now make Shortbows.") after "Congratulations, you just advanced a fletching level.". [v 2026-10-10 integration-tests local]
- `bot.fletchLogs(product)` clicks the make-1 option, so it makes one item per call (~2.4 s per log) for bows; shafts come 15 per log. Longbow (u) from normal logs: Fletching 27->34 in a 1-min run, +4000 XP, 16 longbows. [v 2026-10-09 conductor1 local]
- `interrupt:dialog` steps seen during fletching runs are level-up dialogs; dismiss and carry on. [v 2026-10-09 conductor1 local]
- Selling bows to a shop is unverified; leave it to a shop run.
- Make 10 / Make 5 are the buttons just before the product's own button in each group (`fletch` op `batch` arg; `fletching` task param `batch`, default 10). The server cuts one log per 2 ticks (`process_fletch_logs`), so a batch of N takes ~0.8 s per log; Make-1 per log cost ~2.4 s each (menu round trip). 20 logs to arrow shafts at Fletching 60: 48.0 s with Make 1 vs 26.4 s with Make 10. [v 2026-10-11 conductor2w4 local]
- A level-up dialog stops a running batch (the next log is not cut until the bot re-uses the knife), so at levels where every log levels up (Fletching 1-22 on shafts at 25x XP) batching gains nothing: 20 logs took 64.8 s with Make 1 and 61.3 s with Make 10. The op ends the batch at once when the level rises and the task starts the next one. [v 2026-10-11 conductor2w4 local]
- Knife on a specific log slot opens the make menu for that log type only, so other log types in the inventory do not matter: the `fletching` task uses the knife only on the named `logs`. [v 2026-10-11 conductor2w4 local]

## 3-tick gathering (the knife on a log sets the skill clock)

`fishing` and `woodcutting` do this with `tick3: true` (`conductor/actions/tick3.ts`). It needs a knife and one plain
Logs in the inventory; without both, or once they are used up, the task works the normal way. Carry several Logs: a
beat that straddles a server tick cuts one (below). [v 2026-12-23 c5tick local]

- Using a knife on a log and answering "Make 1" sets the shared `%action_delay` to map_clock + 2 when it has run out, and
  queues the cut for then (`skill_fletching/scripts/cut_logs.rs2`). A chop sets + 3, fly fishing + 4, harpoon + 5, and
  each rolls on the tick the clock equals map_clock. A `closeModal` sent in the same tick drops the queued cut, so it
  works even when the next click is refused (a felled tree, a spot mid-hop).
- Knife, make button (component 8889, `skill_multi3:make1_a`) and `closeModal` can be sent back to back without seeing
  the menu; the server handles them in order in one tick. Its limit is 5 user packets a tick. `beat` sends them and the
  click in one `sendAll`: awaited one by one they took 66 to 89 ms of the tick.
- Woodcutting: one beat (knife, button, close, tree) every 3 ticks. A beat a tick late falls back to a plain chop for
  that roll, then recovers.
- Harpoon and shark: the beat goes **every tick**. A harpoon click rolls only on the tick the clock is due and a late one
  re-arms it for 5 ticks. A two-send cycle (knife, then click 2 ticks later) locks out of phase after one late send:
  shark gave 8 fish in 900 ticks against 16 the plain way.
- Fly fishing: one beat every 3 ticks. A click every tick never rolls (the first fly click has no roll branch).

Measured at level 99, XP a tick over the whole run, at 400 ms ticks unless said; 600 ticks an arm (yews 1,400).
"RTT" is the delay a local proxy added, in total for the round trip. "215 ms" is the real server's ping: 108 ms each
way, 15 ms of jitter, 1 packet in 100 held 150 ms more, `LITE_PUBLISH=tick-end` and `LITE_PAIR_PRAYERS=1`. The other
columns ran the default client mode. [v 2026-12-23 c5tick local]

| What (spot) | RTT 0: tick3 (plain) | RTT 160 | RTT 215: tick3 (plain) | RTT 300 | Logs cut at 215 |
|---|---|---|---|---|---|
| Harpoon (Catherby) | 197 (97) | 212 | 232 (129) | 3 | 2 |
| Shark (Catherby) | 200 ms ticks: 125 (49) | - | 87, 92 (87, 83) | - | 7, 8 |
| Willow, adamant axe (Seers 2711,3509) | 253 (200 ms ticks: 197) | - | 304 | - | 1 |
| Fly (Barbarian Village 3106,3430) | 250 (200 ms ticks: 173) | - | 339 | 160, all 8 Logs cut | 0 |
| Yew, adamant axe (Seers 2709,3461) | - | - | 203, 169 (147, 144) | - | 1, 0 |

- **Harpoon gains about 80% at 215 ms; shark gains nothing**, so `fishing` beats harpoon and lure only and takes a
  shark `fallback` the normal way.
- Yews: 23.5 ticks a log against 30.1 the plain way (two pairs, 54-65 logs against 46-47). Yews fall at random, so
  one run says little.
- At 200 ms ticks, with 1 beat in 20 sent a tick late, willow and harpoon still gained and cut no log.

**A beat must reach the server within one tick.** Its packets go out over about 70 ms. When a tick boundary falls
between the make button and the `closeModal`, and the knife was used on a tick the clock was due (delay 0), the cut
runs at once: one Logs lost. Seen from packet times on a proxy: one beat left 224 ms after the tick. So the round trip
plus the beat must fit in the tick. At 300 ms harpoon stops rolling (its next beat shares a tick with the last one) and
fly fishing cuts a log about every 8 beats. Harpoon beats are held against the plain rate and given up for the run when
10 catches short of 1.25 times it (about 140 ticks with no catch, 600 at the plain rate).
