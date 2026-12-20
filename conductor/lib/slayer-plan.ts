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
import { place } from './places';
import type { SlayerMaster } from './slayer';
import bank from '../tasks/bank';
import combat from '../tasks/combat';
import interact from '../tasks/interact';
import talk from '../tasks/talk';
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
    /** An item the way to the spot needs in the pack (the Dusty key of the Taverley gate). */
    item?: string;
    /** Bury the bones the kills drop (big bones, dragon bones) for Prayer XP. */
    bones?: boolean;
    /** Ticks to wait for a respawn before the fight fails (a spot with few spawns). */
    respawn?: number;
    /** A dungeon the walker cannot plan a way into (its floor is off the world index's graph): entered by its ladder. */
    ladder?: Ladder;
    /**
     * A tile the bot goes to first, by `travel`, while `pending` holds: the combat walk plans its own route and neither
     * knows a quest (`met`) nor keeps out of the Wilderness when the way round is long.
     */
    via?: Via;
    /** How far above the bot's combat level the monster may stand (the combat task's `maxLevelGap`). */
    gap?: number;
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
    /** Whether a tile is inside the dungeon. */
    inside(x: number, z: number): boolean;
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

export type BankId =
    | 'edgeville-bank'
    | 'draynor-bank'
    | 'falador-west-bank'
    | 'falador-east-bank'
    | 'varrock-east-bank'
    | 'catherby-bank'
    | 'canifis-bank';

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
/** The Morytania side of the holy barrier, any floor: the Tower, Canifis, the temple's east trapdoor. */
const inMorytania = (v: PlanView) => v.x >= 3420 && v.z > 3400 && v.z < 4000;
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
const bankArea = (id: BankId) => place(`bank:${id}`).area(4);

const EASY = { take: 10, min: 3 };
const MEDIUM = { take: 16, min: 5 };
const HARD = { take: 24, min: 7 };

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
        key: 'lesser demons',
        target: 'Lesser demon',
        area: { x: 2932, z: 9797, radius: 14 },
        bank: 'falador-west-bank',
        minCombat: 60,
        food: HARD,
        gap: 30,
        respawn: 60,
    },
    {
        key: 'blue dragons',
        target: 'Baby blue dragon',
        area: { x: 2898, z: 9766, radius: 13 },
        bank: 'falador-west-bank',
        minCombat: 65,
        food: MEDIUM,
        item: 'Dusty key',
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
        item: 'Dusty key',
        gap: 50,
        respawn: 60,
    },
];

/**
 * The Slayer Tower (Morytania, Priest in Peril), for the tasks that need a Slayer level but no gear: bloodveld
 * (Slayer 50, Vannaka's most common task once the quest is done), infernal mages (45) and crawling hands (5, also
 * Turael's). The way in is Paterdomus's holy barrier, which opens only at quest stage 61: the quest done (60) plus Drezel's
 * talk about the barrier afterwards (`drezel_access_holy_barrier`). The client sees the tab green from 60 and never the
 * varp, so the plan makes that talk itself (phase `tower-drezel`, once a run: at 61 it ends failed and harmless) and then
 * passes the barrier (`tower-barrier`), which is the real test: a bot still outside Morytania after it was refused. The
 * task is then rerolled (or, a Turael kind, the plan ends `plan requires ...`). One failed pass-through, whatever its
 * cause, locks the Tower out for the rest of the run: the plan view holds no memory across runs (`denied`). Wiki:
 * npcs/bloodveld.md, infernal-mage.md,
 * crawling-hand.md, quests/priest-in-peril.md.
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
const MASTER_BANK: Record<'Vannaka' | 'Turael', BankId> = { Vannaka: 'edgeville-bank', Turael: 'falador-west-bank' };

/** West of this, with no task, Vannaka is reached from Falador (Barbarian Village); east of it from Edgeville. */
const VANNAKA_WEST_X = 3070;
const FOOD = ['Lobster', 'Swordfish', 'Salmon', 'Trout'];
/** The plans' `bankNeeds`: some of the fish the restock phases withdraw, in the pack, worn or the bank. */
export const SLAYER_BANK_NEEDS = [
    { item: new RegExp(`^(${FOOD.join('|')})$`, 'i'), count: 4, label: 'fish (Lobster, Swordfish, Salmon or Trout)' },
];
/** Fish the pack holds, of any kind in FOOD. */
const foodN = (v: PlanView) => FOOD.reduce((n, f) => n + v.inv(f), 0);
/** Out of fish with something still hitting the bot. */
const starving = (v: PlanView) => v.state.player?.combat.inCombat === true && foodN(v) === 0;
const hasGem = (v: PlanView) => v.inv('Enchanted gem') > 0;
/** The bank has food for a restock: not known to be empty (undefined until the bank was seen open). */
const bankHasFood = (v: PlanView) => FOOD.reduce((n, f) => n + (v.bank(f) ?? 1), 0) > 0;
/** The completion message (or the gem saying no task) ends a fight. */
const finished = (v: PlanView) => v.slayer === null;
/** The phase names of the shared phases. */
export const CHECK_PHASE = 'slayer-check';
const DREZEL_PHASE = 'tower-drezel';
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
    master: Extract<SlayerMaster, 'Vannaka' | 'Turael'>;
    /** The spots this plan fights, by task. */
    spots: SlayerSpot[];
    /** A task with no spot is rerolled through Turael (Vannaka's plan) rather than refused. */
    reroll: boolean;
    /** The melee skill the fights train (Slayer carries Attack, Strength and Defence on the route to max); default `cutover`. */
    train?: TrainPolicy;
}

const spotOf = (spec: SlayerPlanSpec, key: string | undefined) => spec.spots.find(s => s.key === key);
/**
 * The Tower barrier was refused: tried (the plan's phase ran) and the bot is not in Morytania. The client never sees the
 * quest stage, so the attempt is the only test. The previous run failing says so at once; the other half covers the runs
 * after it: a bot that passed once leaves by the trapdoor (`morytania-climb`), so tries without an exit were all refused.
 */
const denied = (v: PlanView) =>
    !inMorytania(v) && (v.lastFailed(BARRIER_PHASE) || (v.runs(BARRIER_PHASE) > 0 && v.runs(EXIT_PHASE) === 0));
/** Whether the bot can fight the spot now: its combat level, and the item or quest its way needs. */
const ready = (s: SlayerSpot, v: PlanView) =>
    v.combatLevel >= s.minCombat &&
    (s.item === undefined || v.inv(s.item) > 0) &&
    (s.quest === undefined || (v.questDone(s.quest) && !denied(v)));
const insideLadder = (l: Ladder, v: PlanView) => l.inside(v.x, v.z);
/** The spot's task is the current one, the bot can fight it and carries the food. */
const fightReady = (s: SlayerSpot, v: PlanView) => v.slayer?.key === s.key && ready(s, v) && foodN(v) >= minFood(s, v);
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
/** The task has a spot the bot can fight now. */
export const fightable = (spec: SlayerPlanSpec, v: PlanView): boolean => {
    const s = spotOf(spec, v.slayer?.key);
    return s !== undefined && ready(s, v);
};
/** The task can be got rid of at Turael: it is not one of his own kinds. */
const rerollable = (spec: SlayerPlanSpec, v: PlanView) =>
    spec.reroll && v.slayer !== null && v.slayer !== undefined && !TURAEL_KINDS.includes(v.slayer.key);
/** The bank to restock at now: the fight spot's, else the master's. */
const bankNow = (spec: SlayerPlanSpec, v: PlanView): BankId => {
    const s = spotOf(spec, v.slayer?.key);
    // A bank behind the barrier is no restock before the way in.
    if (s && (s.quest === undefined || inMorytania(v))) return s.bank;
    // No task: west of Edgeville the way to Vannaka is by Falador (the Wilderness-crossing route to his bank is refused).
    return spec.master === 'Vannaka' && v.x < VANNAKA_WEST_X ? 'falador-west-bank' : MASTER_BANK[spec.master];
};
const foodLow = (spec: SlayerPlanSpec, v: PlanView) => {
    const s = spotOf(spec, v.slayer?.key);
    return foodN(v) < (s ? minFood(s, v) : 4);
};

/** The requirement entries a Slayer plan holds throughout. */
export function slayerRequires(spec: SlayerPlanSpec, minCombat: number): Record<string, (v: PlanView) => boolean> {
    const how = spec.reroll ? 'a spot or a Turael reroll' : 'a spot';
    return {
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
            when: v => towerEntry(spec, v) && v.runs(DREZEL_PHASE) === 0,
            onFail: 'continue',
            maxFails: 2,
        }),
        phase(
            interact,
            { ...BARRIER, at: { ...BARRIER.at, met: DUNGEON_MET } },
            {
                name: BARRIER_PHASE,
                when: v => towerEntry(spec, v) && v.runs(DREZEL_PHASE) > 0,
                onFail: 'continue',
                maxFails: 2,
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
    const phases: Phase[] = [
        // After a restart the task is unknown: the gem says it (a first task has no gem, and goes to the master).
        phase(
            slayerMaster,
            { mode: 'check' },
            { name: CHECK_PHASE, when: v => v.slayer === undefined && hasGem(v) && v.runs(CHECK_PHASE) === 0 },
        ),
    ];
    // Out of fish with something still hitting the bot: run for the bank (or the dungeon's ladder) until out of combat. The
    // restock walk and a ladder climb are refused in combat and the low-hp guard fails a plain walk with no food.
    for (const l of ladders) {
        phases.push(
            phase(
                travel,
                { to: l.foot, tolerance: 2, flee: true },
                {
                    name: `flee-${l.name}`,
                    when: v => insideLadder(l, v) && starving(v),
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
                { to: { x: bankArea(id).x, z: bankArea(id).z }, tolerance: 4, flee: true },
                {
                    name: `flee-${id}`,
                    when: v => outside(v) && starving(v) && bankNow(spec, v) === id,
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
        phases.push(
            phase(
                interact,
                {
                    target: 'loc',
                    name: '^Ladder$',
                    option: '^Climb-up$',
                    at: { ...l.foot, level: 0, tolerance: 1 },
                    // After a flee with no fish and low HP the low-HP guard would rest in place and fail: the climb is the way out.
                    escape: true,
                },
                {
                    name: `leave-${l.name}`,
                    when: v => insideLadder(l, v) && !here.some(s => fightOn(s, v)),
                    maxFails: 4,
                },
            ),
            phase(
                interact,
                { target: 'loc', name: '^Ladder$', option: '^Climb-down$', at: { ...l.top, level: 0, tolerance: 1 } },
                {
                    name: `enter-${l.name}`,
                    when: v => !insideLadder(l, v) && here.some(s => fightOn(s, v)),
                    maxFails: 4,
                },
            ),
        );
    }
    if (spec.spots.some(sp => sp.quest !== undefined)) phases.push(...towerPhases(spec));
    for (const id of banks) {
        const take = Math.max(...spec.spots.filter(s => s.bank === id).map(s => s.food.take), 10);
        phases.push(
            phase(
                bank,
                {
                    area: bankArea(id),
                    depositAllExcept: ['Coins', 'Enchanted gem', 'Dusty key'],
                    // Up to `take` fish in all, the kinds in preference order: the shortfall of the first the bank holds, then the next.
                    withdraw: FOOD.map(item => ({
                        item,
                        count: take,
                        upTo: true,
                        fillTo: { items: FOOD, count: take },
                    })),
                },
                {
                    name: `restock-${id}`,
                    when: v => outside(v) && foodLow(spec, v) && bankHasFood(v) && bankNow(spec, v) === id,
                },
            ),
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
                        area: s.area,
                        maxLevelGap: s.gap ?? 60,
                        respawnWaitTicks: s.respawn ?? 0,
                        // The completion message ends the run `done`; `until` below is the backstop for a plan that
                        // started with the message already said (it reads `v.slayer` from the dialog history too).
                        stopOnTaskComplete: true,
                    },
                    {
                        name: `fight-${slug(s.key)}-${skill.toLowerCase()}`,
                        when: v =>
                            trainSkill(train, v) === skill && fightOn(s, v) && (!s.ladder || insideLadder(s.ladder, v)),
                        until: finished,
                        // A death ends the plan (the gear and food are gone); anything else (a respawn that took too long) is tried again.
                        onFail: r => (r.endedBy === guardLabel('death') ? 'fail' : 'retry'),
                        // A spot with few spawns ends a run `no free reachable` after kills (each run did XP), and
                        // plan.ts counts failures in a row, so the spot is given time before the plan gives up.
                        maxFails: (s.respawn ?? 0) >= 60 ? SPARSE_MAX_FAILS : FIGHT_MAX_FAILS,
                    },
                ),
            );
        }
    }
    if (spec.reroll) {
        phases.push(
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
    const assignDue = (v: PlanView) => outside(v) && (v.slayer === null || (v.slayer === undefined && !hasGem(v)));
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
            slayerMaster,
            { master: spec.master },
            {
                name: 'slayer-assign',
                when: assignDue,
                // An attacker still on the bot when the task ended refuses the master's talk: tried again once it is gone.
                onFail: 'retry',
                maxFails: 4,
            },
        ),
    );
    return phases;
}
