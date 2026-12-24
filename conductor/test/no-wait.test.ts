import { expect, test } from 'bun:test';
import { sleep } from '../lib/env';
import { withoutWaits } from './no-wait';

const real = globalThis.setTimeout;

test('a wait of 0 ms is a turn of the event loop, after every microtask, and a longer one is waited out', async () => {
    await withoutWaits(async () => {
        const order: string[] = [];
        const turn = sleep(0).then(() => order.push('turn'));
        for (let i = 0; i < 50; i++) await Promise.resolve();
        order.push('microtasks');
        await turn;
        expect(order).toEqual(['microtasks', 'turn']);
        const from = performance.now();
        await sleep(20);
        expect(performance.now() - from).toBeGreaterThanOrEqual(19);
    })();
});

test('the timer is back once the last of several simulations ended, also when one throws', async () => {
    let end!: () => void;
    const outer = withoutWaits(() => new Promise<void>(r => (end = r)))();
    await expect(
        withoutWaits(async () => {
            throw new Error('broke');
        })(),
    ).rejects.toThrow('broke');
    expect(globalThis.setTimeout).not.toBe(real);
    end();
    await outer;
    expect(globalThis.setTimeout).toBe(real);
});
