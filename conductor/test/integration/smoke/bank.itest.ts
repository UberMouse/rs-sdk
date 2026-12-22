import { expect, test } from 'bun:test';
import { Items } from '../../../../sdk/test/utils/save-generator';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Varrock West bank: the example in the bank task description.
const BANK = { x: 3185, z: 3436 };

test(
    'bank task deposits an inventory item and withdraws a banked one',
    async () => {
        await withFixtureBot(
            {
                position: BANK,
                inventory: [
                    { id: Items.LOGS, count: 1 },
                    { id: Items.LOGS, count: 1 },
                ],
                bank: [{ id: Items.BONES, count: 5 }],
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'bank',
                    {
                        area: { x: BANK.x, z: BANK.z, radius: 6 },
                        deposit: [{ item: 'Logs' }],
                        withdraw: [{ item: 'Bones', count: 3 }],
                    },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Logs, detail).toBe(-2);
                expect(run.result.inventoryDelta.Bones, detail).toBe(3);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'bank task with no area walks to the nearest bank and deposits',
    async () => {
        await withFixtureBot(
            // 30 tiles from Varrock East's booths, none in view: only the bank table can find it.
            { position: { x: 3240, z: 3445 }, inventory: [{ id: Items.LOGS, count: 1 }] },
            async ({ name }) => {
                const run = await runTask(name, 'bank', { deposit: [{ item: 'Logs' }] }, ['minutes:3']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Logs, detail).toBe(-1);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'bank task with no area walks out of the Wizards Tower basement to a bank and deposits',
    async () => {
        await withFixtureBot(
            // Underground (z 9576 is level 0 of the basement map): the way out is a ladder, then a walk to Falador East.
            { position: { x: 3104, z: 9576 }, inventory: [{ id: Items.LOGS, count: 1 }] },
            async ({ name }) => {
                const run = await runTask(name, 'bank', { deposit: [{ item: 'Logs' }] }, ['minutes:5']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Logs, detail).toBe(-1);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 5 }),
);

test(
    'bank task upTo withdraws a stackable past the free slot count',
    async () => {
        await withFixtureBot(
            // 155 Feather in the bank, 27 free slots: a stackable needs one slot, not one per feather.
            {
                position: { x: 3254, z: 3420 },
                inventory: [{ id: Items.BRONZE_AXE, count: 1 }],
                bank: [{ id: 314, count: 200 }],
            },
            async ({ name }) => {
                const run = await runTask(name, 'bank', { withdraw: [{ item: 'Feather', count: 155, upTo: true }] }, [
                    'minutes:3',
                ]);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Feather, detail).toBe(155);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'bank task withdraws a name held in several bank slots across all of them',
    async () => {
        await withFixtureBot(
            // Unidentified guam, marentill and tarromin all show as "Herb": one bank slot each, 4 + 5 + 6 held.
            {
                position: { x: 3254, z: 3420 },
                inventory: [{ id: Items.BRONZE_AXE, count: 1 }],
                bank: [
                    { id: 199, count: 4 },
                    { id: 201, count: 5 },
                    { id: 203, count: 6 },
                ],
            },
            async ({ name }) => {
                const run = await runTask(name, 'bank', { withdraw: [{ item: 'Herb', count: 12, upTo: true }] }, [
                    'minutes:3',
                ]);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Herb, detail).toBe(12);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'bank task withdraws only the named ids of a name several items share',
    async () => {
        // Guam, Ranarr and Avantoe potion (unf), all named "Unfinished potion".
        const [GUAM_UNF, RANARR_UNF, AVANTOE_UNF] = [91, 99, 103];
        await withFixtureBot(
            {
                position: BANK,
                bank: [
                    { id: GUAM_UNF, count: 5 },
                    { id: RANARR_UNF, count: 2 },
                    { id: AVANTOE_UNF, count: 4 },
                ],
            },
            async ({ name }) => {
                const params = {
                    area: { x: BANK.x, z: BANK.z, radius: 6 },
                    withdraw: [{ item: 'Unfinished potion', ids: [RANARR_UNF, AVANTOE_UNF], count: 9, upTo: true }],
                };
                const run = await runTask(name, 'bank', params, ['minutes:3']);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                // The five Guam ones stay banked.
                expect(run.result.inventoryDelta, detail).toEqual({ 'Unfinished potion': 6 });
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'bank task fillTo withdraws only the shortfall of a total shared by several kinds of fish',
    async () => {
        await withFixtureBot(
            {
                position: BANK,
                // Two Trout already carried; the bank has Lobster (3), Salmon (10) and Trout (10), no Swordfish.
                inventory: [
                    { id: 333, count: 1 },
                    { id: 333, count: 1 },
                ],
                bank: [
                    { id: 379, count: 3 },
                    { id: 329, count: 10 },
                    { id: 333, count: 10 },
                ],
            },
            async ({ name }) => {
                const fish = ['Lobster', 'Swordfish', 'Salmon', 'Trout'];
                const run = await runTask(
                    name,
                    'bank',
                    {
                        area: { x: BANK.x, z: BANK.z, radius: 6 },
                        withdraw: fish.map(item => ({
                            item,
                            count: 6,
                            upTo: true,
                            fillTo: { items: fish, count: 6 },
                        })),
                    },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                // 6 in all: the 2 carried, 3 Lobster, then 1 Salmon; Swordfish (none banked) and Trout (total held) skipped.
                expect(run.result.inventoryDelta.Lobster, detail).toBe(3);
                expect(run.result.inventoryDelta.Salmon, detail).toBe(1);
                expect(run.result.inventoryDelta.Trout ?? 0, detail).toBe(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'bank task kit withdraws the tool into a full pack, depositing one non-kept item for room',
    async () => {
        await withFixtureBot(
            {
                position: BANK,
                // 14 Logs (kept) then 14 Bones fill the pack: the Bones are what the kit deposits for the slot.
                inventory: [
                    ...Array.from({ length: 14 }, () => ({ id: Items.LOGS, count: 1 })),
                    ...Array.from({ length: 14 }, () => ({ id: Items.BONES, count: 1 })),
                ],
                bank: [{ id: Items.BRONZE_AXE, count: 1 }],
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'bank',
                    {
                        area: { x: BANK.x, z: BANK.z, radius: 6 },
                        kit: [{ item: '^Bronze axe$' }],
                        keep: ['^Logs$'],
                    },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta['Bronze axe'], detail).toBe(1);
                expect(run.result.inventoryDelta.Bones, detail).toBe(-14);
                expect(run.result.inventoryDelta.Logs ?? 0, detail).toBe(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'bank task kit fails naming the shortfall when the bank lacks the item',
    async () => {
        await withFixtureBot(
            { position: BANK, inventory: [{ id: Items.LOGS, count: 1 }], bank: [{ id: Items.BONES, count: 5 }] },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'bank',
                    { area: { x: BANK.x, z: BANK.z, radius: 6 }, kit: [{ item: '^Bronze axe$' }] },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('failed');
                expect(run.result.reason, detail).toContain('kit: bank holds 0 ^Bronze axe$, need 1 more (held 0)');
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 3 }),
);

test(
    'bank task walks out behind the last click, the held axe on and the withdrawn gear worn',
    async () => {
        const out = { x: BANK.x, z: BANK.z - 8 };
        await withFixtureBot(
            {
                position: BANK,
                inventory: [
                    { id: Items.LOGS, count: 1 },
                    { id: Items.BRONZE_AXE, count: 1 },
                ],
                bank: [{ id: Items.BRONZE_SWORD, count: 1 }],
            },
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'bank',
                    {
                        area: { x: BANK.x, z: BANK.z, radius: 6 },
                        deposit: [{ item: 'Logs' }],
                        walkOut: out,
                        wear: ['Bronze axe'],
                    },
                    ['minutes:3'],
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta, detail).toEqual({ Logs: -1, 'Bronze axe': -1 });
                const again = await runTask(
                    name,
                    'bank',
                    {
                        area: { x: BANK.x, z: BANK.z, radius: 6 },
                        withdraw: [{ item: 'Bronze sword', count: 1 }],
                        walkOut: out,
                        wear: ['Bronze sword'],
                    },
                    ['minutes:3'],
                );
                const second = `${JSON.stringify(again.result)}\n${again.stderr}`;
                expect(again.result.status, second).toBe('done');
                expect(again.result.stepRuns.wear, second).toBe(1);
                expect(again.result.inventoryDelta['Bronze sword'] ?? 0, second).toBe(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 6 }),
);
