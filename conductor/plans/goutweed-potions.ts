// Herblore to 99 on goutweed herbs, for an Iron Man: steal goutweed, swap it at Sanfew for herbs, clean them on the way to
// the Falador West bank, and brew each into the best potion the level allows. The secondaries are gathered or bought: Snape
// grass (Prayer 38, Fishing 50) at the two spawns west of the Crafting Guild or the one inside, Blue dragon scales (Weapon poison 60, Antifire
// 69) in Taverley Dungeon, ground on the walks, and from default shop stock Vials of water (Aemad, East Ardougne),
// Chocolate (Energy potion, harralander: the Tree Gnome Stronghold grocers) and Eye of newt (Jatix). Wine of zamorak
// (Ranging potion, dwarf weed) is taken with Telekinetic Grab at the Chaos Temple north of Falador. Without Plague City
// the Vials are empty ones from Jatix filled at the Taverley fountain and Chocolate dust is only used when banked. White
// berries (Super defence, cadantine) are picked at the two spawns in Wilderness level 37, in one trip near the end.
// Limpwurt roots (tarromin) and Unicorn horn dust (marrentill) are only used when banked: Slayer drops them. The Tarromin
// left makes Serum 207 with banked Ashes (fires of plans/fm-wc-99.ts, Slayer's demons) once the diary is read
// (plans/serum-diary.ts); after the first serum the Diary goes to the Varrock Apothecary for 8,375 XP.
// When others have emptied a shelf the next source is asked, each once a run (`vialsFrom`, `newtsFrom`; the shops in
// lib/shelves.ts); the plan ends `shelf-short` only with every one bare. The Vials of brewed potions go round again.
// The next leg is chosen from what the bank, the pack and the position
// show, so a restart carries on. Water runes are topped up at Betty's in Port Sarim; Law and Fire runes are not bought, so
// short of them the plan ends at the bank and says so. Marrentill and tarromin past those stay banked.
//
// Needs: Eadgar's Ruse done, Magic 61, Hitpoints 85, Defence 85, Prayer 37 (Protect from Magic stands in
// for the anti-dragon shield, flicked so it costs none), and banked: a worn or banked Staff of air, a Dusty key, Law,
// Water, Fire and Coins (about 5,000 for the Vials of the whole way), and fish healing 10 or more (lib/food.ts), strongest taken first.
//
// Trip sizes (ticks of the 200 ms local stack; conductor/docs/route-joint.md, Live results).
// Measured 2026-12-23: a Vial of water from Aemad 2.2 ticks, a chocolate walk about 260 for up to 23, a wine about 53
// after a 75-tick walk out, Falador Teleport back from Sanfew about 20 ticks to the bank against 73 walking.
// Measured: goutweed 40.7 ticks a herb; a Snape grass trip 644-653 ticks for 28 grass (125 out, 113 back, 31 a respawn
// wave of 2); a scale trip 480-482 ticks for 22 scales with the shield (289 in, 152 gathering) and, without it, 20 scales
// in 152 with HP 99 -> 73; brewing 4 ticks a potion; a filled empty Vial about 14.
// Modelled: the trip triggers. A grass trip costs about 238 ticks of walking plus 15.5 a grass, a scale trip about 330
// plus 7 a scale, and a herb brewed instead of a new one stolen is worth 80-150 ticks, so both pay from a handful;
// waiting for GRASS_TRIP (27) and SCALE_TRIP (22) leaves herbs banked but spends the walk once. Near level 99, when the
// banked herbs could reach it, any shortfall sends the trip. Law runes: 4 a storeroom trip (Trollheim 2, two Falador
// Teleports), 1 a scale trip, 3 an Ardougne trip, 1 a wine and 1 home from the temple.
// Measured 2026-12-23 (conductor4w1's save): the berry trip walks, no runes carried. Falador West to the spawns about 320
// ticks (the walk rounds a wall, up to z 3865, Wilderness level 44), 20 berries in 127, out to Edgeville 225, then about 100
// back to the bank; no damage taken (the Red dragon never came). It carries food alone and wears the Staff of air alone (a
// death leaves the three most valuable things, so the staff too): whatever else is worn is banked first, and the armour is
// put back on for the next trolls. In recordings at Defence 99 (2026-12-22) a crossing past them cost 1.1 HP in armour (84
// crossings, largest hit 12) and 4 without (7 crossings, largest 10); a Troll General, who hits up to 38, hit in none.
// A cadantine brewed instead of herbs stolen is worth about 170 ticks, so a trip pays from about 5. The run ends on the Wilderness's south edge, where `berries-out` takes it on to Edgeville.
//
// Snape grass among players (2026-12-23, instance 8): every blade has one taker, and beside two pickers the bot got 4 in
// 2,134 ticks. So a trip leaves once a blade takes longer than it saves (`bladeTicks`), a trip after a poor one goes on to
// the blade inside the Crafting Guild (28 in 1,077 ticks alone, the walk included), and after POOR_TRIPS poor ones the
// leaves that lack grass stay banked and count for nothing: the goutweed goes on until the others reach 99.
//
// Stop it with a plan stop (--until, operator stop): a scales run stopped in the dragon room teleports out first. A
// killed process (SIGINT, SIGTERM, SIGHUP) runs no cleanup: after a kill, restart the plan at once.
import { bankAt, cast, flee, locOp, talkTo, topUp, upTo, walk, wear } from '@conductor/plans/lib/phases';
import { definePlan, phase, type Phase, type PlanView } from '@conductor/lib/plan';
import { FISH, fishForHp, packFish, takeFish } from '@conductor/lib/food';
import { banked, DIARY, owned, GOUTWEED_FOOD_NEED, GOUTWEED_MIN_HEAL } from '@conductor/plans/lib/ironman';
import { place } from '@conductor/lib/places';
import { exactName } from '@conductor/lib/util';
import { px } from '@conductor/plans/lib/view';
import { healsAfterDeath, toHeal } from '@conductor/plans/lib/after-death';
import * as shelves from '@conductor/plans/lib/shelves';
import { bareLines, isBare, missedLines } from '@conductor/plans/lib/shelves';
import goutweedPlan from '@conductor/plans/goutweed';
import bank from '@conductor/tasks/bank';
import boneRoute from '@conductor/tasks/bone-route';
import eat from '@conductor/tasks/eat';
import fill from '@conductor/tasks/fill';
import herblore, { cleaning, emptying, grinding, potionName } from '@conductor/tasks/herblore';
import interact from '@conductor/tasks/interact';
import items from '@conductor/tasks/items';
import pickup from '@conductor/tasks/pickup';
import { canTeleport } from '@conductor/plans/lib/out-of-dungeon';
import { ITEM_SPAWNS } from '@conductor/lib/item-spawns';
import prayer from '@conductor/tasks/prayer';
import shop from '@conductor/tasks/shop';
import wait from '@conductor/tasks/wait';
import {
    ARDOUGNE_BANK,
    BANK,
    BERRY_EXIT,
    BERRY_ROUTE,
    DRAGONS,
    FALADOR_FOUNTAIN,
    FOUNTAIN,
    FUNCH,
    GUILD_SPAWN,
    HUDO,
    SANFEW,
    SNAPE_SPAWNS,
    THESSALIA,
    WINE_SPAWN,
    atJatix,
    atWildEdge,
    below,
    home,
    inDungeon,
    inMorytania,
    inVarrock,
    west,
    wild,
} from '@conductor/plans/lib/goutweed-places';
import {
    BATCH,
    BREWED,
    MIN_COINS,
    NEWT_PRICE,
    NO_ARDOUGNE,
    NO_POUR,
    NO_POURS,
    DOSED,
    EITHER_RAZMIRE,
    NO_RAZMIRE,
    RAZMIRE_COINS,
    RAZMIRE_MISS,
    RAZMIRE_TRIES,
    atRazmire,
    ofTrip,
    razmireCured,
    razmireMisses,
    razmireServes,
    razmireUp,
    POURED,
    WATER_LOW,
    WATER_PRICE,
    aemadBare,
    aemadMiss,
    canGoWest,
    dry,
    newtsFrom,
    newtsToBuy,
    noPestle,
    ownVials,
    pourable,
    vials,
    vialsHad,
    vialsWanted,
    waterLow,
} from '@conductor/plans/lib/goutweed-shops';
import {
    CHOCOLATE_BAR,
    NO_BERRIES,
    NO_TRADE,
    POOR,
    POOR_LATE,
    POOR_TRIPS,
    POTIONS,
    RAW_SCALE,
    SECONDARY,
    type Secondary,
    UNF,
    WINE,
    able,
    bankedUnf,
    batchGroup,
    brewable,
    chocolateDue,
    cleanableIds,
    deficit,
    finishing,
    herbLevel,
    newtsLack,
    nextBatch,
    potions,
    tradeDue,
    unfId,
    unlocked,
    vialsDue,
    vialsFrom,
    vialsLack,
    vialsNeeded,
    vialsShort,
    xpInHand,
} from '@conductor/plans/lib/goutweed-brewing';
import {
    APRON,
    APRON_PRICE,
    BERRY_HP,
    EAT_TO,
    NOT_STAFF,
    NO_GUILD,
    OUTRACED,
    PRAYER,
    SCALE_HP,
    SCALE_TRIP,
    SPARE_LAW,
    SPARE_WATER,
    STAFF,
    TRIP_HP,
    apronDue,
    apronOn,
    apronTrip,
    armourOff,
    atRest,
    berriesDue,
    berriesToHold,
    berryTripNext,
    bettyNewts,
    canCastVarrock,
    cargo,
    chocolateHeld,
    choosing,
    countPoor,
    grassDue,
    grassRoom,
    guildNext,
    guildOpen,
    hpFrac,
    jatixDue,
    kitted,
    missing,
    noLaws,
    onGrass,
    onGuild,
    onWine,
    overdressed,
    pickGrass,
    prayerDue,
    prayerOn,
    scaleDone,
    scaleDue,
    shelfShort,
    stuckWithout,
    unsafe,
    wineDue,
} from '@conductor/plans/lib/goutweed-trips';

const WATER_BUY = 70;
const RUNE_COINS = 1000;
const ARDOUGNE_COINS = 5000;
/** Vials and newts bought a visit, with Coins and (when bought) a Pestle and mortar beside them. */
const BUY_SLOTS = 26;
const COINS = 500;
/**
 * A visit that brings fewer than this of an item is no use: the next batch would send the bot straight back. With coins
 * for fewer it takes those.
 */
const batchLacks = (v: PlanView, needed: number, had: number) =>
    Math.max(1, Math.min(needed - had, Math.floor(v.inv('Coins') / NEWT_PRICE)));
const carried = [...cleaning(), ...grinding()];

const batch = (s: Secondary) =>
    phase(
        bank,
        (v: PlanView) => {
            const names = unlocked(v, s);
            const noVial = dry(v);
            // No more than the secondary finishes: the rest would be mixed and banked unfinished.
            // Nor than the Vials there are, once every source is bare: without one only what is mixed already.
            const vialled = banked(v, 'Vial of water') + bankedUnf(v, s);
            const count = Math.max(1, Math.min(BATCH, potions(v, s), vialled > 0 ? vialled : BATCH));
            const fillTo = { items: [UNF, ...names.map(p => p.leaf)], count };
            return {
                area: BANK,
                depositAllExcept: [],
                withdraw: [
                    ...(bankedUnf(v, s) > 0 ? [{ item: UNF, ids: names.map(unfId), count, upTo: true, fillTo }] : []),
                    ...(noVial ? [] : names.map(p => ({ item: p.leaf, count, upTo: true, fillTo }))),
                    { item: 'Vial of water', count, upTo: true },
                    { item: SECONDARY[s], count, upTo: true },
                ],
            };
        },
        {
            name: `batch-${s}`,
            when: v => choosing(v) && !vialsDue(v) && batchGroup(v) === s,
            counts: (r, v) =>
                r.status === 'done' && bankedUnf(v, s) > 0 && (r.inventoryDelta[UNF] ?? 0) <= 0
                    ? [`unf-none-${s}`]
                    : [],
        },
    );

/** The best armour in the pack for a bare slot. */
const nextPiece = (v: PlanView) => [exactName(missing(v, piece => v.inv(piece))[0]!).source];

/** A goutweed plan phase, with `when` narrowed. */
const trip = (name: string, when?: (v: PlanView, base: boolean) => boolean): Phase => {
    const p = goutweedPlan.phases.find(x => x.name === name)!;
    const base = p.when;
    return when ? { ...p, when: v => when(v, base?.(v) ?? true) } : p;
};

export default definePlan({
    name: 'goutweed-potions',
    description:
        "Herblore to 99, Iron Man: goutweed herbs from the Troll Stronghold, cleaned and brewed into the best potion the level allows, with Snape grass, Blue dragon scales, Wine of zamorak and Wilderness White berries gathered and Vials, Chocolate and Eye of newt bought. Until Slayer is 99 (and short of Herblore 99) 16 Kwuarm stay banked for the Slayer block's Super strength.",
    until: v => v.level('Herblore') >= 99,
    deadEnds: { 'shelf-short': shelfShort, 'no-laws': noLaws },
    keptCounts: [POOR, POOR_LATE, shelves.RAZMIRE_CURED],
    // Trips for grass pay no XP, and two that bring as many blades end alike: what they add shows in the bank and the counts.
    // Nor does a source of Vials found bare, or one that gave some.
    progress: v =>
        [
            xpInHand(v),
            v.bank(SECONDARY.snape) ?? '',
            v.count(POOR),
            v.count(POOR_LATE),
            // a talk that woke him pays nothing, and another player undoes it: the misses end the visit, not the plan
            razmireMisses(v),
            v.bank('Vial of water') ?? '',
            vialsShort(v) ? vialsFrom(v) : '',
            newtsFrom(v)?.npc,
        ].join('|'),
    // The fish of a trip stay: `bankNeeds`.
    healAtBank: healsAfterDeath([]),
    // A poor trip with the way to the Guild, where a phase failed: up to six phases that change none of it.
    maxIdlePhases: 6,
    requires: {
        ...goutweedPlan.requires,
        'Prayer 37': v => v.level('Prayer') >= 37,
        'Law runes for the trips (3 held or banked; none sold on the way, buy with plan guild-laws-herblore)': v =>
            !noLaws(v),
        'Fire runes for Trollheim Teleport (2 held or banked)': v => !stuckWithout(v) || owned(v, 'Fire rune') >= 2,
        'Water runes, or Coins to buy them': v =>
            !stuckWithout(v) || owned(v, 'Water rune') > 0 || owned(v, 'Coins') >= WATER_PRICE,
        // the herbs up to 99 and what they are brewed with come first, and bring nearer what the leg is for
        'Coins for Vials and Eye of newt': v =>
            owned(v, 'Coins') >= MIN_COINS ||
            !(choosing(v) && vialsLack(v) && !vialsFrom(v)) ||
            !finishing(v) ||
            scaleDue(v) ||
            grassDue(v),
    },
    phases: [
        toHeal,
        // Early, so that a restart in the Wilderness walks out whatever else is due (every other task is refused there).
        phase(
            boneRoute,
            (v: PlanView) => ({
                route: BERRY_ROUTE,
                leaveTo: { x: BERRY_EXIT.x, z: BERRY_EXIT.z },
                count: berriesToHold(v),
                protect: PRAYER,
                // out there already, what is worn is no reason to refuse the run that walks out
                atRisk: [...(wild(v) ? v.state.equipment.map(i => i.name) : [STAFF]), 'Law rune'],
            }),
            {
                name: 'berries',
                when: v => wild(v) || (home(v) && v.lastDone('berry-kit')),
                obtains: [SECONDARY.berries],
                // attacked by a player or driven out: it has walked out, so the kit is taken again
                counts: r =>
                    r.status === 'done' || (r.inventoryDelta[SECONDARY.berries] ?? 0) > 0 ? [] : ['no-berries'],
                onFail: 'continue',
                // over NO_BERRIES, so the run does without before the plan's own limit ends it
                maxFails: NO_BERRIES + 1,
                settle: false,
            },
        ),
        walk('berries-out', BERRY_EXIT, atWildEdge, { onFail: 'retry' }, { tolerance: 3 }),
        // Out of the dragon room on a restart there, or when the scales run's own teleport (`leaveBy`) failed: with
        // Protect from Magic still on, the prayer goes off once outside.
        cast(
            'leave-dragons',
            'falador',
            v => inDungeon(v) && (scaleDone(v) || v.lastDone('scales') || v.lastFailed('scales')),
            { onFail: 'retry', maxFails: 5, settle: false },
        ),
        phase(prayer, { off: [PRAYER] }, { name: 'prayer-off', when: v => prayerOn(v) && !inDungeon(v) }),
        // West: Aemad's Vials round the South bank, then the gnome grocers, then Falador Teleport home.
        bankAt(
            'ardougne-bank',
            ARDOUGNE_BANK,
            { keep: ['Law rune', 'Water rune', 'Coins', 'Pestle and mortar'] },
            v => west(v) && vials(v) > 0 && (v.full || vialsWanted(v) <= 0 || v.lastFailed('aemad')),
        ),
        phase(
            shop,
            (v: PlanView) => ({
                npc: 'Aemad',
                at: shelves.AEMAD.at,
                buy: [
                    {
                        item: 'Vial of water',
                        count: Math.max(1, Math.min(v.free, vialsWanted(v))),
                        minCount: 1,
                        maxUnitPrice: shelves.AEMAD.sells['Vial of water'],
                    },
                ],
                // the next source is quicker than what comes back
                patience: 0,
            }),
            {
                name: 'aemad',
                // px: the gnome side of `west` has no business walking back for Vials
                // a seen bank: an unseen one reads as holding no Vials
                when: v =>
                    west(v) &&
                    px(v) >= 2550 &&
                    v.bank('Coins') !== undefined &&
                    v.inv('Coins') >= MIN_COINS &&
                    vialsWanted(v) > 0 &&
                    !v.full &&
                    !aemadBare(v) &&
                    !v.lastFailed('aemad'),
                counts: aemadMiss,
                obtains: ['Vial of water'],
                onFail: 'continue',
                // over NO_ARDOUGNE, so the run does without before the plan's own limit ends it
                maxFails: NO_ARDOUGNE + 1,
            },
        ),
        walk(
            'to-gnomes',
            HUDO,
            v =>
                west(v) &&
                chocolateDue(v) &&
                chocolateHeld(v) === 0 &&
                (v.lastDone('to-ardougne', 'ardougne-bank') || v.lastFailed('to-gnomes', 'aemad')),
            { onFail: 'retry', maxFails: 3 },
            { tolerance: 3 },
        ),
        phase(
            shop,
            {
                npc: 'Hudo',
                buy: [
                    { item: CHOCOLATE_BAR, count: 8, minCount: 1, maxUnitPrice: 20 },
                    { item: SECONDARY.chocolate, count: 5, minCount: 1, maxUnitPrice: 8 },
                ],
            },
            {
                name: 'hudo',
                when: v => west(v) && v.lastDone('to-gnomes'),
                obtains: [CHOCOLATE_BAR, SECONDARY.chocolate],
                onFail: 'continue',
            },
        ),
        walk(
            'to-funch',
            FUNCH,
            v => west(v) && (v.lastDone('hudo') || v.lastFailed('hudo')),
            { onFail: 'continue' },
            { tolerance: 3 },
        ),
        phase(
            shop,
            {
                npc: 'Heckel Funch',
                buy: [
                    { item: CHOCOLATE_BAR, count: 5, minCount: 1, maxUnitPrice: 20 },
                    { item: SECONDARY.chocolate, count: 5, minCount: 1, maxUnitPrice: 8 },
                ],
            },
            { name: 'funch', when: v => west(v) && v.lastDone('to-funch'), onFail: 'continue' },
        ),
        cast('from-west', 'falador', v => west(v) && canTeleport(v), { onFail: 'retry', maxFails: 3 }),
        // Another leg ended here, with the runes banked.
        walk('walk-from-west', BANK, west, { onFail: 'retry', maxFails: 3 }, { tolerance: 3 }),
        phase(
            pickup,
            (v: PlanView) => ({
                area: DRAGONS,
                items: [
                    {
                        item: RAW_SCALE,
                        tiles: ITEM_SPAWNS['Blue dragon scale'],
                        count: Math.min(SCALE_TRIP, v.inv(RAW_SCALE) + v.free),
                    },
                ],
                ignoreAttackers: true,
                leaveAtOnce: true,
                leaveBy: 'falador' as const,
                protect: PRAYER,
            }),
            {
                name: 'scales',
                when: v => (inDungeon(v) && !scaleDone(v)) || (!below(v) && kitted(v)),
                until: unsafe,
                obtains: [RAW_SCALE],
                // Not 'continue': that skips this phase at the next choice, when outside the dungeon no other may apply.
                onFail: 'retry',
                maxFails: 3,
                settle: false,
            },
        ),
        // The goutweed trip (plans/goutweed.ts).
        trip('leave'),
        trip('steal'),
        trip('exchange'),
        // Falador Teleport back from Sanfew: about 20 ticks to the bank against 73 walking round by the Taverley gate.
        cast(
            'exchange-home',
            'falador',
            v =>
                v.lastDone('exchange') &&
                v.within(SANFEW) &&
                owned(v, 'Law rune') >= SPARE_LAW &&
                owned(v, 'Water rune') >= SPARE_WATER &&
                v.inv('Water rune') > 0 &&
                v.inv('Law rune') > 0 &&
                v.inv('Goutweed') === 0,
            { onFail: 'continue' },
        ),
        trip('walk-in'),
        trip('staff'),
        // Before `stash`, which would bank it again.
        wear(
            'rearm',
            nextPiece,
            v => home(v) && v.lastDone('rearm-kit', 'rearm') && missing(v, piece => v.inv(piece)).length > 0,
            { counts: r => (r.status === 'done' ? [] : ['no-armour']), onFail: 'continue' },
        ),
        phase(
            eat,
            // the weakest held first: the strong ones stay for the walks
            v => ({ food: FISH.findLast(f => v.inv(f) > 0)!, to: EAT_TO }),
            { name: 'eat', when: v => home(v) && hpFrac(v) < TRIP_HP && packFish(v, FISH) > 0 },
        ),
        phase(
            herblore,
            (v: PlanView) => ({
                mode: 'all' as const,
                pairs: POTIONS.filter(p => able(v, p)).map(p => ({
                    unf: p.herb,
                    secondary: SECONDARY[p.secondary],
                })),
            }),
            { name: 'brew', when: v => !below(v) && brewable(v), onFail: 'continue' },
        ),
        phase(
            shop,
            (v: PlanView) => {
                const pestle = noPestle(v) && herbLevel(v) >= 26 ? 1 : 0;
                // a restart at the counter holds what the last visit brought
                const room = Math.min(BUY_SLOTS, v.free) - pestle;
                const newts = Math.min(room, newtsToBuy(v, room));
                const empties = isBare(v, shelves.JATIX, 'Vial') ? 0 : room - newts;
                return {
                    npc: shelves.JATIX.npc,
                    at: shelves.JATIX.at,
                    buy: [
                        ...(pestle ? [{ item: 'Pestle and mortar', count: 1, maxUnitPrice: 8 }] : []),
                        ...(newts > 0
                            ? [
                                  {
                                      item: 'Eye of newt',
                                      count: newts,
                                      minCount: Math.min(
                                          newts,
                                          newtsLack(v) ? batchLacks(v, nextBatch(v)!.n, owned(v, 'Eye of newt')) : 0,
                                      ),
                                  },
                              ]
                            : []),
                        ...(empties > 0
                            ? [
                                  {
                                      item: 'Vial',
                                      count: empties,
                                      minCount: Math.min(
                                          empties,
                                          vialsLack(v) && vialsFrom(v) === 'jatix'
                                              ? batchLacks(v, vialsNeeded(v), vialsHad(v))
                                              : 0,
                                      ),
                                      maxUnitPrice: shelves.JATIX.sells.Vial,
                                  },
                              ]
                            : []),
                    ],
                };
            },
            {
                name: 'buy',
                // a restart at the counter asks again before anything else
                when: v =>
                    home(v) &&
                    (v.lastDone('vial-kit') ||
                        (atJatix(v) &&
                            v.last === null &&
                            v.bank('Coins') !== undefined &&
                            jatixDue(v) &&
                            v.inv('Coins') >= MIN_COINS &&
                            v.free > 1)),
                obtains: ['Pestle and mortar', 'Eye of newt', 'Vial'],
                counts: (r, v) => [
                    ...bareLines(r),
                    ...missedLines(r, shelves.JATIX, [
                        ...(newtsLack(v) ? ['Eye of newt'] : []),
                        ...(vialsLack(v) && vialsFrom(v) === 'jatix' ? ['Vial'] : []),
                    ]),
                ],
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        // The bot's own potions, with what empty Vials it has, poured out on the way to the fountain and on it, and filled there.
        phase(
            fill,
            { container: 'Vial', area: FALADOR_FOUNTAIN },
            {
                name: 'pour',
                carry: emptying(POURED),
                when: v => home(v) && v.lastDone('pour-kit') && BREWED.some(p => v.inv(p) > 0),
                obtains: ['Vial of water'],
                counts: r => (r.status === 'done' && BREWED.some(p => (r.inventoryDelta[p] ?? 0) < 0) ? [] : [NO_POUR]),
                onFail: 'continue',
            },
        ),
        phase(
            fill,
            // a restart with a load half filled stands by the other one
            v => ({ container: 'Vial' as const, area: px(v) > 2920 ? FALADOR_FOUNTAIN : FOUNTAIN }),
            // not beside Razmire, whose last dose leaves an empty one
            { name: 'fill', when: v => home(v) && !inMorytania(v) && v.inv('Vial') > 0 },
        ),
        phase(pickup, (v: PlanView) => pickGrass(v, SNAPE_SPAWNS, grassRoom(v, !finishing(v))), {
            name: 'grass',
            when: onGrass,
            obtains: [SECONDARY.snape],
            // with the apron along the trip is not over yet, unless it failed
            counts: (r, v) =>
                r.status === 'done' && (apronOn(v) || v.inv(APRON) > 0) && guildOpen(v) ? [] : countPoor(r, v),
            onFail: 'continue',
            // over POOR_TRIPS, so the run does without before the plan's own limit ends it
            maxFails: POOR_TRIPS + 1,
        }),
        // On to the Guild: the body armour comes off for the apron and lies in its slot of the pack until the way back.
        wear('guild-wear', [`^${APRON}$`], v => guildNext(v) && !apronOn(v), {
            counts: r => (r.status === 'done' ? [] : [NO_GUILD]),
            onFail: 'continue',
        }),
        phase(pickup, (v: PlanView) => pickGrass(v, GUILD_SPAWN, grassRoom(v, v.bank('Coins') === undefined)), {
            name: 'guild-grass',
            when: onGuild,
            obtains: [SECONDARY.snape],
            counts: (r, v) => [...countPoor(r, v), ...(r.status === 'done' ? [] : [NO_GUILD])],
            onFail: 'continue',
        }),
        wear(
            'apron-off',
            nextPiece,
            v => home(v) && apronOn(v) && missing(v, piece => v.inv(piece)).length > 0 && !v.lastFailed('apron-off'),
            { onFail: 'continue' },
        ),
        // The apron: to Varrock by teleport where the runes are spare, else on foot; `diary-home` or `stash` comes back.
        cast(
            'to-thessalia',
            'varrock',
            v =>
                home(v) &&
                v.lastDone('apron-kit') &&
                v.inv(APRON) === 0 &&
                v.inv('Law rune') >= 2 &&
                v.inv('Water rune') >= 1 &&
                v.inv('Fire rune') >= 1,
            { onFail: 'continue' },
        ),
        phase(
            shop,
            {
                npc: 'Thessalia',
                at: THESSALIA,
                buy: [{ item: APRON, count: 1, maxUnitPrice: APRON_PRICE }],
                patience: 100,
            },
            {
                name: 'apron',
                when: v =>
                    home(v) &&
                    v.inv(APRON) === 0 &&
                    v.inv('Coins') >= APRON_PRICE &&
                    (v.lastDone('apron-kit', 'to-thessalia') || v.lastFailed('to-thessalia')),
                counts: r => ((r.inventoryDelta[APRON] ?? 0) > 0 ? [] : [NO_GUILD]),
                obtains: [APRON],
                onFail: 'continue',
            },
        ),
        phase(
            pickup,
            (v: PlanView) => {
                // A Law rune a grab, and one kept for the way home.
                const casts = Math.max(1, Math.min(v.free, deficit(v, 'wine'), v.inv('Law rune') - 1));
                return {
                    area: { ...WINE_SPAWN, radius: 4 },
                    items: [{ item: WINE, tiles: [WINE_SPAWN], count: v.inv(WINE) + casts }],
                    telegrab: true,
                    ignoreAttackers: true,
                    leaveBy: 'falador' as const,
                };
            },
            {
                name: 'wine',
                when: onWine,
                obtains: [WINE],
                counts: r => (r.code === 'outraced' ? [OUTRACED] : []),
                onFail: 'retry',
                maxFails: 3,
            },
        ),
        // Razmire's Vials: Varrock Teleport, the walk by Canifis (349 ticks), Falador Teleport home. A restart on the way goes home
        // for a new kit: from Morytania the route casts or walks out before the leg.
        phase(
            shop,
            (v: PlanView) => ({
                npc: shelves.RAZMIRE.npc,
                at: shelves.RAZMIRE.at,
                trade: shelves.RAZMIRE.trade!,
                buy: [
                    {
                        item: 'Vial of water',
                        // a bank not seen since a restart: as many as go in
                        count: Math.max(1, v.bank('Coins') === undefined ? v.free : Math.min(v.free, vialsWanted(v))),
                        minCount: 1,
                        maxUnitPrice: shelves.RAZMIRE.sells['Vial of water'],
                    },
                ],
                patience: 0,
            }),
            {
                name: 'razmire',
                // one more: the last talk, a try itself, may be the one that woke him
                when: v => atRazmire(v, RAZMIRE_TRIES + 1) && razmireServes(v) && razmireUp(v),
                obtains: ['Vial of water'],
                counts: (r, v) => [
                    ...bareLines(r),
                    ...(r.status === 'done' ? [] : [ofTrip(v, RAZMIRE_MISS)]),
                    // his answer to the dose before this
                    ...(v.said(/already used the permanent serum on me/i, 30) ? [shelves.RAZMIRE_CURED] : []),
                ],
                onFail: 'retry',
                maxFails: RAZMIRE_TRIES + 1,
            },
        ),
        // However he looks: it is this account's own dose that he trades for.
        phase(
            interact,
            {
                target: 'npc',
                name: EITHER_RAZMIRE,
                at: { ...shelves.RAZMIRE.at, tolerance: 3 },
                use: { item: '^Serum 207 \\(' },
                choices: ['^Ok,? thanks'],
            },
            {
                name: 'razmire-dose',
                when: v => atRazmire(v) && !razmireServes(v) && shelves.SERUM_207.some(s => v.inv(s) > 0),
                // cut off after the dose went in, he is cured all the same
                counts: (r, v) => [
                    ...(r.status === 'done' || shelves.doseGiven(r, 'Serum 207') ? [ofTrip(v, DOSED)] : []),
                    ...(r.status === 'done' ? [] : [ofTrip(v, RAZMIRE_MISS)]),
                ],
                onFail: 'retry',
                maxFails: RAZMIRE_TRIES + 1,
            },
        ),
        // Cured, he still walks about as Afflicted, and is himself for 200 ticks once talked to.
        talkTo(
            'razmire-wake',
            { npc: EITHER_RAZMIRE, at: { ...shelves.RAZMIRE.at, tolerance: 3 } },
            v => atRazmire(v) && razmireServes(v) && !razmireUp(v),
            {
                // counted done or not, so that players who go on turning him end the visit
                counts: (_, v) => [ofTrip(v, RAZMIRE_MISS)],
                onFail: 'retry',
                maxFails: RAZMIRE_TRIES + 1,
            },
            { choices: ['^Ok,? thanks'] },
        ),
        flee(
            'to-razmire',
            shelves.RAZMIRE.at,
            v =>
                v.count(NO_RAZMIRE) === 0 &&
                vials(v) === 0 &&
                v.inv('Coins') >= MIN_COINS &&
                inVarrock(v) &&
                v.lastDone('razmire-cast'),
            { counts: r => (r.status === 'done' ? [] : [NO_RAZMIRE]), onFail: 'continue' },
            { tolerance: 3, met: ['quest:druidspirit>=1', 'quest:priestperil>=61'] },
        ),
        cast('razmire-cast', 'varrock', v => home(v) && !wild(v) && v.lastDone('razmire-kit'), {
            counts: r => (r.status === 'done' ? [] : [NO_RAZMIRE]),
            onFail: 'continue',
        }),
        // Short of the runes, or when the cast failed, `stash` walks home.
        cast('razmire-home', 'falador', v => inMorytania(v) && canTeleport(v), {
            counts: (_, v) => (v.timesDone('to-razmire') > 0 && vials(v) === 0 ? [NO_RAZMIRE] : []),
            onFail: 'continue',
        }),
        // The Diary for the Apothecary's training. Above `stash`, which would bank it again.
        phase(
            interact,
            {
                target: 'npc',
                name: '^Apothecary$',
                at: { x: 3195, z: 3404, tolerance: 3 },
                use: { item: `^${DIARY}$` },
                choices: ["Yes, I'll trade it"],
            },
            {
                name: 'diary-trade',
                when: v => inVarrock(v) && v.inv(DIARY) > 0 && v.count('no-trade') < NO_TRADE,
                counts: r => ((r.inventoryDelta[DIARY] ?? 0) < 0 ? [] : ['no-trade']),
                onFail: 'continue',
                maxFails: NO_TRADE + 1,
            },
        ),
        cast('diary-home', 'falador', v => inVarrock(v) && v.inv('Law rune') > 0 && v.inv('Water rune') > 0, {
            onFail: 'continue',
        }),
        cast('to-varrock', 'varrock', v => home(v) && !wild(v) && v.lastDone('diary-kit') && v.inv(DIARY) > 0, {
            onFail: 'continue',
            counts: r => (r.status === 'done' ? [] : ['no-trade']),
        }),
        // The dead end is asked once the plan stands still.
        phase(wait, { ticks: 1 }, { name: 'shelf-short', when: shelfShort }),
        // Everything gathered, bought, exchanged or brewed goes in, cleaning and grinding on the walk.
        bankAt(
            'stash',
            BANK,
            { keep: ['Law rune', 'Water rune', 'Fire rune', 'Coins'] },
            // Razmire's last dose leaves an empty Vial, which `fill` leaves alone there
            v =>
                (atRest(v) || (inMorytania(v) && v.inv('Vial') > 0)) && (v.bank('Coins') === undefined || cargo(v) > 0),
            { carry: carried },
        ),
        // Water runes run low, or Jatix has no Eyes of newt: Coins from the bank, then Betty.
        bankAt(
            'rune-kit',
            BANK,
            { keep: ['Law rune', 'Water rune', 'Coins'], take: [topUp('Coins', RUNE_COINS)] },
            v =>
                choosing(v) &&
                ((waterLow(v) && owned(v, 'Coins') >= WATER_PRICE) ||
                    (bettyNewts(v) && owned(v, 'Coins') >= MIN_COINS)) &&
                !v.lastDone('rune-kit'),
        ),
        phase(
            shop,
            (v: PlanView) => ({
                npc: shelves.BETTY.npc,
                at: shelves.BETTY.at,
                buy: [
                    ...((waterLow(v) && v.inv('Coins') >= WATER_PRICE) || !bettyNewts(v)
                        ? [{ item: 'Water rune', count: WATER_BUY, minCount: WATER_LOW, maxUnitPrice: WATER_PRICE }]
                        : []),
                    ...(bettyNewts(v)
                        ? [
                              {
                                  item: 'Eye of newt',
                                  // a slot for the runes
                                  count: Math.max(1, Math.min(BUY_SLOTS, v.free - 1)),
                                  minCount: batchLacks(v, nextBatch(v)?.n ?? 1, owned(v, 'Eye of newt')),
                                  maxUnitPrice: NEWT_PRICE,
                              },
                          ]
                        : []),
                ],
            }),
            {
                name: 'runes',
                when: v => home(v) && v.lastDone('rune-kit'),
                obtains: ['Eye of newt'],
                counts: (r, v) => [
                    ...bareLines(r),
                    ...missedLines(r, shelves.BETTY, bettyNewts(v) ? ['Eye of newt'] : []),
                ],
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        bankAt(
            'diary-kit',
            BANK,
            {
                keep: ['Law rune', 'Water rune', 'Fire rune'],
                take: [topUp('Law rune', 2), topUp('Water rune', 1), topUp('Fire rune', 1), upTo(DIARY, 1)],
            },
            v => choosing(v) && tradeDue(v) && !v.lastDone('diary-kit'),
        ),
        // Law and Water for Ardougne Teleport and the way home, Coins, and the pestle for the bars.
        bankAt(
            'ardougne-kit',
            BANK,
            {
                keep: ['Law rune', 'Water rune', 'Coins'],
                take: [
                    topUp('Law rune', 4),
                    topUp('Water rune', 4),
                    topUp('Coins', ARDOUGNE_COINS),
                    upTo('Pestle and mortar', 1),
                ],
            },
            v =>
                choosing(v) &&
                canGoWest(v) &&
                ((vialsLack(v) && vialsFrom(v) === 'aemad') || (!batchGroup(v) && chocolateDue(v))) &&
                !v.lastDone('ardougne-kit'),
        ),
        cast(
            'to-ardougne',
            'ardougne',
            v => atRest(v) && v.lastDone('ardougne-kit') && v.inv('Law rune') >= 3 && v.inv('Water rune') >= 3,
            {
                counts: r => [r.status === 'done' ? 'ardougne-cast' : 'no-ardougne'],
                onFail: 'continue',
                maxFails: NO_ARDOUGNE + 1,
            },
        ),
        // Grimy herbs banked above an earlier level, tried once at each level.
        bankAt(
            'grimy',
            BANK,
            v => ({ keep: [], take: [{ item: 'Herb', ids: cleanableIds(v), count: 28, upTo: true }] }),
            v => choosing(v) && banked(v, 'Herb') > 0 && v.count(`no-grimy-${herbLevel(v)}`) === 0,
            {
                counts: (r, v) =>
                    r.status === 'done' && (r.inventoryDelta.Herb ?? 0) <= 0 ? [`no-grimy-${herbLevel(v)}`] : [],
            },
        ),
        batch('snape'),
        batch('scale'),
        batch('newt'),
        batch('chocolate'),
        batch('berries'),
        batch('roots'),
        batch('ashes'),
        batch('horn'),
        batch('wine'),
        bankAt(
            'vial-kit',
            BANK,
            { keep: [], take: [upTo('Coins', COINS)] },
            v => choosing(v) && jatixDue(v) && !v.lastDone('vial-kit'),
        ),
        bankAt(
            'pour-kit',
            BANK,
            v => {
                const load = Math.min(28, ownVials(v), vialsWanted(v));
                const fillTo = { items: ['Vial', ...BREWED], count: load };
                const poured = v.count(NO_POUR) < NO_POURS ? pourable(v) : [];
                return {
                    keep: [],
                    take: [
                        ...(banked(v, 'Vial') > 0 ? [upTo('Vial', load)] : []),
                        ...poured.map(p => ({ ...upTo(potionName(p.potion), Math.min(load, p.n)), fillTo })),
                    ],
                };
            },
            v => choosing(v) && vialsLack(v) && vialsFrom(v) === 'pour' && !v.lastDone('pour-kit'),
        ),
        bankAt(
            'serum-kit',
            BANK,
            () => ({ keep: [], take: ['Tarromin', 'Vial of water', 'Ashes'].map(item => ({ item, count: 1 })) }),
            v =>
                choosing(v) &&
                vialsLack(v) &&
                vialsFrom(v) === 'razmire' &&
                !shelves.RAZMIRE.serves!(v) &&
                !v.lastDone('serum-kit'),
        ),
        bankAt(
            'razmire-kit',
            BANK,
            v => {
                const serum = razmireCured(v) ? undefined : shelves.SERUM_207.find(s => banked(v, s) > 0);
                return {
                    // a death out there costs what the trip takes, not the stacks
                    keep: [],
                    take: [
                        { item: 'Law rune', count: 2 },
                        { item: 'Water rune', count: 1 },
                        { item: 'Fire rune', count: 1 },
                        upTo('Coins', RAZMIRE_COINS),
                        ...(serum ? [{ item: serum, count: 1 }] : []),
                    ],
                };
            },
            v =>
                choosing(v) &&
                vialsLack(v) &&
                vialsFrom(v) === 'razmire' &&
                shelves.RAZMIRE.serves!(v) &&
                hpFrac(v) >= TRIP_HP &&
                !v.lastDone('razmire-kit'),
        ),
        // Scales and Chocolate bars banked unground: withdrawn, then `stash` grinds them.
        bankAt(
            'grind',
            BANK,
            { keep: [], take: [upTo('Pestle and mortar', 1), upTo(RAW_SCALE, 26), upTo(CHOCOLATE_BAR, 26)] },
            v => choosing(v) && banked(v, RAW_SCALE) + banked(v, CHOCOLATE_BAR) > 0 && !noPestle(v),
        ),
        locOp(
            'recharge',
            '^Altar of Guthix$',
            '^Pray-at$',
            place('altar:druids-circle').at({ tolerance: 2 }),
            prayerDue,
            { onFail: 'retry', maxFails: 3 },
        ),
        bankAt(
            'scale-kit',
            BANK,
            v => ({
                keep: ['Law rune', 'Water rune', 'Dusty key'],
                take: [
                    topUp('Law rune', 1),
                    topUp('Water rune', 1),
                    topUp('Dusty key', 1),
                    topUp('Pestle and mortar', 1),
                    ...takeFish(v, fishForHp(v, SCALE_HP, GOUTWEED_MIN_HEAL), { minHeal: GOUTWEED_MIN_HEAL }),
                ],
            }),
            v => choosing(v) && scaleDue(v) && !kitted(v) && !v.lastDone('scale-kit'),
            { keeps: ['Law rune', 'Water rune', 'Dusty key'] },
        ),
        bankAt(
            'apron-kit',
            BANK,
            v => ({
                keep: ['Law rune', 'Water rune', 'Fire rune', 'Coins'],
                take: [
                    topUp('Coins', APRON_PRICE),
                    ...(canCastVarrock(v) ? [topUp('Law rune', 2), topUp('Water rune', 2), topUp('Fire rune', 1)] : []),
                ],
            }),
            v => apronDue(v) && !scaleDue(v) && !v.lastDone('apron-kit'),
        ),
        bankAt(
            'grass-kit',
            BANK,
            v => ({ keep: [], take: apronTrip(v) && !apronOn(v) ? [upTo(APRON, 1)] : [] }),
            v => choosing(v) && !scaleDue(v) && grassDue(v) && !v.lastDone('grass-kit'),
        ),
        bankAt(
            'wine-kit',
            BANK,
            v => ({
                keep: ['Law rune', 'Water rune'],
                take: [topUp('Law rune', Math.min(27, deficit(v, 'wine') + 1)), topUp('Water rune', 1)],
            }),
            v => choosing(v) && !scaleDue(v) && !grassDue(v) && wineDue(v) && !v.lastDone('wine-kit'),
        ),
        phase(items, { unequip: [NOT_STAFF] }, { name: 'berry-strip', when: v => berryTripNext(v) && overdressed(v) }),
        bankAt(
            'berry-kit',
            BANK,
            v => ({
                keep: [],
                take: [
                    // With the staff's Air runes a Camelot Teleport, from Wilderness level 20 down, off a player who attacks.
                    upTo('Law rune', 1),
                    ...takeFish(v, fishForHp(v, BERRY_HP, GOUTWEED_MIN_HEAL), { minHeal: GOUTWEED_MIN_HEAL }),
                ],
            }),
            v => berryTripNext(v) && !v.lastDone('berry-kit'),
        ),
        bankAt(
            'rearm-kit',
            BANK,
            v => ({
                keep: [],
                take: missing(v, piece => banked(v, piece)).map(item => ({ item, count: 1, upTo: true })),
            }),
            v => choosing(v) && !berriesDue(v) && armourOff(v) && v.count('no-armour') === 0,
        ),
        // The goutweed restock and the way back north, once no other leg is due.
        trip(
            'restock',
            (v, base) => choosing(v) && !scaleDue(v) && !grassDue(v) && !wineDue(v) && !berriesDue(v) && base,
        ),
        trip('to-trollheim', (v, base) => atRest(v) && cargo(v) === 0 && hpFrac(v) >= TRIP_HP && base),
    ],
    // Air runes are not carried: the worn staff stands in for them.
    kit: [{ item: STAFF }],
    bankNeeds: [
        { item: 'Law rune', count: 3 },
        { item: 'Water rune', count: 1, optional: true },
        { item: 'Fire rune', count: 2 },
        GOUTWEED_FOOD_NEED,
        // the Vials of the whole way; without coins it pours its own potions out
        { item: 'Coins', count: 3000, optional: true },
        { item: 'Dusty key' },
    ],
});
