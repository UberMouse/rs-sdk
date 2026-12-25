// The ends of a run: its ticks, its kills, no attacker left, the Slayer task done, the arrows gone.
import { wait } from '../../core/op';
import { exactName } from '../../lib/util';
import { killsSoFar, settleKill, taskOver } from './fight';
import { ammoLeft, wantedGroundItems } from './loot';
import { type CombatStep, NO_ATTACKER_GRACE_TICKS } from './params';
import { fighting, pickTarget, taskCompleted } from './targets';

export const timeUp: CombatStep = {
    name: 'time-up',
    when: ctx => {
        const { maxTicks } = ctx.params;
        return maxTicks !== undefined && ctx.state().tick - ctx.startTick >= maxTicks;
    },
    run(ctx) {
        settleKill(ctx);
        return { done: `${ctx.params.maxTicks} ticks up; ${ctx.memory.kills} kills`, code: 'time-up' };
    },
};

export const killsReached: CombatStep = {
    name: 'kills-reached',
    // After `loot`, so the last kill's drops are taken first; not while a fight is on, unless the caller leaves it.
    when: ctx => {
        const { kills, handOver } = ctx.params;
        return kills !== undefined && (handOver || !fighting(ctx.state())) && killsSoFar(ctx, ctx.state()) >= kills;
    },
    run(ctx) {
        settleKill(ctx);
        return { done: `${ctx.memory.kills} kills of ${ctx.params.target}`, code: 'kills' };
    },
};

export const noAttackers: CombatStep = {
    name: 'no-attackers',
    // `onlyAttackers`: the fight is over and no target of the task faces the bot any more.
    when: ctx => ctx.params.onlyAttackers && !fighting(ctx.state()) && !pickTarget(ctx.state(), ctx.params).target,
    *run(ctx) {
        // They arrive one after another: another may turn on the bot a moment after the last fell.
        const w = yield* wait(
            'another attacker',
            s => pickTarget(s, ctx.params).target !== undefined,
            NO_ATTACKER_GRACE_TICKS,
        );
        if (w.kind === 'met') return;
        settleKill(ctx);
        return {
            done: `no ${ctx.params.target} attacks the bot; ${ctx.memory.kills} kills`,
            code: 'no-attackers',
        };
    },
};

export const taskComplete: CombatStep = {
    name: 'task-complete',
    when: ctx =>
        taskOver(ctx, ctx.state()) ||
        (ctx.params.stopOnTaskComplete && !fighting(ctx.state()) && taskCompleted(ctx.state(), ctx.startTick)),
    run(ctx) {
        settleKill(ctx);
        return {
            done: `Slayer task complete (${ctx.params.target})`,
            code: 'task-complete',
        };
    },
};

export const outOfAmmo: CombatStep = {
    name: 'out-of-ammo',
    // Fallen arrows that `loot` would collect are worth a kill and a pickup first: mid-fight the step
    // waits for the kill (the fight timeout bounds it) when the arrow is on the loot list.
    when: ctx => {
        const { skill, ammo, loot } = ctx.params;
        if (skill !== 'Ranged' || !ammo || ammoLeft(ctx.state(), ammo) > 0) return false;
        if (ctx.state().player?.combat.inCombat) return !loot.some(n => exactName(n).test(ammo));
        return wantedGroundItems(ctx).length === 0;
    },
    run: ctx => ({ fail: `out of ${ctx.params.ammo}`, code: 'out-of-ammo' }),
};
