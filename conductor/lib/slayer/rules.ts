// The Slayer plan's rules: what the plan view says about the task, the supplies and the spot. The phases (phases.ts) only name when to run and compute their params from these.
// The plan's memory is the view's `count`s (lib/plan.ts, `Phase.counts`): `lost`, `lost:<key>`, `fled`, `recovered`,
// `rested`, `parked:<key>`, `rerolled-lost:<key>`, `rerolled-parked:<key>`, `skipped:<key>`, `others-fought:<..>`,
// `forgiven:<key>`, `finished:<..>` and `ardougneFailed`, bumped by the phases that end in them.
import type { BotWorldState } from '../../../sdk/types';
import { NO_GAIN_CODE } from '../gain-watch';
import { attackers, facingPlayer, guardLabel, inFight, isAttacked, recentlyHit } from '../interrupts';
import { facesListedPlayer } from '../threat';
import { attackPrayers } from '../attack-prayers';
import { type PaceSpec, plannedRate } from '../pace';
import type { PlanNeed, PlanView } from '../plan';
import type { EndedRun, TaskResult } from '../task';
import { npcMaxHit } from '../combat-data';
import {
    bankedFish,
    bankedFood,
    FISH,
    bestLoadHp,
    fishForHp,
    fishHealing,
    fishPattern,
    foodHeal,
    foodOf,
    FOODS,
    KEBAB,
    leastBite,
    packHp,
    takeFish,
} from '../food';
import { worn as wornBy } from '../items';
import { FISH_TICKS, junk } from '../pack-worth';
import { type Account, accountOf } from '../account';
import { legEstimator } from '../detour';
import { isPoisoned } from '../poison';
import { exactName, findSkill, INVENTORY_SLOTS } from '../util';
import { BLACK_DRAGONS_WAY, BLUE_DRAGONS_WAY, type Way, wayHp, wayLeast, wayProtected, wayShort } from '../way';
import {
    fightFood,
    HALE_FOOD,
    HALE_HP_SHARE,
    POISON_WALK_HP,
    POISON_WALK_LEFT,
    reserveHp,
    RESERVE_BITE,
} from './food-floor';
import { spareRunes, TELEPORT_RUNES } from './runes';
import { UNDERGROUND_Z, ZANARIS_AREA } from '../connectors';
import { type Place, place } from '../places';
import { killsSince } from '../slayer';
import { armourAt, AXE, exact, type Intent, tiers, toWear, toWield, wornAt } from '../intents';
import { atDestination, missingRunes as missingSpellRunes, TELEPORTS } from '../../actions/teleport';
import type { CastRule } from '../../actions/context';
import type { CrowdSeen } from '../crowd-feed';
import { NO_FREE_REACHABLE, NOTHING_REACHED } from '../../tasks/combat';
import { WORN_SLOTS } from '../../tasks/items';
import {
    ANTIDOTE_ITEMS,
    antidoteWithdrawals,
    cureBrewable,
    cureSlots,
    cureTripDue,
    heldAntidote,
    POTION_ITEMS,
    potionsKept,
    spareCures,
    potionSlots,
    potionsPerBoost,
    POTIONS_PER_BLOCK,
    SUPER_POTIONS,
    potionWithdrawals,
    strengthDue,
} from './potions';
import {
    CROWD_MARGIN_TICKS,
    KIND_YIELD,
    ownVerdict,
    killXp,
    rerollPays,
    sharedTaskTicks,
    skipNote,
    skipVerdict,
    UNKNOWN_KIND_XP_PER_TICK,
} from './yield';
import {
    ANTI_DRAGON_SHIELD,
    type BankId,
    bankArea,
    COINS,
    DUSTY_KEY,
    type Gear,
    HARD,
    inMorytania,
    inPaterdomusDungeon,
    type Isle,
    JAILER_COMBAT,
    JAIL_KEY,
    KALPHITE_SPOTS,
    type Ladder,
    type Leg,
    MAINLAND_ALTARS,
    LEFT_BANKED,
    SLAYER_GEAR,
    MAGIC_SHORTBOW,
    type Shoot,
    ROOM_LOOT,
    slayerLoot,
    type SlayerSpot,
    targetsOf,
    SLAYER_SPOTS,
    TURAEL_KINDS,
    WHIP,
} from './spots';

/** The melee skills a fight can train, in the order `trainSkill` takes them. */
export const MELEE = ['Strength', 'Attack', 'Defence'] as const;
export type Melee = (typeof MELEE)[number];
/** The Attack level trained before Strength: the Dragon longsword's (the leaf-bladed spear needs 50). */
export const WEAPON_ATTACK = 60;

/**
 * The skill the next fight trains: Attack to WEAPON_ATTACK, Strength to 99, then Attack, then Defence; with all three at 99, Strength
 * (the fight still runs, `allowMaxed`). Strength first raises the damage sooner: modelled, both to 99 from Attack 86 and Strength 85
 * take 6% fewer fight ticks than with Attack first.
 */
export const trainSkill = (v: PlanView): Melee =>
    v.level('Attack') < WEAPON_ATTACK ? 'Attack' : (MELEE.find(m => v.level(m) < 99) ?? 'Strength');

/** The bank by Chaeldar. */
export const MASTER_BANK: BankId = 'zanaris-bank';
/** A finishing fight runs this long at most (a fire giant takes ~60 ticks): then the bot leaves whatever is still on it. */
export const FINISH_MAX_TICKS = 150;
/** Food the plan eats (lib/food.ts): what is sure to heal, the fullest slot first, then kebabs. */
export const FOOD: string[] = [...FOODS];
/** The plans' `bankNeeds`: some of the food the restock withdraws, in the pack, worn or the bank. */
export const SLAYER_BANK_NEEDS: PlanNeed[] = [{ item: fishPattern(), count: 4, label: `food (${FOOD.join(', ')})` }];
/**
 * The least fish, pack and bank together, a plan leaves a bank with (more where the spot's own minimum is higher): a
 * shortage ends the plan at the bank, not in the field.
 */
export const MIN_TRIP_FISH = 10;
/** What a trip eats: any food, kebabs last, and where a bite must not fail (`sureOnly`) only what is sure to heal. */
const ANY_FOOD = foodOf();
const SURE_FOOD = foodOf(1);
/** The kinds in the pack, for what picks a bite. */
export const packFoods = (v: PlanView) => FOODS.filter(f => v.inv(f) > 0).map(name => ({ name }));
/** The bank has food for a restock: not known to be empty (undefined until the bank was seen open). */
export const bankHasFood = (v: PlanView) => (bankedFood(v, ANY_FOOD) ?? 1) > 0;

/** Tiles past a bank's area that still count as at it: the booth the bank task stopped by. */
const BANK_MARGIN = 3;

/** Tiles within which a dungeon's hunter (a Ladder's `defend`) is taken to be on the bot: the hit that sets the combat flag comes from beside it. */
export const HUNTER_REACH = 2;
/** Tiles a `swarm` spot's monsters hit from: an aberrant specter's `attackrange` (three kinds of 8, one of 6; slayer_monsters.npc). */
const SWARM_REACH = 8;
/** The fish a finish fight keeps in the pack: at or below it the fight is left and the bot flees. */
export const FINISH_FOOD_FLOOR = 1;
/** The least fish a task to be rerolled, or a bank trip, is begun with. */
const REROLL_FOOD = 4;
/**
 * What the food of a flicked fight must cover, in HP: `reserve` (the most lost in any 10 kills in a row, plus the worst walk in)
 * and `kill` for each kill left (the worst 50 kills in a row). `slow` is over every recorded tick length, `quick` over 200 and
 * 400 ms only: at 100 ms the bot sees a tick late and misses switches. A spot (or a tick length) with none takes its full amount.
 * docs/slayer-rate.md ("Food a spot") has the runs and the margins.
 */
interface FoodCost {
    reserve: number;
    kill: number;
    /** The most HP any 10 and any 50 kills in a row took at the spot, no floor and no walk in: what loot leaves food for. */
    lost?: { ten: number; fifty: number };
}
const TROLL_COST: FoodCost = { reserve: 430, kill: 33 };
const MAGE_COST: FoodCost = { reserve: 120, kill: 6 };
const FLICKED_COST: Partial<Record<string, { slow?: FoodCost; quick: FoodCost }>> = {
    hellhounds: { slow: { reserve: 330, kill: 14 }, quick: { reserve: 100, kill: 1 } },
    'cave crawlers': { slow: { reserve: 160, kill: 5 }, quick: { reserve: 160, kill: 5 } },
    'fire giants': { slow: { reserve: 110, kill: 6.5 }, quick: { reserve: 50, kill: 1, lost: { ten: 10, fifty: 20 } } },
    'infernal mages': { slow: MAGE_COST, quick: MAGE_COST },
    pyrefiends: { slow: { reserve: 50, kill: 1.5 }, quick: { reserve: 50, kill: 1 } },
    'blue dragons': { slow: { reserve: 90, kill: 1 }, quick: { reserve: 90, kill: 1 } },
    // The breath no prayer stops, 5 a time with the shield (2026-12-22).
    'adult blue dragons': { quick: { reserve: 90, kill: 15 } },
    trolls: { slow: TROLL_COST, quick: TROLL_COST },
    'lesser demons': { quick: { reserve: 80, kill: 1 } },
    'black demons': { quick: { reserve: 50, kill: 1, lost: { ten: 31, fifty: 30 } } },
    basilisks: { quick: { reserve: 50, kill: 1, lost: { ten: 0, fifty: 0 } } },
    cockatrice: { quick: { reserve: 50, kill: 1, lost: { ten: 0, fifty: 0 } } },
    jellies: { quick: { reserve: 50, kill: 1 } },
    rockslugs: { quick: { reserve: 50, kill: 1 } },
    // 19 kills without a hit (2026-12-22); the reserve is for the walk up.
    'abyssal demons': { quick: { reserve: 90, kill: 1 } },
    // About 2 HP a kill, the summoned Undead spawns' (2026-12-22).
    nechryael: { quick: { reserve: 90, kill: 3 } },
};
/** A fight whose ticks were at least this long counts `QUICK_TICKS` (ms; measured 200 ms stacks read 180 to 210). */
const QUICK_TICK_MS = 150;
/** Counted by a fight on a server with long enough ticks: the `quick` food figures apply. Unknown or not yet seen: `slow`. */
export const QUICK_TICKS = 'quickTicks';
/**
 * Counted by a flicked fight that ate for low Hitpoints at a spot whose `lost` says it never does (no fight there did in c6fresh1 or
 * c6fresh2, 2026-12-23; Hellhounds and Cave crawlers often): the flicks come late, whatever the tick length, and `lost` holds no longer.
 */
export const ATE_LOW = 'ateLow';
/** The steps of a fight that eat for low Hitpoints: the engine's guard and the task's own. */
const LOW_HP_STEPS = [guardLabel('low-hp'), 'eat'];
/** Share of the Hitpoints under which a fight eats. */
export const EAT_BELOW = 0.5;
/** Loot leaves food for this many times the `lost` of a spot: a neighbour there can make a kill take twice as long. */
const LOST_MARGIN = 2;
/** The prayer points (with `PRAYER_FLOOR_SHARE` of the level) a trip is begun with to take the flicked amount: a flick drains little, not nothing. */
const FLICK_TRIP_POINTS = 10;
/** A flicked fight's departure is worth a bank trip only when the pack is at least this many fish short. */
const TOPUP_MIN_SHORT = 4;
/** Failed top-ups in one assignment (a bank that stays shut, or full) after which it is fought on the fish at hand. */
const TOPUP_TRIES = 2;
/** And only under this share of the restock's amount: a few fish short of a full load must not send every new task to the bank. */
const TOPUP_UNDER_SHARE = 2 / 3;
/** `fishForHp`, with `onlyFish` over the fish alone: it counts every food in the pack as staying, and kebabs are not fish. */
const fishFor = (v: PlanView, hp: number, onlyFish: boolean) =>
    onlyFish ? fishForHp(v, hp, 1) - v.inv(KEBAB) : fishForHp(v, hp);
/**
 * The fish a flicked trip takes, at most `full`: enough, in the fish held and banked, for the `hp` its kills left can cost
 * plus the `floor` fish the fight is left at; never under `MIN_TRIP_FISH`. With `onlyFish` kebabs count for nothing.
 */
export const flickedFish = (v: PlanView, hp: number, floor: number, full: number, onlyFish = false) => {
    // The floor fish at the best heal there is, so a stock of one kind comes to the floor plus the fish for `hp`.
    const best = (onlyFish ? fishHealing(1) : FOODS).find(f => v.inv(f) > 0 || bankedFish(v, f) > 0) ?? FISH.at(-1)!;
    return Math.min(full, Math.max(floor, MIN_TRIP_FISH, fishFor(v, hp + floor * foodHeal(best), onlyFish)));
};
/** Hill giants hunt players below combat 56 (learnings/hazards.md): more fish then. */
const HUNTED_MIN_FOOD = 8;
/** Lost fights of one monster that park its task: a second loss means the fight is not winnable with this kit, and the next would be a death. */
const LOSS_LIMIT = 2;
/** Rest after a lost fight until HP is at this share of the maximum, the wait capped at `REST_TICKS` (HP regenerates slowly; the low-HP guard eats the rest of the way). */
export const REST_HP_SHARE = 0.9;
export const REST_TICKS = 300;
/** The Hitpoints the bot sets out across a `toll` spot's way with: fewer when it can pray through it. */
export const tollHp = (s: SlayerSpot, v: PlanView) => (s.toll && s.way ? wayLeast(v.state, s.way) : 0);
/** Too hurt to set out across it, and not already past (inside its zone). */
const tollShort = (s: SlayerSpot, v: PlanView) =>
    s.toll !== undefined && !v.within(s.toll.zone) && v.hp.current < tollHp(s, v);
/** Consecutive failed runs of one fight before the plan gives up on it; a spot with a respawn wait (few spawns) ends runs `no free reachable` after every couple of kills, so it is given as many as kills. */
export const FIGHT_MAX_FAILS = 8;
export const SPARSE_MAX_FAILS = 60;

/** The Slayer gear a spot's fight wears or takes, the bow of a shot spot included. */
const gearOf = (s: SlayerSpot) => [...(s.gear ?? []), ...(s.shoot ? [BOW_GEAR] : [])];
/** The spot's two-handed weapon is still in a full pack, and a weapon and a shield are worn: the swap frees one slot and needs two. */
const shieldInWay = (s: SlayerSpot, v: PlanView) =>
    v.free === 0 &&
    gearOf(s).some(g => g.twoHanded && v.inv(g.item) > 0) &&
    [WORN_SLOTS.weapon, WORN_SLOTS.shield].every(slot => v.state.equipment.some(i => i.slot === slot));

export const GEM_ITEM = 'Enchanted gem';
/** Every master's shop sells the gem at its default cost (1 gp, wiki/shops/slayer-equipment.md); this is a margin over it. */
export const GEM_MAX_PRICE = 25;
export const DRAMEN_STAFF = 'Dramen staff';
const STAFF_GEAR: Gear = { item: DRAMEN_STAFF, cost: 0, slot: 'weapon' };
const SHIELD_GEAR: Gear = { item: ANTI_DRAGON_SHIELD, cost: 0, slot: 'shield' };
/** A dragon task: a Dragonfire shield in the pack is worn against the breath. */
export const DRAGON_TASK = /dragon/;
/** The bow of a shot spot, as the gear that takes the place of the kit's weapon and shield (nothing buys it). */
const BOW_GEAR: Gear = { item: MAGIC_SHORTBOW.weapon, cost: 0, slot: 'weapon', twoHanded: true };
/** Outside the shed door of Lumbridge Swamp (3202,3169): where the way out of Zanaris comes out. */
export const ZANARIS_EXIT = { x: 3202, z: 3173 };
/** Phase names the rules read back through `v.last` and `v.runs`. */
export const ASSIGN_PHASE = 'slayer-assign';
export const CHECK_PHASE = 'slayer-check';
export const LEAVE_CAST_PHASE = 'leave-cast';
export const ANTIDOTE_PHASE = 'antidote';
export const BANK_EAT_PHASE = 'eat-at-bank';
export const POISON_BANK_PHASE = 'poison-bank';
export const GEM_PHASE = 'slayer-gem';
export const GEM_COINS_PHASE = 'gem-coins';
export const RESTOCK_PHASE = 'restock';
export const SPARSE_FIGHT_PHASE = 'fight-sparse';
/** The fight that walks out of a room of the task other players hold, to its other room. */
export const NEXT_ROOM_PHASE = 'next-room';
export const DREZEL_PHASE = 'tower-drezel';
export const BARRIER_PHASE = 'tower-barrier';
export const EXIT_PHASE = 'morytania-climb';
export const OPEN_PHASE = 'morytania-open';
/** The way out of Morytania by a teleport (Lumbridge), taken instead of the trapdoor and the dungeon when the pack holds its runes. */
export const CAST_OUT_PHASE = 'cast-out';
/** What `CAST_OUT_PHASE` counts when its cast landed (`PlanView.count`): a failed cast is no way out made. */
export const CAST_OUT_COUNT = 'cast-out';
/** The phases whose run can end on the low-HP guard's `losing-fight`. */
const FIGHT_PHASES = ['fight', SPARSE_FIGHT_PHASE, NEXT_ROOM_PHASE, 'finish'];

export const hasGem = (v: PlanView) => v.inv(GEM_ITEM) > 0;
/** The bank holds a gem, as last seen open: a restock banks the spare ones. */
const gemBanked = (v: PlanView) => (v.bank(GEM_ITEM) ?? 0) > 0;
/** The master just refused a new task (one is live, and the bot does not know which): not asked again, the gem says it. */
const taskActive = (v: PlanView) => v.last?.phase === ASSIGN_PHASE && v.last.code === 'task-active';
/** The task is not known, or the master says one is live that the plan thinks done. */
export const taskUnknown = (v: PlanView) => v.slayer === undefined || taskActive(v);
/** The completion message (or the gem saying no task) ends a fight. */
export const finished = (v: PlanView) => v.slayer === null;
export const inZanaris = (v: PlanView) =>
    v.x >= ZANARIS_AREA.minX &&
    v.x <= ZANARIS_AREA.maxX &&
    v.z >= ZANARIS_AREA.minZ &&
    v.z <= ZANARIS_AREA.maxZ &&
    v.floor === 0;
export const worn = (v: PlanView, item: string) => wornBy(v.state, item);
const held = (v: PlanView, item: string) => v.inv(item) > 0 || worn(v, item);
/** The teleport runes the pack lacks and the bank holds (as last seen open): what a restock would withdraw. */
const missingRunes = (v: PlanView) => TELEPORT_RUNES.filter(r => v.inv(r.item) === 0 && (v.bank(r.item) ?? 0) > 0);
/** Attacked, or in a fight of its own: not the client's flag, which outlasts the fight and which a poison holds up. */
export const inCombat = (v: PlanView) => inFight(v.state);
export const poisonedNow = (v: PlanView) => isPoisoned(v.state);
/** A poisoned bot holding a cure: drunk at the next gap. */
export const cureDue = (v: PlanView) => poisonedNow(v) && heldAntidote(v) !== undefined;

/** The protection prayer flicked against each way of hitting, and the Prayer level it asks (skill_prayer/configs). */
const PROTECTION = {
    melee: { prayer: 'Protect from Melee', level: 43 },
    ranged: { prayer: 'Protect from Missiles', level: 40 },
    magic: { prayer: 'Protect from Magic', level: 37 },
} as const;
/** The protection against a monster's attack style (melee when absent), or none when no prayer stops it. */
const protectionOf = (attack: SlayerSpot['attack']) => (attack === 'none' ? undefined : PROTECTION[attack ?? 'melee']);
/** The bot can flick the protection prayer against that attack style now: the level, and a point to turn it on (a flick never drains one). */
const flickReady = (attack: SlayerSpot['attack'], v: PlanView) => {
    const protection = protectionOf(attack);
    return (
        protection !== undefined && v.level('Prayer') >= protection.level && (v.state.prayers?.prayerPoints ?? 0) > 0
    );
};
/**
 * Combat flicks a set of prayers at no drain (`flick` the protection, named first, with the rest in `prayers`). The set adds Ultimate
 * Strength (measured on the Tower's bloodveld: +9% Strength XP/h; two prayers are four clicks plus the flick's re-attack op, which keeps the swing at the weapon's
 * speed, lib/prayer-flick.ts). The one switch: false leaves the protection alone.
 */
const PRAYER_SET_FLICK = true;
const ULTIMATE_STRENGTH = { prayer: 'Ultimate Strength', level: 31 };
/** The prayers of a fight at the spot. None behind a fence, where nothing hits the bot and none helps a bow. */
export const fightPrayers = (s: SlayerSpot, v: PlanView) => (s.shoot ? {} : prayerParams(s.attack, v));
/** The combat params of the prayers a melee fight runs on: the one place that names them. With no protection that works, the attack prayers alone. */
export const prayerParams = (attack: SlayerSpot['attack'], v: PlanView) => {
    const protection = protectionOf(attack);
    if (!protection || !flickReady(attack, v)) return attackPrayers(v);
    const offensive = (PRAYER_SET_FLICK ? [ULTIMATE_STRENGTH] : [])
        .filter(p => v.level('Prayer') >= p.level)
        .map(p => p.prayer);
    return { flick: protection.prayer, prayers: [protection.prayer, ...offensive] };
};

/** The most common of Chaeldar's tasks that is fought by hand: what the bot's own kit is chosen for. */
const FOUGHT_MOST = 'firegiant';
/** The bot's own weapon: the best of Attack 60. One hand: the shields of its spots go in the other. */
export const SLAYER_WEAPON: Intent = {
    best: 'weapon',
    where: { hands: 1, level: { min: 60 } },
    by: { against: FOUGHT_MOST },
};
/** Any weapon of its own the bot may have come with. */
const OWN_WEAPON: Intent = { ...SLAYER_WEAPON, where: { hands: 1 } };
/**
 * The bot's own kit, which the Slayer gear takes the place of, by the slot each piece fills and in the order they go back
 * on: the weapon first (a two-handed one held the shield off).
 */
const OWN_KIT = {
    weapon: OWN_WEAPON,
    shield: armourAt('shield', FOUGHT_MOST),
    head: armourAt('head', FOUGHT_MOST),
} as const;
/** Every weapon to fight with and every piece of armour for those slots: the restock keeps them all. */
const ALL_KIT_NAMES = [{ best: 'weapon' } as const, OWN_KIT.shield, OWN_KIT.head].flatMap(i => tiers(i));
/** +2 Strength, 12 coins from Tenzing once Death Plateau is done (the game refuses them before). */
export const CLIMBING_BOOTS = exact('Climbing boots', 'the Strength of Rune boots for 12 coins');
/** +6 to every melee attack and Strength: made from a Diamond amulet, no shop stocks one by default. */
export const AMULET = exact('Amulet of power', 'the best the route makes, for its melee and Strength');
/** The slots no Slayer gear goes in: whatever is worn there gives way to a better one owned. */
const FREE_SLOTS = [wornAt('feet', FOUGHT_MOST), wornAt('neck', FOUGHT_MOST)];
/** The best piece owned for each, where it beats the one worn: a restock takes it out and keeps it. */
const extrasWanted = (v: PlanView): string[] => FREE_SLOTS.flatMap(i => toWear(i, v) ?? []);
/** What a fight puts on beside the kit: the best of what is held. */
export const extrasToPutOn = (v: PlanView): string[] =>
    FREE_SLOTS.flatMap(i => toWield(i, v) ?? []).filter(item => v.worn(item) === 0);
/**
 * What a whole run of Slayer takes, for a route to bank first (`bankNeeds`, optional: a plan with less goes on and says so):
 * the teleport runes, the super potions, the boots and the amulet.
 */
export const SLAYER_SUPPLIES: PlanNeed[] = [
    ...TELEPORT_RUNES.map(r => ({ item: r.item, count: r.block, optional: true })),
    // One need a boost: a run without one of them says so once and goes on with the other.
    ...SUPER_POTIONS.map(name => ({
        item: new RegExp(`^${name}\\(\\d\\)$`, 'i'),
        count: POTIONS_PER_BLOCK,
        label: `${name} vials (any dose)`,
        optional: true,
    })),
    { item: CLIMBING_BOOTS, label: `${CLIMBING_BOOTS} (need Death Plateau done)`, optional: true },
    { item: AMULET, optional: true },
];
/** The plans' `alerts`: every leg that would cast a teleport is walked from here on. */
export const SLAYER_ALERTS = {
    'out of Law runes (pack and bank): the teleports are walked until more are banked': (v: PlanView) =>
        v.inv('Law rune') === 0 && v.bank('Law rune') === 0,
};
/** The restock phase's count of a failed rune-only trip. */
export const RUNE_TRIP_FAILED = 'runeTripFailed';
/** Pack slots a restock leaves free: the Enchanted gem a lost task is replaced with and one piece of Slayer gear bought at the master. */
const RESERVED_SLOTS = 2;
/** What the regear phase counts when a piece would not go on: a whip is then no reason to end a fight. */
export const REGEAR_FAILED = 'regearFailed';
/** A dropped whip to put on over the weapon worn; not once that failed. */
const whipDue = (v: PlanView): boolean =>
    v.count(REGEAR_FAILED) === 0 && v.inv(WHIP) > 0 && v.worn(WHIP) === 0 && toWield(OWN_WEAPON, v) === WHIP;
/** What leave-cast counts when an Ardougne cast failed (it also needs the Plague City scroll read, which `questDone` cannot show): not tried again. */
export const ARDOUGNE_CAST_FAILED = 'ardougneFailed';
/** The teleports a bot leaves a finished spot by, with the quest one needs. */
/** The way out of a lost fight in the Taverley dungeon, and the runes it takes. */
const ESCAPE = TELEPORTS.falador;
/** Runes of each kind a restock fills the pack up under: what the dearest cast of LEAVE_TELEPORTS and the escape take together. */
const walkRunes = () =>
    ESCAPE.runes.map(({ name, count }) => ({
        name,
        need:
            count +
            Math.max(
                ...LEAVE_TELEPORTS.flatMap(t => TELEPORTS[t.name].runes.filter(r => r.name === name).map(r => r.count)),
            ),
    }));
/** The casts out of a fight, the first the pack can make being the one that is kept: the Taverley dungeon's, then those of the fewest runes. */
const WAYS_OUT = ['falador', 'camelot', 'lumbridge', 'varrock'] as const;
const wayOutCast = (v: PlanView) => WAYS_OUT.find(name => castable(v, name));
/**
 * The teleports a walk may cast: those that leave the pack a way out of the next fight (`WAYS_OUT`), so the last cast is never spent on
 * a walk. Out of a dungeon any: that cast is what they are kept for. Zanaris lies as deep, but nothing there is escaped from.
 */
const walkCasts = (v: PlanView): CastRule => {
    const kept = surfaceZ(v.z) !== v.z && !inZanaris(v) ? undefined : wayOutCast(v);
    return kept === undefined
        ? true
        : { leaves: Object.fromEntries(TELEPORTS[kept].runes.map(r => [r.name, r.count])) };
};
/** The escape's runes are not all in the pack, or would not be after a walk's cast, and the bank has more. */
const runesLow = (v: PlanView) => walkRunes().some(r => v.inv(r.name) < r.need && (v.bank(r.name) ?? 0) >= r.need);
const LEAVE_TELEPORTS: { name: keyof typeof TELEPORTS; quest?: string }[] = [
    { name: 'lumbridge' },
    { name: 'falador' },
    { name: 'camelot' },
    { name: 'varrock' },
    { name: 'ardougne', quest: 'elena' },
];
/** The teleports out of Morytania, best first (their levels and runes are those of `TELEPORTS`). */
const CAST_OUTS = ['lumbridge', 'camelot'] as const;
/** The restock's keep list: the Slayer gear, the kit it displaces, the teleport runes and the keys that open the way. */
export const KEEP = [
    COINS,
    // the two the route makes; a restock keeps any other it is about to wear (`keepNow`)
    CLIMBING_BOOTS,
    AMULET,
    ...TELEPORT_RUNES.map(r => r.item),
    GEM_ITEM,
    DUSTY_KEY,
    JAIL_KEY,
    DRAMEN_STAFF,
    ...new Set(KALPHITE_SPOTS.flatMap(s => s.carry ?? [])),
    // The axe for the Brimhaven Dungeon's vines (coins are kept above).
    ...tiers(AXE),
    ANTI_DRAGON_SHIELD,
    ...SLAYER_GEAR.map(g => g.item),
    ...ALL_KIT_NAMES,
    ...POTION_ITEMS,
    ...ANTIDOTE_ITEMS,
];
/** Weapons kept whatever else is held: the Slayer gear, the staff and the axes for the vines. */
const TOOL_WEAPONS = new Set([DRAMEN_STAFF, BOW_GEAR.item, ...SLAYER_GEAR.map(g => g.item), ...tiers(AXE)]);
/**
 * The weapons that are loot: any but the two the bot has a use for, the one `regear` puts back and the best of Attack 60 the
 * route asks for, wieldable yet or not. None while it holds no weapon of its own that it can wield.
 */
const lootedWeapons = (v: PlanView): string[] => {
    const own = toWield(OWN_WEAPON, v);
    if (own === undefined) return [];
    const asked = tiers(SLAYER_WEAPON).find(w => v.held(w) > 0);
    return tiers({ best: 'weapon' }).filter(w => w !== own && w !== asked && !TOOL_WEAPONS.has(w));
};
/** `KEEP` as a restock uses it now: the Jail key has done its work once the Dusty key is held, looted weapons are banked, and what the task at `s` has no use for (`LEFT_BANKED`). */
const keepNow = (v: PlanView, s?: SlayerSpot): string[] => {
    // Left behind only for a task known not to take it, and in a bank whose contents are known: it is not bought twice.
    const left = s && v.bank(COINS) !== undefined ? LEFT_BANKED.filter(i => !s.gear?.some(g => g.item === i)) : [];
    const done = new Set([...(v.inv(DUSTY_KEY) > 0 ? [JAIL_KEY] : []), ...lootedWeapons(v), ...left]);
    return [...KEEP.filter(i => !done.has(i)), ...extrasWanted(v)];
};
/** What a stop in passing leaves in the pack beside the food: a restock's list, and what the way into the task's spot at `s` takes. */
const passKeep = (v: PlanView, s?: SlayerSpot) => [...keepNow(v, s), ...(s?.carry ?? [])];
/** What a stop at a bank would take out of the pack: all that a restock does not keep, the food aside. */
const bankable = (v: PlanView, s: SlayerSpot) => {
    const keep = passKeep(v, s);
    return v.state.inventory.filter(i => !keep.includes(i.name) && !FOOD.includes(i.name));
};
/** Enchanted gems beyond the one a task needs: a restock banks them. */
const spareGems = (v: PlanView) => Math.max(0, v.inv(GEM_ITEM) - 1);
/** Pack slots a restock leaves as they are, those of `but` not counted. */
const keptSlots = (v: PlanView, but: readonly string[] = [], spot?: SlayerSpot) => {
    const keep = keepNow(v, spot).filter(i => !but.includes(i));
    const spares = spareGems(v) + spareCures(v).reduce((n, s) => n + s.count, 0);
    return v.state.inventory.filter(i => keep.includes(i.name)).length - spares;
};
/** Pack slots a restock has for food and what it fetches: the food held and the loot are banked first. */
const restockSlots = (v: PlanView, spot?: SlayerSpot) => INVENTORY_SLOTS - keptSlots(v, [], spot);
const insideLadder = (l: Ladder, v: PlanView) => l.inside(v.x, v.z);
const hasAxe = (v: PlanView) => v.held(AXE) > 0;
/** Tiles around a ship's arrival tile that count as on its deck. */
const DECK_RADIUS = 5;
/** The boat leg of these islands whose deck (floor 1) the bot stands on after a crossing, if any: the gangplank leads off it. */
export const deckLeg = (isles: readonly Isle[], v: PlanView): Leg | undefined =>
    isles.flatMap(i => [i.in, i.out]).find(l => v.within({ x: l.deck.x, z: l.deck.z, radius: DECK_RADIUS, level: 1 }));
export const PAY_PHASE = 'pay-entry';
export const ALTAR_PHASE = 'altar';
/** What the drink phase counts when it fails: not tried again that run (a second failure in a row would end the plan). */
export const DRINK_FAILED = 'drinkFailed';
/** The Prayer points under this share of the level send the bot to an altar before the way into a dungeon that has none. */
const PRAYER_TOPUP_SHARE = 0.6;
/**
 * Any other protected fight is begun with this share of the level at least: a flicked fight drains about 2 points in 1,000 ticks, but one
 * begun at 0 has neither the protection nor Ultimate Strength (hellhounds then ate 36 fish in 13 kills, against 1 in 7 with the points up).
 */
const PRAYER_FLOOR_SHARE = 0.1;
export const ENTER_PHASE = 'enter-ladder';
/** The fee was paid (`paid`) and the entry not yet made (`entered`): the payment stands (the entry resets it). */
const paidPending = (v: PlanView) => v.count('paid') > v.count('entered');

// --- Lost fights: counted, not remembered by the last run -------------------------------------------------------
/** A fight was lost (`losing-fight`) and the bank trip that answers it has not been made (nor is there nothing to refill from). */
const recovering = (v: PlanView) => v.count('lost') > v.count('recovered') && (inCombat(v) || bankHasFood(v));
const losingFight = (v: PlanView) =>
    inCombat(v) && v.last?.code === 'losing-fight' && FIGHT_PHASES.includes(v.last.phase);
/** The one flee a recovery makes has been made. */
const fledOnce = (v: PlanView) => v.count('fled') >= v.count('lost');
const lostKey = (key: string) => `lost:${key}`;
const parkKey = (key: string) => `parked:${key}`;
/** Rerolls of the kind that answered its losses, and those that answered a park: a count each, as neither says anything of the other. */
const lossRerollKey = (key: string) => `rerolled-lost:${key}`;
const parkRerollKey = (key: string) => `rerolled-parked:${key}`;
/** The task's monster ended the fight on `losing-fight` `LOSS_LIMIT` times for each reroll made for that, and `LOSS_LIMIT` more. */
const lossParked = (s: SlayerSpot, v: PlanView) =>
    !TURAEL_KINDS.includes(s.key) && v.count(lostKey(s.key)) >= LOSS_LIMIT * (1 + v.count(lossRerollKey(s.key)));
/** The spot's fight reached nothing (targets caged or gone) or gained nothing (lib/gain-watch.ts), and the task has not been rerolled for that since. */
const unreached = (s: SlayerSpot, v: PlanView) => v.count(parkKey(s.key)) > v.count(parkRerollKey(s.key));
/** Rerolls of the kind made because its task is a slow one. */
const skippedKey = (key: string) => `skipped:${key}`;
/** Skips of the kind that no longer count against its next one: a task of another kind was done since (`assignCounts`). */
const forgivenKey = (key: string) => `forgiven:${key}`;
/** The skips of a kind that still count against its next one. */
const skipsMade = (key: string, v: PlanView) => v.count(skippedKey(key)) - v.count(forgivenKey(key));
/** Slow-task skips a kind gets before it is fought, unless a task of another kind is done in between. */
const MAX_SKIPS = 2;
/** A task of another kind than `key` was fought since the last reroll: it is done once a master gives the next one. */
const othersFoughtKey = (key: string, v: PlanView) => `others-fought:${key}@${v.runs('reroll')}`;
/**
 * A skip reroll of this kind ended `failed` (not a stop or an interrupt: those leave the reroll to be tried again): the slow-task
 * skip is not tried again for it and the fight goes on instead. Permanent for the run's kind, deliberately: no retry loop.
 */
export const missedKey = (key: string) => `reroll-missed:${key}`;
/** The same for the present assignment alone (they are numbered by the master's): what a crowd's reroll goes by. */
export const missedNowKey = (key: string, v: PlanView) => `${missedKey(key)}@${v.runs(ASSIGN_PHASE)}`;
/**
 * Entries one assignment may make into a dungeon that charges a fee: the first, and one more after a flee or a lost fight; a third
 * would be paid for a task the kit cannot finish, so it is parked (rerolled) instead.
 */
export const MAX_ENTRIES = 2;
/** Coins the pack and bank must hold beyond the fee and fares of an entry: the fish and the gem a trip and its reroll still cost. */
export const ENTRY_COIN_RESERVE = 300;
// --- Quest spots: the Tower and Canifis, behind the holy barrier -------------------------------------------------
/** The ways out of Morytania made: the trapdoor's climbs and the casts that landed. */
const exits = (v: PlanView) => v.runs(EXIT_PHASE) + v.count(CAST_OUT_COUNT);
/** The barrier was refused again after Drezel's talk: the attempt is the only test (the client never sees the quest stage). */
const denied = (v: PlanView) => !inMorytania(v) && v.runs(DREZEL_PHASE) > 0 && v.runs(BARRIER_PHASE) > exits(v) + 1;
/**
 * The teleport out of Morytania the pack holds the runes and the level for (Lumbridge first: the way on to Zanaris is
 * short from there), and the last phase did not fail (a cast that failed once is not tried again). The walker plans no
 * way out of Morytania on its own (no ground route to a tile outside it), so it never casts from there: the plan does.
 */
const castOut = (v: PlanView): (typeof CAST_OUTS)[number] | undefined => {
    if (v.lastFailed()) return undefined;
    return CAST_OUTS.find(name => castable(v, name));
};
/** The pack and level cast that teleport now (a worn staff stands in for its rune). */
const castable = (v: PlanView, name: keyof typeof TELEPORTS) =>
    v.level('Magic') >= TELEPORTS[name].level && missingSpellRunes(v.state, TELEPORTS[name]).length === 0;
/** Tiles between two places as the crow flies, an underground one by the surface above it. */
const apart = (a: { x: number; z: number }, b: { x: number; z: number }) =>
    Math.max(Math.abs(a.x - b.x), Math.abs(surfaceZ(a.z) - surfaceZ(b.z)));
/** The pack and level cast a teleport from the spot that lands nearer its bank, as `teleportToward` asks. Ardougne's does not count: its scroll cannot be seen. */
const castsAway = (s: SlayerSpot, v: PlanView) => {
    const bank = bankArea(s.bank);
    return LEAVE_TELEPORTS.some(
        t => t.quest === undefined && castable(v, t.name) && apart(TELEPORTS[t.name].dest, bank) < apart(s.area, bank),
    );
};
/** The barrier was tried without a pass since and Drezel has not been talked to this run: his barrier talk (stage 60 -> 61) is due. */
const drezelDue = (v: PlanView) => v.runs(DREZEL_PHASE) === 0 && v.runs(BARRIER_PHASE) > exits(v);

// --- Gear -------------------------------------------------------------------------------------------------------
const gearHeld = (g: Gear, v: PlanView) => (g.slot === 'stack' ? v.inv(g.item) >= (g.min ?? 1) : held(v, g.item));
/** What a restock that was to fetch such a piece counts under, once it has ended `done`: with it still not held, it is bought. */
const gearFetchedKey = (v: PlanView) => `gear-fetched:${v.runs(ASSIGN_PHASE)}`;
/**
 * A piece the bank is known to hold and the pack lacks: a restock fetches it. A failed one says nothing of the bank: it is tried
 * again, within the phase's `maxFails`.
 */
const gearBanked = (g: Gear, v: PlanView) =>
    LEFT_BANKED.includes(g.item) && !held(v, g.item) && (v.bank(g.item) ?? 0) > 0 && v.count(gearFetchedKey(v)) === 0;
const gearCost = (g: Gear) => g.cost * (g.take ?? 1);
/** Coins the bank may add: whatever it was last seen holding, or unknown (counts as enough). None in Morytania: the bank is beyond the barrier. */
const bankCoins = (v: PlanView) => (inMorytania(v) ? 0 : (v.bank(COINS) ?? Infinity));
/**
 * The coins to buy a piece with: its full-shelf price, which the errand does with on coins already in the pack until it
 * has failed; one that goes to the bank for them (`draw`), or has failed, takes what a shelf others have emptied asks too, as
 * far as the bank is known to have it.
 */
const gearCoins = (g: Gear, v: PlanView, draw: boolean) => {
    const most = Math.min(g.atEmpty ?? 0, v.inv(COINS) + (inMorytania(v) ? 0 : (v.bank(COINS) ?? 0)));
    return draw ? Math.max(gearCost(g), most) : gearCost(g);
};
/** The most one costs, the last on the shelf. */
const gearLimit = (g: Gear) => Math.max(g.cost, Math.ceil((g.atEmpty ?? 0) / (g.take ?? 1)));
/** Failed gear errands in one assignment after which a task that can be rerolled is, instead of tried again. */
export const BUY_TRIES = 2;
/**
 * The most times in a row a gear errand fails before the plan ends on it. The count is per phase name, across assignments,
 * and cleared only when that errand succeeds: failures of rerolled tasks add to it.
 */
export const GEAR_MAX_FAILS = 8;
const keyGettable = (s: SlayerSpot, v: PlanView) => s.item === DUSTY_KEY && v.combatLevel >= JAILER_COMBAT;
/** The phases of the Jailer errand: a key that is still missing after one of them is not coming from the bank. */
const KEY_ERRAND_PHASES = ['key-jailer', 'key-velrak', 'key-cell'];
/**
 * The bank holds a Dusty key the pack lacks (a key is never used up: the gate only checks it), or has not been seen:
 * then one restock looks before the errand is made.
 */
const keyInBank = (s: SlayerSpot, v: PlanView) =>
    // not mid-errand (the Jail key held): finishing it is shorter than the walk to a bank
    s.item === DUSTY_KEY && !held(v, s.item) && (v.bank(s.item) ?? (held(v, JAIL_KEY) ? 0 : 1)) > 0;
/**
 * The spot's Dusty key is not in the pack but the bank holds one: a restock fetches it instead of the Jailer errand (~900 ticks and a
 * fight that may find no Jailer). Once only: not again right after a restock (done or failed) or after a phase of the errand, which
 * means the pack still lacks the key (the bank read is stale or the pack had no slot) and the errand takes over. That bounds the
 * detour to one restock per errand attempt; `key-jailer`'s own fail streak bounds the errand.
 */
const keyBanked = (s: SlayerSpot, v: PlanView) =>
    keyInBank(s, v) &&
    !v.lastFailed(RESTOCK_PHASE, ...KEY_ERRAND_PHASES) &&
    !v.lastDone(RESTOCK_PHASE, ...KEY_ERRAND_PHASES);
/** Inside the spot's dungeon, or past the gate that took the pass, the way in has been paid for: what it used up is not needed. */
const carryUsed = (s: SlayerSpot, v: PlanView, item: string) =>
    // Worn for the fight (a bow, its arrows, the shield), not used up.
    worn(v, item) ||
    (s.ladder !== undefined &&
        (insideLadder(s.ladder, v) ||
            (s.ladder.pastGate?.(v.x, v.z) === true && s.ladder.gateItems?.includes(item) === true) ||
            // The rope just used on the entrance: the climb that follows needs none.
            (item === s.ladder.down?.rope && v.lastDone('rope'))));
const onIsle = (isle: Isle, v: PlanView) => isle.inside(v.x, v.z);
/** Coins both boat legs of an island cost: there and back. */
const roundTripFare = (isle: Isle) => isle.fare * 2;
/**
 * Coins a spot's boat legs still cost: both from the mainland, the way back once on the island. None inside its dungeon (a
 * ladder spot's: the way in is paid by then, and the way out of the island is paid at the next restock).
 */
const isleFare = (s: SlayerSpot, v: PlanView) =>
    !s.isle || (s.ladder !== undefined && insideLadder(s.ladder, v))
        ? 0
        : onIsle(s.isle, v)
          ? s.isle.fare
          : roundTripFare(s.isle);
/** The fee of the spot's dungeon (paid to an NPC on the island each entry) still to pay: not once paid, nor inside. */
const feeDue = (s: SlayerSpot, v: PlanView) =>
    !s.ladder?.fee || insideLadder(s.ladder, v) || (s.isle !== undefined && onIsle(s.isle, v) && paidPending(v))
        ? 0
        : s.ladder.fee.coins;
/** The coins the way into a spot asks of the pack where the bot stands: the fee unless paid, and the fares still to sail. */
const entryCoins = (s: SlayerSpot, v: PlanView) => feeDue(s, v) + isleFare(s, v);
/** The way into a ladder spot's dungeon needs what the pack lacks: an axe for the vines, the coins of the fee and the fares. */
const carryDue = (s: SlayerSpot, v: PlanView) =>
    keyBanked(s, v) ||
    (s.gear ?? []).some(g => gearBanked(g, v)) ||
    (s.carry ?? []).some(i => v.inv(i) === 0 && !carryUsed(s, v, i)) ||
    v.inv(COINS) < entryCoins(s, v) ||
    (s.ladder?.axe === true && !insideLadder(s.ladder, v) && !hasAxe(v));
/** The item and gear the fight needs are in hand (what `ready` allows the plan to fetch is not yet). */
const equipped = (s: SlayerSpot, v: PlanView) =>
    (s.item === undefined || held(v, s.item)) && (s.gear ?? []).every(g => gearHeld(g, v)) && !carryDue(s, v);
/**
 * A `swarm` spot's `min` by what the food heals, as the walk out is eaten for: the fight goes on while a bite of the best food held still
 * leaves what one Swordfish fewer than `min` heal (6 of them, or 12 Trout). In fish, like the rest: as many as the pack holds when they do.
 */
const swarmFood = (s: SlayerSpot, v: PlanView) => {
    const best = fishHealing(1).find(f => v.inv(f) > 0);
    return fishFor(v, reserveHp(s.food.min) + (best ? foodHeal(best) : RESERVE_BITE), true);
};
/** A trip to a `swarm` spot is made on twice the reserve at least: with less, most of what is packed is only carried there and back. */
const loadHp = (s: SlayerSpot) => 2 * reserveHp(s.food.min);
/** Tiles around a `swarm` spot's area where its trip has begun: the Slayer Tower, far from the bank in Canifis. */
const SWARM_FIELD = 30;
/** The trip to a `swarm` spot has begun: what is left of its load decides nothing but when the fight ends. */
const onSwarmField = (s: SlayerSpot, v: PlanView) =>
    v.within({ x: s.area.x, z: s.area.z, radius: s.area.radius + SWARM_FIELD });
/**
 * The pack is no load for a `swarm` spot's trip, and its bank is still nearer than the spot: it is filled up there first. At the spot
 * the fight goes on down to `minFood`; before Morytania the bank there is still to come.
 */
const loadShort = (s: SlayerSpot, v: PlanView) =>
    s.swarm === true && inMorytania(v) && !onSwarmField(s, v) && packHp(v, fishHealing(1)) < loadHp(s);
/**
 * Fish a fight starts with at least, and leaves at. A flicked fight takes fewer, except at a quest spot: its way out (the
 * Tower's stairs, past hunters of other styles) is made on that buffer, flicked or not.
 */
const baseFood = (s: SlayerSpot, v: PlanView) => {
    if (s.swarm) return swarmFood(s, v);
    if (s.key === 'hill giants' && v.combatLevel < 56) return HUNTED_MIN_FOOD;
    // A `toll` spot keeps its whole reserve for the walk out, which a bot that can teleport does not make.
    return fightFood(s.food.min, {
        reserve: s.quest !== undefined || (s.toll !== undefined && !castsAway(s, v)),
        flicked: flickReady(s.attack, v),
    });
};
/** Fish the fight at the spot goes on with: fewer than it starts with for a hale bot no hit gets through to, as only loot has taken them. */
const leaveFood = (s: SlayerSpot, v: PlanView, min: number) => {
    // The way out leads through the hazard again: with neither the points nor the shield for it, it is made on food.
    const wayOut = s.way === undefined || wayProtected(v.state, s.way);
    const spared =
        s.quest === undefined && s.toll === undefined && s.ladder === undefined && wayOut && flickReady(s.attack, v);
    // A bot that must walk out keeps the spot's whole floor.
    const hale =
        wayOutCast(v) !== undefined && v.within(s.area) && !poisonedNow(v) && v.hp.current >= HALE_HP_SHARE * v.hp.max;
    return spared && hale ? Math.min(min, HALE_FOOD) : min;
};
/**
 * Bites for the poison on the walk out of a spot that poisons, where the pack holds neither a cast toward its bank nor a cure. At
 * most half of what it has room for over `floor` (the fight's own food and what the way there takes), so that a full pack still has
 * food to fight on and wants no second restock; and no more than pack and bank hold over it, as nothing could bring the rest.
 */
const poisonFood = (s: SlayerSpot, v: PlanView, floor: number) => {
    if (!s.poisons || castsAway(s, v) || heldAntidote(v) !== undefined) return 0;
    const pack = v.inv(ANY_FOOD);
    const room = Math.floor((pack + v.free - floor) / 2);
    const owned = pack + (bankedFood(v, ANY_FOOD) ?? Infinity) - floor;
    return Math.max(0, Math.min(bitesFor(POISON_WALK_HP, v), room, owned));
};
/**
 * The least food the spot's fight goes on with. With a dangerous `way` ahead also what brings the bot to the Hitpoints the way
 * asks for, on top of the food the fight leaves at: too hurt and too short for it, the bot turns back for the restock.
 */
const minFood = (s: SlayerSpot, v: PlanView) => {
    const short = s.way ? wayShort(v.state, s.way) : 0;
    const floor = baseFood(s, v) + (short === 0 ? 0 : bitesFor(short, v));
    return floor + poisonFood(s, v, floor);
};
/** Bites of the best food held (a Trout with none) that heal `hp`. */
const bitesFor = (hp: number, v: PlanView) => Math.ceil(hp / foodHeal(packFoods(v)[0]?.name ?? FISH.at(-1)!));
/**
 * A kebab's bite can heal nothing, so at some spots only sure food (`SURE_FOOD`) may carry the fight: a monster whose hardest
 * hit is over a fifth of the account's Hitpoints level, or a `sureFood` spot. A Turael kind is exempt: it cannot be
 * rerolled, so refusing its spot would strand the plan.
 */
const sureOnly = (s: SlayerSpot, v: PlanView) =>
    !TURAEL_KINDS.includes(s.key) && (s.sureFood === true || (npcMaxHit(s.target) ?? 0) > v.level('Hitpoints') / 5);
/** The sure food such a spot wants in the pack and the bank before kebabs may make up a trip's food. */
const tripFloor = (s: SlayerSpot, v: PlanView) => Math.max(MIN_TRIP_FISH, minFood(s, v));
/** The food a trip is begun with at the least, pack and bank together. */
const tripNeed = (s: SlayerSpot | undefined, v: PlanView) =>
    // Where only the fish count they are over the trip's floor, which can be under the spot's `min` (a flicked fight).
    s && fishOnly(s, v)
        ? { item: SURE_FOOD, count: tripFloor(s, v) }
        : { item: ANY_FOOD, count: Math.max(MIN_TRIP_FISH, s?.food.min ?? 0) };
const kebabsOwned = (v: PlanView) => v.inv(KEBAB) + (v.bank(KEBAB) ?? 0) > 0;
/** A bank never seen open counts as enough. */
const enoughFish = (s: SlayerSpot, v: PlanView) =>
    v.inv(SURE_FOOD) + (bankedFood(v, SURE_FOOD) ?? Infinity) >= tripFloor(s, v);
/** Kebabs do not keep the bot from fighting the spot. A stock with none is left to the food checks. */
const kebabsEnough = (s: SlayerSpot, v: PlanView) => !sureOnly(s, v) || !kebabsOwned(v) || enoughFish(s, v);
/**
 * Only sure food counts for the spot's trip. With too little of it the task is rerolled instead, and every food
 * counts for that walk, or a restock would loop.
 */
const fishOnly = (s: SlayerSpot, v: PlanView) => sureOnly(s, v) && kebabsOwned(v) && enoughFish(s, v);
/** Underground tiles are 6400 north of the surface above them (the dungeons' z 9400-9999). */
const surfaceZ = (z: number) => (z >= 6400 ? z - 6400 : z);
/**
 * Matches any wielded item whose name has the word staff (Staff of fire, Mystic staff, Magic staff, ...; "Battlestaff" is one word and
 * not matched). The Dramen staff takes its place, and the kit's weapon goes on after Zanaris.
 */
const MAGE_STAFF = /\bstaff\b/i;
/**
 * The Dramen staff may be wielded: the weapon slot is empty, holds a weapon the kit puts back, a piece of Slayer gear or the staff
 * itself. Any other weapon would go to the pack, be deposited by the restock and never be restored.
 */
const staffWieldable = (v: PlanView) => {
    const occupant = v.state.equipment.find(i => i.slot === WORN_SLOTS.weapon);
    return (
        occupant === undefined ||
        MAGE_STAFF.test(occupant.name) ||
        tiers(OWN_WEAPON).includes(occupant.name) ||
        [...SLAYER_GEAR, STAFF_GEAR, BOW_GEAR].some(g => g.slot === 'weapon' && exactName(g.item).test(occupant.name))
    );
};

/**
 * An NPC of that name is on the bot: one attacking it (even from farther off: the engine refuses a wait or a talk under that attack),
 * else one within `reach` tiles (and, with `flagged`, only while the combat flag is set: a stray beside a bot at peace is not on it).
 */
export const onMe = (v: PlanView, name: string, reach: number, flagged = false) =>
    v.attackedBy(name) > 0 || ((!flagged || inCombat(v)) && v.npcs(name, reach) > 0);
/** The spot's monster is on the bot (beside it, or attacking it). */
const besideOrAttacking = (s: SlayerSpot, v: PlanView) => targetsOf(s).some(name => onMe(v, name, 3));
/** One of the spot's monsters attacks the bot. */
const attackedAt = (s: SlayerSpot, v: PlanView) => targetsOf(s).some(name => v.attackedBy(name) > 0);
/** The arrows a restock takes for a shot spot's task. */
const arrowsFor = (shoot: Shoot, v: PlanView) => shoot.arrowsPerKill * (v.slayer?.left ?? 0);
/**
 * The bow and the arrows for the kills left are the bot's (worn, held, or banked; a bank not seen
 * open yet may hold them, and one look settles it). At the spot any arrow will do: the
 * task is not moved elsewhere for the last few.
 */
const canShoot = (s: SlayerSpot, shoot: Shoot, v: PlanView) => {
    const wornCount = v.state.equipment.find(i => exactName(shoot.ammo).test(i.name))?.count ?? 0;
    const here = v.inv(shoot.ammo) + wornCount;
    return (
        v.level('Ranged') >= shoot.level &&
        // The bow takes the weapon off: only for one `regear` puts back.
        staffWieldable(v) &&
        (held(v, shoot.weapon) || (v.bank(shoot.weapon) ?? 1) > 0) &&
        ((v.within(s.area) && here > 0) || here + (v.bank(shoot.ammo) ?? Infinity) >= arrowsFor(shoot, v))
    );
};
/** The Dragonfire shield is the bot's: held, or banked (a bank not seen open yet may hold it). */
const hasShield = (v: PlanView) => held(v, ANTI_DRAGON_SHIELD) || (v.bank(ANTI_DRAGON_SHIELD) ?? 1) > 0;
/** The task's spot: of several for one kind whose bow or shield the bot has, the first its combat level allows (listed best first), else the first of them. */
export const bestSpot = (spots: readonly SlayerSpot[], v: PlanView): SlayerSpot | undefined => {
    const own = spots.filter(
        s =>
            s.key === v.slayer?.key &&
            (!s.shoot || canShoot(s, s.shoot, v)) &&
            // The adults pay for their bones: with Prayer 99 their task is rerolled and the babies' is not (yield.ts).
            (!s.shield || (hasShield(v) && v.level('Prayer') < 99)),
    );
    const strong = own.filter(s => v.combatLevel >= s.minCombat);
    // One that other players do not hold comes first, unless the few kills left cost less where the bot stands than the way there; with
    // every one of them held the reroll decides (`crowdedOut`).
    const free = strong.find(s => !heldBy(s, v));
    if (!free) return strong[0] ?? own[0];
    const here = strong.find(s => v.within(s.area) && heldBy(s, v));
    if (here) return movePays(here, free, v) ? free : here;
    // The task goes on in the room it was begun in: neither a count of far-off players nor a crowd forgotten calls the bot back.
    const begun = strong.find(s => s.target === free.target && !heldBy(s, v) && v.workedAt(paceOf(s)));
    return begun ?? lessCrowded(free, strong, v);
};
/** What the kills left cost at a spot not worked at yet, by the players the world feed counts there. */
interface CrowdAhead {
    crowd: CrowdSeen;
    kills: number;
    xp: number;
    /** Ticks of the kills left and the way, among those players and with the spot to oneself. */
    ticks: number;
    alone: number;
}
/** Undefined without a count, for a kind with no row, and once the bot has worked there: then it goes by what it sees (`outpaced`). */
const crowdAhead = (s: SlayerSpot, v: PlanView): CrowdAhead | undefined => {
    const row = KIND_YIELD[s.kind ?? s.key];
    const xp = xpLeft(s, v);
    if (!row || !s.spawns || xp === undefined || v.slayer?.key !== s.key || v.workedAt(paceOf(s))) return undefined;
    const crowd = v.crowdAt(s.area);
    if (!crowd) return undefined;
    const kills = xp / row.xp;
    const at = { spawns: s.spawns, prayerDone: v.level('Prayer') >= 99 };
    return {
        crowd,
        kills: Math.ceil(kills),
        xp,
        ticks: sharedTaskTicks(row, kills, { ...at, players: crowd.players }),
        alone: sharedTaskTicks(row, kills, { ...at, players: 0 }),
    };
};
/** Those players make the kills left dearer than a reroll by the margin, which they would not be alone. */
const tooMany = (c: CrowdAhead, v: PlanView): boolean => {
    const prayerDone = v.level('Prayer') >= 99;
    return rerollPays(c.xp, c.ticks - CROWD_MARGIN_TICKS, prayerDone) && !rerollPays(c.xp, c.alone, prayerDone);
};
/** Other players hold the spot (`outpaced`), as seen there; seen in an earlier task only, a count of now that finds too few of them says they have gone. */
const heldBy = (s: SlayerSpot, v: PlanView): ReturnType<PlanView['outpaced']> => {
    const crowd = v.outpaced(paceOf(s));
    const c = crowd && crowdAhead(s, v);
    return c && !tooMany(c, v) ? undefined : crowd;
};
/** Tiles from a spot within which an underground bot is in its dungeon: past the longest way in (110, the Fremennik cave to its Kurasks), short of the next dungeon. */
const DUNGEON_REACH = 130;
/** The way to the spot is paid for: the bot is in its dungeon, on its island, or for a spot in Morytania past the barrier. */
const entered = (s: SlayerSpot, v: PlanView): boolean =>
    (s.ladder !== undefined && insideLadder(s.ladder, v)) ||
    (s.isle !== undefined && onIsle(s.isle, v)) ||
    (s.quest !== undefined && inMorytania(v)) ||
    (s.area.z >= UNDERGROUND_Z && v.within({ x: s.area.x, z: s.area.z, radius: DUNGEON_REACH }));
/**
 * `first`, or another spot of the same monster when the players counted at `first` cost more than that one, its own players and the way
 * there. Not another monster of the task: the Blue dragons' adults have one or two players for some minutes, and leaving them for the
 * babies was the worse choice in four of five of the counts recorded 2026-12-23.
 */
const lessCrowded = (first: SlayerSpot, spots: readonly SlayerSpot[], v: PlanView): SlayerSpot => {
    const there = crowdAhead(first, v);
    if (!there || there.ticks <= there.alone) return first;
    // The way in is paid: only another room of the same dungeon is worth a turn.
    const inside = entered(first, v);
    let best = first;
    let least = there.ticks - CROWD_MARGIN_TICKS;
    for (const s of spots) {
        if (s === first || s.target !== first.target || heldBy(s, v) || (inside && !entered(s, v))) continue;
        const c = crowdAhead(s, v);
        const ticks = c && c.ticks + wayTicks(first, s);
        if (ticks === undefined || ticks >= least) continue;
        best = s;
        least = ticks;
    }
    return best;
};
/** Ticks from one spot of a task to another, roughly: one a tile as the crow flies, twice what running takes. A dungeon lies under its surface. */
const wayTicks = (a: SlayerSpot, b: SlayerSpot) =>
    Math.max(Math.abs(a.area.x - b.area.x), Math.abs((a.area.z % UNDERGROUND_Z) - (b.area.z % UNDERGROUND_Z)));
/** The kills left cost more at `here`, at the rate it makes, than the way to `there` and the same kills at the planned rate. */
const movePays = (here: SlayerSpot, there: SlayerSpot, v: PlanView): boolean => {
    const crowd = heldBy(here, v);
    const xp = xpLeft(here, v);
    if (!crowd || crowd.measured === 0 || xp === undefined) return true;
    return xp / crowd.measured > wayTicks(here, there) + xp / plannedRate(paceOf(there))!;
};
/** What a spot's fight should pay (`Phase.pace`): its row of yield.ts, or the low rate any kind makes. */
export const paceOf = (s: SlayerSpot): PaceSpec => ({
    key: `${s.key} ${s.target} ${s.area.x},${s.area.z}`,
    skill: 'Slayer',
    unit: KIND_YIELD[s.kind ?? s.key] ?? { xp: UNKNOWN_KIND_XP_PER_TICK, ticks: 1 },
    target: s.target,
    area: s.area,
});
/** The Slayer XP the kills left still pay, undefined for a kind whose kill has no figure. The master's count goes down by the kills since. */
const xpLeft = (s: SlayerSpot, v: PlanView): number | undefined => {
    const kill = killXp(s.kind ?? s.key);
    if (kill === undefined || !v.slayer) return undefined;
    const since = v.slayer.xp === undefined ? 0 : (findSkill(v.state, 'Slayer')?.experience ?? 0) - v.slayer.xp;
    // By the XP alone where the memory did not see the states between: a shared kill then counts half.
    const kills = Math.max(killsSince(v.slayer, kill), since / kill);
    return Math.max(kill, (v.slayer.left - kills) * kill);
};
/** The verdict on a kind with no row, by what its task has made since the first kill. */
const ownVerdictOf = (s: SlayerSpot, v: PlanView) => {
    const kind = s.kind ?? s.key;
    const [paid, xp, kill] = [v.slayer?.paid, xpLeft(s, v), killXp(kind)];
    if (!paid || xp === undefined || kill === undefined) return undefined;
    const since = (skill: 'Slayer' | 'Prayer', from: number) => (findSkill(v.state, skill)?.experience ?? from) - from;
    const made = {
        ticks: v.state.tick - paid.tick,
        xp: since('Slayer', paid.slayer),
        prayer: since('Prayer', paid.prayer),
    };
    return ownVerdict(kind, xp / kill, made, v.level('Prayer') >= 99);
};
/** The food figures of a flicked fight at the spot on the tick length seen so far, or none: the full amount. */
const flickedCost = (s: SlayerSpot, v: PlanView) =>
    FLICKED_COST[s.kind ?? s.key]?.[v.count(QUICK_TICKS) > 0 ? 'quick' : 'slow'];
/**
 * The HP the food of a flicked trip must cover for the kills left, or undefined where the trip takes the full amount: no
 * figure, unflicked, the prayer points low (the flick may run dry on the trip), or a fight lost to this monster before.
 */
const tripHp = (s: SlayerSpot, v: PlanView): number | undefined => {
    const cost = flickedCost(s, v);
    const points = v.state.prayers?.prayerPoints ?? 0;
    if (!cost || !v.slayer || !flickReady(s.attack, v) || v.count(lostKey(s.key)) > 0) return undefined;
    if (points < Math.max(FLICK_TRIP_POINTS, PRAYER_FLOOR_SHARE * v.level('Prayer'))) return undefined;
    return cost.reserve + cost.kill * v.slayer.left;
};
/**
 * The HP loot leaves food for, on top of the fight's minimum: `LOST_MARGIN` times what the kills left took at worst, less the HP
 * the bot can lose before it eats. Where `lost` is not known, or a fight has shown it wrong (`ATE_LOW`), the whole of `trip`, the
 * restock's figure (Cave crawlers need it).
 */
const roomHp = (s: SlayerSpot, v: PlanView, trip: number): number => {
    const lost = flickedCost(s, v)?.lost;
    if (!lost || v.count(ATE_LOW) > 0) return trip;
    const worst = Math.max(lost.ten, (lost.fifty / 50) * (v.slayer?.left ?? 0));
    return LOST_MARGIN * worst - Math.max(0, v.hp.current - EAT_BELOW * v.hp.max);
};
/**
 * The food loot is never eaten for: what the kills left can cost on top of the fight's minimum, where that is known. At the
 * minimum alone the next hits end the fight with a bank trip all the same (Cave crawlers, 2026-12-23: 10 Tuna eaten for herbs, then
 * a trip); with the restock's figure where nothing hits, herbs lie (Cockatrices, 2026-12-23: 12 food held, 14 kept, none eaten).
 */
const roomFood = (s: SlayerSpot, v: PlanView): number => {
    const trip = tripHp(s, v);
    const hp = trip === undefined ? undefined : roomHp(s, v, trip);
    const floor = minFood(s, v);
    if (hp === undefined) return floor;
    let short = hp;
    let kept = floor;
    // Strongest first, as the restock takes it.
    for (const f of FOODS)
        for (let n = v.inv(f); n > 0 && short > 0; n--) {
            short -= foodHeal(f);
            kept++;
        }
    return short > 0 ? INVENTORY_SLOTS : Math.min(INVENTORY_SLOTS, kept);
};
/** Bones worth their 6 to 7 ticks: 375 XP and up, against the 27 a tick of the Bone Yard. Plain Bones (112.5) lose 2 to 3
 * ticks each (c6fresh1's whole block, 2026-12-23: wiki/skills/prayer.md). */
const WORTH_BURYING: ('Big bones' | 'Babydragon bones' | 'Dragon bones')[] = [
    'Big bones',
    'Babydragon bones',
    'Dragon bones',
];
/** Herbs and roots worth a slot that a kill of the kinds with a herb table leaves, the least of them (Cockatrices, Kurasks, Turoths). */
const HERBS_A_KILL = 1 / 8;
/** How far off a bank is still passed, and what a visit takes besides the way: a deposit and a withdrawal. */
const PASS_TILES = 25;
const PASS_BANK_TICKS = 8;
let walker: Account | undefined;
const walkTicks = legEstimator(() => walker!);
/** Run ticks a stop at `by` adds to the way from where the bot stands to `to`; there and back where no way on is known. */
const ticksAside = (s: BotWorldState, by: { x: number; z: number }, to: { x: number; z: number }): number => {
    walker = accountOf(s);
    const here = { level: s.player!.level, x: s.player!.worldX, z: s.player!.worldZ };
    const [bank, spot] = [
        { level: 0, x: by.x, z: by.z },
        { level: 0, x: to.x, z: to.z },
    ];
    const aside = walkTicks(here, bank);
    if (aside === undefined) return Infinity;
    const [plain, onward] = [walkTicks(here, spot), walkTicks(bank, spot)];
    return plain === undefined || onward === undefined ? 2 * aside : aside + onward - plain;
};
/** Kills left from which the bones' slot is worth a fish (about 25 ticks): a buried bone saves about 8. */
const BONE_SLOT_KILLS = 4;
/**
 * What the pack of a fight keeps, all in one place. First the food (`roomFood`). Then one slot for the bones worth burying: a pack
 * with none free drops what is worth nothing (`junk`) or eats one fish for it, though `roomFood` would keep that fish, but never one of the fight's
 * minimum (Baby blue dragons, c6fresh2, 2026-12-23: 137 kills with a full pack, no bone taken). Every other slot is loot's, and the
 * food above `roomFood` that of the herbs and what else the route needs (`ROOM_LOOT`).
 */
const packRoom = (s: SlayerSpot, v: PlanView) => {
    // A bury costs ticks for nothing once Prayer is 99.
    const buryBones = s.bones === true && v.level('Prayer') < 99;
    const { loot, lootNear, lootLeast, lootMakeRoom } = slayerLoot(s, v);
    const lootJunk = junk(v);
    const food = roomFood(s, v);
    const noSlot = v.free === 0 && ![...lootJunk, ...WORTH_BURYING].some(i => v.inv(i) > 0);
    const forBones = buryBones && noSlot && (v.slayer?.left ?? 0) >= BONE_SLOT_KILLS;
    const makeRoom = buryBones ? 'eat' : lootMakeRoom;
    return {
        loot,
        lootNear,
        ...(makeRoom && { lootMakeRoom: makeRoom, roomFor: ROOM_LOOT }),
        lootLeast,
        lootJunk,
        roomFood: forBones ? Math.min(food, Math.max(minFood(s, v), v.inv(ANY_FOOD) - 1)) : food,
        buryBones,
        bones: WORTH_BURYING,
        boneSlot: true,
    };
};
/** What a poison takes on the walk to a `way`: about 200 ticks from Falador, 5 or 6 HP every 30 (c6fresh1, 2026-12-23). */
const POISON_ON_THE_WAY = 40;
/** The HP the food must make up on the walk to the spot's `way`, nothing for a hale bot. */
const wayFood = (s: SlayerSpot, v: PlanView) =>
    s.way ? Math.max(0, wayHp(v.state, s.way) - v.hp.current) + (poisonedNow(v) ? POISON_ON_THE_WAY : 0) : 0;
/** The dangerous ways of the spots, for the plan (`PlanDef.ways`). */
export const slayerWays = (): Way[] => {
    const ways = [...new Set(SLAYER_SPOTS.flatMap(s => s.way ?? []))];
    // Behind the blue dragons are the black ones, off every walk's way: for a bot that is among them already.
    return ways.includes(BLUE_DRAGONS_WAY) ? [...ways, BLACK_DRAGONS_WAY] : ways;
};
/* oxlint-disable unicorn/consistent-function-scoping */
export function slayerRules() {
    const spotOf = (v: PlanView): SlayerSpot | undefined => bestSpot(SLAYER_SPOTS, v);
    /** What counts as food for the current task's trip. */
    const tripFood = (v: PlanView): Intent => {
        const s = spotOf(v);
        return s && fishOnly(s, v) ? SURE_FOOD : ANY_FOOD;
    };
    /** The food in the pack that counts. */
    const foodN = (v: PlanView) => v.inv(tripFood(v));
    /** The food the bank is known to hold (0 until it was seen open: a top-up needs it seen, a restock does not). */
    const bankFood = (v: PlanView) => bankedFood(v, tripFood(v)) ?? 0;
    /**
     * `minFood` as far as a restock can fill it: a hurt bot's crowded pack holds fewer fish than its way asks for, and the restock
     * would be due again at once. It sets out on what fits, eats that on the way, and turns back for more if it must.
     */
    const minNow = (s: SlayerSpot, v: PlanView) => {
        const [min, base] = [minFood(s, v), baseFood(s, v)];
        if (min === base) return base;
        const id = bankNow(v);
        return Math.min(min, Math.max(base, restockTake(v, id, foodTake(v, id))));
    };
    const leaveNow = (s: SlayerSpot, v: PlanView) => leaveFood(s, v, minNow(s, v));
    /** A fight is left: the food is under what it goes on with, or the fish are too few and only kebabs make it up. */
    const fightSpent = (s: SlayerSpot, v: PlanView) => foodN(v) < leaveNow(s, v) || !kebabsEnough(s, v);
    const ladders = [
        ...new Map(SLAYER_SPOTS.flatMap(s => (s.ladder ? [[s.ladder.name, s.ladder] as const] : []))).values(),
    ];
    const isles = [...new Map(SLAYER_SPOTS.flatMap(s => (s.isle ? [[s.isle.name, s.isle] as const] : []))).values()];
    /** The ladder whose dungeon the bot stands in. */
    const ladderHere = (v: PlanView) => ladders.find(l => insideLadder(l, v));
    /** The island of the plan's spots the bot stands on: no walk leaves it (a boat does). */
    const isleHere = (v: PlanView) => isles.find(i => onIsle(i, v));
    /** Not inside a ladder's dungeon or on an island: a walk out of one ends `no-connector` / `no-path` (its floor is off the graph). */
    const outside = (v: PlanView) => ladderHere(v) === undefined && isleHere(v) === undefined;
    const rerolls = (s: SlayerSpot) => !TURAEL_KINDS.includes(s.key);

    /**
     * The task just ended (the completion message) at a fight that left monsters on the bot: the spot of any non-ladder kind whose monster
     * attacks the bot, else stands beside it. It matches any such spot, deliberately: `v.slayer` is null once the task ended, so the task's kind is gone.
     * The `finish` fight that took them on and found none left (`no-attackers`) does not arm it again, unless one has begun to attack since.
     */
    const leftover = (v: PlanView): SlayerSpot | undefined =>
        v.slayer === null &&
        inCombat(v) &&
        v.last !== null &&
        // Also after the antidote drunk right after that fight: the monsters are still on the bot.
        (FIGHT_PHASES.includes(v.last.phase) || v.last.phase === ANTIDOTE_PHASE) &&
        !(v.last.phase === 'finish' && v.last.code === 'no-attackers' && attackers(v.state).length === 0)
            ? // One that attacks the bot, before one that merely stands beside it.
              (SLAYER_SPOTS.find(s => !s.ladder && attackedAt(s, v)) ??
              SLAYER_SPOTS.find(s => !s.ladder && besideOrAttacking(s, v)))
            : undefined;
    /** The altar to top the points up at: the one the task's dungeon names, Seers' for a spot banked there (White Wolf Mountain lies between the Fremennik cave and the altar nearest as the crow flies), else the mainland's nearest. */
    const altarOf = (v: PlanView): Place => {
        const s = spotOf(v);
        const named = s?.ladder?.altar ?? (s?.bank === 'seers-village-bank' ? 'altar:seers-village' : undefined);
        if (named) return place(named);
        const dist = (p: Place) => Math.max(Math.abs(p.stand.x - v.x), Math.abs(p.stand.z - surfaceZ(v.z)));
        return MAINLAND_ALTARS.map(id => place(id)).reduce((best, p) => (dist(p) < dist(best) ? p : best));
    };
    /** The task's fight would run out of the points its flick needs: pray on the mainland first (a dungeon that names an altar has none on its way, so it asks for more). */
    const altarDue = (v: PlanView) => {
        const s = spotOf(v);
        if (!s || !outside(v) || inZanaris(v) || inMorytania(v) || inCombat(v) || !fightReady(s, v)) return false;
        const need = protectionOf(s.attack);
        const points = v.state.prayers?.prayerPoints;
        const share = s.ladder?.altar ? PRAYER_TOPUP_SHARE : PRAYER_FLOOR_SHARE;
        return (
            need !== undefined &&
            points !== undefined &&
            v.level('Prayer') >= need.level &&
            points < share * v.level('Prayer') &&
            v.count(altarFailedKey(v)) === 0
        );
    };
    /** The bot's task is a dungeon on the island it stands on, fightable now: it stays there (pays, enters). */
    const wantsIsland = (v: PlanView) => {
        const s = spotOf(v);
        return s?.ladder !== undefined && s.isle !== undefined && onIsle(s.isle, v) && fightOn(s, v);
    };
    /**
     * Something known is on the bot: the task's (or a leftover's) monster, or what hunts it in a ladder's dungeon. Only the first two
     * get a finish fight (never run in a ladder's dungeon, whose way out is the climb, made under attack).
     */
    const attackerNear = (v: PlanView) => {
        const s = spotOf(v) ?? leftover(v);
        // At a `toll` spot only a real attacker counts (the flee takes it): a monster merely beside the bot starts no finish fight.
        if (s && !s.ladder && (s.toll ? attackers(v.state).length > 0 : besideOrAttacking(s, v))) return true;
        return (ladderHere(v)?.defend ?? []).some(n => onMe(v, n, HUNTER_REACH, true));
    };
    /** Where a spot's monsters follow and attack a bot that stands about (`toll.zone`). */
    const inTollZone = (v: PlanView) => SLAYER_SPOTS.some(s => s.toll && v.within(s.toll.zone));
    /**
     * In a `toll` spot's zone with its fight over (the fish for the walk out are all that is left, or the task done): walked out
     * at once. Its monsters attack a bot that stands about, so a finish fight or a wait there eats the walk out's fish.
     */
    const leavingToll = (v: PlanView) => {
        if (!inTollZone(v)) return false;
        const cur = spotOf(v);
        return !(cur && fightOn(cur, v));
    };
    /**
     * Among a `swarm` spot's monsters, or still in their reach outside of it with one on the bot: the bot's own target, one that faces a
     * player not listed (that is the bot, or one gone from view), or any of them while hits land and nothing stands beside the bot.
     */
    const inSwarm = (v: PlanView) => {
        const { state } = v;
        const own = state.player?.combat.targetType === 'npc' ? state.player.combat.targetIndex : undefined;
        return SLAYER_SPOTS.some(s => {
            if (!s.swarm) return false;
            if (v.within(s.area) || v.attackedBy(s.target) > 0) return true;
            const near = state.nearbyNpcs.filter(n => n.distance <= SWARM_REACH && exactName(s.target).test(n.name));
            if (near.length === 0) return false;
            const facing = facingPlayer(state);
            const hitFromAfar = recentlyHit(state) && attackers(state).length === 0;
            const onBot = (n: (typeof near)[number]) => facing.includes(n) && !facesListedPlayer(state, n);
            return hitFromAfar || near.some(n => n.index === own || onBot(n));
        });
    };
    /** In a fight among a `swarm` spot's monsters with the work there over (too few fish, or the task done): walked out at once. */
    const leavingSwarm = (v: PlanView) => inCombat(v) && inSwarm(v) && doneWith(v);
    /** A finish fight applies, outside a ladder's dungeon (the phase's own check): an attacker on the bot, fish left. Never among a swarm. */
    const finishable = (v: PlanView) => foodN(v) > FINISH_FOOD_FLOOR && inCombat(v) && attackerNear(v) && !inSwarm(v);
    /** Down to the last fish with something still hitting the bot, or the fight just ended lost, or a recovery's flee is still due (made once; due again unless a known attacker is on the bot with fish left). */
    const mustFlee = (v: PlanView) =>
        inCombat(v) &&
        (leavingToll(v) ||
            leavingSwarm(v) ||
            foodN(v) <= FINISH_FOOD_FLOOR ||
            losingFight(v) ||
            (recovering(v) && !(fledOnce(v) && attackerNear(v) && foodN(v) > FINISH_FOOD_FLOOR)));
    /** The bot stands in another spot of the task, which other players hold, and is to go to `s`. */
    const movesOn = (s: SlayerSpot, v: PlanView) =>
        !v.within(s.area) &&
        SLAYER_SPOTS.some(o => o !== s && o.key === s.key && v.within(o.area) && heldBy(o, v) !== undefined);
    const skippedKinds = (v: PlanView) =>
        [...new Set(SLAYER_SPOTS.map(s => s.key))].filter(key => skipsMade(key, v) > 0);
    /**
     * A master gives a task only when the last one is done. Was that one of another kind, the skips of a kind start again from none: each
     * task of it Chaeldar draws may be skipped. The kind handed back in place of itself has no other between, and ends in a fight.
     */
    const assignCounts = (r: EndedRun, v: PlanView): string[] =>
        r.status === 'done'
            ? skippedKinds(v)
                  .filter(key => v.count(othersFoughtKey(key, v)) > 0)
                  .flatMap(key => Array<string>(skipsMade(key, v)).fill(forgivenKey(key)))
            : [];
    /** What a fight's end counts: a loss (the low-HP guard gave up), or a run that reached or gained nothing at a spot whose task can be rerolled. */
    const fightCounts = (r: EndedRun, v: PlanView): string[] => {
        const seen = (r.tickMs ?? 0) >= QUICK_TICK_MS ? [QUICK_TICKS] : [];
        const key = v.slayer?.key;
        const s = spotOf(v);
        if (key === undefined || !s) return seen;
        seen.push(...skippedKinds(v).flatMap(k => (k === key ? [] : [othersFoughtKey(k, v)])));
        const bitten = LOW_HP_STEPS.some(step => (r.stepRuns?.[step] ?? 0) > 0);
        if (bitten && FLICKED_COST[s.kind ?? s.key]?.quick?.lost && flickReady(s.attack, v)) seen.push(ATE_LOW);
        if (r.code === 'losing-fight') return [...seen, 'lost', lostKey(key)];
        // Every target of one spot taken, with another spot of the task to go to (`bestSpot` has it already): that one is tried first. Not
        // after a run without a gain, which says nothing of who holds the spot: the same one could be chosen again.
        const parks = r.code === NO_GAIN_CODE || (r.code === NOTHING_REACHED && !movesOn(s, v));
        return parks && rerolls(s) ? [...seen, parkKey(key)] : seen;
    };
    /**
     * Other players hold the spot (lib/pace.ts) and a reroll pays better than the kills left at the rate it makes there. Not once a
     * reroll of this assignment has failed: the fight goes on instead, as for a slow task.
     */
    const crowdedOut = (s: SlayerSpot, v: PlanView) => {
        if (!rerolls(s) || v.slayer?.key !== s.key || v.count(missedNowKey(s.key, v)) > 0) return undefined;
        // Seen in an earlier task only, with the way in paid: the bot goes on and looks, whatever the feed says or does not.
        if (entered(s, v) && !v.within(s.area) && !v.workedAt(paceOf(s))) return undefined;
        const crowd = heldBy(s, v);
        const xp = crowd && xpLeft(s, v);
        const stays =
            xp !== undefined && crowd!.measured > 0 && !rerollPays(xp, xp / crowd!.measured, v.level('Prayer') >= 99);
        return stays ? undefined : crowd;
    };
    /**
     * The players counted at a spot the bot has yet to reach make the task there dearer than a reroll by the margin, and it would not be
     * without them (a kind slow by itself is `skipSlow`'s). In the spot already, the bot fights and goes by what it sees; nor is it
     * turned round on the last of the way, its fare and its walk paid.
     */
    const crowdedAhead = (s: SlayerSpot, v: PlanView): CrowdAhead | undefined => {
        if (!rerolls(s) || v.within(s.area) || entered(s, v) || v.count(missedNowKey(s.key, v)) > 0) return undefined;
        const c = crowdAhead(s, v);
        return c && tooMany(c, v) ? c : undefined;
    };
    /** The fight the bot stands in is to be left for the crowd: for another spot of the task, or for a reroll. */
    const crowdLeft = (v: PlanView) => {
        const s = spotOf(v);
        return s !== undefined && (crowdedOut(s, v) !== undefined || movesOn(s, v));
    };
    /** From the held room to the task's other one, unless a reroll is to come. */
    const toNextRoom = (v: PlanView) => {
        const s = spotOf(v);
        return s !== undefined && movesOn(s, v) && crowdedOut(s, v) === undefined && !provedSlow(v);
    };
    /** The fight there reached or gained nothing, or other players hold the spot, seen there or counted from afar. */
    const parked = (s: SlayerSpot, v: PlanView) =>
        !TURAEL_KINDS.includes(s.key) &&
        (unreached(s, v) || crowdedOut(s, v) !== undefined || crowdedAhead(s, v) !== undefined);
    /** The log line of a reroll made for the crowd; `[slayer-crowded]` is the tag to grep. */
    const crowdNoteOf = (v: PlanView): string | undefined => {
        const s = spotOf(v);
        const c = s && crowdedOut(s, v);
        const ahead = s && !c ? crowdedAhead(s, v) : undefined;
        if (ahead)
            return `[slayer-crowded] ${s!.key}: ${ahead.crowd.players.toFixed(1)} players at its ${s!.spawns!.count} spawns by the world feed (${Math.round(ahead.crowd.age / 1000)} s old), ${ahead.kills} kills in ${Math.round(ahead.ticks)} ticks against ${Math.round(ahead.alone)} alone: rerolled at Turael before the walk`;
        if (!c) return undefined;
        const paid = c.why === 'taken' ? 'every target taken, no XP' : `${c.measured.toFixed(1)} xp/tick`;
        return `[slayer-crowded] ${s.key}: ${paid} over ${c.ticks} ticks (planned ${c.planned?.toFixed(1)}), others there ${Math.round(100 * c.others)}% of them, last seen so at ${new Date(c.at).toISOString()}: rerolled at Turael`;
    };
    /**
     * A fight run at a spot with no respawn wait of its own (the default) that found no target and gained no XP: the targets are caged, behind a gate
     * the walker does not open or gone, which more runs will not change. Fails the plan, except one that ended
     * `nothing-reached` at a spot whose task is rerolled (that is parked).
     */
    const unreachable = (s: SlayerSpot, r: TaskResult) =>
        !s.respawn &&
        r.reason.startsWith(NO_FREE_REACHABLE) &&
        Object.values(r.xpGained).every(x => x === 0) &&
        !(r.code === NOTHING_REACHED && rerolls(s));

    /** What a failed gear errand counts under, for the current assignment. */
    const buyFailedKey = (v: PlanView) => `buyFailed:${assignment(v)}`;
    /** The same of a failed purchase alone, not of a failed bank visit for its coins. */
    const unsoldKey = (v: PlanView) => `unsold:${assignment(v)}`;
    /** The coins in the pack the errand goes to the shop with. */
    const gearPurse = (g: Gear, v: PlanView) => gearCoins(g, v, v.count(unsoldKey(v)) > 0);
    /**
     * The gear errands give up: the bank could not supply the coins just now, or `BUY_TRIES` errands failed this assignment.
     * Only for a task that can be rerolled: any other is tried again (after a bank visit), as giving up would leave the plan
     * with no task it can work and no reroll.
     */
    const acquireFailed = (v: PlanView) =>
        rerollable(v) && (v.lastFailed('gear-coins') || v.count(buyFailedKey(v)) >= BUY_TRIES);
    const gearGettable = (g: Gear, v: PlanView) =>
        (g.wield === undefined || v.level(g.wield.skill) >= g.wield.level) &&
        (gearHeld(g, v) || gearBanked(g, v) || (!acquireFailed(v) && v.inv(COINS) + bankCoins(v) >= gearCost(g)));

    /** The ordinal of the current assignment. */
    const assignment = (v: PlanView) => v.runs(ASSIGN_PHASE) + v.runs('reroll');
    /**
     * The entries made for the current assignment, counted under its ordinal (the runs of the assign and reroll phases so far: a new
     * assignment, or a reroll, starts a new count), so a finished task never uses up the next one's entries.
     */
    const entriesKey = (key: string, v: PlanView) => `entries:${key}:${assignment(v)}`;
    /** What a stop at a bank in passing counts under, however it ends: one an assignment. */
    const passKey = (v: PlanView) => `passed-bank:${assignment(v)}`;
    /** What a failed top-up counts under. */
    const topUpFailedKey = (v: PlanView) => `topup-failed:${assignment(v)}`;
    /** What a failed altar trip counts under: not tried again for this assignment, but the next one must not begin at 0 points for it. */
    const altarFailedKey = (v: PlanView) => `altarFailed:${assignment(v)}`;
    /**
     * The axe and coins the way into a ladder dungeon asks are in the pack or may be in the bank (the fee, the fares and
     * `ENTRY_COIN_RESERVE`), and the current assignment has not used up its `MAX_ENTRIES` paid entries.
     */
    const entryGettable = (s: SlayerSpot, v: PlanView) => {
        const l = s.ladder;
        if (!l || insideLadder(l, v)) return true;
        return (
            (!l.axe || hasAxe(v) || (v.bank(AXE) ?? 1) > 0) &&
            (!l.fee ||
                (v.inv(COINS) + bankCoins(v) >= entryCoins(s, v) + ENTRY_COIN_RESERVE &&
                    v.count(entriesKey(s.key, v)) < MAX_ENTRIES))
        );
    };
    /**
     * The kind's task is a slow one to fight (lib/slayer/yield.ts), the plan skips them, no reroll of it has failed, and fewer than
     * `MAX_SKIPS` were made since a task of another kind was done (one that hands back the same kind cannot repeat for ever).
     */
    const skipVerdictOf = (s: SlayerSpot, v: PlanView) =>
        rerolls(s) &&
        v.slayer?.key === s.key &&
        v.count(missedKey(s.key)) === 0 &&
        skipsMade(s.key, v) < MAX_SKIPS &&
        v.slayer.left > 0
            ? (skipVerdict(s.kind ?? s.key, v.slayer.left, {
                  atSpot: v.within(s.area),
                  prayerDone: v.level('Prayer') >= 99,
                  unprotected: v.level('Prayer') < (protectionOf(s.attack)?.level ?? 0),
              }) ?? ownVerdictOf(s, v))
            : undefined;
    const slow = (s: SlayerSpot, v: PlanView) => skipVerdictOf(s, v)?.skip === true;
    /** Slow by what the task itself has made (`ownVerdict`). A row's verdict is given before the fight: it changes with every step over the area's edge. */
    const provedSlow = (v: PlanView) => {
        const s = spotOf(v);
        const verdict = s && skipVerdictOf(s, v);
        return verdict?.skip === true && verdict.over !== undefined;
    };
    /** The log line of the skip of the current task, when that is why it is rerolled. It names the rate whenever the verdict says skip, even if another clause also parks the spot. */
    const skipNoteOf = (v: PlanView): string | undefined => {
        const s = spotOf(v);
        const verdict = s && skipVerdictOf(s, v);
        return verdict?.skip ? skipNote(verdict) : undefined;
    };
    /**
     * The log line of a reroll made for want of coins (pack and bank): the boat's fare, a dungeon's entry fee or a piece of
     * gear; else for a gear errand that failed. Only for a task that would otherwise be fought: one parked or lost too often
     * is rerolled for that.
     */
    const coinNoteOf = (v: PlanView): string | undefined => {
        const s = spotOf(v);
        if (!s || !rerollable(v) || parked(s, v) || lossParked(s, v)) return undefined;
        const coins = v.inv(COINS) + bankCoins(v);
        const gear = (s.gear ?? []).find(g => !gearHeld(g, v) && !gearBanked(g, v) && coins < gearCost(g));
        const want =
            coins < isleFare(s, v)
                ? 'the boat fare'
                : feeDue(s, v) > 0 && coins < entryCoins(s, v) + ENTRY_COIN_RESERVE
                  ? 'the entry fee'
                  : gear && `the ${gear.item}`;
        if (want) return `rerolled ${s.key}: no coins for ${want}`;
        const unbought = acquireFailed(v) ? (s.gear ?? []).find(g => !gearHeld(g, v) && !gearBanked(g, v)) : undefined;
        return unbought && `rerolled ${s.key}: could not buy the ${unbought.item}`;
    };
    /** The log line of a reroll made for want of food strong enough for the spot (`loadEnough`, `kebabsEnough`). */
    const foodNoteOf = (v: PlanView): string | undefined => {
        const s = spotOf(v);
        if (!s || !rerollable(v) || parked(s, v) || lossParked(s, v)) return undefined;
        if (!loadEnough(s, v)) return `rerolled ${s.key}: a full load of food heals under ${loadHp(s)} HP`;
        if (kebabsEnough(s, v)) return undefined;
        return `rerolled ${s.key}: kebabs only, under ${tripFloor(s, v)} fish for a monster they are not food enough for`;
    };
    /** What a restock can pack heals enough for a trip to the spot, asked before one begins. A bank not seen open yet counts as enough. */
    const loadEnough = (s: SlayerSpot, v: PlanView) =>
        !s.swarm ||
        onSwarmField(s, v) ||
        bankedFood(v, SURE_FOOD) === undefined ||
        bestLoadHp(v, Math.min(s.food.take, foodTake(v, s.bank)), 1) >= loadHp(s);
    /** Whether the bot can fight the spot now: its levels, and the item, gear or quest its way needs. */
    const ready = (s: SlayerSpot, v: PlanView) =>
        v.combatLevel >= s.minCombat &&
        !slow(s, v) &&
        !parked(s, v) &&
        !lossParked(s, v) &&
        (s.slayer === undefined || v.level('Slayer') >= s.slayer) &&
        (s.prayer === undefined || v.level('Prayer') >= s.prayer) &&
        (s.item === undefined || held(v, s.item) || keyGettable(s, v) || keyBanked(s, v)) &&
        (s.gear ?? []).every(g => gearGettable(g, v)) &&
        (s.quest === undefined || (v.questDone(s.quest) && !denied(v))) &&
        // The bank is unknown until seen open (`bankHasFood`'s convention): the restock finds out.
        (s.carry ?? []).every(i => v.inv(i) > 0 || (v.bank(i) ?? 1) > 0 || carryUsed(s, v, i)) &&
        // The boat's fare, there and back: in the pack, or the bank (unknown until seen: enough).
        v.inv(COINS) + bankCoins(v) >= isleFare(s, v) &&
        entryGettable(s, v) &&
        kebabsEnough(s, v) &&
        loadEnough(s, v);
    const fightReady = (s: SlayerSpot, v: PlanView) =>
        v.slayer?.key === s.key &&
        ready(s, v) &&
        equipped(s, v) &&
        foodN(v) >= leaveNow(s, v) &&
        !loadShort(s, v) &&
        !recovering(v);
    /** The spot's fight is on: ready, hale enough for its way, and a quest spot is fought from Morytania (the barrier phases take the bot there). */
    const fightOn = (s: SlayerSpot, v: PlanView) =>
        fightReady(s, v) && !tollShort(s, v) && (s.quest === undefined || inMorytania(v));
    const fightable = (v: PlanView) => {
        const s = spotOf(v);
        return s !== undefined && ready(s, v);
    };
    const towerEntry = (v: PlanView) => {
        const s = spotOf(v);
        return s?.quest !== undefined && fightReady(s, v) && !inMorytania(v);
    };
    /** In Morytania with nothing to fight there (task done or not fightable, or no fish and no bank to restock from). */
    const leavingMorytania = (v: PlanView) => {
        if (!inMorytania(v)) return false;
        const s = spotOf(v);
        return !(s?.quest !== undefined && ready(s, v) && (foodN(v) >= minNow(s, v) || bankHasFood(v)));
    };
    const rerollable = (v: PlanView) =>
        v.slayer !== null && v.slayer !== undefined && !TURAEL_KINDS.includes(v.slayer.key);
    /** The task is to be rerolled at Turael: parked, lost too often, or no spot the bot can fight. */
    const rerollDue = (v: PlanView) => {
        const s = spotOf(v);
        return (
            outside(v) &&
            foodN(v) >= REROLL_FOOD &&
            ((s !== undefined && (parked(s, v) || lossParked(s, v))) || (rerollable(v) && !fightable(v)))
        );
    };
    /**
     * What the reroll of the current task answers, each under its own count and only if it was due: the losses (`lossParked`), a park
     * (`unreached`), the slow-task skip (`skipVerdictOf`). Under one count, a reroll for one of them would let another go by: the next
     * park, two more lost fights. One made for a crowd alone, or for want of coins or gear, says nothing of the kind.
     */
    const rerollCounts = (v: PlanView): string[] => {
        const s = spotOf(v);
        if (!s) return [];
        return [
            ...(lossParked(s, v) ? [lossRerollKey(s.key)] : []),
            ...(unreached(s, v) ? [parkRerollKey(s.key)] : []),
            ...(slow(s, v) ? [skippedKey(s.key)] : []),
        ];
    };
    const missingGear = (v: PlanView): Gear | undefined => {
        const s = spotOf(v);
        return s && ready(s, v) ? (s.gear ?? []).find(g => !gearHeld(g, v) && !gearBanked(g, v)) : undefined;
    };
    const keyDue = (v: PlanView) => {
        const s = spotOf(v);
        return s?.item === DUSTY_KEY && ready(s, v) && v.inv(s.item) === 0 && !keyBanked(s, v);
    };

    /**
     * A shop purchase is due (a piece of gear, the gem) and the pack has no slot for it, or a gear purchase just failed: a
     * bank visit comes first. A stack already held takes no slot.
     */
    const roomDue = (v: PlanView) => {
        if (inMorytania(v) || !outside(v)) return false;
        const g = missingGear(v);
        // A failed purchase is tried again only after a bank visit, whatever the pack had room for.
        if (g !== undefined && v.lastFailed('gear-buy')) return true;
        return v.free === 0 && ((g !== undefined && !(g.slot === 'stack' && v.inv(g.item) > 0)) || gemDue(v));
    };
    /**
     * The bank params that free a slot for certain. Loot and potions are banked, the fish kept (a restock would only fetch
     * them again) but for one in a full pack. With no fish and nothing else to bank, one item of the kit's spares (not a
     * stack: depositing 1 of it frees nothing). A pack with a free slot keeps its fish and spares.
     */
    const roomParams = (v: PlanView) => {
        const keep = [...keepNow(v).filter(i => !POTION_ITEMS.includes(i) && !ANTIDOTE_ITEMS.includes(i)), ...FOOD];
        const fish = leastBite(packFoods(v))?.name;
        const frees = fish !== undefined || v.state.inventory.some(i => !keep.includes(i.name));
        const essential = [COINS, GEM_ITEM, DRAMEN_STAFF, DUSTY_KEY, JAIL_KEY, ...SLAYER_GEAR.map(g => g.item)];
        const stacks = TELEPORT_RUNES.map(r => r.item);
        const spare = frees
            ? undefined
            : v.state.inventory.findLast(i => i.count === 1 && ![...essential, ...stacks].includes(i.name))?.name;
        const one = v.free === 0 ? (fish ?? spare) : undefined;
        return {
            area: bankArea(MASTER_BANK),
            deposit: one === undefined ? [] : [{ item: one, count: 1 }],
            depositAllExcept: keep,
            spells: walkCasts(v),
        };
    };

    // --- Banks ------------------------------------------------------------------------------------------------------
    /**
     * Chaeldar's task is live but the bot is not at its spot (a Tower task entered through the barrier, a task to reroll at Turael): the
     * restock is at the plan's bank nearest the bot, not in Zanaris (a walk of hundreds of ticks that no errand needs). Canifis only from Morytania.
     */
    const nearestBank = (v: PlanView): BankId => {
        if (inZanaris(v)) return MASTER_BANK;
        const candidates = [...new Set(SLAYER_SPOTS.map(s => s.bank))].filter(
            id => inMorytania(v) || id !== 'canifis-bank',
        );
        const dist = (id: BankId) => {
            const a = bankArea(id);
            return Math.max(Math.abs(a.x - v.x), Math.abs(surfaceZ(a.z) - surfaceZ(v.z)));
        };
        return candidates.reduce((best, id) => (dist(id) < dist(best) ? id : best), candidates[0]!);
    };
    /** At one of the plan's banks. */
    const atBank = (v: PlanView) => [MASTER_BANK, ...SLAYER_SPOTS.map(s => s.bank)].some(id => v.within(bankArea(id)));
    /**
     * Poisoned with no cure, away from the task's spot, and with too few Hitpoints and food for a walk to a master or a far bank: the
     * nearest bank comes first. Not with a trip's food in the pack, which is all a bank gives.
     */
    const poisonShort = (v: PlanView) => {
        const s = spotOf(v);
        return (
            poisonedNow(v) &&
            heldAntidote(v) === undefined &&
            foodN(v) < MIN_TRIP_FISH &&
            !(s !== undefined && ready(s, v) && v.within(s.area)) &&
            v.hp.current + packHp(v) < POISON_WALK_LEFT * v.hp.max + POISON_WALK_HP
        );
    };
    /** The bank to restock at now: the fight spot's, else the master's. */
    const bankNow = (v: PlanView): BankId => {
        const s = spotOf(v);
        // The one it has just eaten up at: the pack is filled again there.
        if (v.last?.phase === BANK_EAT_PHASE && atBank(v)) return nearestBank(v);
        // Poisoned and short of food: the nearest bank, not a master's far one.
        if (poisonShort(v) || (poisonedNow(v) && foodN(v) <= FINISH_FOOD_FLOOR)) return nearestBank(v);
        // A bank behind the barrier is no restock before the way in.
        if (s && (s.quest === undefined || inMorytania(v))) return s.bank;
        return v.slayer ? nearestBank(v) : MASTER_BANK;
    };
    /**
     * The bank to flee to: the restock's, unless that is Zanaris (no task left) from outside: then the bank of the spot the bot stands in, else the nearest. Its door wants the Dramen staff worn, and a bot hit
     * with no fish cannot put it on: the flee found no way there and the bot died (2026-12-21, hellhounds).
     */
    const fleeBank = (v: PlanView): BankId => {
        const id = bankNow(v);
        if (id !== MASTER_BANK || inZanaris(v)) return id;
        return SLAYER_SPOTS.find(s => !s.ladder && v.within(s.area))?.bank ?? nearestBank(v);
    };
    /** A cure belongs in the pack: the task's monster poisons, or the bot is poisoned. */
    const antidoteWanted = (v: PlanView) => spotOf(v)?.poisons === true || poisonedNow(v);
    /** The fish a restock or top-up at a bank takes up to: the most of any spot banked there, at least MIN_TRIP_FISH; Chaeldar's bank carries a hard spot's. */
    const takeAt = (id: BankId) => {
        const masterBank = id === MASTER_BANK ? HARD.take : 0;
        return Math.max(...SLAYER_SPOTS.filter(s => s.bank === id).map(s => s.food.take), MIN_TRIP_FISH, masterBank);
    };
    /** The pack and the bank together hold too few fish to go out on; a bank never seen open counts as enough. */
    const fishShort = (v: PlanView) => {
        const { item, count } = tripNeed(spotOf(v), v);
        return v.inv(item) + (bankedFood(v, item) ?? Infinity) < count;
    };
    /** At the bank a restock goes to (or just restocked): where a fish shortage is told. */
    const atRestockBank = (v: PlanView) => {
        const area = bankArea(bankNow(v));
        return v.lastDone(RESTOCK_PHASE, 'topup') || v.within({ ...area, radius: area.radius + BANK_MARGIN });
    };
    const foodLow = (v: PlanView) => {
        const s = spotOf(v);
        // A task that will be rerolled needs only the reroll's fish, not the spot's fight minimum.
        if (!s || !ready(s, v)) return foodN(v) < REROLL_FOOD;
        return foodN(v) < leaveNow(s, v) || loadShort(s, v);
    };
    /**
     * The bot is bound for a fightable spot, carries the fish to enter it but not its target, and the bank is known to hold some: it tops
     * up first. Not once at the spot (a quest spot: in Morytania; any other: near its area), where a retry of the fight is no reason for a trip.
     */
    const topUpDue = (v: PlanView) => {
        const s = spotOf(v);
        if (!s || !ready(s, v) || !equipped(s, v) || v.count(topUpFailedKey(v)) >= TOPUP_TRIES) return false;
        // On an island reached by ship the bank is across the sea: the trip comes when the fish run low.
        if (s.isle && onIsle(s.isle, v)) return false;
        const n = foodN(v);
        const reach = Math.min(s.food.take, foodTake(v, bankNow(v)), restockSlots(v, s));
        const flicked = flickReady(s.attack, v);
        // Poisoned with no cure, the walk to its `way` eats what the fight there is left at.
        const drained =
            s.way !== undefined &&
            v.z < UNDERGROUND_Z &&
            poisonedNow(v) &&
            !heldAntidote(v) &&
            n < minNow(s, v) + bitesFor(POISON_ON_THE_WAY, v);
        // A flicked fight is topped up for as it is set out for: not from the far side of its walk-in, nor out of Paterdomus.
        if (flicked && !drained && ((s.via !== undefined && !s.via.pending(v)) || inPaterdomusDungeon(v))) return false;
        // The restock's own amount, so the two never disagree: the trip brings what is asked for, and none is due after it.
        const want = restockTake(v, bankNow(v), reach);
        // Flicked: a trip for a pack well under it only; unflicked or drained: for any fish short.
        const due = flicked && !drained ? n < want * TOPUP_UNDER_SHARE && want - n >= TOPUP_MIN_SHORT : n < want;
        if (n < minNow(s, v) || !due || bankFood(v) === 0) return false;
        if (s.quest !== undefined) return !inMorytania(v);
        return !v.within({ ...s.area, radius: s.area.radius + 25 });
    };
    /** The food a stop in passing takes: into the slots free and freed, what the task's trip is short of. One slot stays free. */
    const passFood = (s: SlayerSpot, v: PlanView): number => {
        const room = Math.max(0, v.free + bankable(v, s).length - 1);
        const want = restockTake(v, s.bank, Math.min(s.food.take, foodN(v) + room));
        return Math.max(0, Math.min(room, want - foodN(v), bankFood(v)));
    };
    /**
     * The bank the bot passes on its way to the spot, when a stop there pays: each slot it frees for food the task's trip is short of,
     * or for the herbs of the kills left, is worth a fish, against the ticks the stop takes off the way. Once for an assignment,
     * with nothing else due there; not judged with the bank unseen.
     */
    const passedBank = (v: PlanView): BankId | undefined => {
        const s = spotOf(v);
        if (!s || !fightReady(s, v) || !outside(v) || inCombat(v) || v.count(passKey(v)) > 0) return undefined;
        if (inMorytania(v) || inZanaris(v) || v.z >= UNDERGROUND_Z || v.bank(COINS) === undefined) return undefined;
        if (v.within({ ...s.area, radius: s.area.radius + 25 })) return undefined;
        // What is junk makes room for a herb by itself, for a fish only at a bank.
        const loot = bankable(v, s);
        const worthless = junk(v);
        const herbs = slayerLoot(s, v).lootMakeRoom ? Math.floor((v.slayer?.left ?? 0) * HERBS_A_KILL) : 0;
        const forHerbs = Math.min(loot.filter(i => !worthless.includes(i.name)).length, Math.max(0, herbs - v.free));
        // A trip's figure is for its worst: a few fish under it are no reason to stop, as for a top-up.
        const forFood = Math.min(loot.length, passFood(s, v));
        const gain = Math.max(forFood >= TOPUP_MIN_SHORT ? forFood : 0, forHerbs) * FISH_TICKS;
        if (gain <= PASS_BANK_TICKS) return undefined;
        const ids = [...new Set(SLAYER_SPOTS.map(x => x.bank))];
        return ids.find(id => {
            const { x, z } = bankArea(id);
            return (
                v.within({ x, z, radius: PASS_TILES }) && ticksAside(v.state, { x, z }, s.area) + PASS_BANK_TICKS < gain
            );
        });
    };
    /** That stop: what no later step asks for is banked, the food kept and filled up. */
    const passParams = (v: PlanView) => {
        const s = spotOf(v);
        const more = s ? passFood(s, v) : 0;
        return {
            area: bankArea(passedBank(v) ?? bankNow(v)),
            depositAllExcept: [...passKeep(v, s), ...FOOD],
            spells: walkCasts(v),
            ...(more > 0 && { withdraw: takeFish(v, v.inv(ANY_FOOD) + more) }),
        };
    };
    /**
     * A teleport rune, a Strength potion or a wanted antipoison the pack lacks and the bank holds, with room for it once the loot is banked:
     * the restock fetches them even with the fish high,
     * since a pack without them walks every assignment, reroll and `via` on foot. Not at the fight spot (its bank trip comes with the
     * fish), not in Morytania (no bank to reach), not in combat (the walk is refused), and not once a rune trip has failed
     * (`runeTripFailed`, counted by the restock phase): a convenience trip is tried once and dropped.
     * `v.bank` is the last bank seen open, so a bank emptied since costs one wasted trip. A done restock that fetched nothing can
     * repeat (restock, other phase, restock); the plan's no-progress rail (`DEFAULT_MAX_NO_PROGRESS_DONES`) bounds it.
     */
    const runesDue = (v: PlanView) => {
        if (inMorytania(v) || inCombat(v) || v.count(RUNE_TRIP_FAILED) > 0) return false;
        const missing =
            missingRunes(v).length +
            (strengthDue(v) && fishRoom(v, bankNow(v)).potions > 0 ? 1 : 0) +
            (antidoteWanted(v) && cureTripDue(v) ? Math.max(cureSlots(v), cureBrewable(v)) : 0);
        if (missing === 0 && !runesLow(v)) return false;
        const s = spotOf(v);
        // The loot is banked for them, and food down to what the bot sets out with.
        const food = s && ready(s, v) ? leaveNow(s, v) : REROLL_FOOD;
        if (Math.max(v.free, restockSlots(v, s) - food) < missing) return false;
        return s === undefined || !v.within({ ...s.area, radius: s.area.radius + 25 });
    };
    /** The task's spot is fightable, its way in needs items (`carry`) the pack lacks and the bank may hold: a restock fetches them. */
    const wayInDue = (v: PlanView) => {
        const s = spotOf(v);
        return s !== undefined && ready(s, v) && carryDue(s, v);
    };
    /** The task's gear left in the bank (`LEFT_BANKED`). */
    const gearToFetch = (v: PlanView): string[] =>
        (spotOf(v)?.gear ?? [])
            .map(g => g.item)
            .filter(i => LEFT_BANKED.includes(i) && !held(v, i) && (v.bank(i) ?? 0) > 0);
    /** The task is fightable with a piece of gear a restock is to fetch from the bank. */
    const gearFetchDue = (v: PlanView) => {
        const s = spotOf(v);
        return s !== undefined && ready(s, v) && (s.gear ?? []).some(g => gearBanked(g, v));
    };
    /** The `carry` items of the spots banked at `id`. */
    const carryAt = (id: BankId, v: PlanView) => [
        // A bow or the shield only for its own task: the other spots banked there want the slots for fish.
        ...new Set(
            SLAYER_SPOTS.filter(s => s.bank === id && (!(s.shoot || s.shield) || s === spotOf(v))).flatMap(
                s => s.carry ?? [],
            ),
        ),
    ];
    /**
     * The fish and the potions of each boost a restock at `id` takes up to, and the top-up's reach. Main's `takeAt`, except where the teleport runes are in play
     * (held, or the bank holds one the pack lacks): they take slots before the fish do, and RESERVED_SLOTS stay free for the gem and
     * a piece of gear bought at the master.
     */
    const fishRoom = (v: PlanView, id: BankId): { fish: number; potions: number } => {
        // The task's own floor counts wherever its bank is: the Werewolves' is behind the barrier, and a restock before it that fills
        // fewer fish is due again at once.
        const taskFloor = spotOf(v)?.food.min ?? 0;
        const wanted = Math.max(takeAt(id), taskFloor);
        const carry = carryAt(id, v);
        // The Dusty key the restock withdraws takes a slot too: whenever this bank serves a key spot, the pack lacks the key and the bank holds one.
        const keySlot = SLAYER_SPOTS.some(s => s.bank === id && keyInBank(s, v)) ? 1 : 0;
        const antidoteSlot = antidoteWanted(v) ? cureSlots(v) : 0;
        const extraSlots = extrasWanted(v).filter(i => v.inv(i) === 0 && (v.bank(i) ?? 0) > 0).length;
        const gearSlots = gearToFetch(v).length;
        const toWithdraw = missingRunes(v).length + gearSlots + keySlot + antidoteSlot + extraSlots;
        const runesHeld = TELEPORT_RUNES.some(r => v.inv(r.item) > 0);
        // Reserve a slot for the vines' axe while this bank serves a ladder spot that needs one (as `carryDue` tests) and none is held: a pack of fish, the Dragonfire shield and the staff left it none.
        const axeSlot = SLAYER_SPOTS.some(sp => sp.bank === id && sp.ladder?.axe === true) && !hasAxe(v) ? 1 : 0;
        // Carry items are in KEEP too: the pack's count of them is `carry`'s, not twice.
        const kept = keptSlots(v, [...carry, ...POTION_ITEMS], spotOf(v));
        // The boat fare's coins take a slot too when an island spot is banked here and none are held (they are in KEEP, so `kept` has them otherwise).
        const fareSlot = v.inv(COINS) === 0 && SLAYER_SPOTS.some(s => s.bank === id && s.isle) ? 1 : 0;
        const room = INVENTORY_SLOTS - kept - toWithdraw - carry.length - fareSlot - axeSlot - RESERVED_SLOTS;
        // The potions take only what the task's and the hardest fight banked here can spare: under its fish floor the restock would be due again at once.
        const floor = Math.max(REROLL_FOOD, taskFloor, ...SLAYER_SPOTS.filter(s => s.bank === id).map(s => s.food.min));
        // With or without a task: the next one is most often assigned after this restock, and no other one is made for potions.
        const fit = potionsPerBoost(room - floor);
        const per = potionSlots(v, fit) > 0 ? fit : 0;
        // No runes in play: the reserved slots are the fish's too.
        if (toWithdraw === 0 && !runesHeld && axeSlot === 0 && per === 0)
            return { fish: Math.min(wanted, room + RESERVED_SLOTS), potions: 0 };
        // The task's own floor may take the reserved slots: a pack of kit left the Werewolves 10 of their 12.
        const free = room - potionSlots(v, per);
        return {
            fish: Math.max(Math.min(wanted, free), Math.min(taskFloor, free + RESERVED_SLOTS)),
            potions: per,
        };
    };
    const foodTake = (v: PlanView, id: BankId) => fishRoom(v, id).fish;
    /** The fish a restock at `id` takes, at most `full`: at the task's own bank a flicked trip takes what its kills left can cost. */
    // More to eat up for a dangerous way (`way`) for a bot that sets out hurt or poisoned.
    const restockTake = (v: PlanView, id: BankId, full: number) => {
        const task = spotOf(v);
        const hp = task && task.bank === id && ready(task, v) ? tripHp(task, v) : undefined;
        return hp === undefined
            ? full
            : flickedFish(
                  v,
                  hp + wayFood(task!, v),
                  baseFood(task!, v) + poisonFood(task!, v, baseFood(task!, v)),
                  full,
                  fishOnly(task!, v),
              );
    };
    /** The restock's bank params: up to the bank's `take` fish in all, the kinds in preference order, and the `carry` items of the spots banked there. */
    const restockParams = (v: PlanView) => {
        const id = bankNow(v);
        const carry = carryAt(id, v);
        const { fish: full, potions } = fishRoom(v, id);
        const take = restockTake(v, id, full);
        const here = SLAYER_SPOTS.filter(s => s.bank === id);
        // The coins of the boat legs of the island spots banked here, there and back, and the fee of a dungeon behind a paid door
        // (no bank on the island): carried so the way out is paid. And the axe of the vines (any one).
        const coins = Math.max(
            0,
            ...here.map(s => (s.isle ? roundTripFare(s.isle) : 0) + (s.ladder?.fee ? s.ladder.fee.carry : 0)),
        );
        const axe = here.some(s => s.ladder?.axe === true);
        const keep = keepNow(v, spotOf(v));
        const gems = spareGems(v);
        const spares = [...(gems > 0 ? [{ item: GEM_ITEM, count: gems }] : []), ...spareCures(v), ...spareRunes(v)];
        return {
            area: bankArea(id),
            ...(spares.length > 0 && { deposit: spares }),
            depositAllExcept: potionsKept(v, potions) ? keep : keep.filter(i => !POTION_ITEMS.includes(i)),
            // this visit fills the runes up again
            spells: runesLow(v) || walkCasts(v),
            // The runes first: a pack full of fish would leave them no slot, and fish are what the room is for after them.
            withdraw: [
                ...TELEPORT_RUNES.map(({ item, count }) => ({
                    item,
                    count,
                    upTo: true,
                    fillTo: { items: [item], count },
                })),
                ...potionWithdrawals(v, potions),
                ...(antidoteWanted(v) ? antidoteWithdrawals(v) : []),
                // before the fish, which would leave it no slot
                ...gearToFetch(v).map(item => ({ item, count: 1, upTo: true, fillTo: { items: [item], count: 1 } })),
                ...takeFish(v, take),
                ...extrasWanted(v).map(item => ({ item, count: 1, upTo: true, fillTo: { items: [item], count: 1 } })),
                ...carry.map(item => {
                    const shoot = spotOf(v)?.shoot;
                    const count = shoot?.ammo === item ? arrowsFor(shoot, v) : 1;
                    return { item, count, upTo: true, fillTo: { items: [item], count } };
                }),
                // The Dusty key a bank holds (the bank task skips it when it has none), kept in the pack by KEEP.
                ...(here.some(s => s.item === DUSTY_KEY)
                    ? [{ item: DUSTY_KEY, count: 1, upTo: true, fillTo: { items: [DUSTY_KEY], count: 1 } }]
                    : []),
                ...(coins > 0
                    ? [{ item: COINS, count: coins, upTo: true, fillTo: { items: [COINS], count: coins } }]
                    : []),
                ...(axe ? [AXE] : []),
            ],
        };
    };

    // --- Zanaris (Chaeldar): the Dramen staff is worn for the walk in and kept on in there ----------------------------
    const assignDue = (v: PlanView) =>
        outside(v) && !taskActive(v) && (v.slayer === null || (v.slayer === undefined && !hasGem(v)));
    const gemDue = (v: PlanView) =>
        outside(v) &&
        taskUnknown(v) &&
        !hasGem(v) &&
        v.inv(COINS) > 0 &&
        v.runs(GEM_PHASE) === 0 &&
        // a banked one is fetched first (`gemCoinsDue`)
        !(gemBanked(v) && v.runs(GEM_COINS_PHASE) === 0);
    /** The gem is wanted: the bank holds one, or the pack has no coin for it and the bank may (once). */
    const gemCoinsDue = (v: PlanView) =>
        outside(v) &&
        taskUnknown(v) &&
        !hasGem(v) &&
        !inMorytania(v) &&
        (gemBanked(v) || (v.inv(COINS) === 0 && bankCoins(v) > 0)) &&
        v.runs(GEM_COINS_PHASE) === 0;
    /** Something is due in Zanaris (her task, her shop and the gear she sells, the Zanaris bank): the staff must be worn for the walk in. */
    const zanarisDue = (v: PlanView) =>
        outside(v) &&
        (assignDue(v) ||
            gemDue(v) ||
            gemCoinsDue(v) ||
            missingGear(v) !== undefined ||
            (bankNow(v) === MASTER_BANK && foodLow(v) && bankHasFood(v)));

    // --- The bot's own kit, put back once the Slayer gear is not needed -------------------------------------------------
    /** The pieces to put on now: for each slot the Slayer gear (or the staff) left free, the best of the pack the bot can wield. */
    const regear = (v: PlanView): string[] => {
        const slayerGear = [...SLAYER_GEAR, BOW_GEAR, STAFF_GEAR];
        const used = new Set([...SLAYER_SPOTS.flatMap(gearOf), STAFF_GEAR].map(g => g.item));
        const task = spotOf(v);
        const needed = task ? gearOf(task) : [];
        // The Dragonfire shield too gives the slot back, once the next task is known and no dragon's (the fight wears it:
        // phases.ts). Not as a dragon task ends: the bot may still stand among the adults.
        if (v.slayer && !DRAGON_TASK.test(v.slayer.key)) {
            slayerGear.push(SHIELD_GEAR);
            used.add(SHIELD_GEAR.item);
        }
        return (Object.keys(OWN_KIT) as (keyof typeof OWN_KIT)[]).flatMap(slot => {
            // A two-handed piece of Slayer gear takes the shield slot too.
            const gear = slayerGear.filter(g => g.slot === slot || (slot === 'shield' && g.twoHanded === true));
            if (!gear.some(g => used.has(g.item))) return [];
            const occupant = v.state.equipment.find(i => i.slot === WORN_SLOTS[slot]);
            const staffOnly = slot === 'weapon' && occupant !== undefined && MAGE_STAFF.test(occupant.name);
            const whip = slot === 'weapon' && whipDue(v);
            if (occupant !== undefined && !staffOnly && !whip && !gear.some(g => exactName(g.item).test(occupant.name)))
                return [];
            if (gear.some(g => needed.some(x => x.item === g.item))) return [];
            if (slot === 'weapon' && (inZanaris(v) || zanarisDue(v))) return [];
            const own = toWield(OWN_KIT[slot], v);
            return own !== undefined && v.inv(own) > 0 ? [exactName(own).source] : [];
        });
    };

    // --- Leaving a finished spot ------------------------------------------------------------------------------------
    /** The task is over, or its spot is not to be fought as things stand. */
    const doneWith = (v: PlanView) => {
        const s = spotOf(v);
        return v.slayer !== undefined && !(s && fightOn(s, v));
    };
    /** Where the plan goes on to: the master's side once the task is over, else the bank of the restock. */
    const nextPlace = (v: PlanView, over: boolean): { x: number; z: number } => {
        const id = over && !poisonShort(v) ? MASTER_BANK : bankNow(v);
        return id === MASTER_BANK ? ZANARIS_EXIT : bankArea(id);
    };
    /**
     * The teleport the pack and level allow that lands nearer the next place than the bot stands (the nearest of them), as
     * the crow flies, an underground spot by the surface above it. A walk from a dungeon is longer than that, so it errs on walking.
     */
    const teleportToward = (v: PlanView, over: boolean): keyof typeof TELEPORTS | undefined => {
        if (v.lastFailed(LEAVE_CAST_PHASE)) return undefined;
        const to = nextPlace(v, over);
        const usable = LEAVE_TELEPORTS.filter(({ name, quest }) => {
            if (
                !castable(v, name) ||
                (quest !== undefined && !v.questDone(quest)) ||
                (name === 'ardougne' && v.count(ARDOUGNE_CAST_FAILED) > 0)
            )
                return false;
            // A last hit can land with the bot: it still reads as attacked where it has just arrived.
            if (!atDestination(v.state, TELEPORTS[name])) return true;
            v.tally('leave-cast skipped');
            return false;
        }).map(t => t.name);
        const best = usable.sort((a, b) => apart(TELEPORTS[a].dest, to) - apart(TELEPORTS[b].dest, to))[0];
        return best && apart(TELEPORTS[best].dest, to) < apart(v, to) ? best : undefined;
    };
    /** A place the walker cannot leave by itself (a ladder's dungeon, an island): a teleport beats the way out. */
    const enclosed = (v: PlanView) => ladderHere(v) !== undefined || isleHere(v) !== undefined;
    const hit = (v: PlanView) => inCombat(v) && (attackerNear(v) || isAttacked(v.state));
    /** The spot is done with and a teleport out of it helps: at once if something hits the bot (instead of a flee) or the place is enclosed. */
    const leaveCast = (v: PlanView) =>
        doneWith(v) && (hit(v) || enclosed(v)) ? teleportToward(v, v.slayer === null) : undefined;
    /**
     * Counted by the finishing fight, per assignment and bank trip: one, then the bot walks out.
     */
    const finishKey = (v: PlanView) => `finished:${assignment(v)}:${v.runs(RESTOCK_PHASE)}`;
    /** Still hit after the one finishing fight, outside a ladder's dungeon (its way up is the way out): walk off. */
    const walkOutDue = (v: PlanView) =>
        doneWith(v) && ladderHere(v) === undefined && v.count(finishKey(v)) > 0 && hit(v) && !mustFlee(v);
    return {
        spotOf,
        leftover,
        doneWith,
        leaveCast,
        finishKey,
        walkOutDue,
        inTollZone,
        inSwarm,
        leavingSwarm,
        ladders,
        ladderHere,
        isles,
        isleHere,
        altarDue,
        altarOf,
        altarFailedKey,
        wantsIsland,
        outside,
        recovering,
        shieldInWay,
        packRoom,
        walkCasts,
        fledOnce,
        mustFlee,
        finishable,
        attackerNear,
        fightCounts,
        assignCounts,
        rerollCounts,
        crowdNoteOf,
        crowdLeft,
        toNextRoom,
        provedSlow,
        skipNoteOf,
        coinNoteOf,
        foodNoteOf,
        foodN,
        fightSpent,
        entriesKey,
        buyFailedKey,
        unsoldKey,
        unreachable,
        denied,
        drezelDue,
        castOut,
        gearCoins,
        gearLimit,
        gearPurse,
        ready,
        fightOn,
        fightable,
        towerEntry,
        leavingMorytania,
        rerollDue,
        rerollable,
        minFood: minNow,
        missingGear,
        keyDue,
        atBank,
        poisonShort,
        bankNow,
        fleeBank,
        foodLow,
        fishShort,
        atRestockBank,
        topUpDue,
        passedBank,
        passParams,
        passKey,
        topUpFailedKey,
        wayInDue,
        gearFetchDue,
        gearFetchedKey,
        runesDue,
        antidoteWanted,
        restockParams,
        assignDue,
        roomDue,
        roomParams,
        gemDue,
        gemCoinsDue,
        zanarisDue,
        staffWieldable,
        regear,
        whipDue,
        bankCoins,
    };
}
/* oxlint-enable unicorn/consistent-function-scoping */
export type SlayerRules = ReturnType<typeof slayerRules>;

/** The label of the requirement that a task has a spot. */
export const TASK_REQUIREMENT = `a task with a spot or a Turael reroll (${SLAYER_SPOTS.map(s => s.key).join(', ')})`;

/** What healing at a bank leaves: a trip's food as `slayerRequires` asks for it, and where kebabs are not food enough the fish. */
export const tripNeeds = (v: PlanView): PlanNeed[] => {
    const s = bestSpot(SLAYER_SPOTS, v);
    return [tripNeed(s, v), ...(s && sureOnly(s, v) ? [{ item: SURE_FOOD, count: tripFloor(s, v) }] : [])];
};

/**
 * The dead ends of every Slayer plan, which name the end of one that ran out of phases: a restock that found food and could not fit what the
 * task's fight starts with. (A bank with too little of it ends on `slayerRequires`.)
 */
export function slayerDeadEnds(): Record<string, (v: PlanView) => boolean> {
    const r = slayerRules();
    return { 'no-room-for-food': v => v.lastDone(RESTOCK_PHASE) && r.foodLow(v) && !r.fishShort(v) };
}

/** Chaeldar refuses a combat level under 70 (slayer_master.rs2 slayer_master_eligible). */
const CHAELDAR_COMBAT = 70;

/** The requirement entries the Slayer plan holds throughout. */
export function slayerRequires(): Record<string, (v: PlanView) => boolean> {
    const r = slayerRules();
    return {
        // The walk into Zanaris needs the Dramen staff worn, which takes the weapon slot: only a weapon the plan puts back may be there.
        'a one-handed weapon that asks an Attack level wielded, or no weapon (the Dramen staff takes the slot for Zanaris)':
            r.staffWieldable,
        [`combat level ${CHAELDAR_COMBAT}+`]: v => v.combatLevel >= CHAELDAR_COMBAT,
        // Refused at the bank only: away from it, or under attack, the plan goes on to flee and walk there
        // (lib/slayer/phases.ts), where a plan that ended in the field would leave the bot with no food.
        [`${MIN_TRIP_FISH} fish (or the spot's minimum) in the pack and the bank`]: v =>
            !r.fishShort(v) || inCombat(v) || !r.atRestockBank(v),
        // A death took them: the master gives no other task, so asking again changes nothing.
        [`an ${GEM_ITEM} or a coin to buy one (a task is live, and only the gem says which)`]: v =>
            !taskActive(v) || hasGem(v) || gemBanked(v) || v.inv(COINS) > 0 || v.bank(COINS) !== 0,
        [TASK_REQUIREMENT]: v => !v.slayer || (r.spotOf(v) !== undefined && r.fightable(v)) || r.rerollable(v),
    };
}
