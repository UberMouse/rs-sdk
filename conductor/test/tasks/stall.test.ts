import { beforeAll, describe, expect, test } from 'bun:test';
import { initPathfinding } from '../../../sdk/pathfinding';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import * as rsmod from '../../../server/vendor/rsmod-pathfinder';
import stall, { seen, STANDS } from '../../tasks/stall';
import { simulate } from '../simulate';
import { type World, world } from '../world';

const [FIRST, SECOND] = [STANDS[0]!, STANDS[1]!];
const params = { loot: ['Cake', 'Bread', 'Chocolate slice'], count: 3 };
const market = world().player({ at: FIRST, hp: 30, maxHp: 31 }).skill('Thieving', 60);
const full = (w: World) => w.loc("Baker's stall", 2667, 3310, { options: ['Steal from'] });
/** Where the Baker is seen from the first tile only. */
const EAST = { x: 2672, z: 3310 };
const baker = (w: World, at: { x: number; z: number }) => w.npc('Baker', at.x, at.z, { options: ['Talk-to', 'Trade'] });

const ticks = (n: number, at: (t: number) => World) =>
    Array.from({ length: n }, (_, t) => ({ ...at(t).build(), tick: t }));

/** The stall fills 4 ticks after a theft; `wins(n)` says whether the bot's nth click is before the other thieves'. */
const market4 = (wins: (n: number) => boolean) => {
    const clicks: number[] = [];
    const react = (a: BotAction, s: BotWorldState) => {
        if (a.type !== 'interactLoc') return undefined;
        clicks.push(s.tick);
        const [at, won] = [s.tick, wins(clicks.length)];
        return (n: BotWorldState) => {
            if (n.tick <= at) return n;
            const nearbyLocs = n.tick < at + 5 ? [] : n.nearbyLocs;
            if (!won || n.gameMessages.some(m => m.tick === at + 1)) return { ...n, nearbyLocs };
            const had = n.inventory.find(i => i.name === 'Cake')?.count ?? 0;
            const cake = { slot: 0, id: 1891, name: 'Cake', count: had + 1, optionsWithIndex: [] };
            const loot = { type: 0, text: 'You steal a cake.', sender: '', tick: at + 1, fromSelf: false };
            return { ...n, nearbyLocs, inventory: [cake], gameMessages: [...n.gameMessages, loot] };
        };
    };
    return { clicks, react };
};

describe('stall', () => {
    test('clicks on the tick the stall fills, until it holds enough', async () => {
        const { clicks, react } = market4(() => true);
        const r = await simulate(stall, { params, timeline: full(market).series(40), react });
        expect(r.result.status).toBe('done');
        expect(clicks).toHaveLength(3);
        expect(clicks[1]! - clicks[0]!).toBe(5);
    });

    test('a theft another thief was first at is tried again', async () => {
        const { clicks, react } = market4(n => n % 10 === 0);
        const r = await simulate(stall, { params, timeline: full(market).series(400), react });
        expect(r.result.status).toBe('done');
        expect(clicks).toHaveLength(30);
    });

    test('seen by the Baker from where it stands, it goes to the tile he does not see', async () => {
        const r = await simulate(stall, {
            params,
            timeline: baker(full(market), EAST).series(1),
            stops: [{ kind: 'ticks', ticks: 5 }],
        });
        const sent = r.commands.flatMap(c => (c.type === 'send' ? [c.action] : []));
        expect(sent[0]).toMatchObject({ type: 'walkTo', x: SECOND.x, z: SECOND.z });
        expect(sent.map(a => a.type)).not.toContain('interactLoc');
    });

    test('seen from both it waits, and steals once he has gone', async () => {
        const watched = baker(full(market), EAST).npc('Guard', 2668, 3314);
        expect(STANDS.map(s => seen(watched.build(), s))).toEqual([true, true]);
        const { clicks, react } = market4(() => true);
        await simulate(stall, { params, timeline: ticks(40, t => (t < 9 ? watched : full(market))), react });
        expect(clicks[0]).toBe(9);
    });

    test('under attack it ends at once with a code, unless it has nothing else to eat', async () => {
        const fought = full(market)
            .npc('Guard', 2669, 3309, { attacking: true, inCombat: true })
            .player({ inCombat: true });
        const run = (escape: boolean) =>
            simulate(stall, {
                params: { ...params, escape },
                timeline: ticks(30, t => (t < 1 ? full(market) : fought)),
                stops: [{ kind: 'ticks', ticks: 20 }],
            });
        expect((await run(false)).result).toMatchObject({ status: 'failed', code: 'under-attack' });
        const starving = await run(true);
        expect(starving.result.code).not.toBe('under-attack');
        expect(starving.sends.filter(s => /stall/i.test(s)).length).toBeGreaterThan(2);
    });

    test('a stall that never fills ends the run', async () => {
        const r = await simulate(stall, { params, timeline: market.series(400) });
        expect(r.result.reason).toContain('looks at a stall not to be robbed in a row failed (last: empty)');
    });
});

// The bundled map says what stops a step, not what stops sight: here every wall, tree and stall does.
describe('the tiles that see a thief', () => {
    const [X, Z] = [
        [2640, 2690],
        [3290, 3330],
    ] as const;
    beforeAll(async () => {
        await initPathfinding();
        for (let x = X[0]; x < X[1]; x++)
            for (let z = Z[0]; z < Z[1]; z++)
                if (rsmod.isFlagged(x, z, 0, rsmod.CollisionFlag.LOC))
                    rsmod.changeLoc(x, z, 0, 1, 1, true, false, true);
    });

    test.each(STANDS.map(s => [s.x, s.z, s] as const))('at (%i, %i)', (x, z, { sight }) => {
        const made = Array.from({ length: 11 }, (_, row) =>
            Array.from({ length: 11 }, (_col, col) => {
                const [nx, nz] = [x - 5 + col, z + 5 - row];
                return nx === x && nz === z ? 'B' : rsmod.hasLineOfSight(0, nx, nz, x, z, 1, 1, 1, 1, 0) ? 'o' : '.';
            }).join(''),
        );
        expect(made).toEqual([...sight]);
    });
});
