// One death is told once: by the run it came in, not by the runs of the route after it (lib/live-run/run-start.ts).
import { describe, expect, test } from 'bun:test';
import { TimelineDriver } from '../../core/drivers/timeline';
import { runEpilogue } from '../../lib/epilogue';
import { RESPAWN_SETTLE_TICKS, startRun } from '../../lib/live-run/run-start';
import { walking } from '../react';
import { world } from '../world';

/** Dead on tick 100. */
const respawned = world()
    .player({ at: { x: 3221, z: 3218 }, hp: 43, maxHp: 43, inCombat: true })
    .tick(100)
    .message('Oh dear you are dead!');
/** The game at `tick`, waited in. */
const game = (tick: number) => {
    let now = tick;
    const waits: number[] = [];
    const wait = async (n: number) => {
        waits.push(n);
        now += n;
    };
    return { waits, state: () => respawned.tick(now).build(), wait };
};

describe('startRun', () => {
    // magread2, 2026-12-25: nature-coins met a dead end 60 ticks after the death in the Ice dungeon, and had a DEATH line of its own
    test('a leg that fails after another one died is no second death', async () => {
        const session = { startTick: 0 as number | null };
        const sdk = game(160);
        await startRun(session, sdk.state, sdk.wait);
        const driver = new TimelineDriver(
            respawned
                .player({ inCombat: false })
                .tick(200)
                .series(5, w => w),
            { react: walking() },
        );
        const e = await runEpilogue(driver, {
            runStartTick: session.startTick!,
            leave: { exposed: () => null },
        });
        expect(e?.ended).not.toBe('died');
        expect(sdk.waits).toEqual([]);
    });

    // magread2: the bank open on the tick of the respawn "died" at (3220,3218) and ended the route
    test('a run on the heels of a death waits until it is over, however the process before ended', async () => {
        for (const [at, waits] of [
            [100, [RESPAWN_SETTLE_TICKS]],
            [112, [RESPAWN_SETTLE_TICKS - 12]],
            [120, []],
        ] as const) {
            const session = { startTick: null as number | null };
            const sdk = game(at);
            await startRun(session, sdk.state, sdk.wait);
            expect(sdk.waits).toEqual([...waits]);
            expect(session.startTick).toBe(120);
        }
    });
});
