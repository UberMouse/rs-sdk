// Combat targets: name, level and range filters, the level limit, fight and kill state, the pick, the finisher.
import { type BotWorldState, type NearbyNpc } from '../../../sdk/types';
import { ATTACK_OPTION } from '../../actions/attack';
import { outsideSighting, type Sighting, WILDERNESS_MARGIN } from '../../lib/area-watch';
import { inArea } from '../../lib/area';
import {
    ATTACKER_REACH,
    attackers,
    facingPlayer,
    isAttacked,
    recentHits,
    recentHitters,
    recentlyHit,
} from '../../lib/interrupts';
import { facesListedPlayer } from '../../lib/threat';
import { squareReachesWilderness } from '../../lib/wilderness';
import { foodInInventory } from '../../lib/eat-step';
import { FLICK_PRAYERS } from '../../lib/prayer-flick';
import {
    type CombatParams,
    type Ctx,
    type CombatMemory,
    type FightTarget,
    FINISH_COOLDOWN_TICKS,
    finisherFor,
    NO_FOOD_MAX_NPC_LEVEL,
    isWanted,
    sameNpc,
    SLAYER_TASK_COMPLETE,
} from './params';

/**
 * The bot has a target and is fighting it. `combat.inCombat` alone stays true for about 20 ticks after the
 * kill (the combat timer, with `targetIndex` already -1): waiting for it to clear idles through the ticks the
 * next attack could use, and holds loot back. The target is what the next step needs.
 */
export const fighting = (s: BotWorldState) =>
    !!s.player?.combat.inCombat && s.player.combat.targetIndex >= 0 && !targetDead(s);

/**
 * The NPC the bot targets shows 0 HP: the fight is over, though the client keeps the dead target 1 to 3 ticks more. The
 * server drops its single-combat lock (`%lastcombat = null`, npc_death.rs2) on the tick after, before it runs the
 * players, so an attack sent on this state is mostly taken; one that comes too early is sent again (`attackLost`).
 * A `finisher` monster at 0 HP is not dead: it heals 1 HP and waits for its item (rockslug.rs2, gargoyle.rs2).
 */
const targetDead = (s: BotWorldState) => {
    const c = s.player!.combat;
    if (c.targetType !== 'npc') return false;
    const npc = s.nearbyNpcs.find(n => n.index === c.targetIndex);
    return npc?.hp === 0 && !finisherFor(npc.name);
};

/** Nothing is fighting the bot and it is fighting nothing: the moment to loot or to end for a full pack. */
export const nothingFighting = (ctx: Ctx) => !fighting(ctx.state()) && attackers(ctx.state()).length === 0;

/** What keeps the bot up against a strong target: food to eat, or the caller's word that the flicked prayer takes every hit. */
export const sustained = (s: BotWorldState, p: CombatParams) =>
    foodInInventory(s, p) || (p.foodless && FLICK_PRAYERS.some(n => n === p.flick));

/** Highest NPC combat level to fight; with neither food nor `foodless` the engine can only wait out low HP, so it is capped. */
export function levelLimit(s: BotWorldState, p: CombatParams) {
    const limit = uncappedLimit(s, p);
    return sustained(s, p) ? limit : Math.min(limit, NO_FOOD_MAX_NPC_LEVEL);
}

/** The level limit before the no-food cap: combat level + `maxLevelGap`. */
const uncappedLimit = (s: BotWorldState, p: CombatParams) => (s.player?.combatLevel ?? 0) + p.maxLevelGap;

/** True when the no-food cap, not combat level + `maxLevelGap`, is what holds the limit down. */
export const cappedWithoutFood = (s: BotWorldState, p: CombatParams) =>
    !sustained(s, p) && uncappedLimit(s, p) > NO_FOOD_MAX_NPC_LEVEL;

export const matches = (npc: NearbyNpc, p: CombatParams) => isWanted(npc.name, p);

/** The NPC's combat level passes the `level` / `minLevel` / `maxLevel` filter. */
export const levelWanted = (npc: NearbyNpc, p: CombatParams) =>
    (p.level === undefined || npc.combatLevel === p.level) &&
    (p.minLevel === undefined || npc.combatLevel >= p.minLevel) &&
    (p.maxLevel === undefined || npc.combatLevel <= p.maxLevel);

/** The target as the filter names it, for messages: `Monk of Zamorak (level 30)`. */
export function targetLabel(p: CombatParams): string {
    const range =
        p.level !== undefined
            ? `level ${p.level}`
            : p.minLevel !== undefined || p.maxLevel !== undefined
              ? `level ${p.minLevel ?? 1}-${p.maxLevel ?? '+'}`
              : '';
    return range ? `${p.target} (${range})` : p.target;
}

/** The point is on the surface within WILDERNESS_MARGIN of the Wilderness (its coordinates apply on the surface, hence `level === 0`). */
export const nearWilderness = (state: BotWorldState, at: { x: number; z: number }) =>
    state.player?.level === 0 && squareReachesWilderness(at.x, at.z, WILDERNESS_MARGIN);

/** A target or loot at `at` is allowed by the range mode: inside the area, or (visible) anywhere safe in view. */
export const inRange = (state: BotWorldState, p: CombatParams, at: { x: number; z: number }) =>
    p.targetRange === 'visible' ? !nearWilderness(state, at) : inArea(p.area, at);

/** The Slayer task completion message arrived since `tick`. */
export const taskCompleted = (s: BotWorldState, tick: number) =>
    s.gameMessages.some(m => m.tick >= tick && SLAYER_TASK_COMPLETE.test(m.text));

/** The NPC is listed at 0 HP. */
export const npcDead = (n: NearbyNpc) => n.hp === 0 || n.healthPercent === 0;

/** The engaged NPC is gone from view, or still listed at 0 HP. */
export const targetEnded = (state: BotWorldState, e: { index: number; name: string }) => {
    const npc = state.nearbyNpcs.find(n => sameNpc(n, e));
    return !npc || npcDead(npc);
};

/**
 * `e` went from view alive: a death is shown at 0 HP for a tick or more first, so one with HP left on the tick before has walked out of
 * view, stayed behind a teleport, or left by itself (Nezikchened, 500 ticks into his fight). With no look at that tick it counts as
 * dead. One that an item finishes goes with HP left.
 */
function leftAlive(memory: CombatMemory, s: BotWorldState, e: FightTarget): boolean {
    if (s.nearbyNpcs.some(n => sameNpc(n, e)) || memory.finishedUse?.index === e.index) return false;
    return !!e.left || (e.aliveAt !== undefined && s.tick - e.aliveAt === 1);
}

/** The fight target `e` has ended as a kill of `target`; an attacker of another kind that the bot fought back is none. */
export const isKill = (ctx: Ctx, s: BotWorldState, e: FightTarget): boolean =>
    targetEnded(s, e) && isWanted(e.name, ctx.params) && !leftAlive(ctx.memory, s, e);

/** Keeps what `s` shows of the fight target's life, for `isKill`: shown every state of the run (TaskDef.sees). */
export function noteAlive(memory: CombatMemory, s: BotWorldState) {
    const e = memory.fightTarget;
    if (!e) return;
    e.left = leftAlive(memory, s, e);
    if ((s.nearbyNpcs.find(n => sameNpc(n, e))?.hp ?? 0) > 0) e.aliveAt = s.tick;
}

/** A living matching NPC of a level the task wants, attackable, whether or not it is free or there is a route to it. */
const wanted = (n: NearbyNpc, p: CombatParams) =>
    matches(n, p) && !npcDead(n) && levelWanted(n, p) && n.options.some(o => ATTACK_OPTION.test(o));

const wantedFree = (n: NearbyNpc, p: CombatParams) => wanted(n, p) && !n.inCombat;

/** The targets the pick leaves alone only because they show as busy: in limit, in range, and in a fight. */
export function busyInRange(state: BotWorldState, p: CombatParams): NearbyNpc[] {
    const limit = levelLimit(state, p);
    return state.nearbyNpcs.filter(
        n => n.inCombat && wanted(n, p) && n.reachable !== false && n.combatLevel <= limit && inRange(state, p, n),
    );
}

/** With `lone`: the in-limit targets in range that show as busy, which may only be facing a player (LONE_RETRY_TICKS). */
export function busyTargets(state: BotWorldState, p: CombatParams): NearbyNpc[] {
    return p.lone ? busyInRange(state, p) : [];
}

/** A matching NPC the bot may attack now, wherever it stands: free and reachable (or shot at over the fence). */
const freeTarget = (n: BotWorldState['nearbyNpcs'][number], p: CombatParams) =>
    (p.overFence || n.reachable !== false) && wantedFree(n, p);

/** The free in-limit targets in view and in range that the client cannot route to, nearest first: ones to approach. */
export function cutOffTargets(state: BotWorldState, p: CombatParams): NearbyNpc[] {
    if (p.onlyAttackers) return [];
    const limit = levelLimit(state, p);
    return state.nearbyNpcs
        .filter(n => n.reachable === false && wantedFree(n, p) && n.combatLevel <= limit && inRange(state, p, n))
        .sort((a, b) => a.distance - b.distance);
}

/**
 * Diagnostic only: the nearest free in-limit target in view outside the area, for the idle count. Nothing in
 * `visible` mode (it takes those) and nothing within WILDERNESS_MARGIN of the Wilderness (never taken).
 */
export function outsideTarget(state: BotWorldState, p: CombatParams): Sighting | undefined {
    if (p.targetRange !== 'area') return undefined;
    const limit = levelLimit(state, p);
    return outsideSighting(state, p.area, state.nearbyNpcs, n => freeTarget(n, p) && n.combatLevel <= limit);
}

/** An NPC facing a listed player, or one a listed player targets, is that player's fight, whatever hit the bot. */
export const othersFight = (state: BotWorldState, n: NearbyNpc): boolean =>
    facesListedPlayer(state, n) ||
    state.nearbyPlayers.some(pl => pl.combatTargetType === 'npc' && pl.combatTargetIndex === n.index);

/**
 * A bow (named by `ammo`, whatever skill it trains) and Magic need no reach: they never walk to a cut-off NPC, so a
 * safespot is held.
 */
export const needsReach = ({ skill, ammo }: CombatParams) => skill !== 'Ranged' && skill !== 'Magic' && !ammo;

/** The bot may fight it where it stands: a route, a level in the limit and an Attack option. */
export const fightable = (state: BotWorldState, p: CombatParams, n: NearbyNpc): boolean =>
    n.reachable !== false && n.combatLevel <= levelLimit(state, p) && n.options.some(o => ATTACK_OPTION.test(o));

/**
 * The NPC taken to be already attacking the bot: the nearest one facing a player (with `fightBack` and the bot being
 * hit, one that is not the target first), however far, as a ranged attacker
 * stands off and a melee one is left behind while the bot walks. The server's single combat forces the bot onto an
 * NPC ("I'm already under attack!") only once that NPC has hit it; a farther one merely facing the bot is a guess.
 * Such a one (beyond ATTACKER_REACH) is not taken in or within the margin of the surface Wilderness, in either
 * `targetRange` mode, unless the run is `wilderness`. This is the one place the attacker is chosen.
 */
export function attackingTarget(state: BotWorldState, p: CombatParams): NearbyNpc | undefined {
    // Facing a player does not say which player; a recent hit on the bot can, and so can having no listed player
    // (Elvarg faces the bot long before its first hit; a player the client does not list cannot be seen, so this is a
    // heuristic).
    if (!recentlyHit(state) && state.nearbyPlayers.length > 0) return undefined;
    // With `fightBack`, a stray that is hitting the bot comes before a nearer target: a Thrower Troll beside the Mountain
    // Trolls stands tiles away, and once it has hit the bot every other attack is refused.
    const stray = (n: NearbyNpc) => (p.fightBack && recentlyHit(state) && !matches(n, p) ? 1 : 0);
    const facing = [...facingPlayer(state)].sort((a, b) => stray(b) - stray(a) || a.distance - b.distance);
    return facing.find(
        n =>
            !npcDead(n) &&
            !othersFight(state, n) &&
            !(n.distance > ATTACKER_REACH && !p.wilderness && nearWilderness(state, n)) &&
            (p.fightBack || matches(n, p)) &&
            fightable(state, p, n),
    );
}

/**
 * The NPC of the last cast, `index`, while it is still the bot's own. One that never turns on the bot (a Monkey) shows as
 * busy after the first hit and leaves the bot without a target, so the pick would go to another with this one half dead.
 * An attacker comes first. Not with a player in view: the client does not say whose hits an NPC takes.
 */
export function lastCastAt(state: BotWorldState, p: CombatParams, index: number): NearbyNpc | undefined {
    const alone = state.nearbyPlayers.length === 0 && state.player?.combat.targetType === 'none';
    if (!alone || p.onlyAttackers || isAttacked(state) || attackingTarget(state, p)) return undefined;
    const npc = state.nearbyNpcs.find(n => n.index === index);
    const takes =
        npc &&
        wanted(npc, p) &&
        (p.overFence || npc.reachable !== false) &&
        npc.combatLevel <= levelLimit(state, p) &&
        inRange(state, p, npc);
    return takes ? npc : undefined;
}

/**
 * The in-limit target: first the one already attacking the bot (`attackingTarget`), else the nearest free one (one in
 * `prefer` before any other), or else
 * a free matching NPC that is too strong.
 */
export function pickTarget(state: BotWorldState, p: CombatParams) {
    const limit = levelLimit(state, p);
    const attacker = attackingTarget(state, p);
    if (attacker) return { target: attacker, tooStrong: undefined, limit };
    const candidates = p.onlyAttackers ? [] : state.nearbyNpcs.filter(n => freeTarget(n, p) && inRange(state, p, n));
    const other = (n: NearbyNpc) => Number(!!p.prefer && !inArea(p.prefer, n));
    const target = candidates
        .filter(n => n.combatLevel <= limit)
        .sort((a, b) => other(a) - other(b) || a.distance - b.distance)[0];
    return { target, tooStrong: candidates.find(n => n.combatLevel > limit), limit };
}

/**
 * The NPC the bot is fighting if it is a `finisher` target at or under its finishing HP, with its finisher. At 0 too: the server heals
 * it to 1, which the client does not show until the next hit.
 */
export function finishDue(ctx: Ctx, state: BotWorldState) {
    const { params: p, memory: m } = ctx;
    const fin = p.finisher ? finisherFor(p.target) : undefined;
    const me = state.player;
    if (!fin || !me || me.combat.targetType !== 'npc' || me.combat.targetIndex < 0) return undefined;
    const npc = state.nearbyNpcs.find(n => n.index === me.combat.targetIndex);
    if (!npc || !matches(npc, p) || npc.hp === null || npc.hp > fin.hp) return undefined;
    if (m.finishedUse?.index === npc.index && state.tick - m.finishedUse.tick < FINISH_COOLDOWN_TICKS) return undefined;
    return { npc, ...fin };
}

/** The bot was hit lately, each time by a target of this task or by one that is gone from view since. */
function hitByTargets(p: CombatParams, state: BotWorldState): boolean {
    const hits = recentHits(state);
    return hits.length > 0 && hits.every(h => h.sourceType === 'npc' && h.sourceIndex >= 0) && !hitByAnother(p, state);
}

/** A hit of late is laid to an NPC in view that is no target of this task. */
const hitByAnother = (p: CombatParams, state: BotWorldState) => recentHitters(state).some(n => !matches(n, p));

/**
 * A target of this task faces the bot from beyond an attacker's reach (it shoots or casts), and no other NPC and no player is known
 * to hit it.
 */
function shotByTarget(p: CombatParams, state: BotWorldState): boolean {
    const foe = attackingTarget(state, p);
    const byPlayer = recentHits(state).some(h => h.sourceType === 'other_player');
    return !!foe && matches(foe, p) && !byPlayer && !hitByAnother(p, state);
}

/**
 * Combat may start in a fight (arriving at aggressive hill giants, an attack mid-plan, a mining phase swarmed in a
 * dungeon) when something faces the bot and at least one such attacker is a target of this task, or every one is
 * winnable (its level no higher than the bot's). Fighting is this task's purpose, and the plan has no other way
 * out: eat/interact tasks are refused under attack. Low HP does not refuse: the low-HP guard eats during the run.
 * So does the bot's own fight with a target of this task that faces nobody for a tick (a hound between two swings: the
 * Slayer plan's fight, taken up again after a dose), and right after a kill, the next one yet to turn: the
 * hits are laid to a target, or to one no longer in view. So does a target that faces the bot from afar, whoever its hits
 * are laid to (the Dagannoth mother changing her form). An unknown attacker (a hit laid to none, or to another NPC) and a player keep the
 * engine's refusal. The pick step fights the attacker first.
 */
export function startsInCombat(p: CombatParams, state: BotWorldState): boolean {
    const foes = attackers(state);
    const me = state.player;
    if (!me) return false;
    if (foes.length === 0)
        return (
            (me.combat.targetType === 'npc' &&
                state.nearbyNpcs.some(n => n.index === me.combat.targetIndex && matches(n, p))) ||
            hitByTargets(p, state) ||
            shotByTarget(p, state)
        );
    return foes.some(n => matches(n, p)) || foes.every(n => n.combatLevel <= me.combatLevel);
}
