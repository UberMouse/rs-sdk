# The Iron Man route: what each leg takes

The route is `conductor/routes/ironman.ts`; the limit is the target line of [`../roadmap.md`](../roadmap.md). The file keeps its
old name because code cites it. Units are **ticks**, and counts taken at 100 or 200 ms are the same ticks on the real server.

## The route as built (2026-12-23)

Ticks are clean: no failures, deaths, idle or relaunch gaps. "Measured" rows are a run of that leg, not always of the plan as it is now, and many ran at 100 or 200 ms ticks. No one run has played the route through.

| Leg | Ticks | Basis |
|---|---|---|
| **Parts 1 to 4** | | |
| Tutorial and opening to Thieving 99, with Waterfall and Restless Ghost | 5,552 | measured: c6fresh1 live, 2026-12-22T17-33-58-374Z to 17-35-56-645Z |
| fly-85, Fishing 1 to 85 and Cooking 1 to 79 | 3,988 | measured: c6fresh1 live, by its saves (start-fly-85 to before-mithril-scimitar) |
| mithril-scimitar | 17 | measured: c6fresh1 live, 2026-12-22T17-51-36-023Z |
| harpoon-99, Fishing 85 to 99, and the 10 Buckets beside it | 4,384 | measured: c6fresh1 live, 2026-12-22T17-51-37-149Z |
| agility-99 | 7,156 | measured: c6fresh1 live, 2026-12-22T17-55-11-977Z |
| rune-mysteries | 342 | measured: c6fresh1 live, 2026-12-22T17-58-45-440Z |
| shantay-shopping | 463 | measured: c6fresh1 live, 2026-12-22T17-59-00-259Z |
| priest-in-peril and prep | 2,075 | measured: c6fresh1 live, 2026-12-22T17-59-15-397Z |
| druidic-ritual | 757 | measured: c6fresh1 live, 2026-12-22T18-00-25-841Z |
| jungle-potion and the ferry home | 1,155 | measured: c6fresh1 live, 2026-12-22T18-00-51-260Z |
| crafting80, stopped at 310 strings | 3,704 | measured: c6fresh1 live, 2026-12-22T18-01-19-931Z |
| gnome-errands | 421 | measured: c6fresh1 live, 2026-12-22T18-02-51-578Z |
| opening-coins (knights, 5,700 to 65,000) | 3,597 | measured: c6fresh1 2026-12-22T18-03-02-573Z; 17.0 coins a tick stealing, stuns in 6% of tries, and 112 ticks of banking |
| fm-wc-99 | 5,381 | measured: c6fresh1 live, 2026-12-22T18-15-18-932Z, before the plan banked Ashes |
| knights-sword and preps | 1,351 | measured: c6fresh1 live, 2026-12-22T18-10-36-210Z |
| elemental-workshop and preps | 1,004 | measured: c6fresh1 live, 2026-12-22T18-11-32-980Z |
| merlins-crystal and prep | 1,620 | measured: c6fresh1 live, 2026-12-22T18-11-47-027Z |
| holy-grail and prep | 2,431 | measured: c6fresh1 live, 2026-12-22T18-13-30-355Z |
| magic-to-66 and the Guild visit for the teleport runes | 2,812 | measured: c6fresh1 live, 2026-12-22T17-54-04-789Z and 17-54-59-173Z |
| lost-city, with two spare staffs | 1,185 | measured: c6fresh1 live, 2026-12-22T18-22-39-662Z |
| yew-kit | 506 | measured: c6fresh1 live, 2026-12-22T18-15-05-347Z |
| fletch-arrows, Fletching 1 to 70 with the ghasts' 600 Steel arrows | 865 | measured: c6fresh1 live, 2026-12-22T18-18-41-317Z |
| yews at Catherby to Fletching 99 on the 3-tick beat, alched on the spot | 7,820 | measured: conductor4w6 local, 2026-12-23T03-44-08-755Z (c6fresh1 at Seers, alone: 7,242; Seers is slower once others chop there) |
| **Part 5** | | |
| ranged-bow and preps | 454 | measured: c6fresh1 live, 2026-12-22T21-35-07-084Z to 21-35-22-640Z |
| silver-bar | 109 | measured: c6fresh1 live, 2026-12-22T21-35-25-280Z |
| knight-coins (173,000; the yews leave more, so the leg is met) | 0 | model: was 2,262 to 223,000 with the longsword |
| buy-dragon-dagger | 342 | measured: c6fresh1 live, 2026-12-22T21-35-28-854Z |
| ranged-prep and the way out of Taverley | 1,019 | measured: c6fresh1 live, 2026-12-22T21-35-41-913Z and 21-35-43-163Z |
| ghast-arrows, Iron at Lowe's | 150 | model: a shop and a bank stop in Varrock on the way to the barrier |
| sickle and quest kit | 282 | measured: c5time5 before-silver-sickle and before-quest-kit, its own bar included |
| to the altar and pray | 214 | measured: c5time5 before-to-altar |
| nature-spirit | 868 | measured: c5time5 before-nature-spirit |
| to Canifis | 204 | measured: c5time5 before-to-canifis |
| mortton-temple: Shades of Mort'ton, then Crafting 82 to 99 | 7,900 | measured: conductor4w8 2026-12-22T21-34-28-728Z, 7,771 from the Canifis bank without Ashes, 31,671 coins; the buys in lots of ten since add about 130 |
| ghasts to Ranged 99 | 8,690 | measured: c5time5, clean ticks |
| entrana-buckets and entrana-glass, the temple's fallback (11,600 when it is needed) | 0 | model: met by the temple |
| **Part 6** | | |
| pickaxe and natures | 718 | measured: c5time5 before-buy-pickaxe to before-iron-ore-khazard |
| magic-smithing-99, one loop from the iron to alched platebodies, the coins banked on the way | 6,374 | measured: conductor4w6 local, save 2026-12-23T03-40-48-010Z, from c6fresh1's (6,297 there with the coins dropped); the three legs it replaces took 9,653 |
| **Part 7** | | |
| death-plateau | 1,612 | measured: c5troll from c6fresh1's save, 2026-12-22T22-30-38-834Z, prep included |
| troll-stronghold and prep | 1,212 | measured: hxc4w10 2026-12-22T22-44-15-058Z, one of four runs with the fixes (1,074 to 1,239) |
| buy-pestle | 80 | measured: c5troll 2026-12-22T22-32-20-977Z |
| eadgars-ruse, errand items banked | 2,349 | measured: c5troll 2026-12-22T22-32-23-781Z |
| dusty-key and prep | 340 | measured: c5troll 2026-12-22T22-33-50-770Z |
| herblore-99, Herblore 81 to 99 (Eadgar's Ruse pays 275,000 XP) | 23,483 | measured: c5time5 live, 403 of them fish (337 on c5troll). c5troll 2026-12-22T22-34-02-616Z: 299 herbs in 13,897 ticks, 46.5 a herb all in, against the 47.6 modelled |
| **Part 8** | | |
| slayer-food: none if the banked fish cover 800 HP, else at most 75 kebabs | 0 | model |
| slayer-supplies and preps | 1,004 | model: 1,839 (c5time5) less the 835 to Shantay |
| Slayer 1 to 80 | 21,428 | measured: c5time5 before-slayer-99 to slayer-80 |
| Slayer 80 to 99 | 52,200 | model on a measured base: the proof run took 54,718 with the old code (c6fresh1, by the play time of its saves: 99 at 186,880; Dragon dagger, Amulet of power, super potions; a stop of 1,237 for food and Air runes in it, not taken off). Off it 2,546 for the fixes since: what two runs a side saved a task (conductor5s, 2026-12-23, the same task from the same save, `LITE_PUBLISH=tick-end` and paired prayers), scaled by kills to its two Kurask tasks (540 a task of 70: 1,257), two Cave crawler tasks (1,144: played from its own two starts, the pack with 0 and 2 slots free and the cures in the bank, 1,726 to 1,235 ticks, and with the one vial the first task leaves 2,375 to 1,722; its own took 1,700 and 2,595) and one of Basilisks (132 a task of 70, about the spread of one code's runs: 145). The one before it took 54,017 (c5time5). Task luck is about 2,500 either way, one standard deviation, from c5time5's 17 tasks |
| ranged-dragons, only when a death took the Druid pouch (from Ranged 40 at most about 17,000 of fighting) | 0 | model: met by the ghasts |
| burying Slayer's bones (its measured rows ran at Prayer 99 and buried none) | 970 | model on measured drops: the 132 Big and 17 Babydragon bones c6fresh1's block showed (62,250 XP; its recordings of 2026-12-22T23-57 to 2026-12-23T01-23), at the 6 to 7 ticks a buried one cost there. Plain Bones are left: 112.5 XP saves 4 ticks of the yard. The 116,000 XP here before counted 3 ticks a bone; c6fresh1 itself got 40,275, with 83 Big bones left for a full pack |
| Bone Yard, Prayer 89 to 99 less Slayer's bones | 14,952 | model: 424,650 XP at 28.4 a tick, for c6fresh1's draw of tasks; how far another draw moves it is not modelled again |
| **Part 9** | | |
| body-talisman | 1,160 | model: 3 in 128 a Guard is 42.7 kills, at 27.2 ticks a kill (199 kills in 5,426 ticks: conductor5 2026-12-21T22-53-55-731Z 65 in 1,508, conductor4w7 2026-12-22T00-11-04-853Z 93 in 3,155, conductor4w5 2026-12-22T13-48-01-845Z 23 in 424 and 14-25-48-404Z 18 in 339). The 3,159 here before was conductor4w7's long hunt |
| plague-kit, plague-city, scroll | 3,249 | model: the quest measured 2,668, the kit estimated without the 451 to Funch |
| body-runecraft-99, with about 24 Law altar trips | 40,796 | model: 39,250 (221 body trips at 177.6 ticks) and 2.8 ticks a Law made |
| mining-99 | 0 | model: essence and part 6 ore reach 99 |
| **In the route, not yet in the rows above** | | |
| Serum 207, with the diary and the Ashes | -3,000 | model: HerbSerum, net of both |
| **Total** | **247,745** | 136,264 measured, 111,481 modelled |

Planned and not in the route yet (modelled):

| Change | Ticks |
|---|---|
| Herblore split round Slayer with Slayer's herbs (HerbOrder: 19,600 in all with the serum) | -883 |
| On `next`: Zanaris once, with Lost City after the yews, and Hickton's bow and Iron arrows for the chickens (measured: conductor4w9 live, 2026-12-22T22-19-10-409Z save; ranged-bow 82 for 454, silver-bar 66 for 109, buy-dragon-dagger 104 for 342, ranged-prep 834 for 1,019, ghast-arrows met for 150) | -988 |
| On `next`: elemental-workshop with its 10 coal at the mean, 440 ticks for the 386 c6fresh1 took (Bronze pickaxe, Mining 38: 427 ± 122 by the server's roll, and the walks) | +54 |
| On `next`: eadgars-ruse with the spare Tinderbox, not yet played, not in the total | about -500 |
| On `next`: Merlin's Bread bought in opening-coins and Death Plateau's ten in silver-bar, and Camelot Teleport for get-shears and for guild-runes' way to Yanille, not in the total (measured leg by leg from c6fresh1's saves, conductor4w9 and c5quest2 live on a fast server, 2026-12-23: get-shears 136 ticks for 354, the way to Yanille 222 for 477, death-plateau 1,239 for 1,654, Merlin's bread and start 98 for 169, less 40 at the baker) | about -920 |
| On `next`: every walk of the route casts when the runes are in the pack, 50 Laws bought at the start for 35, the runes taken along at bank stops, and the sickle cast at Ardougne; not in the total (the changed phases played from c6fresh1's saves, conductor4w9 and c5quest2 live on a fast server, 2026-12-23: shantay-shopping 300 ticks for 463, Druidic's bear 92 for 172, Merlin's altar and lady 257 for 659, Holy Grail's four walks 477 for 1,014, Sanfew 86 for 302, kebabs 165 for 249, slayer-supplies 382 for 790, amulet bank 82 for 277, less about 50 for the Laws' price; Nature Spirit's start with the sickle in the bank 172 for 478, less 45 for the cast at Ardougne) | about -2,290 |
| Prayer finished on the ghasts, not at the Bone Yard, where other players of the real server take the bones and kill (2026-12-24), not in the total: 18,866 ticks and 1,019 for the food (yardout1, fast server) against 15,775 and 1,736 from the same save of c6fresh1 | +2,370 |
| Plague City in part 4 after `silver-bar`, for the Ardougne Teleport, not in the total (measured on a fast server from c6fresh1's saves, 2026-12-23: 736 ticks there, being the grass on the way from the ferry 86, the berries at Funch's 8, kit 31, quest 603, scroll 8, against its 1,399 in part 9). Herblore to Slayer then buys its Vials at Aemad's: 16,454 and 16,572 ticks against 17,142, about 17,630 and about 18,480 without; most of that spread is luck in stealing, the supplies and stashing alone save about 190. It also leaves 194 Vials for `herblore-99`, where c6fresh1 spent 830 on buying and filling (not played) | about -850, at most about -700 more in `herblore-99` |
| **Total with these** | **245,928** |

Against 290,525: 247,745 leaves 42,780 (17%) for failures and idle. At an overhead of 11% (measured on conductor5) it is 275,000.

Measured and not taken:
- Fire altar trips by Ring of dueling for the body trips (prototype on branch `fire-trip`): 138 ticks a trip (8 trips in 1,105 ticks by play time, conductor4w9), 24 essence, 4,200 XP, 2 Law and 2 Water runes, against the body trip's 177.5 ticks and 4,500 XP. That saves about 229 ticks a ring of 8. A Fire talisman (2 in 128 from dark wizards and skeletons, 64 kills) costs about 1,000 to 1,700 ticks (estimate), the saving of 5 to 8 rings, and each ring takes an Emerald, a Gold bar and a Cosmic rune. Reopen only if a Fire talisman drops during Slayer.

The total depends on:
- `LITE_PUBLISH=tick-end` in the bot's `bot.env`: without it the knights make 11.9 coins a tick, not 17.3, about 5,000 ticks more.
- A gateway on the bot's own machine (`GATEWAY_URL`, [tick-transfer.md](tick-transfer.md)): on a server elsewhere a route refuses to start without one (`--any-gateway`).
- XP at 25x, and 10x for Slayer: a route reads the rate off its first drops and stops for good at another (`xp-rate`, `conductor/lib/xp-rate.ts`; `--any-xp-rate`).
- The Law altar lowers the knights' target by 70,000 coins (-4,046) and costs +1,546 in the Runecraft leg: -2,500 net, not the -6,500 planned before.
- The account has Defence 1 and no armour until Slayer: no run has played parts 3 and 4 that way.

### Law and Nature runes: which leg needs how many, and what covers a miss

The Magic Guild store in Yanille is the only shop of the route that sells them: 1,000 of each on a full shelf, one back in 300 ticks. An order takes what is there, never from a shelf over 1,000 that would save too much (`learnings/ironman.md`), and a leg ends once its `enough` holds. "Bought" is c6fresh1's order at each visit. All amounts are what the account should own after the visit, not what it buys there. [src `conductor/plans/lib/ironman.ts`, `conductor/routes/ironman-*.ts`; bought: v 2026-12-23 c6fresh1's shop logs]

| Visit (part) | Law wanted | Nature wanted | Least the leg goes on with | Bought | For | A miss is covered by |
|---|---|---|---|---|---|---|
| `guild-runes-teleport` (2) | 50 | - | 1 Law | 35 Law | the quest legs' teleports, 23 casts | walks instead; `yew-kit` tops Law up |
| `yew-kit` (4) | 100 | one a Yew longbow still to make (231 at most) and 200 of part 6's | the Adamant axe alone | 431 Nature, 91 Law | alching the bows; the rest for part 6 | Law and part 6's Natures: `guild-runes-early` and `guild-runes`. Bows without a Nature are not alched: `knight-coins` earns the coins |
| `guild-runes-early` (4, before `lost-city`) | 150 | one a cast to Magic and Smithing 99, as `guild-runes` | nothing: it is made once, with what the coins reach beside those of the dagger, the temple and the pickaxe | 552 Nature, 52 Law in 182 ticks from c6fresh2's save; 154, 52 and 5 Natures in 174 to 178 on a shelf bought down to that | the same as `guild-runes` | `guild-runes`, on a shelf that had until part 6 to fill again |
| `guild-runes` (6) | 150 | one a cast to Magic and Smithing 99 (749 for c6fresh1) | 130 Law and 100 Fire; not played when no more than 20 Law, 10 Nature, 60 Water, 30 Fire and 100 Air are missing | 549 Nature, 51 Law | superheating and alching; the walks to Trollheim and Herblore's trips (110; 76 and 81 cast in two runs with the Ardougne trips for Vials, 3 Law each, 68 to 83 in three without) | Nature: short of one a bar, no platebody is alched; the loop stops at what there is, and part 9 makes the rest. Law: under 130 the leg is put off and visited again; Herblore starts with 3 |
| `slayer-supplies` (8) | 120 | - | 60 Law | 52 Law | Slayer's teleports (80), and 40 of Runecraft's | under 60 the leg is put off and visited again, and `slayer-99` waits for it; Runecraft's share: `rc-runes` |
| `herblore-laws`, before `herblore-99` (9) | 1 a 6,500 Herblore XP still to steal, and 6 | - | all of them | not needed | what is left of Herblore | nothing later: put off and visited again |
| `rc-runes` (9) | 40 | - | 31 Law | 12 Law | the way to the Law altar; the loop's 24 trips there make the rest | nothing later: put off and visited again |
| `guild-natures` (9) | - | one an iron bar still missing | none | not needed | `magic-smithing-rest` | `smithing-furnace` smelts the bars left at East Ardougne (`furnace-platebodies`, 28 ticks a bar) |

Plague City (part 4, after `silver-bar`) casts none itself; from its scroll on, every walk to Ardougne may cast, for 2 Law and 2 Water where Camelot takes 1 Law. Without Laws those walks are on foot, and Herblore under 3 Laws buys empty Vials at Jatix's again.

So a short shelf of Natures costs nothing before part 9, and an empty one there costs the furnace's ticks, never a stop: 6,700 more than with a full shelf for 387 bars.

| Run (one each, nobody else there) | Server and clock | Ticks |
|---|---|---|
| full shelf: `magic-smithing-99` with 751 Natures | c6fresh2, local, 2026-12-23 | 6,332 |
| bare shelf: the same save with 199 Natures, `magic-smithing-99` (2,206) then `furnace-platebodies` (10,802) to Smithing 99 | conductor4w1, local instance 1, 400 ms ticks on a virtual clock | 13,008 |
| no Nature at all: `furnace-platebodies` from the same save, Smithing 87 to 99 | the same | 16,570 |

[v 2026-12-23 c6fresh2 and conductor4w1 local] The walks and the Guild visit of part 9 come on top.

The early visit costs about 95 ticks on a shelf nobody sweeps: 178 for it and 81 for the cast from Nurmof's mine to Yanille, less the 164 of the visit it saves. When it finds the shelf short, both are made and it costs its 178; each Nature that is there then and not in part 6 saves the furnace's 17 [v 2026-12-24 erlnat1 local, one play each].

The Tourist Trap stays out: two of its reward picks give 232,500 Smithing XP [src `quest_desertrescue/scripts/irena.rs2:81-96`], little against those 6,700 ticks once the quest is played, and only with a bare shelf.

The shelf is waited for logged out only when one wait of 15 minutes (7 Natures) brings all that is missing. Magic needs none: Runecraft's teleports end it. Laws matter twice: 130 before Herblore and 60 before Slayer. To wait for either is 300 ticks a rune, so the route plays its other legs first (`--go-on`).

## Part I: the fast opening (route `ironman-opening`, measured 2026-12-22)

Quests before training: Protect from Melee (Prayer 47 from Restless Ghost), flicked, stands in for levels, armour and food. Three whole runs in a row from `lib:fresh-lumbridge`, no deaths and no damage from the start of Waterfall to the end of Fight Arena (worker simplify1, isolated `--fast` stack, `LITE_PUBLISH=tick-end`, commit c66ae5f32). Not yet run on a 400 ms server.

| Leg | Delivers | Ticks, three runs | The legs it replaced |
|---|---|---|---|
| first-coins | 12 coins from Men | 17 / 24 / 99 | - |
| restless-ghost | Prayer 47 | 622 / 629 / 625 | restless-ghost 869 |
| waterfall-rush | Attack and Strength 83 | 1,913 / 1,885 / 1,917 | waterfall 4,589 |
| fight-arena | Attack 92, Thieving 57, Hitpoints 31, 1,000 gp | 1,052 / 1,021 / 1,083 | not on the route |
| knights-99 | Thieving 99, about 22k gp | 2,296 / 2,479 / 2,341 | chickens, Thieving 40 and 99, melee 40: 9,664 |
| **Total** | | **5,900 / 6,038 / 6,065** | |

- It replaces the legs in the last column: 15,122 ticks for a mean of 6,001.
- It does not give what those legs also gave: 60k coins (it ends with about 22k; the other 38k are about 3,300 ticks of knights at 11.6 gp a tick, where they are needed), Defence 40 (15,789 XP) and the 11 Bread. The fishing and cooking leg stays. So the net gain is about 9,100 ticks, or about 5,800 with the coins made up.
- Thin spot: prayer points are down to 2-6 on the walk out of the falls, as each shadow spider attack halves them (which alone cannot take the last point). The points held in all three runs; one later run had none left there, a fight at the tombstone having been waited out with the prayer unflicked (fixed: those uses hand the fight on). At 0 the walk out goes unprotected.
- Part 1 of `ironman.ts` runs it: tutorial, the opening, `fly-85` (Fishing 1 to 85, in place of tools-food), then `mithril-scimitar`, the weapon the old legs gave (1,040 gp, beside the bank `fly-85` ends at). Defence stays 1 until Slayer, so no leg buys or needs armour; that Priest in Peril, Merlin's Crystal and the Wilderness laps are survived that way is not yet shown by a run.

## Yews and glass

Crafting and Fletching are: entrana-glass, yew-kit, fletch-arrows (Fletching 1-70 on arrows, `learnings/fletching.md`), yew-alch-ironman, then knight-coins at the start of part 5. 64.7 XP a tick for glass (measured) puts Crafting 80 to 99 at about 9,350 ticks, about 10,250 with its errand, against 12,833 spinning on today's code (c5time5 replay): glass still wins by about 2,600. Neither method sells anything, so coins do not change it: the strings spinning makes are surplus to the 619 that crafting80 banks. Yews to Fletching 99 (230 Yew longbows) took 9,135 ticks on c5time5 (799 of them on a pack fault since fixed), 362k Magic XP and 17.4 coins a tick net of the Nature rune; 60 more bows took 2,830 (47.2 a bow, 16.1 coins a tick). The route makes 300.

Coins (`test/routes-ironman-ledger.test.ts` holds the sum): the legs after the yews spend about 343k (Dragon dagger 30k, pickaxe 32k, Magic Guild runes 166k, Runecraft 115k to 180k), the yews leave about 256k held, and knights make up the rest to 390k. Law runes are one price curve (40 coins and 1% of base more for each sold, 1,000 in stock, one back in 300 ticks): the route buys about 1,000 (400 at part 6, up to 100 before Slayer, about 525 to 675 for Runecraft, where the store is still about 150 short). Yews pay more a tick than knights (11.5), but Nature runes bound them: the Guild store holds 1,000, restocks one in 300 ticks and part 6 buys about 875. The yews' Magic XP saves part 6 only about 35 casts, since Smithing sets the ore count.

The chop: an Adamant axe succeeds 38/256 a 4-tick roll at 99, so 27 ticks a log (measured 28.3 with walking and all-down waits), not 20 (that is `tick3`, the 3-tick beat). The next tree is already clicked on the tick the last one falls.

Measured on a worker from scenario saves (conductor4w7, 200 ms tick-end): the axe and nature errand (`yew-kit`, from
Port Sarim, with a smoke-only step through the locked castle door) 820 ticks; `fletch-70` from Fletching 69 241; the
yews' end from Fletching 98, 3,857 ticks for 88 bows (43.8 a bow); `entrana-buckets` 416; from a Crafting 80 state
370 ticks to the pipe, then 3,709 ticks for 261,000 Crafting XP (70 XP a tick). The glass end at 98 has not been run.

## Tried or priced, and not taken

- **Quest lumps skipped**: Digsite: Mining 382.5k is wasted under RC + ore; Herblore 50k is worth about 4.5k ticks against about 5k of quest. Shades of Mort'ton: Herblore 58k + Crafting 50k, about −3k net, no plan; the next option if R needs it. Observatory: +56k Crafting but needs planks, bronze bar and molten glass; about +0.8k net. Troll Romance: Agility 200k after Troll Stronghold; about a wash, but it is the hedge if the Wilderness course is unsafe. Temple of Ikov, Sea Slug, Fremennik Trials, Tai Bwo Wannai Trio: washes. Watchtower: Magic is cheap. Monkey Madness: melee is free from Slayer. Hero's Quest: the partner items are allowed (`Ironman.ts:25-40`) but it needs 55 QP. Legends: 107 QP.
- **Cannon for Slayer** (measured on worker c5lag, 400 ms ticks, one run an arm, 2026-12-23; scripts at commit `8015be623`,
  branch `cannon-case`): does not pay at 17, 30 or 60 coins a tick. No shop stocks steel bars or coal: a coal is 10.2
  ticks to mine, a bar casts in 10 ticks for 4 balls, so a ball is about 8.9 ticks and takes off 10.2 to 11.0 HP, which melee
  does in about 6. On hellhounds it adds 16.2 to 19.1 XP a tick for 85 balls in 2,000 ticks; alone from out of reach 24.7 XP
  a tick at about 9,800 balls (87,000 ticks of making them). With the block's saving of 8,400 ticks and 1,900 for the quest,
  750k coins leave it 12,000 to 57,000 ticks behind. In single-way combat a player hit in the last 8 ticks has it shoot the
  attacker only; it holds 30 balls, stands 2,498 ticks, and Turoths and kurasks take no damage from it.
- **Fire altar trips by Ring of dueling**: in the table's notes above.
- **Lunar spells, the Abyss, pouches, combination runes**: not in this revision (`wiki/skills/runecraft.md`).
- **Ranged Slayer from safespots**: needs about 2,800 lost arrows of adamant or better.
- **Ranged 40-99 on Slayer's spare damage, no ghast leg** (paper, 2026-12-23): 0 to 700 ticks slower, and Hitpoints stay near 68
  where `goutweed-potions` needs 85.
- **Shade pyres in place of the ghasts and the Firemaking leg** (paper, 2026-12-23): 1,000 ticks slower on base figures, 400 faster
  on generous ones; 16-17 Prayer XP a tick against the Bone Yard's 29.
- **Edgeville druids on the real server**: they are in the Wilderness.
