# Early game: where the ticks go, and what to cut

Status: 2026-12-22. Block: legs 1-28 of `speedrun-route.md` (fresh Iron Man to the end of the quest and Crafting/Fletching block).
Units are ticks. Measured figures are from conductor5's plan runs (2026-12-21, `time-share.ts`, recorded ticks) and the worker runs named
below. Modelled figures are marked as such.

## Tick split (measured, conductor5)

Leg numbers here are conductor5's run order, not the route's. Failed and repeated runs of a leg are summed into it.
"Idle" is time-share's: no op in flight, which includes quest scripts waiting on an NPC.
`*` marks legs the ordered route (`route-joint.md`: yew alching, Entrana glass) replaces; nothing here optimises them.

| Leg                   | Estimate | Measured    | Work    | Travel | Bank   | Idle  | Plan runs |
| --------------------- | -------- | ----------- | ------- | ------ | ------ | ----- | --------- |
| 1 melee-chickens      | 984      | 984         | 984     | 0      | 0      | 0     | 1         |
| 2 thieving-40         | 1,440    | 1,046       | 939     | 0      | 107    | 0     | 1         |
| 3 melee40             | 1,190    | 2,954       | 2,730   | 206    | 18     | 0     | 2         |
| 4 tools-food          | 2,558    | 3,387       | 1,973   | 0      | 1,414  | 0     | 2         |
| 5 thieving99          | 7,148    | 7,148       | 6,394   | 425    | 329    | 0     | 1         |
| 6 catherby-swordfish  | 5,477    | 5,477       | 5,080   | 224    | 173    | 0     | 1         |
| 7 catherby-shark      | 4,200    | 4,200       | 3,812   | 143    | 245    | 0     | 1         |
| 8 agility-99          | 10,740   | 11,029      | 9,335   | 1,388  | 306    | 0     | 1         |
| 9 rune-mysteries      | 800      | 1,065       | 1,015   | 0      | 0      | 50    | 2         |
| 10 restless-ghost     | 750      | 869         | 869     | 0      | 0      | 0     | 1         |
| 11 priest-in-peril    | 1,800    | 3,131       | 2,548   | 205    | 378    | 0     | 3         |
| 12 druidic-ritual     | 1,350    | 1,784       | 1,603   | 0      | 74     | 107   | 1         |
| 13 jungle-potion      | 985      | 1,119       | 922     | 197    | 0      | 0     | 1         |
| 14 murder-mystery     | 500      | 2,821       | 1,451   | 0      | 439    | 931   | 12        |
| 15 crafting80*        | 8,400    | 6,322       | 5,160   | 238    | 924    | 0     | 1         |
| 16 waterfall          | 5,708    | 4,746       | 848     | 1,376  | 2,043  | 479   | 6         |
| 17 fm-wc-99*          | 7,800    | 12,089      | 11,174  | 169    | 746    | 0     | 3         |
| 18 knights-sword      | 3,900    | 4,066       | 2,981   | 273    | 436    | 376   | 5         |
| 19 elemental-workshop | 1,300    | 1,217       | 472     | 396    | 158    | 191   | 2         |
| 20 imp-catcher        | 3,720    | **14,911**  | 11,565  | 14     | 120    | 3,212 | 6         |
| 21 merlins-crystal    | 2,000    | 3,301       | 1,314   | 621    | 594    | 772   | 3         |
| 22 holy-grail         | 2,000    | 3,588       | 2,991   | 419    | 178    | 0     | 3         |
| 23 lost-city          | 3,000    | 3,276       | 1,617   | 116    | 1,334  | 209   | 4         |
| 24 flax-gnome-spin*   | 13,400   | 15,719      | 12,793  | 596    | 2,330  | 0     | 1         |
| 25 fletch-99*         | 13,500   | 13,722      | 11,478  | 393    | 1,851  | 0     | 1         |
| **Total**             | 104,650  | **129,971** | 102,048 | 7,399  | 14,197 | 6,327 |           |

Against the ideal cycle:

| Method                            | Ideal                                           | Measured before                            | Cause of the gap                                                           |
| --------------------------------- | ----------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| Pickpocket success                | 2 ticks (op, then `p_delay(0)`, `thieving.rs2`) | 3 ticks (651 of 831 XP-to-XP gaps)         | the op waited for XP, which reaches the client a tick after "You pick ..." |
| Pickpocket catch                  | stun 8 from "You've been stunned!"              | one tick longer                            | stun margin 2                                                              |
| Cooking                           | 4 ticks a fish                                  | 4                                          | none                                                                       |
| Fishing 67-99                     | server catch roll                               | 94-96% of floor (`wiki/skills/fishing.md`) | none worth building                                                        |
| Agility obstacle                  | next click on the XP tick                       | XP + 1 (`OBSTACLE_SETTLE_TICKS`)           | settle tick for the pipe                                                   |
| Cooking/fishing bank trips, walks | -                                               | 14.2k bank, 7.4k travel over the block     | spread thin; no single leg over 2.4k bank                                  |

## Ranked cuts

| #   | Cut                                                                                                 | Saves (ticks)                                                                                                                  | Basis                                                                                                      | State                                       |
| --- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1   | Pickpocket 3 -> 2 ticks, stun margin 1                                                              | thieving99 about 1,600; knight-coins (leg 29 in the route) about 3,000                                                         | measured: +33% successes in equal ticks; savings applied to the measured knight phases are modelled        | built                                       |
| 2   | Drop Imp Catcher; Wind Strike to Magic 41 inside `magic-blast-giants`                               | about 2,600 against the estimate (3,720 - 1,010 strikes - ~150 extra blasts); about 13,700 against the 14,900 conductor5 spent | strikes measured (one run); extra blasts modelled                                                          | plan built; the route leg must be removed   |
| 3   | Route on the fixed opening plans (`thieving-40` ends with 700 coins, Steel scimitar)                | 1,800 (leg 3: 2,954 -> 1,190)                                                                                                  | measured, conductor4w6                                                                                     | already landed                              |
| 4   | Murder Mystery, Priest in Peril, Imp-style failure overhead (12 plan runs for murder)               | about 3,000 across legs 11 and 14                                                                                              | measured overhead; fixes since landed are unproven on a fresh run                                          | one full shadow run would show what is left |
| 5   | Quest idle waits: merlin beehive (510, a failed bucket use), beggar door (262), karamja ferry (477) | about 1,000                                                                                                                    | measured                                                                                                   | not built                                   |
| 6   | Agility: no settle tick except after the pipe                                                       | about 500                                                                                                                      | modelled from the recording                                                                                | not built                                   |
| 7   | Thieving target by level                                                                            | 0                                                                                                                              | modelled from `pickpocket.dbrow`: knights beat paladins and heroes on XP and coins per tick at every level | no change                                   |

## What a strong player would do that we don't

| Idea                                     | Verdict                                                                                                   |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Spam pickpocket, not wait for the result | the floor is 2 ticks either way: an op sent while delayed is dropped. Cut 1 reaches it                    |
| Eat only while stunned                   | already the case (the eat step runs before the stun wait)                                                 |
| Skip Imp Catcher, splash strikes instead | cut 2                                                                                                     |
| Heroes or paladins at 99                 | worse here: success 39% and 59% at 99 against 94% for knights                                             |
| Cook while walking or fishing            | cooking needs the range; no overlap found                                                                 |
| Tick-manipulated fishing and cooking     | not looked at; a new op, not a contained change                                                           |
| Cut walks between quests with teleports  | the block's travel is 7.4k, 1.4k of it Waterfall, 1.4k agility; no early teleport is free for an Iron Man |

## Live checks (conductor4w5, instance 2, 200 ms)

| Run                                                               | Old                        | New                                |
| ----------------------------------------------------------------- | -------------------------- | ---------------------------------- |
| Knights, Thieving 99, 700 ticks, same save                        | 180 successes, 9,000 coins | 240 successes, 12,000 coins (+33%) |
| Knights, Thieving 81-89, 700 ticks, same save (level-ups, eating) | 90 successes, 4,500 coins  | 105 successes, 5,250 coins (+17%)  |

| Guards (Ardougne market), Thieving 99, 600 ticks | - | 223 successes, 6,690 coins, 9 catches |

The strike phase (from a Magic 1 save, `lib:route5-before-waterfall`): Magic 1 -> 41 in 1,010 ticks, 93 casts of 150 Mind
runes, 17,087 Magic XP, with 13,300 Attack and 1,875 Prayer XP on the side (auto-retaliate between casts, big bones). At 11
ticks a cast it is about twice a spell's 5; the recast loop is in `tasks/combat.ts`, not looked at.

The whole `magic-blast-giants` plan in one run from that save (2026-12-22):

| Phase                      | Ticks | Notes                                                             |
| -------------------------- | ----- | ----------------------------------------------------------------- |
| to-varrock (from Ardougne) | 708   | a route starting in Varrock skips most of this                    |
| bank, staves, wield, runes | 214   | a run-down shop filled 51 of 120 Death runes and the plan went on |
| to-giants                  | 380   |                                                                   |
| strike, Magic 1 -> 41      | 1,003 | 1,025 in an earlier run                                           |
| cast, Magic 41 -> 59       | 539   | ended "out of runes for Wind Blast" (the short shop fill)         |
| leave-giants               | 144   | flees up the ladder to the Edgeville bank                         |

It then tried Aubury with 53 coins and ended naming the failed buy. 41 -> 66 in one stretch was not run (no Death stock).

## Unproven

- Pickpocket timing at 400 ms. The order of messages and XP is the server's, so it should hold.
- Pickpocket on targets other than knights and guards (same script), and a no-food run after the per-NPC damage fix.
- `leave-giants` on low food (the live run took it on running out of runes), and the `restock` back to the giants.
- The route-level savings of cut 1 are scaled from 700-tick windows; no full thieving99 run.
