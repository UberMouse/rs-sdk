// Auto-retaliate and other players: a bot that hits a player back earns PvP XP, which ends an Iron Man account's status
// past a limit for life. Off while one who may attack is in view, on again out of the Wilderness.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { send, ticks } from '../../core/op';
import { runEpilogue } from '../../lib/epilogue';
import { defineTask } from '../../lib/task';
import { playerCanAttack } from '../../lib/wilderness';
import { noCrossings, straightPaths } from '../paths';
import { walking } from '../react';
import { simulate } from '../simulate';
import { world, type World } from '../world';
import { z } from 'zod/v4';

/** Wilderness level 11, and the first tile south of it. */
const WILD = { x: 3100, z: 3600 };
const EDGE = { x: 3100, z: 3510 };
const OFF = 'auto retaliate off';
const ON = 'auto retaliate on';

const at = (tile: { x: number; z: number }) => world().player({ at: tile, combatLevel: 10 }).autoRetaliate(true);
/** Bob is level 3. */
const withBob = (w: World) => w.otherPlayer('Bob');

/** The settings buttons as the server takes them. */
const buttons = (a: BotAction) => {
    if (a.type !== 'clickComponent') return undefined;
    const on = a.componentId === 150;
    return (s: BotWorldState) => (s.autoRetaliateEnabled === on ? s : { ...s, autoRetaliateEnabled: on });
};
const work = (retaliatesOff: boolean) =>
    defineTask({
        name: 'test',
        description: 'works for a while',
        params: z.object({}),
        allowWilderness: () => true,
        retaliatesOff: () => retaliatesOff,
        steps: [
            {
                name: 'work',
                when: () => true,
                *run() {
                    yield* send({ type: 'none', reason: 'work' });
                    yield* ticks(8);
                    yield* send({ type: 'none', reason: 'more work' });
                    return { done: 'worked' };
                },
            },
        ],
    });
const run = (timeline: BotWorldState[], react: typeof buttons | (() => undefined) = buttons, retaliatesOff = false) =>
    simulate(work(retaliatesOff), { timeline, react });

/** Whether Bob may attack a bot of `combatLevel` on `tile`. */
const near = (tile: { x: number; z: number }, combatLevel: number) =>
    playerCanAttack(withBob(world().player({ at: tile, combatLevel })).build());

describe('playerCanAttack', () => {
    test('as the server has it: levels no further apart than the Wilderness level, the lower of the two', () => {
        expect(near(WILD, 14)).toBe(true);
        expect(near(WILD, 15)).toBe(false);
        expect(near(EDGE, 3)).toBe(false);
        expect(playerCanAttack(at(WILD).build())).toBe(false);
    });
});

describe('player-fight guard', () => {
    test('nobody in view: not a click', async () => {
        const r = await run(at(WILD).series(12));
        expect(r.sends).toEqual(['work', 'more work']);
    });

    test('one who may attack comes into view: off, once, and the step goes on where it was', async () => {
        const r = await run(at(WILD).series(12, (w, i) => (i >= 3 ? withBob(w) : w)));
        expect(r.result.status).toBe('done');
        expect(r.sends).toEqual(['work', OFF, 'more work']);
    });

    test('nobody can attack outside the Wilderness', async () => {
        const r = await run(withBob(at(EDGE)).series(12));
        expect(r.sends).toEqual(['work', 'more work']);
    });

    test('it stays off in the Wilderness once he has gone, and is on again as soon as the bot is out', async () => {
        const r = await run(at(WILD).series(20, (w, i) => (i < 2 ? withBob(w) : i < 5 ? w : w.player({ at: EDGE }))));
        expect(r.sends).toEqual([OFF, 'work', ON, 'more work']);
    });

    test('a click the server refuses does not hold the work up for good', async () => {
        const r = await run(withBob(at(WILD)).series(40), () => undefined);
        expect(r.result.status).toBe('done');
        expect(r.sends.at(-1)).toBe('more work');
    });

    test('a task that works with it off is not turned on again', async () => {
        const r = await run(at(EDGE).autoRetaliate(false).series(12), buttons, true);
        expect(r.sends).toEqual(['work', 'more work']);
    });

    test('a click waits for an open dialog, which it would close', async () => {
        const asked = at(EDGE)
            .autoRetaliate(false)
            .dialog({ options: ['Yes', 'No'] });
        const def = { ...work(false), allow: ['dialog' as const] };
        const r = await simulate(def, { timeline: asked.series(12), react: buttons });
        expect(r.sends).toEqual(['work', 'more work']);
    });
});

describe('epilogue', () => {
    test('a run that ends under a player in the Wilderness does not stand and hit back', async () => {
        const walk = walking();
        const timeline = withBob(at(WILD))
            .player({ hp: 30, maxHp: 40, inCombat: true })
            .series(60, (w, i) => w.player({ lastDamageTick: i }));
        const driver = new TimelineDriver(timeline, { react: (a, s) => buttons(a) ?? walk(a, s) });
        await runEpilogue(driver, { safe: null, pathfinder: straightPaths(), walkWorld: noCrossings() });
        const sends = driver.commands.flatMap(c => (c.type === 'send' ? [c.action.reason] : []));
        expect(sends[0]).toBe(OFF);
        expect(sends).not.toContain(ON);
    });
});
