# Food

## The eat delay

After a bite the server drops the next one, with no message and no rejected-op count, until 3 ticks after the bite
was processed (`consume.rs2`: `%eat_delay = map_clock + 2`, dropped while `%eat_delay >= map_clock`). A send on the state
of tick T is processed on T + 1 at the earliest, so the first send that is taken goes out on the state 2 ticks after the
"You eat ..." message.

- Over 493 recorded runs, 2,381 eats: of 182 sent 0 or 1 tick after the message none landed; sent from 2 ticks after it,
  they land. [v 2026-12-23 c6fresh1, c5quest3 and others, local]
- Read the tick from the message, not from the pack: the message shows on the tick the bite is processed, the food may
  leave the pack one tick later. `eat` (`conductor/actions/eat.ts`, `eatDelayLeft`) waits it out for every caller.
- Read from the source (`consume.rs2`, `consume_messages.dbrow`): kebabs, beer, wine and tea block the next bite as long
  as fish. A potion goes down right after a bite, but holds the player (`p_delay(1)`): the next bite or dose is taken 3
  ticks after it too. Karambwans and most gnome food can follow a bite at once and then block everything for 4 ticks. A
  cake (not its last slice) and the second half of a pie or pizza block a tick less than fish, the first half 2 less.
- So the only quicker pairs are fish then potion, and fish then karambwan or gnome food. The bot uses neither pair to heal.

## Kebabs (Al Kharid)

The Kebab seller (by the Al Kharid furnace) sells one kebab a conversation for 1 coin, with no stock limit
(`areas/area_alkharid/scripts/kebab_seller.rs2`). The `kebabs` task buys them; the plan `kebab-stock` banks them.

- **One a tick.** The engine resumes a dialogue script inside each click packet, so continue, "Yes please.", continue
  and the next Talk-to all go in one tick (`conductor/actions/kebab.ts`; the continue ahead of its page needs the lite
  client's `ahead` flag). A full pack took 27 ticks to buy, 58 with the walk to the Al Kharid bank and back: 2.1 ticks a
  kebab, about 0.19 ticks a HP at 99 Hitpoints. Over 30 packs. [v 2026-12-23 conductor4w8 local]
- **The heal depends on the Hitpoints level** (`consumption/effects/scripts/kebab.rs2`), of 32 rolls: 1 heals
  7 + 24% and boosts Attack, Strength and Defence, 8 heal 6 + 14%, 20 heal 3 + 7%, 1 takes up to 4 HP and drains the
  three by 3, 1 takes 3, 1 does nothing. Mean by level: 30 -> 5.8, 50 -> 7.4, 70 -> 8.6, 85 -> 9.9, 99 -> 11.1.
- Measured at 99: 188 eaten, mean 10.8 HP, standard deviation 6.6; the roll that heals 9 came up 67% of the time.
  The worst ten in a row healed 53 HP, the worst of 18 separate tens 76 (mean ten 109). [v 2026-12-23 conductor4w8 local]
- Too small to answer a big hit: most bites are 9 HP at 99, against 14 for a Swordfish and 20 for a Shark. Keep fish
  where a hit can be large (a Troll General hits up to about 38, [hazards](hazards.md)).
- In the food list (`conductor/lib/food.ts`) a kebab counts 10.8 HP, is taken and eaten after the fish, and is left out
  wherever a bite must be sure (`minHeal` above 0: goutweed, the Troll Generals, the Dusty key prep). The low-HP guard
  eats it only when no other food is held. The Slayer block's food leg (plan `slayer-food`) buys kebabs for what the
  banked fish do not heal: about 0.2 ticks a HP against about 2.5 for fish caught and cooked.
