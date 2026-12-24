// A gate other players use: the server swaps it for a wall nobody passes for each of them (open_and_close_doors.rs2), which
// ends an Open still on its way there and looks open to the client's loc list. The gate at (3405, 9895) under Paterdomus,
// with the passages of the public run 2026-12-24T09-15-06-916Z-travel, tick 23475 on, which gave the way up there.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { OP_ALONE } from '../../actions/context';
import { collisionPaths } from '../../actions/paths';
import { type WalkOptions, type WalkResult, walkTo } from '../../actions/walk';
import { TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { world } from '../world';

type Tile = { x: number; z: number };
const GATE = { x: 3405, z: 9895 };
const LADDER = { x: 3405, z: 9906 };
/** On the route behind the gate, short of the next one. */
const BEYOND = { x: 3415, z: 9883 };
/** The ticks of the walk the gate was swapped out in for another player. */
const RECORDED = [2, 3, 5, 6, 11, 12, 20, 21];
const RUN_TILES = 2;

interface Crowd {
    /** The ticks the gate is swapped out in. */
    passages?: readonly number[];
    /** Ticks each click lies before the bot starts on it. */
    late?: number;
    /** The bot is stunned before this tick: the server drops its walk clicks and says so. */
    stunned?: number;
    /** Something carries the bot off on this tick, and it stops there. */
    carried?: { tick: number; to: Tile };
}

/** The server and client at that gate, for one bot. */
function gateWorld({ passages = [], late = 0, stunned = 0, carried }: Crowd) {
    const other = new Set(passages);
    let at: Tile = LADDER;
    /** The ticks the bot's own passage swaps the gate out in. */
    let own: number[] = [];
    let latest = 0;
    let discarded = 0;
    const north = (t: Tile) => t.z >= GATE.z;
    const swapped = (tick: number) => other.has(tick) || own.includes(tick);
    const shown = (s: BotWorldState): BotWorldState => {
        const w = world(s).player({ at });
        const built = w.build();
        return {
            ...built,
            opFeedback: { ...built.opFeedback, opRejectedCount: discarded } as BotWorldState['opFeedback'],
            nearbyLocs: swapped(s.tick) ? [] : gate,
        };
    };
    const gate = world()
        .player({ at: LADDER })
        .loc('Gate', GATE.x, GATE.z, { id: 3444, options: ['Open'] })
        .build().nearbyLocs;
    const wayTo = (to: Tile): Tile[] => [...collisionPaths.findPath({ ...at, level: 0 }, to, []).waypoints];
    const throughGate = (way: readonly Tile[]) => way.some((t, i) => north(t) !== north(way[i - 1] ?? at));
    const step = (way: Tile[]) => {
        for (let i = 0; i < RUN_TILES; i++) {
            while (way.length && way[0]!.x === at.x && way[0]!.z === at.z) way.shift();
            const to = way[0];
            if (to) at = { x: at.x + Math.sign(to.x - at.x), z: at.z + Math.sign(to.z - at.z) };
        }
    };
    const first = world().player({ at: LADDER }).inv('Coins', 500);
    const states = Array.from({ length: 400 }, (_, tick) => {
        const s = first.build();
        return { ...s, tick, nearbyLocs: other.has(tick) ? [] : gate };
    });
    const driver: TimelineDriver = new TimelineDriver(states, {
        // The client finds no way through the shut gate, nor through the wall in its place.
        respond: a =>
            a.type === 'walkTo' && throughGate(wayTo(a)) ? { success: false, message: 'Failed to walk' } : undefined,
        react: (a, sentOn) => {
            const click = ++latest;
            // `put`: the bot stands where it was put.
            if (a.type !== 'walkTo' && a.type !== 'interactLoc') return s => (click === latest ? shown(s) : s);
            if (a.type === 'walkTo' && sentOn.tick < stunned)
                return s => (click === latest ? world(shown(s)).message("You're stunned!").build() : s);
            const from = sentOn.tick + 1 + late;
            const way = a.type === 'walkTo' ? wayTo(a) : [];
            let over = false;
            return s => {
                // A newer click took over.
                if (click !== latest) return s;
                if (s.tick === carried?.tick) {
                    at = carried.to;
                    over = true;
                }
                if (s.tick < from || over) return shown(s);
                if (a.type === 'walkTo') step(way);
                else if (swapped(s.tick)) {
                    over = true;
                    discarded++;
                } else if (chebyshevZ(at) > 1) step([{ x: GATE.x, z: north(at) ? GATE.z + 1 : GATE.z - 1 }]);
                else if (at.z === GATE.z + 1) at = { ...GATE };
                else {
                    at = { x: GATE.x, z: north(at) ? GATE.z - 1 : GATE.z };
                    own = [s.tick, s.tick + 1];
                    over = true;
                }
                return shown(s);
            };
        },
    });
    return { driver, put: (to: Tile) => (at = to) };
}
const chebyshevZ = (t: Tile) => Math.abs(t.z - GATE.z);

/** One bot at the foot of the ladder, for a run's walks; `clicks` are its clicks, with the ticks they went out on. */
function bot(crowd: Crowd) {
    const { driver, put } = gateWorld(crowd);
    const clicks: { tick: number; action: BotAction }[] = [];
    const send = driver.send.bind(driver);
    driver.send = action => {
        clicks.push({ tick: driver.state().tick, action });
        return send(action);
    };
    const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder: collisionPaths };
    return {
        clicks,
        /** The bot is on `to` from the next tick on, whoever put it there. */
        async put(to: Tile) {
            put(to);
            await send({ type: 'none', reason: 'put' });
            await driver.nextTick();
        },
        logs: () => driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : [])),
        tick: () => driver.state().tick,
        async walk(to: Tile, opts: WalkOptions = {}): Promise<WalkResult> {
            const run = await interpret(walkTo(ctx, to.x, to.z, 0, { level: 0, ...opts }), { driver });
            if (run.kind !== 'returned') throw new Error(`walk did not return: ${JSON.stringify(run)}`);
            return run.value;
        },
    };
}
const opens = (b: ReturnType<typeof bot>) => b.clicks.filter(c => c.action.type === 'interactLoc').map(c => c.tick);

/** The recorded walk, on to the wall behind the crypt, ended once it is well past the gate. */
const RAZMIRE = { x: 3488, z: 3296 };
const ONWARD: WalkOptions = {
    met: ['quest:druidspirit>=1', 'quest:priestperil>=61'],
    done: s => !!s.player && s.player.worldZ < GATE.z - 5,
};

describe('a gate other players pass through', () => {
    test('as recorded: the way on to Mort Myre is not given up on', async () => {
        const b = bot({ passages: RECORDED });
        expect(await b.walk(RAZMIRE, ONWARD)).toMatchObject({ ok: true });
        expect(b.logs().join()).not.toContain('planning without it');
        // The first Open ends with the passage on tick 2; the second goes out once the gate is back, from beside it.
        expect(opens(b)).toEqual([0, 7]);
        expect(b.tick()).toBe(13);
    });

    test('swapped out as the walk sets off: it does not pass for an open gate', async () => {
        const b = bot({ passages: [0, 1, 2] });
        expect(await b.walk(RAZMIRE, ONWARD)).toMatchObject({ ok: true });
        expect(opens(b)).toHaveLength(1);
        expect(b.tick()).toBeLessThan(16);
    });

    test('a click the server drops from a stunned bot is sent again at once, not waited on as a late start', async () => {
        const b = bot({ stunned: 6 });
        expect(await b.walk({ x: GATE.x, z: 9900 })).toMatchObject({ ok: true });
        expect(b.clicks.map(c => c.tick).slice(0, 4)).toEqual([0, 2, 4, 6]);
    });

    test('carried off by a door in mid-leg: the next click goes out as soon as ever', async () => {
        const b = bot({ late: 1, carried: { tick: 2, to: BEYOND } });
        await b.walk({ x: LADDER.x, z: LADDER.z - 2 });
        expect(b.clicks[1]?.tick).toBe(3);
    });

    test('nobody else there: one Open, and no tick more than ever', async () => {
        const b = bot({});
        expect(await b.walk(BEYOND)).toMatchObject({ ok: true });
        expect(opens(b)).toEqual([0]);
        expect(b.tick()).toBe(20);
    });

    test.each([0, 1, 2, 3, 4])('clicks lie %d ticks before the bot starts: one Open, none cut short', async late => {
        const b = bot({ late });
        expect(await b.walk(BEYOND)).toMatchObject({ ok: true });
        expect(opens(b)).toHaveLength(1);
        const reasons = b.clicks.map(c => c.action.reason);
        expect(new Set(reasons).size).toBe(reasons.length);
    });

    test.each([0, 1, 2, 3, 4])('the recorded passages with clicks %d ticks late', async late => {
        const b = bot({ passages: RECORDED, late });
        expect(await b.walk(RAZMIRE, ONWARD)).toMatchObject({ ok: true });
        expect(b.logs().join()).not.toContain('planning without it');
    });

    test('a way given up on is planned once more a run, from where the bot stands then', async () => {
        const shutUntil = 2000;
        const b = bot({ passages: Array.from({ length: shutUntil }, (_, tick) => tick) });
        const again = () => b.logs().filter(l => l.includes('again, from')).length;
        expect((await b.walk(RAZMIRE, ONWARD)).ok).toBe(false);
        await b.put(LADDER);
        expect((await b.walk(RAZMIRE, ONWARD)).ok).toBe(false);
        expect(again()).toBe(1);
        await b.put({ x: 3405, z: 9903 });
        expect((await b.walk(RAZMIRE, ONWARD)).ok).toBe(false);
        expect(again()).toBe(1);
        expect(b.tick()).toBeLessThan(shutUntil);
    });

    test('given up on, then carried past the gate: the walk goes on from there', async () => {
        const b = bot({ passages: Array.from({ length: 2000 }, (_, tick) => tick) });
        expect((await b.walk(RAZMIRE, ONWARD)).ok).toBe(false);
        await b.put({ x: 3405, z: 9894 });
        expect(await b.walk(RAZMIRE, ONWARD)).toMatchObject({ ok: true });
    });
});
