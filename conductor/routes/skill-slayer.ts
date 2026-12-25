// One goal: Slayer 99 on a fresh Iron Man account as early as its playtime allows (the per-skill board), and nothing the block
// does not use. Legs of the maxing route (ironman-1 to 8) in an order of their own.
//
// The opening leaves Attack 92, Strength 84, Hitpoints 31 and Defence 1: combat 71, enough for Chaeldar and for few of her tasks.
// Merlin's Crystal and Holy Grail are the dear part of the way: about 3,000 ticks for Defence 85, Prayer 71 and combat 101,
// where training that Defence takes about as long and gives no Prayer. Combat 100 is also what the Kalphites need, which no
// master swaps.
// Left out, each dearer than what it saves: super potions, the Amulet of power, the leaf-bladed spear's coins, Climbing boots,
// antipoison. Priest in Peril too: before it no master hands out what lives in the Slayer Tower or in Canifis
// (slayer_task.rs2 slayer_can_assign).
import { earlyVisitMade, earlyVisitMet, TELEPORT_ERRAND } from '@conductor/plans/guild-runes-teleport';
import { AXE } from '@conductor/lib/intents';
import type { PlanView, Predicate } from '@conductor/lib/plan';
import { defineRoute, type Leg, type PrepLeg, type RouteDef } from '@conductor/lib/route';
import { inCell } from '@conductor/plans/dusty-key';
import { KEPT_AT_SLAYER_1, MELEE_WEAPON, owned, ROPES } from '@conductor/plans/lib/ironman';
import { begun } from '@conductor/plans/lib/view';
import { stranded, withWayOut } from '@conductor/plans/lib/way-out';
import { STRONG_WEAPON } from '@conductor/plans/lib/weapon';
import { questFish, STRONG_FISH, strongBanked, strongHeld } from '@conductor/plans/slayer-fish';
import { KIT_RUNES, runesWanted } from '@conductor/plans/slayer-kit';
import start from '@conductor/routes/ironman-1-start';
import fishing from '@conductor/routes/ironman-2-fishing';
import quests from '@conductor/routes/ironman-3-quests-crafting';
import unlocks from '@conductor/routes/ironman-4-unlocks';
import herblore from '@conductor/routes/ironman-7-herblore';
import slayer from '@conductor/routes/ironman-8-slayer';
import bank from '@conductor/tasks/bank';
import woodcutting from '@conductor/tasks/woodcutting';

/** The leg of that name, with what differs here (from the leg as it is there, where that is needed). */
function legOf(route: RouteDef, name: string, own: (leg: Leg) => Partial<Leg> = () => ({})): Leg {
    const leg = route.legs.find(l => l.name === name);
    if (!leg) throw new Error(`route "${route.name}" has no leg "${name}"`);
    return { ...leg, ...own(leg) };
}
/** Its goal there, or this. */
const orOnce = (met: Predicate) => (leg: Leg) => ({ until: (v: PlanView) => met(v) || leg.until(v) });

/** Lost City's (quest_zanaris.rs2): the Dramen tree and the staff. */
const LOST_CITY = { Woodcutting: 36, Crafting: 31 };
const slayerBegun = (v: PlanView) => v.level('Slayer') >= 2;
const haveWeapon = (v: PlanView) => v.held(STRONG_WEAPON) + (v.bank(STRONG_WEAPON) ?? 0) > 0;
/** The fish are being eaten, or have been: from here on each quest looks for its own (questFood). */
const fishEaten = (v: PlanView) => v.level('Magic') > 1 || begun(v, 'arthur');
/** Fishes what the quests still need of the sure bites, where Magic or a death has taken too many, unless `under` way for them. */
const questFood = (under: Predicate): PrepLeg => ({
    name: 'quest-fish',
    plan: 'slayer-fish',
    until: v => under(v) || strongBanked(v) + strongHeld(v) >= questFish(v),
    maxTicks: 6_000,
});
/** In the middle of Lost City: on Entrana, in its dungeon or the Wilderness, or with the tree's wood or a staff of it. */
const pastTree = (v: PlanView) =>
    stranded(v) !== undefined || v.held('Dramen branch') + v.held('Dramen staff') + (v.bank('Dramen staff') ?? 0) > 0;
/**
 * The block has no start without a weapon of Attack 60, and the bot stays where the door is paid until Jakut has one again (one in
 * 500 ticks): a leg played between would cost a second Diamond. By the dagger's name as well, which says what these legs wait for
 * (lib/route-needs.ts).
 */
const ARMED = {
    requires: { 'a weapon of Attack 60': (v: PlanView) => v.held(MELEE_WEAPON.name) > 0 || haveWeapon(v) },
};
/** What the block's start must own in coins: a gem, the boats, and Saniboch's fee with what his dungeon asks to be left. */
const BLOCK_COINS = 1_500;
const slayerDone = (v: PlanView) => v.level('Slayer') >= 99;
const RUNES = Object.keys(KIT_RUNES) as (keyof typeof KIT_RUNES)[];

const legs: Leg[] = [
    // Tutorial, Restless Ghost, Waterfall, Fight Arena, knights to Thieving 99
    ...start.legs.filter(l => !['fly-85', 'mithril-scimitar'].includes(l.name)),
    legOf(start, 'fly-85', () => ({
        until: v => (v.level('Fishing') >= 85 && v.level('Cooking') >= 60) || fishEaten(v),
        // no rod at Gerrant's: the net has gone on to where the harpoon can begin
        standIn: 'slayer-fish',
    })),
    {
        // fly-85 ends beside these trees with its axe, some four logs short
        name: 'woodcutting-36',
        task: woodcutting,
        params: { tree: 'tree', onFull: 'drop', area: { x: 3195, z: 3220, radius: 12 } },
        leftOut: [{ site: 'tree:lumbridge-trees:0', reason: 'a few logs only: the ten trees on the way are enough' }],
        prep: [
            {
                name: 'take-axe',
                task: bank,
                params: { withdraw: [AXE] },
                until: v => v.held(AXE) > 0 || !v.bank(AXE),
                maxTicks: 1_000,
            },
        ],
        trains: ['Woodcutting'],
        until: v => v.level('Woodcutting') >= LOST_CITY.Woodcutting || v.questDone('zanaris'),
        maxTicks: 1_500,
    },
    legOf(start, 'mithril-scimitar'),
    legOf(fishing, 'magic-kit'),
    {
        name: 'slayer-fish',
        plan: 'slayer-fish',
        coins: v => (owned(v, 'Harpoon') > 0 ? 0 : 100),
        waits: 6, // Harry has none: played again after them, however often
        doesWithout: ['Logs'],
        // says what a later leg may wait for it for: the food (lib/route-needs.ts)
        trains: ['Fishing'],
        until: v => fishEaten(v) || strongBanked(v) >= STRONG_FISH,
        maxTicks: 8_000, // about 900 at the reference's 8.7 ticks a fish
    },
    // Magic 66 opens the Guild, the only Law runes sold: the block casts about 80 teleports, each about 170 ticks of walking.
    legOf(fishing, 'magic-to-66-blast'),
    legOf(unlocks, 'magic-kit-late'),
    legOf(unlocks, 'magic-to-66'),
    legOf(unlocks, 'magic-to-66-giants'),
    legOf(unlocks, 'magic-to-66-rest'),
    // no bows are made here: no Nature runes for them, and no goal that asks for them banked
    legOf(fishing, 'guild-runes-teleport', () => ({
        plan: 'guild-runes-teleport',
        until: earlyVisitMet,
        once: { errand: TELEPORT_ERRAND, made: earlyVisitMade },
    })),
    // 65,000: the dagger's 30,300, the runes, the Mirror shield, and the fees and fares of the first tasks. Not again once the
    // legs after it spend them.
    legOf(unlocks, 'opening-coins', leg => ({
        ...orOnce(v => begun(v, 'arthur') || haveWeapon(v))(leg),
        trains: ['Thieving'],
    })),
    legOf(quests, 'crafting80', () => ({
        name: 'crafting-31',
        prep: [],
        until: v => v.level('Crafting') >= LOST_CITY.Crafting || v.questDone('zanaris'),
        maxTicks: 4_000,
    })),
    legOf(unlocks, 'merlins-crystal', leg => ({
        prep: [questFood(v => begun(v, 'arthur')), ...(leg.prep ?? [])],
    })),
    legOf(unlocks, 'holy-grail', leg => ({
        trains: ['Defence', 'Prayer'],
        prep: [questFood(v => begun(v, 'grail')), ...(leg.prep ?? [])],
    })),
    legOf(unlocks, 'lost-city', leg => ({
        // at each start of it: a death at the tree has taken the pack's
        prep: [questFood(pastTree), ...(leg.prep ?? [])],
    })),
    legOf(unlocks, 'buy-dragon-dagger'),
    // Three of Chaeldar's kinds are behind its gate. Once the block is under way its own plan fetches one a death took.
    legOf(herblore, 'dusty-key', leg => ({
        ...ARMED,
        prep: leg.prep?.map(p => ({ ...p, until: v => slayerBegun(v) || p.until(v) })),
        until: v => slayerBegun(v) || (owned(v, 'Dusty key') > 0 && !inCell(v)),
    })),
    legOf(slayer, 'slayer-food', () => ARMED),
    {
        // slayer-food ends at the Al Kharid bank, Shantay is 20 ticks away
        ...ARMED,
        name: 'slayer-passes',
        plan: 'slayer-passes',
        coins: v => Math.max(0, ROPES - owned(v, 'Shantay pass')) * 10,
        // slayer-supplies buys what this one did not
        onlySaves: true,
        until: v => slayerBegun(v) || owned(v, 'Shantay pass') >= ROPES,
        enough: () => true,
        maxTicks: 1_000, // est 70
    },
    legOf(slayer, 'slayer-supplies', leg => ({
        ...ARMED,
        plan: 'slayer-kit',
        // in the middle of the block for the Rope and pass of a Kalphite task alone, as there
        until: v =>
            slayerBegun(v)
                ? leg.until(v)
                : owned(v, 'Rope') >= ROPES &&
                  owned(v, 'Shantay pass') >= ROPES &&
                  RUNES.every(rune => owned(v, rune) >= runesWanted(rune, v) * KEPT_AT_SLAYER_1),
    })),
    legOf(slayer, 'dramen-staff', () => ARMED),
    // A purse emptied in the middle is filled a little at the next start of it (COINS_PREP). A Kalphite task without its Rope or pass
    // ends it `no-kit`: slayer-supplies is open again then, and it is played again once that has them.
    legOf(slayer, 'slayer-99', () => ({ ...ARMED, trains: ['Slayer'], coins: BLOCK_COINS })),
];

/** Slayer 99 ends every leg, the block's too, whatever the melee levels are by then: a restart at 99 plays nothing. */
const untilSlayer = (leg: Leg): Leg => ({ ...leg, until: v => leg.until(v) || slayerDone(v) });

export default defineRoute({ name: 'skill-slayer', spells: true, legs: legs.map(untilSlayer).map(withWayOut) });
