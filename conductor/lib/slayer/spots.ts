// The Slayer plans' spot tables: the fight spots by master (and their kinds), the ways in (vias, ladders, Morytania tower), the banks, and the Slayer-shop gear (SLAYER_GEAR and its pieces).
import { UNDERGROUND_Z } from '../connectors';
import { exact } from '../intents';
import type { PlanView } from '../plan';
import { leastPiles, worthTaking } from '../pack-worth';
import { place } from '../places';
import { BLUE_DRAGONS_WAY, THROWER_TROLLS_WAY, type Way } from '../way';

/** A fight spot: one task's monster, where to meet it, and the bank to restock at. */
export interface SlayerSpot {
    /** The task as `slayerKey` words it (task_name.enum lower-cased: 'hill giants', 'moss giant'). */
    key: string;
    /** The NPC to fight, by exact name as the combat task matches it. */
    target: string;
    /** More monsters of the task there, by exact name: fought just the same. */
    also?: readonly string[];
    /** How the monster hits, which picks the protection prayer flicked against it: `melee` when absent, `none` when no prayer stops its hits. */
    attack?: 'melee' | 'ranged' | 'magic' | 'none';
    /**
     * Incredible Reflexes is flicked as a third prayer (rules.ts `prayerParams`): only where that was measured to pay. Hellhounds,
     * 2026-12-23/24: 59.6, 59.0 and 61.2 ticks a kill against 63.5, 63.1 and 62.2 with two; with potions 2.04 damage a tick against 1.99.
     * Black demons: 89 ticks a kill against 86 to 91, nothing.
     */
    thirdPrayer?: true;
    area: { x: number; z: number; radius: number; level?: number };
    /** The monster's spawns in `area` and the ticks one takes to come back: what other players leave of them (yield.ts `sharedTicks`). */
    spawns?: { count: number; respawn: number };
    /** The bank to restock at, a `bank:` place id (conductor/tools/places.ts). */
    bank: BankId;
    /** Combat level the spot is fought from (the master's own floor for the task, or a margin for hazards). */
    minCombat: number;
    /** The part of `area` fought in while it has a free target (combat `prefer`). */
    prefer?: { x: number; z: number; radius: number };
    /** Fish carried at the start of a fight and the least a fight carries on (a restock when fewer are left). */
    food: { take: number; min: number };
    /** Kebabs alone are not food enough here, whatever the monster's max hit (rules.ts, `kebabsEnough`). */
    sureFood?: boolean;
    /** A quest (lib/quests.ts id) the way needs done: Priest in Peril opens Morytania, fought from beyond the barrier. */
    quest?: string;
    /** An item the way needs in the pack or worn (the Dusty key of the Taverley gate, got by the plan's Jailer errand; the bronze dragons' Dragonfire shield, which the plan cannot get). */
    item?: string;
    /**
     * The `way` is under attack in both directions: the bot sets out, in or out, only with the way's least Hitpoints or
     * more, eating first. `zone` holds the crossing and the spot: inside it the fight goes on whatever the HP.
     */
    toll?: { zone: { x: number; z: number; radius: number } };
    /**
     * Several of its monsters are on the bot at once, and hit from a distance: the fight there over, it walks out at once on the food kept
     * for that, counted by what it heals. A finishing fight, as elsewhere, would eat it with the others still hitting.
     */
    swarm?: true;
    /** A dangerous stretch every walk to the spot goes through (lib/way.ts): prayed through and eaten up for. The restock takes the food. */
    way?: Way;
    /** Other monsters hit the bot there and stop it attacking the task's ("I'm already under attack!"): they are fought back (combat `fightBack`). */
    fightBack?: boolean;
    /** The Slayer level the monster needs to be hurt (skill_slayer/configs/slayer_req.enum). */
    slayer?: number;
    /** Slayer-shop gear the fight needs (bought once at the master's shop, worn or used by the fight). */
    gear?: Gear[];
    /** Finish the monster with its item at low HP (a Bag of salt on a rockslug). */
    finisher?: boolean;
    /** Bury the bones the kills drop (big bones, dragon bones) for Prayer XP, until Prayer 99. */
    bones?: boolean;
    /** The monster, or one that wanders into its area, poisons: a restock takes an antipoison the bank holds. */
    poisons?: boolean;
    /** Ticks to wait for a respawn before the fight fails (a spot with few spawns). */
    respawn?: number;
    /** A dungeon the walker cannot plan a way into (its floor is off the world index's graph): entered by its ladder. */
    ladder?: Ladder;
    /**
     * Items the restock at the spot's bank withdraws for it, one of each: what the way in uses up (a Rope for the Kalphite
     * tunnel, the desert's Shantay pass) or the fight wears (a bow, the Dragonfire shield, both only for their own task);
     * a shot spot's arrows are taken for all the kills left.
     */
    carry?: string[];
    /** The monster is shot over a fence (combat `overFence`): the spot is taken only with the bow and enough arrows held or banked (rules.ts `bestSpot`). */
    shoot?: Shoot;
    /** Taken only with the Dragonfire shield held or banked (rules.ts `bestSpot`), which `carry` then fetches. */
    shield?: boolean;
    /** The Prayer level the fight needs: its protection prayer is what makes it safe (`ready`). */
    prayer?: number;
    /** The row of yield.ts, of the food figures and of the loot when it is not the task's: another monster of the same task. */
    kind?: string;
    /** A tile the bot goes to first, by `travel`, while `pending` holds: the combat walk knows no quest (`met`). */
    via?: Via;
    /** How far above the bot's combat level the monster may stand (the combat task's `maxLevelGap`). */
    gap?: number;
    /** An island the spot is on, reached by a boat the walker does not take: the plan sails in, fights and sails back to the bank. */
    isle?: Isle;
}
/** The names of all the monsters fought at the spot. */
export const targetsOf = (s: SlayerSpot): readonly string[] => [s.target, ...(s.also ?? [])];

/** A bow fight: what is worn for it and the arrows a kill takes. */
export interface Shoot {
    weapon: string;
    ammo: string;
    /** The Ranged level the bow asks. */
    level: number;
    arrowsPerKill: number;
}

/** One boat leg: the sailor to talk to, and where the ship lands (its deck on floor 1, and the gangplank that leads off it). */
export interface Leg {
    /** The sailor (or customs officer) to talk to, and where to stand to do it. */
    sailor: { npc: string; at: { x: number; z: number; tolerance: number }; choices: string[] };
    /** The deck the ship arrives on (floor 1) and its gangplank tile: `Cross` lands on the quay. */
    deck: { x: number; z: number };
    gangplank: { x: number; z: number };
}

/**
 * An island whose spots are off the walker's graph: no walk takes a ship (learnings/ships.md). `in` is the leg from the mainland
 * dock to the island, `out` the way back; each costs `fare` coins and the plan carries both before it sails.
 */
export interface Isle {
    name: string;
    /** Whether a tile is on the island: its surface and the dungeon under it (underground tiles are 6400 north of the surface above). */
    inside(x: number, z: number): boolean;
    fare: number;
    /** The foot of the way up out of the island's dungeon (a rope): a flee from underground goes there before the quay. */
    dungeonExit?: { x: number; z: number };
    in: Leg;
    out: Leg;
}

/** A piece of Slayer-shop gear: a wearable is bought once and worn by the fight; a `stack` (bags of salt) is bought `take` at a time when fewer than `min` are left. */
export interface Gear {
    item: string;
    /** The shop's price for one (skill_slayer/configs/slayer.obj `cost`; every master sells it at that price). */
    cost: number;
    /** What `take` cost once others have bought the shelf all but empty: 1 in 1,000 more for each unit gone. */
    atEmpty?: number;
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
    /** Gear of the spot (`gear`) put on before the trip: the way there needs it, not only the fight. */
    wear?: string;
    /** Close enough to go on from: the `via` phase ends here, short of the tile. Its `pending` must be false there. */
    near?(v: PlanView): boolean;
}

/** A ladder into a dungeon whose floor the walker's graph does not hold: the plan climbs it itself (`interact` walks to its foot) and fights inside. */
export interface Ladder {
    /** The dungeon's name. */
    name: string;
    /** Where to stand on the surface to climb down, and where to stand below to climb up. */
    top: { x: number; z: number };
    foot: { x: number; z: number };
    /** The floor of `foot` (default 0: the ice dungeon's tiles are asked on the surface plane). */
    footLevel?: number;
    /** The entrance and exit locs when they are not a `Ladder`; `rope` is the item used on the entrance first. */
    down?: { loc: string; option: string; rope?: string };
    up?: { loc: string; option: string };
    /** Whether a tile is inside the dungeon. */
    inside(x: number, z: number): boolean;
    /** Whether a tile is past a gate that used up some of the spot's `carry` (`gateItems`): those are not needed there. */
    pastGate?(x: number, z: number): boolean;
    gateItems?: string[];
    /** The NPCs there that attack the bot, also on its way out: the climb (`interact` `escape`) and a teleport are made while they do. */
    defend: string[];
    /** A fee paid to an NPC on the surface before every entry (the entry resets what the payment sets). */
    fee?: Fee;
    /** The vines inside need an axe in the pack when going in, any one (karam_dungeon.rs2); the way out needs none. */
    axe?: boolean;
    /** An altar on the mainland, prayed at before the way in with the points below the fight's need (the dungeon has none, nor the bank): a `place()` id. */
    altar?: string;
    /** Monsters other than the task's attack the bot there and stop it fighting the task's ("I'm already under attack!"): they are fought back as they come. */
    fightBack?: boolean;
}

/** What an entry costs: paid to `npc` with its `option`, and the coins the pack carries for it, the fares and a margin included. */
export interface Fee {
    npc: string;
    option: string;
    /** The game message that says the payment was made. */
    expect: string;
    /** Where to stand to pay. */
    at: { x: number; z: number; tolerance: number };
    coins: number;
    /** The coins beyond the fares (the spot's `isle`) a restock leaves the pack with: the fee and a margin. */
    carry: number;
}

/** Combat 52 and 55 bots died to the dungeon's ice warriors and giants; a combat-60 one passed (learnings/hazards.md). */
const ICE_DUNGEON_COMBAT = 60;
/** Taverley Dungeon: its skeletons hunt combat 50 and under, and bats and ghosts share the way (learnings/hazards.md). */
const TAVERLEY_COMBAT = 51;
/** The Dwarven Mine under Falador: king scorpions hunt combat 64 and under at the stairs landing (learnings/hazards.md). */
const DWARVEN_MINE_COMBAT = 65;
/** Moss giants (level 42, beside the deadly red spiders) hunt combat 84 and under (learnings/hazards.md). */
const MOSS_GIANT_COMBAT = 85;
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
    // None: the lair's workers keep coming, so a fight "until out of combat" went on for minutes and ate all the fish; the rope
    // climbs in combat.
    defend: [],
};

/**
 * Karamja, from Port Sarim to Musa Point and back (learnings/ships.md; captain Tobias and the customs officer, 30 coins each way).
 * Its box is the whole island: the surface east of Brimhaven (from x 2830; the town and the Ardougne ship are `BRIMHAVEN_ISLE`) to Musa Point and the volcano dungeon beneath it; the ship's
 * deck at Port Sarim is outside it, so a bot there is on the mainland. Crandor (z above 3250), Entrana and Port Sarim are not on it.
 */
export const KARAMJA: Isle = {
    name: 'karamja',
    inside: (x, z) => {
        const sz = z >= 6400 ? z - 6400 : z;
        // Not the mainland's Rimmington (x 2925+ and z 3175+ on the surface), which the box's corner would cover.
        if (z < 6400 && x >= 2925 && z >= 3175) return false;
        return x >= 2830 && x <= 2995 && sz >= 2880 && sz <= 3250;
    },
    fare: 30,
    // The rope out of the volcano dungeon (learnings/hazards.md).
    dungeonExit: { x: 2856, z: 9569 },
    in: {
        sailor: { npc: 'Captain Tobias', at: { x: 3028, z: 3216, tolerance: 3 }, choices: ['Yes please'] },
        deck: { x: 2956, z: 3143 },
        gangplank: { x: 2956, z: 3144 },
    },
    out: {
        // The customs officer on Musa Point's quay; the boat leaves from the south-east.
        sailor: {
            npc: 'Customs officer',
            at: { x: 2954, z: 3147, tolerance: 2 },
            choices: ['Can I journey', 'Search away', '^Ok'],
        },
        deck: { x: 3032, z: 3217 },
        gangplank: { x: 3031, z: 3217 },
    },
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
    | 'ardougne-north-bank'
    | 'ardougne-south-bank'
    | 'zanaris-bank';

/** Falador's west bank: the way from Edgeville's side to the spots around it, clear of the Wilderness. */
export const FALADOR_VIA: Via = {
    x: 3012,
    z: 3355,
    pending: v => v.z < 9000 && v.x > 3012 + 60,
    // Falador Teleport lands at (2965,3378), west of the tile and on the way to Taverley.
    near: v => v.within({ x: 2965, z: 3378, radius: 12, level: 0 }),
};
/** A tile on Karamja to walk to first, from the dock: the combat walk would take the whole way from Musa Point in one step. */
const karamjaVia = (x: number, z: number, radius: number): Via => ({
    x,
    z,
    level: 0,
    pending: v => KARAMJA.inside(v.x, v.z) && v.floor === 0 && !v.within({ x, z, radius, level: 0 }),
});
/** A tile near Ardougne, walked to first by `travel`, which casts the Ardougne or Camelot Teleport where that is shorter. */
const ardougneVia = (x: number, z: number, radius: number): Via => ({
    x,
    z,
    level: 0,
    pending: v => !v.within({ x, z, radius, level: 0 }),
});
/**
 * The combat level from which the spots near Ardougne are taken: without the teleport's runes the way there from Asgarnia
 * crosses White Wolf Mountain, whose level-25 wolves hunt anyone at 50 or below (learnings/hazards.md). Its level-38 ones hunt up
 * to 76: the trip's fish cover those.
 */
const KANDARIN_COMBAT = 51;
/** The bow of the shot spots, with the arrows worth losing in a pen: a level-3 monkey needs no better. */
export const MAGIC_SHORTBOW: Shoot = {
    weapon: exact('Magic shortbow', 'the bow the route makes (ranged-bow): the best there is'),
    ammo: exact('Iron arrow', 'kills a level-3 monkey as well as a better one, and some are lost in the pen'),
    level: 50,
    arrowsPerKill: 3,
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
export const inPaterdomusDungeon = (v: PlanView) => v.x >= 3395 && v.x <= 3445 && v.z >= 9856 && v.z <= 9919;
/** The z from which the Tower's west wall reaches x 3400 (its first-floor bloodveld area reaches x 3409), north of the Paterdomus temple. */
const TOWER_WEST_Z = 3520;
/** The Morytania side of the holy barrier, any floor: the Tower, Canifis, the temple's east trapdoor. */
export const inMorytania = (v: PlanView) =>
    v.z > 3400 && v.z < 4000 && (v.x >= 3420 || (v.x >= 3400 && v.z >= TOWER_WEST_Z));
/** Walk tokens (Priest in Peril stages 4, 5, 6, 8) for the temple door, the dungeon's two gates and the cell door: a bot with the quest done passes them all. */
export const DUNGEON_MET = [
    'quest:priestperil>=4',
    'quest:priestperil>=5',
    'quest:priestperil>=6',
    'quest:priestperil>=8',
];
export const DREZEL = { npc: '^Drezel$', at: { x: 3438, z: 9895, tolerance: 3, met: DUNGEON_MET } };
export const BARRIER = {
    target: 'loc' as const,
    name: '^Holy barrier$',
    option: '^Pass-through$',
    expect: 'pass through the holy barrier',
    at: { x: 3440, z: 9889, tolerance: 2 },
};
/**
 * The temple's east trapdoor, on the Morytania side: lands by Drezel at (3440,9887). Floor 0 explicitly: from the Tower's upper
 * floor a walk with no floor stays on the bot's own, and its destination there is a blocked tile ("No path ... destination tile
 * is blocked", the plan's `morytania-open` from (3412,3531)).
 */
export const EAST_TRAPDOOR = { x: 3422, z: 3485, tolerance: 1, level: 0 };
/** Floor 0 explicitly: a walk with no floor stays on the bot's own, and from the Tower's first floor the surface bank is then unreachable. */
export const bankArea = (id: BankId) => ({ ...place(`bank:${id}`).area(4), level: 0 });

/**
 * The Slayer shop's gear (skill_slayer/configs/slayershop.inv, slayer.obj, scripts/slayer_equipment.rs2 for the wear
 * levels), sold at the same price by every master. Default stock only: nothing here needs a player's trade.
 */
export const EARMUFFS: Gear = { item: 'Earmuffs', cost: 200, atEmpty: 209, slot: 'head' };
export const NOSE_PEG: Gear = { item: 'Nose peg', cost: 200, atEmpty: 209, slot: 'head' };
export const MIRROR_SHIELD: Gear = {
    item: 'Mirror shield',
    cost: 5000,
    atEmpty: 5245,
    slot: 'shield',
    wield: { skill: 'Defence', level: 20 },
};
export const LEAF_BLADED_SPEAR: Gear = {
    item: 'Leaf-bladed spear',
    cost: 31000,
    atEmpty: 32519,
    slot: 'weapon',
    twoHanded: true,
    wield: { skill: 'Attack', level: 50 },
};
/** A rockslug task is up to 60 kills and a bag is used up per try: a stack for the task. */
export const BAG_OF_SALT: Gear = { item: 'Bag of salt', cost: 10, atEmpty: 4130, slot: 'stack', take: 70, min: 5 };
export const SLAYER_GEAR: readonly Gear[] = [EARMUFFS, NOSE_PEG, MIRROR_SHIELD, LEAF_BLADED_SPEAR, BAG_OF_SALT];
/**
 * Gear for two kinds alone, a slot wasted on every other task (the public run left 6 herbs at 69 Basilisks with it, 2026-12-24): a bank
 * visit made anyway for a task that does not take it leaves it there, and a task that does fetches it (`gearBanked` in rules.ts). The Mirror
 * shield is asked for too often to pay for the fetching.
 */
export const LEFT_BANKED = [LEAF_BLADED_SPEAR.item];
/** Combat level the Jailer (level 47, aggressive) is fought from for the Dusty key's Jail key. */
export const JAILER_COMBAT = 60;
/** The key of the Taverley gate, and the Jailer's drop that opens Velrak's cell (the way to it). */
export const DUSTY_KEY = 'Dusty key';
/** The item's name in the game (shields.obj antidragonbreathshield), whatever the quest calls it. */
export const ANTI_DRAGON_SHIELD = 'Dragonfire shield';
export const COINS = 'Coins';
export const JAIL_KEY = 'Jail key';

const EASY = { take: 10, min: 3 };
const MEDIUM = { take: 16, min: 5 };
export const HARD = { take: 24, min: 7 };
/** The fight ends below `min` fish (`until` of the fight phases) so the walk out is made on fish: more than HARD where that walk is long. Crawlers poison, the black demons stand deep in the Taverley Dungeon, the trolls' pocket is entered and left through the Thrower Trolls' range. */
const DEEP_FOOD = { take: 24, min: 10 };
const CRAWLER_FOOD = { take: 16, min: 5 };

/** What the two Hellhound rooms of the Taverley Dungeon share (level 122, melee, single combat). */
const HELLHOUNDS = {
    key: 'hellhounds',
    target: 'Hellhound',
    bank: 'falador-west-bank',
    minCombat: 90,
    food: HARD,
    thirdPrayer: true,
    item: DUSTY_KEY,
    way: BLUE_DRAGONS_WAY,
    gap: 50,
    respawn: 60,
    via: FALADOR_VIA,
} satisfies Omit<SlayerSpot, 'area'>;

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
    // The three adults of the room north-west of the gate (wiki/npcs/blue-dragon.md), aggressive: twice the Slayer XP of a baby and
    // Dragon bones (wiki/skills/prayer.md). Their breath asks the Dragonfire shield.
    {
        key: 'blue dragons',
        kind: 'adult blue dragons',
        target: 'Blue dragon',
        area: { x: 2900, z: 9800, radius: 10 },
        spawns: { count: 3, respawn: 60 },
        bank: 'falador-west-bank',
        minCombat: 110,
        food: HARD,
        item: DUSTY_KEY,
        way: BLUE_DRAGONS_WAY,
        shield: true,
        carry: [ANTI_DRAGON_SHIELD],
        bones: true,
        respawn: 60,
        via: FALADOR_VIA,
    },
    {
        key: 'blue dragons',
        target: 'Baby blue dragon',
        area: { x: 2898, z: 9766, radius: 13 },
        spawns: { count: 3, respawn: 60 },
        bank: 'falador-west-bank',
        minCombat: 65,
        food: MEDIUM,
        item: DUSTY_KEY,
        way: BLUE_DRAGONS_WAY,
        bones: true,
        respawn: 60,
        via: FALADOR_VIA,
    },
    {
        ...HELLHOUNDS,
        // The north room: its eight spawns with their wander, and none of the south room's.
        area: { x: 2859, z: 9845, radius: 14 },
        spawns: { count: 8, respawn: 178 },
    },
    // The south room, some 30 tiles on: five spawns (wiki/npcs/hellhound.md), taken once other players hold the first (`bestSpot`). It pays
    // the same: 55 kills in 3,797 ticks from Falador, against 3,604 and 3,788 in the north (one task there, 2026-12-23).
    {
        ...HELLHOUNDS,
        area: { x: 2870, z: 9824, radius: 10 },
        spawns: { count: 5, respawn: 178 },
        // Poison spiders (level 64, they hunt any player beside them) wander in from the south: Protect from Melee stops their hits, not
        // the poison (npc_combat_melee.rs2 poisons on a landed roll, whatever the prayer took off it).
        poisons: true,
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
        attack: 'magic',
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
        spawns: { count: 18, respawn: 30 },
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
 * Several aggressive specters hit a worn-nose-peg bot for up to 8 each. A kill took 13 fish with the bot alone among them and 2 with
 * other players about (learnings/hazards.md: combat 97 does not survive, combat 126 does; 110 is between the two, not yet tried).
 * The reserve is that of the Tower's other hard fights, which leave by the same way: what 6 Swordfish heal (84 HP, whatever the food) and
 * the 45 HP or so the bot is kept over, against 53 HP lost in the worst 25 ticks with two specters on it and 65 with three
 * (learnings/hazards.md). That holds only if none goes on a finishing fight (`swarm`). A task of more than a few is swapped for its rate
 * all the same (yield.ts).
 */
const SPECTER_COMBAT = 110;
const SPECTER_FOOD = { take: 28, min: HARD.min };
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
        attack: 'none',
        area: { x: 3424, z: 3541, radius: 15, level: 1 },
        bank: 'canifis-bank',
        minCombat: SPECTER_COMBAT,
        food: SPECTER_FOOD,
        // Magic no prayer stops, which drains: it has killed a combat-97 bot (learnings/hazards.md).
        sureFood: true,
        swarm: true,
        quest: 'priestperil',
        slayer: 60,
        gear: [NOSE_PEG],
        gap: 30,
        via: TOWER_VIA,
    },
];

/**
 * The Slayer Tower's second floor. Its monsters all hit in melee, which the flicked protection stops; its danger is the way up: the stairs
 * (3417,3540) stand among the first floor's aberrant specters, whose goo without a Nose peg hits 14 through any prayer and takes 80% of
 * the Attack and Strength left each time (aberrant_specter.rs2): a bot arrived with Attack 6 and hit nothing. So the peg is worn before the trip.
 */
const TOWER_TOP_COMBAT = 110;
const TOWER_TOP_VIA: Via = {
    x: 3430,
    z: 3560,
    level: 2,
    met: ['quest:priestperil>=61'],
    pending: v => !v.within({ x: 3430, z: 3556, radius: 45, level: 2 }),
    wear: NOSE_PEG.item,
};
const towerTop = (
    key: string,
    target: string,
    slayer: number,
    area: { x: number; z: number; radius: number },
    count: number,
) => ({
    key,
    target,
    slayer,
    area: { ...area, level: 2 },
    spawns: { count, respawn: 30 },
    bank: 'canifis-bank' as const,
    minCombat: TOWER_TOP_COMBAT,
    food: HARD,
    quest: 'priestperil',
    gear: [NOSE_PEG],
    // Protect from Melee: unflicked, a nechryael fight ate 28 swordfish in 3 minutes (learnings/hazards.md).
    prayer: 43,
    gap: 30,
    via: TOWER_TOP_VIA,
});
export const TOWER_TOP_SPOTS: SlayerSpot[] = [
    towerTop('abyssal demons', 'Abyssal demon', 85, { x: 3419, z: 3566, radius: 14 }, 6),
    towerTop('nechryael', 'Nechryael', 80, { x: 3440, z: 3566, radius: 12 }, 5),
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
/** The cave mouth: a crossing of the world from the south is longer than one combat walk, so it is its own repeatable step. */
const FREMENNIK_VIA: Via = {
    x: 2797,
    z: 3611,
    level: 0,
    pending: v =>
        !v.within({ x: 2797, z: 3614, radius: 40, level: 0 }) && !v.within({ x: 2760, z: 10005, radius: 90, level: 0 }),
};
export const FREMENNIK_SPOTS: SlayerSpot[] = [
    {
        key: 'rockslugs',
        target: 'Rockslug',
        area: { x: 2799, z: 10018, radius: 12 },
        spawns: { count: 7, respawn: 30 },
        bank: SEERS,
        via: FREMENNIK_VIA,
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
        spawns: { count: 7, respawn: 30 },
        bank: SEERS,
        via: FREMENNIK_VIA,
        minCombat: 45,
        food: MEDIUM,
        slayer: 25,
        gear: [MIRROR_SHIELD],
    },
    {
        key: 'pyrefiends',
        target: 'Pyrefiend',
        area: { x: 2761, z: 10005, radius: 15 },
        spawns: { count: 13, respawn: 30 },
        bank: SEERS,
        via: FREMENNIK_VIA,
        minCombat: 45,
        food: MEDIUM,
        slayer: 30,
    },
    {
        key: 'basilisks',
        target: 'Basilisk',
        area: { x: 2742, z: 10009, radius: 17 },
        spawns: { count: 8, respawn: 30 },
        bank: SEERS,
        via: FREMENNIK_VIA,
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
        spawns: { count: 10, respawn: 30 },
        bank: SEERS,
        via: FREMENNIK_VIA,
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
        via: FREMENNIK_VIA,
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
        spawns: { count: 5, respawn: 30 },
        bank: SEERS,
        via: FREMENNIK_VIA,
        minCombat: 90,
        food: HARD,
        slayer: 70,
        gear: [LEAF_BLADED_SPEAR],
        gap: 30,
        // Big bones among the drops (wiki/npcs): buried inline for Prayer XP.
        bones: true,
    },
];

/** The combat level a lesser demon task is fought from: level 82 with 79 HP and a hit that costs about 50 HP in half a minute with three on the bot. */
const LESSER_DEMON_COMBAT = 90;
/**
 * Karamja's Slayer spots. The lesser demons (Chaeldar and Vannaka; combat 60 for the task) are the six spawns under the volcano
 * (wiki/places/karamja-volcano-dungeon.md: x 2831-2843, z 9552-9568, wander 6), level 82, slash, not aggressive; the dungeon is a connector
 * of the world index (`volcano_entrance` at (2856,3168)), so the walker plans the way in. The area stays south of the deadly red spiders and
 * skeletons at z 9566 and up (learnings/hazards.md); no bank on Karamja: the fish are carried, the way out is the rope at (2856,9569).
 */
export const KARAMJA_SPOTS: SlayerSpot[] = [
    {
        key: 'lesser demons',
        target: 'Lesser demon',
        area: { x: 2837, z: 9560, radius: 12 },
        spawns: { count: 6, respawn: 60 },
        bank: 'draynor-bank',
        minCombat: LESSER_DEMON_COMBAT,
        food: { take: 20, min: 8 },
        respawn: 60,
        isle: KARAMJA,
        via: {
            x: 2856,
            z: 3166,
            level: 0,
            pending: v =>
                KARAMJA.inside(v.x, v.z) && v.z < 6400 && !v.within({ x: 2856, z: 3166, radius: 45, level: 0 }),
        },
    },
];

/**
 * Death Plateau's south-east trolls: the six melee Mountain Trolls' spawns (2871,3584), (2872,3584), (2871,3587), (2876,3586), (2876,3589),
 * (2873,3590) and their wander. The six Thrower Trolls (ranged, aggressive to any combat, huntrange 8) wait at x 2851-2870, z 3598-3600, so the area
 * ends at z 3590: a target at its edge is hit from one tile further, z 3591, still 9 from them. One that has hit the bot on its way in follows
 * it (seen at z 3589-3594) and throws from up to 8 tiles: the bot goes out and kills it (tasks/combat/outside.ts). The pocket's only way in
 * (walker routes from every side) runs along z 3604 inside their range, so entering costs HP: the floor and food are set for it.
 */
const TROLL_AREA = { x: 2872, z: 3584, radius: 6 };
/** Without the prayer a crossing of the Thrower range costs about 30 HP (lib/way.ts); 110 assumes about 99 Hitpoints, as the way's are absolute. Mountain Trolls (level 69, 90 HP, cowardly) hit once per 6 ticks. */
const TROLL_COMBAT = 110;
/** The Thrower crossing and the pocket: x 2843-2891, z 3568-3616. */
const TROLL_TOLL = { zone: { x: 2867, z: 3592, radius: 24 } };
/**
 * What only Chaeldar hands out (skill_slayer/configs/slayer_master_tasks.dbrow chaeldar_task_table), beside the spots of
 * Vannaka and Turael she shares: cave crawlers in the Fremennik Slayer Dungeon, black demons in the Taverley Dungeon (level 172).
 * Not fought, and rerolled: gargoyles (plans/slayer-chaeldar.ts).
 */
export const CHAELDAR_SPOTS: SlayerSpot[] = [
    {
        key: 'cave crawlers',
        target: 'Cave crawler',
        poisons: true,
        // The wiki's spawn box x 2781-2795, z 9992-10000 (8 spawns) and its wander.
        area: { x: 2788, z: 9996, radius: 18 },
        spawns: { count: 8, respawn: 30 },
        bank: SEERS,
        via: FREMENNIK_VIA,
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
        spawns: { count: 4, respawn: 60 },
        bank: 'falador-west-bank',
        minCombat: BLACK_DEMON_COMBAT,
        food: DEEP_FOOD,
        item: DUSTY_KEY,
        way: BLUE_DRAGONS_WAY,
        gap: 80,
        respawn: 60,
        via: FALADOR_VIA,
    },
    // Death Plateau north of Burthorpe: the Mountain Trolls (level 69, 90 HP, cowardly, huntrange 1: they attack a bot of combat 138 or less
    // that stands beside them, one crush hit per 6 ticks) of the quest's plateau, wiki/npcs/mountain-troll.md; 900 Slayer XP a kill. See TROLL_AREA for the area.
    {
        key: 'trolls',
        target: 'Mountain Troll',
        // The protection is against the Thrower Trolls: their rocks never miss and come from tiles away. A Mountain Troll's few hits are taken.
        attack: 'ranged',
        area: TROLL_AREA,
        bank: 'catherby-bank',
        minCombat: TROLL_COMBAT,
        food: DEEP_FOOD,
        bones: true,
        respawn: 100,
        toll: TROLL_TOLL,
        way: THROWER_TROLLS_WAY,
        // A Thrower Troll that followed the bot in holds single combat until it is killed (it counts for the task).
        fightBack: true,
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
        // The workers do not poison; soldiers wandering into the area do.
        poisons: true,
        // The workers' spawns of wiki/npcs/kalphite-worker.md east of the entrance landing (the soldiers' are west of x 3495, z 9491-9501).
        area: { x: 3492, z: 9518, radius: 26, level: 2 },
        bank: 'al-kharid-bank',
        minCombat: KALPHITE_COMBAT,
        food: MEDIUM,
        ladder: KALPHITE_LAIR,
        carry: [ROPE, SHANTAY_PASS],
    },
];

/** The mainland altars near the plans' spots, banks and masters: the nearest is prayed at when the points have run out (`place()` ids). */
export const MAINLAND_ALTARS = ['altar:lumbridge', 'altar:druids-circle', 'altar:seers-village', 'altar:east-ardougne'];

/** Saniboch's door to the Brimhaven Dungeon: 875 coins each entry (karam_dungeon.rs2 clears what the payment sets on entering). */
const BRIMHAVEN_FEE = 875;
/** What the captains of the Karamja ships ask (areas/area_karamja, learnings/ships.md). */
const FARE = 30;
/**
 * The Brimhaven Dungeon under Karamja's Brimhaven (wiki/places/brimhaven-dungeon.md): by Captain Barnaby from the Ardougne dock (2679,3275) to
 * (2775,3234), Saniboch's 875 coins, the Dungeon entrance (2743,3153) and the landing (2713,9564). A walk finds every way inside
 * it (the vines with an axe, the stepping stones, the cave stairs to its second layer) and the way out by the Exit at the landing, with
 * no axe, coins or runes (lib/walk-graph.ts planWay). It does not go in: Saniboch asks for the coins in a dialogue (`moveRefusal`), so
 * the plan makes that trip itself. After the Exit come the island's customs officer and Ardougne's gangplank (learnings/ships.md).
 */
const BRIMHAVEN_ISLE: Isle = {
    name: 'brimhaven',
    // The island's town and quay (surface only: the dungeon is the ladder's), not Ardougne (x 2683) nor Port Khazard; Karamja's box starts at x 2830.
    inside: (x, z) => x >= 2720 && x <= 2829 && z >= 3040 && z <= 3270,
    fare: FARE,
    in: {
        sailor: { npc: 'Captain Barnaby', at: { x: 2679, z: 3275, tolerance: 3 }, choices: ['Yes please'] },
        deck: { x: 2775, z: 3234 },
        gangplank: { x: 2774, z: 3234 },
    },
    out: {
        sailor: {
            npc: 'Customs officer',
            at: { x: 2772, z: 3228, tolerance: 3 },
            choices: ['Can I journey', 'Search away', '^Ok'],
        },
        deck: { x: 2683, z: 3268 },
        gangplank: { x: 2683, z: 3269 },
    },
};
const BRIMHAVEN_DUNGEON: Ladder = {
    name: 'brimhaven-dungeon',
    top: { x: 2745, z: 3152 },
    foot: { x: 2713, z: 9564 },
    down: { loc: '^Dungeon entrance$', option: '^Enter$' },
    up: { loc: '^Exit$', option: '^Leave$' },
    // To x 2750: the bronze dragons' lair reaches (2745,9497).
    inside: (x, z) => z >= 9400 && z <= 9600 && x >= 2600 && x <= 2750,
    // What hits the bot there: the task's monsters (fought out before the way out) and the wild dogs that roam everywhere.
    defend: ['Fire giant', 'Greater demon', 'Bronze dragon', 'Wild dog'],
    axe: true,
    // East Ardougne's altar, 45 tiles from the dock and the bank: a flicked fight of 60 kills drains the 88 points.
    altar: 'altar:east-ardougne',
    fightBack: true,
    fee: {
        npc: '^Saniboch$',
        option: '^Pay$',
        expect: 'You pay Saniboch',
        at: { x: 2745, z: 3150, tolerance: 3 },
        coins: BRIMHAVEN_FEE,
        carry: BRIMHAVEN_FEE + 65,
    },
};
/**
 * Chaeldar's fire giants (weight 12), greater demons (9) and bronze dragons (11), in the Brimhaven Dungeon, whose wild dogs (level 63, aggressive) are
 * fought back as they come (combat `fightBack`). Every spawn of the wiki's spawn boxes (wiki/npcs/fire-giant.md, greater-demon.md) is inside an area.
 * The fire giants' are the three at (2655-2664, 9480-9482), (2658,9501) and (2667,9496) on the dungeon's first layer (L2 ones stand
 * by the Moss giants further west); the demons' are the seven on its second layer, up the cave stairs (2635,9514). No bank in the
 * dungeon: Ardougne's south bank, by the dock.
 */
export const BRIMHAVEN_SPOTS: SlayerSpot[] = [
    {
        key: 'fire giants',
        target: 'Fire giant',
        area: { x: 2661, z: 9490, radius: 18 },
        spawns: { count: 5, respawn: 60 },
        // The southern three, which feed a lone bot (60 ticks to respawn, about 65 to a kill): a wild dog stands between the other two.
        prefer: { x: 2660, z: 9481, radius: 9 },
        bank: 'ardougne-south-bank',
        minCombat: 90,
        food: HARD,
        bones: true,
        respawn: 60,
        ladder: BRIMHAVEN_DUNGEON,
        isle: BRIMHAVEN_ISLE,
    },
    {
        key: 'greater demons',
        target: 'Greater demon',
        area: { x: 2637, z: 9490, radius: 24, level: 2 },
        spawns: { count: 7, respawn: 30 },
        bank: 'ardougne-south-bank',
        minCombat: 100,
        food: HARD,
        respawn: 60,
        ladder: BRIMHAVEN_DUNGEON,
        isle: BRIMHAVEN_ISLE,
    },
    // Level 131, 122 HP (1,220 Slayer XP a kill), not aggressive: the three spawns of the dungeon's first layer east of the landing, (2731,9482), (2731,9491) and (2740,9492),
    // with the wander. A headbutt, or a breath for a quarter of the attacks that is up to 30 (50 on a good roll) unless a Dragonfire shield is worn,
    // which the fight wears when the pack holds one (the Duke of Lumbridge gives it after Oziach's talk: `DRAGON_TASK`) and then caps at 5.
    {
        key: 'bronze dragons',
        target: 'Bronze dragon',
        area: { x: 2735, z: 9487, radius: 14 },
        spawns: { count: 3, respawn: 60 },
        bank: 'ardougne-south-bank',
        minCombat: 100,
        food: HARD,
        // Without the shield the breath and headbutts outpace the food: the task is rerolled.
        item: ANTI_DRAGON_SHIELD,
        bones: true,
        respawn: 60,
        ladder: BRIMHAVEN_DUNGEON,
        isle: BRIMHAVEN_ISLE,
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
    // 350 Slayer XP a kill to the Giant spider's 50; the Varrock Sewers' west pocket (behind a web a wielded sword slashes) is
    // outside the Wilderness, where the Edgeville dungeon's spawns of them are not. Its moss giants hunt combat 84 and under.
    {
        key: 'spiders',
        target: 'Deadly red spider',
        area: { x: 3173, z: 9887, radius: 16 },
        bank: 'varrock-east-bank',
        minCombat: MOSS_GIANT_COMBAT,
        food: EASY,
        respawn: 60,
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
        // Nine spawns of wiki/npcs/bear.md between Ardougne and Seers' Village (x 2691-2718, z 3330-3344), four tiles of wander each; the ones
        // west of the Goblin Village road are four, scattered over 40 tiles.
        area: { x: 2705, z: 3337, radius: 18 },
        bank: 'ardougne-north-bank',
        minCombat: KANDARIN_COMBAT,
        food: EASY,
        respawn: 100,
        via: ardougneVia(2700, 3336, 30),
    },
    // For a bot the wolves of the way to Kandarin would hunt: the four west of the Goblin Village road.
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
    // The Ardougne Zoo's pen (x 2599-2606, z 3275-3282): 15 monkeys against Karamja's three. Its railing (loc `railing`, blockrange=no) stops
    // the bot and not an arrow, so they are shot from the path west of it; the arrows stay in the pen.
    {
        key: 'monkeys',
        target: 'Monkey',
        attack: 'none',
        area: { x: 2598, z: 3280, radius: 9 },
        bank: 'ardougne-south-bank',
        minCombat: KANDARIN_COMBAT,
        food: EASY,
        shoot: MAGIC_SHORTBOW,
        carry: [MAGIC_SHORTBOW.weapon, MAGIC_SHORTBOW.ammo],
        via: ardougneVia(2598, 3280, 20),
    },
    // Karamja's monkeys (wiki/npcs/monkey.md): three spawns beside the volcano's road (x 2873-2877, z 3148-3154, and (2879,3161)), level 3,
    // roaming 11 tiles; reached from Musa Point on foot (the zoo pen of East Ardougne is fenced, and the jungle spawns east of the
    // Tai Bwo road share a cage with the Shaikahan). Snakes (5) and scorpions (14) stand among them, none hunts a combat-30 bot.
    {
        key: 'monkeys',
        target: 'Monkey',
        area: { x: 2877, z: 3156, radius: 22 },
        bank: 'draynor-bank',
        minCombat: 30,
        food: EASY,
        respawn: 74,
        isle: KARAMJA,
        via: karamjaVia(2877, 3156, 30),
    },
    // The guard and wild dogs: only a few plain monsters carry that Turael kind (slayer_category in the content). A Turael task of a
    // kind cannot be rerolled (slayer_task.rs2 has_turael_task) or swapped by another master, so a Turael reroll is only safe while
    // every kind he hands out has a spot here or is listed in UNFIGHTABLE_KINDS (the tests check it).
    {
        key: 'dogs',
        target: 'Guard dog',
        // The four East Ardougne spawns (wiki/npcs/guard-dog.md: x 2621-2649, z 3312-3330), level 44, not aggressive, by the north bank.
        // Centred outdoors: the middle of the box is a closed building (a walk to it ends inside, cut off from the dogs).
        area: { x: 2641, z: 3319, radius: 21 },
        bank: 'ardougne-north-bank',
        minCombat: 50,
        // The way here crosses White Wolf Mountain (the flick halves the minimum): a floor for a crossing that is not 4 fish.
        food: { take: 16, min: 8 },
        respawn: 60,
    },
    {
        key: 'wolves',
        target: 'White wolf',
        // Every wolf of the mountain counts for the task (slayer_wolf): 10 White wolves, 6 Wolves (level 25) and the Big Wolf (73).
        also: ['Wolf', 'Big Wolf'],
        area: { x: 2848, z: 3495, radius: 30 },
        bank: 'catherby-bank',
        minCombat: WHITE_WOLF_COMBAT,
        food: EASY,
        respawn: 60,
        via: FALADOR_VIA,
    },
];

/**
 * Turael kinds no plan can fight, with why: they have no spot, so a task of one ends a plan with `plan requires` naming the kind
 * (the coverage lint skips them). Add a spot and remove the entry when a way in is built.
 */
export const UNFIGHTABLE_KINDS: Readonly<Record<string, string>> = {};

/** The spots whose players the world feed counts (lib/crowd-feed.ts): those a crowd there can be judged at before the walk. */
export const SLAYER_CROWD_AREAS = [
    ...VANNAKA_SPOTS,
    ...CHAELDAR_SPOTS,
    ...TOWER_TOP_SPOTS,
    ...TOWER_SPOTS,
    ...FREMENNIK_SPOTS,
    ...KARAMJA_SPOTS,
    ...BRIMHAVEN_SPOTS,
]
    .filter(s => s.spawns)
    .map(s => s.area);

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

/**
 * The drops worth the pick-up, by the monsters that drop them (wiki/npcs/<monster>.md drop tables; the specter and cockatrice
 * scripts drop `randomherb`; an unidentified herb is named "Herb"). Taken only from this run's own kills and only with room in the
 * pack (`onFull: continue` leaves them; with a full pack nothing is picked up, even a stack the pack already holds (combat's
 * wantedGroundItems), so those drops stay on the ground and are logged as a fullPackLoot warning). Each entry is a drop of a real
 * chance; the pickup matches by name only and has no minimum count:
 * - runes the account spends: Law and Nature (teleports, alchemy) from 2/128, Chaos, Death and Blood from 3/128, and
 *   Fire/Air/Water/Earth only for kinds whose drop is a stack of 15 or more at 3/128 or more;
 * - Coins where a kill's coin drops average about 10 or more (not the 2-10 coin drops of goblins and crawling hands);
 * - Herbs and their secondaries (Limpwurt root, White berries, ...) from the herb-table drops; the secondaries of banshees and
 *   cave crawlers (Eye of newt, Snape grass, Limpwurt root, Unicorn horn dust) are kept from the earlier herb list at 1-2/128;
 * - a valuable item (Rune longsword, 15k alchemy) from 3/128.
 * Runes and coins stack, so they take one slot; the restock banks the lot except what KEEP holds (Coins, Law, Air and Earth runes
 * stay in the pack: the teleports use them), like bones and gems.
 */
export const SLAYER_LOOT: Record<string, string[]> = {
    // Herb and secondary drops (the first herbs-only list), with the runes and coins of their tables.
    'black demons': ['Herb', 'Coins', 'Air rune', 'Chaos rune', 'Blood rune'],
    // The hide of every one (three make a body, 5,250 Crafting XP), herbs, and runes in stacks (Nature x15).
    'adult blue dragons': ['Dragonhide', 'Herb', 'Nature rune', 'Law rune'],
    basilisks: ['Herb', 'Coins', 'Nature rune', 'Law rune', 'Water rune'],
    // The root (21/128) is the one ingredient of a Super strength potion that no shop sells.
    cockatrice: ['Herb', 'Limpwurt root'],
    turoth: ['Herb', 'Limpwurt root', 'Coins', 'Law rune', 'Nature rune'],
    kurask: [
        'Herb',
        'Limpwurt root',
        'White berries',
        'Coins',
        'Nature rune',
        exact('Rune longsword', 'a drop, to be alched'),
    ],
    'cave crawlers': [
        'Herb',
        'Snape grass',
        'Limpwurt root',
        'White berries',
        'Unicorn horn dust',
        'Eye of newt',
        'Nature rune',
    ],
    banshees: ['Herb', 'Eye of newt'],
    'aberrant specters': ['Herb'],
    // The rest of the kinds the plans fight whose tables hold something worth taking.
    // Nothing: the drops are coins and runes the account no longer needs, the pickups (a walk to each drop, a pack full 40% of the
    // fight) cost more than they bring, and the Karamja boat fares come from the restock coins.
    'lesser demons': [],
    'greater demons': ['Coins', 'Fire rune', 'Chaos rune', 'Death rune'],
    // The Mountain Troll's table has herbs, coins (a stack of 8 to 250) and Nature and Law runes at 8/128; its earth runes and
    // warhammers are not worth a slot. The bronze dragon's: coins (196 at 40/128), Law, Fire and Blood runes; no herbs.
    trolls: ['Herb', 'Coins', 'Nature rune', 'Law rune'],
    'bronze dragons': ['Coins', 'Law rune', 'Fire rune', 'Blood rune'],
    'fire giants': ['Herb', 'Coins', 'Fire rune', 'Chaos rune', 'Blood rune'],
    'hill giants': ['Herb', 'Limpwurt root', 'Law rune', 'Fire rune'],
    'ice giants': ['Coins', 'Nature rune', 'Law rune'],
    'moss giant': ['Herb', 'Coins', 'Law rune', 'Air rune', 'Earth rune', 'Chaos rune', 'Nature rune'],
    'ice warriors': ['Herb', 'Nature rune', 'Chaos rune', 'Law rune', 'Death rune'],
    bloodveld: ['Coins', 'Fire rune', 'Blood rune'],
    jellies: ['Coins', 'Chaos rune', 'Death rune'],
    pyrefiends: ['Coins', 'Fire rune', 'Chaos rune', 'Death rune'],
    kalphite: ['Herb', 'Law rune'],
    skeletons: ['Herb'],
    zombies: ['Herb'],
};
/**
 * The drops a full pack eats a fish for: Herblore's but the Eye of newt (3 coins at Betty's), the horn dust of the cures and the talisman of the Nature altar. Not the runes and
 * coins: c6fresh1 maxed with thousands left, and one Chaos rune cost a fish at the Fire giants (2026-12-23).
 */
export const ROOM_LOOT: string[] = [
    'Herb',
    'Limpwurt root',
    'White berries',
    'Snape grass',
    'Unicorn horn dust',
    'Nature talisman',
];
/** Coins and runes: taken from beside the bot, but no kill is waited out for them. */
const NOT_WAITED = /^Coins$| rune$/;
/**
 * The gem table every monster shares gives one on the surface only, about once in 1,000 kills (underground a Chaos talisman:
 * drop tables/scripts/shared_droptables.rs2 randomjewel). It opens the Nature altar.
 */
const NATURE_TALISMAN = 'Nature talisman';
/**
 * Every kill of these leaves Ashes, one Serum 207 each while a Tarromin leaf is left for it (`worthOfOne`). They do not stack, so
 * only a free slot takes them, and only from beside the bot.
 */
const ASH_KINDS: readonly string[] = ['pyrefiends', 'lesser demons', 'greater demons', 'black demons'];
/**
 * For fire runes by Ring of dueling, which part 9 may craft in place of body runes: an emerald makes a ring, about 250 ticks by
 * the model (not run yet) against the 2.8 a pickup takes (1,790 recorded within 2 tiles). A Slayer block to 99 drops about ten
 * (the gem table, crawling hands' rings). As `lootNear`, so a full pack leaves them; every restock banks them (not in KEEP).
 */
export const RUNECRAFT_LOOT: string[] = ['Uncut emerald', 'Emerald', 'Emerald ring', 'Fire talisman'];
/**
 * The Abyssal demon's drop, 1 in 512 kills: 27.7 XP a fight tick against the Dragon longsword's 21.9 (modelled, lib/damage.ts), some 5,900
 * ticks of Slayer 85 to 99. As `lootNear`: a wait for every kill's drop would cost more than so rare a one brings.
 */
export const WHIP = exact('Abyssal whip', 'the best one-handed weapon there is, dropped by the Abyssal demon alone');
/**
 * The loot of a kind now: of its table what one more of is worth the pickup (`worthOfOne`). Below Herblore 99 a herb is worth 32.6
 * ticks (docs/route-joint.md) and its pickup takes 3.5, so a full pack eats a Kebab for it (2 ticks to buy), and a fish (about 25) down
 * to the fight's minimum: under it the bank trip costs some 300.
 */
export const slayerLoot = (
    { key: task, kind, area }: { key: string; kind?: string; area: { z: number } },
    v: PlanView,
): { loot: string[]; lootNear: string[]; lootLeast: Record<string, number>; lootMakeRoom?: 'eat' } => {
    const key = kind ?? task;
    const listed = (SLAYER_LOOT[key] ?? []).filter(i => worthTaking(v, i));
    const talisman = area.z < UNDERGROUND_Z ? [NATURE_TALISMAN] : [];
    // A fight waits for the drop of a kill for `loot`, never for `lootNear`: a kind with nothing else to take is not held up.
    const waits = listed.some(i => !NOT_WAITED.test(i));
    const near = [
        ...(ASH_KINDS.includes(key) && worthTaking(v, 'Ashes') ? ['Ashes'] : []),
        ...(waits ? [] : [...listed, ...talisman]),
        ...(key === 'abyssal demons' && v.held(WHIP) === 0 ? [WHIP] : []),
        ...RUNECRAFT_LOOT,
    ];
    return {
        loot: waits ? [...listed, ...talisman] : [],
        lootNear: near,
        lootLeast: leastPiles(v, listed),
        ...(listed.includes('Herb') && { lootMakeRoom: 'eat' as const }),
    };
};
