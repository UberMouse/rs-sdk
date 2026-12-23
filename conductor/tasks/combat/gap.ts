// `lootInGap`: the next target is attacked while the last one is still dying, and the drop is taken, and its bones buried, between
// two swings of that fight.
//
// The clock (server/content skill_combat, bury_bone.rs2, pickup.rs2), the swing on tick S: its XP shows on S, its splat on S+1, the
// next swing is due on S+4. A lethal one shows 0 HP on S+1, the server lifts its single-combat lock on S+2 and the drop shows on S+4,
// when the next swing is already due. A take sent on S or S+1 of an item within 2 tiles is done by S+3, and so is a bury
// (`p_delay(0)`, and the server takes no op while the player is delayed): the attack sent behind either lands before S+4.
import type { BotWorldState, GroundItem, NearbyNpc } from '../../../sdk/types';
import { ticksSinceFlick } from '../../lib/prayer-flick';
import { wantsToEat } from '../../lib/eat-step';
import { lowForAttackers } from '../../lib/interrupts';
import { findSkill } from '../../lib/util';
import { type CombatParams, type Ctx, DROP_LAG_TICKS, KILL_LOOT_WINDOW_TICKS, kindOf } from './params';
import { countBones, killDropItems, lootNames, roomOwed, stillListed, waitsForDrops, wantedGroundItems } from './loot';
import { fighting, pickTarget, targetEnded, taskCompleted } from './targets';

/** How far the next target may stand to be attacked before the drop shows: the walk fits the swing gap. */
export const GO_ON_TILES = 5;
/**
 * How far from the bot an item is taken between two swings. Within 2 tiles no swing comes late; at 3 or 4 one comes a tick or two
 * late, which is less than the drop costs when it is still owed at the next kill (that one is then waited out).
 */
export const GAP_LOOT_TILES = 4;
/** Ticks after a swing in which a take or a bury still fits before the next one. */
const GAP_TICKS = 1;

const MELEE = ['Attack', 'Strength', 'Defence'];
const meleeXp = (s: BotWorldState) => s.skills.reduce((sum, k) => sum + (MELEE.includes(k.name) ? k.experience : 0), 0);

/** The run takes drops between swings: melee only, as a bow stands off its kills. */
const inGaps = (p: CombatParams) => p.lootInGap && p.skill !== 'Magic' && p.skill !== 'Ranged';

/** Brings the bot's last swing up to date: a hit shows as XP on its tick, a miss as a splat the tick after. */
export function noteSwing(ctx: Ctx, s: BotWorldState): void {
    if (!inGaps(ctx.params)) return;
    const m = ctx.memory.swing;
    if (s.nearbyPlayers.length > 0) m.companyTick = s.tick;
    const xp = meleeXp(s);
    if (m.xp !== null && xp > m.xp) m.tick = s.tick;
    else if (s.combatEvents.some(e => e.type === 'damage_dealt' && e.sourceType === 'player' && e.tick === s.tick))
        m.tick = Math.max(m.tick, s.tick - 1);
    m.xp = xp;
    const kill = ctx.memory.ground.lastKill;
    if (kill && kill.tick !== m.killTick) {
        m.killTick = kill.tick;
        m.slayerXp = slayerXp(s);
    }
}

const slayerXp = (s: BotWorldState) => findSkill(s, 'Slayer')?.experience ?? 0;

/**
 * The last kill may be the task's last. The server queues its credit, the Slayer XP and with the task's last kill the message,
 * for the tick after the death, or later while the player is busy (slayer_task.rs2 progress_task): only the XP without the message
 * says that the task goes on. A death first seen late, its XP already in, stays in doubt and is waited out.
 */
function maybeLastOfTask(ctx: Ctx, s: BotWorldState): boolean {
    if (!ctx.params.stopOnTaskComplete) return false;
    if (taskCompleted(s, ctx.startTick)) return true;
    const { swing, ground } = ctx.memory;
    if (!ground.lastKill || kindOf(ground.lastKill.name) !== kindOf(ctx.params.target)) return false;
    return swing.killTick !== ground.lastKill.tick || slayerXp(s) <= swing.slayerXp;
}

/** The last kill was the last of `kills`, counted yet or not. */
function lastOfKills(ctx: Ctx, s: BotWorldState): boolean {
    const { kills, target } = ctx.params;
    if (kills === undefined) return false;
    const e = ctx.memory.fightTarget;
    const pending = e && targetEnded(s, e) && kindOf(e.name) === kindOf(target) ? 1 : 0;
    return ctx.memory.kills + pending >= kills;
}

/**
 * Another player is in view, or was within the ticks a drop takes to show: one at the edge of view, coming and going, counts
 * through a whole kill.
 */
const inCompany = (ctx: Ctx, s: BotWorldState) =>
    s.nearbyPlayers.length > 0 || s.tick - ctx.memory.swing.companyTick <= DROP_LAG_TICKS;

/** An earlier drop is still to be taken (with a full pack, one worth the item given up for it), or its bones to be buried. */
const owes = (ctx: Ctx, s: BotWorldState) =>
    wantedGroundItems(ctx, s).length > 0 || !!roomOwed(ctx, s) || countBones(ctx.params, s) > 0;

/** An earlier drop is owed as this kill dies: the ticks until the new one shows go into that. */
export const paysOwed = (ctx: Ctx, s: BotWorldState): boolean => inGaps(ctx.params) && owes(ctx, s);

/**
 * The kill just made is not waited out: the next target stands near, no earlier drop is still owed (one at a time, so none is
 * forgotten), and it was not the last of the task or of `kills`. Once the bot fights on, its drop is the gap's.
 *
 * With another player about the kill is waited out as without `lootInGap`: a drop left lying shows to him after 100 ticks, and
 * beside his own the take may be refused. Fire giants with two others there won nothing by going on (2026-12-23).
 */
export function goesOn(ctx: Ctx, s: BotWorldState): boolean {
    if (!inGaps(ctx.params) || maybeLastOfTask(ctx, s) || lastOfKills(ctx, s)) return false;
    if (fighting(s)) return true;
    if (inCompany(ctx, s)) return false;
    // Low on HP the next fight waits, and the drop is waited for as without `lootInGap`.
    if (wantsToEat(s, ctx.params) || lowForAttackers(s)) return false;
    if (owes(ctx, s)) return false;
    const next = pickTarget(s, ctx.params).target;
    return !!next && next.distance <= GO_ON_TILES;
}

/** The moment behind a swing, with nothing more urgent due and no flick on this tick (its packets fill the tick). */
function inGap(ctx: Ctx, s: BotWorldState): boolean {
    if (!inGaps(ctx.params) || !fighting(s) || s.player?.combat.targetType !== 'npc') return false;
    if (s.tick - ctx.memory.swing.tick > GAP_TICKS || ticksSinceFlick(ctx.params, s.tick) === 0) return false;
    return !wantsToEat(s, ctx.params) && !lowForAttackers(s);
}

/** The item to take now, between two swings: the one worth most, never a lesser one nearer by, which could fill its slot. A pure read. */
export function gapLoot(ctx: Ctx, s: BotWorldState): GroundItem | undefined {
    if (!inGap(ctx, s)) return undefined;
    const item = wantedGroundItems(ctx, s)[0];
    return item && item.distance <= GAP_LOOT_TILES ? item : undefined;
}

/** The item to make room for now, between two swings: near enough for the gap after this one. */
export function gapRoom(ctx: Ctx, s: BotWorldState): GroundItem | undefined {
    const item = inGap(ctx, s) ? roomOwed(ctx, s) : undefined;
    return item && item.distance <= GAP_LOOT_TILES ? item : undefined;
}

/** Bones are held and may be buried now: out of a fight at any time, in one only between two swings. */
export const buryNow = (ctx: Ctx, s: BotWorldState): boolean =>
    countBones(ctx.params, s) > 0 && (!inGaps(ctx.params) || !fighting(s) || inGap(ctx, s));

/** A take, a bury or room for one is due between two swings: what the fight's wait wakes on. */
export const gapDue = (ctx: Ctx, s: BotWorldState): boolean =>
    inGap(ctx, s) && (countBones(ctx.params, s) > 0 || !!gapLoot(ctx, s) || !!gapRoom(ctx, s));

/**
 * `takeDrop`: the last kill's drop is still to be taken: it lies there, or has yet to show (the NPC still listed,
 * within DROP_LAG_TICKS of the kill). Not once the bot fights on (`goesOn`): then it is taken between two swings, or after that
 * fight. A pure read.
 */
export function dropDue(ctx: Ctx, state: BotWorldState = ctx.state()) {
    const kill = ctx.memory.ground.lastKill;
    if (!ctx.params.takeDrop || !kill || lootNames(ctx.params).length === 0) return false;
    if (goesOn(ctx, state)) return false;
    const age = state.tick - kill.tick;
    if (age > KILL_LOOT_WINDOW_TICKS) return false;
    if (killDropItems(ctx, state).length > 0) return true;
    return waitsForDrops(ctx.params) && age <= DROP_LAG_TICKS && stillListed(state, kill);
}

/** The NPC a take, a bury or a slot made now breaks the fight with, or undefined. */
export function gapFoe(ctx: Ctx): NearbyNpc | undefined {
    const s = ctx.state();
    if (!inGaps(ctx.params) || !fighting(s)) return undefined;
    return s.nearbyNpcs.find(n => n.index === s.player?.combat.targetIndex);
}
