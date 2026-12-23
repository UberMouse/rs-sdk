# Iron Man accounts

Every new account starts as an Iron Man and loses it silently and for good: one game message, no way back. The rules are the engine's (`server/engine/src/engine/entity/Ironman.ts` and the hooks named below, rev 291), the same on the public server and locally. [server data 2026-12-23]

## The status

- `curl -s "<web origin>/api/ironman?player=<bot>"`, no login needed: `ironman`, `reason`, `pvpXp` (of 10,000), `shopAdvantageGp` (of 1,000). Live for a bot in the world, else from the database; 404 for one the database has no record of yet. [v 2026-12-23 conductor4w1 local]
- A route asks at its start and after each leg (`conductor/lib/ironman-status.ts`): lost, it stops as `ironman-lost` and `supervise.ts` does not start it again (nor after `ironman-at-risk`, below); a counter above 0 is a warning; no answer is a log line. Only an answer from the live world counts (`source`): the server's database says `ironman: false`, `legacy`, of any account it has no record of, and its sum is as old as the last save. A route whose server never answers from the live world does not start (`ironman-not-live`). `--not-ironman` skips it. [v 2026-12-23 conductor4w1 local]
- A `.sav` without the Iron Man block loads as `legacy`: never one. Check after any `save.ts` or `load.ts` restore. Saves made by the test fixtures have none.

## What ends it, and what keeps the bot from it

| Reason | When | Guard |
|---|---|---|
| `ground_pickup` | taking (or telegrabbing, or lighting) an item another player dropped, killed for, or lost by dying to a monster | `GroundItem.origin` and `conductor/lib/ground-owner.ts`: refused in the pickup action, the loot of a fight and the live driver; `bot.pickupItem` refuses only a revealed drop |
| `pvp_loot` | taking what a killed player carried | the same; and the bot kills none |
| `party_room` | taking a party room drop | the same |
| `shop_unstocked` | buying one unit of what the shop's default stock lacks **or lists as 0** (Hickton's mithril arrows; anything sold to a general store) | `conductor/lib/shop-stock.ts`: outcome `unstocked` |
| `shop_price_manipulation` | over 1,000 coins saved in all, counted for a unit bought at 90% or less of the price at default stock | the same: a surplus gone within 300 ticks is waited for, else outcome `overstocked`, when one item would save more than 25 coins in a shop visit (5 while the server's total cannot be read) or 500 in all. `conductor/lib/shop-ledger.ts` counts it before each send, on disk |
| the same reason and the same 1,000 | each unit **sold** at 1.1x or more of the price at default stock, which a shelf sold down below its default stock pays: the part of it above the normal price counts [server data 2026-12-23] | none: the only plan that sells is `cooks-assistant` (3 Salmon to a general store that stocks none, so never above normal) |
| `pvp_xp` | over 10,000 XP from fighting players in all | auto-retaliate off for the whole of any run that may enter the Wilderness, from before its first action (`playerFightGuard`, `conductor/lib/interrupts.ts`; on again in the next run that stays out); no task attacks a player |
| `trade`, `duel_stake`, `grand_exchange` | completing a trade or a staked duel, placing an offer | no task does |
| `legacy` | a save older than the status | not for a new account |

Safe: own drops and own kills' drops, map spawns, own fires, thieving, quest rewards, default stock at its price, and a partner's quest items (Phoenix Gang key, Shield of Arrav halves and certificates, Heroes' Quest's keys and candlestick).

## How it shows in the world

- The server takes the **oldest** item of an id on a tile, whichever was clicked: another player's makes the bot's own there unsafe.
- Another player's drop shows 99 ticks after it was made (`OBJ_REVEAL`; `Obj.REVEAL` is 100 and the tick it is made in counts), to the tick on the public server too [v 2026-12-23 public server, 131 openings]; a drop that cannot be traded never does. A monster's lies on its south-west tile from the tick it leaves the NPC list. What a player who dies to a monster carried shows **at once** and looks like a spawn, but for the Bones on top.
- The bot's own stack is open to all after 100 ticks. What a dying player carried of the same item then merges into it, and the pile counts as shared: the client sees only the count grow. [server data 2026-12-23]
- An item that lay there when its area came into view says nothing of whose it is: it is taken only where the map spawns that very item and count.
- PvP is possible only in the Wilderness, between players whose combat levels differ by no more than the lower Wilderness level of the two. The XP is the server's 25x: one swing at a player counted 712 XP, one fight of about 300 ticks 23,220, so **a single fight ends the status**. A cast counts even when it splashes. [v 2026-12-23 conductor4w1 local]
- The server retaliates against a player only while the bot is not busy with something else: a bot in the middle of a monster fight got none. [v 2026-12-23 conductor4w1 local]
- The server does the hitting back (`pvp_retaliate`, a script queue), so it goes on with no client: a bot whose line drops stays in the world 500 ticks (`World.ts` TIMEOUT_NO_CONNECTION), and only the setting stops it. The setting is saved with the account. [server data 2026-12-23]
- Setting auto-retaliate costs one tick and also stops what the bot is doing [v 2026-12-23 hxc4w10 local]. The click comes before a run's first action. One that takes in the middle of a chop or a mine leaves the step waiting for its item: 75 ticks standing still, once. **Simulated, not seen**: in 1,365 recorded gathering runs of six bots (2026-12-23) it never went off or started off. A refused click (the bot is busy) stops nothing.

## Refused though the server would allow it

- The bot's own pile after a death: it lies open to all, so on return it cannot be told from another player's, and conductor tasks leave it. What a death took is bought or made again.

## What a refused order does to a route

- The shelf over its own stock drains one unit per stock rate: 1 to 100 ticks for most goods, 300 for Law and Nature runes at the Magic Guild, 500 and more for dear single items. The cheap units are the first ones bought, so a smaller order is refused just the same until it saves few enough coins.
- Each shop has its own price step per unit over its stock (`shop_delta`: 10, 20 or 30 thousandths, 40 at Razmire's builders' shop, 1 at a few), and a unit counts from 10% off: at 30 that is the fourth unit over, or the fifth where the shop charges 130%. The client reports 10 for every shop, as the server does not send it: `shopPrices` in `conductor/lib/shop-stock.ts` reads the configs. All 267 recorded purchases of c6fresh1 cost what this says. [v 2026-12-23 recordings]
- A purchase with `minCount: 0` ends `done` with nothing bought. 100 Iron arrows sold to Lowe: `ghast-arrows` bought 0 of 65 and the leg counted as done, short on purpose (`enough`). [v 2026-12-23 conductor4w1 local]

## What no guard covers

- Another player's item on the map spawn tile of the same item and count, lying there alone when the area loads or while the spawn is taken: it looks exactly like the spawn.
- The tick between a sale to the shop and the client seeing it. For a drop that opens in that tick there is a guard: a take the server read one tick late took another player's older bones instead of the bot's own and ended the status [v 2026-12-23 dgalice local, 1 run]. `conductor/lib/hidden-drops.ts` keeps where monsters died and where other players stood, and refuses a take on such a tile from 6 ticks before the drop opens to 2 after (2 runs with a rival beside: kept). Once there is a sign of another player (one in view, his open drop, a monster gone that the bot did not fight), a tile not watched 99 ticks ago is refused too, so in company the bot's own drops wait up to 101 ticks after it arrives or its process starts, and arrows wait for as long as anybody was about. Alone it does nothing. The drop of a kill goes to whoever did the most damage, so the bot's own kills mark their tile too. After the connection to the gateway was out nothing is sent before a new state (`conductor/lib/outage.ts`). On the public recording it would have held all 207 openings.
- Of that guard: a player who killed or dropped something and was gone before the bot came, less than 99 ticks ago, with nothing of his on the ground in view (what lies there off any map spawn counts as his, ashes apart); a take the server reads more than 6 ticks late; and a drop made on a tile where nobody stood or died, as the axe or pickaxe head a random event throws off (`macro_event_lost_pickaxe`).
- For a shop, what others sell in that tick is allowed for. No send asks for more than would end the status with the shelf filled without end: a price never falls under a tenth, so a Law rune saves at most 36 coins, a Nature 18, an elemental 3, and 27 Laws go out at once at most. Under that, a send risks what is left of 500 coins against one player who sells 50 a tick, a tick late, and once 500 are used a fifth of what is left of the 1,000 (at most 100). What the coins paid say was saved is counted before the next send (`conductor/lib/shop-audit.ts`); where they leave it open the worst is held back and the server asked. With too little left for one unit the task ends `status-at-risk` and the route stops for good as `ironman-at-risk`, the status kept; what is only in doubt is waited for (at most 130 ticks, the server asked every 50), and then the task ends `status-in-doubt`: the leg is put off, never refused as a repeat, and `supervise.ts` starts again after 1, 2, 5, then every 10 minutes. A purchase that has not landed in 10 ticks may still do so at any time: what it could save stays held back until the server has said an item's price (`<item>: currently costs ..`) asked for after it, as it reads a connection's packets in order. That something may still land, and which prices were asked for and not said, is kept in the ledger file: an answer an earlier process on the same client asked for proves nothing to the next. An account no process has bought with or read the sum of buys nothing before the first answer, one without the status has no limit. In a model of the server, 36 orders with a seller at each stay at 999 or less. It costs c6fresh1's whole route 30 ticks, 11 of them on visits for Law and Nature runes. [worked out 2026-12-23] Played: 50 of our own runes sold ahead of an order saved 75 coins, ours and the server's count alike. With coins in doubt on file the price was asked for together with the first purchases, and said by the next tick. [v 2026-12-23 conductor4w1 local]
- A dear single item stays exposed: 10 sold in that very tick save 3,200 coins or more on a Rune pickaxe and 10,000 or more on a Dragon longsword, and either ends the status. Accepted.
- A bot put into the Wilderness by anything but a conductor task (a script, a save loaded there) has auto-retaliate as the account left it until a run begins: it hit back once in those ticks. [v 2026-12-23 conductor4w1 local]
- Ad-hoc scripts: `bot.pickupItem` takes an item it cannot place (a dead player's pile), and `bot.buyFromShop` and the raw `sdk.send*` calls check nothing.
- A client started before `GroundItem.origin` existed: conductor tasks take nothing from the ground until it is restarted.
- Workers can still harm the main account: none trains, drops or sells where the Iron Man loots or shops.
