import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// The Al Kharid bank: the run walks to the kebab shop, through its door, and fills the pack.
const BANK = { x: 3269, z: 3167 };
const COINS = 995;

test(
    'kebabs task walks to the seller and buys a coin of kebab each',
    async () => {
        await withFixtureBot(
            { position: BANK, inventory: [{ id: COINS, count: 8 }] },
            async ({ name }) => {
                const run = await runTask(name, 'kebabs', {}, ['minutes:2']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta, detail).toEqual({ Coins: -8, Kebab: 8 });
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 2 }),
);
