// The end-of-run safety step: a run that ends with the bot under attack or poisoned (any status, `done` included: a
// plan that reaches its time limit mid-fight) must not leave it defenceless. Nothing runs once the process exits, so the
// low-HP and death guards stop with it and a fight the run left open goes on unwatched.
//
// It runs from run-task.ts after the plan or task has its result, under no guards and no stops, bounded by
// EPILOGUE_TICKS (a done route leg that has a next one, and the first SIGTERM or SIGHUP, get SIGNAL_EPILOGUE_TICKS),
// plus a logout wait past it when the bot is to be left, and only adds an `epilogue` to the RESULT: the run's status
// and reason are the run's own.
// Players that attack come first (lib/player-guard.ts): it gets away from them before anything below is weighed.
// Every pass while it is hit, the protection prayer against what hits it goes on (protectionAgainst), off again once safe.
// In order, each pass: eat while HP is under the eat line and food is held; when nothing is attacking any more,
// wait out the hit-recency window (RECENT_HIT_TICKS without a hit is what makes it `safe`) with no flee or teleport;
// teleport (a standard-spellbook town teleport the bot can cast) when HP is low with no food, or when walking away
// has not ended the fight and HP has fallen meaningfully; hold and defend when the only foe is the bot's own fight
// and HP is fine; otherwise walk away from the attacker (a few legs, ended early once HP falls with the fight still
// on; a foe that follows is then fought where the bot stands, unless the bank walk below applies), toward the last
// place the bot stood out of combat when that lies away from the fight, else directly away, never deeper into the
// Wilderness. With auto-retaliate off the bot would not defend itself where it stands, so it teleports at once when it can and otherwise keeps
// walking. A leg is walked only where the ground pathfinder has a route (a way it has none to costs no tick and is
// not asked again; where its route stops short is run to instead), and breaks off when an eat is due.
// With the ways off spent and still hit (or low on HP), it walks for the
// nearest bank, ladders and all: somewhere the attacker is left behind, never deeper into the Wilderness. It eats below
// the run's own eat line (`eatBelow`) as well as the shared one, and a run with a full budget goes on past it while
// still hit with food held, for as long again (`overtimeTicks`). It never attacks, picks nothing up, and does
// nothing at all when the bot is neither under attack nor poisoned, nor (with `leave`) standing where it may be
// attacked. A death earlier in the run (runStartTick) ends it `died` at once, the state shown being a respawn, unless a
// bot to be left is in danger again.
//
// A poisoned bot (lib/poison.ts) is not safe once nothing attacks it: the poison goes on taking HP with nothing
// watching. So a run that ends poisoned gets the epilogue too, whatever its HP and food. It drinks a held antipoison
// and eats while HP is low. With neither food nor antipoison it walks to a bank within BANK_REACH (teleporting toward
// one when there is none in reach) for both; if something still attacks such a bot it teleports at once. Ends
// `poisoned` when it is still poisoned, food held or not.
//
// Where nothing is to take over (`leave`: run-task.ts gives it for every end but a route leg with a next one), being out
// of combat is not enough. A spot within reach of a monster that attacks on sight, near where one attacked during the
// run, or in the Wilderness (lib/exposure.ts) is not one to leave a bot in: the epilogue logs it out instead, which no
// monster can follow. It holds no fight there, not even the bot's own. The server refuses a logout for
// LOGOUT_COMBAT_TICKS after a hit, so it first gets clear (walking on, past the leg cap, or teleporting when it cannot
// shake the fight), eating as above, and presses the button again until the client is gone; a bot that got clear
// shortly before the budget ran out is waited on past it. A bot logged out needs its client started again before the
// next run.
import { type BotWorldState, PRAYER_LEVELS } from '../../sdk/types';
import type { ActionContext } from '../actions/context';
import { dismiss } from '../actions/dismiss';
import { closeBank, deposit, withBank, withdraw } from '../actions/bank';
import { EAT_ATTEMPT_TICKS, eat } from '../actions/eat';
import { collisionPaths, type Pathfinder } from '../actions/paths';
import { prayerActive, prayerIndex, PRAYERS, PROTECT_STYLE, setPrayer } from '../actions/prayer';
import { RETALIATE_TRIES, setAutoRetaliate } from '../actions/retaliate';
import { closeShop } from '../actions/shop';
import {
    CAST_CLICKS,
    castWhenFree,
    LAW_RUNE,
    missingRunes,
    TELEPORT_WAIT_TICKS,
    TELEPORTS,
    type TeleportName,
    type TeleportResult,
} from '../actions/teleport';
import { walkTo } from '../actions/walk';
import { type Driver, interpret } from '../core/interpret';
import { log, type Op, send, ticks, wait } from '../core/op';
import {
    attackers,
    diedSince,
    facingPlayer,
    findFood,
    isAttacked,
    isFood,
    lowForAttackers,
    onlyOwnFight,
    ownFight,
    recentHitters,
    recentlyHit,
} from './interrupts';
import { type HitStyle, npcAttack } from './combat-data';
import { UNDERGROUND_Z } from './connectors';
import { nearestBank } from './banks';
import { type Attack, attackWatch } from './exposure';
import { getAway, playerAttack, playerStyles } from './player-guard';
import {
    FRESH_HIT_TICKS,
    isPoisoned,
    POISON_HIT_SLACK_TICKS,
    POISON_HIT_TICKS,
    poisonedAt,
    poisonOnly,
    poisonPin,
    withoutLoginPoison,
} from './poison';
import { entersShunned, isShunned } from './shunned';
import type { TaskResult } from './task';
import { settleCombatFlags } from './combat-flag';
import { clientSince } from './client-clock';
import { chebyshev, countItems, errMessage, findSkill, INVENTORY_SLOTS, TICK_MS } from './util';
import { wayPrayerAt } from './way';
import type { WalkWorld } from './walk-graph';
import { facesListedPlayer, facingFoes, hpBelow, isLowHp } from './threat';
import { standsInWilderness, wildernessLevel } from './wilderness';

/**
 * The whole epilogue's budget: 60 s of game time (a run that did not finish, or any run whose bot is to be left). A
 * logout may be waited for past it (LOGOUT_OVERTIME_TICKS), and a bot still hit with food held gets it again.
 */
export const EPILOGUE_TICKS = Math.ceil(60_000 / TICK_MS);
/** The budget when the process is being killed (SIGTERM, SIGHUP) and for a done route leg with a next one: 20 s. */
export const SIGNAL_EPILOGUE_TICKS = Math.ceil(20_000 / TICK_MS);
/** The logout tab's button (server/content/pack/interface.pack `logout:try_logout`). */
export const LOGOUT_COMPONENT = 2458;
/** Ticks after a hit in which the server refuses a logout (`p_preventlogout(.., 16)`), and one for the state's lag. */
export const LOGOUT_COMBAT_TICKS = 17;
/** Ticks a pressed logout button is given to take the bot out before it is pressed again. */
export const LOGOUT_WAIT_TICKS = 5;
/** Ticks past the budget a bot to be left is waited on to log out: the last hit's refusal, then the press. */
const LOGOUT_OVERTIME_TICKS = LOGOUT_COMBAT_TICKS + LOGOUT_WAIT_TICKS;
/**
 * Ticks past the budget before the interpreter cancels whatever op is running: the logout overtime, and an op that
 * began inside the budget.
 */
export const EPILOGUE_GRACE_TICKS = LOGOUT_OVERTIME_TICKS + 4;
/** An NPC facing a player farther than this (tiles) is taken as someone else's fight, not a ranged attacker. */
export const RANGED_REACH = 10;
/** Tiles to run from the attacker when walking directly away. */
export const FLEE_DISTANCE = 14;
/** Ticks one walk leg may take; HP and the fight are re-read between legs. */
export const FLEE_LEG_TICKS = 10;
/** The most destinations fleeDestinations offers: the safe spot and five directions. */
const FLEE_WAYS = 6;
/** Ticks after a cast was broken off in which its law rune may still be seen to go. */
const RUNE_LAG_TICKS = 3;
/** Walk legs per epilogue before it stands its ground. */
export const MAX_FLEE_LEGS = 6;
/** Eats that showed no effect before it gives up eating. */
export const MAX_EPILOGUE_EATS = 12;
/**
 * Ticks a prayer click is given to show before the state is read as what it made of the prayer, or the click is sent again: it is
 * a toggle, and one more undoes one that is only late.
 */
export const PRAYER_LAND_TICKS = 3;
/** A remembered safe spot closer than this (tiles) is no place to run to. */
export const MIN_SAFE_SPOT_DISTANCE = 6;
/** A remembered safe spot farther than this (tiles) is stale: the directional flee is used instead. */
export const MAX_SAFE_SPOT_DISTANCE = FLEE_DISTANCE * 2;
/** HP lost since a walk leg began, as a fraction of max HP, that counts as the fight following (a teleport). */
export const LOSING_FRACTION = 0.15;
/** Ticks one walk leg toward the exit (the nearest bank) may take: its route is planned across floors. */
export const EXIT_LEG_TICKS = 30;
/** Walk tolerance at a flee destination. */
const FLEE_TOLERANCE = 2;
const PROTECT: Readonly<Record<HitStyle, string>> = PROTECT_STYLE;
/** The town teleports tried, in order: no quest needed. */
const ESCAPE_SPELLS: readonly TeleportName[] = ['lumbridge', 'varrock', 'falador', 'camelot'];
/** The server refuses a teleport above this Wilderness level. */
const MAX_TELEPORT_WILDERNESS_LEVEL = 20;
/** A bank at most this far (tiles) is walked to for a poisoned bot with no food. */
export const BANK_REACH = 60;
/** Food withdrawn at that bank, by name, best first. */
const RECOVERY_FOODS = [
    'Shark',
    'Sea turtle',
    'Manta ray',
    'Swordfish',
    'Lobster',
    'Bass',
    'Tuna',
    'Salmon',
    'Trout',
    'Pike',
    'Cake',
    'Bread',
    'Cooked meat',
    'Cooked chicken',
    'Herring',
    'Sardine',
    'Shrimps',
    'Kebab',
];
export const RECOVERY_FOOD_COUNT = 5;
/** Antipoison and superantipoison doses, as the bank and pack name them. */
const ANTIPOISON = /antipoison/i;
/** The teleports tried for a poisoned bot with no food: first the ones that land near a bank on the ground floor. */
export const RECOVERY_SPELLS: readonly TeleportName[] = ['falador', 'varrock', 'camelot', 'lumbridge'];
/** A result whose reason says the client is gone: nothing to act through. */
const CLIENT_GONE = /client stopped publishing|the SDK disconnected|no world state from client/i;

type Point = { x: number; z: number };
export type SafeSpot = Point & { level: number };

/**
 * Why the epilogue stopped, one of:
 * - `safe`: not under attack at the last state read (not fighting, and no hit for RECENT_HIT_TICKS). A chaser outside
 *   attack reach that has not hit yet counts, so `safe` is not proof the chase is over. The epilogue also runs for
 *   `stopped` runs (an `--until` stop mid-fight), holding or defending up to its budget, deliberately. It cannot set
 *   auto-retaliate (no op for it). Ranged or fire attackers (Elvarg's dragonfire) are not solved by walking:
 *   eating or teleporting is the defence. With `leave` it also means nothing near says the bot may be attacked there;
 * - `logged out`: the bot was logged out, so it is safe and its client must be started again;
 * - `exposed`: out of combat in a spot it may be attacked in (lib/exposure.ts), and no logout took;
 * - `timeout`: still under attack when the budget (EPILOGUE_TICKS and its overtime, or SIGNAL_EPILOGUE_TICKS) ran out;
 * - `poisoned`: not under attack, but still poisoned: no antipoison drunk (see the file comment);
 * - `died`: the bot died during it, or earlier in the run (the respawn clears combat, so this is not `safe`);
 * - `no player in state`: the client published no player;
 * - `out of time`: the interpreter cancelled it past the budget, its overtime and EPILOGUE_GRACE_TICKS;
 * - `cut short`: it was aborted by something else (the reason is in `cutShort`).
 */
export type EpilogueEnd =
    | 'safe'
    | 'logged out'
    | 'exposed'
    | 'poisoned'
    | 'timeout'
    | 'died'
    | 'no player in state'
    | 'out of time'
    | 'cut short';

/** Given when nothing takes the bot over once the epilogue ends. */
export interface Leave {
    /** Why the bot cannot be left standing as the state shows it (lib/exposure.ts exposedBy); null when it can. */
    exposed(s: BotWorldState): string | null;
    /** Called at the first press of the logout button: from here the client may vanish. */
    loggingOut?(): void;
    /** Whether the client has left the game, when the state no longer says (the lite client just stops). */
    gone?(): boolean;
    /** The run holds its dialog open for a next one (`TaskResult.holdsDialog`): left so while the bot is left alone. */
    holdsDialog?: boolean;
}

/** Ticks a held dialog is watched for a hit before it is left open: longer than an NPC's slowest swing. */
export const HELD_DIALOG_WATCH_TICKS = 8;

/**
 * Whether the held dialog may be left as it is: still open after HELD_DIALOG_WATCH_TICKS with no new hit, no poison and
 * nothing that would attack the bot there. The fight that opened it still reads as one (Sir Mordred faces the bot and
 * the combat timer runs), and every eat, walk or click would close it.
 */
function* leftAlone(ctx: ActionContext, leave: Leave, poisonSeen: number | null): Op<boolean> {
    const hitAt = ctx.state().player?.combat.lastDamageTick;
    const troubled = (s: BotWorldState) =>
        !s.dialog.isOpen ||
        s.player?.combat.lastDamageTick !== hitAt ||
        isPoisoned(s, poisonSeen) ||
        !!leave.exposed(s);
    return !troubled((yield* wait('held dialog', troubled, HELD_DIALOG_WATCH_TICKS)).state);
}

export interface Epilogue {
    /**
     * What it did, in order: `ate`, `walked`, `teleported <town>`, `drank antipoison`, `deposited <item>`,
     * `withdrew <item>`, repeats as `ate x2`; `retaliate off` once when auto-retaliate was off while the bot was under
     * attack. Empty when nothing worked.
     */
    actions: string[];
    ended: EpilogueEnd;
    /** Free text for `ended: 'cut short'`; absent otherwise. */
    cutShort?: string;
    hpBefore: number | null;
    hpAfter: number | null;
    maxHp: number | null;
    inCombat: boolean | null;
    ticks: number;
}

/** What the generator has done so far, shared with its caller so a cut-short result keeps it. */
export interface EpilogueProgress {
    actions: string[];
    hpBefore: number | null;
}

/** Under attack: something hits the bot or it fights something. The epilogue works only on this. */
export const endangered = (s: BotWorldState): boolean => isAttacked(s) || ownFight(s);

/**
 * Whether a result is one the epilogue follows: any run, `done` included, unless the client is gone. The epilogue
 * itself does nothing when the bot is neither under attack nor poisoned (nor, when `leaving`, exposed), so a done run
 * out of combat in a safe spot is untouched. Nor
 * does it follow a run that holds its dialog (`holdsDialog`), even under attack: every eat, walk or click would close
 * or answer the dialog the task chose to stop on, and the next phase is the one that answers it. The cost: a bot still
 * under attack or poisoned gets no help after the hold; the engine holds only above its HP floor, checked once at the
 * run's end. A bot with nothing to take it over (`leaving`) is looked after even so: safety outranks the dialog, and in a
 * safe spot the epilogue touches nothing, and it leaves the dialog open while nothing hits the bot (`Leave.holdsDialog`).
 */
export const needsEpilogue = (r: Pick<TaskResult, 'status' | 'reason' | 'holdsDialog'>, leaving = false): boolean =>
    (leaving || !r.holdsDialog) && !CLIENT_GONE.test(r.reason);

const tileOf = (n: BotWorldState['nearbyNpcs'][number]): Point => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });

/**
 * The NPC to run from: the nearest of those hitting the bot, else (after a recent hit) the nearest facing a player
 * within RANGED_REACH (of a poisoned bot, only one of facingFoes), else the one the bot fights. The ranged guess is a heuristic: the client does not publish
 * whom an NPC faces, so a far NPC fighting someone else beside the bot is indistinguishable from a ranged attacker.
 */
function foeOf(s: BotWorldState): Point | null {
    const hitting = attackers(s).sort((a, b) => a.distance - b.distance)[0];
    if (hitting) return tileOf(hitting);
    // A ranged or magic attacker faces the bot from beyond melee reach.
    const shooting = recentlyHit(s)
        ? (poisonedAt(s) === null ? facingPlayer(s) : facingFoes(s))
              .filter(n => n.distance <= RANGED_REACH)
              .sort((a, b) => a.distance - b.distance)[0]
        : undefined;
    if (shooting) return tileOf(shooting);
    const c = s.player?.combat;
    const own = c?.targetType === 'npc' ? s.nearbyNpcs.find(n => n.index === c.targetIndex) : undefined;
    return own ? tileOf(own) : null;
}

/** The nearest NPC that could be attacked: what to get away from in an exposed spot when none shows itself a foe. */
function nearestAttackable(s: BotWorldState): Point | null {
    const npc = s.nearbyNpcs.filter(n => n.options.includes('Attack')).sort((a, b) => a.distance - b.distance)[0];
    return npc ? tileOf(npc) : null;
}

/**
 * Where to run, best first: the remembered safe spot when it lies away from the foe, then the tile
 * FLEE_DISTANCE directly away from it, then that direction turned by 45, -45, 90 and -90 degrees (a wall or
 * a dead end on the straight line). With no foe in view only the safe spot.
 */
export function fleeDestinations(s: BotWorldState, safe: SafeSpot | null, foe: Point | null = foeOf(s)): Point[] {
    const p = s.player;
    if (!p) return [];
    const here = { x: p.worldX, z: p.worldZ };
    const out: Point[] = [];
    // Never deeper into the Wilderness (walk treats a destination as "tame" only from outside it): outside, drop
    // destinations inside; inside, keep only those with a lower level.
    const hereWild = wildernessLevel(p.level, here.x, here.z);
    const allowed = (d: Point) => {
        const w = wildernessLevel(p.level, d.x, d.z);
        // Nor among worse monsters than the ones it gets away from.
        if (isShunned(p.level, d) && !isShunned(p.level, here)) return false;
        return hereWild === 0 ? w === 0 : w < hereWild;
    };
    const awayX = foe ? here.x - foe.x : 0;
    const awayZ = foe ? here.z - foe.z : 0;
    const safeDistance = safe ? chebyshev(here, safe) : 0;
    if (
        safe &&
        safe.level === p.level &&
        safeDistance >= MIN_SAFE_SPOT_DISTANCE &&
        safeDistance <= MAX_SAFE_SPOT_DISTANCE
    ) {
        // Running to it must not run past the foe.
        const dot = (safe.x - here.x) * awayX + (safe.z - here.z) * awayZ;
        if ((!foe || dot > 0) && allowed(safe)) out.push({ x: safe.x, z: safe.z });
    }
    if (!foe) return out;
    // Standing on the foe's tile: any direction is away.
    const len = Math.hypot(awayX, awayZ);
    const dir = len === 0 ? { x: 1, z: 0 } : { x: awayX / len, z: awayZ / len };
    for (const turn of [0, 45, -45, 90, -90]) {
        const a = (turn * Math.PI) / 180;
        const x = dir.x * Math.cos(a) - dir.z * Math.sin(a);
        const z = dir.x * Math.sin(a) + dir.z * Math.cos(a);
        const d = { x: Math.round(here.x + x * FLEE_DISTANCE), z: Math.round(here.z + z * FLEE_DISTANCE) };
        if (allowed(d)) out.push(d);
    }
    return out;
}

/** The NPCs that may be hitting the bot: those of its recent hits, then those facing it, ranged reach included. */
export function threats(s: BotWorldState): BotWorldState['nearbyNpcs'] {
    // One that faces another listed player is that player's fight, unless it has hit this bot.
    const facing = facingPlayer(s).filter(n => n.distance <= RANGED_REACH && !facesListedPlayer(s, n));
    return [...recentHitters(s), ...facing];
}

/** The styles of the players that attack, then those (lib/combat-data.ts npcAttack) of the `threats`, in their order. */
const threatStyles = (s: BotWorldState): HitStyle[] => [
    ...playerStyles(s),
    ...threats(s).flatMap(n => {
        const all = npcAttack(n.name).styles;
        // An NPC with both hits in melee only beside the bot.
        return (n.distance > 1 ? all.find(x => x !== 'melee') : undefined) ?? all[0] ?? [];
    }),
];

/** Something hits the bot in ranged or magic: standing or a short walk ends no such fight. */
export const shotAt = (s: BotWorldState): boolean => threatStyles(s).some(style => style !== 'melee');

/** All that may be hitting the bot is known, and hits in a way no protection prayer stops (an aberrant specter). */
export const unstoppable = (s: BotWorldState): boolean => {
    const all = threats(s).map(n => npcAttack(n.name));
    return playerStyles(s).length === 0 && all.length > 0 && all.every(how => how.known && how.styles.length === 0);
};

/** The protection prayers (their indices) that stop any of what may be hitting the bot; none with no attacker to read. */
export function protectionsAgainst(s: BotWorldState): number[] {
    return threatStyles(s).map(style => prayerIndex(PROTECT[style])!);
}

/**
 * The protection prayer (its index) against what is hitting the bot: the styles of the
 * NPC of each recent hit and of those facing it, a ranged or magic one first (walking does not stop those, and a hit's
 * NPC is only the one the bot faced). In a dangerous stretch (lib/way.ts) its prayer, whatever hits. Null with no attacker
 * to read, or a prayer the bot cannot turn on.
 */
export function protectionAgainst(s: BotWorldState): number | null {
    const way = wayPrayerAt(s);
    if (way !== null) return way;
    const styles = threatStyles(s);
    const style = playerStyles(s)[0] ?? styles.find(x => x !== 'melee') ?? styles[0];
    const index = style && prayerIndex(PROTECT[style]);
    if (index === undefined) return null;
    const { prayerPoints, prayerLevel } = s.prayers;
    return prayerPoints > 0 && prayerLevel >= (PRAYER_LEVELS[index] ?? 1) ? index : null;
}

const antidoteIn = (s: BotWorldState) => s.inventory.find(i => ANTIPOISON.test(i.name));

/** The first escape teleport the bot can cast now (level, runes, outside Wilderness level 21+), if any. */
export function escapeSpell(s: BotWorldState, spells: readonly TeleportName[] = ESCAPE_SPELLS): TeleportName | null {
    const p = s.player;
    if (!p || wildernessLevel(p.level, p.worldX, p.worldZ) > MAX_TELEPORT_WILDERNESS_LEVEL) return null;
    const magic = findSkill(s, 'Magic');
    if (!magic) return null;
    return (
        spells.find(name => magic.level >= TELEPORTS[name].level && missingRunes(s, TELEPORTS[name]).length === 0) ??
        null
    );
}

/** `ate, ate, walked, walked` -> `ate x2, walked x2`. */
function collapse(actions: string[]): string[] {
    const out: string[] = [];
    let n = 0;
    for (let i = 0; i < actions.length; i++) {
        n++;
        if (actions[i + 1] !== actions[i]) {
            out.push(n > 1 ? `${actions[i]} x${n}` : actions[i]!);
            n = 0;
        }
    }
    return out;
}

/** The server's refusal of the logout button (server/content login_logout/logout.rs2). */
const LOGOUT_REFUSED = /can't log out until 10 seconds after the end of combat/i;

/**
 * The tick of the last blow the server holds a logout for, -1 for none seen: the last hit, or the last refused press (a
 * splashed spell refuses it and leaves no hit).
 */
const lastBlow = (s: BotWorldState): number =>
    Math.max(
        s.player?.combat.lastDamageTick ?? -1,
        ...s.gameMessages.filter(m => m.type === 0 && m.tick <= s.tick && LOGOUT_REFUSED.test(m.text)).map(m => m.tick),
    );

/** Whether the server would take a logout: no blow lately, whatever the client's combat flag still says. */
const quiet = (s: BotWorldState): boolean => {
    const at = lastBlow(s);
    return at < 0 || s.tick - at >= LOGOUT_COMBAT_TICKS;
};

/**
 * The epilogue as an op; `safe` is where the bot last stood out of combat. Null when the bot is neither under attack
 * nor poisoned, nor (with `leave`) exposed (nothing was done), and when a held dialog (`leave.holdsDialog`) is left
 * open because nothing hits the bot over HELD_DIALOG_WATCH_TICKS, whatever the fight flag says. Bounded by `budgetTicks`
 * (and `more.overtimeTicks`) from the first state: an eat or
 * a cast may finish a few ticks past it, and a logout is waited for past it (LOGOUT_OVERTIME_TICKS).
 * `progress` is filled as it goes, for a caller that cuts it short.
 */
export function* epilogue(
    ctx: ActionContext,
    safe: SafeSpot | null = null,
    progress: EpilogueProgress = { actions: [], hpBefore: null },
    budgetTicks: number = EPILOGUE_TICKS,
    runStartTick?: number,
    poisonSeen: number | null = null,
    leave?: Leave,
    /**
     * `disengage`: it stands and fights only until it has been below the eat line, or an attacker has outlevelled it;
     * from then on it keeps walking, past the leg cap.
     */
    cautiousHold = false,
    more: {
        /** The run's own eat line, a fraction of max HP: eaten at below it too while the bot is hit. */
        eatBelow?: number;
        /** Ticks past the budget it goes on while still hit with food held. */
        overtimeTicks?: number;
        /** `disengage`: protection prayers its run was handed on, to switch off as its own. */
        prayed?: readonly string[];
        /** `disengage`: the prayers a click of the run before may still switch on, and its tick. */
        landing?: readonly { name: string; at: number }[];
    } = {},
): Op<Epilogue | null> {
    const first = ctx.state();
    if (!first.player || !first.inGame) return null;
    const startTick = first.tick;
    const exposed = (s: BotWorldState) => leave?.exposed(s) ?? null;
    // The bot died during the run (the death guard ended it): what the state shows now is the respawn, whose combat
    // flag and full HP say nothing about a fight. Nothing to defend.
    // A bot that went back into danger since is looked after all the same; the tick after the death it cannot have, but
    // still shows the fatal fight's flag.
    if (
        runStartTick !== undefined &&
        diedSince(first, runStartTick) &&
        (diedSince(first, startTick - 1) || !(leave && (exposed(first) || endangered(first))))
    ) {
        return {
            actions: [],
            ended: 'died',
            hpBefore: first.player.hp,
            hpAfter: first.player.hp,
            maxHp: first.player.maxHp,
            inCombat: first.player.combat.inCombat,
            ticks: 0,
        };
    }
    if (leave?.holdsDialog && (yield* leftAlone(ctx, leave, poisonSeen))) {
        yield* log('epilogue: skipped: nothing hits the bot, so the dialog held for the next phase is left open');
        return null;
    }
    // The held-dialog watch takes ticks: a hit or a hunter may have arrived during it.
    const now = ctx.state();
    if (!now.player || !now.inGame) return null;
    const attack = playerAttack(ctx);
    for (const c of more.landing ?? []) if (c.at <= now.tick) attack.clicked(c.at);
    if (!endangered(now) && !isPoisoned(now, poisonSeen) && !exposed(now) && !attack.on(now)) return null;
    // Set once an antipoison is drunk here, whatever the messages show yet.
    let cured = false;
    const poisoned = (s: BotWorldState) => !cured && isPoisoned(s, poisonSeen);
    // Poisoned with nothing to eat and no cure: only a bank helps.
    const stranded = (s: BotWorldState) => poisoned(s) && !findFood(s) && !antidoteIn(s);
    const deadline = startTick + budgetTicks;
    const actions = progress.actions;
    const hpBefore = now.player.hp;
    progress.hpBefore = hpBefore;
    const destinations = fleeDestinations(now, safe);
    let destination = 0;
    // Ways past the planned ones found closed: the next fresh one is tried.
    let detour = 0;
    let legs = 0;
    let eats = 0;
    let teleported = false;
    /** The law runes before the first cast: fewer later on means it was taken after all. */
    let lawsAtCast: number | null = null;
    /** The tick a cast was broken off to eat. */
    let castCutAt = -Infinity;
    let held = false;
    let stalled = false;
    let noted = false;
    let hpMark = hpBefore;
    let shy = false;
    let ended: EpilogueEnd = 'timeout';
    const trouble = endangered(now) ? 'under attack' : isPoisoned(now, poisonSeen) ? 'poisoned' : exposed(now);
    yield* log(`epilogue: bot ${trouble} at the end of the run (hp ${hpBefore}/${now.player.maxHp}); keeping it alive`);
    const gone = () => !ctx.state().inGame || !!leave?.gone?.();
    // The protection clicks are not waited for: a wait is a tick with no eat.
    let prayerSentAt = -Infinity;
    const prayed = new Set((more.prayed ?? []).flatMap(name => prayerIndex(name) ?? []));
    // In the middle of a plan (`disengage`) a protection that is on is the plan's to keep: put back if ours replaced it.
    const kept = cautiousHold
        ? Object.values(PROTECT).filter(name => {
              const index = prayerIndex(name)!;
              return prayerActive(now, index) && !prayed.has(index);
          })
        : [];
    /** A click of the run before may still switch prayer `index` on: another would switch it off again. */
    const landing = (s: BotWorldState, index: number) =>
        (more.landing ?? []).some(
            c => prayerIndex(c.name) === index && s.tick >= c.at && s.tick - c.at < PRAYER_LAND_TICKS,
        );
    /** The protection to click now, null when none is due. Poison's hits are no attack to pray against. */
    const protectDue = (s: BotWorldState): number | null => {
        if (!endangered(s) && !(recentlyHit(s) && !poisonOnly(s))) return null;
        const index = protectionAgainst(s);
        if (index === null || prayerActive(s, index) || s.tick - prayerSentAt < PRAYER_LAND_TICKS) return null;
        return landing(s, index) || ctx.prayerClicked?.(index) ? null : index;
    };
    const protect = function* (): Op<void> {
        const s = ctx.state();
        // One the run left on is turned off once safe too, but not the plan's.
        const wanted = endangered(s) ? protectionAgainst(s) : null;
        if (!cautiousHold && wanted !== null && prayerActive(s, wanted)) prayed.add(wanted);
        const index = protectDue(s);
        if (index === null) return;
        prayerSentAt = s.tick;
        attack.clicked(s.tick);
        if (!prayed.has(index)) yield* log(`epilogue: praying ${PRAYERS[index]}`);
        prayed.add(index);
        yield* send({ type: 'togglePrayer', prayerIndex: index, reason: `${PRAYERS[index]} on` });
    };
    const paths = ctx.pathfinder ?? collisionPaths;
    // Ways the ground pathfinder has no route to, by tile: asked once, never walked.
    const closed = new Set<string>();
    /**
     * The tile to walk for `goal`: itself when the route reaches it, else where the route stops short, if that is still a
     * way off and farther from the foe; null for neither, and for a route that enters shunned ground: there wait worse
     * monsters than the ones it gets away from, and with a tile among them for its destination no walk goes round. It takes
     * no tick.
     */
    const wayTo = (goal: Point): Point | null => {
        const s = ctx.state();
        const p = s.player;
        const key = `${goal.x},${goal.z}`;
        if (!p || closed.has(key)) return null;
        const here = { x: p.worldX, z: p.worldZ };
        const route = paths.findPath({ ...here, level: p.level }, goal, []);
        const open = route.success && !entersShunned(p.level, here, route.waypoints);
        const end = open ? route.waypoints.at(-1) : undefined;
        if (end && chebyshev(end, goal) <= FLEE_TOLERANCE) return goal;
        closed.add(key);
        const foe = foeOf(s);
        const short =
            end &&
            chebyshev(here, end) >= MIN_SAFE_SPOT_DISTANCE &&
            (!foe || chebyshev(end, foe) > chebyshev(here, foe));
        return short ? { x: end.x, z: end.z } : null;
    };
    // The run's own eat line only says when to eat: teleports, holding and leaving go by the shared one.
    const low = (s: BotWorldState) =>
        lowForAttackers(s) ||
        (more.eatBelow !== undefined && hpBelow(s, more.eatBelow) && (endangered(s) || recentlyHit(s)));
    const eatDue = (s: BotWorldState) => eats < MAX_EPILOGUE_EATS && low(s) && !!findFood(s);
    /** A walk leg breaks off for an eat or a change of prayer. */
    const legCut = (s: BotWorldState) => eatDue(s) || protectDue(s) !== null;
    // The way to the exit, until a walk there is refused. Only once something has shown itself to get away from.
    let exitClosed = false;
    let exiting = false;
    let seenFoe = false;
    const drink = function* (): Op<void> {
        const item = antidoteIn(ctx.state());
        if (!item || diedSince(ctx.state(), startTick)) return;
        const r = yield* eat(ctx, item, Math.min(EAT_ATTEMPT_TICKS, Math.max(1, deadline - ctx.state().tick)));
        if (!r.ok) return void (yield* log(`epilogue: ${r.message}`));
        cured = true;
        actions.push('drank antipoison');
    };
    let retaliateClicks = 0;
    let pressed = false;
    /** Presses the logout button; true once the bot is out. */
    const logOut = function* (): Op<boolean> {
        if (!pressed) {
            pressed = true;
            yield* log(`epilogue: logging out: ${exposed(ctx.state()) ?? 'still not safe'}`);
            // The next login does not say it is poisoned: cure it first when the pack can.
            if (poisoned(ctx.state())) yield* drink();
            if (poisoned(ctx.state())) actions.push('left poisoned');
            actions.push('logout');
            leave?.loggingOut?.();
        }
        yield* send({ type: 'clickComponent', componentId: LOGOUT_COMPONENT, reason: 'log out' });
        yield* wait('logged out', s => !s.inGame, LOGOUT_WAIT_TICKS);
        return gone();
    };
    // A bank or shop left open (a kill mid-banking) hides the inventory: the server drops the eat and the walk
    // under it. Close it first (dismiss leaves both alone).
    if (now.bank.isOpen) yield* closeBank(ctx);
    if (ctx.state().shop.isOpen) yield* closeShop(ctx);
    // A dialog swallows the eat and the walk; if it will not clear, the passes below meet that.
    const cleared = yield* dismiss(ctx);
    if (!cleared.ok && cleared.reason === 'choice') yield* log(`epilogue: ${cleared.message}; proceeding`);

    for (;;) {
        const s = ctx.state();
        const p = s.player;
        if (!p) {
            ended = 'no player in state';
            break;
        }
        // Dying clears combat: without this it would read as safe.
        if (diedSince(s, startTick)) {
            ended = 'died';
            break;
        }
        if (attack.on(s)) {
            const spare = deadline + (more.overtimeTicks ?? 0) - s.tick;
            if (spare <= 0) break;
            const hp = p.hp;
            const how = yield* getAway(ctx, spare);
            for (const name of attack.leftOn(ctx.state())) prayed.add(prayerIndex(name)!);
            prayerSentAt = Math.max(prayerSentAt, attack.clickedAt);
            actions.push(`got away from ${attack.who()} (${how}, hp ${hp} to ${ctx.state().player?.hp})`);
            continue;
        }
        // Out of combat is not safe while hits still land (a ranged attacker out of reach): wait for RECENT_HIT_TICKS
        // without one.
        const unsafe = exposed(s);
        // Not when the logout button is about to be pressed: it goes first.
        if (!(unsafe && quiet(s))) yield* protect();
        if (!endangered(s) && !recentlyHit(s) && !unsafe) {
            ended = 'safe';
            break;
        }
        // Never on in the Wilderness: hitting a player back counts against an Iron Man (interrupts.ts playerFightGuard).
        if (s.autoRetaliateEnabled && standsInWilderness(s) && retaliateClicks++ < RETALIATE_TRIES) {
            yield* setAutoRetaliate(false);
            continue;
        }
        // Past the budget only while still hit with food to eat: it never gives up with food uneaten. One that got clear
        // there waits out the hit-recency window, to end `safe`.
        const over = s.tick - deadline;
        if (over >= 0 && !(over < (more.overtimeTicks ?? 0) && (endangered(s) ? findFood(s) : recentlyHit(s)))) break;
        const left = over < 0 ? -over : EXIT_LEG_TICKS;
        const lowHp = lowForAttackers(s);
        const food = findFood(s);
        // Sticky: a leg away drops the attacker from reach, and its target may stay published a while.
        shy ||= cautiousHold && (lowHp || attackers(s).some(n => n.combatLevel > p.combatLevel));

        if (low(s) && food && eats < MAX_EPILOGUE_EATS) {
            const r = yield* eat(ctx, food, Math.min(EAT_ATTEMPT_TICKS, left));
            if (r.ok) actions.push('ate');
            else eats++;
            // The eat's HP is not a fall or a rise of the fight's making.
            hpMark = ctx.state().player?.hp ?? hpMark;
            continue;
        }
        if (unsafe && quiet(s)) {
            if (yield* logOut()) {
                ended = 'logged out';
                break;
            }
            continue;
        }
        // Nothing attacks any more and only the hit-recency window is left (a won fight, no foe in view): there is
        // nothing to flee or teleport from. An exposed spot is still walked out of: the next monster there would hit.
        const clearing = !endangered(s);
        if (clearing && !unsafe) {
            yield* ticks(1);
            continue;
        }
        // The fight came along a walk leg when HP fell by a real amount, or is under the eat line and still falling.
        const losing = legs > 0 && (hpMark - p.hp >= Math.ceil(p.maxHp * LOSING_FRACTION) || (lowHp && p.hp < hpMark));
        // No fight is worth holding while stranded, whatever HP is left now.
        // Nor in an exposed spot: a fight held there never ends in one the bot can be left in.
        // A bot to be left stops holding while there is still time to walk off and sit out the logout refusal.
        const ownHold =
            !lowHp &&
            !stranded(s) &&
            !unsafe &&
            onlyOwnFight(s) &&
            (!leave || (over < 0 && left > LOGOUT_COMBAT_TICKS + FLEE_LEG_TICKS)) &&
            !shy;
        const target = destinations[destination];
        const atHold = !ownHold && (!target || legs >= MAX_FLEE_LEGS || stalled);
        // With auto-retaliate off the bot would not defend itself where it stands.
        const retaliateOff = s.autoRetaliateEnabled === false;
        teleported ||= lawsAtCast !== null && countItems(s, LAW_RUNE) < lawsAtCast;
        const spell: TeleportName | null =
            !teleported && left >= TELEPORT_WAIT_TICKS
                ? escapeSpell(s, stranded(s) ? RECOVERY_SPELLS : ESCAPE_SPELLS)
                : null;
        if (!clearing && atHold && retaliateOff && !noted) {
            noted = true;
            actions.push('retaliate off');
            yield* log('epilogue: retaliate off, the bot would not defend itself where it stands');
        }
        // A bot to be left cannot stand and defend: a logout needs the hits to stop.
        if (!clearing && spell && ((lowHp && !food) || stranded(s) || losing || (atHold && (retaliateOff || leave)))) {
            // The cast broken off may have been taken: no second one before that would show.
            if (s.tick - castCutAt < RUNE_LAG_TICKS) {
                yield* ticks(1);
                continue;
            }
            // One click may be lost (a random event that is due eats it), and a second try may come too late.
            lawsAtCast = countItems(s, LAW_RUNE);
            const cut = (x: BotWorldState) => eatDue(x) || diedSince(x, startTick);
            const r: TeleportResult = yield* castWhenFree(ctx, TELEPORTS[spell], {
                clicks: castClicks(left),
                stop: cut,
            });
            // Broken off to eat with no rune gone, it is still to be cast, once the runes have been looked at again.
            const spent = countItems(ctx.state(), LAW_RUNE) < lawsAtCast;
            teleported = r.ok || r.reason !== 'no-teleport' || spent || !cut(ctx.state());
            if (!teleported) castCutAt = ctx.state().tick;
            if (r.ok) actions.push(`teleported ${spell}`);
            else yield* log(`epilogue: ${TELEPORTS[spell].name} failed: ${r.message}`);
            continue;
        }
        if (ownHold) {
            // A fight the bot chose and is winning (HP above the eat line): fight on, eating as above.
            if (!held) yield* log('epilogue: fighting its own target with HP fine; holding position');
            held = true;
            yield* ticks(1);
            continue;
        }
        // Still hit and no way off left, or low on HP: make for somewhere it can be left behind.
        const foe = foeOf(s);
        seenFoe ||= foe !== null;
        if (!clearing && (atHold || lowHp) && !exitClosed && seenFoe) {
            const here = { x: p.worldX, z: p.worldZ };
            const bank = nearestBank({ level: p.level, ...here });
            const there = bank && chebyshev(here, bank.stand) <= FLEE_TOLERANCE;
            // Never deeper into the Wilderness: from deep in it the nearest bank is the Mage Arena's, to the north.
            const deeper =
                !!bank && wildernessLevel(p.level, p.worldX, p.worldZ) > 0 && bank.stand.z >= p.worldZ % UNDERGROUND_Z;
            // A low bot with ways left to flee does not walk back past the foe for it.
            const past =
                !!bank &&
                !atHold &&
                !!foe &&
                (bank.stand.x - here.x) * (here.x - foe.x) + (bank.stand.z - here.z) * (here.z - foe.z) < 0;
            if (bank && !there && !deeper && !past) {
                if (!exiting) yield* log(`epilogue: making for the bank at (${bank.stand.x},${bank.stand.z})`);
                exiting = true;
                const w = yield* walkTo(ctx, bank.stand.x, bank.stand.z, FLEE_TOLERANCE, {
                    level: bank.stand.level,
                    maxTicks: Math.min(EXIT_LEG_TICKS, left),
                    reserveTicks: 0,
                    done: x => legCut(x) || (!endangered(x) && !recentlyHit(x)),
                });
                if (w.ok || w.reason === 'timeout') {
                    actions.push('walked');
                    // A leg that ended where it began would spin; one cut to eat or pray acts at once.
                    if (!legCut(ctx.state())) yield* ticks(1);
                } else {
                    exitClosed = true;
                    yield* log(`epilogue: no way out to the bank at (${bank.stand.x},${bank.stand.z}): ${w.message}`);
                }
                continue;
            }
            // A bank that is deeper from here may not be from where the flee gets to.
            if (!bank || there) exitClosed = true;
        }
        let goal = target;
        const onward = clearing || atHold;
        if (onward) {
            if (!clearing && !retaliateOff && !leave && !shy) {
                // The fight follows (a chasing foe) or no way is open: stand and defend (auto-retaliate), eating or
                // teleporting as above, until it ends or the time is up.
                if (!held) yield* log('epilogue: could not shake the attacker; holding position');
                held = true;
                yield* ticks(1);
                continue;
            }
            // Standing still would not do, or must not: keep walking, from where the bot is now, past the leg cap.
            // A shy bot drops the safe spot, which may lie back among the attackers.
            const ways = fleeDestinations(s, shy ? null : safe, foeOf(s) ?? nearestAttackable(s));
            goal = ways[detour % ways.length];
            if (!goal) {
                yield* ticks(1);
                continue;
            }
        }
        if (!goal) continue;
        const way = wayTo(goal);
        if (!way) {
            // No route: the next way, at once. With none left the planned ones are done and it holds where it is.
            if (onward) {
                detour++;
                // Every turn from here closed: a tick before the next look, from a foe that may have moved.
                if (detour % FLEE_WAYS === 0) yield* ticks(1);
            } else destination++;
            continue;
        }
        legs++;
        hpMark = p.hp;
        const w = yield* walkTo(ctx, way.x, way.z, FLEE_TOLERANCE, {
            maxTicks: Math.min(FLEE_LEG_TICKS, left),
            reserveTicks: 0,
            done: legCut,
        });
        if (w.ok || w.reason === 'timeout') {
            actions.push('walked');
            // HP fell and the fight is still on: running does not shake it. A leg cut short has not been run.
            const after = ctx.state();
            // Broken off to eat: that leg is not one of the MAX_FLEE_LEGS. Eats are bounded, so the legs still are.
            if (eatDue(after)) legs--;
            if (!legCut(after) && endangered(after) && (after.player?.hp ?? hpMark) < hpMark) stalled = true;
        } else {
            // This way is closed: the next leg tries the next direction.
            if (onward) detour++;
            else destination++;
            yield* log(`epilogue: could not walk to (${goal.x},${goal.z}): ${w.message}`);
            // A refusal that took no tick must not spin.
            yield* ticks(1);
        }
    }
    // Safe: what it prayed goes off. Still attacked, it stays on, as nothing watches the bot from here.
    const after = ctx.state();
    if (after.inGame && !endangered(after) && !recentlyHit(after)) {
        for (const index of prayed) {
            // In the middle of a plan the walk on through a dangerous stretch needs it: that walk switches it off.
            if (cautiousHold && index === wayPrayerAt(after)) continue;
            const r = yield* setPrayer(ctx, PRAYERS[index]!, false);
            if (!r.ok) yield* log(`epilogue: ${r.message}`);
        }
        for (const name of prayed.size > 0 ? kept : []) {
            const r = yield* setPrayer(ctx, name, true);
            if (!r.ok) yield* log(`epilogue: ${r.message}`);
        }
    }
    if (ended === 'safe' && poisoned(ctx.state())) {
        const hp = () => `hp ${ctx.state().player?.hp}/${ctx.state().player?.maxHp}`;
        const eatUp = function* (): Op<void> {
            // A death empties the pack: the food leaving it then is no eat.
            while (isLowHp(ctx.state()) && eats < MAX_EPILOGUE_EATS && !diedSince(ctx.state(), startTick)) {
                const food = findFood(ctx.state());
                if (!food) return;
                eats++;
                const r = yield* eat(ctx, food, EAT_ATTEMPT_TICKS);
                if (r.ok && !diedSince(ctx.state(), startTick)) actions.push('ate');
            }
        };
        yield* drink();
        yield* eatUp();
        // Still poisoned with nothing to eat (no antipoison, or the drink failed).
        if (poisoned(ctx.state()) && !findFood(ctx.state())) {
            yield* log(`epilogue: poisoned with no food at ${hp()}: going to a bank`);
            yield* bankRecovery(ctx, deadline, actions, teleported);
            yield* log(`epilogue: from the bank, ${hp()}`);
            // Food first: the next hit may land before an antipoison does anything for a bot this low.
            yield* eatUp();
            yield* drink();
            yield* eatUp();
        }
        if (diedSince(ctx.state(), startTick)) ended = 'died';
        else if (poisoned(ctx.state())) ended = 'poisoned';
    }
    // Left poisoned, still under attack or still exposed: out of the game it is safe (poison waits for the next login).
    if (leave && (ended === 'safe' || ended === 'poisoned' || ended === 'timeout')) {
        const unsafe = () => {
            const s = ctx.state();
            return poisoned(s) || endangered(s) || !!exposed(s);
        };
        // Clear only shortly before the budget ran out: the server still refuses the button, so it is waited out past it.
        const until = () => {
            const s = ctx.state();
            const hit = lastBlow(s);
            if (hit < 0 || attackers(s).length > 0 || ownFight(s)) return deadline;
            return Math.max(deadline, Math.min(hit, deadline + (more.overtimeTicks ?? 0)) + LOGOUT_OVERTIME_TICKS);
        };
        while (unsafe() && !diedSince(ctx.state(), startTick)) {
            if (quiet(ctx.state())) {
                if (yield* logOut()) {
                    ended = 'logged out';
                    break;
                }
            } else yield* ticks(1);
            if (ctx.state().tick >= until()) break;
        }
        // Out of combat and still where it may be attacked: neither `safe` nor `timeout`.
        if ((ended === 'safe' || ended === 'timeout') && !endangered(ctx.state()) && exposed(ctx.state()))
            ended = 'exposed';
    }
    const last = ctx.state();
    return {
        actions: collapse(actions),
        ended,
        hpBefore,
        hpAfter: last.player?.hp ?? null,
        maxHp: last.player?.maxHp ?? null,
        inCombat: last.player?.combat.inCombat ?? null,
        ticks: last.tick - startTick,
    };
}

/** The cast clicks that leave the last one its jump within `left` ticks. */
const castClicks = (left: number) => Math.min(CAST_CLICKS, left - TELEPORT_WAIT_TICKS + 1);

/** Walks to a bank within BANK_REACH (teleporting nearer one first if need be) and takes an antipoison and food. */
function* bankRecovery(ctx: ActionContext, deadline: number, actions: string[], teleported: boolean): Op<void> {
    const near = () => {
        const p = ctx.state().player;
        if (!p) return undefined;
        const bank = nearestBank({ level: p.level, x: p.worldX, z: p.worldZ });
        return bank && chebyshev({ x: p.worldX, z: p.worldZ }, bank.stand) <= BANK_REACH ? bank : undefined;
    };
    let bank = near();
    const spell = !bank && !teleported ? escapeSpell(ctx.state(), RECOVERY_SPELLS) : null;
    const left = deadline - ctx.state().tick;
    if (spell && left >= TELEPORT_WAIT_TICKS) {
        const r = yield* castWhenFree(ctx, TELEPORTS[spell], { clicks: castClicks(left) });
        if (r.ok) actions.push(`teleported ${spell}`);
        else return void (yield* log(`epilogue: ${TELEPORTS[spell].name} failed: ${r.message}`));
        bank = near();
    }
    if (!bank) return void (yield* log('epilogue: no bank in reach'));
    const w = yield* walkTo(ctx, bank.stand.x, bank.stand.z, FLEE_TOLERANCE, {
        level: bank.stand.level,
        maxTicks: Math.max(1, deadline - ctx.state().tick),
        reserveTicks: 0,
    });
    if (!w.ok) return void (yield* log(`epilogue: could not reach the bank: ${w.message}`));
    const r = yield* withBank(ctx, takeRecovery(ctx, actions));
    if (!r.ok) yield* log(`epilogue: ${r.message}`);
}

function* takeRecovery(ctx: ActionContext, actions: string[]): Op<void> {
    const held = () => ctx.state().bank.items;
    // A full pack takes nothing out: deposit what is neither food nor antipoison first (banking loses nothing).
    const short = RECOVERY_FOOD_COUNT + 1 - (INVENTORY_SLOTS - ctx.state().inventory.length);
    const spare = ctx.state().inventory.filter(i => !isFood(i) && !ANTIPOISON.test(i.name));
    const names = new Set<string>();
    for (const item of spare.slice(0, Math.max(0, short))) names.add(item.name);
    for (const name of names) {
        const item = ctx.state().inventory.find(i => i.name === name);
        if (!item) continue;
        const r = yield* deposit(ctx, item);
        if (r.ok) actions.push(`deposited ${name}`);
        else yield* log(`epilogue: ${r.message}`);
    }
    const antidote = held().find(i => ANTIPOISON.test(i.name));
    if (antidote) {
        const r = yield* withdraw(ctx, antidote, 1);
        if (r.ok) actions.push(`withdrew ${antidote.name}`);
        else yield* log(`epilogue: ${r.message}`);
    } else yield* log('epilogue: the bank holds no antipoison');
    if (!RECOVERY_FOODS.some(name => held().some(i => i.name === name)))
        return void (yield* log('epilogue: the bank holds no recovery food'));
    for (const name of RECOVERY_FOODS) {
        const item = held().find(i => i.name === name);
        if (!item) continue;
        const r = yield* withdraw(ctx, item, Math.min(RECOVERY_FOOD_COUNT, item.count));
        if (r.ok) return void actions.push(`withdrew ${name}`);
        yield* log(`epilogue: ${r.message}`);
    }
}

/**
 * Runs the epilogue on `driver` (no guards, no stops), at most `opts.budgetTicks` (default EPILOGUE_TICKS; as long again while still hit
 * with food held) plus the grace. Never throws: a driver that fails (the client gone) gives null, with the error logged.
 */
export async function runEpilogue(
    driver: Driver,
    opts: {
        safe?: SafeSpot | null;
        pathfinder?: Pathfinder;
        walkWorld?: WalkWorld;
        budgetTicks?: number;
        /** The tick the run began: a death since then means the state shown is a respawn. */
        runStartTick?: number;
        /** The last poisoning the run saw (safeSpotTracker), which the latest messages may no longer hold. */
        poisonedAt?: number | null;
        leave?: Leave;
        /** The run's own eat line (TaskResult.eatBelow or its `eatBelow` param). */
        eatBelow?: number;
        /** The last prayer clicks of the run, which may still be landing (TaskResult.prayersOwed). */
        landing?: readonly { name: string; at: number }[];
    } = {},
): Promise<Epilogue | null> {
    let startTick: number;
    try {
        startTick = driver.state().tick;
    } catch {
        return null;
    }
    const ctx: ActionContext = {
        state: () => driver.state(),
        // no engine here: its own budget bounds it
        stepTicksLeft: () => undefined,
        noteBank: note => driver.noteBank(note),
        robbed: owner => driver.robbed(owner),
        ...(opts.pathfinder && { pathfinder: opts.pathfinder }),
        ...(opts.walkWorld && { walkWorld: opts.walkWorld }),
    };
    const progress: EpilogueProgress = { actions: [], hpBefore: null };
    // What a logged-out client leaves behind: the driver stops ticking (run-task.ts closes it once the bot is gone).
    let loggingOut = false;
    const leave = opts.leave && {
        ...opts.leave,
        loggingOut: () => {
            loggingOut = true;
            opts.leave!.loggingOut?.();
        },
    };
    const cutOff = (e: Epilogue): Epilogue => {
        if (!loggingOut || !opts.leave!.gone?.()) return e;
        const { cutShort: _, ...rest } = e;
        return { ...rest, ended: 'logged out' };
    };
    const budget = opts.budgetTicks ?? EPILOGUE_TICKS;
    // Not for a killed run or a leg with a next one: their budget is all there is.
    const overtimeTicks = budget >= EPILOGUE_TICKS ? budget : 0;
    try {
        const r = await interpret(
            epilogue(ctx, opts.safe ?? null, progress, budget, opts.runStartTick, opts.poisonedAt, leave, false, {
                eatBelow: opts.eatBelow,
                overtimeTicks,
                ...(opts.landing && { landing: opts.landing }),
            }),
            {
                driver,
                onTick: s =>
                    s.tick - startTick > budget + overtimeTicks + EPILOGUE_GRACE_TICKS ? 'epilogue out of time' : null,
            },
        );
        if (r.kind === 'returned') return r.value;
        const s = driver.state();
        return cutOff({
            actions: collapse(progress.actions),
            ended: r.kind === 'cancelled' ? 'out of time' : 'cut short',
            ...(r.kind === 'aborted' && { cutShort: `aborted by ${r.by}` }),
            hpBefore: progress.hpBefore,
            hpAfter: s.player?.hp ?? null,
            maxHp: s.player?.maxHp ?? null,
            inCombat: s.player?.combat.inCombat ?? null,
            ticks: s.tick - startTick,
        });
    } catch (e) {
        try {
            // A client that left the game under it is the logout working, not a failure.
            // A closed driver is a deliberate cut (a kill, or the wall), not a failure.
            if (!(loggingOut && opts.leave?.gone?.()))
                driver.log(errMessage(e) === 'driver closed' ? 'epilogue cut' : `epilogue failed: ${errMessage(e)}`);
        } catch {
            // The log is best effort.
        }
        // Keep what it did before the driver failed.
        if (progress.actions.length === 0 && progress.hpBefore === null) return null;
        let s: BotWorldState | null = null;
        try {
            s = driver.state();
        } catch {
            // State unreadable: the hp fields stay null.
        }
        return cutOff({
            actions: collapse(progress.actions),
            ended: 'cut short',
            cutShort: errMessage(e),
            hpBefore: progress.hpBefore,
            hpAfter: s?.player?.hp ?? null,
            maxHp: s?.player?.maxHp ?? null,
            inCombat: s?.player?.combat.inCombat ?? null,
            ticks: s ? s.tick - startTick : 0,
        });
    }
}

/** One line for the console: what it did, why it ended, where the bot stands. */
export const epilogueSummary = (e: Epilogue): string =>
    `epilogue: ${e.actions.join(', ') || 'nothing done'} (${e.ended}${e.cutShort ? `: ${e.cutShort}` : ''})${e.ended === 'timeout' && e.inCombat ? ' GAVE UP STILL UNDER ATTACK,' : ','} hp ${e.hpAfter}/${e.maxHp}, inCombat ${e.inCombat}${e.ended === 'logged out' ? '; THE BOT IS LOGGED OUT: start its client before the next run' : ''}`;

/**
 * The run's result with its epilogue: status, reason, duration and XP are the run's own; the final position, HP and
 * combat state are the bot's now (`state`), after the epilogue moved, healed or teleported it.
 */
export function withEpilogueResult(result: TaskResult, ep: Epilogue, state: BotWorldState | null): TaskResult {
    const p = state?.player;
    return {
        ...result,
        epilogue: ep,
        ...(p && {
            finalPos: { x: p.worldX, z: p.worldZ, level: p.level },
            hp: { current: p.hp, max: p.maxHp },
            inCombat: p.combat.inCombat,
        }),
    };
}

/** What the epilogue takes from the run's state updates. */
export interface SafeTracker {
    spot(): SafeSpot | null;
    poisonedAt?(): number | null;
    attacks?(): Attack[];
}

/**
 * Remembers where the bot last stood out of combat, from the states it is fed (`sdk.onStateUpdate`): the place to
 * run back to. Null until it has seen one. It also carries the last evidence of a poison (poisonedAt) across states,
 * and renews a seen poisoning from its rhythm: two fresh hits with nothing facing a player that could have dealt them
 * (facingFoes), POISON_HIT_TICKS apart. A
 * lone such hit (a monster's last blow before it died) does not. A poison no message announced is proven by its hits
 * as for the drivers (poisonPin), but is kept here after they drop it: the safer side for leaving. Not one only a login
 * speaks for, nor anything from before a new client: that ends with the pin.
 */
export function safeSpotTracker(): SafeTracker & { observe(s: BotWorldState): void } {
    let spot: SafeSpot | null = null;
    let poisoned: number | null = null;
    /** The same with what a login says now. */
    let shown: number | null = null;
    let last = { tick: -1, since: 0 };
    // The last fresh hit taken with none of facingFoes about, since the poisoning.
    let unfaced: number | null = null;
    const watch = attackWatch();
    let pin = poisonPin();
    return {
        observe(raw) {
            const since = clientSince(raw);
            // On one clock over several clients (lib/client-clock.ts) the pin cannot see a new one; the states' own carries on.
            if (since !== last.since) pin = poisonPin();
            if (raw.tick < last.tick || since !== last.since) poisoned = unfaced = null;
            last = { tick: raw.tick, since };
            // out of combat as the run's own states say it (lib/combat-flag.ts)
            const s = pin(settleCombatFlags(raw));
            watch.observe(s);
            poisoned = poisonedAt(withoutLoginPoison(s), poisoned);
            const hit = s.player?.combat.lastDamageTick ?? -1;
            if (poisoned === null) unfaced = null;
            else if (hit >= 0 && hit !== unfaced && s.tick - hit <= FRESH_HIT_TICKS && facingFoes(s).length === 0) {
                if (unfaced !== null && Math.abs(hit - unfaced - POISON_HIT_TICKS) <= POISON_HIT_SLACK_TICKS)
                    poisoned = Math.max(poisoned, hit);
                unfaced = hit;
            }
            shown = poisonedAt(s, poisoned);
            const p = s.player;
            if (p && !p.combat.inCombat && !endangered(s)) spot = { x: p.worldX, z: p.worldZ, level: p.level };
        },
        spot: () => spot,
        poisonedAt: () => shown,
        attacks: watch.attacks,
    };
}

/** What `trackSafeSpot` needs of the SDK. */
export interface StateSource {
    getState(): BotWorldState | null;
    onStateUpdate(listener: (state: BotWorldState) => void): () => void;
}

/** A safe-spot tracker fed by `sdk`'s state updates from now on; `stop` unsubscribes. */
export function trackSafeSpot(sdk: StateSource): SafeTracker & { stop(): void } {
    const tracker = safeSpotTracker();
    const first = sdk.getState();
    if (first) tracker.observe(first);
    const { spot, poisonedAt: poisoning, attacks } = tracker;
    return { spot, poisonedAt: poisoning, attacks, stop: sdk.onStateUpdate(s => tracker.observe(s)) };
}
