// walkTo with a spellbook teleport (actions/teleport.ts TELEPORTS) in the plan, over the world index: a far
// destination beside Lumbridge's landing, so the cast saves ticks over the run there.
import { describe, expect, test } from 'bun:test';
import { OP_ALONE } from '../../actions/context';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import {
    SPELL_CAST_TICKS,
    SPELL_MIN_SAVING_TICKS,
    type WalkOptions,
    type WalkResult,
    walkTo,
} from '../../actions/walk';
import { type Effect, TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { straightPaths } from '../paths';
import { walking } from '../react';
import { world } from '../world';

// Port Sarim to the Lumbridge castle courtyard: about 100 run ticks on foot over the world index's graph.
const FAR = { x: 3027, z: 3218 };
const DEST = { x: 3223, z: 3218 };
const LANDING = { x: 3221, z: 3218 };

const base = world().player({ at: FAR }).skill('Magic', 45, 0);
const equipped = base.inv('Air rune', 3).inv('Earth rune', 1).inv('Law rune', 1);

/** The game's answer to the Lumbridge cast: the bot lands (`refuse`: a message, nothing moves). */
const game = (refuse = false) =>
    walking((a: BotAction): Effect | undefined => {
        if (a.type !== 'clickComponent' || a.componentId !== 1167) return undefined;
        return refuse
            ? t => world(t).message('You do not have enough Law Runes to cast this spell.').build()
            : t =>
                  world(t)
                      .player({ at: LANDING })
                      .skill('Magic', 45, 410)
                      .inv('Air rune', 0)
                      .inv('Earth rune', 0)
                      .inv('Law rune', 0)
                      .build();
    });

async function walk(first: BotWorldState, react: ReturnType<typeof game>, opts?: WalkOptions) {
    const driver = new TimelineDriver([first], { react });
    const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder: straightPaths() };
    const run = await interpret(walkTo(ctx, DEST.x, DEST.z, 0, { spells: true, ...opts }), { driver });
    if (run.kind !== 'returned') throw new Error(`walk did not return: ${JSON.stringify(run)}`);
    const casts = driver.commands.flatMap(c =>
        c.type === 'send' && c.action.type === 'clickComponent' ? [c.action.reason] : [],
    );
    const logs = driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : []));
    const leftOut = driver.commands.flatMap(c => (c.type === 'log' ? (c.data?.teleportLeftOut ?? []) : []));
    return { result: run.value as WalkResult, casts, logs, leftOut, ticks: driver.state().tick - first.tick, driver };
}

/** The casts of a walk that does not opt in itself (or does: `own`), the pack holding `laws` Law runes. */
async function leaveCasts(
    laws: number,
    keep: Record<string, number>,
    { banked, own, fight = false }: { banked?: number; own?: true; fight?: boolean } = {},
) {
    const first = equipped.inv('Law rune', laws);
    const start = fight ? first.player({ inCombat: true, lastDamageTick: first.build().tick }) : first;
    const driver = new TimelineDriver([start.build()], { react: game() });
    const ctx = {
        ...OP_ALONE,
        state: () => driver.state(),
        pathfinder: straightPaths(),
        walkSpells: { keep },
        ...(banked !== undefined && { bank: (name: string) => (name === 'Law rune' ? banked : 0) }),
    };
    const run = await interpret(walkTo(ctx, DEST.x, DEST.z, 0, own && { spells: own }), { driver });
    expect(run.kind === 'returned' && (run.value as WalkResult).ok).toBe(true);
    return driver.commands.filter(c => c.type === 'send' && c.action.type === 'clickComponent').length;
}

/** A pack that casts Lumbridge, with Water runes besides. */
const runePack = (law: number, air: number, water: number) =>
    base.inv('Earth rune', 1).inv('Law rune', law).inv('Air rune', air).inv('Water rune', water);

describe('walkTo by spell teleport', () => {
    test('with the runes and the level it casts, then walks on from the landing', async () => {
        const w = await walk(equipped.build(), game());
        expect(w.result.ok).toBe(true);
        expect(w.casts).toEqual(['cast Lumbridge Teleport']);
        const p = w.driver.state().player!;
        expect({ x: p.worldX, z: p.worldZ }).toEqual(DEST);
    });

    test('the cast is cheaper than running: the walk takes under the cast and the short run', async () => {
        const w = await walk(equipped.build(), game());
        expect(w.ticks).toBeLessThan(SPELL_CAST_TICKS + 20);
    });

    test('without law runes it walks, and says once which teleport it left out', async () => {
        const w = await walk(base.inv('Air rune', 3).inv('Earth rune', 1).build(), game());
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
        expect(w.leftOut).toEqual(['lumbridge']);
    });

    test('nothing is said left out when the cast is made, when it would save little, or spells are off', async () => {
        expect((await walk(equipped.build(), game())).leftOut).toEqual([]);
        const near = base.player({ at: { x: DEST.x - SPELL_MIN_SAVING_TICKS, z: DEST.z } });
        expect((await walk(near.build(), game())).leftOut).toEqual([]);
        expect((await walk(base.build(), game(), { spells: false })).leftOut).toEqual([]);
    });

    test('a worn staff stands in for its rune', async () => {
        const w = await walk(
            base.inv('Air rune', 3).inv('Law rune', 1).equipment({ name: 'Staff of earth', id: 1385 }).build(),
            game(),
        );
        expect(w.casts).toEqual(['cast Lumbridge Teleport']);
    });

    test('below the spell level it walks', async () => {
        const w = await walk(equipped.skill('Magic', 30, 0).build(), game());
        expect(w.casts).toEqual([]);
    });

    test('by default (spells not opted in) it walks on foot while holding the runes', async () => {
        const w = await walk(equipped.build(), game(), { spells: undefined });
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
        expect(w.driver.state().inventory.find(i => i.name === 'Law rune')?.count).toBe(1);
    });

    test("a plan's spells (ctx.walkSpells) casts for a walk that does not opt in", async () => {
        const driver = new TimelineDriver([equipped.build()], { react: game() });
        const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder: straightPaths(), walkSpells: { keep: {} } };
        await interpret(walkTo(ctx, DEST.x, DEST.z, 0, { spells: false }), { driver });
        const casts = driver.commands.filter(c => c.type === 'send' && c.action.type === 'clickComponent');
        expect(casts).toHaveLength(1);
    });

    test('opted out (spells: false) it walks', async () => {
        const w = await walk(equipped.build(), game(), { spells: false });
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
    });

    // teleport.rs2 deletes (or, for the barrel, refuses on) these: a cast would lose them.
    test.each([
        'Plague sample',
        'Karamjan rum',
        'Monkey',
        'Ana in a barrel',
        'Glowing fungus',
        'Frozen key',
        "Seers' key",
        '3/5ths full bucket',
        'Empty jug',
        'Red disk',
    ])('holding %s it walks', async item => {
        const w = await walk(equipped.inv(item, 1, { id: 60_000 }).build(), game());
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
    });

    test('a leg that saves under SPELL_MIN_SAVING_TICKS on foot is not cast', async () => {
        const near = equipped.player({ at: { x: DEST.x - SPELL_MIN_SAVING_TICKS, z: DEST.z } });
        const w = await walk(near.build(), game());
        expect(w.casts).toEqual([]);
        expect(w.result.ok).toBe(true);
    });

    test('a click the server drops is made again until the runes go', async () => {
        const answer = game();
        let dropped = 0;
        const w = await walk(equipped.build(), (a, ...rest) =>
            a.type === 'clickComponent' && dropped++ === 0 ? undefined : answer(a, ...rest),
        );
        expect(w.casts).toEqual(['cast Lumbridge Teleport', 'cast Lumbridge Teleport']);
        expect(w.logs).toContain('walk: cast Lumbridge Teleport');
    });

    test('a cast the game refuses is given up on and the walk goes on foot', async () => {
        const w = await walk(equipped.build(), game(true));
        expect(w.casts).toEqual(['cast Lumbridge Teleport']);
        expect(w.result.ok).toBe(true);
        expect(w.logs.some(l => /Lumbridge Teleport no-runes/.test(l))).toBe(true);
    });

    test('in the Wilderness above level 20 it is not planned', async () => {
        const w = await walk(equipped.player({ at: { x: 3200, z: 3700 } }).build(), game());
        expect(w.casts).toEqual([]);
    });

    describe('a cast that must leave runes in the pack', () => {
        // Lumbridge takes an Earth, 3 Air and a Law
        const leaves = { 'Water rune': 1, 'Air rune': 3, 'Law rune': 1 };
        const castsOf = async (law: number, air: number, water: number) =>
            (await walk(runePack(law, air, water).build(), game(), { spells: { leaves } })).casts;

        test('is judged by the runes it takes: one Water rune stays, as the cast takes none', async () => {
            expect(await castsOf(2, 6, 1)).toEqual(['cast Lumbridge Teleport']);
        });

        test('is not made when it would leave too few', async () => {
            expect(await castsOf(1, 6, 1)).toEqual([]);
            expect(await castsOf(2, 5, 1)).toEqual([]);
        });

        test("is made out of a fight too: the word is the plan's own", async () => {
            const first = runePack(2, 6, 1);
            const fighting = first.player({ inCombat: true, lastDamageTick: first.build().tick }).build();
            expect((await walk(fighting, game(), { spells: { leaves } })).casts).toHaveLength(1);
        });
    });

    describe("on the route's leave (ctx.walkSpells)", () => {
        test('it casts while what a later leg needs stays, and not one rune further', async () => {
            expect(await leaveCasts(6, { 'Law rune': 5 })).toBe(1);
            expect(await leaveCasts(5, { 'Law rune': 5 })).toBe(0);
        });
        test('banked runes count to what must stay; with no bank record only the pack does', async () => {
            expect(await leaveCasts(1, { 'Law rune': 5 }, { banked: 5 })).toBe(1);
            expect(await leaveCasts(1, { 'Law rune': 5 }, { banked: 4 })).toBe(0);
            expect(await leaveCasts(1, { 'Law rune': 5 })).toBe(0);
        });
        test("a walk's own cast takes the kept runes, and without runes walks", async () => {
            expect(await leaveCasts(1, { 'Law rune': 5 }, { own: true })).toBe(1);
            expect(await leaveCasts(0, {}, { own: true })).toBe(0);
        });
        test("a bot in a fight starts no cast on it; the walk's own still does", async () => {
            expect(await leaveCasts(1, {}, { fight: true })).toBe(0);
            expect(await leaveCasts(1, {}, { fight: true, own: true })).toBe(1);
        });
    });
});
