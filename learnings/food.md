# Food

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
