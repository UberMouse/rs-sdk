import { describe, expect, test } from 'bun:test';
import { FLOOR_MIN_PCT, FLOOR_MIN_TICKS, floorCheck } from '../../lib/floor-check';
import { world } from '../world';

// iron-se-varrock-drop trains Mining from level 15 (wiki/world/methods.ts); a Lumbridge bot at Mining 30 with a bronze pickaxe
const start = world().skill('Mining', 30).inv('Bronze pickaxe').build();
const base = { start, bot: 'tbot', ticks: 9000, status: 'done' };

describe('floorCheck', () => {
    test('a plan naming no method is not checked', async () => {
        expect(await floorCheck({ ...base, method: undefined, xpGained: { Mining: 1 } })).toBeUndefined();
    });

    test('a run that did not end done is skipped with its status as the reason', async () => {
        const r = await floorCheck({
            ...base,
            method: 'iron-se-varrock-drop',
            xpGained: { Mining: 1 },
            status: 'failed',
        });
        expect(r).toEqual({ method: 'iron-se-varrock-drop', skipped: 'run ended failed, not done' });
    });

    test('a run under the minimum is skipped, saying why', async () => {
        const r = await floorCheck({
            ...base,
            method: 'iron-se-varrock-drop',
            xpGained: { Mining: 1 },
            ticks: FLOOR_MIN_TICKS - 1,
        });
        expect(r).toMatchObject({ method: 'iron-se-varrock-drop', skipped: expect.stringContaining('ticks') });
    });

    test('a method world.json does not have is skipped, not a failure', async () => {
        const r = await floorCheck({ ...base, method: 'no-such-method', xpGained: { Mining: 1 } });
        expect(r).toMatchObject({ skipped: expect.stringContaining('no-such-method') });
    });

    test('XP/h far under the floor warns, and XP/h over it does not', async () => {
        const slow = await floorCheck({ ...base, method: 'iron-se-varrock-drop', xpGained: { Mining: 500 } });
        expect(slow).toMatchObject({ method: 'iron-se-varrock-drop', skill: 'mining', hours: 1 });
        if (!('floor' in slow!)) throw new Error(`no floor: ${JSON.stringify(slow)}`);
        expect(slow.floor).toBeGreaterThan(0);
        expect(slow.pct).toBeLessThan(FLOOR_MIN_PCT);
        expect(slow.warning).toContain('floor');
        const fast = await floorCheck({ ...base, method: 'iron-se-varrock-drop', xpGained: { Mining: 900_000 } });
        if (!('floor' in fast!)) throw new Error(`no floor: ${JSON.stringify(fast)}`);
        expect(fast.pct).toBeGreaterThanOrEqual(FLOOR_MIN_PCT);
        expect(fast.warning).toBeUndefined();
    });
});
