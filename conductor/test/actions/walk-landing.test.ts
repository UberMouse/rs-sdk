// The first click after a move of the walk (rocks climbed, a stone jumped): the move's script may hold the bot on the
// landing for some ticks, in which the server drops every click, and a hit in that time lets auto-retaliate walk the bot
// back towards its attacker. The scripted server below does both as the engine does (a click is read before the hold's end).
import { describe, expect, test } from 'bun:test';
import { z } from 'zod/v4';
import type { BotAction, BotWorldState } from '../../../sdk/types';
import { locSizes } from '../../../wiki/world/place';
import { at, Grid } from '../../../wiki/world/test/grid';
import type { Crossing } from '../../../wiki/world/types';
import { OP_ALONE } from '../../actions/context';
import type { Pathfinder } from '../../actions/paths';
import { type WalkResult, walkTo } from '../../actions/walk';
import { type Effect, TimelineDriver } from '../../core/drivers/timeline';
import { interpret } from '../../core/interpret';
import { underAttackGuard } from '../../lib/interrupts';
import { configId } from '../../lib/packs';
import { defineTask } from '../../lib/task';
import { walkGraph, type WalkWorld } from '../../lib/walk-graph';
import travel from '../../tasks/travel';
import { fakePaths, straightPaths } from '../paths';
import { simulate } from '../simulate';
import { world } from '../world';

type Tile = { x: number; z: number };
const STAND = { x: 3215, z: 3220 };
const LANDING = { x: 3217, z: 3220 };
const EAST = { x: 3230, z: 3220 };
const ROCKS_ID = configId('loc', 'troll_climbingrocks')!;

const rocks: Crossing = {
    via: 'scripted',
    act: { kind: 'loc-op', loc: 'troll_climbingrocks', op: 1 },
    at: at(0, 3216, 3220),
    from: [at(0, STAND.x, STAND.z)],
    landings: [{ tile: at(0, LANDING.x, LANDING.z), spread: 0 }],
    requires: [[]],
    source: 'quest_troll.rs2:1',
};
/** Everything east of a blocked column at x 3216 is reached over the rocks in it. */
const overRocks = ((): WalkWorld => {
    const grid = new Grid();
    for (let tz = 3200; tz < 3232; tz++) grid.block(at(0, 3216, tz));
    const graph = walkGraph({
        world: { features: [], connectors: [], gates: [], transports: [], crossings: [rocks] },
        collision: grid,
        size: locSizes(new Map()),
        opName: () => undefined,
    });
    return { graph, connectors: [], banks: [] };
})();
const first = world()
    .player({ at: STAND })
    .loc('Rocks', 3216, 3220, { id: ROCKS_ID, options: ['Climb'] })
    .build();

interface Hold {
    /** Ticks after the landing in which a click is dropped. */
    hold: number;
    /** A hit in the hold: once let go, with no way of its own, the bot walks back a tile a tick from this many ticks after the landing. */
    turns?: number;
    /** Its first step back is this many tiles east as well as one south: an attacker to the south-east. */
    aslant?: number;
    /** Hit on the tick after the landing. */
    hit?: boolean;
    refuse?: boolean;
    /** The bot is held where it stands from the start. */
    heldAt?: number;
}

/** The server, the tick of each walk click and the bot's tile on each tick. */
function server(opts: Hold) {
    const clicks: number[] = [];
    const targets: Tile[] = [];
    const tiles = new Map<number, Tile>();
    let here: Tile = STAND;
    let landed = opts.heldAt ?? Infinity;
    let dest: Tile | undefined;
    let pending: BotAction | undefined;
    let rejected = 0;
    let said = false;
    const toward = (to: Tile, n: number) => {
        for (let i = 0; i < n; i++)
            here = { x: here.x + Math.sign(to.x - here.x), z: here.z + Math.sign(to.z - here.z) };
    };
    const tick: Effect = s => {
        const from = here;
        let dropped = false;
        if (pending) {
            if (s.tick > landed && s.tick <= landed + opts.hold) dropped = true;
            else if (pending.type === 'walkTo') dest = { x: pending.x, z: pending.z };
            else if (opts.refuse) said = true;
            else {
                here = LANDING;
                dest = undefined;
                landed = s.tick;
            }
            pending = undefined;
        }
        if (dest) toward(dest, 2);
        else if (opts.turns !== undefined && s.tick >= landed + opts.turns)
            toward({ x: here.x + (s.tick === landed + opts.turns ? (opts.aslant ?? 0) : 0), z: 3200 }, 1);
        // the client counts a dropped click only when the bot did not move
        if (dropped && from.x === here.x && from.z === here.z) rejected++;
        tiles.set(s.tick, here);
        const hit = opts.hit && s.tick === landed + 1 && { inCombat: true, lastDamageTick: s.tick };
        const w = world(s).player({ at: here, ...hit });
        if (said) w.message('Nothing interesting happens.');
        return {
            ...w.build(),
            opFeedback: {
                mapFlagUnsetCount: rejected,
                lastMapFlagUnsetTick: s.tick,
                opRejectedCount: rejected,
                lastOpRejectedTick: s.tick,
            },
        };
    };
    let running = false;
    return {
        targets,
        react(a: BotAction, s: BotWorldState): Effect | undefined {
            if (a.type !== 'walkTo' && a.type !== 'interactLoc') return undefined;
            if (a.type === 'walkTo') {
                clicks.push(s.tick);
                targets.push({ x: a.x, z: a.z });
            }
            pending = a;
            if (running) return undefined;
            running = true;
            return tick;
        },
        /** The ticks of the clicks and of the first step, counted from the landing, and every tile stood on since. */
        since: (t = landed) => ({
            clicks: clicks.map(c => c - t),
            moved: ([...tiles].find(([n, p]) => n > t && (p.x !== LANDING.x || p.z !== LANDING.z))?.[0] ?? NaN) - t,
            tiles: [...tiles].filter(([n]) => n >= t).map(([, p]) => p),
        }),
    };
}

async function walk(opts: Hold, from = first, to = EAST, pathfinder: Pathfinder = straightPaths()) {
    const game = server(opts);
    const driver = new TimelineDriver([from], { react: game.react });
    const ctx = { ...OP_ALONE, state: () => driver.state(), pathfinder, walkWorld: overRocks };
    const run = await interpret(walkTo(ctx, to.x, to.z, 0), { driver });
    if (run.kind !== 'returned') throw new Error(`walk did not return: ${JSON.stringify(run)}`);
    return { result: run.value as WalkResult, game };
}

describe('the first click after a move of the walk', () => {
    test('dropped while the script holds the bot: sent again each tick until it takes', async () => {
        // agility_exactmove with a delay of 2: let go 3 ticks after the landing
        const { result, game } = await walk({ hold: 3 });
        expect(result.ok).toBe(true);
        expect(game.since().clicks.slice(0, 4)).toEqual([0, 1, 2, 3]);
        expect(game.since().moved).toBe(4);
        // and once from its first step, which could have been auto-retaliate's
        expect(game.since().clicks).toEqual([0, 1, 2, 3, 4]);
    });

    test('a refusal that lasts: four quick repeats, then a click a leg, and the walk ends stuck', async () => {
        const { result, game } = await walk({ hold: Infinity });
        expect(result).toMatchObject({ ok: false, reason: 'stuck' });
        expect(game.since().clicks.slice(0, 7)).toEqual([0, 1, 2, 3, 4, 6, 8]);
        expect(game.since().clicks.length).toBeLessThanOrEqual(8);
    });

    test('a hit in the hold: the bot is on its way before auto-retaliate turns it', async () => {
        const { result, game } = await walk({ hold: 3, turns: 4 });
        expect(result.ok).toBe(true);
        expect(game.since().tiles.every(t => t.z === LANDING.z)).toBe(true);
    });

    test('a bot already turned back is called on at once: its steps away are no progress', async () => {
        const { result, game } = await walk({ hold: 3, turns: 3 });
        expect(result.ok).toBe(true);
        expect(game.since().clicks.slice(0, 4)).toEqual([0, 1, 2, 3]);
        expect(Math.min(...game.since().tiles.map(t => t.z))).toBe(LANDING.z - 1);
    });

    test('turned back aslant, its first step nearer the goal: called on at once all the same', async () => {
        const { result, game } = await walk({ hold: 3, turns: 3, aslant: 1 });
        expect(result.ok).toBe(true);
        expect(game.since().clicks.slice(0, 4)).toEqual([0, 1, 2, 3]);
        expect(Math.min(...game.since().tiles.map(t => t.z))).toBe(LANDING.z - 1);
    });

    test('turned back as a hold of one tick ends, which shows no refusal: called on from the first step', async () => {
        const { result, game } = await walk({ hold: 1, turns: 1, aslant: 1, hit: true });
        expect(result.ok).toBe(true);
        expect(game.since().clicks.slice(0, 2)).toEqual([0, 1]);
        expect(Math.min(...game.since().tiles.map(t => t.z))).toBe(LANDING.z - 1);
    });

    test('a quiet hold of one tick: one repeat and the click from the first step', async () => {
        const { result, game } = await walk({ hold: 1 });
        expect(result.ok).toBe(true);
        expect(game.since().clicks).toEqual([0, 1, 2]);
        expect(game.since().moved).toBe(2);
    });

    test('the click from the first step is planned from there: it keeps to the way round what lies between', async () => {
        // From the tile it was turned to, the way to the goal goes far round by the south.
        const round = { x: LANDING.x, z: 3206 };
        const paths = fakePaths((from, to) => ({
            success: true,
            reachedDestination: true,
            waypoints: (from.z === LANDING.z - 1 ? [round, to] : [to]).map(t => ({ ...t, level: 0 })),
        }));
        const { result, game } = await walk({ hold: 3, turns: 3 }, first, EAST, paths);
        expect(result.ok).toBe(true);
        expect(game.targets.at(game.since().clicks.indexOf(3))).toEqual(round);
    });

    test('a new plan whose route ends short where the last one did is walked, not taken for a dead end', async () => {
        const short = { x: EAST.x - 4, z: EAST.z };
        // The whole way shows only from close by, as a door's does.
        const paths = fakePaths((from, to) => {
            const all = short.x - from.x < 4;
            return { success: true, reachedDestination: all, waypoints: [{ ...(all ? to : short), level: 0 }] };
        });
        const { result } = await walk({ hold: 3 }, first, EAST, paths);
        expect(result.ok).toBe(true);
    });

    test('a move that lets go at once costs no tick and no second click', async () => {
        const { result, game } = await walk({ hold: 0 });
        expect(result.ok).toBe(true);
        expect(game.since().moved).toBe(1);
        expect(game.since().clicks).toEqual([0]);
    });

    test('a move the game refuses: no walk click', async () => {
        const { result, game } = await walk({ hold: 3, refuse: true });
        expect(result).toMatchObject({ ok: false, reason: 'cross-failed' });
        expect(game.since(0).clicks).toEqual([]);
    });

    test('a walk that made no move waits as ever before it clicks again', async () => {
        const { result, game } = await walk({ hold: 3, heldAt: first.tick }, first, { x: STAND.x, z: 3230 });
        expect(result.ok).toBe(true);
        expect(game.since().clicks.slice(0, 3)).toEqual([0, 2, 4]);
    });
});

/** Hit on the landing by a troll beside it, which is dead `until` ticks later. */
const fought = (until: number) => {
    const game = server({ hold: 3, turns: 4 });
    const react = (a: BotAction, s: BotWorldState): Effect | undefined => {
        const effect = game.react(a, s);
        if (!effect) return undefined;
        let landed: number | undefined;
        return s0 => {
            const s1 = effect(s0);
            if (landed === undefined && s1.player!.worldX >= LANDING.x) landed = s1.tick;
            if (landed === undefined || s1.tick < landed + 1 || s1.tick > landed + until) return s1;
            return world(s1)
                .player({ inCombat: true, lastDamageTick: s1.tick })
                .npc('Troll', LANDING.x, LANDING.z - 1, { combatLevel: 3, attacking: true })
                .build();
        };
    };
    return { game, react };
};

describe('over the rocks into a fight', () => {
    const params = { to: { ...EAST, level: 0 }, tolerance: 0 };

    test.each([false, true])('travel outwalks the fight, with flee %p', async flee => {
        const { game, react } = fought(10);
        const timeline = [first];
        const r = await simulate(travel, { params: { ...params, flee }, timeline, react, walkWorld: overRocks });
        expect(r.result.status).toBe('done');
        expect(game.since().moved).toBe(4);
    });

    test('a task that stands its fights is not pulled out of one: no click until it is over', async () => {
        const task = defineTask({
            name: 'stands',
            description: 'walks east and fights what attacks it',
            params: z.strictObject({}),
            memory: () => ({}),
            guards: [underAttackGuard],
            steps: [
                {
                    name: 'walk',
                    when: () => true,
                    *run(ctx) {
                        const r = yield* walkTo(ctx, EAST.x, EAST.z, 0);
                        if (r.ok) return { done: 'there' };
                    },
                },
            ],
        });
        const { game, react } = fought(10);
        const r = await simulate(task, { timeline: [first], react, walkWorld: overRocks });
        expect(r.result.status).toBe('done');
        expect(game.since().clicks.filter(c => c > 0 && c <= 10)).toEqual([]);
    });
});
