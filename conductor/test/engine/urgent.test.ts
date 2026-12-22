// Once the bot's life is at stake, nothing waits: not a dialog guard ahead of the low-HP guard, and nothing between a
// failed run and its epilogue. From conductor5s's Jogre run (2026-12-22T12-34-17-245Z-combat): 12/45 HP, no food, a
// level-up box up. The dialog guard clicked for 2 ticks before low-hp could decide, then the result waited 2 s for the
// tick-rate measurement while the Jogre took HP from 12 to 4; the epilogue started there and the bot died walking.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { type Guard, guardsUnder, interpret } from '../../core/interpret';
import { readRecording } from '../../core/drivers/recording';
import { prayerIndex } from '../../actions/prayer';
import { prayerFlickGuard } from '../../lib/prayer-flick';
import type { TaskGuard } from '../../lib/interrupts';
import { GatedSends, gateAt } from '../core/fixtures';
import combat from '../../tasks/combat';
import { replayRun } from '../../tools/lib/replay';
import { log, send, ticks } from '../../core/op';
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

describe('waiting for health with no food, out of a fight', () => {
    const alone = world().player({ at: { x: 2849, z: 9517 }, hp: 12, maxHp: 45 });
    const healed = alone.player({ hp: 30 });
    const waits = (shown: World, allow?: ('dialog' | 'interface')[]) =>
        runTask(
            [fight],
            [world().player({ at: { x: 2849, z: 9517 }, hp: 45, maxHp: 45 }), shown, alone, healed].map((w, i) =>
                w.tick(i).build(),
            ),
            { ...(allow && { allow }) },
        );
    const UNLOCK = { text: 'You can now wield Steel Weaponry!' };

    test('the page a level-up opens is closed too: regeneration waits behind any box', async () => {
        const r = await waits(alone.dialog(UNLOCK));
        expect(clicks(r.sends)).toHaveLength(1);
        expect(r.result.status).toBe('done');
    });

    test('a leftover modal is closed', async () => {
        const r = await waits(alone.modal(3000));
        expect(r.driver.commands.some(c => c.type === 'send' && c.action.type === 'closeModal')).toBe(true);
    });

    test('a choice nobody will answer now is declined', async () => {
        const r = await waits(alone.dialog({ options: ['Yes, ok.', 'No thanks.'] }));
        expect(r.sends[0]).toBe('decline stray choice');
    });

    test('a box that will not close is named when the wait gives up', async () => {
        const shown = Array.from({ length: 600 }, (_, i) =>
            alone
                .dialog(UNLOCK)
                .tick(i + 1)
                .build(),
        );
        const r = await runTask(
            [fight],
            [
                world()
                    .player({ at: { x: 2849, z: 9517 }, hp: 45, maxHp: 45 })
                    .build(),
                ...shown,
            ],
            { stuckAfterMs: 3_600_000, stepTimeoutMs: 3_600_000 },
        );
        expect(r.result.reason).toContain('not regenerating: no HP gained in 500 ticks; dialog still on the same page');
    });

    test('a run that keeps its dialog still clicks on from a level-up box to the unlock page', async () => {
        const r = await runTask(
            [fight],
            [world().player({ at: { x: 2849, z: 9517 }, hp: 45, maxHp: 45 }), alone.dialog(LEVEL_UP), healed].map(
                (w, i) => w.tick(i).build(),
            ),
            {
                allow: ['dialog'],
                react: action =>
                    action.type === 'clickDialogOption'
                        ? s => ({ ...s, dialog: alone.dialog(UNLOCK).build().dialog })
                        : undefined,
            },
        );
        expect(clicks(r.sends).length).toBeGreaterThanOrEqual(2);
    });

    test('a task that drives its own dialogs keeps them, but not a level-up box', async () => {
        expect(clicks((await waits(alone.dialog(UNLOCK), ['dialog'])).sends)).toEqual([]);
        expect(clicks((await waits(alone.dialog(LEVEL_UP), ['dialog'])).sends)).toHaveLength(1);
    });
});

/** The flick's own handler, which reads nothing of the run. */
const clickFlick =
    (g: TaskGuard): Guard['run'] =>
    s =>
        g.run(s, {} as never, {}) as ReturnType<Guard['run']>;

const guard = (name: string, more: Partial<Guard>): Guard => ({
    name,
    policy: 'suspend',
    when: () => false,
    run: () => undefined,
    ...more,
});

describe('what stays on under the low-HP guard', () => {
    const low = guard('low-hp', { policy: 'abort', urgent: true });
    const box = guard('dialog', { yieldsToUrgent: true });
    const prayer = guard('prayer-flick', {});

    test('a prayer guard runs on; a box guard does not; low HP fires inside both', () => {
        expect(guardsUnder([low, box, prayer], low)).toEqual([prayer]);
        expect(guardsUnder([low, box, prayer], prayer)).toEqual([low]);
    });

    test('HP dropping while a flick is going out: the prayer is switched back on before the eat', async () => {
        const melee = prayerIndex('Protect from Melee')!;
        const states = [45, 45, 12].map((hp, i) => {
            const s = world().player({ hp, maxHp: 45 }).tick(i).build();
            const activePrayers = Array.from({ length: 15 }, (_, p) => p === melee);
            return { ...s, prayers: { ...s.prayers, activePrayers } };
        });
        const gate = gateAt(2, 'clicked');
        const driver = new GatedSends(states, { 'Protect from Melee flick off': () => gate.promise });
        const flick = prayerFlickGuard('Protect from Melee', {});
        const eat: Guard = {
            name: 'low-hp',
            policy: 'abort',
            urgent: true,
            when: s => s.player!.hp < 20,
            *run() {
                yield* send({ type: 'useInventoryItem', slot: 0, optionIndex: 1, reason: 'eat' });
                return { done: 'ate' };
            },
        };
        await interpret(ticks(5), {
            driver,
            guards: [eat, { ...guard(flick.name, {}), when: s => flick.when(s, {} as never), run: clickFlick(flick) }],
            onTick: gate.onTick,
        });
        const sends = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
        expect(sends.slice(0, 3)).toEqual(['Protect from Melee flick off', 'Protect from Melee flick on', 'eat']);
    });
});

test('an urgent result keeps what is known of the tick rate before it is measured', async () => {
    const r = await run([attacked(12)], { ...unmeasured, known: { tickEnd: true } });
    expect(r.result).toMatchObject({ tickMsUnknown: true, tickEnd: true });
});

test('a failed run that is safe keeps its measured tick rate', async () => {
    const late: TickRateSource = { get: () => undefined, done: Promise.resolve({ tickMs: 400 }) };
    const r = await runTask(
        [{ name: 'give-up', when: () => true, run: () => ({ fail: 'nothing to do' }) }],
        [world().player({ hp: 45, maxHp: 45 }).build()],
        { tickRate: late },
    );
    expect(r.result).toMatchObject({ status: 'failed', tickMs: 400 });
});

test('the recorded Jogre fight gives up at 12 HP without a click on the level-up box', async () => {
    const recording = readRecording(join(import.meta.dir, '../fixtures/urgent/jogre-level-up.ticks.ndjson.gz'));
    const report = await replayRun(recording, combat);
    expect(report.divergence?.expected).toContain('continue dialog');
    expect(report.replayed.reason).toContain('hp 12/45');
});

test("a plan's failed result does not wait for the tick rate either", async () => {
    const task = defineTask({ name: 'fight', description: 'fights', params: z.object({}), steps: [fight] });
    const r = await simulatePlan(definePlan({ name: 'test-plan', phases: [phase(task, {})], until: () => false }), {
        timeline: [world().player({ hp: 45, maxHp: 45 }), attacked(12)].map((w, i) => w.tick(i).build()),
        tickRate: unmeasured,
    });
    expect(r.result).toMatchObject({ status: 'failed', tickMsUnknown: true });
});
