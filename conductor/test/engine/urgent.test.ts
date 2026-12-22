// Once the bot's life is at stake, nothing waits: not a dialog guard ahead of the low-HP guard, and nothing between a
// failed run and its epilogue. From conductor5s's Jogre run (2026-12-22T12-34-17-245Z-combat): 12/45 HP, no food, a
// level-up box up. The dialog guard clicked for 2 ticks before low-hp could decide, then the result waited 2 s for the
// tick-rate measurement while the Jogre took HP from 12 to 4; the epilogue started there and the bot died walking.
import { describe, expect, test } from 'bun:test';
import { log, ticks } from '../../core/op';
import type { TickRateSource } from '../../lib/tick-rate';
import { definePlan, phase } from '../../lib/plan';
import { defineTask } from '../../lib/task';
import { z } from 'zod/v4';
import { simulatePlan } from '../simulate';
import { world, type World } from '../world';
import { runTask } from './harness';

const LEVEL_UP = { text: 'Congratulations, you just advanced a Strength level.' };
/** A measurement that is still going when the run ends. */
const unmeasured: TickRateSource = { get: () => undefined, done: new Promise(() => {}) };

const attacked = (hp: number) =>
    world()
        .player({ at: { x: 2849, z: 9517 }, hp, maxHp: 45, inCombat: true, combatLevel: 58 })
        .npc('Jogre', 2849, 9516, { index: 4037, combatLevel: 53, attacking: true });

/** Fights until something stops it. */
const fight = {
    name: 'fight',
    when: () => true,
    *run() {
        yield* log('fighting');
        yield* ticks(20);
        return { done: 'fought' };
    },
};
/** The run starts in peace (the engine refuses one in combat); the fight is on from the second state. */
const run = (states: World[], tickRate: TickRateSource | null = unmeasured) =>
    runTask(
        [fight],
        [world().player({ at: { x: 2849, z: 9517 }, hp: 45, maxHp: 45 }), ...states].map((w, i) => w.tick(i).build()),
        { ...(tickRate && { tickRate }) },
    );
const withTrout = (w: World) => w.inv('Trout', 1, { id: 333 });
const clicks = (sends: string[]) => sends.filter(r => r.includes('dialog'));
describe('a level-up box and the low-HP guard', () => {
    test('no food in a fight: the run fails on that tick, with no click and no wait for the tick rate', async () => {
        const r = await run([attacked(12).dialog(LEVEL_UP)]);
        expect(r.result).toMatchObject({
            status: 'failed',
            reason: 'interrupt:low-hp: hp 12/45 at (2849,9517), no food',
        });
        expect(r.sends).toEqual([]);
        expect(r.driver.state().tick).toBe(1);
        expect(r.result.tickMsUnknown).toBe(true);
    });

    test('with food: the eat is the first send', async () => {
        const hurt = withTrout(attacked(12)).dialog(LEVEL_UP);
        const r = await run([hurt, attacked(19), attacked(19)], null);
        expect(r.sends[0]).toContain('Trout');
        expect(clicks(r.sends)).toEqual([]);
    });

    test('HP dropping while the dialog guard waits on its click: the eat does not wait for it', async () => {
        const up = withTrout(attacked(30)).dialog(LEVEL_UP);
        const low = withTrout(attacked(12)).dialog(LEVEL_UP);
        const r = await run([up, up, low, low, attacked(19)], null);
        expect(r.sends[1]).toContain('Trout');
        const fired = r.events.find(e => e.msg === 'guard interrupt:low-hp (abort)');
        expect(fired?.data).toMatchObject({ tick: 3 });
    });

    test('no food out of a fight: the box is closed, or no health would come back', async () => {
        const alone = world().player({ at: { x: 2849, z: 9517 }, hp: 12, maxHp: 45 });
        const r = await run([alone.dialog(LEVEL_UP), alone, alone.player({ hp: 30 })], null);
        expect(clicks(r.sends)).toHaveLength(1);
        expect(r.result.status).toBe('done');
    });
});

test("a plan's failed result does not wait for the tick rate either", async () => {
    const task = defineTask({ name: 'fight', description: 'fights', params: z.object({}), steps: [fight] });
    const r = await simulatePlan(definePlan({ name: 'test-plan', phases: [phase(task, {})], until: () => false }), {
        timeline: [world().player({ hp: 45, maxHp: 45 }), attacked(12)].map((w, i) => w.tick(i).build()),
        tickRate: unmeasured,
    });
    expect(r.result).toMatchObject({ status: 'failed', tickMsUnknown: true });
});
