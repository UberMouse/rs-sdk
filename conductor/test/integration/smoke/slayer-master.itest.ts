import { expect, test } from 'bun:test';
import { itestTimeout, runTask, withFixtureBot } from '../harness';

// Vannaka's spot in the Edgeville Dungeon (wiki/npcs/vannaka.md): the only one, so no other itest stands here.
const VANNAKA = { x: 3147, z: 9914 };

test(
    'slayer-master takes a task from Vannaka and the gem reads it back',
    async () => {
        await withFixtureBot(
            { position: VANNAKA, skills: { Attack: 45, Strength: 45, Defence: 40, Hitpoints: 45 } },
            async ({ name }) => {
                const assigned = await runTask(name, 'slayer-master', { master: 'Vannaka' }, ['minutes:3']);
                const detail = `${JSON.stringify(assigned.result)}\n${assigned.stderr}`;
                expect(assigned.result.status, detail).toBe('done');
                expect(assigned.result.code, detail).toBe('assigned');
                const task = /kill (\d+) (.+)$/.exec(String(assigned.result.reason));
                expect(task, detail).not.toBeNull();
                expect(assigned.result.inventoryDelta?.['Enchanted gem'], detail).toBe(1);

                // A second ask is refused until the task is done; the gem says what it is.
                const again = await runTask(name, 'slayer-master', { master: 'Vannaka' }, ['minutes:3']);
                expect(again.result.status, JSON.stringify(again.result)).toBe('failed');
                expect(again.result.code).toBe('task-active');
                const gem = await runTask(name, 'slayer-master', { mode: 'check' }, ['minutes:2']);
                expect(gem.result.status, JSON.stringify(gem.result)).toBe('done');
                expect(gem.result.code).toBe('tasked');
                expect(String(gem.result.reason).toLowerCase()).toContain(task![2]!.toLowerCase());
                expect(String(gem.result.reason)).toContain(`${task![1]} left`);
            },
            { connect: false },
        );
    },
    itestTimeout({ taskMinutes: 8 }),
);
