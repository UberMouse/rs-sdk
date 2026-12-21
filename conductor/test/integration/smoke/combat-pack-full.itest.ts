import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// The Lumbridge chicken coop (the verified spot in the combat task description) with the pack of the library save
// combat-imps-full-pack: 28 separate Logs, so the pack is full. A chicken always drops Bones (never stackable), so
// every kill leaves wanted loot the pack cannot take. (The imps of that save drop Bones the same way but teleport
// away too often for a short run on the shared engine.) The attack levels keep the chickens harmless: no food.
const COOP = { x: 3231, z: 3295 };
const LOGS = 1511;
const PARAMS = {
    target: 'Chicken',
    skill: 'Attack',
    area: { ...COOP, radius: 8 },
    loot: ['Bones'],
    kills: 2,
};
const FIXTURE = {
    position: COOP,
    skills: { Attack: 40, Strength: 40, Defence: 40, Hitpoints: 40 },
    inventory: Array.from({ length: 28 }, () => ({ id: LOGS, count: 1 })),
};
const TICKS = 'ticks:600';
const OPTS = { timeoutMs: 6 * 60_000 };

test(
    'combat with a full pack: the default ignore goes on and logs [loot-skip]',
    async () => {
        await withFixtureBot(
            FIXTURE,
            async ({ name }) => {
                const run = await runTask(name, 'combat', PARAMS, [TICKS], OPTS);
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.diagnostics?.kills, detail).toBeGreaterThan(0);
                expect(run.stdout + run.stderr, detail).toContain('[loot-skip] Bones at');
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 6 }),
);

for (const [mode, extra] of [
    ['fail', {}],
    ['eat', { food: ['Trout'] }],
] as const) {
    test(
        `combat with a full pack and lootMakeRoom ${mode} (no food held) fails pack-full-loot`,
        async () => {
            await withFixtureBot(
                FIXTURE,
                async ({ name }) => {
                    const run = await runTask(
                        name,
                        'combat',
                        { ...PARAMS, lootMakeRoom: mode, ...extra },
                        [TICKS],
                        OPTS,
                    );
                    const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                    expect(run.result.status, detail).toBe('failed');
                    expect(run.result.code, detail).toBe('pack-full-loot');
                    expect(run.result.reason, detail).toContain("can't loot Bones");
                },
                { connect: false },
            );
        },
        itestTimeout({ taskMinutes: 6 }),
    );
}

test(
    'combat lootMakeRoom drop-junk drops a log to pick the Bones up',
    async () => {
        await withFixtureBot(
            FIXTURE,
            async ({ name }) => {
                const run = await runTask(
                    name,
                    'combat',
                    { ...PARAMS, lootMakeRoom: 'drop-junk', lootJunk: ['Logs'] },
                    [TICKS],
                    OPTS,
                );
                const detail = `${JSON.stringify(run.result)}\n${run.stderr}`;
                expect(run.result.status, detail).toBe('done');
                expect(run.result.inventoryDelta.Logs, detail).toBeLessThan(0);
                expect(run.result.inventoryDelta.Bones, detail).toBeGreaterThan(0);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 6 }),
);
