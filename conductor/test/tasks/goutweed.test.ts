import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { collisionPaths } from '../../actions/paths';
import { watched } from '../../lib/patrol';
import { chebyshev } from '../../lib/util';
import goutweed, { guardLoops, LANDING } from '../../tasks/goutweed';
import { walking } from '../react';
import { logged, simulate } from '../simulate';
import { Storeroom, type StoreroomOptions } from '../storeroom';
import { attackedFrom, type World, world } from '../world';
import type { Simulation } from '../simulate';

const GOUTWEED = { id: 3261 };
const STAND = { x: 2856, z: 10073 };
const room = (at: { x: number; z: number } = LANDING): World =>
    world()
        .player({ at: { ...at, level: 0 }, hp: 99, maxHp: 99 })
        .loc('Goutweed Crate', 2856, 10074, { options: ['Search'] })
        .loc('Goutweed Crate', 2857, 10074, { options: ['Search'] });
const run = (states: BotWorldState[], params: unknown = {}, extra: Parameters<typeof simulate>[1] = {}) =>
    simulate(goutweed, { params, timeline: states, pathfinder: collisionPaths, ...extra });
const actions = (r: Simulation) => r.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));

const fish = (hp: number) => room().player({ hp }).inv('Swordfish', 1, { id: 373 });

describe('preflight', () => {
    test('refuses outside the storeroom', async () => {
        const r = await run([world().build()]);
        expect(r.result.reason).toBe('preflight: not in the Troll Stronghold storeroom');
    });

    test('refuses a full pack holding no goutweed', async () => {
        const r = await run([room().inv('Coins', 1).inv('Logs', 27).build()]);
        expect(r.result.reason).toBe('preflight: no free inventory slot for goutweed');
    });
});

describe('ends', () => {
    test('done `full` once `count` goutweed are held', async () => {
        const r = await run([room().inv('Goutweed', 2, GOUTWEED).build()], { count: 2 });
        expect(r.result).toMatchObject({ status: 'done', code: 'full', reason: 'full: holding 2 goutweed' });
    });

    test('a full pack holding goutweed ends done `full` without a `count`', async () => {
        const r = await run([room().inv('Coins', 1).inv('Logs', 26).inv('Goutweed', 1, GOUTWEED).build()]);
        expect(r.result).toMatchObject({ status: 'done', code: 'full', reason: 'full: holding 1 goutweed' });
    });

    test('a start under attack in the storeroom is not refused', async () => {
        const attacked = attackedFrom(room().inv('Goutweed', 1, GOUTWEED), 3);
        const r = await run([attacked.build()], { count: 1 });
        expect(r.result).toMatchObject({ status: 'done', code: 'full' });
    });

    test('done `low-hp` with no food', async () => {
        const r = await run([room().player({ hp: 20 }).build()]);
        expect(r.result).toMatchObject({ status: 'done', code: 'low-hp' });
    });

    test('fails when a teleport takes it out of the storeroom', async () => {
        const away = room().player({ at: { x: 2965, z: 3378 } });
        const r = await run([room().build(), away.build()]);
        expect(r.result.reason).toBe('outside: left the storeroom');
    });
});

describe('stealing', () => {
    test('searches the crate from its stand and counts the goutweed', async () => {
        const at = room(STAND);
        const got = at.inv('Goutweed', 1, GOUTWEED);
        const knocked = got.player({ at: LANDING, hp: 95 });
        const r = await run([at.build(), got.tick(1).build(), knocked.tick(2).build()], { count: 1 });
        expect(actions(r).map(a => a.type)).toEqual(['interactLoc']);
        expect(r.result).toMatchObject({ status: 'done', code: 'full' });
        expect(r.result.diagnostics).toMatchObject({ goutweed: 1, caught: 0 });
    });

    test('the goutweed objbox opening during the Search wait is not a catch or a failure', async () => {
        const at = room(STAND);
        const got = at.inv('Goutweed', 1, GOUTWEED);
        const box = { text: "You've found some goutweed!" };
        const r = await run(
            [
                at.build(),
                at.dialog(box).tick(1).build(),
                got.dialog(box).tick(2).build(),
                got.player({ at: LANDING, hp: 95 }).tick(3).build(),
            ],
            { count: 1 },
        );
        expect(r.sends).toContain('continue dialog');
        expect(r.result).toMatchObject({ status: 'done', code: 'full' });
        expect(r.result.diagnostics).toMatchObject({ goutweed: 1, caught: 0 });
    });

    test('runs to a crate stand two tiles a tick', async () => {
        const r = await run([room().build()], {}, { react: walking() });
        const walks = actions(r).filter(a => a.type === 'walkTo');
        expect(walks.length).toBeGreaterThan(5);
        expect(actions(r).some(a => a.type === 'interactLoc')).toBeTrue();
    });

    for (const tickEnd of [undefined, true as const])
        test(`never sends itself onto a tile a guard will watch${tickEnd ? ', on states that are not late' : ''}`, async () => {
            // This guard, this far round its loop, watches tiles of the way the run takes unguarded.
            const loop = guardLoops().get(1146)!;
            const offset = 12;
            const at = (i: number) =>
                room().npc('Guard', loop[(i + offset) % loop.length]!.x, loop[(i + offset) % loop.length]!.z, {
                    id: 1146,
                });
            const walks: { tick: number; x: number; z: number }[] = [];
            const move = walking();
            await run(
                Array.from({ length: 80 }, (_, i) => ({ ...at(i).tick(i).build(), ...(tickEnd && { tickEnd }) })),
                {},
                {
                    react: (a, s) => {
                        if (a.type === 'walkTo') walks.push({ tick: s.tick, x: a.x, z: a.z });
                        return move(a, s);
                    },
                },
            );
            expect(walks.length).toBeGreaterThan(0);
            for (const w of walks) {
                // The walk lands a tick on; a late state shows the guard where it was a tick before.
                const seen = watched(loop[(w.tick + 1 + (tickEnd ? 0 : 1) + offset) % loop.length]!);
                expect(seen.some(t => t.x === w.x && t.z === w.z)).toBeFalse();
            }
        });

    test('opens the door on the way out of the corridor', async () => {
        const closed = room({ x: 2862, z: 10092 }).loc('Door', 2861, 10092, { options: ['Open'] });
        const r = await run([closed.build(), room({ x: 2860, z: 10092 }).tick(1).build()]);
        expect(r.sends.filter(x => !x.startsWith('click'))[0]).toBe('Open Door');
    });

    // (2862, 10086) is in the guards' room though its x is past the door's.
    test('a guards-side tile east of the door, with the door shut, goes to a crate', async () => {
        const shut = room({ x: 2862, z: 10086 }).loc('Door', 2861, 10092, { options: ['Open'] });
        const r = await run([shut.build()], {}, { react: walking() });
        expect(actions(r).some(a => a.type === 'interactLoc' && a.z === 10074)).toBeTrue();
        expect(r.sends).not.toContain('Open Door');
    });

    test('a corridor tile with the door shut goes to the door', async () => {
        const shut = room().loc('Door', 2861, 10092, { options: ['Open'] });
        const r = await run([shut.build()], {}, { react: walking() });
        expect(r.sends).toContain('Open Door');
        const walks = actions(r).flatMap(a => (a.type === 'walkTo' ? [a] : []));
        expect(walks.at(-1)).toMatchObject({ x: 2862, z: 10092 });
    });

    test('a catch fails the run on the fifteenth in a row', async () => {
        const hits = room().series(400, (w, i) => w.player({ hp: 99 - (Math.floor(i / 4) % 40) }));
        const r = await run(hits, { eatBelow: 0.55 });
        expect(r.result.reason).toStartWith('steal: 15 catches in a row failed (last: ');
        expect(r.result.reason).toMatch(/ at \(2865, 10088\), hp \d+\)$/);
        expect(r.result.diagnostics).toMatchObject({ caught: 15 });
    });

    test('a knockout during the Search wait counts as a catch', async () => {
        const at = room(STAND);
        const knocked = at.player({ at: LANDING, hp: 95 });
        const r = await run(
            [
                at.build(),
                knocked.tick(1).build(),
                knocked.tick(2).build(),
                knocked.tick(3).build(),
                knocked.inv('Goutweed', 1, GOUTWEED).tick(4).build(),
            ],
            { count: 1 },
        );
        expect(r.result.diagnostics).toMatchObject({ caught: 1 });
        expect(logged(r)).toContain('caught by a guard searching a crate at (2865, 10088), hp 95');
    });

    test('five timed-out attempts in a row fail the run', async () => {
        const r = await run([room().build()], {}, { pathfinder: { ...collisionPaths, canStep: () => false } });
        expect(r.result.reason).toBe(
            'steal: 5 attempts in a row failed (last: no path to a crate at (2865, 10088), hp 99)',
        );
        // Each attempt ends at its first tick, not after ATTEMPT_TICKS.
        expect(r.driver.state().tick).toBeLessThan(10);
        expect(logged(r).filter(l => l.startsWith('no path'))).toHaveLength(5);
    });

    test('fails when a crate stand has no crate', async () => {
        const bare = world().player({ at: { ...STAND, level: 0 }, hp: 99, maxHp: 99 });
        const r = await run([bare.build()]);
        expect(r.result.reason).toBe('steal: no Goutweed Crate at (2856, 10074)');
    });

    test('fails when the crate refuses a Search', async () => {
        const shut = world()
            .player({ at: { ...STAND, level: 0 }, hp: 99, maxHp: 99 })
            .loc('Goutweed Crate', 2856, 10074, { options: ['Examine'] });
        const r = await run([shut.build()]);
        expect(r.result.reason).toBe('steal: no /^search$/i option on Goutweed Crate');
    });
});

describe('eating', () => {
    test('the eat step tops up between the low-HP guard line and `eatBelow`', async () => {
        const r = await run([fish(57).build(), room().player({ hp: 71 }).tick(1).build()], { count: 1 });
        expect(r.steps[0]).toBe('eat');
        expect(r.steps).not.toContain('interrupt:low-hp');
    });

    test('three eats that do nothing fail the run', async () => {
        const r = await run([fish(57).build()], {}, { react: () => undefined });
        expect(r.result.reason).toBe('eat: could not eat Swordfish: Failed to eat Swordfish');
    });

    test('the line never lets a knockout land under the low-HP guard at a low max HP', async () => {
        // At max 30, 0.6 is 18 but a knockout from 20 lands under the guard's 15: the line is 21.
        const low = await run([room().player({ hp: 20, maxHp: 30 }).build()]);
        expect(low.result).toMatchObject({ status: 'done', code: 'low-hp' });
        const fine = await run([room().player({ hp: 21, maxHp: 30 }).build()], {}, { react: walking() });
        expect(fine.result.code).not.toBe('low-hp');
        // At max 40, 0.6 is 24 and the line is 26.
        const forty = await run([room().player({ hp: 25, maxHp: 40 }).build()]);
        expect(forty.result).toMatchObject({ status: 'done', code: 'low-hp' });
    });

    test('refuses an `eatBelow` under the minimum', async () => {
        const r = await run([room().build()], { eatBelow: 0.5 });
        expect(r.result.status).not.toBe('done');
        expect(r.result.reason).toContain('eatBelow');
    });
});

const steal = async (count: number, opts: StoreroomOptions) => {
    const driver = new Storeroom(opts);
    const { result } = await simulate(goutweed, { driver, params: { count }, pathfinder: collisionPaths });
    return { result, caught: driver.caught, ticksEach: driver.seenAt.length / count };
};
/** Every `n`th tick's click counts a tick late. */
const oneIn = (n: number) => (tick: number) => (tick % n === 0 ? 2 : 1);

describe('in the storeroom as the server runs it', () => {
    test('with every click on time it is never caught, at 24 ticks a herb', async () => {
        const r = await steal(20, { lag: () => 1 });
        expect(r.result).toMatchObject({ status: 'done', code: 'full' });
        expect(r.caught).toBe(0);
        expect(r.ticksEach).toBeLessThan(25);
    });

    test('on states a tick late it is not caught either', async () => {
        const r = await steal(10, { lag: () => 1, late: true });
        expect(r.result).toMatchObject({ status: 'done', code: 'full' });
        expect(r.caught).toBe(0);
    });

    // The public server's share (2026-12-24, 151 of 1,399). Reckoning from the tile sent to was caught 39 times here.
    test('with one click in nine late it is caught once in twenty herbs at most', async () => {
        const r = await steal(20, { lag: oneIn(9) });
        expect(r.result).toMatchObject({ status: 'done', code: 'full' });
        expect(r.caught).toBeLessThanOrEqual(1);
        expect(r.ticksEach).toBeLessThan(30);
    });

    // The first late step finds it on a way with no tick to spare; from then on it holds one.
    test('with every click two ticks on its way it is caught twice in ten herbs at most', async () => {
        const r = await steal(10, { lag: () => 2 });
        expect(r.result).toMatchObject({ status: 'done', code: 'full' });
        expect(r.caught).toBeLessThanOrEqual(2);
    });

    // Seen for 12 of 2,199 steps on the public server. Slow and often caught, but it gets there.
    test('with every click three ticks on its way it still gets herbs', async () => {
        const r = await steal(3, { lag: () => 3 });
        expect(r.result).toMatchObject({ status: 'done', code: 'full' });
    });

    // mPfVqXgFu, 2026-12-24T10-08-50-134Z-goutweed, tick 6440: the third click counted a tick late, every step after it
    // was a tick behind the plan, and guard 1144 had the bot on its way past.
    test('a public attempt that ended in a catch gets its herb', async () => {
        const phases = { 1142: 13, 1143: 0, 1144: 4, 1145: 21, 1146: 13, 1147: 19, 1148: 10, 1149: 8 };
        const r = await steal(1, { phases, lag: tick => (tick === 3 ? 2 : 1) });
        expect(r.caught).toBe(0);
        expect(r.ticksEach).toBeLessThan(30);
    });

    // A catch that takes no HP, with no state from before the club to after the landing: time enough to have run there.
    test('a knockout the states skip counts, and what was sent before it is forgotten', async () => {
        const at = { x: 2861, z: 10086 };
        const seen = room(at).tick(1).build();
        const landed = room(LANDING);
        const r = await run(
            [seen, landed.tick(7).build(), ...Array.from({ length: 12 }, (_, i) => landed.tick(8 + i).build())].map(
                s => ({ ...s, tickEnd: true as const }),
            ),
            {},
            { stops: [{ kind: 'ticks', ticks: 10 }] as never },
        );
        expect(r.result.diagnostics).toMatchObject({ caught: 1, damage: 0 });
        expect(logged(r)).toContain('caught by a guard walking to a crate at (2865, 10088), hp 99');
        const next = actions(r).flatMap(a => (a.type === 'walkTo' ? [a] : []))[1]!;
        expect(chebyshev(next, LANDING)).toBeLessThanOrEqual(2);
    });

    test('a start on the landing, and a run over it from the corridor, count no catch', async () => {
        for (const from of [LANDING, { x: 2867, z: 10088 }]) {
            const r = await steal(1, { lag: () => 1, at: from });
            expect(r.result.diagnostics).toMatchObject({ goutweed: 1, caught: 0 });
        }
        const over = [{ x: 2867, z: 10088 }, LANDING, LANDING];
        const r = await run(
            over.map((at, i) => ({
                ...room(at)
                    .tick(1 + 3 * i)
                    .build(),
                tickEnd: true as const,
            })),
            {},
            { stops: [{ kind: 'ticks', ticks: 6 }] as never },
        );
        expect(r.result.diagnostics).toMatchObject({ caught: 0 });
    });
});
