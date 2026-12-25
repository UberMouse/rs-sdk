// Auto-retaliate and other players: a bot that hits a player back earns PvP XP, which ends an Iron Man account's status
// past a limit for life. Off for the whole of a run that may enter the Wilderness, on again in the next that stays out.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { TimelineDriver } from '../../core/drivers/timeline';
import { send, ticks } from '../../core/op';
import { runEpilogue } from '../../lib/epilogue';
import { loadTask, taskNames } from '../../lib/catalog';
import { defineTask, type TaskDef } from '../../lib/task';
import { playerCanAttack } from '../../lib/wilderness';
import agility from '../../tasks/agility';
import boneRoute from '../../tasks/bone-route';
import combat from '../../tasks/combat';
import interact from '../../tasks/interact';
import pickup from '../../tasks/pickup';
import teleport from '../../tasks/teleport';
import travel from '../../tasks/travel';
import wait from '../../tasks/wait';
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
interface Kind {
    wild?: boolean | 'leaves';
    retaliatesOff?: boolean;
}
const work = ({ wild = true, retaliatesOff = false }: Kind) =>
    defineTask({
        name: 'test',
        description: 'works for a while',
        params: z.object({}),
        allowWilderness: () => wild,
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
const run = (timeline: BotWorldState[], react: typeof buttons | (() => undefined) = buttons, kind: Kind = {}) =>
    simulate(work(kind), { timeline, react });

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

const DEAF = () => undefined;
/** The timeline steps into the Wilderness at tick `i`, wherever it began. */
const inAt = (from: World, i: number, n = 20) => from.series(n, (w, k) => (k < i ? w : w.player({ at: WILD })));

const LEVEL_UP = 'Congratulations, you just advanced an attack level.';
/** `second`: the page the first click opens. */
const lever = (timeline: BotWorldState[], second?: string) =>
    simulate(interact, {
        params: { target: 'loc', name: '^Lever$', option: '^Pull$', choices: ['^Yes'], wilderness: true },
        timeline,
        react: (a: BotAction, s: BotWorldState) =>
            a.type === 'clickDialogOption'
                ? n => {
                      const more = second !== undefined && s.dialog.text !== second;
                      return world(n)
                          .dialog(more ? { text: second, options: ['Click here to continue'] } : false)
                          .build();
                  }
                : (buttons(a) ?? walking()(a, s)),
        stops: [{ kind: 'ticks', ticks: 40 }],
    });
const beside = at({ x: 2561, z: 3311 })
    .inv('Lobster', 5, { id: 379, options: [{ text: 'Eat', opIndex: 1 }] })
    .loc('Lever', 2561, 3312, { options: ['Pull'] });

describe('player-fight guard', () => {
    test('a run that may enter turns it off before its first action, with nobody in view and far outside', async () => {
        const r = await run(at({ x: 3222, z: 3222 }).series(20));
        expect(r.sends).toEqual([OFF, 'work', 'more work']);
    });

    test('it is off before a door puts the bot into the Wilderness in the middle of a run', async () => {
        const r = await run(inAt(at({ x: 2874, z: 9750 }), 5));
        expect(r.sends).toEqual([OFF, 'work', 'more work']);
    });

    test('found on in there (a restart), it is turned off with nobody in view', async () => {
        const r = await run(at(WILD).series(20));
        expect(r.sends).toEqual([OFF, 'work', 'more work']);
    });

    test('off already: not a click, inside or once out, for as long as the run may go back in', async () => {
        const wild = at(WILD).autoRetaliate(false);
        const r = await run(wild.series(20, (w, i) => (i < 4 ? withBob(w) : w.player({ at: EDGE }))));
        expect(r.sends).toEqual(['work', 'more work']);
    });

    test('the next run, one that stays out, turns it on again before its first action', async () => {
        const r = await run(at(EDGE).autoRetaliate(false).series(20), buttons, { wild: false });
        expect(r.sends).toEqual([ON, 'work', 'more work']);
    });

    test('a run that stays out never turns it off', async () => {
        const r = await run(withBob(at(EDGE)).series(20), buttons, { wild: false });
        expect(r.sends).toEqual(['work', 'more work']);
    });

    test('one that only leaves clicks inside, not outside', async () => {
        const outside = await run(at(EDGE).series(20), buttons, { wild: 'leaves' });
        expect(outside.sends).toEqual(['work', 'more work']);
        const inside = await run(at(WILD).series(20), buttons, { wild: 'leaves' });
        expect(inside.sends).toEqual([OFF, 'work', 'more work']);
    });

    test('that will not turn off outside, the run ends without a step', async () => {
        const r = await run(at(EDGE).series(100), DEAF);
        expect(r.result.status).toBe('failed');
        expect(r.result.reason).toContain('not entering the Wilderness');
        expect(new Set(r.sends)).toEqual(new Set([OFF]));
    });

    describe('something open over the button, in a task that keeps the dialog guard away', () => {
        test('a level-up box is closed, the setting goes off, and only then the lever is pulled', async () => {
            const r = await lever(beside.dialog({ text: LEVEL_UP, options: ['Click here to continue'] }).series(60));
            expect(r.sends.slice(0, 2)).toEqual(['continue dialog', OFF]);
            expect(r.sends[2]).toMatch(/pull/i);
        });

        const UNLOCK = 'You can now wield Steel Weaponry!';
        const next = { options: ['Click here to continue'] };
        test("a level-up's second page is closed too", async () => {
            const r = await lever(beside.dialog({ text: LEVEL_UP, ...next }).series(60), UNLOCK);
            expect(r.sends.slice(0, 3)).toEqual(['continue dialog', 'continue dialog', OFF]);
            expect(r.sends[3]).toMatch(/pull/i);
        });

        test('the same words with no level-up before them are left open', async () => {
            const r = await lever(beside.dialog({ text: UNLOCK, ...next }).series(60));
            expect(r.result.reason).toContain('not entering the Wilderness');
            expect(r.sends).toEqual([]);
        });

        test('nothing open: the lever is pulled after the click', async () => {
            const r = await lever(beside.series(60));
            expect(r.sends[0]).toBe(OFF);
            expect(r.sends[1]).toMatch(/pull/i);
        });

        test("somebody's dialog is left open and the run ends, saying so, with nothing sent", async () => {
            const r = await lever(beside.dialog({ text: 'Pull it?', options: ['Yes', 'No'] }).series(60));
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toContain('an open dialog (Yes | No): not entering the Wilderness');
            expect(r.sends).toEqual([]);
        });

        test('and so with a trade screen', async () => {
            const r = await run(at(EDGE).modal(3323).series(60));
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toContain('an open interface (3323): not entering the Wilderness');
            expect(r.sends).toEqual([]);
        });
    });

    test('that will not turn off inside, the work goes on between the tries', async () => {
        const r = await run(withBob(at(WILD)).series(40), DEAF);
        expect(r.result.status).toBe('done');
        expect(r.sends.at(-1)).toBe('more work');
    });

    test('a client that does not report it is not clicked at', async () => {
        const r = await run(world().player({ at: WILD, combatLevel: 10 }).series(20));
        expect(r.sends).toEqual(['work', 'more work']);
    });

    test('a task that works with it off is not turned on again', async () => {
        const r = await run(at(EDGE).autoRetaliate(false).series(12), buttons, { wild: false, retaliatesOff: true });
        expect(r.sends).toEqual(['work', 'more work']);
    });

    test('a click waits for an open dialog, which it would close', async () => {
        const asked = at(EDGE)
            .autoRetaliate(false)
            .dialog({ options: ['Yes', 'No'] });
        const def = { ...work({ wild: false }), allow: ['dialog' as const] };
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

/** The tasks a leg can enter the Wilderness by, with the params that let them. */
const WAYS_IN: [Pick<TaskDef, 'name' | 'allowWilderness'>, Record<string, unknown>][] = [
    [travel as never, { wilderness: true }],
    [interact as never, { wilderness: true }],
    [pickup as never, { wilderness: true }],
    [combat as never, { wilderness: true }],
    [agility as never, { course: 'wilderness' }],
    [boneRoute as never, {}],
    [wait as never, { wilderness: true }],
];

/** A flee from under a player's blows, auto-retaliate found on or off. */
const out = async (on: boolean) => {
    const hit = withBob(at(WILD)).autoRetaliate(on).player({ hp: 30, maxHp: 40, inCombat: true });
    const r = await simulate(travel, {
        params: { to: { x: 3094, z: 3492 }, wilderness: true, flee: true },
        timeline: hit.series(200, (w, i) => (i < 40 ? w.player({ lastDamageTick: i }) : w)),
        react: (a: BotAction, s: BotWorldState) => buttons(a) ?? walking()(a, s),
        stops: [{ kind: 'ticks', ticks: 190 }],
    });
    return r;
};

describe('the tasks that go there', () => {
    test('each counts as one that enters', () => {
        for (const [def, params] of WAYS_IN)
            expect([def.name, def.allowWilderness?.(params as never)]).toEqual([def.name, true]);
    });

    test('there is no other', async () => {
        const all = await Promise.all(taskNames().map(name => loadTask(name)));
        const names = all.filter(t => t.allowWilderness).map(t => t.name);
        expect(names.toSorted()).toEqual([...WAYS_IN.map(([t]) => t.name), 'disengage', 'teleport'].toSorted());
        expect(teleport.allowWilderness!({ spell: 'varrock', escape: true })).toBe('leaves');
        expect(teleport.allowWilderness!({ spell: 'varrock', escape: false })).toBe(false);
    });

    test("under a player's blows the way out is the same, whatever it was set to", async () => {
        const [on, off] = [await out(true), await out(false)];
        expect(on.sends[0]).toBe(OFF);
        expect(on.sends.slice(1)).toEqual(off.sends);
        expect(off.sends.length).toBeGreaterThan(0);
        expect(off.result.finalPos!.z).toBeLessThan(3520);
        expect(on.result.finalPos).toEqual(off.result.finalPos);
    });
});
