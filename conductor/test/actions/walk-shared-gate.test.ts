// A gate other players use: the server swaps it for a wall nobody passes for each of them (open_and_close_doors.rs2), which
// ends an Open still on its way there and looks open to the client's loc list. The gate at (3405, 9895) under Paterdomus,
// with the passages of the public run 2026-12-24T09-15-06-916Z-travel, tick 23475 on, which gave the way up there.
import { describe, expect, test } from 'bun:test';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { OP_ALONE } from '../../actions/context';
import { collisionPaths } from '../../actions/paths';
import { TOLL_GATE_LOCS } from '../../actions/toll';
import { type WalkOptions, type WalkResult, walkTo } from '../../actions/walk';
import { mayReturn, standsOpen } from '../../actions/walk/doors';
import type { Walk } from '../../actions/walk/legs';
import { TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import type { Op } from '../../core/op';
import { door } from '../paths';
import { world } from '../world';

type Tile = { x: number; z: number };
const GATE = { x: 3405, z: 9895 };
const LADDER = { x: 3405, z: 9906 };
/** On the route behind the gate, short of the next one. */
const BEYOND = { x: 3415, z: 9883 };
/** The gate gone, and the wall there, for longer than any walk. */
const ALWAYS = Array.from({ length: 2000 }, (_, tick) => tick);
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
    /** What it says. */
    says?: string;
    /** Something carries the bot off on this tick, and it stops there. */
    carried?: { tick: number; to: Tile };
    /** Opens of the bot, its first ones, that somebody else's passage of 3 ticks ends each. */
    beaten?: number;
    /** Opens of the bot, its first ones, answered "I can't reach that!". */
    unreached?: number;
}

/** The server and client at that gate, for one bot. */
function gateWorld({
    passages = [],
    late = 0,
    stunned = 0,
    says = "You're stunned!",
    carried,
    beaten = 0,
    unreached = 0,
}: Crowd) {
    const other = new Set(passages);
    let at: Tile = LADDER;
    /** The ticks the bot's own passage swaps the gate out in. */
    let own: number[] = [];
    let latest = 0;
    let discarded = 0;
    let opened = 0;
    /** The ticks the gate is swapped out in by the passages that end the bot's Opens. */
    const beating = new Set<number>();
    const north = (t: Tile) => t.z >= GATE.z;
    const swapped = (tick: number) => other.has(tick) || beating.has(tick) || own.includes(tick);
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
                return s => (click === latest ? world(shown(s)).message(says).build() : s);
            const from = sentOn.tick + 1 + late;
            if (a.type === 'interactLoc') {
                opened++;
                if (opened <= beaten) for (const n of [1, 2, 3]) beating.add(sentOn.tick + n);
                if (opened <= unreached)
                    return s => (click === latest ? world(shown(s)).message("I can't reach that!").build() : s);
            }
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
    /** The ticks the walks began to stand by the gate for it to come back. */
    const waits: number[] = [];
    function* seen<T>(op: Op<T>): Op<T> {
        let next = op.next();
        while (!next.done) {
            const command = next.value;
            if (command.type === 'wait' && command.label === 'door at (3405, 9895) back')
                waits.push(driver.state().tick);
            next = op.next(yield command);
        }
        return next.value;
    }
    const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder: collisionPaths };
    return {
        clicks,
        waits,
        /** The bot is on `to` from the next tick on, whoever put it there. */
        async put(to: Tile) {
            put(to);
            await send({ type: 'none', reason: 'put' });
            await driver.nextTick();
        },
        logs: () => driver.commands.flatMap(c => (c.type === 'log' ? [c.msg] : [])),
        tick: () => driver.state().tick,
        async walk(to: Tile, opts: WalkOptions = {}): Promise<WalkResult> {
            const run = await interpret(seen(walkTo(ctx, to.x, to.z, 0, { level: 0, ...opts })), { driver });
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

const cutAt = (tick: number): WalkOptions => ({ done: s => s.tick >= tick });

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

    test.each(["You're stunned!", 'A magical force stops you from moving.', "You're frozen and can't move!"])(
        'a click the server drops with "%s" is sent again at once, not waited on as a late start',
        async says => {
            const b = bot({ stunned: 6, says });
            expect(await b.walk({ x: GATE.x, z: 9900 })).toMatchObject({ ok: true });
            expect(b.clicks.map(c => c.tick).slice(0, 4)).toEqual([0, 2, 4, 6]);
        },
    );

    test('carried off by a door in mid-leg: the next click goes out as soon as ever', async () => {
        const b = bot({ late: 1, carried: { tick: 2, to: BEYOND } });
        await b.walk({ x: LADDER.x, z: LADDER.z - 2 });
        expect(b.clicks[1]?.tick).toBe(3);
    });

    test('a bot no click moves gets the ticks of a late start once, over all walks of the run, until it moves', async () => {
        const b = bot({ late: 1000, passages: ALWAYS });
        const ticksOf = async () => {
            const [first, from] = [b.clicks.length, b.tick()];
            const walked = await b.walk({ x: LADDER.x, z: LADDER.z - 4 });
            return { walked, clicks: b.clicks.slice(first).map(c => c.tick - from), ended: b.tick() - from };
        };
        expect(await ticksOf()).toMatchObject({ walked: { ok: false, reason: 'stuck' }, clicks: [0, 5, 7], ended: 9 });
        expect(await ticksOf()).toMatchObject({ walked: { ok: false, reason: 'stuck' }, clicks: [0, 2, 4], ended: 6 });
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
        const b = bot({ passages: ALWAYS });
        const again = () => b.logs().filter(l => l.includes('again, from')).length;
        expect((await b.walk(RAZMIRE, ONWARD)).ok).toBe(false);
        await b.put(LADDER);
        expect((await b.walk(RAZMIRE, ONWARD)).ok).toBe(false);
        expect(again()).toBe(1);
        await b.put({ x: 3405, z: 9903 });
        expect((await b.walk(RAZMIRE, ONWARD)).ok).toBe(false);
        expect(again()).toBe(1);
        expect(b.tick()).toBeLessThan(ALWAYS.length);
    });

    test('given up on, then carried past the gate: the walk goes on from there', async () => {
        const b = bot({ passages: ALWAYS });
        expect((await b.walk(RAZMIRE, ONWARD)).ok).toBe(false);
        await b.put({ x: 3405, z: 9894 });
        expect(await b.walk(RAZMIRE, ONWARD)).toMatchObject({ ok: true });
    });

    test('beaten to the gate again and again: a walk goes back 10 times, over all its routes, and a fresh one as often', async () => {
        const b = bot({ beaten: 40 });
        expect((await b.walk(BEYOND)).ok).toBe(false);
        // The tenth return finds the gate back already.
        expect(b.waits).toHaveLength(9);
        expect(b.tick()).toBeLessThan(120);
        await b.put(LADDER);
        expect(await b.walk(BEYOND)).toMatchObject({ ok: true });
        expect(b.waits).toHaveLength(18);
    });

    test('the toll gate is never gone back to', () => {
        const w = { avoided: new Map(), barred: new Map(), returns: new Map() } as unknown as Walk;
        expect(mayReturn(w, door(GATE.x, GATE.z))).toBe(true);
        for (const { x, z } of TOLL_GATE_LOCS) expect(mayReturn(w, door(x, z))).toBe(false);
    });

    test('a door taken for open is no longer, once any state shows it shut', () => {
        const gone = world().player({ at: LADDER });
        const states = [gone.build(), gone.loc('Gate', GATE.x, GATE.z, { id: 3444, options: ['Open'] }).build()];
        let now = 0;
        const ctx = { state: () => states[now] };
        const w = { ctx, standOpen: new Set([`${GATE.x},${GATE.z}`]) } as unknown as Walk;
        expect(standsOpen(w, GATE)).toBe(true);
        now = 1;
        expect(standsOpen(w, GATE)).toBe(false);
        now = 0;
        expect(standsOpen(w, GATE)).toBe(false);
    });

    test('gone for good, and the way behind it shut to the bot: it is stood by once a walk, not at each refusal', async () => {
        const b = bot({ passages: ALWAYS });
        expect(await b.walk(BEYOND)).toMatchObject({ ok: false, reason: 'stuck' });
        expect(b.waits).toHaveLength(1);
        // Up to it 5 ticks, 6 beside it, and 2 for each of the 7 refused clicks after it.
        expect(b.tick()).toBeLessThanOrEqual(25);
    });

    test('taken for open, then seen shut and lost to a passage again: it is stood by again', async () => {
        const b = bot({ passages: [...Array.from({ length: 12 }, (_, tick) => tick), 14, 15, 16] });
        expect(await b.walk(BEYOND)).toMatchObject({ ok: true });
        expect(b.waits).toHaveLength(2);
        expect(opens(b)).toEqual([13, 17]);
    });

    describe('a walk cut off (`done`) sends nothing more', () => {
        test('on its way back to the gate', async () => {
            const b = bot({ passages: ALWAYS });
            expect(await b.walk(BEYOND, cutAt(1))).toMatchObject({ ok: true });
            expect(b.clicks.at(-1)?.action.reason).toBe('walk to (3405, 9896)');
            expect(b.clicks.at(-1)?.tick).toBe(0);
            expect(b.tick()).toBe(1);
        });

        test('while it stands by the gate', async () => {
            const whole = bot({ passages: ALWAYS });
            await whole.walk(BEYOND);
            const first = whole.waits[0]! + 1;
            const b = bot({ passages: ALWAYS });
            expect(await b.walk(BEYOND, cutAt(first))).toMatchObject({ ok: true });
            expect(b.waits).toHaveLength(1);
            expect(b.tick()).toBe(first);
            expect(b.clicks.every(c => c.tick === 0)).toBe(true);
        });

        test('as it comes beside a gate to open it once more', async () => {
            const whole = bot({ unreached: 1 });
            await whole.walk(BEYOND);
            const second = opens(whole)[1]!;
            const b = bot({ unreached: 1 });
            expect(await b.walk(BEYOND, cutAt(second))).toMatchObject({ ok: true });
            expect(opens(b)).toHaveLength(1);
            expect(b.tick()).toBe(second);
        });
    });
});
