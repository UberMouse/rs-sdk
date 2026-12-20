// The Slayer plans' shared part: which monster a task is fought as and where (a spot per task), and the phases that
// work a task off: restock, fight until the game says the task is done, ask the master for the next one.
// The task is read from what the game said (`v.slayer`, lib/slayer.ts), and a phase's params are static, so each
// task gets its own combat phase, chosen by `v.slayer.key` (and one per melee skill it may train, see `train`). Spots are from the world index (wiki/npcs/<npc>.md,
// wiki/places/); the task names and what each master hands out are the content's (skill_slayer/configs/
// task_name.enum, slayer_master_tasks.dbrow, slayer_tasks.dbrow). Used by plans/slayer-vannaka.ts and
// plans/slayer-turael.ts.
import type { Phase, PlanView } from './plan';
import { phase } from './plan';
import { guardLabel } from './interrupts';
import type { TaskResult } from './task';
import { exactName, INVENTORY_SLOTS } from './util';
import { ZANARIS_AREA } from './connectors';
import { place } from './places';
import { SLAYER_MASTERS, type SlayerMaster } from './slayer';
import bank from '../tasks/bank';
import combat, { NO_FREE_REACHABLE, NOTHING_REACHED } from '../tasks/combat';
import interact from '../tasks/interact';
import items, { WORN_SLOTS } from '../tasks/items';
import shop from '../tasks/shop';
import talk from '../tasks/talk';
import wait from '../tasks/wait';
import travel from '../tasks/travel';
import slayerMaster from '../tasks/slayer-master';

/** A fight spot: one task's monster, where to meet it, and the bank to restock at. */
export interface SlayerSpot {
    /** The task as `slayerKey` words it (task_name.enum lower-cased: 'hill giants', 'moss giant'). */
    key: string;
    /** The NPC to fight, by exact name as the combat task matches it. */
    target: string;
    area: { x: number; z: number; radius: number; level?: number };
    /** The bank to restock at, a `bank:` place id (conductor/tools/places.ts). */
    bank: BankId;
    /** Combat level the spot is fought from (the master's own floor for the task, or a margin for hazards). */
    minCombat: number;
    /** Fish carried at the start of a fight and the least a fight carries on (a restock when fewer are left). */
    food: { take: number; min: number };
    /**
     * A quest (lib/quests.ts id) the way to the spot needs done: Priest in Peril opens Morytania. Its tab colour is not
     * the whole truth (the barrier needs one more talk): the spot is fought only from Morytania, which the plan enters
     * through the barrier phases and leaves by the east trapdoor.
     */
    quest?: string;
    /**
     * An item the way to the spot needs in the pack (the Dusty key of the Taverley gate). The key is got by the plan's
     * errand (the Jailer's key, Velrak's cell, Velrak) when the bot has none and fights from `JAILER_COMBAT`.
     */
    item?: string;
    /** The Slayer level the monster needs to be hurt (skill_slayer/configs/slayer_req.enum); assignment already needs it. */
    slayer?: number;
    /** Slayer-shop gear the fight needs (bought once at the master's shop, worn or used by the fight). */
    gear?: Gear[];
    /** Finish the monster with its item at low HP (a Bag of salt on a rockslug): the `combat` finisher. */
    finisher?: boolean;
    /** Bury the bones the kills drop (big bones, dragon bones) for Prayer XP. */
    bones?: boolean;
    /** Ticks to wait for a respawn before the fight fails (a spot with few spawns). */
    respawn?: number;
    /** A dungeon the walker cannot plan a way into (its floor is off the world index's graph): entered by its ladder. */
    ladder?: Ladder;
    /**
     * Items the way in uses up (a Rope for the Kalphite tunnel, the Shantay pass of the desert gate): the restock at the spot's bank
     * withdraws one of each, and the fight starts with them in the pack. Not needed once inside the spot's `ladder` dungeon.
     */
    carry?: string[];
    /**
     * A tile the bot goes to first, by `travel`, while `pending` holds: the combat walk plans its own route and neither
     * knows a quest (`met`) nor keeps out of the Wilderness when the way round is long.
     */
    via?: Via;
    /** How far above the bot's combat level the monster may stand (the combat task's `maxLevelGap`). */
    gap?: number;
}

/**
 * A piece of Slayer-shop gear. Wearables (`head`, `shield`, `weapon`) are bought once and worn by the fight; a `stack` is
 * used up (bags of salt), bought `take` at a time whenever fewer than `min` are left.
 */
export interface Gear {
    item: string;
    /** The shop's price for one (skill_slayer/configs/slayer.obj `cost`; every master's shop sells it at that price). */
    cost: number;
    slot: 'head' | 'shield' | 'weapon' | 'stack';
    take?: number;
    min?: number;
    /** Wielded with both hands: the shield slot is empty while it is worn. */
    twoHanded?: boolean;
    /** The base level a skill needs to wield or wear it, beyond the Slayer level (slayer_equipment.rs2). */
    wield?: { skill: 'Attack' | 'Defence'; level: number };
}

export interface Via {
    x: number;
    z: number;
    level?: number;
    /** Requirement tokens the route needs that the state does not show (`travel`'s `met`). */
    met?: string[];
    /** The trip is still to make. */
    pending(v: PlanView): boolean;
}

/**
 * A ladder into a dungeon whose floor the walker's graph does not hold: a route from the surface to a tile below ends
 * `no-connector`, so the plan climbs the ladder itself (`interact` walks to its foot on the plane) and fights inside.
 */
export interface Ladder {
    /** The dungeon's name, for the phase names. */
    name: string;
    /** Where to stand on the surface to climb down, and where to stand below to climb up. */
    top: { x: number; z: number };
    foot: { x: number; z: number };
    /** The floor of `foot` (default 0: the ice dungeon's tiles are asked on the surface plane). */
    footLevel?: number;
    /** The entrance and exit locs when they are not a `Ladder` climbed down and up; `rope` is the item used on the entrance first. */
    down?: { loc: string; option: string; rope?: string };
    up?: { loc: string; option: string };
    /** Whether a tile is inside the dungeon. */
    inside(x: number, z: number): boolean;
    /** Whether a tile is on the way in, past a gate that used up some of the spot's `carry` (`gateItems`): those are not needed there. */
    pastGate?(x: number, z: number): boolean;
    gateItems?: string[];
    /** The NPCs there that attack the bot on its way out: fought off before the climb (a ladder is refused in combat). */
    defend: string[];
}

/** Combat 52 and 55 bots died to the dungeon's ice warriors and giants; a combat-60 one passed (learnings/hazards.md). */
const ICE_DUNGEON_COMBAT = 60;
/** Taverley Dungeon: its skeletons hunt combat 50 and under, and bats and ghosts share the way (learnings/hazards.md). */
const TAVERLEY_COMBAT = 51;
/** The Dwarven Mine under Falador: king scorpions hunt combat 64 and under at the stairs landing (learnings/hazards.md). */
const DWARVEN_MINE_COMBAT = 65;
/** White wolves (level 38) hunt combat 76 and under (learnings/hazards.md). */
const WHITE_WOLF_COMBAT = 77;
/** The Asgarnian Ice Dungeon's ladder at Mudskipper Point (wiki/quests/knights-sword.md; the Knight's Sword plan climbs it). */
const ICE_DUNGEON: Ladder = {
    name: 'ice-dungeon',
    top: { x: 3009, z: 3150 },
    foot: { x: 3009, z: 9550 },
    inside: (x, z) => z >= 9500 && z <= 9620 && x >= 2975 && x <= 3080,
    defend: ['Ice warrior', 'Ice giant'],
};

/** What the way into the Kalphite Lair uses up: a Rope on the tunnel entrance, a Shantay pass at the desert gate. */
const ROPE = 'Rope';
const SHANTAY_PASS = 'Shantay pass';
/**
 * The Kalphite Lair under the Kharidian desert (server/content/scripts/areas/area_kalphite: the burrow entrance at (3227,3108) takes a
 * Rope used on it, then `Climb-down` lands at (3483,9510); the lair's rope loc (3483,9509) climbs back up to (3226,3108)). The world
 * index has the exit but not the entrance, so the plan makes the trip itself; the walker takes the Shantay pass gate on the way.
 */
const KALPHITE_LAIR: Ladder = {
    name: 'kalphite-lair',
    top: { x: 3227, z: 3110 },
    foot: { x: 3483, z: 9509 },
    footLevel: 2,
    down: { loc: '^Tunnel entrance$', option: '^Climb-down$', rope: ROPE },
    up: { loc: '^Rope$', option: '^Climb-up$' },
    inside: (x, z) => z >= 9400 && z <= 9600 && x >= 3400 && x <= 3560,
    // South of the Shantay Pass gate (3304,3117), landing included ((3304,3115), shantay_pass.rs2): the desert, where the gate has taken the pass.
    pastGate: (x, z) => z >= 3000 && z <= 3115 && x >= 3150 && x <= 3320,
    gateItems: [SHANTAY_PASS],
    // None: the lair's workers keep coming, so a fight "until out of combat" went on for minutes and ate all the fish (live); the rope
    // climbs in combat.
    defend: [],
};

export type BankId =
    | 'al-kharid-bank'
    | 'edgeville-bank'
    | 'draynor-bank'
    | 'falador-west-bank'
    | 'falador-east-bank'
    | 'varrock-east-bank'
    | 'catherby-bank'
    | 'canifis-bank'
    | 'seers-village-bank'
    | 'zanaris-bank';

/** Falador's west bank: the surface route from Edgeville to the spots around it that keeps out of the Wilderness. */
const FALADOR_VIA: Via = {
    x: 3012,
    z: 3355,
    pending: v => v.z < 9000 && v.x > 3012 + 60,
};
const TOWER_GROUND_VIA: Via = {
    x: 3420,
    z: 3556,
    level: 0,
    met: ['quest:priestperil>=61'],
    pending: v => !v.within({ x: 3420, z: 3556, radius: 45, level: 0 }),
};
/**
 * Aggressive level-96 aberrant specters (no nose peg) roam the first floor's z 3545-3556 (x 3408-3443); the areas keep to
 * z 3558 and up, where the bloodveld and infernal mage spawns are (wiki/npcs/aberrant-specter.md, bloodveld.md, infernal-mage.md).
 */
const TOWER_BLOODVELD_AREA = { x: 3418, z: 3568, radius: 9, level: 1 };
const TOWER_MAGE_AREA = { x: 3440, z: 3568, radius: 10, level: 1 };
/** The Slayer Tower's first floor, which the combat walk cannot plan to: the way in is the Paterdomus trapdoor, with the quest. */
const TOWER_VIA: Via = {
    x: 3425,
    z: 3566,
    level: 1,
    met: ['quest:priestperil>=61'],
    pending: v => !v.within({ x: 3425, z: 3566, radius: 45, level: 1 }),
};
/** Paterdomus: the mausoleum dungeon under the temple, where Drezel and the barrier's dungeon side are. */
const inPaterdomusDungeon = (v: PlanView) => v.x >= 3395 && v.x <= 3445 && v.z >= 9856 && v.z <= 9919;
/** The z from which the Tower's west wall reaches x 3400 (its first-floor bloodveld area reaches x 3409), north of the Paterdomus temple. */
const TOWER_WEST_Z = 3520;
/** The Morytania side of the holy barrier, any floor: the Tower, Canifis, the temple's east trapdoor. */
const inMorytania = (v: PlanView) => v.z > 3400 && v.z < 4000 && (v.x >= 3420 || (v.x >= 3400 && v.z >= TOWER_WEST_Z));
/** Walk tokens (Priest in Peril stages 4, 5, 6, 8) for the temple door, the dungeon's two gates and the cell door: a bot with the quest done passes them all. */
const DUNGEON_MET = ['quest:priestperil>=4', 'quest:priestperil>=5', 'quest:priestperil>=6', 'quest:priestperil>=8'];
const DREZEL = { npc: '^Drezel$', at: { x: 3438, z: 9895, tolerance: 3, met: DUNGEON_MET } };
const BARRIER = {
    target: 'loc' as const,
    name: '^Holy barrier$',
    option: '^Pass-through$',
    expect: 'pass through the holy barrier',
    at: { x: 3440, z: 9889, tolerance: 2 },
};
/** The temple's east trapdoor, on the Morytania side: lands by Drezel at (3440,9887). */
const EAST_TRAPDOOR = { x: 3422, z: 3485, tolerance: 1 };
/** Floor 0 explicitly: a walk with no floor stays on the bot's own, and from the Tower's first floor the surface bank is then unreachable. */
const bankArea = (id: BankId) => ({ ...place(`bank:${id}`).area(4), level: 0 });

/**
 * The Slayer shop's gear (skill_slayer/configs/slayershop.inv, slayer.obj, scripts/slayer_equipment.rs2 for the wear
 * levels), sold at the same price by every master. Default stock only: nothing here needs a player's trade.
 */
export const EARMUFFS: Gear = { item: 'Earmuffs', cost: 200, slot: 'head' };
export const NOSE_PEG: Gear = { item: 'Nose peg', cost: 200, slot: 'head' };
export const MIRROR_SHIELD: Gear = {
    item: 'Mirror shield',
    cost: 5000,
    slot: 'shield',
    wield: { skill: 'Defence', level: 20 },
};
export const LEAF_BLADED_SPEAR: Gear = {
    item: 'Leaf-bladed spear',
    cost: 31000,
    slot: 'weapon',
    twoHanded: true,
    wield: { skill: 'Attack', level: 50 },
};
/** A rockslug task is up to 60 kills and a bag is used up per try: a stack for the task. */
export const BAG_OF_SALT: Gear = { item: 'Bag of salt', cost: 10, slot: 'stack', take: 70, min: 5 };
export const SLAYER_GEAR: readonly Gear[] = [EARMUFFS, NOSE_PEG, MIRROR_SHIELD, LEAF_BLADED_SPEAR, BAG_OF_SALT];
/** Combat level the Jailer (level 47, aggressive) is fought from for the Dusty key's Jail key. */
export const JAILER_COMBAT = 60;
/** The key of the Taverley gate, and the Jailer's drop that opens Velrak's cell (the way to it). */
const DUSTY_KEY = 'Dusty key';
const COINS = 'Coins';
const JAIL_KEY = 'Jail key';

const EASY = { take: 10, min: 3 };
const MEDIUM = { take: 16, min: 5 };
const HARD = { take: 24, min: 7 };
/** The fight ends below `min` fish (`until` of the fight phases) so the walk out is made on fish: more than HARD where that walk is long. Crawlers poison, the black demons stand deep in the Taverley Dungeon. */
const DEEP_FOOD = { take: 24, min: 10 };
const CRAWLER_FOOD = { take: 16, min: 5 };

/**
 * What Vannaka hands out that the bot can fight with the catalog as it is (no head or hand gear, no use-item
 * finisher, no Slayer level), at combat 60 to 90. Weights and amounts: skill_slayer/configs/slayer_master_tasks.dbrow.
 */
export const VANNAKA_SPOTS: SlayerSpot[] = [
    {
        key: 'hill giants',
        target: 'Hill giant',
        area: { x: 3107, z: 9834, radius: 12 },
        bank: 'edgeville-bank',
        minCombat: 40,
        food: MEDIUM,
        bones: true,
    },
    {
        key: 'ice giants',
        target: 'Ice giant',
        area: { x: 3053, z: 9576, radius: 16 },
        bank: 'draynor-bank',
        minCombat: ICE_DUNGEON_COMBAT,
        food: MEDIUM,
        bones: true,
        respawn: 60,
        ladder: ICE_DUNGEON,
    },
    {
        key: 'ice warriors',
        target: 'Ice warrior',
        area: { x: 3053, z: 9576, radius: 16 },
        bank: 'draynor-bank',
        minCombat: ICE_DUNGEON_COMBAT,
        food: MEDIUM,
        ladder: ICE_DUNGEON,
    },
    {
        key: 'moss giant',
        target: 'Moss giant',
        area: { x: 3161, z: 9894, radius: 15 },
        bank: 'varrock-east-bank',
        minCombat: 40,
        food: MEDIUM,
        bones: true,
        respawn: 60,
    },
    {
        key: 'blue dragons',
        target: 'Baby blue dragon',
        area: { x: 2898, z: 9766, radius: 13 },
        bank: 'falador-west-bank',
        minCombat: 65,
        food: MEDIUM,
        item: DUSTY_KEY,
        bones: true,
        respawn: 60,
    },
    {
        key: 'hellhounds',
        target: 'Hellhound',
        area: { x: 2859, z: 9845, radius: 19 },
        bank: 'falador-west-bank',
        minCombat: 90,
        food: HARD,
        item: DUSTY_KEY,
        gap: 50,
        respawn: 60,
    },
];

/**
 * The Slayer Tower (Morytania, Priest in Peril), for the tasks that need a Slayer level but no gear: bloodveld
 * (Slayer 50, Vannaka's most common task once the quest is done), infernal mages (45) and crawling hands (5, also
 * Turael's). The way in is Paterdomus's holy barrier, which opens only at quest stage 61: the quest done (60) plus Drezel's
 * talk about the barrier afterwards (`drezel_access_holy_barrier`). The client sees the tab green from 60 and never the
 * varp, so the plan tries the barrier first (`tower-barrier`, the real test). After a refusal it talks to Drezel
 * (`tower-drezel`, once a run; at stage 61 it ends failed and harmless) and tries the barrier again. A second refusal locks the
 * Tower out for the run (`denied`; the plan view holds no memory across runs) and the task is rerolled (a Turael kind ends
 * `plan requires ...`). Wiki: npcs/bloodveld.md, infernal-mage.md, crawling-hand.md, quests/priest-in-peril.md.
 */
export const TOWER_SPOTS: SlayerSpot[] = [
    {
        key: 'bloodveld',
        target: 'Bloodveld',
        area: TOWER_BLOODVELD_AREA,
        bank: 'canifis-bank',
        minCombat: 60,
        food: HARD,
        quest: 'priestperil',
        gap: 30,
        via: TOWER_VIA,
        // Big bones among the drops (wiki/npcs): buried inline for Prayer XP.
        bones: true,
    },
    {
        key: 'infernal mages',
        target: 'Infernal Mage',
        area: TOWER_MAGE_AREA,
        bank: 'canifis-bank',
        minCombat: 60,
        food: HARD,
        quest: 'priestperil',
        gap: 30,
        via: TOWER_VIA,
    },
    {
        key: 'crawling hands',
        target: 'Crawling Hand',
        area: { x: 3420, z: 3556, radius: 18 },
        bank: 'canifis-bank',
        minCombat: 30,
        food: EASY,
        quest: 'priestperil',
        via: TOWER_GROUND_VIA,
    },
    // Level 23, a screech that drains the stats and hits for a tenth of the hitpoints unless Earmuffs are worn (Slayer 15;
    // skill_slayer/scripts/npcs/banshee.rs2). `cowardly`: it hunts combat 46 and under, so the floor is above it.
    {
        key: 'banshees',
        target: 'Banshee',
        // The four spawn rows of wiki/npcs/banshee.md (x 3424-3444, z 3537-3569) and their wander, ground floor.
        area: { x: 3436, z: 3552, radius: 18 },
        bank: 'canifis-bank',
        minCombat: 50,
        food: EASY,
        quest: 'priestperil',
        slayer: 15,
        gear: [EARMUFFS],
        via: TOWER_GROUND_VIA,
    },
];

/**
 * Several aggressive specters hit a worn-nose-peg bot for up to 8 each, and a kill costs a dozen fish or more (learnings/hazards.md:
 * combat 97 does not survive, combat 126 does; 110 is between the two, not yet tried).
 */
const SPECTER_COMBAT = 110;
const SPECTER_FOOD = { take: 28, min: 14 };
/**
 * A level-172 demon with 157 HP, a guess no run has measured: above the specter floor (110, where a combat-97 bot died) and the hellhound
 * floor (90).
 */
const BLACK_DEMON_COMBAT = 115;
/**
 * Vannaka's Slayer Tower task that needs the Nose peg: aberrant specters (level 96, aggressive, 90 HP) on the first floor.
 * Worn, their goo hits for at most 8; without it for 14 with every stat drained by 80%, so the fight needs it (Slayer 60,
 * skill_slayer/scripts/npcs/aberrant_specter.rs2). The area is the roaming south half, which the bloodveld areas above keep out of.
 * The fight is long: see SPECTER_COMBAT.
 */
export const SPECTER_SPOTS: SlayerSpot[] = [
    {
        key: 'aberrant specters',
        target: 'Aberrant specter',
        area: { x: 3424, z: 3541, radius: 15, level: 1 },
        bank: 'canifis-bank',
        minCombat: SPECTER_COMBAT,
        food: SPECTER_FOOD,
        quest: 'priestperil',
        slayer: 60,
        gear: [NOSE_PEG],
        gap: 30,
        via: TOWER_VIA,
    },
];

/** Canifis, east of the Tower: its barrier is the same, the town is on the ground floor and walked to from the east side. */
const CANIFIS_VIA: Via = {
    x: 3500,
    z: 3490,
    level: 0,
    met: ['quest:priestperil>=61'],
    pending: v => !v.within({ x: 3500, z: 3490, radius: 40, level: 0 }),
};
/**
 * A Wolfman (combat 88, 100 HP) costs about five fish a kill at Attack 64 to 77 and Defence 64: carried by the dozen, restocked at
 * twelve (learnings/hazards.md).
 */
const WEREWOLF_FOOD = { take: 24, min: 12 };
/**
 * Werewolves, a task of both masters' lists (Slayer 1, combat 60; Priest in Peril for the way in): the townsfolk of Canifis. A
 * `Man` or `Woman` turns into a `Wolfman` when it is attacked, and only that form is a werewolf to the task (canifis.npc); it
 * does so only when the attacker wears no Wolfbane dagger (canafis_citizen.rs2), which the plan never wields. The fight target is
 * the citizen: a `Wolfman` is not there before one is hit. Canifis's bank is 20 tiles away.
 */
export const WEREWOLF_SPOTS: SlayerSpot[] = [
    {
        key: 'werewolves',
        target: 'Man',
        area: { x: 3500, z: 3490, radius: 22 },
        bank: 'canifis-bank',
        minCombat: 75,
        food: WEREWOLF_FOOD,
        quest: 'priestperil',
        gap: 30,
        via: CANIFIS_VIA,
    },
];

/**
 * The Fremennik Slayer Dungeon (cave south-east of Rellekka, (2797,3614) down to (2808,10002): a crossing of the world
 * index, so the walker plans in and out), for Vannaka's tasks that need a Slayer level or Slayer gear. No bank near:
 * Seers' Village's is the nearest (~190 run ticks to the rockslugs). Spawns and levels: wiki/npcs/<monster>.md and
 * wiki/places/fremennik-slayer-dungeon.md; the floors follow the monster levels and what they hit with (none is in
 * learnings/hazards.md yet). Pyrefiends and jellies need no gear.
 */
const SEERS = 'seers-village-bank' as const;
export const FREMENNIK_SPOTS: SlayerSpot[] = [
    {
        key: 'rockslugs',
        target: 'Rockslug',
        area: { x: 2799, z: 10018, radius: 12 },
        bank: SEERS,
        minCombat: 30,
        food: EASY,
        slayer: 20,
        gear: [BAG_OF_SALT],
        finisher: true,
    },
    {
        key: 'cockatrice',
        target: 'Cockatrice',
        area: { x: 2792, z: 10034, radius: 14 },
        bank: SEERS,
        minCombat: 45,
        food: MEDIUM,
        slayer: 25,
        gear: [MIRROR_SHIELD],
    },
    {
        key: 'pyrefiends',
        target: 'Pyrefiend',
        area: { x: 2761, z: 10005, radius: 15 },
        bank: SEERS,
        minCombat: 45,
        food: MEDIUM,
        slayer: 30,
    },
    {
        key: 'basilisks',
        target: 'Basilisk',
        area: { x: 2742, z: 10009, radius: 17 },
        bank: SEERS,
        minCombat: 65,
        food: HARD,
        slayer: 40,
        gear: [MIRROR_SHIELD],
        gap: 30,
    },
    {
        key: 'jellies',
        target: 'Jelly',
        area: { x: 2704, z: 10027, radius: 12 },
        bank: SEERS,
        minCombat: 70,
        food: HARD,
        slayer: 52,
        gap: 30,
    },
    // Hurt only by the leaf-bladed spear (two-handed: the shield comes off), Slayer 55 and Attack 50 to wield it.
    {
        key: 'turoth',
        target: 'Turoth',
        area: { x: 2723, z: 10004, radius: 14 },
        bank: SEERS,
        minCombat: 80,
        food: HARD,
        slayer: 55,
        gear: [LEAF_BLADED_SPEAR],
        gap: 30,
    },
    // Level 106 and aggressive (hunts any player): the floor is the combat that survives its hits.
    {
        key: 'kurask',
        target: 'Kurask',
        area: { x: 2698, z: 9997, radius: 11 },
        bank: SEERS,
        minCombat: 90,
        food: HARD,
        slayer: 70,
        gear: [LEAF_BLADED_SPEAR],
        gap: 30,
        // Big bones among the drops (wiki/npcs): buried inline for Prayer XP.
        bones: true,
    },
];

/**
 * What only Chaeldar hands out (skill_slayer/configs/slayer_master_tasks.dbrow chaeldar_task_table), beside the spots of
 * Vannaka and Turael she shares: cave crawlers in the Fremennik Slayer Dungeon, black demons in the Taverley Dungeon (level 172).
 * Not fought, and rerolled: gargoyles, and the Slayer Tower's second floor (nechryael 80, abyssal demons 85): see plans/slayer-chaeldar.ts.
 */
export const CHAELDAR_SPOTS: SlayerSpot[] = [
    {
        key: 'cave crawlers',
        target: 'Cave crawler',
        // The wiki's spawn box x 2781-2795, z 9992-10000 (8 spawns) and its wander.
        area: { x: 2788, z: 9996, radius: 18 },
        bank: SEERS,
        minCombat: 40,
        food: CRAWLER_FOOD,
        slayer: 10,
    },
    // Level 172, 157 HP, not aggressive: the Taverley Dungeon's four spawns (x 2854-2869, z 9769-9781), behind the Dusty-key gate
    // like the blue dragons (the world index: reach `item:dusty_key:held`).
    {
        key: 'black demons',
        target: 'Black Demon',
        area: { x: 2861, z: 9775, radius: 14 },
        bank: 'falador-west-bank',
        minCombat: BLACK_DEMON_COMBAT,
        food: DEEP_FOOD,
        item: DUSTY_KEY,
        gap: 80,
        respawn: 60,
    },
];

/**
 * Kalphite (Turael's own kind, so no reroll takes it back; Chaeldar weight 11): the workers (level 28, 40 HP, not aggressive, ~800
 * Slayer XP a kill live) of the lair's east side, with the Rope and Shantay pass the way in uses up. The soldiers (85) beside them are
 * not aggressive either and the guardians (141) stay in the queen's chamber; the floor is a margin over the soldiers' level.
 */
const KALPHITE_COMBAT = 100;
export const KALPHITE_SPOTS: SlayerSpot[] = [
    {
        key: 'kalphite',
        target: 'Kalphite Worker',
        // The workers' spawns of wiki/npcs/kalphite-worker.md east of the entrance landing (the soldiers' are west of x 3495, z 9491-9501).
        area: { x: 3492, z: 9518, radius: 26, level: 2 },
        bank: 'al-kharid-bank',
        minCombat: KALPHITE_COMBAT,
        food: MEDIUM,
        ladder: KALPHITE_LAIR,
        carry: [ROPE, SHANTAY_PASS],
    },
];

/** What Turael hands out that the bot can fight with no quest and no Slayer level. */
export const TURAEL_SPOTS: SlayerSpot[] = [
    {
        key: 'goblins',
        target: 'Goblin',
        area: { x: 3000, z: 3208, radius: 18 },
        bank: 'draynor-bank',
        minCombat: 20,
        food: EASY,
    },
    {
        key: 'cows',
        target: 'Cow',
        area: { x: 3034, z: 3306, radius: 14 },
        bank: 'falador-east-bank',
        minCombat: 20,
        food: EASY,
    },
    {
        key: 'birds',
        target: 'Chicken',
        area: { x: 3017, z: 3290, radius: 14 },
        bank: 'falador-east-bank',
        minCombat: 20,
        food: EASY,
    },
    {
        key: 'scorpions',
        target: 'Scorpion',
        area: { x: 3045, z: 9779, radius: 14 },
        bank: 'falador-east-bank',
        minCombat: DWARVEN_MINE_COMBAT,
        food: EASY,
        via: FALADOR_VIA,
    },
    {
        key: 'dwarves',
        target: 'Dwarf',
        area: { x: 3018, z: 9815, radius: 14 },
        bank: 'falador-east-bank',
        minCombat: DWARVEN_MINE_COMBAT,
        food: EASY,
        via: FALADOR_VIA,
    },
    {
        key: 'zombies',
        target: 'Zombie',
        area: { x: 3125, z: 9863, radius: 12 },
        bank: 'edgeville-bank',
        minCombat: 30,
        food: EASY,
    },
    {
        key: 'skeletons',
        target: 'Skeleton',
        area: { x: 3141, z: 9873, radius: 12 },
        bank: 'edgeville-bank',
        minCombat: 30,
        food: EASY,
    },
    {
        key: 'rats',
        target: 'Giant rat',
        area: { x: 3119, z: 9885, radius: 12 },
        bank: 'edgeville-bank',
        minCombat: 20,
        food: EASY,
    },
    {
        key: 'spiders',
        target: 'Giant spider',
        area: { x: 3097, z: 9878, radius: 8 },
        bank: 'edgeville-bank',
        minCombat: 20,
        food: EASY,
        respawn: 60,
    },
    {
        key: 'bats',
        target: 'Giant bat',
        area: { x: 2915, z: 9833, radius: 14 },
        bank: 'falador-west-bank',
        minCombat: TAVERLEY_COMBAT,
        food: EASY,
    },
    {
        key: 'ghosts',
        target: 'Ghost',
        area: { x: 2911, z: 9850, radius: 16 },
        bank: 'falador-west-bank',
        minCombat: TAVERLEY_COMBAT,
        food: EASY,
    },
    {
        key: 'bears',
        target: 'Bear',
        area: { x: 2973, z: 3488, radius: 26 },
        bank: 'falador-west-bank',
        minCombat: 30,
        food: EASY,
        respawn: 100,
        via: FALADOR_VIA,
    },
    {
        key: 'wolves',
        target: 'White wolf',
        area: { x: 2850, z: 3490, radius: 22 },
        bank: 'catherby-bank',
        minCombat: WHITE_WOLF_COMBAT,
        food: EASY,
        respawn: 60,
        via: FALADOR_VIA,
    },
];

/** The task kinds Turael hands out: he rerolls only a task that is not one of these (slayer_task.rs2 has_turael_task). */
export const TURAEL_KINDS: readonly string[] = [
    'monkeys',
    'spiders',
    'dwarves',
    'bats',
    'bears',
    'ghosts',
    'kalphite',
    'dogs',
    'goblins',
    'wolves',
    'skeletons',
    'crawling hands',
    'banshees',
    'werewolves',
    'rats',
    'cows',
    'birds',
    'scorpions',
    'zombies',
    'cave crawlers',
];

/** Where each master stands: the bank the bot restocks at on the way to him (Burthorpe has none). */
const MASTER_BANK: Record<SlayerPlanSpec['master'], BankId> = {
    Vannaka: 'edgeville-bank',
    Turael: 'falador-west-bank',
    Chaeldar: 'zanaris-bank',
};

/** West of this, with no task, Vannaka is reached from Falador (Barbarian Village); east of it from Edgeville. */
const VANNAKA_WEST_X = 3070;
/** Fish the plan eats, best heal first (Shark 20, Swordfish 14, Lobster 12, Tuna 10, Salmon 9, Trout 7): a pack of the best kind lasts longest. */
const FOOD = ['Shark', 'Swordfish', 'Lobster', 'Tuna', 'Salmon', 'Trout'];
/** The plans' `bankNeeds`: some of the fish the restock phases withdraw, in the pack, worn or the bank. */
export const SLAYER_BANK_NEEDS = [
    { item: new RegExp(`^(${FOOD.join('|')})$`, 'i'), count: 4, label: `fish (${FOOD.join(', ')})` },
];
/** Fish the pack holds, of any kind in FOOD. */
const foodN = (v: PlanView) => FOOD.reduce((n, f) => n + v.inv(f), 0);
/** The fish a `finish-*` fight keeps in the pack: at or below it the fight is left. */
const FINISH_FOOD_FLOOR = 1;
/** Down to the last fish (or none) with something still hitting the bot: a `finish-*` fight has ended here, so the flee phases take over. */
const starving = (v: PlanView) => v.state.player?.combat.inCombat === true && foodN(v) <= FINISH_FOOD_FLOOR;
/** The fight just ended on the low-HP guard's `losing-fight`: the food no longer outheals the attackers, so run like a starving bot. */
const losingFight = (v: PlanView) => v.state.player?.combat.inCombat === true && v.last?.code === 'losing-fight';
/** Down to the last fish, or the last fight was lost despite eating, with something still hitting the bot. */
const mustFlee = (v: PlanView) => starving(v) || losingFight(v);
const GEM_ITEM = 'Enchanted gem';
const hasGem = (v: PlanView) => v.inv(GEM_ITEM) > 0;
/** The bank has food for a restock: not known to be empty (undefined until the bank was seen open). */
const bankHasFood = (v: PlanView) => FOOD.reduce((n, f) => n + (v.bank(f) ?? 1), 0) > 0;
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
const ASSIGN_PHASE = 'slayer-assign';
const GEM_MAX_PRICE = 25;
/** The task is unknown and so is the way to read it: the gem is bought once per plan run, before any assignment is asked. */
const gemDue = (v: PlanView) =>
    taskUnknown(v) && !hasGem(v) && v.inv(COINS) >= GEM_MAX_PRICE && v.runs(GEM_PHASE) === 0;
/** The master just refused a new task (one is live, and the bot does not know which): not asked again, the gem says it. */
const taskActive = (v: PlanView) => v.last?.phase === ASSIGN_PHASE && v.last.code === 'task-active';
/** The task is not known, or the master says one is live that the plan thinks done. */
const taskUnknown = (v: PlanView) => v.slayer === undefined || taskActive(v);
const GEM_COINS_PHASE = 'coins-gem';
/**
 * Zanaris (wiki/world/areas.ts: x 3136-3263, z 9472-9599), where Chaeldar and the Zanaris bank are. The shed door of Lumbridge
 * Swamp leads in only with a Dramen staff WORN, and the walker's way out of Zanaris asks the same (the world index's connector
 * `item:dramen_staff:worn`), so the staff stays on from the first walk toward Zanaris until the bot is out of it again.
 */
const DRAMEN_STAFF = 'Dramen staff';
/** Outside the shed door of Lumbridge Swamp (3202,3169): where the way out of Zanaris comes out. */
const ZANARIS_EXIT = { x: 3202, z: 3173 };
const STAFF_GEAR: Gear = { item: DRAMEN_STAFF, cost: 0, slot: 'weapon' };
const inZanaris = (v: PlanView) =>
    v.x >= ZANARIS_AREA.minX &&
    v.x <= ZANARIS_AREA.maxX &&
    v.z >= ZANARIS_AREA.minZ &&
    v.z <= ZANARIS_AREA.maxZ &&
    v.floor === 0;
/** The completion message (or the gem saying no task) ends a fight. */
const finished = (v: PlanView) => v.slayer === null;
/** The phase names of the shared phases. */
export const CHECK_PHASE = 'slayer-check';
const DREZEL_PHASE = 'tower-drezel';
/**
 * The task of this spot can be got rid of at Turael: the plan rerolls, and the spot is not one of his own kinds.
 */
const rerolls = (spec: SlayerPlanSpec, s: SlayerSpot) => spec.reroll && !TURAEL_KINDS.includes(s.key);
/**
 * A fight run at a spot with no respawn wait that found no target to reach and gained no XP: the spot's targets are caged, behind
 * a gate the walker does not open or gone, which more runs will not change (a spot with kills in its runs has XP). Such a run
 * fails the plan, except one that ended `nothing-reached` at a spot whose task is rerolled (`rerolls`): that is parked (`parked`)
 * and the task goes back to Turael. A spot with a respawn wait is left out: a slow respawn can end a run so with no kill.
 */
const unreachable = (spec: SlayerPlanSpec, s: SlayerSpot, r: TaskResult) =>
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
const PARK_PHASE = 'slayer-park';
const REROLL_PARKED_PHASE = 'reroll-parked';
/** The name of a spot's fight phase for a melee skill. */
const fightPhase = (s: SlayerSpot, skill: Melee) => `fight-${slug(s.key)}-${skill.toLowerCase()}`;
/** Consecutive failed runs of one fight before the plan gives up on it (a thin spot fails a run after every few kills). */
const FIGHT_MAX_FAILS = 8;
/**
 * A spot with a respawn wait (few spawns: bears, wolves, spiders) ends a run `no free reachable` after every couple of
 * kills, and a task is up to 50 kills: plan.ts clears the count only on a `done` run, so such a spot is given about as
 * many failed runs as kills. A spot with no kills at all is still ended by the plan's idle rail, not by this.
 */
const SPARSE_MAX_FAILS = 60;
const BARRIER_PHASE = 'tower-barrier';
const OPEN_PHASE = 'morytania-open';
const EXIT_PHASE = 'morytania-climb';
/**
 * The bot's own armour and weapon, which the Slayer gear takes the place of in the pack (Earmuffs and the Nose peg for the
 * helm, the Mirror shield for the shield, the two-handed spear for both shield and weapon). Between tasks the pieces go
 * back on (`regear-*`), and the restock keeps them in the pack (a deposit of everything else would bank them for good).
 */
const METALS = ['Bronze', 'Iron', 'Steel', 'Black', 'Mithril', 'Adamant', 'Rune', 'Dragon'];
/** The names the kit's items have (wiki/items: '<Metal> sq shield', not 'square shield'), by the slot they fill. */
const KIT_PIECES = {
    head: ['full helm', 'med helm'],
    shield: ['kiteshield', 'sq shield'],
    weapon: ['scimitar', 'longsword', 'sword'],
} as const;
type KitSlot = keyof typeof KIT_PIECES;
/** In the order they go back on: the weapon first (a two-handed one held the shield off). */
const KIT_SLOTS: KitSlot[] = ['weapon', 'shield', 'head'];
/**
 * The metals in the order of their worth with the base level the kit needs (levelrequire/scripts/tier*.rs2: Attack for a weapon, Defence for
 * armour). Dragon is the exception: only the med helm (Defence 60) and the longsword (Lost City done, a weapon's `quest`) are wielded here; the scimitar and
 * the square shield ask a quest the plan does not check (Monkey Madness, Legends' Quest).
 */
const KIT_TIERS: { metal: (typeof METALS)[number]; level: number; quest?: string }[] = [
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
const tierPieceOk = (tier: (typeof KIT_TIERS)[number], slot: KitSlot, piece: string) =>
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
const KEEP = [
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
const packKit = (v: PlanView, re: RegExp) => v.state.inventory.some(i => re.test(i.name));
const slug = (s: string) => s.replace(/\s+/g, '-');

/** Hill giants hunt players below combat 56 (learnings/hazards.md): more fish then. */
const minFood = (s: SlayerSpot, v: PlanView) => (s.key === 'hill giants' && v.combatLevel < 56 ? 8 : s.food.min);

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
const drezelDue = (v: PlanView) => v.runs(DREZEL_PHASE) === 0 && v.runs(BARRIER_PHASE) > v.runs(EXIT_PHASE);
/** The pack or the worn gear holds the item. */
const worn = (v: PlanView, item: string) => v.state.equipment.some(i => exactName(item).test(i.name));
const held = (v: PlanView, item: string) => v.inv(item) > 0 || worn(v, item);
/**
 * The Dramen staff may be wielded: the weapon slot is empty, holds a weapon the kit puts back (`regear-weapon-<metal>`: a metal sword, longsword
 * or scimitar), a piece of Slayer gear or the staff itself. Any other weapon (a whip, an axe) would go to the pack, be deposited by the
 * restock and never be restored.
 */
const staffWieldable = (v: PlanView) => {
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
const gearCost = (g: Gear) => g.cost * (g.take ?? 1);
/** The phase names of a piece's errands: the shop buy, and the coin withdrawal at each master bank. */
const buyPhase = (g: Gear) => `buy-${slug(g.item.toLowerCase())}`;
const coinsPhase = (g: Gear) => `coins-${slug(g.item.toLowerCase())}`;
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
const bankCoins = (v: PlanView) => (inMorytania(v) ? 0 : (v.bank(COINS) ?? Infinity));
/** The gear is usable by the bot and held, or the pack (and the bank, withdrawn on the way) holds its price and the buy has not failed. */
const gearGettable = (g: Gear, v: PlanView) =>
    wieldable(g, v) && (gearHeld(g, v) || (!acquireFailed(g, v) && v.inv(COINS) + bankCoins(v) >= gearCost(g)));
/** The Dusty key is got by the plan's errand once the bot is strong enough for the Jailer. */
const keyGettable = (s: SlayerSpot, v: PlanView) => s.item === DUSTY_KEY && v.combatLevel >= JAILER_COMBAT;
/** Whether the bot can fight the spot now: its combat and Slayer levels, and the item, gear or quest its way needs. */
const ready = (s: SlayerSpot, v: PlanView) =>
    v.combatLevel >= s.minCombat &&
    !parked(s, v) &&
    (s.slayer === undefined || v.level('Slayer') >= s.slayer) &&
    (s.item === undefined || v.inv(s.item) > 0 || keyGettable(s, v)) &&
    (s.gear ?? []).every(g => gearGettable(g, v)) &&
    (s.quest === undefined || (v.questDone(s.quest) && !denied(v))) &&
    // The bank is unknown until seen open (`bankHasFood`'s convention): the restock finds out, and a bank without it fails the restock.
    (s.carry ?? []).every(i => v.inv(i) > 0 || (v.bank(i) ?? 1) > 0 || carryUsed(s, v, i));
/** The item and gear the fight needs are in hand (what `ready` allows the plan to fetch is not yet). */
const equipped = (s: SlayerSpot, v: PlanView) =>
    (s.item === undefined || v.inv(s.item) > 0) && (s.gear ?? []).every(g => gearHeld(g, v)) && !carryDue(s, v);
const insideLadder = (l: Ladder, v: PlanView) => l.inside(v.x, v.z);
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
    v.slayer?.key === s.key && ready(s, v) && equipped(s, v) && foodN(v) >= minFood(s, v);
/** The spot's fight is on: it is ready, and a quest spot is fought from Morytania (the barrier phases take the bot there). */
const fightOn = (s: SlayerSpot, v: PlanView) => fightReady(s, v) && (s.quest === undefined || inMorytania(v));
/** The task is a quest spot's, fightable, and the bot is still on the wrong side of the barrier. */
const towerEntry = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    return s?.quest !== undefined && fightReady(s, v) && !inMorytania(v);
};
/** In Morytania with nothing to fight there (task done or not fightable, or no fish and no bank to restock from). */
const leavingMorytania = (spec: SlayerPlanSpec, v: PlanView) => {
    if (!inMorytania(v)) return false;
    const s = spotOf(spec, v.slayer?.key);
    return !(s?.quest !== undefined && ready(s, v) && (foodN(v) >= minFood(s, v) || bankHasFood(v)));
};
/** The fish a restock or top-up at a bank takes up to: the most of any spot banked there, at least `MIN_TAKE` (24 at Chaeldar's bank). */
const MIN_TAKE = 10;
const takeAt = (spec: SlayerPlanSpec, id: BankId) => {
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
const topUpDue = (spec: SlayerPlanSpec, v: PlanView) => {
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
const wayInDue = (spec: SlayerPlanSpec, v: PlanView) => {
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
const parkedTask = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    return s !== undefined && parked(s, v);
};
/** The task can be got rid of at Turael: it is not one of his own kinds. */
const rerollable = (spec: SlayerPlanSpec, v: PlanView) =>
    spec.reroll && v.slayer !== null && v.slayer !== undefined && !TURAEL_KINDS.includes(v.slayer.key);
/** The current task's spot is fightable but a piece of its Slayer gear is not in hand yet: the one to buy. */
const missingGear = (spec: SlayerPlanSpec, v: PlanView): Gear | undefined => {
    const s = spotOf(spec, v.slayer?.key);
    return s && ready(s, v) ? (s.gear ?? []).find(g => !gearHeld(g, v)) : undefined;
};
/** The task is a Dusty-key one, fightable, and the bot has no key: the Jailer errand is due. */
const keyDue = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    return s?.item === DUSTY_KEY && ready(s, v) && v.inv(s.item) === 0;
};
/** The task's spot needs this gear (a worn piece stays on for it, and is not swapped back for the bot's own kit). */
const needsGear = (spec: SlayerPlanSpec, v: PlanView, g: Gear) =>
    spotOf(spec, v.slayer?.key)?.gear?.some(x => x.item === g.item) === true;

/** The bank on the way to the master: west of Edgeville the way to Vannaka is by Falador (the Wilderness-crossing route to his bank is refused). */
const masterBankNow = (spec: SlayerPlanSpec, v: PlanView): BankId =>
    spec.master === 'Vannaka' && v.x < VANNAKA_WEST_X ? 'falador-west-bank' : MASTER_BANK[spec.master];
/** The banks the bot may withdraw coins at on the way to the master's shop. */
const masterBanksOf = (spec: SlayerPlanSpec): BankId[] => [
    ...new Set<BankId>([
        MASTER_BANK[spec.master],
        ...(spec.master === 'Vannaka' ? ['falador-west-bank' as const] : []),
    ]),
];
/** The bank to restock at now: the fight spot's, else the master's. */
const bankNow = (spec: SlayerPlanSpec, v: PlanView): BankId => {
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
const foodLow = (spec: SlayerPlanSpec, v: PlanView) => {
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

/**
 * The way into and out of the Slayer Tower's Morytania, in the order they are picked. In: Drezel's barrier talk once a run
 * (stage 60 -> 61; at 61 it ends failed and harmless), then the barrier itself. Out: the temple's east trapdoor (the
 * walker uses the barrier from the east only with the stage the state cannot show), then the dungeon's ladder.
 */
function towerPhases(spec: SlayerPlanSpec): Phase[] {
    return [
        phase(talk, DREZEL, {
            name: DREZEL_PHASE,
            when: v => towerEntry(spec, v) && drezelDue(v),
            onFail: 'continue',
            maxFails: 2,
        }),
        phase(
            interact,
            { ...BARRIER, at: { ...BARRIER.at, met: DUNGEON_MET } },
            {
                name: BARRIER_PHASE,
                when: v => towerEntry(spec, v) && !drezelDue(v),
                onFail: 'continue',
                // A refusal, Drezel's talk, a second refusal (then `denied`).
                maxFails: 3,
            },
        ),
        phase(
            interact,
            { target: 'loc', name: '^Trapdoor$', option: '^Climb-down$', at: EAST_TRAPDOOR },
            {
                name: EXIT_PHASE,
                when: v => leavingMorytania(spec, v) && (v.lastDone(OPEN_PHASE) || v.lastFailed(OPEN_PHASE)),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
        phase(
            interact,
            { target: 'loc', name: '^Trapdoor$', option: '^Open$', at: EAST_TRAPDOOR },
            // A trapdoor that is already open has no Open option: the climb is tried anyway.
            { name: OPEN_PHASE, when: v => leavingMorytania(spec, v), onFail: 'continue', maxFails: 3 },
        ),
        // Out of the dungeon by its ladder: after a refused barrier, or the trapdoor down from Morytania.
        phase(
            travel,
            { to: { x: 3405, z: 3504 }, tolerance: 2, met: DUNGEON_MET },
            { name: 'leave-paterdomus', when: v => inPaterdomusDungeon(v) && !towerEntry(spec, v), maxFails: 3 },
        ),
    ];
}

/** The combat params that wield a spot's gear: the weapon (the spear, which takes the shield off) or the shield. */
const wield = (s: SlayerSpot): { weapon?: string; shield?: string } => {
    const gear = s.gear ?? [];
    const weapon = gear.find(g => g.slot === 'weapon');
    const shield = gear.find(g => g.slot === 'shield');
    return { ...(weapon && { weapon: weapon.item }), ...(shield && { shield: shield.item }) };
};

/** Where a master's shop is: the master's tile, as `slayer-master` walks to it. */
const shopAt = (master: SlayerPlanSpec['master']) => ({ x: SLAYER_MASTERS[master].x, z: SLAYER_MASTERS[master].z });

/**
 * The buy-once errand of the Slayer gear: when the task's spot needs a piece the bot does not hold and the pack holds the coins,
 * the master's shop sells it (the pack keeps Coins and the gear through every restock). One phase per piece; a stack
 * (bags of salt) is bought again when fewer than its `min` are left.
 */
function gearPhases(spec: SlayerPlanSpec, outside: (v: PlanView) => boolean): Phase[] {
    const gears = [...new Map(spec.spots.flatMap(s => (s.gear ?? []).map(g => [g.item, g] as const))).values()];
    if (gears.length === 0) return [];
    const missing = (g: Gear) => (v: PlanView) => outside(v) && missingGear(spec, v)?.item === g.item;
    /** The buy is due once the pack holds the price: the coins errand comes first. */
    const dueFor = (g: Gear) => (v: PlanView) => missing(g)(v) && v.inv(COINS) >= gearCost(g);
    /** The pack is short of the price and the bank may hold it (`gearGettable` says so): withdraw it at the master's bank. */
    const coinsDue = (g: Gear, id: BankId) => (v: PlanView) =>
        missing(g)(v) && !inMorytania(v) && v.inv(COINS) < gearCost(g) && masterBankNow(spec, v) === id;
    const masterBanks = masterBanksOf(spec);
    const phases: Phase[] = [];
    if (spec.master === 'Vannaka') {
        // As `to-vannaka`: the way from the Falador side to Vannaka's trapdoor starts at Falador.
        phases.push(
            phase(
                travel,
                { to: { x: FALADOR_VIA.x, z: FALADOR_VIA.z }, tolerance: 6, flee: true },
                {
                    name: 'to-vannaka-shop',
                    when: v =>
                        gears.some(g => dueFor(g)(v)) &&
                        v.x < VANNAKA_WEST_X &&
                        !v.within({ x: FALADOR_VIA.x, z: FALADOR_VIA.z, radius: 12, level: 0 }),
                    maxFails: 3,
                },
            ),
        );
    }
    for (const g of gears) {
        // Coins in the bank, not the pack (the plans spend only pack coins): taken up to the price, once the task needs the piece.
        for (const id of masterBanks)
            phases.push(
                phase(
                    bank,
                    {
                        area: bankArea(id),
                        withdraw: [
                            {
                                item: COINS,
                                count: gearCost(g),
                                upTo: true,
                                fillTo: { items: [COINS], count: gearCost(g) },
                            },
                        ],
                    },
                    { name: `${coinsPhase(g)}-${id}`, when: coinsDue(g, id), onFail: 'continue', maxFails: 2 },
                ),
            );
    }
    for (const g of gears) {
        phases.push(
            phase(
                shop,
                {
                    npc: spec.master,
                    at: shopAt(spec.master),
                    buy: [{ item: g.item, count: g.take ?? 1, maxUnitPrice: g.cost }],
                },
                {
                    name: buyPhase(g),
                    when: dueFor(g),
                    obtains: [g.item],
                    // A shop that cannot sell (price changed, no stock) makes the piece not gettable (`acquireFailed`): the task is rerolled, or the idle rail ends the plan.
                    onFail: 'continue',
                    maxFails: 2,
                },
            ),
        );
    }
    return phases;
}

/** The Jail keys in the pack. */
const jail = (v: PlanView) => v.inv(JAIL_KEY);
/**
 * Velrak's cell door was tried this plan: `key-cell` ran (done or not: a door found open fails its use) more often than
 * `key-velrak`, which then goes next, whatever state the door was left in by an earlier plan run.
 */
const cellDone = (v: PlanView) => v.runs('key-cell') > v.runs('key-velrak');
/**
 * The Dusty key of the Taverley gate, from a Jail key (the Jailer's drop) that opens Velrak's cell, and Velrak (wiki/skills/prayer.md).
 * Due for a blue dragon or hellhound task with no key. Velrak's talk ends when the key is in the pack.
 */
function keyPhases(spec: SlayerPlanSpec, train: TrainPolicy): Phase[] {
    if (!spec.spots.some(s => s.item === DUSTY_KEY)) return [];
    const phases: Phase[] = [
        phase(
            talk,
            { npc: '^Velrak the explorer$', choices: ['know anywhere good', 'Yes please'] },
            {
                name: 'key-velrak',
                when: v => keyDue(spec, v) && jail(v) > 0 && cellDone(v),
                until: v => v.inv(DUSTY_KEY) > 0,
                onFail: 'continue',
                maxFails: 3,
                obtains: [DUSTY_KEY],
            },
        ),
        phase(
            interact,
            {
                target: 'loc',
                name: '^Door$',
                tile: { x: 2931, z: 9690 },
                use: { item: `^${JAIL_KEY}$` },
                at: { x: 2930, z: 9690, tolerance: 1 },
            },
            {
                name: 'key-cell',
                when: v => keyDue(spec, v) && jail(v) > 0 && !cellDone(v),
                onFail: 'continue',
                maxFails: 3,
            },
        ),
    ];
    for (const skill of MELEE) {
        phases.push(
            phase(
                combat,
                {
                    target: 'Jailer',
                    skill,
                    allowMaxed: true,
                    food: FOOD,
                    eatBelow: 0.5,
                    loot: [JAIL_KEY],
                    area: { x: 2933, z: 9693, radius: 6 },
                    respawnWaitTicks: 40,
                },
                {
                    name: `key-jailer-${skill.toLowerCase()}`,
                    when: v => trainSkill(train, v) === skill && keyDue(spec, v) && jail(v) === 0 && foodN(v) >= 4,
                    until: v => jail(v) > 0,
                    onFail: 'continue',
                    maxFails: 4,
                    obtains: [JAIL_KEY],
                },
            ),
        );
    }
    return phases;
}

/** The gear that takes a kit slot: its own, and for the shield a two-handed weapon. */
const displaces = (g: Gear, slot: KitSlot) => g.slot === slot || (slot === 'shield' && g.twoHanded === true);
/**
 * The bot's own helm, shield and weapon back on once the task does not need the Slayer gear that took their place. The pieces
 * wait in the pack (the restock keeps them); a bot with none of them in the pack has nothing to put back. A slot is only
 * refilled when it is empty or holds Slayer gear: never a worn weapon or helm of the bot's that the kit patterns do not name.
 */
function regearPhases(spec: SlayerPlanSpec, keepStaff: (v: PlanView) => boolean): Phase[] {
    // Chaeldar's plan wields the Dramen staff for Zanaris: it takes the weapon slot like a piece of Slayer gear.
    const staff = spec.master === 'Chaeldar' ? [STAFF_GEAR] : [];
    const all = [...SLAYER_GEAR, ...staff];
    const used = new Set([...spec.spots.flatMap(s => (s.gear ?? []).map(g => g.item)), ...staff.map(g => g.item)]);
    // Only the slots a spot's gear takes: a plan with banshees only has the helm to put back.
    return KIT_SLOTS.flatMap(slot => {
        const gear = all.filter(g => displaces(g, slot));
        if (!gear.some(g => used.has(g.item))) return [];
        const free = (v: PlanView) => {
            const occupant = v.state.equipment.find(i => i.slot === WORN_SLOTS[slot]);
            return occupant === undefined || gear.some(g => exactName(g.item).test(occupant.name));
        };
        // The best piece in the pack the bot can wield: one phase per metal, the highest first (the first whose `when` holds runs).
        return KIT_TIERS.toReversed().flatMap(tier => {
            const pieces = KIT_PIECES[slot].filter(p => tierPieceOk(tier, slot, p));
            if (pieces.length === 0) return [];
            const re = new RegExp(`^${tier.metal} (${pieces.join('|')})$`, 'i');
            return [
                phase(
                    items,
                    { equip: [re.source] },
                    {
                        name: `regear-${slot}-${tier.metal.toLowerCase()}`,
                        when: v =>
                            free(v) &&
                            packKit(v, re) &&
                            v.level(slot === 'weapon' ? 'Attack' : 'Defence') >= tier.level &&
                            (slot !== 'weapon' || tier.quest === undefined || v.questDone(tier.quest)) &&
                            !gear.some(g => needsGear(spec, v, g)) &&
                            !(slot === 'weapon' && keepStaff(v)),
                        onFail: 'continue',
                        maxFails: 2,
                        // The kit is whatever the bot wore into the plan and the restock kept in the pack (never a need of its own).
                        obtains: [re.source.replace(/^\^/, '').replace(/\$$/, '')],
                    },
                ),
            ];
        });
    });
}

/** The phases that work Slayer tasks off, in the order a plan runs them (urgent states first). */
export function slayerPhases(spec: SlayerPlanSpec): Phase[] {
    const banks = [
        ...new Set([
            ...spec.spots.map(s => s.bank),
            MASTER_BANK[spec.master],
            ...(spec.master === 'Vannaka' ? (['falador-west-bank'] as const) : []),
        ]),
    ];
    const ladders = [
        ...new Map(spec.spots.flatMap(s => (s.ladder ? [[s.ladder.name, s.ladder] as const] : []))).values(),
    ];
    /** Not inside a ladder's dungeon: a walk out of one ends `no-connector` (its floor is off the graph). */
    const outside = (v: PlanView) => !ladders.some(l => insideLadder(l, v));
    const train = spec.train ?? 'cutover';
    const assignDue = (v: PlanView) =>
        outside(v) && !taskActive(v) && (v.slayer === null || (v.slayer === undefined && !hasGem(v)));
    /** The gem is wanted (the task is unknown, none held) and the pack lacks its coins: the bank may have them (once). */
    const gemCoinsDue = (v: PlanView) =>
        taskUnknown(v) &&
        !hasGem(v) &&
        v.inv(COINS) < GEM_MAX_PRICE &&
        !inMorytania(v) &&
        bankCoins(v) >= GEM_MAX_PRICE &&
        masterBanksOf(spec).every(id => v.runs(`${GEM_COINS_PHASE}-${id}`) === 0);
    /**
     * Chaeldar's plan: something is due in Zanaris (her task, her shop and the gear she sells, the Zanaris bank), so the staff must be
     * worn for the walk in and kept on in there (the way out asks it too). Out of Zanaris with nothing due the staff comes off
     * (`regear-weapon-<metal>`); in Zanaris with nothing due the bot walks out first (`leave-zanaris`), so no fight is fought with the staff.
     */
    const zanarisDue = (v: PlanView) =>
        spec.master === 'Chaeldar' &&
        outside(v) &&
        (assignDue(v) ||
            gemDue(v) ||
            gemCoinsDue(v) ||
            missingGear(spec, v) !== undefined ||
            (bankNow(spec, v) === MASTER_BANK.Chaeldar && foodLow(spec, v) && bankHasFood(v)));
    const toZanaris = (v: PlanView) => zanarisDue(v) && !inZanaris(v);
    const keepStaff = (v: PlanView) => inZanaris(v) || zanarisDue(v);
    const phases: Phase[] = [
        // After a restart the task is unknown: the gem says it (a first task has no gem, and goes to the master).
        phase(
            slayerMaster,
            { mode: 'check' },
            {
                name: CHECK_PHASE,
                // At the start, or after the gem bought for it (the buy runs only with no gem, so no read came before); and again whenever the master
                // says a task is live that the plan lost (each check is followed by a fight or a new assignment, so it cannot loop).
                when: v => taskUnknown(v) && hasGem(v) && (v.runs(CHECK_PHASE) === 0 || taskActive(v)),
            },
        ),
    ];
    // First, so nothing else takes the turn after a fight that reached nothing: the latch `parked` counts (a wait of one tick).
    if (spec.spots.some(sp => rerolls(spec, sp)))
        phases.unshift(
            phase(
                wait,
                { ticks: 1 },
                {
                    name: PARK_PHASE,
                    when: v =>
                        v.last?.code === NOTHING_REACHED &&
                        spec.spots.some(
                            sp =>
                                rerolls(spec, sp) &&
                                v.slayer?.key === sp.key &&
                                (v.lastFailed(...MELEE.map(m => fightPhase(sp, m))) as boolean),
                        ),
                },
            ),
        );
    if (spec.master === 'Chaeldar')
        phases.push(
            phase(
                travel,
                { to: ZANARIS_EXIT, tolerance: 3 },
                { name: 'leave-zanaris', when: v => inZanaris(v) && !zanarisDue(v), maxFails: 3 },
            ),
            phase(
                items,
                { equip: [`^${DRAMEN_STAFF}$`] },
                {
                    name: 'wield-dramen',
                    when: v => toZanaris(v) && v.inv(DRAMEN_STAFF) > 0 && !worn(v, DRAMEN_STAFF) && staffWieldable(v),
                    onFail: 'continue',
                    maxFails: 2,
                },
            ),
        );
    // Down to the last fish with something still hitting the bot: run for the bank (or the dungeon's ladder) until out of combat. The
    // restock walk and a ladder climb are refused in combat and the low-hp guard fails a plain walk with no food.
    for (const l of ladders) {
        phases.push(
            phase(
                travel,
                {
                    to: { ...l.foot, ...(l.footLevel !== undefined && { level: l.footLevel }) },
                    tolerance: 2,
                    flee: true,
                },
                {
                    name: `flee-${l.name}`,
                    when: v => insideLadder(l, v) && mustFlee(v),
                    onFail: 'continue',
                    maxFails: 3,
                },
            ),
        );
    }
    for (const id of banks) {
        phases.push(
            phase(
                travel,
                { to: { x: bankArea(id).x, z: bankArea(id).z, level: bankArea(id).level }, tolerance: 4, flee: true },
                {
                    name: `flee-${id}`,
                    when: v => outside(v) && mustFlee(v) && bankNow(spec, v) === id,
                    onFail: 'continue',
                    maxFails: 3,
                },
            ),
        );
    }
    for (const l of ladders) {
        const here = spec.spots.filter(s => s.ladder === l);
        // Leave when nothing here is left to fight: the task is done or another, or the fish are low. An attacker is
        // fought off first (the ladder is refused in combat): the task's monster, whichever of them stands beside the bot.
        for (const name of l.defend) {
            for (const skill of MELEE) {
                phases.push(
                    phase(
                        combat,
                        {
                            target: name,
                            skill,
                            allowMaxed: true,
                            food: FOOD,
                            eatBelow: 0.5,
                            area: here[0]!.area,
                            maxLevelGap: 60,
                        },
                        {
                            name: `defend-${slug(name.toLowerCase())}-${skill.toLowerCase()}`,
                            when: v =>
                                trainSkill(train, v) === skill &&
                                insideLadder(l, v) &&
                                !here.some(s => fightOn(s, v)) &&
                                v.state.player?.combat.inCombat === true &&
                                v.npcs(name, 3) > 0,
                            until: v => v.state.player?.combat.inCombat !== true,
                            onFail: 'retry',
                            maxFails: 4,
                        },
                    ),
                );
            }
        }
        const down = l.down ?? { loc: '^Ladder$', option: '^Climb-down$' };
        const rope = down.rope;
        const ropePhase = `rope-${l.name}`;
        const enterNow = (v: PlanView) => !insideLadder(l, v) && here.some(s => fightOn(s, v));
        phases.push(
            phase(
                interact,
                {
                    target: 'loc',
                    name: l.up?.loc ?? '^Ladder$',
                    option: l.up?.option ?? '^Climb-up$',
                    at: { ...l.foot, level: l.footLevel ?? 0, tolerance: 1 },
                    // After a flee with no fish and low HP the low-HP guard would rest in place and fail: the climb is the way out.
                    escape: true,
                },
                {
                    name: `leave-${l.name}`,
                    when: v => insideLadder(l, v) && !here.some(s => fightOn(s, v)),
                    maxFails: 4,
                },
            ),
            // A rope used on the entrance first (it stays up a while, so the climb that follows needs no second one); a use the
            // entrance answered "already a rope attached" fails, and the climb goes on from there.
            ...(rope === undefined
                ? []
                : [
                      phase(
                          interact,
                          {
                              target: 'loc',
                              name: down.loc,
                              use: { item: rope },
                              at: { ...l.top, level: 0, tolerance: 1 },
                          },
                          {
                              name: ropePhase,
                              when: v =>
                                  enterNow(v) && v.inv(rope) > 0 && !v.lastDone(ropePhase) && !v.lastFailed(ropePhase),
                              onFail: 'continue',
                              maxFails: 3,
                          },
                      ),
                  ]),
            phase(
                interact,
                { target: 'loc', name: down.loc, option: down.option, at: { ...l.top, level: 0, tolerance: 1 } },
                {
                    name: `enter-${l.name}`,
                    when: enterNow,
                    maxFails: 4,
                },
            ),
        );
    }
    // A hard monster still on the bot when the fight left at its fish buffer (the Tower's bloodveld follow the bot out): the restock walk is
    // refused in combat, so it is fought out first (fish are left: with none, the flee phases above run instead).
    for (const s of spec.spots.filter(sp => !sp.ladder && (sp.quest !== undefined || sp.food.take >= HARD.take))) {
        for (const skill of MELEE) {
            phases.push(
                phase(
                    combat,
                    {
                        target: s.target,
                        skill,
                        allowMaxed: true,
                        food: FOOD,
                        eatBelow: 0.5,
                        area: s.area,
                        maxLevelGap: s.gap ?? 60,
                    },
                    {
                        name: `finish-${slug(s.key)}-${skill.toLowerCase()}`,
                        when: v =>
                            trainSkill(train, v) === skill &&
                            outside(v) &&
                            v.slayer?.key === s.key &&
                            !fightOn(s, v) &&
                            foodN(v) > FINISH_FOOD_FLOOR &&
                            v.state.player?.combat.inCombat === true &&
                            v.npcs(s.target, 3) > 0,
                        // Ends at the last fish: the flee phases (at most that many fish, still hit) take over, then the restock.
                        until: v => v.state.player?.combat.inCombat !== true || foodN(v) <= FINISH_FOOD_FLOOR,
                        onFail: 'retry',
                        maxFails: 4,
                    },
                ),
            );
        }
    }
    phases.push(...gearPhases(spec, outside));
    /** The restock's bank task params: up to `take` fish in all, the kinds in preference order. */
    const restockParams = (id: BankId) => {
        const take = takeAt(spec, id);
        // One of each item the way into a spot banked here uses up (`carry`), skipped by the bank task when it has none.
        const carry = [...new Set(spec.spots.filter(s => s.bank === id).flatMap(s => s.carry ?? []))];
        return {
            area: bankArea(id),
            depositAllExcept: KEEP,
            // The shortfall of the first kind the bank holds, then the next.
            withdraw: [
                ...FOOD.map(item => ({ item, count: take, upTo: true, fillTo: { items: FOOD, count: take } })),
                ...carry.map(item => ({ item, count: 1, upTo: true, fillTo: { items: [item], count: 1 } })),
            ],
        };
    };
    // Before the way in (the barrier and the walk to the spot): a pack above the spot's minimum but short of its target is
    // topped up while the bank holds fish, instead of going to the fight with the bare minimum. Never for a ladder spot: its enter phase comes first.
    for (const id of banks) {
        phases.push(
            phase(bank, restockParams(id), {
                name: `topup-${id}`,
                when: v =>
                    outside(v) &&
                    topUpDue(spec, v) &&
                    bankNow(spec, v) === id &&
                    !v.lastDone(`restock-${id}`, `topup-${id}`) &&
                    !v.lastFailed(`topup-${id}`),
                onFail: 'continue',
                maxFails: 2,
            }),
        );
    }
    if (spec.spots.some(sp => sp.quest !== undefined)) phases.push(...towerPhases(spec));
    for (const id of banks) {
        phases.push(
            phase(bank, restockParams(id), {
                name: `restock-${id}`,
                when: v =>
                    outside(v) &&
                    bankNow(spec, v) === id &&
                    ((foodLow(spec, v) && bankHasFood(v)) || wayInDue(spec, v)),
            }),
        );
    }
    for (const s of spec.spots.filter(sp => sp.via)) {
        const via = s.via!;
        phases.push(
            phase(
                travel,
                {
                    to: { x: via.x, z: via.z, ...(via.level !== undefined && { level: via.level }) },
                    tolerance: 6,
                    met: via.met ?? [],
                },
                {
                    name: `via-${slug(s.key)}`,
                    when: v => fightOn(s, v) && via.pending(v),
                    maxFails: 3,
                },
            ),
        );
    }
    phases.push(...keyPhases(spec, train), ...regearPhases(spec, keepStaff));
    for (const s of spec.spots) {
        for (const skill of MELEE) {
            phases.push(
                phase(
                    combat,
                    {
                        target: s.target,
                        skill,
                        // The skill is never a 99 one unless all three are (`trainSkill`): then the fight still runs.
                        allowMaxed: true,
                        food: FOOD,
                        eatBelow: 0.5,
                        buryBones: s.bones === true,
                        // Worn at the start of the run, before its walk: a Nose peg is on before the specters are near.
                        wear: (s.gear ?? []).filter(g => g.slot === 'head').map(g => g.item),
                        ...wield(s),
                        finisher: s.finisher === true,
                        area: s.area,
                        maxLevelGap: s.gap ?? 60,
                        respawnWaitTicks: s.respawn ?? 0,
                        // The completion message ends the run `done`; `until` below is the backstop for a plan that
                        // started with the message already said (it reads `v.slayer` from the dialog history too).
                        stopOnTaskComplete: true,
                    },
                    {
                        name: fightPhase(s, skill),
                        when: v =>
                            trainSkill(train, v) === skill && fightOn(s, v) && (!s.ladder || insideLadder(s.ladder, v)),
                        // Also the fish falling under the spot's minimum: the fight is left with that buffer, so the way out to the
                        // bank (down the Tower's stairs, past what hunts there) is made on fish, not at zero where the exit is a death.
                        until: v => finished(v) || foodN(v) < minFood(s, v),
                        // A death ends the plan (the gear and food are gone); anything else (a respawn that took too long) is tried again.
                        // A run that reached nothing is parked (`parked`) when the task can be rerolled; see `unreachable`.
                        onFail: r => (r.endedBy === guardLabel('death') || unreachable(spec, s, r) ? 'fail' : 'retry'),
                        // A spot with few spawns ends a run `no free reachable` after kills (each run did XP), and
                        // plan.ts counts failures in a row, so the spot is given time before the plan gives up.
                        maxFails: (s.respawn ?? 0) >= 60 ? SPARSE_MAX_FAILS : FIGHT_MAX_FAILS,
                    },
                ),
            );
        }
    }
    if (spec.reroll) {
        // A parked task (`parked`) first, so a count of rerolls that answered a park is kept apart from the ones for a task with no spot.
        phases.push(
            phase(
                slayerMaster,
                { master: 'Turael', reroll: true },
                {
                    name: REROLL_PARKED_PHASE,
                    when: v => outside(v) && parkedTask(spec, v) && foodN(v) >= 4,
                    maxFails: 2,
                },
            ),
            phase(
                slayerMaster,
                { master: 'Turael', reroll: true },
                {
                    name: 'reroll',
                    when: v => outside(v) && rerollable(spec, v) && !fightable(spec, v) && foodN(v) >= 4,
                    // Turael refuses a task of his own kind, and a refusal repeated would loop.
                    maxFails: 2,
                },
            ),
        );
    }
    // No coins in the pack for the gem a lost task needs (a refused assignment costs a walk and a talk): taken from the bank first.
    for (const id of masterBanksOf(spec))
        phases.push(
            phase(
                bank,
                {
                    area: bankArea(id),
                    withdraw: [
                        {
                            item: COINS,
                            count: GEM_MAX_PRICE,
                            upTo: true,
                            fillTo: { items: [COINS], count: GEM_MAX_PRICE },
                        },
                    ],
                },
                {
                    name: `${GEM_COINS_PHASE}-${id}`,
                    when: v => outside(v) && gemCoinsDue(v) && masterBankNow(spec, v) === id,
                    onFail: 'continue',
                    maxFails: 2,
                },
            ),
        );
    if (spec.master === 'Vannaka') {
        // The route from the Falador side (and the mine under it) to Vannaka's trapdoor can cross the Wilderness and is
        // refused; the way by Barbarian Village is not, and starts at Falador.
        phases.push(
            phase(
                travel,
                // `flee`: the lesser demons and hellhounds still stand on the bot when the last one falls.
                { to: { x: FALADOR_VIA.x, z: FALADOR_VIA.z }, tolerance: 6, flee: true },
                {
                    name: 'to-vannaka',
                    when: v =>
                        assignDue(v) &&
                        v.x < VANNAKA_WEST_X &&
                        !v.within({ x: FALADOR_VIA.x, z: FALADOR_VIA.z, radius: 12, level: 0 }),
                    maxFails: 3,
                },
            ),
        );
    }
    phases.push(
        phase(
            shop,
            {
                npc: spec.master,
                at: shopAt(spec.master),
                buy: [{ item: GEM_ITEM, count: 1, maxUnitPrice: GEM_MAX_PRICE }],
            },
            // Not gettable (no stock, a price change): the assignment is asked anyway, and a refusal fails it with its code.
            {
                name: GEM_PHASE,
                when: v => outside(v) && gemDue(v),
                obtains: [GEM_ITEM],
                onFail: 'continue',
                maxFails: 2,
            },
        ),
        phase(
            slayerMaster,
            { master: spec.master },
            {
                name: ASSIGN_PHASE,
                when: assignDue,
                // An attacker still on the bot when the task ended refuses the master's talk: tried again once it is gone.
                onFail: 'retry',
                maxFails: 4,
            },
        ),
    );
    return phases;
}
