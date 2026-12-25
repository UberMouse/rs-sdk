// The combat task's params schema, memory types and constants (limits, waits, fail streaks, finishers, bones).
import type { Refusals } from './refusals';
import type { Outside } from './outside';
import { z } from 'zod/v4';
import { ATTACK_WAIT_TICKS } from '../../actions/attack';
import { CAST_WAIT_TICKS } from '../../actions/cast';
import { EAT_ATTEMPT_TICKS, EAT_WAIT_TICKS } from '../../actions/eat';
import { RETALIATE_TRIES, RETALIATE_WAIT_TICKS } from '../../actions/retaliate';
import { EQUIP_WAIT_TICKS } from '../../actions/equip';
import { USE_WAIT_TICKS } from '../../actions/use';
import { PRAYER_WAIT_TICKS, prayerConflict, prayerIndex } from '../../actions/prayer';
import { type Intent, IntentSchema, isIntent, tiers } from '../../lib/intents';
import { ATTACK_FLICKS, FLICK_PERIOD_TICKS, FLICK_PRAYERS } from '../../lib/prayer-flick';
import { PICKUP_GRACE_TICKS, PICKUP_WAIT_TICKS } from '../../actions/pickup';
import { WALK_MAX_TICKS } from '../../actions/walk';
import { type AreaWatch } from '../../lib/area-watch';
import { WILDERNESS_MAX_WORK_LEVEL, WILDERNESS_MIN_FOOD } from '../../lib/wilderness';
import { AreaSchema, inArea, WALK_TO_AREA_SILENT_TICKS } from '../../lib/area';
import { HOLD_HP_FLOOR_FRACTION, HOLD_HP_FLOOR_MIN } from '../../lib/engine/run';
import { LOW_HP_MAX_FRACTION, lowHpFraction } from '../../lib/threat';
import { COMBAT_SPELL_NAMES } from '../../lib/spells';
import type { Step, TaskContext } from '../../lib/task';
import { CastRuleSchema } from '../../lib/cast-rule';
import { TICK_MS } from '../../lib/util';
import { failStreak } from '../../lib/streak';
import type { SetupWarning } from '../../lib/setup-audit';

const SKILLS = ['Attack', 'Strength', 'Defence', 'Ranged', 'Magic'] as const;

/**
 * An NPC may be this many levels above the bot's combat level before the task refuses to fight it. Low on purpose:
 * a plan that fights far stronger monsters (Slayer: fire giants 86, abyssal demons 124) sets `maxLevelGap` itself.
 */
const DEFAULT_MAX_LEVEL_GAP = 5;
/**
 * The game message of the last kill of a Slayer assignment (skill_slayer/scripts/slayer_task.rs2, `progress_task`).
 * Task state is not transmitted to the client, so this message is the only sign of it.
 */
export const SLAYER_TASK_COMPLETE = /you've completed your task, return to a slayer master/i;
/** Extra equips a run may make beyond one per `wear` item before it fails: two items of one slot swap for ever. */
export const WEAR_SWAP_SLACK = 3;
/**
 * Monsters that are killed by using an item on them once their HP is low, from the game's own scripts
 * (skill_slayer/scripts/npcs/gargoyle.rs2 `opnpcu`: Rock hammer at 8 HP or less; rockslug.rs2: Bag of salt at
 * 4 or less, one bag used per try). Keyed by lower-case NPC name. The other Slayer finishers (ice cooler,
 * fungicide) do not exist in this revision.
 */
export const FINISHERS: Record<string, { item: string; hp: number }> = {
    gargoyle: { item: 'Rock hammer', hp: 8 },
    rockslug: { item: 'Bag of salt', hp: 4 },
};
/** What the finisher scripts say on a use, at or above the finishing HP (gargoyle.rs2, rockslug.rs2). */
export const FINISHER_MESSAGE = /isn't weak enough|cracks apart|shrivels up and dies/i;
export const finisherFor = (target: string) => FINISHERS[target.trim().toLowerCase()];
/**
 * NPCs that change name when fought and back when they respawn, under the same index: the shades of Mort'ton walk as a
 * Shadow and rise as a Shade (game_mortton shade scripts, `next_npc_type`).
 */
const RISEN = /^(loar|phrin|riyl|asyn|fiyr) shade$/i;
/** The name of an NPC whatever form it has: a risen Loar Shade is a Loar Shadow. */
export const kindOf = (name: string) => name.trim().replace(RISEN, '$1 Shadow').toLowerCase();
/** `name` is one the run fights: its `target`, or one of `alsoTargets`. */
export const isWanted = (name: string, p: { target: string; alsoTargets?: readonly string[] }) =>
    [p.target, ...(p.alsoTargets ?? [])].some(t => kindOf(t) === kindOf(name));
/** The same NPC as noted before, in either form. */
export const sameNpc = (n: { index: number; name: string }, e: { index: number; name: string }) =>
    n.index === e.index && kindOf(n.name) === kindOf(e.name);
const DEFAULT_EAT_BELOW = 0.6;
/** How long one fight may last before it counts as stuck (a chicken dies in a handful of ticks). */
export const FIGHT_TIMEOUT_MS = 90_000;
export const FIGHT_TIMEOUT_TICKS = Math.ceil(FIGHT_TIMEOUT_MS / TICK_MS);
/** The most `fightTicks` allows: 300 Hitpoints at half a point a tick. */
export const FIGHT_TICKS_MAX = 600;
/** Each wait for the kill is this long (6 s); the fight timeout is checked between them. */
export const FIGHT_SLICE_TICKS = Math.ceil(6_000 / TICK_MS);
/**
 * How long a Ranged fight may go on with no ammo left (the last arrow is fired mid-fight; the kill may
 * still land, so the fallen arrows can be looted) before the run fails as out of ammo, not as a stuck fight.
 */
export const NO_AMMO_GRACE_TICKS = 20;
/** How long the combat tab gets to show a style change (3 s). */
export const STYLE_WAIT_TICKS = Math.ceil(3_000 / TICK_MS);
export const STYLE_LIST_WAIT_TICKS = 3;
/** How long a bone gets to leave the inventory after Bury (5 s). */
export const BURY_WAIT_TICKS = Math.ceil(5_000 / TICK_MS);
/** The wait for player state to appear, in ticks. */
export const NO_PLAYER_WAIT_TICKS = 1;
export const NO_TARGET_LIMIT = 20;
export const NO_TARGET_WAIT_TICKS = 3;
/**
 * `lone`: ticks between two attacks on a target that shows as busy. The server refuses one within 8 ticks of another
 * player's hit, and a queue for it goes to who clicks first after that.
 */
export const LONE_RETRY_TICKS = 4;
/** `onlyAttackers`: ticks to wait for another attacker to turn on the bot (they arrive one after another) before the run ends. */
export const NO_ATTACKER_GRACE_TICKS = 6;
/** The start of the failure reason when no target stood free and reachable for the whole wait (a plan matches it). */
export const NO_FREE_REACHABLE = 'no free reachable';
/** The code of a `no free reachable` run that attacked and killed nothing. */
export const NOTHING_REACHED = 'nothing-reached';
/** The most `respawnWaitTicks` may ask for; the watchdog window counts it. */
export const MAX_RESPAWN_WAIT_TICKS = 600;
/** The `respawnWaitTicks` default: over the server's default NPC respawn (100 ticks), which covers most monsters. */
export const DEFAULT_RESPAWN_WAIT_TICKS = 120;
const ATTACK_FAIL_LIMIT = 6;
export const ATTACK_RETRY_TICKS = 1;
/** The same while something the bot may not fight locks it out of combat: a streak of these outlasts a lock that ends. */
export const LOCKED_RETRY_TICKS = 3;
/** The attack's own send takes a tick; walkTo's reserveTicks must count it (WALK_RESERVE_TICKS). */
const SEND_TICKS = 1;
/** What the fight step does after its walk to an NPC: the attack's send, its wait, then the retry wait on a failure. */
export const AFTER_WALK_TICKS = SEND_TICKS + ATTACK_WAIT_TICKS + LOCKED_RETRY_TICKS;
/**
 * An NPC further than this is walked to first, to within this: the walkTo op opens the doors and gates
 * on the way, which the client's own pathing for the attack does not.
 */
export const ATTACK_WALK_BEYOND = 2;
/** A melee target with a clear route no further than this is clicked at once: within the ticks a fight with no hit stays published. */
export const ATTACK_BY_OP_WITHIN = 12;
const STYLE_FAIL_LIMIT = 3;
const EQUIP_FAIL_LIMIT = 3;
const BURY_FAIL_LIMIT = 3;
const PRAYER_FAIL_LIMIT = 3;
const LEVEL_UP_FAIL_LIMIT = 3;
/** How long a click on a level-up box gets to show the next page or close it (3 s). */
export const LEVEL_UP_WAIT_TICKS = Math.ceil(3_000 / TICK_MS);
const CAST_FAIL_LIMIT = 6;
/** Casts at one target before the run gives up on it: a chicken takes two or three, a level-gap cow ten. */
export const CASTS_PER_TARGET_LIMIT = 40;
export const LOOT_FAIL_LIMIT = 9;
/** How long an item name is left on the ground after LOOT_FAIL_LIMIT failed pickups in a row, before it is tried again. */
export const LOOT_GIVE_UP_COOLDOWN_TICKS = 500;
const EAT_FAIL_LIMIT = 3;
/**
 * How long a ground item a pickup failed on is left alone (20 s): long enough not to retry in a tight
 * loop, short enough that a transient failure (another player's fight in the way, a momentary block)
 * does not skip every later drop of the same item on that tile (feathers at a chicken spot) for the run.
 */
export const LOOT_SKIP_TICKS = Math.ceil(20_000 / TICK_MS);
/** The longest a fight wait can run past the timeout: the check happens between kill slices. */
const FIGHT_GIVE_UP_TICKS = FIGHT_TIMEOUT_TICKS + FIGHT_SLICE_TICKS;
/**
 * How long after an NPC's kill a ground item first seen on its tile still counts as its drop. The bot's own drops
 * show at the kill itself; this only covers the lag between the kill and the look that notices both (a pickup or walk
 * in between). It stays short because another player's drop becomes visible to us only after 100 ticks, so the
 * longer the window, the likelier such a drop lands in it by coincidence on a kill tile.
 */
export const KILL_LOOT_WINDOW_TICKS = 30;
/** How far from the bot a `lootNear` item is still taken. */
export const LOOT_NEAR_TILES = 2;

/** The loot give-up: LOOT_FAIL_LIMIT pickups each waiting out a full timeout and grace. */
const LOOT_GIVE_UP_TICKS = LOOT_FAIL_LIMIT * (PICKUP_WAIT_TICKS + PICKUP_GRACE_TICKS);
/** One failed attack: a walk to a far NPC that never moves the bot, then the attack's send, wait and retry wait. */
export const ATTACK_FAILS = failStreak({
    name: 'attackFails',
    limit: ATTACK_FAIL_LIMIT,
    worstTicks: WALK_MAX_TICKS + AFTER_WALK_TICKS,
    what: 'attacks',
});
/** One failed eat: its wait (EAT_WAIT_TICKS). */
export const EAT_FAILS = failStreak({ name: 'eatFails', limit: EAT_FAIL_LIMIT, worstTicks: EAT_WAIT_TICKS });
/** One ignored make-room eat: its wait (EAT_ATTEMPT_TICKS). */
export const MAKE_ROOM_FAILS = failStreak({
    name: 'makeRoomFails',
    limit: EAT_FAIL_LIMIT,
    worstTicks: EAT_ATTEMPT_TICKS,
});
/** One failed cast: the cast's wait and the retry tick. */
export const CAST_FAILS = failStreak({
    name: 'castFails',
    limit: CAST_FAIL_LIMIT,
    worstTicks: CAST_WAIT_TICKS + LOCKED_RETRY_TICKS,
    what: 'casts',
});
/** One auto-retaliate click that did not take. */
export const RETALIATE_FAILS = failStreak({
    name: 'retaliateFails',
    limit: 3,
    worstTicks: RETALIATE_WAIT_TICKS + RETALIATE_TRIES,
    what: 'clicks to set auto retaliate',
});
/** One unanswered level-up click: its send, the wait for the next page and the retry tick. */
export const LEVEL_UP_FAILS = failStreak({
    name: 'levelUpFails',
    limit: LEVEL_UP_FAIL_LIMIT,
    worstTicks: SEND_TICKS + LEVEL_UP_WAIT_TICKS + 1,
});
/** One failed equip: the wait for the item to show as worn (EQUIP_WAIT_TICKS). */
export const EQUIP_FAILS = failStreak({ name: 'equipFails', limit: EQUIP_FAIL_LIMIT, worstTicks: EQUIP_WAIT_TICKS });
const FINISH_FAIL_LIMIT = 3;
/**
 * How long after a finisher use the same NPC is left alone: the game kills it by a queued script, so it still stands
 * a tick or two, and a second use would burn another bag of salt (each try uses one up).
 */
export const FINISH_COOLDOWN_TICKS = 5;
/** One failed finisher use: the use's wait (USE_WAIT_TICKS) and the retry tick. */
export const FINISH_FAILS = failStreak({
    name: 'finishFails',
    limit: FINISH_FAIL_LIMIT,
    worstTicks: USE_WAIT_TICKS + 1,
    what: 'finisher uses',
});
/** One failed style try: the wait for the style list, or a send and the wait for the combat tab to show the style. */
export const STYLE_FAILS = failStreak({
    name: 'styleFails',
    limit: STYLE_FAIL_LIMIT,
    worstTicks: Math.max(STYLE_LIST_WAIT_TICKS, SEND_TICKS + STYLE_WAIT_TICKS),
});
/** One failed prayer click (the wait for the prayer to show as on, PRAYER_WAIT_TICKS) or failed prayer-potion drink. */
export const PRAYER_FAILS = failStreak({
    name: 'prayerFails',
    limit: PRAYER_FAIL_LIMIT,
    worstTicks: PRAYER_WAIT_TICKS,
});
/** One failed bury: its send and the wait for a bone to leave the inventory. */
export const BURY_FAILS = failStreak({
    name: 'buryFails',
    limit: BURY_FAIL_LIMIT,
    worstTicks: SEND_TICKS + BURY_WAIT_TICKS,
});
/**
 * The watchdog waits for the longest of the specific failures, so each can report its reason:
 * the fight and loot give-ups, the walks back to the area, the wait for a respawn, the eat step's failed eats
 * (each waiting out EAT_WAIT_TICKS) and each fail streak. The send tick of the cast, equip and prayer streaks is
 * inside the window's margin.
 */
export const SILENT = [
    FIGHT_GIVE_UP_TICKS,
    MAX_RESPAWN_WAIT_TICKS + NO_TARGET_WAIT_TICKS,
    LOOT_GIVE_UP_TICKS,
    WALK_TO_AREA_SILENT_TICKS,
    EAT_FAILS,
    MAKE_ROOM_FAILS,
    ATTACK_FAILS,
    CAST_FAILS,
    RETALIATE_FAILS,
    LEVEL_UP_FAILS,
    EQUIP_FAILS,
    FINISH_FAILS,
    STYLE_FAILS,
    PRAYER_FAILS,
    BURY_FAILS,
];
/**
 * Wanted ground items further than this are not looked at: the client's ground scan reaches 15 tiles, and every item
 * `lootItems` returns is already the bot's own (`ownedItem`) and inside the area, so owned items anywhere in view count.
 */
export const LOOT_RADIUS = 15;
/** Ticks a killed NPC may stay listed at 0 HP before its drop shows (the NPC leaves the list the tick the drop spawns). */
export const DROP_LAG_TICKS = 4;
/** Ticks the dialog may trail the end of the fight that opens it (the client's state packets and the interface update are separate). */
export const DIALOG_LAG_TICKS = 3;
/**
 * A `wilderness` fight with no XP gained for this long is stuck: a druid casts from behind a rock or fence the bot cannot
 * melee across ("I can't reach that!"), and the server refuses any other target while it is attacked. The bot steps back to
 * the area's centre, which breaks the line. The XP watched is that of `params.skill`.
 */
export const STALL_TICKS = 40;
/** A mark older than this predates a gap between fights (the fight step did not run), so it is restarted, not read as a stall. */
export const STALL_MARK_STALE_TICKS = 2 * STALL_TICKS;

export const STEP_TIMEOUT_MS = 300_000;
/** Without food, preflight refuses NPCs above this combat level (chickens are 1, cows 2). */
export const NO_FOOD_MAX_NPC_LEVEL = 5;

/**
 * The bones `buryBones` picks up and buries: the `bones` category items monsters drop that the bury script accepts
 * (skill_prayer/configs/bones.obj, scripts/bury_bone.rs2). The burnt and pasted quest bones are left out.
 */
export const BONE_NAMES = [
    'Bones',
    'Big bones',
    'Bat bones',
    'Wolf bones',
    'Babydragon bones',
    'Dragon bones',
    'Jogre bones',
    'Shaikahan bones',
] as const;

/** Names in `lootJunk` that are also kept by name (case-insensitive): loot, bones, food, weapon, shield, ammo, wear. */
function overlap(p: {
    lootJunk: string[];
    loot: string[];
    lootNear: string[];
    food: string[];
    buryBones: boolean;
    bones: string[];
    weapon?: string | Intent;
    shield?: string;
    ammo?: string;
    wear: string[];
}) {
    const kept = [
        ...p.loot,
        ...p.lootNear,
        ...(p.buryBones ? p.bones : []),
        ...p.food,
        ...p.wear,
        ...(isIntent(p.weapon) ? tiers(p.weapon) : [p.weapon]),
        p.shield,
        p.ammo,
    ]
        .filter((n): n is string => !!n)
        .map(n => n.toLowerCase());
    return p.lootJunk.filter(j => kept.includes(j.toLowerCase()));
}

export const Params = z
    .object({
        target: z
            .string()
            .trim()
            .min(1)
            .describe('The NPC to fight, by exact name (case-insensitive, not a regex), e.g. "Chicken", "Cow".'),
        alsoTargets: z
            .array(z.string().trim().min(1))
            .optional()
            .describe(
                'More NPCs fought just like `target`, by exact name: the wolves of one Slayer task, whichever is nearest.',
            ),
        skill: z
            .enum(SKILLS)
            .default('Attack')
            .describe('The skill to train. Attack, Strength and Defence pick the melee style that trains it.'),
        thenSkills: z
            .array(z.enum(['Attack', 'Strength', 'Defence']))
            .default([])
            .describe(
                'Melee skills trained in turn once `skill` is 99: the style changes between two kills, the first of these below 99.',
            ),
        allowMaxed: z
            .boolean()
            .optional()
            .describe('Train `skill` even at level 99 (otherwise refused; Magic is never refused).'),
        area: AreaSchema.describe(
            'Where to fight: the bot never wanders beyond `radius` of this centre, and walks back to it when away.',
        ),
        prefer: AreaSchema.optional().describe(
            'A part of `area` whose free targets come before any other, however near (Fire giants away from the wild dogs): ' +
                'the walk to the area ends there. With no free target in view (other players have them) the bot walks to the ' +
                'centre of `area` and takes one of the others, so that centre must have all of `area` in view.',
        ),
        wilderness: z
            .boolean()
            .default(false)
            .describe(
                `Opt in to the underground Wilderness (the Edgeville dungeon, z >= 9920): the Wilderness guard stands down (death still ends the run) and \`area\` may lie in it, down to Wilderness level ${WILDERNESS_MAX_WORK_LEVEL}. Needs \`targetRange\` "area" and food held at the start (\`minFood\`).`,
            ),
        minFood: z
            .number()
            .int()
            .min(0)
            .default(WILDERNESS_MIN_FOOD)
            .describe(
                'Food items (anything with an Eat option) a `wilderness` run must carry to start; at least 1 whatever this is set to.',
            ),
        targetRange: z
            .enum(['area', 'visible'])
            .default('area')
            .describe(
                'Which NPCs are targets. "area": only those inside `area`. "visible": the nearest free reachable matching NPC ' +
                    'anywhere in view, for targets that roam, flee or teleport (imps); `area` then only anchors the run: the ' +
                    'bot walks back to it only when no target is in view and no wanted loot lies near. Loot is only what ' +
                    'drops beside a fight or a recent kill, wherever that happens near the bot.',
            ),
        overFence: z
            .boolean()
            .default(false)
            .describe(
                "Also shoot targets the bot has no route to (a zoo pen: its railing stops no arrow). Ranged only; their loot is out of reach. One with something in the shot's way is left for another after a few ticks.",
            ),
        weapon: z
            .union([z.string().trim(), IntentSchema])
            .optional()
            .describe(
                'An item to wield if not already worn, by exact name (e.g. "Bronze sword") or as an intent (`{ best: ... }`: the best held one the bot can wield); a bow for Ranged.',
            ),
        shield: z
            .string()
            .trim()
            .optional()
            .describe('A shield to wield if not already worn, by exact name; it adds defence for the fight.'),
        wear: z
            .array(z.string().trim())
            .default([])
            .describe(
                'Other items to wear if not already worn, by exact name, put on before the fight: the Slayer gear ' +
                    '(Earmuffs, Nose peg, Facemask, Mirror shield). Each must be carried or worn and the bot must meet its ' +
                    'wear requirement; items that share a slot replace each other, so the run fails rather than swap them for ever.',
            ),
        ammo: z
            .string()
            .trim()
            .optional()
            .describe(
                'Ranged: the ammunition to wield, by exact name (e.g. "Bronze arrow"); list it in `loot` too to pick fallen ones up and re-wield them.',
            ),
        spell: z
            .enum(COMBAT_SPELL_NAMES)
            .optional()
            .describe(
                'Magic: the combat spell cast on each target, e.g. "Wind Strike"; its runes come from the inventory, and a ' +
                    'worn Staff of air, water, earth or fire covers only its own rune.',
            ),
        food: z
            .union([
                z.array(z.string().trim()),
                z
                    .string()
                    .trim()
                    .transform(name => [name]),
            ])
            .default([])
            .describe(
                `Food to eat (default none) when HP falls below \`eatBelow\`, by exact item name, one or a list. The engine's low-HP guard, which eats or ends the run when HP is low, also eats any food carried below ${Math.round(lowHpFraction(1) * 100)}% of max HP, ${Math.round(lowHpFraction(2) * 100)}% with two attackers on the bot and ${Math.round(LOW_HP_MAX_FRACTION * 100)}% with three or more.`,
            ),
        eatBelow: z
            .number()
            .min(0.1)
            .max(0.9)
            .default(DEFAULT_EAT_BELOW)
            .describe(
                'The fraction of max HP to eat `food` below; needs `food` held, and with none the bot does not eat here.',
            ),
        buryBones: z.boolean().default(false).describe('Bury `bones` for Prayer XP, picking them up too.'),
        bones: z
            .array(z.enum(BONE_NAMES))
            .min(1)
            .default([...BONE_NAMES])
            .describe('The kinds `buryBones` buries; the others are left lying.'),
        boneSlot: z
            .boolean()
            .default(false)
            .describe(
                'With `buryBones`: other loot leaves the last free slot to the bones, and `lootMakeRoom` makes room for a bone too.',
            ),
        loot: z
            .array(z.string().trim())
            .default([])
            .describe(
                'Ground items to pick up, by exact name (case-insensitive), e.g. ["Feather", "Cowhide"]. Only items that first ' +
                    `appear beside an NPC the bot is fighting, or one it killed in the last ${KILL_LOOT_WINDOW_TICKS} ticks, ` +
                    'are taken (Iron Man safe); items already on the ground are never picked up.',
            ),
        lootNear: z
            .array(z.string().trim().min(1))
            .default([])
            .describe(
                `Like \`loot\`, for items worth no detour: taken only within ${LOOT_NEAR_TILES} tiles and with a pack slot free. No room is ever made for one.`,
            ),
        lootLeast: z
            .record(z.string(), z.number().int().min(1))
            .optional()
            .describe(
                'The least pile of a `loot` or `lootNear` item to pick up, by its name as listed there; a smaller one is left. An item not named is taken from one up.',
            ),
        takeDrop: z
            .boolean()
            .default(true)
            .describe(
                "With `loot` or `buryBones`: take a kill's drop as soon as it shows, before the next fight, even while " +
                    'another NPC attacks (auto-retaliate would otherwise start the next fight and leave it lying).',
            ),
        lootInGap: z
            .boolean()
            .default(false)
            .describe(
                "Melee with `loot` or `buryBones`: attack a next target that stands near before the kill's drop shows, and take the " +
                    'drop (and bury its bones) between two swings of that fight, or after it. One drop at a time is left so, and none with another player in view: that kill is waited out.',
            ),
        maxLevelGap: z
            .number()
            .min(0)
            .default(DEFAULT_MAX_LEVEL_GAP)
            .describe(
                "Refuse (and never attack) NPCs with a combat level above the bot's combat level plus this. A plan that " +
                    'fights far stronger monsters (Slayer: fire giant 86, abyssal demon 124) raises it for that phase and ' +
                    'carries food; without food (and without `foodless`) the limit stays at a low cap whatever this says.',
            ),
        level: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe(
                'Only attack NPCs of this exact combat level, for NPCs that share a name across levels (the Monks of ' +
                    'Zamorak are 17, 22 and 30; only the level-30 one drops the Golden key). An NPC already attacking the ' +
                    'bot is fought whatever its level, as the server refuses any other attack while one is on the bot.',
            ),
        minLevel: z.number().int().min(1).optional().describe('Only attack NPCs of at least this combat level.'),
        maxLevel: z.number().int().min(1).optional().describe('Only attack NPCs of at most this combat level.'),
        kills: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe(
                "End the run `done` after this many kills of `target` in this run (the diagnostics' `kills` count: a heuristic, " +
                    "an NPC that leaves view after a fight counts), once the last kill's loot is picked up and the fight is over " +
                    'unless `handOver`, which may leave the last drop and a fight.',
            ),
        onlyAttackers: z
            .boolean()
            .default(false)
            .describe(
                'Fight only the `target`s already attacking the bot; never pick a free one. The run ends `done` (code `no-attackers`) ' +
                    'once the current fight is over and none faces the bot: for the monsters a finished Slayer task left on it.',
            ),
        maxTicks: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe(
                'End the run `done` (code `time-up`) after this many ticks, fight or no fight: a bound on a finishing fight.',
            ),
        foodless: z
            .boolean()
            .default(false)
            .describe(
                'Fight above the no-food level cap with no food held, behind `flick`: only for targets whose every attack that prayer blocks.',
            ),
        lastStand: z
            .boolean()
            .default(false)
            .describe(
                'Nothing but the end of the fight lets the bot out of it (a ring whose doors are shut): with no food held it is fought ' +
                    'whatever the level, and on at any Hitpoints, with no walk out of it after a failed run.',
            ),
        fightTicks: z
            .number()
            .int()
            .min(1)
            .max(FIGHT_TICKS_MAX)
            .default(FIGHT_TIMEOUT_TICKS)
            .describe('The longest one fight may last before the run fails: raise it for a boss and a weak weapon.'),
        spells: CastRuleSchema.default(false).describe(
            'Let the walk to `area` cast a spellbook teleport when it saves a long walk; it spends law and other runes.',
        ),
        handOver: z
            .boolean()
            .default(false)
            .describe(
                'The caller leaves a fight itself: `kills` ends the run with another attacker on the bot, and a `done` run does ' +
                    'not wait the fight out after `onlyAttackers`, `maxTicks` or the task-complete message. With `kills` alone ' +
                    'the run is still waited out.',
            ),
        stopOnTaskComplete: z
            .boolean()
            .default(false)
            .describe(
                'End the run `done` when the Slayer task completion message ("You\'ve completed your task, return to a Slayer ' +
                    'Master.") arrives during this run, once the last kill\'s loot is picked up and the fight is over. ' +
                    'Task state is not visible to the client, so this message is the only signal.',
            ),
        finisher: z
            .boolean()
            .default(false)
            .describe(
                'Finish the target with its item when its HP is low enough: ' +
                    Object.entries(FINISHERS)
                        .map(([npc, f]) => `${f.item} on a ${npc} at ${f.hp} HP or less`)
                        .join(', ') +
                    '. The item must be carried (a bag of salt is used up per try); `target` must be one of these NPCs.',
            ),
        stopOnDialog: z
            .boolean()
            .default(false)
            .describe(
                'End the run `done` the moment a quest dialog opens, leaving it open for a following `talk` (Sir ' +
                    "Mordred's death opens Morgan Le Faye's choice, which the engine's dialog guard would answer \"No. He " +
                    'deserves to die."). The guard is off for the run, so the task clicks level-up dialogs away itself. ' +
                    `While the dialog is open the engine holds it while HP is above the larger of ${HOLD_HP_FLOOR_MIN} HP and ` +
                    `${Math.round(HOLD_HP_FLOOR_FRACTION * 100)}% of max HP (rounded up) and eats at or below it; a dialog open before any fight fails the run.`,
            ),
        respawnWaitTicks: z
            .number()
            .int()
            .min(0)
            .max(MAX_RESPAWN_WAIT_TICKS)
            .default(DEFAULT_RESPAWN_WAIT_TICKS)
            .describe(
                'How long to keep waiting for a target to appear before failing "no free reachable ..."; raise it for a ' +
                    `slower respawn (a boss). The shortest wait is ${NO_TARGET_LIMIT} looks, about ` +
                    `${NO_TARGET_LIMIT * NO_TARGET_WAIT_TICKS} ticks; a value under that changes nothing.`,
            ),
        lone: z
            .boolean()
            .default(false)
            .describe(
                `The server has one of the target (a quest's boss), or a few: with none free, one that shows as busy is attacked anyway, every ${LONE_RETRY_TICKS} ticks. ` +
                    'It also shows so while it only faces a player who talks beside it, and the server refuses the attack for as long as it is really fought.',
            ),
        prayers: z
            .array(
                z
                    .string()
                    .trim()
                    .refine(n => prayerIndex(n) !== undefined, { message: 'not a prayer name' }),
            )
            .superRefine((names, c) => {
                // Each of a group switches the others off, so the prayer-on step would turn them on in turn for ever.
                const conflict = prayerConflict(names);
                if (conflict) c.addIssue({ code: 'custom', message: conflict });
            })
            .default([])
            .describe(
                'Prayers to hold on for the fight, by whole name, case-insensitive, not a regex (e.g. ["Protect from ' +
                    'Melee"]); prayers that switch each other off cannot be named together. Turned on once a target is ' +
                    'picked (before the attack); those this run turned on go off when it ends. The run fails when the ' +
                    'prayer points run out under a protection prayer, unless a prayer potion is held or the unprotected ' +
                    'fight is safe (`out-of-prayer`); with no protection prayer named it fights on without them.',
            ),
        flick: z
            .enum([...FLICK_PRAYERS, ...ATTACK_FLICKS])
            .optional()
            .describe(
                'A prayer (also named in `prayers`) to keep up at no prayer-point cost: the protection, or an attack prayer where no protection works; with every other prayer of `prayers` ' +
                    `(Ultimate Strength, Incredible Reflexes, ...): all those on are switched off and on again in the same tick every ${FLICK_PERIOD_TICKS} ticks ` +
                    'while the fight and the walking in its area go on, so the drain timer never fires and they are up at every hit. A prayer ' +
                    'on that is not in `prayers` keeps the timer running. The server takes 5 prayer clicks a tick, so a third prayer and ' +
                    'the re-attack come a tick late: with three on, the flick goes out behind each swing of the bot, between two of them. ' +
                    'Name the protection first. Each flick ends by attacking the NPC being fought again in the same tick (a prayer click drops the combat target; not for Magic or with an eat due), or a pending loot take by sending it again. ' +
                    'Left alone while a dialog or interface is open.',
            ),
        special: z
            .boolean()
            .default(false)
            .describe(
                "Use the wielded weapon's special attack whenever its energy is back and the target has the hitpoints left to be worth it " +
                    '(Dragon dagger, longsword and mace: 25% each, one every 125 ticks). Any other weapon fights on without.',
            ),
        keepPrayersOn: z
            .union([z.boolean(), z.literal('next-fight')])
            .default(false)
            .describe(
                "Leave the prayers this run turned on when it ends, for a plan's following non-combat phases (walk, pick " +
                    'up, climb) in a hostile area; they drain the points until the `prayer` task turns them off. They also ' +
                    "stay on when `stopOnDialog`'s kept dialog is still open at the end (a prayer click would close it), and the " +
                    "run's `done` reason then names them. A prayer " +
                    "an earlier phase kept on, or already on at the start, is not this run's: a later combat phase never " +
                    'turns it off, only the `prayer` task does. ' +
                    "`'next-fight'`: only when the run ends in a fight that the plan's next phase goes on with; at a stop " +
                    "or the plan's end they go off, and also after a next phase that did not fight after all. " +
                    'False: the run ends without waiting for the clicks off, and a protection prayer against what still attacks the ' +
                    'bot stays on through the next phases until nothing does (lib/owed-prayers.ts).',
            ),
        fightBack: z
            .boolean()
            .default(false)
            .describe(
                'Fight an NPC that attacks the bot even when it is not the target, from any distance (a ranged one) and within the level limit; while the bot is being hit, before the target. ' +
                    'Without it the stray is fought only once the server has refused an attack for it ("I\'m already under attack!"), ' +
                    'as it does while the stray one hits on (wild dogs in the Brimhaven Dungeon). The target is ' +
                    'still picked once nothing else attacks; `onlyAttackers` is the other way, never picking a free one.',
            ),
        onFull: z
            .enum(['continue', 'stop'])
            .default('continue')
            .describe(
                '`stop` ends the run `done` when `loot` (or `buryBones`) is set, a wanted ground item lies in reach and the pack is ' +
                    'full so it cannot be picked up, after any fight in progress ends: a plan then goes on to a bank phase. ' +
                    'Wanted loot includes bones when `buryBones` is set. Stackable loot that adds to a stack already held ' +
                    'does not count as blocked. ' +
                    '`continue`: combat goes on fighting with the loot left on the ground; the RESULT then warns ' +
                    '`fullPackLoot: <items>` when wanted loot was in reach while the pack was full (a plan carries it in `recent[].warnings`). ' +
                    '`fullPackTicks` in the diagnostics is approximate (ticks between looks that both saw the pack blocking loot).',
            ),
        lootMakeRoom: z
            .enum(['fail', 'eat', 'drop-junk', 'ignore'])
            .default('ignore')
            .describe(
                'With `onFull` `continue`, when a wanted `loot` item lies in reach and the pack has no free slot and no held ' +
                    'stack to add it to (bones for `buryBones` never count): `ignore` (default) fights on, leaving it (a plan sets `eat` or `fail` for loot it is after); ' +
                    '`fail` ends the run `failed` (code `pack-full`) once the fight is over; ' +
                    '`eat` drops a `lootJunk` item if one is held, else eats one `food` item (a Kebab before any fish), keeping `roomFood`; ' +
                    '`drop-junk` drops the whole stack of one `lootJunk` item. `eat` and `drop-junk` fail like `fail` with nothing to give up. ' +
                    'Every item left logs a `[loot-skip]` line (also logged for a failed pickup).',
            ),
        roomFor: z
            .array(z.string().trim().min(1))
            .optional()
            .describe(
                'With `lootMakeRoom`: the `loot` worth giving an item up for (and the bones of `boneSlot`). The rest is taken with a slot free and left lying without. Unset, all of `loot`.',
            ),
        roomFood: z
            .number()
            .int()
            .min(1)
            .optional()
            .describe(
                'With `lootMakeRoom` `eat`: the food items to keep. At that many or fewer the loot is left lying, as with `ignore`, and the run goes on. ' +
                    'For a plan that ends the fight under a food minimum of its own. Unset, the last one is kept (or `minFood` with `wilderness`) and the run fails `pack-full`.',
            ),
        lootJunk: z
            .array(z.string().trim().min(1))
            .default([])
            .describe(
                'Items `lootMakeRoom` `drop-junk` or `eat` may drop to take wanted loot, by exact name (case-insensitive, not a regex). ' +
                    'Drops the whole slot (a stack goes whole, not one item); must not name `loot`, `food`, `weapon`, `shield`, `ammo` or `wear` items.',
            ),
    })
    .refine(p => p.minLevel === undefined || p.maxLevel === undefined || p.minLevel <= p.maxLevel, {
        message: 'minLevel is above maxLevel',
        path: ['minLevel'],
    })
    .refine(p => !p.prefer || inArea(p.area, p.prefer), {
        message: '`prefer` must have its centre inside `area`',
        path: ['prefer'],
    })
    .refine(p => p.flick === undefined || p.prayers.some(n => prayerIndex(n) === prayerIndex(p.flick!)), {
        message: '`flick` must also be named in `prayers`',
        path: ['flick'],
    })
    .refine(p => p.keepPrayersOn !== 'next-fight' || !p.stopOnDialog, {
        message:
            "`keepPrayersOn: 'next-fight'` cannot be combined with `stopOnDialog`: switching a prayer off closes the kept dialog",
        path: ['keepPrayersOn'],
    })
    .refine(p => p.level === undefined || (p.minLevel === undefined && p.maxLevel === undefined), {
        message: '`level` cannot be combined with minLevel / maxLevel',
        path: ['level'],
    })
    .refine(p => p.lootMakeRoom !== 'drop-junk' || p.lootJunk.length > 0, {
        message: '`lootMakeRoom: "drop-junk"` needs `lootJunk` items to drop',
        path: ['lootJunk'],
    })
    .refine(p => p.lootMakeRoom !== 'eat' || p.food.length > 0, {
        message: '`lootMakeRoom: "eat"` needs `food` to eat',
        path: ['food'],
    })
    .refine(p => overlap(p).length === 0, {
        message: '`lootJunk` must not name an item the run loots, eats, wields or wears',
        path: ['lootJunk'],
    });

export interface FightTarget {
    index: number;
    name: string;
    /** The last tick it was in view with HP left. */
    aliveAt?: number;
    /** It went from view alive, and has not come back. */
    left?: boolean;
}

export type CombatParams = z.infer<typeof Params>;
export interface CombatMemory {
    /** The setup faults preflight found (lib/setup-audit.ts): warnings for the RESULT, never a refusal. */
    setupWarnings: SetupWarning[];
    /** What the start chose to wield: the item an intent `weapon` means, or with no `weapon` the carried melee one over a staff in hand. */
    weapon: string | undefined;
    /** Idle ticks and the ones with a target in view outside the area (diagnostic, lib/area-watch.ts). */
    areaWatch: AreaWatch;
    /** The tick the fight being waited out was first seen, until the bot is out of combat. */
    fightStartedAtTick: number | null;
    /** `wilderness` runs: the combat XP and the tick it was last seen to change, to catch a fight that goes nowhere. */
    xpMark: { xp: number; tick: number } | null;
    /** The tick a fight was first seen with no ammo left (Ranged), or null while ammo remains. */
    noAmmoSinceTick: number | null;
    /** Ground items (`lootKey`) a pickup failed on, with the tick they are skippable until. */
    lootSkipped: Map<string, number>;
    /** Ground items (`lootKey`) a `[loot-skip]` pack-full line was logged for, with the tick it may be logged again. */
    lootSkipLogged: Map<string, number>;
    /** Ownership guess for ground items: see `observeGround`. */
    ground: GroundWatch;
    /** The NPC the Magic step is casting at, and the casts so far. */
    castTarget: { index: number; casts: number } | null;
    /** The tick the last cast's XP showed and the NPC it was at: the next is not sent before the server may cast. */
    lastCast: { tick: number; index: number } | null;
    /** An attack or cast has been sent this run (or a fight was found on): a dialog after that may be the fight's. */
    fought: boolean;
    /** The tick a busy `lone` target was last attacked. */
    loneTriedAt: number | null;
    /** The attacker outside the area the bot goes for (./outside.ts), or the last one. */
    outside: Outside | null;
    /** NPCs whose attacks were refused (./refusals.ts): passed over for another while there is one. */
    refusals: Refusals;
    /** The tick a level-up page was last clicked: its unlock page ("You can now wield Steel Weaponry!") follows. */
    levelUpClickedAtTick: number | null;
    /** The prayers this run clicked on, which `onEnd` turns off again (a prayer already on at the start is not ours). */
    prayersTurnedOn: string[];
    /** The one whose click is on its way: a run cut off now ends before the state shows the prayer. */
    prayerPending: string | null;
    /** The NPC the bot is fighting (the cast step's `engaged` is its own local), until the fight is seen to end (`isKill`: gone or at 0 HP, but for one that left alive). */
    fightTarget: FightTarget | null;
    /** The NPC (and tick) a finisher was last used on, for FINISH_COOLDOWN_TICKS. */
    finishedUse: { index: number; tick: number } | null;
    /** `lootInGap`: the tick of the bot's last swing, the melee XP at the last look, the Slayer XP as the last kill died, and the last tick with another player in view (./gap.ts). */
    swing: { tick: number; xp: number | null; killTick: number | null; slayerXp: number; companyTick: number };
    /** Run totals for the RESULT's diagnostics. */
    kills: number;
    lootPicked: number;
    /** Item names (the game's spelling) whose pickups failed since the last success. */
    lootFailing: Set<string>;
    /** Item names given up after LOOT_FAIL_LIMIT failures in a row: left alone until `until`, `times` given up so far. */
    lootGivenUp: Map<string, { name: string; until: number; times: number }>;
    /** `lootPicked` at the last give-up: nothing picked up since then means the loot is not coming. */
    lootPickedAtGiveUp: number;
    fullPackTicks: number;
    /** The tick the full-pack count was last brought up to date, or null when the pack was not blocking loot then. */
    fullPackNotedAt: number | null;
    /** Wanted ground items (`lootKey` to item name) seen in reach while the pack was full (it may have been left on the ground; stackables can still be picked up). */
    skippedLoot: Map<string, string>;
}
/**
 * Iron Man safety: picking up an item another player dropped disqualifies the account, silently, and the client
 * sees no owner. So loot is limited to items that first became visible beside an NPC this bot was fighting (or
 * had just killed): `seen` holds every item key in view since its first look (an item already there before a
 * kill is never ours, save a single one the client knows for the bot's: `surelyOwn`, ./loot.ts), `owned` the ones that
 * first showed up beside a fight, `sites` the places the bot's kills happened, and `engaged` the NPC the bot is fighting now (its drops, or arrows, land on its tile).
 */
export interface Site {
    x: number;
    z: number;
    radius: number;
    tick: number;
}
/** The last NPC the bot was fighting that died (or left view), for `takeDrop`. */
export interface KillSite extends Omit<Site, 'tick'> {
    index: number;
    name: string;
    tick: number;
}

export interface GroundWatch {
    lastKill: KillSite | null;
    /** Item key to the tick it was last in view. */
    seen: Map<string, number>;
    /** Item key to the stack size and the number of ground entries it had when it became ours. */
    owned: Map<string, { count: number; entries: number }>;
    sites: Site[];
    /** `castTick`: struck by a spell then, which leaves the bot out of combat while it flies (`noteCast`). */
    engaged: { index: number; name: string; x: number; z: number; radius: number; castTick?: number } | null;
    /** Ranged ammo carried plus worn at the last look, or null before the first: what a pile may have grown by is what was fired since. */
    ammo: number | null;
    /** Arrows fired and not yet seen landing, by the tick of the look that saw them leave the quiver (oldest first). */
    shots: { tick: number; count: number }[];
    /** Owned item keys seen while another player was in view: a pile of them that grows is no longer ours. */
    tainted: Set<string>;
}
export const newGroundWatch = (): GroundWatch => ({
    lastKill: null,
    seen: new Map(),
    owned: new Map(),
    sites: [],
    engaged: null,
    ammo: null,
    shots: [],
    tainted: new Set(),
});
export type Ctx = TaskContext<CombatParams, CombatMemory>;
/** The weapon the run fights with, by name; undefined: whatever is worn. */
export const weaponOf = ({ params: { weapon }, memory }: Ctx): string | undefined =>
    typeof weapon === 'string' ? weapon : memory.weapon;
export type CombatStep = Step<CombatParams, CombatMemory>;
