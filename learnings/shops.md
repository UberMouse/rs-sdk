# Shops & Selling

Successful patterns for shop interactions and selling items.

## General store pricing

General stores price by stock level: the more of an item the shop holds, the less it pays (down to
~0 GP when overstocked); a depleted item pays the most. A sell that returns 0 GP means the shop is
overstocked on that item, not that the sale failed.

- Hosted: the Lumbridge General Store paid 0 GP total for 40+ cow hides (stock saturated, likely by
  other bots). Sell to a specialist (tanner) or earn elsewhere instead. [v hosted, date unrecorded]
- Local: the same store paid 20 GP for one Shortbow (not overstocked for it). Stock is per server,
  so check `coins` before and after a first sale. [v 2026-10-09 conductor1 local]
- Local: the same store paid 0 GP total for 95 Headless arrows (sold 20, then 75; coins +0 both times). [v 2026-10-09 conductor1 local]

## Sold-out lines

- An open shop shows its shelf live, so a unit that comes back can be bought from the counter: Zeke's Iron scimitars (3, one back in
  200 ticks) bought out, the next one came and was bought after about 115 ticks with the shop open. [v 2026-12-23 conductor4w1 local]
- Two players at the counter for the same unit: the one earlier in the server's player order gets every one that comes back. The
  order (hash of the address, then login) stays as long as both are logged in. At the one Silver bar of the Ardougne market a
  rival earlier in it took all five in 5,605 ticks, later in it none of the first; so a shelf lost twice is not worth a third
  wait. The refill of a looted chest is won the same way. [v 2026-12-23 lonetree local instance 8]
- Every hit of an NPC shuts the shop (`npc_combat_melee.rs2`). By the maps and configs (not played), the only hunters that come near a shop the Iron Man route
  waits at are the Loar Shades at Razmire's in Mort'ton (level 40, spawn 3 tiles off) and a level 5 Highwayman near Betty's
  (spawn 14 tiles off).
- A market owner robbed lately is not a shop: see [Thieving](thieving.md).

## Shop Locations

| Shop | Location | Coordinates | What They Sell |
|------|----------|-------------|----------------|
| Lumbridge General Store | Lumbridge | NPC "Shop keeper", walk target (3212, 3247) | Hammer (1gp), Pot, Jug, Bucket, Tinderbox (1gp, bought on local), Chisel, Shears; buys most items. Pot 1 gp, Bucket 2 gp; buys Salmon ~18 gp each (55 gp for 3). [v 2026-10-23 questw3 local] Stock list otherwise [v 2026-10-09 conductor1 local] |
| Falador General Store | Falador | NPC "Shop keeper" (2956, 3388) | Hammer 1 gp (the Falador West bank held none). [v 2026-10-24 conductor3 local] |
| Every general store (Lumbridge, Rimmington (2947, 3217), Falador, Varrock, Edgeville) | various | - | Stock only 2 Buckets and 2 Jugs each (as the `wiki/shops/` pages list): a 14-bucket buy fills 2, so buy at several shops (a buy of 3 at Varrock got 2 and the `shop` task failed `partial-fill`). [v 2026-12-21 conductor5 local] |
| Aubury's Rune Shop | Varrock | (3253, 3402) | Air and Mind runes (and others). Prices climb as you buy: 110 Mind + 110 Air cost 1079 gp (about 5 gp/rune for bulk), well above the ~770 gp the wiki base prices suggest; read the log's shop lines for real prices. [v 2026-10-11 conductor2 local] |
| Aubury's Rune Shop, Death runes | Varrock | (3253, 3402) | Aubury stocks them (`varrock.inv` `[runeshop]`: 1000, base 150 in the config); Zaff's staff shop does not (`[staffshop]` lists only staves, and `wiki/shops/staffshop.md` agrees). 145 Death runes cost 7,417 gp (51 gp average, 1% ramp). [v 2026-10-16 conductor2 local]
| Varrock Sword Shop | Varrock | (3204, 3398) | Bronze to steel swords. Shop keeper (3203, 3397), Shop assistant (3205, 3399) |
| Bob's Brilliant Axes | Lumbridge | NPC "Bob", walk target (3232, 3203) | Axes (bronze axe 16gp, bought on local [v 2026-10-09 conductor1 local]); iron 56 gp and steel 200 gp (steel bought on local, 82 s round trip mostly walking [v 2026-12-20 conductor4 local]), nothing above steel; bronze pickaxe 1gp only |
| Nurmof's Pickaxe Shop | Dwarven Mine, under Falador | (2998, 9844) | Every pickaxe from bronze to rune (stock list: `wiki/shops/nurmofs-pickaxe-shop.md`); visited by a bot: Iron pickaxe 140 gp bought, Adamant pickaxe 3,200 gp bought [v 2026-10-24 conductor3 local], reached via the Falador mine stairs (`learnings/walking.md`) [v 2026-10-11 conductor2w1 local] |
| Burthorpe Games Room bar | Under Burthorpe | Barmaid "Sam" behind the bar at x 2201 | Trade (op 3) opens the shop from (2203, 4942), two tiles off across the bar pumps; from (2199, 494x), behind the shelves, it does not open. [v 2026-10-19 t9check1 local] |
| Gerrant's Fishy Business | Port Sarim | (3014, 3224) | Small fishing net (5gp), fishing gear; fly fishing rod 5 gp; feather price climbs as stock drops: 277 feathers cost ~1,040 gp (a 450 order partial-filled) [v 2026-10-11 conductor2 local]; on a fresh account 72 feathers cost 154 gp (~2.1 gp each) and an order of 75 partial-filled at 72, so the former plan `tools-food` buys 70 (rod + net + feathers fit in 371 gp, 2 coins left) [v 2026-12-20 conductor4 local rev 291] |

- The `shop` task failed twice with `cannot open shop via "Dwarf": No trade option on NPC` in the Dwarven Mine while a trading Dwarf (idx 5250, [Trade]) stood 3 tiles away: it picked a same-named Dwarf with no Trade option. Fixed in 7d30f5a41: `shop` now picks the reachable, nearest same-named NPC that offers Trade. [v 2026-10-24 conductor3 local; fix v unit+itest 7d30f5a41]

- Lowe's Archery Emporium (Oak shortbow, Steel and Iron arrows; page `wiki/shops/lowes-archery-emporium.md`): the buy needs 3+ free inventory slots; a full pack failed the arrow buy with "no-inventory-space". Prices ramp with quantity: 500 Iron arrows cost 4,954 gp; an Oak shortbow + 300 Steel arrows cost 8,875 gp; 6,000 coins bought 558 Iron arrows (~10.8 gp average); an order of 800 Iron arrows partial-filled at 750 (1,565 coins left of ~9,350 spent), which the `trade` phase reports as failed, so order 750 or fewer. [v 2026-12-21 conductor4 local]

## Starter tools: where to get each

| Tool | Source | Cost | Verified |
|---|---|---|---|
| Axe | Bob's Brilliant Axes, Lumbridge | bronze 16 gp | 2026-10-09 conductor1 local |
| Pickaxe | Bob's Brilliant Axes, Lumbridge | bronze 1 gp | 2026-10-09 conductor1 local |
| Tinderbox | Lumbridge General Store (not Bob's) | 1 gp | 2026-12-20 conductor4 local |
| Knife | ground spawn (3224, 3202), no Lumbridge shop sells it | free | 2026-10-09 conductor1 local |
| Hammer | Lumbridge General Store (per stock list, wiki/shops/lumbridge-general-store.md); Falador General Store (2956, 3388); Rimmington General Store (2947, 3217), default stock | 1 gp | Falador 2026-10-24 conductor3 local; Rimmington 2026-12-21 conductor4 local |
| Needle, thread | Rommik's crafting shop, Rimmington (2946, 3205) | | 2026-12-21 conductor4 local |
| Chisel, shears, others | Chisel and shears are in the Lumbridge General Store list above; the rest unknown | | unverified |

## Opening a Shop

```typescript
// Find shopkeeper
const shopkeeper = sdk.getState()?.nearbyNpcs.find(n => /shopkeeper/i.test(n.name));
if (!shopkeeper) return;

// Find Trade option
const tradeOpt = shopkeeper.optionsWithIndex.find(o => /trade/i.test(o.text));
if (tradeOpt) {
    await sdk.sendInteractNpc(shopkeeper.index, tradeOpt.opIndex);
}

// Wait for shop interface
for (let i = 0; i < 15; i++) {
    await new Promise(r => setTimeout(r, 500));
    if (sdk.getState()?.shop?.isOpen) {
        console.log('Shop opened!');
        break;
    }
}
```

## Selling Items

```typescript
// Shop must be open first
if (!sdk.getState()?.shop?.isOpen) {
    console.log('Shop not open!');
    return;
}

// Find item to sell in inventory
const item = sdk.getState()?.inventory.find(i => /^cow hide$/i.test(i.name));
if (item) {
    // Sell item (slot, quantity)
    await sdk.sendShopSell(item.slot, item.count);
    await new Promise(r => setTimeout(r, 200));
}
```

## Buying Items

```typescript
// Find item in shop stock
const shopItem = sdk.getState()?.shop?.shopItems?.find(i => /sword/i.test(i.name));
if (shopItem && shopItem.count > 0) {
    await sdk.sendShopBuy(shopItem.slot, 1);
    await new Promise(r => setTimeout(r, 200));
}
```

## Partial Fills

`bot.buyFromShop` / `bot.sellToShop` report `success: true` only when the whole
requested amount went through. Running out of stock, coins, or inventory space
gives `success: false` with `partial: true` — read the amount rather than
assuming the request was filled:

```typescript
const bought = await bot.buyFromShop(/bronze pickaxe/i, 5);
if (!bought.success) {
    console.log(`Got ${bought.amountBought} of ${bought.requestedAmount} (${bought.reason})`);
}
```

Quantities above 1000 are rejected up front rather than expanded into thousands
of Buy-1 packets.

## Zeke's scimitar shop (Al Kharid, (3288, 3190))

- Mithril scimitar 1,040 gp, stock 1, restocks about 1 per 4,000 ticks (~27 min): a second buy 12 min after the first found it out of stock; one ~28 min later worked. Buy one per trip. [v 2026-10-16 conductor2w3 local]

## Antipoison

The only shop that stocks it is [Jiminua's](../wiki/shops/jiminuas-jungle-store.md) on Karamja: Antipoison(3), 432 gp, stock 10 (the only `.inv` with `3doseantipoison` is `area_karamja/configs/karamja.inv`). Otherwise brew it (Herblore 5). [server data 2026-12-23]

## Money-Making Alternatives

Since general stores can be overstocked, consider:

| Method | GP/Hour (approx) | Requirements |
|--------|------------------|--------------|
| Pickpocketing men, Lumbridge castle | ~1-2k GP (local, conductor2: Thieving 1-34 in 5 min holding 2 food = 156 gp, ~31 gp/min; 34-39 in 5 min with no food = 72 gp, ~14 gp/min because the regen step waited at low HP; ~1 in 4 attempts caught) [v 2026-10-10 conductor2 local]. Earlier 1-min worker runs: 48 and 66 gp (HP-10 workers ran out of HP) | Thieving 1+ |
| Mining copper/tin | Variable | Mining 1+, pickaxe |
| Fishing shrimp | Variable | Fishing 1+, net |

Combat drops (bones, hides) are only valuable if you can find a specialized buyer or player to trade with.
