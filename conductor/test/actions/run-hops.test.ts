import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { inScene, runHops, runHopsBudget } from '../../actions/run-hops';
import { world } from '../world';
import { runOp } from './harness';

const HOPS = [
    { x: 3040, z: 3400 },
    { x: 3070, z: 3400 },
    { x: 3110, z: 3400 },
];
const base = world().tick(0);
/** Standing at (x, 3400) in a scene whose south-west corner is (sceneX, 3350). */
const at = (tick: number, x: number, sceneX = 3000): BotWorldState => {
    const s = base
        .tick(tick)
        .player({ at: { x, z: 3400 } })
        .build();
    return { ...s, player: { ...s.player!, x: ((x - sceneX) << 7) + 64, z: (50 << 7) + 64 } };
};
/** Runs two tiles a tick from x = 3000. */
const running = (n: number, sceneX: (x: number) => number = () => 3000) =>
    Array.from({ length: n }, (_, i) => at(i, 3000 + 2 * i, sceneX(3000 + 2 * i)));
const xs = (sends: { type: string }[]) => sends.map(s => (s as unknown as { x: number }).x);

describe('runHops', () => {
    test('sends the furthest hop of the scene, and the next one before the first is reached', async () => {
        // The scene moves on once the bot is at 3060: the last hop is outside the first scene (3000 to 3103).
        const { result, sends, driver } = await runOp(
            running(60, x => (x < 3060 ? 3000 : 3010)),
            ctx => runHops(ctx, HOPS, s => s.player!.worldX >= 3090),
        );
        expect(result.ok).toBe(true);
        expect(xs(sends)).toEqual([3070, 3110]);
        expect(driver.state().tick).toBe(45);
    });

    test('goes on to a hop outside the scene when the last one inside is near', async () => {
        const { sends } = await runOp(running(60), ctx => runHops(ctx, HOPS, s => s.player!.worldX >= 3090));
        expect(xs(sends)).toEqual([3070, 3110]);
        expect(sends[1]).toMatchObject({ type: 'walkTo', running: true });
    });

    test('starts from the hop nearest the bot, never back at the first', async () => {
        const { sends } = await runOp([at(0, 3108, 3050)], ctx => runHops(ctx, HOPS, s => s.tick >= 1));
        expect(xs(sends)).toEqual([3110]);
    });

    test('sends nothing when `until` already holds', async () => {
        const { result, sends } = await runOp(running(1), ctx => runHops(ctx, HOPS, () => true));
        expect(result.ok).toBe(true);
        expect(sends).toEqual([]);
    });

    test('a bot that does not move is sent again, then reported stuck', async () => {
        const { result, sends } = await runOp([at(0, 3000)], ctx => runHops(ctx, HOPS, () => false));
        expect(result).toMatchObject({ ok: false, reason: 'stuck' });
        expect(sends).toHaveLength(3);
    });

    test('waiting at the last hop ends with a timeout', async () => {
        const { result } = await runOp([at(0, 3110, 3050)], ctx => runHops(ctx, HOPS, () => false));
        expect(result).toMatchObject({ ok: false, reason: 'timeout' });
    });
});

describe('runHops helpers', () => {
    test('inScene: inside the loaded 104x104 tiles less their blocked rim', () => {
        const s = at(0, 3050);
        expect(inScene(s, { x: 3001, z: 3400 })).toBe(true);
        expect(inScene(s, { x: 3000, z: 3400 })).toBe(false);
        expect(inScene(s, { x: 3102, z: 3400 })).toBe(true);
        expect(inScene(s, { x: 3103, z: 3400 })).toBe(false);
        expect(inScene(s, { x: 3050, z: 3300 })).toBe(false);
    });

    test('the budget is a tick a tile over all the hops, and 20', () => {
        expect(runHopsBudget({ x: 3000, z: 3400 }, HOPS)).toBe(130);
    });
});
