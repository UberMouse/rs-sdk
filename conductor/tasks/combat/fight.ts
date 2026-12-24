// Combat fight helpers: gear, style, spell, prayer and dialog checks, kill counting, the kill wait, the attack and the return-to-area step.
import { type BotWorldState, type NearbyNpc } from '../../../sdk/types';
import { approach, decideApproach, npcTarget } from '../../actions/approach';
import { collisionPaths } from '../../actions/paths';
import { attack, type AttackResult, fightRefusal } from '../../actions/attack';
import type { ReasonOf } from '../../actions/context';
import { FLICK_PERIOD_TICKS, flickAhead, ticksSinceFlick, withoutReattack } from '../../lib/prayer-flick';
import { walkTo } from '../../actions/walk';
import { log, type Op, ticks, wait } from '../../core/op';
import { orOthers, trackIdle } from '../../lib/area-watch';
import { inArea, returnToAreaStep, walkToArea } from '../../lib/area';
import { attackers, isLevelUp, lowForAttackers } from '../../lib/interrupts';
import { gainedOne, lostOne } from '../../lib/lost';
import { COMBAT_SPELLS, STAFF_RUNES } from '../../lib/spells';
import { type Outcome, type Step } from '../../lib/task';
import { MAX_XP } from '../../lib/xp';
import { countItems, exactName, findSkill, totalXp } from '../../lib/util';
import { wantsToEat } from '../../lib/eat-step';
import {
    ATTACK_BY_OP_WITHIN,
    ATTACK_FAILS,
    ATTACK_RETRY_TICKS,
    ATTACK_WALK_BEYOND,
    AFTER_WALK_TICKS,
    CAST_FAILS,
    type CombatMemory,
    type CombatParams,
    type Ctx,
    DIALOG_LAG_TICKS,
    DROP_LAG_TICKS,
    FIGHT_SLICE_TICKS,
    LEVEL_UP_WAIT_TICKS,
    LOCKED_RETRY_TICKS,
    LONE_RETRY_TICKS,
    NO_AMMO_GRACE_TICKS,
    NO_FREE_REACHABLE,
    NO_TARGET_LIMIT,
    NO_TARGET_WAIT_TICKS,
    NOTHING_REACHED,
    STALL_MARK_STALE_TICKS,
    STALL_TICKS,
    kindOf,
    sameNpc,
} from './params';
import { dropDue, gapDue, goesOn, noteSwing, paysOwed } from './gap';
import { heldOutside, noteOutside, triedInVain, withoutGivenUp } from './outside';
import { ammoLeft, observed, observeGround, stillListed, waitsForDrops, wantedGroundItems } from './loot';
import {
    attackingTarget,
    busyInRange,
    busyTargets,
    cappedWithoutFood,
    cutOffTargets,
    finishDue,
    fighting,
    needsReach,
    npcDead,
    outsideTarget,
    pickTarget,
    targetEnded,
    targetLabel,
    taskCompleted,
} from './targets';
import { prayerChoice } from './choices';
import { roundTheWall, walledFoe } from './walled';
import {
    judgeAttack,
    lockedOut,
    noteAttack,
    passedOverLine,
    passOverBlocked,
    shotBlocked,
    type Verdict,
    withoutRefused,
} from './refusals';

/** The skill the fight trains now: `skill`, or once it is 99 the first of `thenSkills` that is not. */
export function skillNow(s: BotWorldState, p: Pick<CombatParams, 'skill' | 'thenSkills'>): CombatParams['skill'] {
    const maxed = (name: string) => (findSkill(s, name)?.experience ?? 0) >= MAX_XP;
    return maxed(p.skill) ? (p.thenSkills.find(n => !maxed(n)) ?? p.skill) : p.skill;
}

/**
 * The style that trains `skill`, preferring one that trains only it (not a controlled style). Ranged takes Rapid:
 * every style gives the same XP per hit and Rapid shoots a tick faster (a bow's 4 ticks become 3).
 */
export function styleFor(s: BotWorldState, skill: string) {
    const styles = s.combatStyle?.styles.filter(o => o.trainsSkills.includes(skill)) ?? [];
    const single = styles.filter(o => o.trainsSkills.length === 1);
    return (skill === 'Ranged' && single.find(o => /^rapid$/i.test(o.type))) || single[0] || styles[0];
}

/** Why the spell cannot be cast from this state (level, or a rune short that no worn staff covers), or null. */
export function refuseSpell(s: BotWorldState, p: CombatParams): string | null {
    if (!p.spell) return 'Magic needs `spell` (e.g. "Wind Strike")';
    const spell = COMBAT_SPELLS[p.spell];
    const level = findSkill(s, 'Magic')?.level ?? 0;
    if (level < spell.level) return `${p.spell} needs Magic ${spell.level}, the bot has ${level}`;
    // A staff stands in for its own element's rune: the one the run wields (`weapon`), else the one worn.
    const named = typeof p.weapon === 'string' ? STAFF_RUNES[p.weapon] : undefined;
    const supplied = named ?? s.equipment.map(i => STAFF_RUNES[i.name]).find(Boolean);
    for (const [rune, n] of Object.entries(spell.runes)) {
        if (rune === supplied) continue;
        const have = countItems(s, exactName(rune));
        if (have < n) return `${p.spell} needs ${n} ${rune}, the bot has ${have}`;
    }
    return null;
}

const notContinue = (x: string) => x !== '' && !/^click here to continue$/i.test(x.trim());
/**
 * A dialog's text for a log or a reason: what the NPC says, or the choices on offer. The "Click here to
 * continue" button label is dropped: the speaker and the line sit in `allComponents` beside it.
 */
export const dialogText = (s: BotWorldState) => {
    const choices = s.dialog.options.map(o => o.text).filter(notContinue);
    const shown = choices.length > 0 ? choices : (s.dialog.allComponents ?? []).map(c => c.text);
    const parts = [...new Set([s.dialog.text ?? '', ...shown].filter(notContinue))];
    return (parts.length > 0 ? parts.join(' | ') : s.dialog.options.map(o => o.text).join(' | ')).slice(0, 80);
};
/** What the dialog shows, to tell that a click moved it to another page. */
export const dialogPage = (s: BotWorldState) =>
    JSON.stringify([
        s.dialog.pageId,
        s.dialog.text,
        s.dialog.options.map(o => o.text),
        s.dialog.allComponents?.map(c => c.text),
    ]);
/**
 * A dialog `stopOnDialog` leaves for the next phase: open, and neither a level-up box nor (`unlock`) the unlock page
 * after one's click. The step passes whether it is within UNLOCK_PAGE_TICKS of its click; the engine's hook has no
 * click memory and takes any unlock-looking page as one, the safe side (an eat may then close it).
 */
export const keptDialog = (s: BotWorldState, unlock: boolean) => s.dialog.isOpen && !isLevelUp(s) && !unlock;
/** How long after a level-up click an unlock page still counts as part of it. */
export const UNLOCK_PAGE_TICKS = LEVEL_UP_WAIT_TICKS + 2;

/**
 * Counts the kill of the NPC the bot was fighting once it is gone or at 0 HP, and forgets it. Waits for the fight to
 * end unless `atEnd` (the run is over: `inCombat` outlasts a kill by ~20 ticks). An NPC still alive stays uncounted:
 * a fight that broke off is no kill. A guard can cut a wait short, so any step may be the first to see the end.
 */
export function settleKill(ctx: Ctx, state: BotWorldState = ctx.state(), atEnd = false) {
    const e = ctx.memory.fightTarget;
    if (!e || (!atEnd && fighting(state)) || !targetEnded(state, e)) return;
    if (isTarget(ctx, e)) ctx.memory.kills++;
    ctx.memory.fightTarget = null;
    // The clock bounds one fight: auto-retaliate may start the next before any step sees the bot out of combat.
    ctx.memory.fightStartedAtTick = null;
}

/** The NPC is of the kind `target` names (an attacker of another kind that the bot fought back is no kill of it). */
const isTarget = (ctx: Ctx, e: { name: string }) => kindOf(e.name) === kindOf(ctx.params.target);

/** Kills of `target` so far, counting the one just ended that no step has settled yet. A pure read. */
export function killsSoFar(ctx: Ctx, state: BotWorldState): number {
    const e = ctx.memory.fightTarget;
    const pending = e && !fighting(state) && targetEnded(state, e) && isTarget(ctx, e) ? 1 : 0;
    return ctx.memory.kills + pending;
}

/** Makes `next` the fight target, first settling the previous one: counted if gone or at 0 HP, else dropped. */
export function setFightTarget(ctx: Ctx, state: BotWorldState, next: { index: number; name: string }) {
    const prev = ctx.memory.fightTarget;
    if (prev && prev.index !== next.index && targetEnded(state, prev) && isTarget(ctx, prev)) {
        ctx.memory.kills++;
        // The fight clock bounds one target: where the next attacker is already on the bot (the Wilderness druids
        // hunt it), combat never ends between kills and a run of kills would otherwise outlast it.
        ctx.memory.fightStartedAtTick = state.tick;
    }
    ctx.memory.fightTarget = { index: next.index, name: next.name };
}

/** Remembers the NPC the bot is fighting, for `settleKill`. */
export function noteEngaged(ctx: Ctx, state: BotWorldState) {
    const p = state.player;
    if (!p || !fighting(state) || p.combat.targetType !== 'npc') return;
    if (ctx.memory.fightTarget?.index === p.combat.targetIndex) return;
    const npc = state.nearbyNpcs.find(n => n.index === p.combat.targetIndex);
    if (npc) setFightTarget(ctx, state, npc);
}

/**
 * Wait one slice for the kill, waking early for the eat step. The guards stay on: the low-HP guard
 * cancels the wait and eats, death ends the run, and the fight's clock survives into the next slice.
 */
export function* waitForKill(ctx: Ctx): Op<Outcome> {
    const state = ctx.state();
    const now = state.tick;
    const startedAt = ctx.memory.fightStartedAtTick ?? now;
    ctx.memory.fightStartedAtTick = startedAt;
    const { skill, ammo } = ctx.params;
    if (skill === 'Ranged' && ammo && ammoLeft(state, ammo) === 0) {
        // `out-of-ammo`'s `when` is false mid-fight with the arrow on the loot list, so this is its bound.
        const since = ctx.memory.noAmmoSinceTick ?? now;
        ctx.memory.noAmmoSinceTick = since;
        if (now - since > NO_AMMO_GRACE_TICKS) return { fail: `out of ${ammo}`, code: 'out-of-ammo' };
    } else ctx.memory.noAmmoSinceTick = null;
    if (now - startedAt > ctx.params.fightTicks) {
        const p = state.player;
        return {
            fail: `fight lasted over ${ctx.params.fightTicks} ticks at (${p?.worldX},${p?.worldZ})`,
            code: 'fight-too-long',
        };
    }
    ctx.memory.fought = true;
    noteEngaged(ctx, state);
    observeGround(ctx, state);
    noteSwing(ctx, state);
    const { stopOnDialog } = ctx.params;
    if (ctx.params.wilderness) yield* breakStall(ctx, state);
    const walled = walledFoe(ctx, state);
    if (walled && (yield* roundTheWall(ctx, walled))) return;
    const w = yield* wait(
        'kill',
        s =>
            !fighting(looked(ctx, s)) ||
            // `lootInGap`: the bot has just swung, and there is something to take or bury before the next one.
            gapDue(ctx, s) ||
            // `takeDrop`: auto-retaliate may carry the fight on to another NPC the tick this one dies.
            dropDue(ctx, s) ||
            wantsToEat(s, ctx.params) ||
            prayerChoice(s, ctx.params).kind !== 'none' ||
            !!finishDue(ctx, s) ||
            attackLost(ctx, s) ||
            taskOver(ctx, s) ||
            !!walledFoe(ctx, s) ||
            (stopOnDialog && s.dialog.isOpen),
        FIGHT_SLICE_TICKS,
    );
    // The fight being timed is over; a later fight starts a fresh clock.
    if (!fighting(w.state)) ctx.memory.fightStartedAtTick = null;
    observeGround(ctx, w.state);
    const ended = ctx.memory.fightTarget;
    settleKill(ctx, w.state);
    // The kill reaches the bot a tick or so before its drop: the NPC is listed at 0 HP and leaves the list as the drop
    // spawns. Wait for that, or the next step starts a walk to another target and leaves the drop behind.
    const dying = ended && w.state.nearbyNpcs.find(n => sameNpc(n, ended));
    const waits = waitsForDrops(ctx.params) && !goesOn(ctx, w.state) && !paysOwed(ctx, w.state);
    if (dying && npcDead(dying) && !fighting(w.state) && waits) {
        // `lootInGap`: or until the kill's Slayer credit shows that it was not the task's last.
        const gone = yield* wait(
            'drop after the kill',
            s => !stillListed(looked(ctx, s), ended) || goesOn(ctx, s),
            DROP_LAG_TICKS,
        );
        observeGround(ctx, gone.state);
    }
    // The fight's end (Sir Mordred's scripted death) reaches the bot a tick or so before the dialog it opens; an attack
    // sent in that gap closes the dialog before the plan's `talk` can answer it. Give the dialog a moment to show.
    if (stopOnDialog && !fighting(w.state) && !w.state.dialog.isOpen)
        yield* wait(
            'dialog after the fight',
            st => st.dialog.isOpen,
            // From 0 HP on, the script's own death comes first.
            DIALOG_LAG_TICKS + (dying && npcDead(dying) ? DROP_LAG_TICKS : 0),
        );
}

/**
 * The server refused the attack sent last for a fight that was still on (the last NPC's death not yet run, or another
 * attacker), and nothing has been hit since: the client goes on showing the target, but the attack is gone.
 */
export function attackLost(ctx: Ctx, s: BotWorldState): boolean {
    const { sent, refusedFight } = ctx.memory.refusals;
    if (blockedOverFence(ctx, s)) return true;
    if (refusedFight && s.player?.combat.targetIndex === refusedFight.index && totalXp(s) === refusedFight.xp)
        return true;
    return !!sent && totalXp(s) === sent.xp && fightRefusal(s, sent.cursor) !== null;
}

/** A shot over the fence that never left: the server has no line to the target and waits for one, while the client shows a fight. */
const blockedOverFence = (ctx: Ctx, s: BotWorldState): boolean =>
    ctx.params.overFence && !!ctx.params.ammo && shotBlocked(ctx.memory.refusals, s, ammoLeft(s, ctx.params.ammo));

/** The Slayer task's last kill is in and the run may leave a fight: what it has just clicked is not worth a kill. */
export const taskOver = (ctx: Ctx, s: BotWorldState): boolean =>
    ctx.params.stopOnTaskComplete && ctx.params.handOver && taskCompleted(s, ctx.startTick);

/** Gets to an NPC the client cannot route to, when a shut door stands in the way (actions/approach.ts). */
function approachNpc(ctx: Ctx, npc: NearbyNpc) {
    return approach(ctx, npc.name, npcTarget(ctx, npc.index), { reserveTicks: AFTER_WALK_TICKS, doorOnly: true });
}

/** The nearest cut-off target with a shut door on the way: a nearer penned one does not hide it. */
function behindShutDoor(ctx: Ctx): NearbyNpc | undefined {
    const paths = ctx.pathfinder ?? collisionPaths;
    const s = ctx.state();
    return cutOffTargets(s, ctx.params).find(
        n => decideApproach(paths, s, n.name, npcTarget(ctx, n.index)(), true).kind === 'walk',
    );
}

/**
 * bot.attack's walk to a far NPC, then the attack op; a failed walk reads as upstream's out-of-reach. The walk
 * arrives by tile distance, so a melee attack approaches an NPC still cut off after it (behind a shut door).
 */
export function* walkAndAttack(
    ctx: Ctx,
    npc: NearbyNpc,
): Op<{ ok: true } | { ok: false; message: string; reason?: ReasonOf<AttackResult> }> {
    // The attack op walks by itself, on the NPC's heels and with no tick between arriving and clicking. A target behind a
    // fence has no tile to walk to: there too the server closes in as far as the shot needs.
    const byOp = needsReach(ctx.params)
        ? npc.reachable === true && npc.distance <= ATTACK_BY_OP_WITHIN
        : ctx.params.overFence === true && npc.reachable === false;
    if (npc.distance > ATTACK_WALK_BEYOND && !byOp) {
        const walked = yield* walkTo(ctx, npc.x, npc.z, ATTACK_WALK_BEYOND, { reserveTicks: AFTER_WALK_TICKS });
        if (!walked.ok) return { ok: false, message: `Cannot reach ${npc.name}: ${walked.message}` };
    }
    if (needsReach(ctx.params)) {
        const near = yield* approachNpc(ctx, npc);
        // Only a walk that failed withholds the attack: with no door or no way the op goes out and the server answers.
        if (!near.ok && (near.reason === 'walk-failed' || near.reason === 'still-unreachable'))
            return { ok: false, message: `Cannot reach ${npc.name}: ${near.message}` };
    }
    ctx.memory.fought = true;
    // Something may have turned on the bot during the walk: then it is the only one the server lets it attack.
    const foe = attackerNow(ctx) ?? npc;
    noteAttack(ctx.memory.refusals, ctx.state(), foe, ctx.params.ammo ? ammoLeft(ctx.state(), ctx.params.ammo) : 0);
    const sent = yield* attack(ctx, foe);
    // A server refusal is judged from its message; `cant-reach` can be the client's own, with none.
    if (!sent.ok) yield* judgeRefusals(ctx, sent.reason === 'cant-reach');
    return sent;
}

/** `observed`, with the bot's last swing and the last kill's credit brought up to date too. */
function looked(ctx: Ctx, s: BotWorldState): BotWorldState {
    noteSwing(ctx, observed(ctx, s));
    return s;
}

/** The foe of a fight broken off for a take or a bury may be attacked again: it lives, nobody else has it, and nothing goes first. */
function stillOurs(ctx: Ctx, foe: NearbyNpc): NearbyNpc | undefined {
    const s = ctx.state();
    if (wantsToEat(s, ctx.params) || lowForAttackers(s) || taskCompleted(s, ctx.startTick)) return undefined;
    const npc = s.nearbyNpcs.find(n => sameNpc(n, foe));
    if (!npc || npcDead(npc)) return undefined;
    return !npc.inCombat || attackers(s).some(n => n.index === npc.index) ? npc : undefined;
}

/**
 * Behind a take or a bury between two swings (`lootInGap`): attacks `foe` again. It may have died meanwhile of the swing before: its
 * kill is noted here, so that its drop is waited for or owed as any other's. With no attack made the steps choose as ever.
 */
export function* backToFight(ctx: Ctx, foe: NearbyNpc | undefined): Op<Outcome> {
    looked(ctx, ctx.state());
    settleKill(ctx);
    if (!foe || !stillOurs(ctx, foe)) return;
    // A flick due now would drop the attack and, with no target on, send none: it goes first.
    if (ticksSinceFlick(ctx.params, ctx.state().tick) >= FLICK_PERIOD_TICKS) yield* flickAhead(ctx.params, ctx.state());
    const npc = stillOurs(ctx, foe);
    if (!npc) return;
    noteAttack(ctx.memory.refusals, ctx.state(), npc);
    const sent = yield* attack(ctx, npc);
    if (sent.ok) return;
    yield* log(`attack ${npc.name} again failed: ${sent.message}`);
    yield* judgeRefusals(ctx, sent.reason === 'cant-reach');
    return attackFailed(ctx, othersDoing(sent.reason), sent.message);
}

/**
 * Judges the attack or cast noted last (./refusals.ts), logging an NPC it now passes over. XP gained ends the fail
 * streaks, the losses to other players and the looks for a target; nothing else does, as an attack that has begun may yet
 * be refused.
 */
export function* judgeRefusals(ctx: Ctx, failed = false): Op<Verdict | null> {
    const verdict = judgeAttack(ctx.memory.refusals, ctx.state(), failed);
    if (verdict?.passedOver) {
        ctx.tally('passed over');
        yield* log(passedOverLine(verdict.passedOver));
    }
    if (verdict?.kind === 'gained') {
        attackFails(ctx).clear(ctx);
        gainedOne(ctx);
        ctx.streak('noTarget').reset();
    }
    return verdict;
}

const attackFails = (ctx: Ctx) => (ctx.params.skill === 'Magic' ? CAST_FAILS : ATTACK_FAILS);

/**
 * Counts an attack or cast that came to nothing: another player's fight or kill under the lost rule (lib/lost.ts), any
 * other, the bot's own `under-attack` among them, on the fail streak. The run's failure once either is at its end. XP
 * since the last one starts both again, whatever won it: a refusal uses up the noted attack (judgeAttack), so what
 * auto-retaliate then kills is no noted attack's gain.
 */
export function attackFailed(ctx: Ctx, others: boolean, message: string): { fail: string; code?: string } | undefined {
    const m = ctx.memory.refusals;
    const xp = totalXp(ctx.state());
    if (m.missXp !== null && xp > m.missXp) {
        attackFails(ctx).clear(ctx);
        gainedOne(ctx);
    }
    m.missXp = xp;
    const failed = others ? lostOne(ctx, message) : attackFails(ctx).miss(ctx, message);
    // Refused for an attacker outside the area that was gone for in vain: the same fight again would end the same.
    return failed && triedInVain(ctx, ctx.state()) ? { ...failed, code: 'losing-fight' } : failed;
}
/** Another player's doing, by the op's own reason. */
export const othersDoing = (reason?: string): boolean => reason === 'others-fight' || reason === 'target-gone';

const locked = (ctx: Ctx): boolean => lockedOut(ctx.memory.refusals, ctx.state());

/**
 * The params the pick goes by: under a lock the one hitting the bot is fought whatever `fightBack` says, as no other can
 * be. One the pick may not take (too strong, out of reach) leaves the target, whose refusals then end the run.
 */
const pickParams = (ctx: Ctx): CombatParams => (locked(ctx) ? { ...ctx.params, fightBack: true } : ctx.params);

/**
 * The NPC attacking the bot that it may fight. Under a lock never the one just refused: the server refuses every NPC but
 * the one hitting the bot, so of two that face it the other is meant.
 */
function attackerNow(ctx: Ctx): NearbyNpc | undefined {
    const s = withoutGivenUp(ctx, ctx.state());
    const held = outsideFoe(ctx);
    if (held) return held;
    if (!locked(ctx)) return attackingTarget(s, ctx.params);
    const refused = ctx.memory.refusals.refusedFight?.index;
    return attackingTarget({ ...s, nearbyNpcs: s.nearbyNpcs.filter(n => n.index !== refused) }, pickParams(ctx));
}

/** The attacker outside the area the bot is out for (./outside.ts), but for the one a lock has just refused. */
function outsideFoe(ctx: Ctx): NearbyNpc | undefined {
    // No state is read while there is none: a replay counts the reads.
    if (!ctx.memory.outside) return undefined;
    const held = heldOutside(ctx, ctx.state());
    return locked(ctx) && held?.index === ctx.memory.refusals.refusedFight?.index ? undefined : held;
}

/** Ticks before the next try after a failed one: under a lock with nothing to fight, time for it to pass. */
export const retryTicks = (ctx: Ctx): number =>
    locked(ctx) && !attackerNow(ctx) ? LOCKED_RETRY_TICKS : ATTACK_RETRY_TICKS;

/**
 * The NPC to act on: `engaged` if given, else the nearest free in-limit one. With none, `outcome` is what
 * the step returns: a fail (only too-strong targets, or none for NO_TARGET_LIMIT looks), or nothing, after a
 * walk to a melee target behind a shut door or else after a short wait.
 */
export function* chooseTarget(ctx: Ctx, engaged?: NearbyNpc): Op<{ target: NearbyNpc } | { outcome: Outcome }> {
    if (blockedOverFence(ctx, ctx.state())) passOverBlocked(ctx.memory.refusals, ctx.state());
    // A refusal the attack op did not see: that of a target it had to walk to.
    const verdict = yield* judgeRefusals(ctx);
    if (verdict && verdict.kind !== 'gained') {
        const failed =
            verdict.kind === 'refused' ? undefined : attackFailed(ctx, verdict.kind === 'lost', verdict.message);
        if (failed) return { outcome: failed };
        // The op took the refused target, still shown from the last try, for a start: the wait it did not make is made here.
        if (locked(ctx) && !attackerNow(ctx)) {
            yield* ticks(retryTicks(ctx));
            return { outcome: undefined };
        }
    }
    // Under a lock the target the bot still faces is the refused one.
    const kept = locked(ctx) ? undefined : engaged;
    const params = pickParams(ctx);
    // An NPC refused several times over is passed over only while there is another.
    const seen = () => withoutGivenUp(ctx, ctx.state());
    const others = kept ? undefined : pickTarget(withoutRefused(ctx.memory.refusals, seen()), params);
    const picked = kept ? undefined : others?.target ? others : pickTarget(seen(), params);
    const target = kept ?? (locked(ctx) ? attackerNow(ctx) : outsideFoe(ctx)) ?? picked?.target;
    const noTarget = ctx.streak('noTarget');
    if (!kept && busyInRange(ctx.state(), ctx.params).length) ctx.tally('busy skipped');
    if (target) {
        noTarget.reset();
        if (!inArea(ctx.params.area, target)) noteOutside(ctx, ctx.state(), target, !returnToAreaBase.when(ctx));
        return { target };
    }
    if (picked?.tooStrong) {
        const limitLabel = cappedWithoutFood(ctx.state(), ctx.params)
            ? `no-food limit ${picked.limit} (no food held; restock)`
            : `limit ${picked.limit}`;
        return {
            outcome: {
                fail: `${picked.tooStrong.name} is level ${picked.tooStrong.combatLevel}, above the ${limitLabel}`,
                code: 'too-strong',
            },
        };
    }
    const { tick } = ctx.state();
    // The only one there is attacked for as long as it takes. Of several, one that refused is passed over as above, and with
    // every one of them in another's fight the wait below runs out.
    const all = busyTargets(ctx.state(), ctx.params);
    const busy = all.length > 1 ? busyTargets(withoutRefused(ctx.memory.refusals, ctx.state()), ctx.params)[0] : all[0];
    if (busy && tick - (ctx.memory.loneTriedAt ?? -Infinity) >= LONE_RETRY_TICKS) {
        ctx.memory.loneTriedAt = tick;
        ctx.tally('busy tried');
        if (all.length === 1) noTarget.reset();
        return { target: busy };
    }
    const cutOff = needsReach(ctx.params) ? behindShutDoor(ctx) : undefined;
    if (cutOff) {
        const near = yield* approachNpc(ctx, cutOff);
        if (near.ok) return { outcome: undefined };
        yield* log(`walk to the unreachable ${cutOff.name} failed (${near.reason}): ${near.message}`);
    }
    const lookLimit = Math.max(NO_TARGET_LIMIT, Math.ceil(ctx.params.respawnWaitTicks / NO_TARGET_WAIT_TICKS));
    const looks = noTarget.add();
    if (looks >= lookLimit)
        return {
            outcome: {
                fail: orOthers(
                    ctx,
                    ctx.memory.areaWatch,
                    `${NO_FREE_REACHABLE} ${targetLabel(ctx.params)} ${ctx.params.targetRange === 'visible' ? 'in view' : 'in the area'}`,
                ),
                // A run that never fought nor killed: the area is empty or walled off (a plan moves on from it).
                ...(ctx.memory.kills === 0 && !ctx.memory.fought && { code: NOTHING_REACHED }),
            },
        };
    // Other players have the preferred targets: from the centre of the area the others are in view too. A run that began at the
    // area's edge (a restart) goes there once as well, else it would wait where it sees none of them.
    const { area, prefer } = ctx.params;
    if ((prefer && ctx.distanceTo(area.x, area.z) > LOOKOUT_TILES) || (looks === 1 && beganAside(ctx))) {
        const failure = yield* walkToArea(ctx, area);
        return { outcome: failure ? { fail: failure } : undefined };
    }
    observeGround(ctx, ctx.state());
    yield* trackIdle(ctx, ctx.memory.areaWatch, s => outsideTarget(s, ctx.params), ticks(NO_TARGET_WAIT_TICKS));
    observeGround(ctx, ctx.state());
    return { outcome: undefined };
}

/** How near the area's centre a bot with a `prefer` waits for a target: the walk there ends within 3 tiles (straight-line, so up to 4.3). */
const LOOKOUT_TILES = 5;

/** The client is sent the NPCs within this many tiles of the bot. */
const NPC_VIEW_TILES = 15;

/**
 * The run has fought nothing yet and stands outside its area (by no more than combat's reach, or `returnToArea` had walked it back), or
 * too far from its middle to see what is there. Not one that fights from a distance: it may keep that on purpose.
 */
function beganAside(ctx: Ctx): boolean {
    const { area } = ctx.params;
    const { player } = ctx.state();
    if (!player || !needsReach(ctx.params) || ctx.memory.fought || ctx.memory.kills > 0) return false;
    const at = { x: player.worldX, z: player.worldZ };
    return !inArea(area, at) || !inArea({ x: area.x, z: area.z, radius: NPC_VIEW_TILES }, at);
}

/** Drops the cast count once the NPC it counts is gone, so a respawn reusing its index starts afresh. */
export function forgetGoneCastTarget(ctx: Ctx, state: BotWorldState) {
    const tracked = ctx.memory.castTarget;
    if (tracked && !state.nearbyNpcs.some(n => n.index === tracked.index)) ctx.memory.castTarget = null;
}

/** Counts one more cast at `target` and returns the casts so far at it. */
export function countCast(ctx: Ctx, target: NearbyNpc) {
    const prev = ctx.memory.castTarget;
    const casts = prev?.index === target.index ? prev.casts + 1 : 1;
    ctx.memory.castTarget = { index: target.index, casts };
    return casts;
}

const returnToAreaBase = returnToAreaStep<CombatParams>(params => params.area);
/**
 * The walk back to the area. In `visible` mode the bot may have chased targets out of it: it keeps going
 * after what it sees (a target, or loot to pick up) and walks back only when there is none. In `area` mode it stays out for
 * the attacker it went out for (./outside.ts): walked back, it would only set out again.
 */
export const returnToArea: Step<CombatParams, CombatMemory> = {
    ...returnToAreaBase,
    // It may run mid-fight (`area` mode), where a flick's re-attack would turn the bot back.
    *run(ctx: Ctx) {
        const { area, prefer, spells } = ctx.params;
        const failure = yield* withoutReattack(ctx.params, walkToArea(ctx, prefer ?? area, undefined, { spells }));
        return failure ? { fail: failure } : undefined;
    },
    when: (ctx: Ctx) =>
        returnToAreaBase.when(ctx) &&
        (ctx.params.targetRange === 'area'
            ? !outsideFoe(ctx)
            : !fighting(ctx.state()) &&
              attackers(ctx.state()).length === 0 &&
              !pickTarget(ctx.state(), ctx.params).target &&
              wantedGroundItems(ctx).length === 0),
};

/** A `wilderness` fight whose combat XP has not moved for STALL_TICKS: walk to the area's centre (see STALL_TICKS). */
function* breakStall(ctx: Ctx, state: BotWorldState): Op<void> {
    const xp = findSkill(state, skillNow(state, ctx.params))?.experience ?? 0;
    const mark = ctx.memory.xpMark;
    if (!mark || mark.xp !== xp || state.tick - mark.tick > STALL_MARK_STALE_TICKS) {
        ctx.memory.xpMark = { xp, tick: state.tick };
        return;
    }
    if (state.tick - mark.tick < STALL_TICKS) return;
    ctx.memory.xpMark = { xp, tick: state.tick };
    const { area } = ctx.params;
    yield* log(
        `no ${skillNow(state, ctx.params)} XP for ${STALL_TICKS} ticks in a fight: stepping back to (${area.x},${area.z})`,
    );
    yield* withoutReattack(ctx.params, walkTo(ctx, area.x, area.z, 2, { reserveTicks: FIGHT_SLICE_TICKS }));
}
