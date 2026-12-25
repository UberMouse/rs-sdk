// Taking what a kill leaves: the pickup, burying bones, and what a full pack does about it. What is wanted is loot.ts's.
import type { GroundItem } from '../../../sdk/types';
import { drop } from '../../actions/drop';
import { eat, EAT_ATTEMPT_TICKS } from '../../actions/eat';
import { pickup } from '../../actions/pickup';
import { log, type Op, send, wait } from '../../core/op';
import { flickAhead, withRetake } from '../../lib/prayer-flick';
import type { Outcome } from '../../lib/task';
import { exactName } from '../../lib/util';
import { backToFight, settleKill } from './fight';
import { buryNow, dropDue, gapFoe, gapLoot, gapRoom, goesOn, noteSwing } from './gap';
import {
    BURY_OPTION,
    countBones,
    isBones,
    killDropItems,
    listedFood,
    LOOT_SKIP_TAG,
    lootKey,
    notePackFull,
    observed,
    observeGround,
    packBlocksLoot,
    packFullLine,
    packSummary,
    roomFoodReserve,
    roomGift,
    stillListed,
    unlootable,
    wantedGroundItems,
    worthRoom,
} from './loot';
import {
    BURY_FAILS,
    BURY_WAIT_TICKS,
    type CombatParams,
    type CombatStep,
    type Ctx,
    DROP_LAG_TICKS,
    LOOT_FAIL_LIMIT,
    LOOT_GIVE_UP_COOLDOWN_TICKS,
    LOOT_SKIP_TICKS,
    MAKE_ROOM_FAILS,
} from './params';
import { nothingFighting } from './targets';

/** The run's failure for wanted loot the pack cannot take. */
function packFullFail(ctx: Ctx, name: string, why: string): Outcome {
    settleKill(ctx);
    notePackFull(ctx);
    return { fail: `pack full: can't loot ${name} (${why}), ${ctx.memory.kills} kills`, code: 'pack-full' };
}

/** With `roomFood`, loot is left lying rather than eaten for once nothing above it is left to give. */
const roomSpent = ({ params: p, state }: Ctx) => p.roomFood !== undefined && !roomGift(state(), p);

/** The `make-room` and `no-room` steps' condition: wanted loot the full pack cannot take, `lootMakeRoom` set to one of `modes`. */
const needsRoom = (ctx: Ctx, modes: readonly CombatParams['lootMakeRoom'][]) =>
    ctx.params.onFull === 'continue' &&
    modes.includes(ctx.params.lootMakeRoom) &&
    !roomSpent(ctx) &&
    nothingFighting(ctx) &&
    worthRoom(ctx).length > 0;

/**
 * Picks up one wanted item. A failed pickup leaves it alone for LOOT_SKIP_TICKS. LOOT_FAIL_LIMIT failures with no
 * success between give the failing names up for LOOT_GIVE_UP_COOLDOWN_TICKS and the fight goes on, as long as the run
 * has picked something up since the last give-up; otherwise its loot is not coming and it fails, so a run made for the
 * loot does not fight on for nothing.
 */
function* takeLoot(ctx: Ctx, item: GroundItem): Op<Outcome> {
    const m = ctx.memory;
    // Run-scoped, not a streak: loot stops applying between failures (skipped items), which would reset a streak;
    // only a successful pickup clears it.
    const lootFails = ctx.counter('lootFails');
    settleKill(ctx);
    const r = yield* withRetake(ctx.params, item, ctx.state(), pickup(ctx, item));
    if (r.ok) {
        m.lootPicked++;
        lootFails.reset();
        m.lootFailing.clear();
        return;
    }
    const tick = ctx.state().tick;
    m.lootSkipped.set(lootKey(item), tick + LOOT_SKIP_TICKS);
    m.lootFailing.add(item.name);
    yield* log(`${LOOT_SKIP_TAG} ${item.name}: pickup failed: ${r.message}`);
    if (lootFails.add() < LOOT_FAIL_LIMIT) return;
    if (m.lootPicked === m.lootPickedAtGiveUp)
        return { fail: `looting keeps failing (last: ${r.message})`, code: 'loot-failing' };
    for (const name of m.lootFailing) {
        const times = (m.lootGivenUp.get(name.toLowerCase())?.times ?? 0) + 1;
        m.lootGivenUp.set(name.toLowerCase(), { name, until: tick + LOOT_GIVE_UP_COOLDOWN_TICKS, times });
        yield* log(
            `${LOOT_SKIP_TAG} ${name}: ${LOOT_FAIL_LIMIT} pickups in a row failed, leaving it for ${LOOT_GIVE_UP_COOLDOWN_TICKS} ticks`,
        );
    }
    m.lootPickedAtGiveUp = m.lootPicked;
    m.lootFailing.clear();
    lootFails.reset();
}

export const buryBones: CombatStep = {
    name: 'bury-bones',
    when: ctx => ctx.params.buryBones && buryNow(ctx, ctx.state()),
    *run(ctx) {
        const s = ctx.state();
        const bones = s.inventory.find(i => isBones(ctx.params, i));
        const opt = bones?.optionsWithIndex.find(o => BURY_OPTION.test(o.text));
        if (!bones || !opt) return { fail: 'bones have no Bury option' };
        const before = countBones(ctx.params, s);
        const foe = gapFoe(ctx);
        // The bury delays the player, and a flick sent meanwhile is lost: flick first (lib/prayer-flick.ts).
        yield* flickAhead(ctx.params, s);
        // No op buries: one send, and the effect (one bone fewer) is checked below.
        const sent = yield* send({
            type: 'useInventoryItem',
            slot: bones.slot,
            optionIndex: opt.opIndex,
            reason: `${opt.text} ${bones.name}`,
        });
        const buried = sent.success
            ? yield* wait('bury bones', st => countBones(ctx.params, st) < before, BURY_WAIT_TICKS)
            : null;
        if (buried?.kind !== 'met') return BURY_FAILS.missWith(ctx, 'bones did not bury');
        BURY_FAILS.clear(ctx);
        return yield* backToFight(ctx, foe);
    },
};

export const packFull: CombatStep = {
    name: 'pack-full',
    // Loot in reach but no slot to take it: end for the plan's bank phase, once the fight is over.
    when: ctx => ctx.params.onFull === 'stop' && nothingFighting(ctx) && packBlocksLoot(ctx),
    run(ctx) {
        const left = unlootable(ctx, true).length;
        settleKill(ctx);
        notePackFull(ctx);
        return { done: `pack full: ${left} wanted ground item(s) left, ${ctx.memory.kills} kills` };
    },
};

export const makeRoom: CombatStep = {
    name: 'make-room',
    // A wanted item in reach and no slot for it: give one item up (eat or drop junk) so `loot` can take it.
    // `lootInGap`: also between two swings, as an NPC that turns on the bot at once would keep it from ever being made.
    when: ctx => needsRoom(ctx, ['eat', 'drop-junk']) || !!gapRoom(ctx, ctx.state()),
    *run(ctx) {
        const item = worthRoom(ctx)[0]!;
        const state = ctx.state();
        const p = ctx.params;
        const mode = p.lootMakeRoom;
        const gift = roomGift(state, p);
        if (!gift) {
            const none =
                mode === 'eat'
                    ? `no spare food (reserve ${roomFoodReserve(p)}, ${listedFood(state, p)} held; food ${JSON.stringify(p.food)})`
                    : `no junk to drop (lootJunk ${JSON.stringify(p.lootJunk)})`;
            return packFullFail(ctx, item.name, `${none}; pack ${packSummary(state)}`);
        }
        const { item: give, how } = gift;
        const foe = gapFoe(ctx);
        yield* log(packFullLine(item, `${mode === 'eat' ? how : mode} ${give.name} to make room`));
        // A drop frees the whole slot: a stack of junk goes as a stack.
        const r = how === 'eat' ? yield* eat(ctx, give, EAT_ATTEMPT_TICKS) : yield* drop(ctx, exactName(give.name), 1);
        if (r.ok) {
            MAKE_ROOM_FAILS.clear(ctx);
            return yield* backToFight(ctx, foe);
        }
        const why = `${how} ${give.name} failed: ${r.message}`;
        // An eat with no effect is sent again: the server drops one while the player is held.
        const final = how !== 'eat' || MAKE_ROOM_FAILS.missWith(ctx, why);
        if (final) return packFullFail(ctx, item.name, why);
    },
};

export const noRoom: CombatStep = {
    name: 'no-room',
    // The `fail` mode: a wanted item in reach and no slot for it ends the run instead of fighting on unnoticed.
    when: ctx => needsRoom(ctx, ['fail']),
    *run(ctx) {
        const item = worthRoom(ctx)[0]!;
        yield* log(packFullLine(item, 'no room'));
        return packFullFail(ctx, item.name, `no room; pack ${packSummary(ctx.state())}`);
    },
};

export const lootBetweenSwings: CombatStep = {
    name: 'gap-loot',
    // `lootInGap`: the last kill's drop, from the next fight, with the bot's own swing just made.
    when: ctx => !!gapLoot(ctx, ctx.state()),
    *run(ctx) {
        observeGround(ctx, ctx.state());
        const item = gapLoot(ctx, ctx.state());
        if (!item) return;
        const foe = gapFoe(ctx);
        const failed = yield* takeLoot(ctx, item);
        if (failed) return failed;
        return yield* backToFight(ctx, foe);
    },
};

export const killDrop: CombatStep = {
    name: 'kill-drop',
    // `takeDrop`: this kill's drop before anything else, attacked or not: left to `loot`, an NPC that
    // auto-retaliate has turned to would keep it on the ground.
    // With nothing fighting and the drop already in view, `loot` takes it.
    when: ctx => dropDue(ctx) && !(nothingFighting(ctx) && wantedGroundItems(ctx).length > 0),
    *run(ctx) {
        const kill = ctx.memory.ground.lastKill!;
        // Before choosing, as `loot` does: a pile another entry joined since the last look is no longer ours.
        observeGround(ctx, ctx.state());
        if (killDropItems(ctx).length === 0) {
            // The drop spawns as the NPC leaves the list, a few ticks after it shows 0 HP.
            const w = yield* wait(
                'drop after the kill',
                s => {
                    noteSwing(ctx, observed(ctx, s));
                    return killDropItems(ctx, s).length > 0 || !stillListed(s, kill) || goesOn(ctx, s);
                },
                Math.max(1, DROP_LAG_TICKS - (ctx.state().tick - kill.tick)),
            );
            observeGround(ctx, w.state);
        }
        const item = killDropItems(ctx)[0];
        return item ? yield* takeLoot(ctx, item) : undefined;
    },
};

export const lootAfterFight: CombatStep = {
    name: 'loot',
    // Never walk off to loot while fighting, or while another NPC is attacking the bot.
    when: ctx => nothingFighting(ctx) && wantedGroundItems(ctx).length > 0,
    *run(ctx) {
        // Expired skips are dropped here, not in `when`/wantedGroundItems, which stay pure.
        const tick = ctx.state().tick;
        for (const [key, until] of ctx.memory.lootSkipped) if (until <= tick) ctx.memory.lootSkipped.delete(key);
        observeGround(ctx, ctx.state());
        const item = wantedGroundItems(ctx)[0];
        if (!item) return;
        return yield* takeLoot(ctx, item);
    },
};
