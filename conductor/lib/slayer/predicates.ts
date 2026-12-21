// The Slayer plans' predicates and tunables: food, gear, task and spot state read from the plan view, the bank choice, the phase names they test, the plan spec, and the melee kit tables (STAFF_GEAR, KIT_*, KEEP) and limits (FOOD, MASTER_BANK, GEM_MAX_PRICE, FIGHT_MAX_FAILS, SPARSE_MAX_FAILS).
import type { PlanView } from '../plan';
import type { TaskResult } from '../task';
import { worn as wornBy } from '../items';
import { exactName, INVENTORY_SLOTS } from '../util';
import { ZANARIS_AREA } from '../connectors';
import type { SlayerMaster } from '../slayer';
import { NO_FREE_REACHABLE, NOTHING_REACHED } from '../../tasks/combat';
import { WORN_SLOTS } from '../../tasks/items';
import {
    type BankId,
    type Gear,
    type Ladder,
    type SlayerSpot,
    bankArea,
    COINS,
    DUSTY_KEY,
    HARD,
    inMorytania,
    JAILER_COMBAT,
    JAIL_KEY,
    KALPHITE_SPOTS,
    SLAYER_GEAR,
    TURAEL_KINDS,
} from './spots';

/** Where each master stands: the bank the bot restocks at on the way to him (Burthorpe has none). */
export const MASTER_BANK: Record<SlayerPlanSpec['master'], BankId> = {
    Vannaka: 'edgeville-bank',
    Turael: 'falador-west-bank',
    Chaeldar: 'zanaris-bank',
};

/** West of this, with no task, Vannaka is reached from Falador (Barbarian Village); east of it from Edgeville. */
export const VANNAKA_WEST_X = 3070;
/** Fish the plan eats, best heal first (Shark 20, Swordfish 14, Lobster 12, Tuna 10, Salmon 9, Trout 7): a pack of the best kind lasts longest. */
export const FOOD = ['Shark', 'Swordfish', 'Lobster', 'Tuna', 'Salmon', 'Trout'];
/** The plans' `bankNeeds`: some of the fish the restock phases withdraw, in the pack, worn or the bank. */
export const SLAYER_BANK_NEEDS = [
    { item: new RegExp(`^(${FOOD.join('|')})$`, 'i'), count: 4, label: `fish (${FOOD.join(', ')})` },
];
/** Fish the pack holds, of any kind in FOOD. */
export const foodN = (v: PlanView) => FOOD.reduce((n, f) => n + v.inv(f), 0);
/** The fish a `finish-*` fight keeps in the pack: at or below it the fight is left. */
export const FINISH_FOOD_FLOOR = 1;
/** Down to the last fish (or none) with something still hitting the bot: a `finish-*` fight has ended here, so the flee phases take over. */
const starving = (v: PlanView) => v.state.player?.combat.inCombat === true && foodN(v) <= FINISH_FOOD_FLOOR;
/** The fight just ended on the low-HP guard's `losing-fight`: the food no longer outheals the attackers, so run like a starving bot. */
const losingFight = (v: PlanView) => v.state.player?.combat.inCombat === true && v.last?.code === 'losing-fight';
/**
 * A fight was lost (`LOST_PHASE` latched its `losing-fight`) and the bank trip that answers it (`refillPhase`, then the
 * `RECOVERED_PHASE` latch) has not been made: the bot flees, banks, refills to the full kit and rests before it fights again.
 */
export const recovering = (v: PlanView) => v.runs(LOST_PHASE) > v.runs(RECOVERED_PHASE);
/**
 * The flee of this recovery has run (`FLED_PHASE` latched it) and something still hits the bot: it does not flee again (it would
 * repeat forever with an attacker that follows it); the finish and defend fights take it on instead.
 */
const fledOnce = (v: PlanView) => v.runs(FLED_PHASE) >= v.runs(LOST_PHASE);
/** Down to the last fish, or the last fight was lost despite eating, or a recovery after one, with something still hitting the bot. */
export const mustFlee = (v: PlanView) =>
    starving(v) || losingFight(v) || (v.state.player?.combat.inCombat === true && recovering(v) && !fledOnce(v));
export const GEM_ITEM = 'Enchanted gem';
export const hasGem = (v: PlanView) => v.inv(GEM_ITEM) > 0;
/** The bank has food for a restock: not known to be empty (undefined until the bank was seen open). */
export const bankHasFood = (v: PlanView) => FOOD.reduce((n, f) => n + (v.bank(f) ?? 1), 0) > 0;
/**
 * A master refuses a new task while one is unfinished and never says which (slayer_master.rs2), so a run that lost the
 * task's memory and the gem (a restart, a gem left in the bank) could only fail on the refusal. Every master's shop sells
 * the gem (skill_slayer/configs/slayershop.inv; the master's dialog: "you can buy another from any Slayer Master"), and it
 * says the task. The shop stock is slayershop.inv `stock1=slayer_gem`; the price is the item's default cost (1 gp, see
 * wiki/shops/slayer-equipment.md) and GEM_MAX_PRICE is a margin over it. The coins must already be in the pack (the plans
 * carry coins; a bank-only purse skips the buy and the master's refusal fails the assignment with its code), and a fresh
 * account that never had a task buys one gem it does not need (1 gp).
 */
export const GEM_PHASE = 'slayer-gem';
export const ASSIGN_PHASE = 'slayer-assign';
export const GEM_MAX_PRICE = 25;
/** The task is unknown and so is the way to read it: the gem is bought once per plan run, before any assignment is asked. */
export const gemDue = (v: PlanView) =>
    taskUnknown(v) && !hasGem(v) && v.inv(COINS) >= GEM_MAX_PRICE && v.runs(GEM_PHASE) === 0;
/** The master just refused a new task (one is live, and the bot does not know which): not asked again, the gem says it. */
export const taskActive = (v: PlanView) => v.last?.phase === ASSIGN_PHASE && v.last.code === 'task-active';
/** The task is not known, or the master says one is live that the plan thinks done. */
export const taskUnknown = (v: PlanView) => v.slayer === undefined || taskActive(v);
export const GEM_COINS_PHASE = 'coins-gem';
/**
 * Zanaris (wiki/world/areas.ts: x 3136-3263, z 9472-9599), where Chaeldar and the Zanaris bank are. The shed door of Lumbridge
 * Swamp leads in only with a Dramen staff WORN, and the walker's way out of Zanaris asks the same (the world index's connector
 * `item:dramen_staff:worn`), so the staff stays on from the first walk toward Zanaris until the bot is out of it again.
 */
export const DRAMEN_STAFF = 'Dramen staff';
/** Outside the shed door of Lumbridge Swamp (3202,3169): where the way out of Zanaris comes out. */
export const ZANARIS_EXIT = { x: 3202, z: 3173 };
export const STAFF_GEAR: Gear = { item: DRAMEN_STAFF, cost: 0, slot: 'weapon' };
export const inZanaris = (v: PlanView) =>
    v.x >= ZANARIS_AREA.minX &&
    v.x <= ZANARIS_AREA.maxX &&
    v.z >= ZANARIS_AREA.minZ &&
    v.z <= ZANARIS_AREA.maxZ &&
    v.floor === 0;
/** The completion message (or the gem saying no task) ends a fight. */
export const finished = (v: PlanView) => v.slayer === null;
/** The phase names of the shared phases. */
export const CHECK_PHASE = 'slayer-check';
export const DREZEL_PHASE = 'tower-drezel';
/**
 * The task of this spot can be got rid of at Turael: the plan rerolls, and the spot is not one of his own kinds.
 */
export const rerolls = (spec: SlayerPlanSpec, s: SlayerSpot) => spec.reroll && !TURAEL_KINDS.includes(s.key);
/**
 * A fight run at a spot with no respawn wait that found no target to reach and gained no XP: the spot's targets are caged, behind
 * a gate the walker does not open or gone, which more runs will not change (a spot with kills in its runs has XP). Such a run
 * fails the plan, except one that ended `nothing-reached` at a spot whose task is rerolled (`rerolls`): that is parked (`parked`)
 * and the task goes back to Turael. A spot with a respawn wait is left out: a slow respawn can end a run so with no kill.
 */
export const unreachable = (spec: SlayerPlanSpec, s: SlayerSpot, r: TaskResult) =>
    !s.respawn &&
    r.reason.startsWith(NO_FREE_REACHABLE) &&
    Object.values(r.xpGained).every(x => x === 0) &&
    !(r.code === NOTHING_REACHED && rerolls(spec, s));
/**
 * The spot's fight ended `nothing-reached` (a whole run, its walk and then the respawn wait, saw no free reachable target and
 * fought none) and the task has not been rerolled since: the spot is left, so the task goes back to Turael instead of the retries
 * (up to FIGHT_MAX_FAILS, a spot with a respawn wait SPARSE_MAX_FAILS, each a walk and a wait). The plan view keeps only the last
 * run, so `PARK_PHASE` latches the failure into a run count that a phase in between (a ladder's way out, a restock) cannot clear:
 * parked is more parks than parked rerolls. Turael's own kinds keep their retries: a slow respawn of bears or wolves ends a run so.
 */
const parked = (s: SlayerSpot, v: PlanView) =>
    !TURAEL_KINDS.includes(s.key) &&
    v.slayer?.key === s.key &&
    v.runs(PARK_PHASE) > 0 &&
    v.runs(PARK_PHASE) > v.runs(REROLL_PARKED_PHASE);
/** The phase that latches a `nothing-reached` fight, and the reroll that answers it (see `parked`). */
export const PARK_PHASE = 'slayer-park';
export const REROLL_PARKED_PHASE = 'reroll-parked';
/** The latch of a fight ended on the low-HP guard's `losing-fight` (see `recovering`), the rest and the refill after it, and the latch that ends it. */
export const LOST_PHASE = 'slayer-lost';
export const REST_PHASE = 'rest-lost';
export const RECOVERED_PHASE = 'slayer-recovered';
/** The latch of a recovery's flee that ended with the bot still in combat (see `fledOnce`). */
export const FLED_PHASE = 'slayer-fled';
/** The last phase run was a flee. */
export const justFled = (v: PlanView) => v.last?.phase.startsWith('flee-') === true;
export const refillPhase = (id: BankId) => `refill-${id}`;
/** The per-monster count of lost fights, latched right after `LOST_PHASE`, and the reroll that answers a monster lost too often. */
export const lostPhase = (s: SlayerSpot) => `slayer-lost-${slug(s.key)}`;
export const rerollLostPhase = (s: SlayerSpot) => `reroll-lost-${slug(s.key)}`;
/** Lost fights of one monster that park its task: a second loss means the fight is not winnable with this kit, and the next would be a death. */
const LOSS_LIMIT = 2;
/** Rest after a lost fight until HP is at this share of the maximum (the wait is capped at `REST_TICKS`). */
export const REST_HP_SHARE = 0.9;
/** The cap of the rest: HP regenerates slowly (a point a minute or so), so it rarely gets to `REST_HP_SHARE` and the low-HP guard eats the rest of the way. */
export const REST_TICKS = 300;
/**
 * The task's monster ended the fight on `losing-fight` `LOSS_LIMIT` times since its last loss-reroll: the task is rerolled at Turael
 * (a Turael kind cannot be: it keeps its recovery only). A count since the last reroll, not since the task began: the plan view has
 * no memory but the runs of phases.
 */
export const lossParked = (s: SlayerSpot, v: PlanView) =>
    !TURAEL_KINDS.includes(s.key) &&
    v.slayer?.key === s.key &&
    v.runs(lostPhase(s)) >= LOSS_LIMIT * (1 + v.runs(rerollLostPhase(s)));
/** The suffix of the combat phase that flicks a protection prayer, next to the plain one for the same spot and skill. */
export const FLICK_SUFFIX = '-flick';
/** The name of a spot's fight phase for a melee skill, plain or flicking. */
export const fightPhase = (s: SlayerSpot, skill: Melee, flick = false) =>
    twinName(`fight-${slug(s.key)}`, skill, flick);
/** The name of a combat phase for a melee skill and its flicking twin: `<base>-<skill>` plus `FLICK_SUFFIX`. */
export const twinName = (base: string, skill: Melee, flick: boolean) =>
    `${base}-${skill.toLowerCase()}${flick ? FLICK_SUFFIX : ''}`;
/** A phase name that is a spot's fight, finish or defend phase (the ones that can end on `losing-fight`). */
export const isFightPhase = (name: string) => /^(fight|finish|defend)-/.test(name);
/** Consecutive failed runs of one fight before the plan gives up on it (a thin spot fails a run after every few kills). */
export const FIGHT_MAX_FAILS = 8;
/**
 * A spot with a respawn wait (few spawns: bears, wolves, spiders) ends a run `no free reachable` after every couple of
 * kills, and a task is up to 50 kills: plan.ts clears the count only on a `done` run, so such a spot is given about as
 * many failed runs as kills. A spot with no kills at all is still ended by the plan's idle rail, not by this.
 */
export const SPARSE_MAX_FAILS = 60;
export const BARRIER_PHASE = 'tower-barrier';
export const OPEN_PHASE = 'morytania-open';
export const EXIT_PHASE = 'morytania-climb';
/**
 * The bot's own armour and weapon, which the Slayer gear takes the place of in the pack (Earmuffs and the Nose peg for the
 * helm, the Mirror shield for the shield, the two-handed spear for both shield and weapon). Between tasks the pieces go
 * back on (`regear-*`), and the restock keeps them in the pack (a deposit of everything else would bank them for good).
 */
const METALS = ['Bronze', 'Iron', 'Steel', 'Black', 'Mithril', 'Adamant', 'Rune', 'Dragon'];
/** The names the kit's items have (wiki/items: '<Metal> sq shield', not 'square shield'), by the slot they fill. */
export const KIT_PIECES = {
    head: ['full helm', 'med helm'],
    shield: ['kiteshield', 'sq shield'],
    weapon: ['scimitar', 'longsword', 'sword'],
} as const;
export type KitSlot = keyof typeof KIT_PIECES;
/** In the order they go back on: the weapon first (a two-handed one held the shield off). */
export const KIT_SLOTS: KitSlot[] = ['weapon', 'shield', 'head'];
/**
 * The metals in the order of their worth with the base level the kit needs (levelrequire/scripts/tier*.rs2: Attack for a weapon, Defence for
 * armour). Dragon is the exception: only the med helm (Defence 60) and the longsword (Lost City done, a weapon's `quest`) are wielded here; the scimitar and
 * the square shield ask a quest the plan does not check (Monkey Madness, Legends' Quest).
 */
export const KIT_TIERS: { metal: (typeof METALS)[number]; level: number; quest?: string }[] = [
    { metal: 'Bronze', level: 1 },
    { metal: 'Iron', level: 1 },
    { metal: 'Steel', level: 5 },
    { metal: 'Black', level: 10 },
    { metal: 'Mithril', level: 20 },
    { metal: 'Adamant', level: 30 },
    { metal: 'Rune', level: 40 },
    { metal: 'Dragon', level: 60, quest: 'zanaris' },
];
/** Whether the piece of that metal is one the plan wears (see KIT_TIERS). */
export const tierPieceOk = (tier: (typeof KIT_TIERS)[number], slot: KitSlot, piece: string) =>
    tier.metal !== 'Dragon' ||
    (slot === 'head' && piece === 'med helm') ||
    (slot === 'weapon' && piece === 'longsword');
/** The kit names of a slot that the plan wears: what `regear-*` equips by (the restock keeps every piece, `ALL_KIT_NAMES`). */
const kitNames = (slot: KitSlot) =>
    KIT_TIERS.flatMap(tier => KIT_PIECES[slot].filter(p => tierPieceOk(tier, slot, p)).map(p => `${tier.metal} ${p}`));
const kitPattern = (slot: KitSlot) => new RegExp(`^(${kitNames(slot).join('|')})$`, 'i');
/** Every piece of every metal, worn here or not: the restock keeps them all (a Dragon scimitar is the bot's own, though never put on). */
const ALL_KIT_NAMES = METALS.flatMap(m => KIT_SLOTS.flatMap(slot => KIT_PIECES[slot].map(p => `${m} ${p}`)));
/** The restock's keep list: the Slayer gear, the kit it displaces, and the keys that open the way. */
export const KEEP = [
    COINS,
    GEM_ITEM,
    DUSTY_KEY,
    JAIL_KEY,
    DRAMEN_STAFF,
    // The Kalphite way in (KALPHITE_SPOTS' `carry`).
    ...new Set(KALPHITE_SPOTS.flatMap(s => s.carry ?? [])),
    ...SLAYER_GEAR.map(g => g.item),
    ...ALL_KIT_NAMES,
];
export const packKit = (v: PlanView, re: RegExp) => v.state.inventory.some(i => re.test(i.name));
export const slug = (s: string) => s.replace(/\s+/g, '-');

/** The protection prayer flicked against each way of hitting, and the Prayer level it asks (skill_prayer/configs). */
export const PROTECTION = {
    melee: { prayer: 'Protect from Melee', level: 43 },
    ranged: { prayer: 'Protect from Missiles', level: 40 },
    magic: { prayer: 'Protect from Magic', level: 37 },
} as const;
/** The protection against a monster's attack style (melee when absent), or none when no prayer stops it. */
export const protectionOf = (attack: SlayerSpot['attack']) =>
    attack === 'none' ? undefined : PROTECTION[attack ?? 'melee'];
/** The least fish a flicked fight leaves with: the protection stops the hits of its kind, not a stray other style. */
const FLICK_MIN_FOOD = 4;
/** The bot can flick the protection prayer against that attack style now: the level, and a point to turn it on (a flick never drains one). */
export const flickReady = (attack: SlayerSpot['attack'], v: PlanView) => {
    const protection = protectionOf(attack);
    return (
        protection !== undefined && v.level('Prayer') >= protection.level && (v.state.prayers?.prayerPoints ?? 0) > 0
    );
};
/** Hill giants hunt players below combat 56 (learnings/hazards.md): more fish then. */
const HUNTED_MIN_FOOD = 8;
/**
 * Fish a fight starts with at least, and leaves at. A flicked fight takes fewer, except at a quest spot: its way out (the Tower's
 * stairs, past hunters of other styles) is made on that buffer, flicked or not.
 */
export const minFood = (s: SlayerSpot, v: PlanView) => {
    if (s.key === 'hill giants' && v.combatLevel < 56) return HUNTED_MIN_FOOD;
    if (s.quest === undefined && flickReady(s.attack, v)) return Math.max(FLICK_MIN_FOOD, Math.ceil(s.food.min / 2));
    return s.food.min;
};

/** The melee skills a fight can train, in the order `cutover` takes them. */
export const MELEE = ['Attack', 'Strength', 'Defence'] as const;
export type Melee = (typeof MELEE)[number];
/**
 * Which melee skill a fight trains, chosen from the levels when the phase is picked: `cutover` takes Attack until 99, then
 * Strength, then Defence; `lowest` the lowest of the three (ties in that order).
 */
export type TrainPolicy = 'cutover' | 'lowest';

/** The skill the next fight trains: never a level-99 one; with all three at 99, Strength (the fight still runs, `allowMaxed`). */
export function trainSkill(policy: TrainPolicy, v: PlanView): Melee {
    const open = MELEE.filter(m => v.level(m) < 99);
    if (open.length === 0) return 'Strength';
    return policy === 'cutover' ? open[0]! : open.reduce((a, b) => (v.level(b) < v.level(a) ? b : a));
}

export interface SlayerPlanSpec {
    master: Extract<SlayerMaster, 'Vannaka' | 'Turael' | 'Chaeldar'>;
    /** The spots this plan fights, by task. */
    spots: SlayerSpot[];
    /** A task with no spot is rerolled through Turael (Vannaka's and Chaeldar's plans) rather than refused. */
    reroll: boolean;
    /** The melee skill the fights train (Slayer carries Attack, Strength and Defence on the route to max); default `cutover`. */
    train?: TrainPolicy;
}

const spotOf = (spec: SlayerPlanSpec, key: string | undefined) => spec.spots.find(s => s.key === key);
/**
 * The barrier was refused again after Drezel's talk: the talk has run (`tower-drezel` runs > 0), the bot is outside Morytania and the
 * barrier was tried more often than the trapdoor was taken out (a pass is followed by an exit). The client never sees the quest stage,
 * so the attempt is the only test. One try is the refusal that made the talk due, hence the `+ 1`: a try beyond it came after the talk.
 */
const denied = (v: PlanView) =>
    !inMorytania(v) && v.runs(DREZEL_PHASE) > 0 && v.runs(BARRIER_PHASE) > v.runs(EXIT_PHASE) + 1;
/**
 * The barrier was tried without a pass since (more tries than exits) and Drezel has not been talked to this run: his barrier talk
 * (stage 60 -> 61) is due. A bot already at 61 (the usual case) passes the barrier at once and never makes the 300-tick walk and talk.
 * Counts, not the last run, so a phase in between cannot skip the talk.
 */
export const drezelDue = (v: PlanView) => v.runs(DREZEL_PHASE) === 0 && v.runs(BARRIER_PHASE) > v.runs(EXIT_PHASE);
/** Something worn is named exactly `item` (case-insensitive). */
export const worn = (v: PlanView, item: string) => wornBy(v.state, item);
/** The pack or the worn gear holds the item. */
const held = (v: PlanView, item: string) => v.inv(item) > 0 || worn(v, item);
/**
 * The Dramen staff may be wielded: the weapon slot is empty, holds a weapon the kit puts back (`regear-weapon-<metal>`: a metal sword, longsword
 * or scimitar), a piece of Slayer gear or the staff itself. Any other weapon (a whip, an axe) would go to the pack, be deposited by the
 * restock and never be restored.
 */
export const staffWieldable = (v: PlanView) => {
    const occupant = v.state.equipment.find(i => i.slot === WORN_SLOTS.weapon);
    return (
        occupant === undefined ||
        kitPattern('weapon').test(occupant.name) ||
        [...SLAYER_GEAR, STAFF_GEAR].some(g => g.slot === 'weapon' && exactName(g.item).test(occupant.name))
    );
};
/** The gear is in hand: a wearable carried or worn, a stack with at least its `min`. */
const gearHeld = (g: Gear, v: PlanView) => (g.slot === 'stack' ? v.inv(g.item) >= (g.min ?? 1) : held(v, g.item));
/** What buying the gear costs now: a stack's `take` at the shop price. */
export const gearCost = (g: Gear) => g.cost * (g.take ?? 1);
/** The phase names of a piece's errands: the shop buy, and the coin withdrawal at each master bank. */
export const buyPhase = (g: Gear) => `buy-${slug(g.item.toLowerCase())}`;
export const coinsPhase = (g: Gear) => `coins-${slug(g.item.toLowerCase())}`;
/** The last phase run was this piece's buy or coin errand and failed: the shop or the bank cannot supply it. */
const acquireFailed = (g: Gear, v: PlanView) =>
    (v.last?.status === 'failed' || v.last?.status === 'stuck') &&
    [buyPhase(g), coinsPhase(g)].some(n => v.last!.phase.startsWith(n));
/** The wield level the piece asks (beyond the Slayer level the spot states) is reached. */
const wieldable = (g: Gear, v: PlanView) => g.wield === undefined || v.level(g.wield.skill) >= g.wield.level;
/**
 * Coins the bank may add: whatever it was last seen holding, or unknown (the bank is not seen open until a restock or this
 * errand opens it), which counts as enough: the withdrawal opens it, and the next look decides. None in Morytania: the
 * bank the errand uses is on the other side of the barrier.
 */
export const bankCoins = (v: PlanView) => (inMorytania(v) ? 0 : (v.bank(COINS) ?? Infinity));
/** The gear is usable by the bot and held, or the pack (and the bank, withdrawn on the way) holds its price and the buy has not failed. */
const gearGettable = (g: Gear, v: PlanView) =>
    wieldable(g, v) && (gearHeld(g, v) || (!acquireFailed(g, v) && v.inv(COINS) + bankCoins(v) >= gearCost(g)));
/** The Dusty key is got by the plan's errand once the bot is strong enough for the Jailer. */
const keyGettable = (s: SlayerSpot, v: PlanView) => s.item === DUSTY_KEY && v.combatLevel >= JAILER_COMBAT;
/** Whether the bot can fight the spot now: its combat and Slayer levels, and the item, gear or quest its way needs. */
const ready = (s: SlayerSpot, v: PlanView) =>
    v.combatLevel >= s.minCombat &&
    !parked(s, v) &&
    !lossParked(s, v) &&
    (s.slayer === undefined || v.level('Slayer') >= s.slayer) &&
    (s.item === undefined || v.inv(s.item) > 0 || keyGettable(s, v)) &&
    (s.gear ?? []).every(g => gearGettable(g, v)) &&
    (s.quest === undefined || (v.questDone(s.quest) && !denied(v))) &&
    // The bank is unknown until seen open (`bankHasFood`'s convention): the restock finds out, and a bank without it fails the restock.
    (s.carry ?? []).every(i => v.inv(i) > 0 || (v.bank(i) ?? 1) > 0 || carryUsed(s, v, i));
/** The item and gear the fight needs are in hand (what `ready` allows the plan to fetch is not yet). */
const equipped = (s: SlayerSpot, v: PlanView) =>
    (s.item === undefined || v.inv(s.item) > 0) && (s.gear ?? []).every(g => gearHeld(g, v)) && !carryDue(s, v);
export const insideLadder = (l: Ladder, v: PlanView) => l.inside(v.x, v.z);
/** Inside the spot's dungeon, or past the gate that took the pass, the way in has been paid for: what it used up is not needed. */
const carryUsed = (s: SlayerSpot, v: PlanView, item: string) =>
    s.ladder !== undefined &&
    (insideLadder(s.ladder, v) ||
        (s.ladder.pastGate?.(v.x, v.z) === true && s.ladder.gateItems?.includes(item) === true) ||
        // The rope just used on the entrance: the climb that follows needs none.
        (item === s.ladder.down?.rope && v.lastDone(`rope-${s.ladder.name}`)));
/** The way in's items are not all in the pack (the restock at the spot's bank fetches them). */
const carryDue = (s: SlayerSpot, v: PlanView) => (s.carry ?? []).some(i => v.inv(i) === 0 && !carryUsed(s, v, i));
/** The spot's task is the current one, the bot can fight it and carries the food. */
const fightReady = (s: SlayerSpot, v: PlanView) =>
    v.slayer?.key === s.key && ready(s, v) && equipped(s, v) && foodN(v) >= minFood(s, v) && !recovering(v);
/** The spot's fight is on: it is ready, and a quest spot is fought from Morytania (the barrier phases take the bot there). */
export const fightOn = (s: SlayerSpot, v: PlanView) => fightReady(s, v) && (s.quest === undefined || inMorytania(v));
/** The task is a quest spot's, fightable, and the bot is still on the wrong side of the barrier. */
export const towerEntry = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    return s?.quest !== undefined && fightReady(s, v) && !inMorytania(v);
};
/** In Morytania with nothing to fight there (task done or not fightable, or no fish and no bank to restock from). */
export const leavingMorytania = (spec: SlayerPlanSpec, v: PlanView) => {
    if (!inMorytania(v)) return false;
    const s = spotOf(spec, v.slayer?.key);
    return !(s?.quest !== undefined && ready(s, v) && (foodN(v) >= minFood(s, v) || bankHasFood(v)));
};
/** The fish a restock or top-up at a bank takes up to: the most of any spot banked there, at least `MIN_TAKE` (24 at Chaeldar's bank). */
const MIN_TAKE = 10;
export const takeAt = (spec: SlayerPlanSpec, id: BankId) => {
    // Chaeldar's bank is no spot's: it is where a Tower or dungeon task starts, which carries a hard spot's fish.
    const masterBank = spec.master === 'Chaeldar' && id === MASTER_BANK.Chaeldar ? HARD.take : 0;
    return Math.max(...spec.spots.filter(s => s.bank === id).map(s => s.food.take), MIN_TAKE, masterBank);
};
/** Fish of any kind the bank is known to hold (0 until the bank was seen open: a top-up needs it seen, a restock does not). */
const bankFood = (v: PlanView) => FOOD.reduce((n, f) => n + (v.bank(f) ?? 0), 0);
/**
 * The bot is bound for a fightable spot, carries the fish to enter it (`minFood`) but not its target (`food.take`), and the
 * bank is known to hold some: it tops up first. Not once at the spot (a quest spot: in Morytania; any other: near its area),
 * where a retry of the fight is no reason for a trip. The bank is seen open by the restock that ran before the task.
 */
export const topUpDue = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    if (!s || !ready(s, v) || !equipped(s, v)) return false;
    const n = foodN(v);
    // What a top-up can reach: the bank's take (not the spot's), and the room the kept items leave in the pack.
    const reach = Math.min(
        s.food.take,
        takeAt(spec, bankNow(spec, v)),
        INVENTORY_SLOTS - (v.state.inventory.length - n),
    );
    if (n < minFood(s, v) || n >= reach || bankFood(v) === 0) return false;
    if (s.quest !== undefined) return !inMorytania(v);
    return !v.within({
        x: s.area.x,
        z: s.area.z,
        radius: s.area.radius + 25,
        ...(s.area.level !== undefined && { level: s.area.level }),
    });
};
/** The task has a spot the bot can fight now. */
export const fightable = (spec: SlayerPlanSpec, v: PlanView): boolean => {
    const s = spotOf(spec, v.slayer?.key);
    return s !== undefined && ready(s, v);
};
/** The task's spot is fightable, its way in needs items (`carry`) the pack lacks and the bank may hold: a restock fetches them. */
export const wayInDue = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    return (
        s !== undefined &&
        ready(s, v) &&
        carryDue(s, v) &&
        !v.lastFailed(`restock-${s.bank}`) &&
        !v.lastDone(`restock-${s.bank}`)
    );
};
/** The current task's spot is parked. */
export const parkedTask = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    return s !== undefined && parked(s, v);
};
/** The task can be got rid of at Turael: it is not one of his own kinds. */
export const rerollable = (spec: SlayerPlanSpec, v: PlanView) =>
    spec.reroll && v.slayer !== null && v.slayer !== undefined && !TURAEL_KINDS.includes(v.slayer.key);
/** The current task's spot is fightable but a piece of its Slayer gear is not in hand yet: the one to buy. */
export const missingGear = (spec: SlayerPlanSpec, v: PlanView): Gear | undefined => {
    const s = spotOf(spec, v.slayer?.key);
    return s && ready(s, v) ? (s.gear ?? []).find(g => !gearHeld(g, v)) : undefined;
};
/** The task is a Dusty-key one, fightable, and the bot has no key: the Jailer errand is due. */
export const keyDue = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    return s?.item === DUSTY_KEY && ready(s, v) && v.inv(s.item) === 0;
};
/** The task's spot needs this gear (a worn piece stays on for it, and is not swapped back for the bot's own kit). */
export const needsGear = (spec: SlayerPlanSpec, v: PlanView, g: Gear) =>
    spotOf(spec, v.slayer?.key)?.gear?.some(x => x.item === g.item) === true;

/** The bank on the way to the master: west of Edgeville the way to Vannaka is by Falador (the Wilderness-crossing route to his bank is refused). */
export const masterBankNow = (spec: SlayerPlanSpec, v: PlanView): BankId =>
    spec.master === 'Vannaka' && v.x < VANNAKA_WEST_X ? 'falador-west-bank' : MASTER_BANK[spec.master];
/** The banks the bot may withdraw coins at on the way to the master's shop. */
export const masterBanksOf = (spec: SlayerPlanSpec): BankId[] => [
    ...new Set<BankId>([
        MASTER_BANK[spec.master],
        ...(spec.master === 'Vannaka' ? ['falador-west-bank' as const] : []),
    ]),
];
/** The bank to restock at now: the fight spot's, else the master's. */
export const bankNow = (spec: SlayerPlanSpec, v: PlanView): BankId => {
    const s = spotOf(spec, v.slayer?.key);
    // A bank behind the barrier is no restock before the way in.
    if (s && (s.quest === undefined || inMorytania(v))) return s.bank;
    if (spec.master === 'Chaeldar' && v.slayer) return nearestBank(spec, v);
    return masterBankNow(spec, v);
};
/** Underground tiles are 6400 north of the surface above them (the dungeons' z 9400-9999). */
const surfaceZ = (z: number) => (z >= 6400 ? z - 6400 : z);
/**
 * Chaeldar's task is live but the bot is not at its spot (a Tower task entered through the barrier, a task to reroll at Turael): the
 * restock is at the plan's bank nearest the bot, not in Zanaris (a walk of hundreds of ticks that no errand needs). Zanaris itself
 * only for her own errands (`zanarisDue`) or from inside it; Canifis only from Morytania, its side of the barrier.
 */
const nearestBank = (spec: SlayerPlanSpec, v: PlanView): BankId => {
    if (inZanaris(v)) return MASTER_BANK.Chaeldar;
    const candidates = [...new Set(spec.spots.map(s => s.bank))].filter(id => inMorytania(v) || id !== 'canifis-bank');
    const dist = (id: BankId) => {
        const a = bankArea(id);
        return Math.max(Math.abs(a.x - v.x), Math.abs(surfaceZ(a.z) - surfaceZ(v.z)));
    };
    return candidates.reduce((best, id) => (dist(id) < dist(best) ? id : best), candidates[0]!);
};
export const foodLow = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    // A task that will be rerolled needs only the reroll's fish, not the spot's fight minimum.
    return foodN(v) < (s && ready(s, v) ? minFood(s, v) : 4);
};

/** The requirement entries a Slayer plan holds throughout. */
export function slayerRequires(spec: SlayerPlanSpec, minCombat: number): Record<string, (v: PlanView) => boolean> {
    const how = spec.reroll ? 'a spot or a Turael reroll' : 'a spot';
    return {
        // The walk into Zanaris needs the Dramen staff worn, which takes the weapon slot: only a weapon the plan puts back may be there.
        ...(spec.master === 'Chaeldar' && {
            'a metal sword, longsword or scimitar wielded, or no weapon (the Dramen staff takes the slot for Zanaris)':
                staffWieldable,
        }),
        [`combat level ${minCombat}+`]: v => v.combatLevel >= minCombat,
        'fish in the pack or the bank': v => foodN(v) > 0 || bankHasFood(v),
        [`a task with ${how} (${spec.spots.map(s => s.key).join(', ')})`]: v =>
            !v.slayer || (spotOf(spec, v.slayer.key) !== undefined && fightable(spec, v)) || rerollable(spec, v),
    };
}
