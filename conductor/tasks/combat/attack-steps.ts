// The steps that hit: the item that finishes a gargoyle or rockslug, the cast, and the melee or bow attack.
import type { BotWorldState, NearbyNpc } from '../../../sdk/types';
import { cast, CAST_RESEND_TICKS } from '../../actions/cast';
import { useItemOnNpc } from '../../actions/use';
import { log, ticks, wait } from '../../core/op';
import { withoutFlick } from '../../lib/prayer-flick';
import { COMBAT_SPELLS } from '../../lib/spells';
import { exactName } from '../../lib/util';
import {
    attackFailed,
    attackLost,
    chooseTarget,
    judgeRefusals,
    noteEngaged,
    othersDoing,
    retryTicks,
    setFightTarget,
    settleKill,
    waitForKill,
    walkAndAttack,
} from './fight';
import { noteCast, notePackFull, observed, observeGround, skippedLootLines } from './loot';
import { lookOutside } from './outside';
import {
    ATTACK_RETRY_TICKS,
    CASTS_PER_TARGET_LIMIT,
    type CombatStep,
    type Ctx,
    FINISH_FAILS,
    FINISHER_MESSAGE,
    NO_PLAYER_WAIT_TICKS,
} from './params';
import { noteAttack, paidLast } from './refusals';
import { fighting, finishDue, lastCastAt, matches } from './targets';

export const finishByItem: CombatStep = {
    name: 'finish',
    // The fight's wait wakes on this too, so the use lands while the target is still at finishing HP.
    when: ctx => !!finishDue(ctx, ctx.state()),
    *run(ctx) {
        const due = finishDue(ctx, ctx.state());
        if (!due) return;
        // The item may kill before any wait saw the fight: the kill still counts.
        noteEngaged(ctx, ctx.state());
        const item = ctx.state().inventory.find(i => exactName(due.item).test(i.name));
        if (!item)
            return {
                fail: `out of ${due.item} with a ${due.npc.name} at ${due.npc.hp} HP`,
                code: 'no-finisher',
            };
        const r = yield* useItemOnNpc(ctx, item, due.npc, FINISHER_MESSAGE);
        if (r.ok) {
            FINISH_FAILS.clear(ctx);
            ctx.memory.finishedUse = { index: due.npc.index, tick: ctx.state().tick };
            yield* log(`${item.name} used on ${due.npc.name} at ${due.npc.hp} HP`);
            return;
        }
        const failed = FINISH_FAILS.miss(ctx, r.message);
        if (failed) return failed;
        yield* ticks(ATTACK_RETRY_TICKS);
    },
};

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

/** The NPC of the last cast, to be cast at again: not after a cast that was refused or not paid, nor while the bot is out for an attacker. */
function ownLastCast(ctx: Ctx, state: BotWorldState) {
    const { castTarget, refusals, outside } = ctx.memory;
    if (!castTarget || outside || !paidLast(refusals, castTarget.index)) return undefined;
    return lastCastAt(state, ctx.params, castTarget.index);
}

export const castSpell: CombatStep = {
    name: 'cast',
    when: ctx => ctx.params.skill === 'Magic',
    *run(ctx) {
        const { spell: name } = ctx.params;
        // Unreachable: preflight refuses Magic without a spell. Kept to narrow the type.
        if (!name) return { fail: 'no spell to cast' };
        const state = ctx.state();
        const p = state.player;
        if (!p) {
            yield* ticks(NO_PLAYER_WAIT_TICKS);
            return;
        }
        observeGround(ctx, state);
        settleKill(ctx, state);
        notePackFull(ctx);
        for (const line of skippedLootLines(ctx)) yield* log(line);
        forgetGoneCastTarget(ctx, state);
        // The wait is here, not after the cast, so what the steps above do falls inside the server's delay.
        const last = ctx.memory.lastCast;
        const early = last ? last.tick + CAST_RESEND_TICKS - state.tick : 0;
        if (last && early > 0 && state.nearbyNpcs.some(n => n.index === last.index)) {
            yield* wait('cast delay', s => !observed(ctx, s).nearbyNpcs.some(n => n.index === last.index), early);
            return;
        }
        // Keep casting at the NPC the bot is already fighting, or cast at last; else pick a free one.
        const engaged =
            p.combat.targetType === 'npc'
                ? state.nearbyNpcs.find(n => n.index === p.combat.targetIndex && matches(n, ctx.params))
                : ownLastCast(ctx, state);
        const chosen = yield* chooseTarget(ctx, engaged);
        if (!('target' in chosen)) return chosen.outcome;
        const { target } = chosen;
        setFightTarget(ctx, state, target);
        observeGround(ctx, state);

        ctx.memory.fought = true;
        noteAttack(ctx.memory.refusals, ctx.state(), target);
        // A prayer click drops a cast that waits (out of range, or sent after its target died early): none
        // while it is on, one just before it.
        const attempt = cast(ctx, target, COMBAT_SPELLS[name].component, name);
        const r = yield* ctx.params.flick ? withoutFlick(ctx.params, ctx.state(), attempt) : attempt;
        yield* judgeRefusals(ctx, !r.ok && r.reason === 'cant-reach');
        if (r.ok) {
            const casts = countCast(ctx, target);
            if (casts >= CASTS_PER_TARGET_LIMIT)
                return {
                    fail: `${casts} casts did not kill ${target.name} at (${target.x},${target.z})`,
                    code: 'fight-too-long',
                };
            ctx.memory.lastCast = { tick: ctx.state().tick, index: target.index };
            noteCast(ctx, ctx.state(), target);
            return;
        }
        if (r.reason === 'no-runes') return { fail: `out of runes for ${name}: ${r.message}`, code: 'out-of-runes' };
        if (r.reason === 'level') return { fail: r.message };
        yield* log(`cast ${name} on ${target.name} failed: ${r.message}`);
        const failed = attackFailed(ctx, othersDoing(r.reason), r.message);
        if (failed) return failed;
        yield* ticks(retryTicks(ctx));
    },
};

export const fight: CombatStep = {
    name: 'fight',
    when: () => true,
    *run(ctx) {
        const state = ctx.state();
        const p = state.player;
        if (!p) {
            yield* ticks(NO_PLAYER_WAIT_TICKS);
            return;
        }
        settleKill(ctx, state);
        const fruitless = lookOutside(ctx, state);
        if (fruitless) return fruitless;
        notePackFull(ctx);
        for (const line of skippedLootLines(ctx)) yield* log(line);
        if (fighting(state) && !attackLost(ctx, state)) return yield* waitForKill(ctx);
        ctx.memory.fightStartedAtTick = null;

        const chosen = yield* chooseTarget(ctx);
        if (!('target' in chosen)) return chosen.outcome;
        const { target } = chosen;

        const result = yield* walkAndAttack(ctx, target);
        // Begun is not yet a gain: the refusal may still come, once the bot is there (chooseTarget).
        if (result.ok) return;
        yield* log(`attack ${target.name} failed: ${result.message}`);
        const failed = attackFailed(ctx, othersDoing(result.reason), result.message);
        if (failed) return failed;
        yield* ticks(retryTicks(ctx));
    },
};
