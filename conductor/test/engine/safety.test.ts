// A start at low HP, a failure screenshot that must not hold up the result, and NPCs that face the bot without attacking.
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import { TimelineDriver } from '../../core/drivers/timeline';
import { executeTask } from '../../lib/engine';
import { SCREENSHOT_GRACE_MS } from '../../lib/engine/finish';
import { attackers, isAttacked } from '../../lib/interrupts';
import { defineTask, type Outcome } from '../../lib/task';
import { world } from '../world';
import { runDef } from './harness';

const task = (name: string) =>
    defineTask({
        name,
        description: 'engine test',
        params: z.object({}),
        steps: [{ name: 'finish', when: () => true, run: (): Outcome => ({ done: 'ran' }) }],
    });

describe('a start under half HP with no food, not attacked', () => {
    test.each(['agility', 'combat', 'thieving', 'travel'])(
        '%s takes no step until HP is back over half, then runs',
        async name => {
            const timeline = world().series(20, (w, i) => w.player({ hp: i < 8 ? 22 : 60, maxHp: 99 }));
            const r = await runDef(task(name), timeline);
            expect(r.result.status).toBe('done');
            expect(r.driver.state().tick).toBeGreaterThanOrEqual(8);
            expect(r.result.stepRuns).toMatchObject({ finish: 1 });
        },
    );

    test('it does not run while HP stays under half', async () => {
        const r = await runDef(task('travel'), [world().player({ hp: 22, maxHp: 99 }).build()]);
        expect(r.result.status).not.toBe('done');
        expect(r.result.stepRuns.finish).toBeUndefined();
    });
});

test('a screenshot the client never answers does not hold up the result', async () => {
    const def = defineTask({
        name: 'test',
        description: 'engine test',
        params: z.object({}),
        steps: [{ name: 'finish', when: () => true, run: (): Outcome => ({ fail: 'no' }) }],
    });
    const before = performance.now();
    const result = await executeTask(def, {
        driver: new TimelineDriver([world().build()]),
        sinks: { event: () => {}, print: () => {}, screenshot: () => new Promise(() => {}) },
        botName: 'tester',
        runId: 'run-1',
        logFile: '/logs/run-1.ndjson',
        rawParams: {},
        stops: [],
    });
    expect(performance.now() - before).toBeLessThan(SCREENSHOT_GRACE_MS * 8);
    expect(result).toMatchObject({ status: 'failed', screenshots: [] });
});

// The client keeps inCombat up long after the Jailer's last hit, at tick 0 here.
const cell = (lastDamageTick: number) =>
    world()
        .tick(50)
        .player({ inCombat: true, lastDamageTick })
        .npcBeside('Velrak the explorer', { attacking: true, options: ['Talk-to'] });

describe('an NPC with no Attack option facing the bot (Velrak, just talked to, in the Taverley cell)', () => {
    test('is no attacker: the next run starts', async () => {
        expect(attackers(cell(0).build())).toEqual([]);
        expect(isAttacked(cell(0).build())).toBe(false);
        const r = await runDef(task('interact'), [cell(0).build()]);
        expect(r.result.status).toBe('done');
    });

    test('counts while hits are landing, as content lets some such NPCs hit', () => {
        expect(attackers(cell(45).build()).map(n => n.name)).toEqual(['Velrak the explorer']);
    });
});

describe('a poison hit is not an attack', () => {
    const poisoned = world()
        .message('You have been poisoned!')
        .tick(1300)
        .player({ inCombat: true, lastDamageTick: 1295 });

    test('the next run starts, with the combat flag up and a hit just taken', async () => {
        expect(isAttacked(poisoned.build())).toBe(false);
        expect((await runDef(task('travel'), [poisoned.build()])).result.status).toBe('done');
    });

    test('a message older than the wear-off time still counts while nothing faces the bot', () => {
        const old = world()
            .message('You have been poisoned!')
            .tick(1321)
            .player({ inCombat: true, lastDamageTick: 1316 });
        expect(isAttacked(old.build())).toBe(false);
    });

    test('an NPC facing the bot, a ranged one standing off included, still counts', () => {
        expect(isAttacked(poisoned.npc('Kalphite Guardian', 3230, 3218, { attacking: true }).build())).toBe(true);
    });

    test('a drink, a death or no message at all leaves the hit an attack', () => {
        for (const text of ['You drink some of your antipoison potion.', 'Oh dear, you are dead!'])
            expect(isAttacked(poisoned.tick(1290).message(text).tick(1300).build())).toBe(true);
        expect(isAttacked(world().tick(1300).player({ inCombat: true, lastDamageTick: 1295 }).build())).toBe(true);
    });

    test("another player's chat is no poisoning", () => {
        const chat = world()
            .message('You have been poisoned!', 2)
            .tick(20)
            .player({ inCombat: true, lastDamageTick: 15 });
        expect(isAttacked(chat.build())).toBe(true);
    });
});
