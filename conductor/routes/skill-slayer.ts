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
import { AXE, exact } from '@conductor/lib/intents';
import type { PlanView, Predicate } from '@conductor/lib/plan';
import { defineRoute, type Leg, type RouteDef } from '@conductor/lib/route';
import { inCell } from '@conductor/plans/dusty-key';
import { owned, ROPES } from '@conductor/plans/lib/ironman';
import { begun } from '@conductor/plans/lib/view';
import { withWayOut } from '@conductor/plans/lib/way-out';
import { STRONG_WEAPON } from '@conductor/plans/lib/weapon';
import { STRONG_FISH, strongBanked, strongHeld } from '@conductor/plans/slayer-fish';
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
/** The fish are being eaten, or have been: a restart does not go back to catch them. */
const fishEaten = (v: PlanView) => v.level('Magic') > 1 || begun(v, 'arthur');
/** Lost City begun, its food is packed or eaten; past it nothing asks for that many. */
const questFood = (v: PlanView) => begun(v, 'zanaris') || strongBanked(v) + strongHeld(v) >= 22;
/**
 * A shelf in Zanaris that stays empty: the block starts with the scimitar, and does not keep back the coins the dagger was to
 * cost. Both legs still wait for the Grail, and so for the coins earned before it.
 */
const NO_DAGGER = [exact('Dragon dagger', 'the one weapon buy-dragon-dagger is for'), 'Coins'];
const slayerDone = (v: PlanView) => v.level('Slayer') >= 99;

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
    legOf(fishing, 'guild-runes-teleport'),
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
    legOf(unlocks, 'merlins-crystal'),
    legOf(unlocks, 'holy-grail', () => ({ trains: ['Defence', 'Prayer'] })),
    legOf(unlocks, 'lost-city', leg => ({
        prep: [{ name: 'quest-fish', plan: 'slayer-fish', until: questFood, maxTicks: 6_000 }, ...(leg.prep ?? [])],
    })),
    legOf(unlocks, 'buy-dragon-dagger'),
    // Three of Chaeldar's kinds are behind its gate. Once the block is under way its own plan fetches one a death took.
    legOf(herblore, 'dusty-key', leg => ({
        prep: leg.prep?.map(p => ({ ...p, until: v => slayerBegun(v) || p.until(v) })),
        until: v => slayerBegun(v) || (owned(v, 'Dusty key') > 0 && !inCell(v)),
    })),
    legOf(slayer, 'slayer-food', orOnce(slayerDone)),
    {
        // slayer-food ends at the Al Kharid bank, Shantay is 20 ticks away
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
        ...orOnce(slayerDone)(leg),
        doesWithout: [...(leg.doesWithout ?? []), ...NO_DAGGER],
    })),
    legOf(slayer, 'dramen-staff', orOnce(slayerDone)),
    // Ends at 99, whatever the melee levels are by then.
    legOf(slayer, 'slayer-99', leg => ({
        until: slayerDone,
        trains: ['Slayer'],
        doesWithout: [...(leg.doesWithout ?? []), ...NO_DAGGER],
    })),
];

export default defineRoute({ name: 'skill-slayer', spells: true, legs: legs.map(withWayOut) });
