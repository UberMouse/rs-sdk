import { findLongPath, initPathfinding } from '../../../sdk/pathfinding';
import { describe, expect, test } from 'bun:test';
import type { BotWorldState } from '../../../sdk/types';
import { LOOP_ALTARS, tilesToRock } from '../../lib/runecraft-loop';
import runecraftLoop from '../../tasks/runecraft-loop';
import { logged, simulate, type SimulateOptions } from '../simulate';
import { type World, world } from '../world';

const ESSENCE = 'Rune essence';
const base = world()
    .skill('Runecraft', 60, 0)
    .skill('Magic', 66, 0)
    .equipment({ name: 'Rune pickaxe', id: 1275 })
    .inv('Body talisman', 1, { id: 1446 })
    .inv('Law rune', 30, { id: 563 })
    .inv('Water rune', 30, { id: 555 })
    .inv('Air rune', 30)
    .tick(0);
const PACK = 24;

const mine = (n: number, w = base) => w.player({ at: { x: 2907, z: 4836 } }).inv(ESSENCE, n);
const falador = (w = base) => w.player({ at: { x: 2965, z: 3379 } }).inv(ESSENCE, PACK);
const byRuins = (w = base) => w.player({ at: { x: 3049, z: 3443 } }).inv(ESSENCE, PACK);
const temple = (n: number, w = base) =>
    w
        .player({ at: { x: 2523, z: 4837 } })
        .inv(ESSENCE, n)
        .loc('Altar', 2524, 4831, { id: 2483, options: ['Craft-rune'] });
const wizard = (w: World) => w.npc('Wizard Cromperty', 2683, 3326, { options: ['Talk-to', 'Teleport'] });
const ardougne = (w = base) => w.player({ at: { x: 2676, z: 3318 } }).inv('Body rune', PACK, { id: 559 });
/** The bot has spent the laws of a cast. */
const cast = (w: World, laws: number) => w.inv('Law rune', laws, { id: 563 });

/** Puts the bot in the middle of the client's scene: the world builder leaves the scene coordinates alone. */
const centred = (s: BotWorldState): BotWorldState => ({ ...s, player: { ...s.player!, x: 52 << 7, z: 52 << 7 } });
/** One state a tick: `[world, ticks]` in turn. */
const script = (...parts: [World, number][]): BotWorldState[] => {
    let tick = 0;
    return parts.flatMap(([w, n]) => {
        const states = w.tick(tick).series(n).map(centred);
        tick += n;
        return states;
    });
};
const run = (timeline: BotWorldState[], opts: Partial<SimulateOptions> = {}) =>
    simulate(runecraftLoop, { params: { altar: 'body' }, timeline, ...opts });
/** Why the task refuses to start on `w`. */
const refusal = async (w: World, altar = 'body') => {
    const r = await run(script([w, 3]), { params: { altar } });
    expect(r.result.status).toBe('failed');
    return r.result.reason;
};
const until = (ticks: number) => ({ stops: [{ kind: 'ticks' as const, ticks }] });

const CLICK = 'Teleport Wizard Cromperty';
const MINE = 'Mine Rune Essence';
/** The bot at (x, z), Cromperty at `him`, his door shut between them or not. */
const meet = (x: number, z: number, him = { x: 2683, z: 3326 }, shut = false) => {
    const w = base
        .player({ at: { x, z } })
        .npc('Wizard Cromperty', him.x, him.z, { options: ['Talk-to', 'Teleport'], reachable: !shut });
    return shut ? w.loc('Door', 2678, 3324, { id: 1519, options: ['Open'] }) : w;
};
const sends = async (...parts: [World, number][]) =>
    (await run(script(...parts), until(parts.reduce((n, p) => n + p[1], 0) - 1))).sends;

describe('runecraft-loop: the trip', () => {
    test('mines, casts out, binds, casts back, drops the runes and takes the wizard back in', async () => {
        const r = await run(
            script(
                [mine(0), 3],
                [mine(PACK), 3],
                [cast(mine(PACK), 29), 2],
                [cast(falador(), 29), 2],
                [cast(byRuins(), 29), 4],
                [cast(temple(PACK), 29), 3],
                [cast(temple(0), 29).inv('Body rune', PACK, { id: 559 }), 4],
                [cast(temple(0), 27).inv('Body rune', PACK, { id: 559 }), 2],
                [cast(ardougne(), 27).player({ at: { x: 2661, z: 3302 } }), 2],
                [wizard(cast(ardougne(), 27)), 4],
                [cast(mine(0), 27), 3],
            ),
            until(30),
        );
        expect(r.result.status).toBe('done');
        expect(r.steps).toEqual(['mine', 'leave-mine', 'to-altar', 'craft', 'leave-temple', 'to-mine', 'mine']);
        expect([...new Set(r.sends)]).toEqual([
            'Mine Rune Essence',
            'cast Falador Teleport',
            'run to (2987, 3425)',
            'use Body talisman on Mysterious ruins',
            'Craft-rune Altar',
            'cast Ardougne Teleport',
            'drop Body rune',
            'run to (2677, 3324)',
            'Teleport Wizard Cromperty',
        ]);
        expect(r.result.diagnostics).toEqual({ trips: 1 });
        expect(logged(r)).toEqual([]);
    });

    test('a pack still filling is left alone: one click mines it full', async () => {
        const states = Array.from({ length: PACK + 1 }, (_, n) => [mine(n), 3] as [World, number]);
        const r = await run(script(...states), until(70));
        expect(r.sends).toEqual(['Mine Rune Essence']);
    });

    test('a level-up page while mining is answered with a new click on the rock', async () => {
        const page = mine(4).dialog({ text: 'Congratulations, you just advanced a Mining level!' });
        const r = await run(script([mine(3), 4], [mine(4), 2], [page, 3], [mine(5), 4]), until(11));
        expect(r.sends).toEqual(['Mine Rune Essence', 'Mine Rune Essence']);
    });

    test('the shut door on the way to the wizard is opened first', async () => {
        const at = { x: 2683, z: 3326 };
        expect(await sends([meet(2676, 3318, at, true), 4], [meet(2678, 3324), 3], [mine(0), 2])).toEqual([
            'Open Door',
            CLICK,
            MINE,
        ]);
    });

    test('a door shut after the click is opened and he is clicked again', async () => {
        const at = { x: 2683, z: 3326 };
        const r = await sends(
            [meet(2676, 3316), 1],
            [meet(2676, 3318), 1],
            [meet(2676, 3320, at, true), 3],
            [meet(2678, 3324), 2],
            [mine(0), 2],
        );
        expect(r).toEqual([CLICK, 'Open Door', CLICK, MINE]);
    });

    test('he is clicked again once the bot stands still, beside him or not', async () => {
        for (const z of [3323, 3325])
            expect(await sends([meet(2683, z), 4], [mine(0), 2])).toEqual([CLICK, CLICK, MINE]);
    });

    test("the server's can't reach is answered with a new click at once", async () => {
        const refused = meet(2681, 3324).tick(2).message("I can't reach that!");
        expect(await sends([meet(2676, 3322), 1], [meet(2678, 3324), 1], [refused, 1], [mine(0), 2])).toEqual([
            CLICK,
            CLICK,
            MINE,
        ]);
    });

    test('the run is aimed again when he has walked off, not when the bot is nearly there', async () => {
        const off = { x: 2681, z: 3326 };
        expect(await sends([meet(2672, 3311), 2], [meet(2674, 3311, off), 1], [mine(0), 2])).toEqual([
            CLICK,
            CLICK,
            MINE,
        ]);
        expect(await sends([meet(2677, 3324), 2], [meet(2679, 3324, off), 1], [mine(0), 2])).toEqual([CLICK, MINE]);
    });

    test('nothing is clicked once the teleport has begun', async () => {
        const spell = meet(2683, 3325).player({ at: { x: 2683, z: 3325 }, spotanimId: 110 });
        expect(await sends([meet(2681, 3324), 1], [spell, 4], [meet(2683, 3325), 3], [mine(0), 2])).toEqual([
            CLICK,
            MINE,
        ]);
    });

    test('a wizard gone from view after the click counts as a miss', async () => {
        const beside = base.player({ at: { x: 2683, z: 3325 } });
        const r = await run(script([wizard(beside), 3], [beside, 40]), until(40));
        expect(logged(r)[0]).toBe('Wizard Cromperty did not teleport the bot: he is out of sight');
    });

    test('keepRunes keeps them, and air runes are never dropped', async () => {
        const kept = await run(script([wizard(ardougne()), 4]), {
            params: { altar: 'body', keepRunes: true },
            ...until(3),
        });
        expect(kept.sends).toEqual(['Teleport Wizard Cromperty']);
        const air = await run(script([wizard(ardougne(base.inv('Air talisman', 1, { id: 1438 }))), 4]), {
            params: { altar: 'air' },
            ...until(3),
        });
        expect(air.sends).toEqual(['Teleport Wizard Cromperty']);
    });

    test('away from the loop it teleports to it: Falador with essence, Ardougne without', async () => {
        const varrock = base.player({ at: { x: 3253, z: 3420 } });
        expect((await run(script([varrock.inv(ESSENCE, 5), 3]), until(2))).sends).toContain('cast Falador Teleport');
        expect((await run(script([varrock, 3]), until(2))).sends).toContain('cast Ardougne Teleport');
    });
});

describe('runecraft-loop: ends', () => {
    test('is done when the runes left do not pay for a trip', async () => {
        const r = await run(
            script(
                [temple(PACK, base.inv('Law rune', 2, { id: 563 })), 3],
                [ardougne(base.inv('Law rune', 0, { id: 563 })), 3],
            ),
        );
        expect(r.result).toMatchObject({ status: 'done', code: 'runes-spent' });
        expect(r.result.reason).toBe('runes-spent: teleport runes spent after 1 trips: another needs 3 more Law rune');
    });

    test('without the runes for the cast out of the mine it ends stranded', async () => {
        const r = await run(script([mine(PACK + 1, base.inv('Water rune', 0, { id: 555 })), 3]));
        expect(r.result).toMatchObject({
            status: 'failed',
            code: 'stranded',
            reason: 'leave-mine: Falador Teleport needs 1 more Water rune',
        });
    });

    test('a pack full of something else fails rather than leaving empty', async () => {
        const r = await run(script([mine(0).inv('Coal', PACK, { id: 453 }), 3]));
        expect(r.result.reason).toBe('leave-mine: the pack is full and holds no essence');
    });

    const failures: [string, BotWorldState[], string][] = [
        [
            'swings with no essence',
            script([mine(0), 3]),
            'mine: 3 swings in a row failed (last: no essence from the rock at (2891,4847))',
        ],
        [
            'crafts that keep the essence',
            script([temple(PACK), 3]),
            'craft: 3 crafts in a row failed (last: the essence stayed in the inventory)',
        ],
        [
            'crafts with no altar in view',
            script([base.player({ at: { x: 2523, z: 4837 } }).inv(ESSENCE, PACK), 3]),
            'craft: 3 crafts in a row failed (last: no Altar in view)',
        ],
        [
            'talisman uses that go nowhere',
            script([byRuins(), 3]),
            'to-altar: 3 talisman uses in a row failed (last: no teleport)',
        ],
        [
            'casts that go nowhere',
            script([temple(0), 3]),
            'leave-temple: 3 casts in a row failed (last: Ardougne Teleport did not take the bot away)',
        ],
        [
            'a run to the ruins that does not move',
            script([falador(), 3]),
            'to-altar: 3 runs in a row failed (last: not moving toward (2987, 3425))',
        ],
        [
            'a run to the wizard that does not move',
            script([base.player({ at: { x: 2661, z: 3302 } }), 3]),
            'to-mine: 3 runs in a row failed (last: not moving toward (2677, 3324))',
        ],
        [
            'a wizard who gives no teleport',
            script([wizard(base.player({ at: { x: 2683, z: 3325 } })), 3]),
            'to-mine: 3 tries at the wizard in a row failed (last: no teleport beside him)',
        ],
        [
            'a wizard without the option',
            script([ardougne().npc('Wizard Cromperty', 2683, 3326, { options: ['Talk-to'] }), 3]),
            'to-mine: Wizard Cromperty: no /^teleport$/i option on Wizard Cromperty',
        ],
        [
            'a talisman gone on the way',
            script([falador(), 2], [byRuins(base.inv('Body talisman', 0, { id: 1446 })), 3]),
            'to-altar: no Body talisman in the inventory',
        ],
    ];
    for (const [what, timeline, reason] of failures)
        test(what, async () => {
            const r = await run(timeline);
            expect(r.result.status).toBe('failed');
            expect(r.result.reason).toBe(reason);
        });
});

describe('runecraft-loop: guards', () => {
    test('low HP in the mine eats and goes back to the rock', async () => {
        const w = mine(3).inv('Lobster', 1, { id: 379, options: [{ text: 'Eat', opIndex: 1 }] });
        const r = await run(script([w, 3], [w.player({ hp: 2 }), 3], [w.player({ hp: 10 }), 6]), until(11));
        expect(r.sends[0]).toBe('Mine Rune Essence');
        expect(r.sends.some(s => /eat|lobster/i.test(s))).toBe(true);
        expect(r.sends.at(-1)).toBe('Mine Rune Essence');
    });

    test('a modal left open is closed, and the trip goes on', async () => {
        const r = await run(script([mine(3).modal(5000), 3], [mine(3), 5]), until(7));
        expect(r.sends.at(-1)).toBe('Mine Rune Essence');
        expect(r.result.stepRuns).toEqual({ 'close-leftover': 1, mine: 1 });
    });
});

describe('runecraft-loop: refusals', () => {
    test('levels, talisman, pickaxe and runes', async () => {
        const w = ardougne();
        expect(await refusal(w.skill('Runecraft', 19, 0))).toMatch(/body runes need runecraft 20/i);
        expect(await refusal(w.skill('Magic', 50, 0))).toMatch(/Ardougne Teleport.*51/);
        expect(await refusal(w, 'air')).toBe('preflight: no Air talisman in the inventory');
        expect(await refusal(w.equipment())).toBe('preflight: no pickaxe held or worn');
        expect(await refusal(w.inv('Air rune', 2))).toBe('preflight: a trip needs 1 more Air rune');
    });

    test('short runes are no refusal in the middle of a trip', async () => {
        const r = await run(script([mine(3, base.inv('Law rune', 1, { id: 563 })), 3]), until(2));
        expect(r.result.status).toBe('done');
    });
});

type Tile = { x: number; z: number };
/** Tiles of the shortest way between two tiles. */
const tiles = (a: Tile, b: Tile) => {
    let at = a;
    let n = 0;
    for (const w of findLongPath(0, a.x, a.z, b.x, b.z)) {
        n += Math.max(Math.abs(w.x - at.x), Math.abs(w.z - at.z));
        at = w;
    }
    expect([at.x, at.z]).toEqual([b.x, b.z]);
    return n;
};

describe('runecraft-loop: geography', () => {
    initPathfinding();
    test('tilesToRock measures to the edge of the 5x5 rock', () => {
        const rock = { x: 2891, z: 4847 };
        expect(tilesToRock({ x: 2896, z: 4847 }, rock)).toBe(1);
        expect(tilesToRock({ x: 2893, z: 4849 }, rock)).toBe(0);
        expect(tilesToRock({ x: 2907, z: 4836 }, rock)).toBe(12);
    });

    test('the way to the air and body altars starts in Falador and ends by its ruins, no gap wider than the scene can hold', () => {
        for (const a of [LOOP_ALTARS.air, LOOP_ALTARS.body]) {
            const way = [{ x: 2965, z: 3378 }, ...a.hops, a.ruins];
            for (const [i, t] of way.slice(1).entries())
                expect(Math.max(Math.abs(t.x - way[i]!.x), Math.abs(t.z - way[i]!.z))).toBeLessThanOrEqual(20);
        }
    });

    test('the hops are on a shortest way, from every tile the Falador Teleport lands on', () => {
        // where the talisman is used from
        const ends = { air: { x: 2988, z: 3294 }, body: { x: 3052, z: 3447 } };
        for (const altar of ['air', 'body'] as const)
            for (let x = 2963; x <= 2967; x++)
                for (let z = 3376; z <= 3380; z++) {
                    const way: Tile[] = [{ x, z }, ...LOOP_ALTARS[altar].hops, ends[altar]];
                    const by = way.slice(1).reduce((n, t, i) => n + tiles(way[i]!, t), 0);
                    expect(by).toBe(tiles({ x, z }, ends[altar]));
                }
    });
});
